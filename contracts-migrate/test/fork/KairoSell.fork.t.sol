// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {console2} from "forge-std/console2.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ArcShims} from "./ArcUsdcShim.sol";

interface IV3Pool {
    function swap(address recipient, bool zeroForOne, int256 amountSpecified, uint160 sqrtPriceLimitX96, bytes calldata data)
        external
        returns (int256 amount0, int256 amount1);
    function liquidity() external view returns (uint128);
    function slot0()
        external
        view
        returns (uint160 sqrtPriceX96, int24 tick, uint16 obsIndex, uint16 obsCard, uint16 obsCardNext, uint8 feeProtocol, bool unlocked);
    function protocolFees() external view returns (uint128 token0, uint128 token1);
}

/// @dev What the runbook's sell would do: pool.swap with the KAIRO pulled in the callback, no router in between.
contract SellHelper {
    uint160 internal constant MAX_SQRT_RATIO_LESS_ONE = 1461446703485210103287273052203988822378723970342 - 1;
    IV3Pool internal immutable pool;
    IERC20 internal immutable kairo;
    address internal seller;

    constructor(IV3Pool pool_, IERC20 kairo_) {
        pool = pool_;
        kairo = kairo_;
    }

    function sell(uint256 amount) external returns (uint256 usdcOut, uint256 kairoIn) {
        seller = msg.sender;
        (int256 amount0, int256 amount1) = pool.swap(msg.sender, false, int256(amount), MAX_SQRT_RATIO_LESS_ONE, "");
        usdcOut = uint256(-amount0);
        kairoIn = uint256(amount1);
    }

    function uniswapV3SwapCallback(int256, int256 amount1Delta, bytes calldata) external {
        require(msg.sender == address(pool), "not the pool");
        kairo.transferFrom(seller, address(pool), uint256(amount1Delta));
    }
}

/// @notice G2 assumption (d), "sells pay 1% in the token, burned", and the recovery table, against the real KAIRO
///         token and the real pool at a pinned block. A fork is local: nothing here reaches the chain.
contract KairoSellForkTest is Test {
    address internal constant KAIRO_ADDRESS = 0x3EAd4E80e9e5bC0e01682D7Ee74C4881b040D3EA;
    IV3Pool internal constant POOL = IV3Pool(0xe59c7FaDA87C866cfFC9261c4E7Cb19848f0F3Db);
    IERC20 internal constant USDC = IERC20(0x3600000000000000000000000000000000000000);
    address internal constant DEAD = 0x000000000000000000000000000000000000dEaD;
    address internal constant LOCKER = 0xE20E4297759597Da75c8998EE76Ec900600aD920;
    address internal constant LOCKER_CALLER = 0xe740d161461d48722bCCc761C6F4E26778c87683;
    uint256 internal constant POSITION_ID = 7574;
    /// Liquidity of position 7574, read from the position manager. The rest of the in-range liquidity is another LP.
    uint256 internal constant POSITION_LIQUIDITY = 2235145428866183536;
    /// The selector the live fee-collect transactions call on the locker, with the position id.
    bytes4 internal constant LOCKER_COLLECT = 0xce3f865f;
    uint256 internal constant SMALL_SELL = 100_000e18;

    IERC20 internal kairo = IERC20(KAIRO_ADDRESS);
    bool internal forked;
    uint256[] internal sells;
    uint256[] internal expectedUsdcOut;
    uint256[] internal expectedUnsold;
    SellHelper internal helper;
    address internal seller = makeAddr("kairo-seller");

    function setUp() public {
        string memory url = vm.envOr("ARC_RPC_URL", string(""));
        if (bytes(url).length == 0) {
            console2.log("SKIPPED: ARC_RPC_URL is not set, so the G2 sell proofs did NOT run. This is not a pass.");
            return;
        }
        string memory fixture = vm.readFile("test/fixtures/g2-recovery.json");
        vm.createSelectFork(url, vm.parseJsonUint(fixture, ".block"));
        forked = true;
        sells = vm.parseJsonUintArray(fixture, ".sells");
        expectedUsdcOut = vm.parseJsonUintArray(fixture, ".expectedUsdcOut");
        expectedUnsold = vm.parseJsonUintArray(fixture, ".expectedUnsold");
        ArcShims.install();
        helper = new SellHelper(POOL, kairo);
        console2.log("fork chain id", block.chainid);
        console2.log("fork block", block.number);
        require(block.chainid == 5042, "not Arc mainnet");
    }

    function _collectThroughLocker() internal returns (bool ok) {
        (ok,) = LOCKER.call(abi.encodeWithSelector(LOCKER_COLLECT, POSITION_ID));
    }

    /// The KAIRO leg, measured at each stage. deal() writes KAIRO's real balance slot, and KAIRO's _update runs for
    /// every movement below, so a transfer tax would show up here.
    function test_fork_g2_sellPaysOnePercentAsAnLpFee_burnedLaterByTheLocker() public {
        vm.skip(!forked);
        deal(KAIRO_ADDRESS, seller, SMALL_SELL);

        // Empty the position's owed fees first, so what the locker burns afterwards is this sell's fee alone.
        vm.prank(LOCKER_CALLER);
        require(_collectThroughLocker(), "locker collect reverted before the sell");
        uint256 deadBefore = kairo.balanceOf(DEAD);
        uint256 poolBefore = kairo.balanceOf(address(POOL));
        uint256 sellerBefore = kairo.balanceOf(seller);
        (, uint128 protocolBefore) = POOL.protocolFees();

        vm.startPrank(seller);
        kairo.approve(address(helper), SMALL_SELL);
        (uint256 usdcOut, uint256 kairoIn) = helper.sell(SMALL_SELL);
        vm.stopPrank();

        uint256 leftSeller = sellerBefore - kairo.balanceOf(seller);
        uint256 arrivedPool = kairo.balanceOf(address(POOL)) - poolBefore;
        uint256 arrivedDead = kairo.balanceOf(DEAD) - deadBefore;
        console2.log("KAIRO leaving the seller", leftSeller);
        console2.log("KAIRO arriving at the pool", arrivedPool);
        console2.log("KAIRO arriving at dEaD during the sell", arrivedDead);
        console2.log("USDC paid to the seller, raw", usdcOut);
        assertEq(kairoIn, SMALL_SELL, "the pool took the whole sell");
        assertEq(leftSeller, SMALL_SELL, "no extra KAIRO taken from the seller");
        assertEq(arrivedPool, SMALL_SELL, "no transfer tax: every KAIRO reached the pool");
        assertEq(arrivedDead, 0, "nothing burned inside the sell");

        // Now the fee. The pool takes 1% of input. Uniswap's protocol fee takes 1/feeProtocol of that, and the position
        // gets its liquidity share of the rest. The locker burns what it collects.
        (,,,,, uint8 feeProtocol,) = POOL.slot0();
        uint256 protocolDenominator = feeProtocol >> 4;
        (, uint128 protocolAfter) = POOL.protocolFees();
        uint256 swapFee = SMALL_SELL / 100;
        console2.log("feeProtocol on KAIRO, 1/n", protocolDenominator);
        console2.log("KAIRO the sell added to protocol fees", protocolAfter - protocolBefore);
        assertEq(protocolDenominator, 6, "feeProtocol on the KAIRO side");
        assertApproxEqAbs(protocolAfter - protocolBefore, swapFee / protocolDenominator, 1e18, "a sixth of the fee is the protocol's");

        vm.prank(LOCKER_CALLER);
        require(_collectThroughLocker(), "locker collect reverted after the sell");
        uint256 burned = kairo.balanceOf(DEAD) - deadBefore - arrivedDead;
        uint256 expected = (swapFee - swapFee / protocolDenominator) * POSITION_LIQUIDITY / POOL.liquidity();
        console2.log("KAIRO burned by the locker's collect", burned);
        console2.log("5/6 of 1% of the sell x the position's liquidity share", expected);
        console2.log("burned share of the sell, in millionths", burned * 1e6 / SMALL_SELL);
        assertApproxEqRel(burned, expected, 1e12, "the locker burns the position's whole KAIRO fee (within 0.0001%)");
    }

    /// Who may trigger the burn. Reported, not assumed: the fee only reaches dEaD when someone calls this.
    function test_fork_g2_lockerCollectIsPermissionless() public {
        vm.skip(!forked);
        address stranger = makeAddr("nobody-in-particular");
        uint256 deadBefore = kairo.balanceOf(DEAD);
        vm.prank(stranger);
        bool ok = _collectThroughLocker();
        console2.log("a stranger can trigger the locker's collect", ok);
        console2.log("KAIRO that collect burned", kairo.balanceOf(DEAD) - deadBefore);
        assertTrue(ok, "stranger collect refused");
        assertGt(kairo.balanceOf(DEAD), deadBefore, "owed KAIRO fees went to dEaD");
    }

    /// The real pool.swap, at each size in the recovery table, against the offline math in g2-recovery.ts.
    function test_fork_g2_recoveryMathMatchesARealSwap() public {
        vm.skip(!forked);
        assertEq(sells.length, 5, "five rows");
        for (uint256 i; i < sells.length; i++) {
            uint256 state = vm.snapshotState();
            deal(KAIRO_ADDRESS, seller, sells[i]);
            vm.startPrank(seller);
            kairo.approve(address(helper), sells[i]);
            (uint256 usdcOut, uint256 kairoIn) = helper.sell(sells[i]);
            vm.stopPrank();
            console2.log("row", i);
            console2.log("  KAIRO offered", sells[i]);
            console2.log("  KAIRO taken", kairoIn);
            console2.log("  USDC out, raw", usdcOut);
            assertEq(usdcOut, expectedUsdcOut[i], "offline USDC differs from the real swap");
            assertEq(sells[i] - kairoIn, expectedUnsold[i], "offline unsold differs from the real swap");
            vm.revertToState(state);
        }
    }
}
