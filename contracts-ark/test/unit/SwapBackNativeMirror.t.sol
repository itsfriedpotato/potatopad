// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {Clones} from "openzeppelin-contracts/contracts/proxy/Clones.sol";
import {Math} from "openzeppelin-contracts/contracts/utils/math/Math.sol";

import {ArgusTaxToken, InitParams} from "../../src/ArgusTaxToken.sol";
import {ArgusUnits} from "../../src/libraries/ArgusUnits.sol";
import {TaxConfig} from "../../src/types/ArgusTypes.sol";

interface IERC20Min {
    function balanceOf(address) external view returns (uint256);
    function transfer(address, uint256) external returns (bool);
}

interface IUniswapV3SwapCallback {
    function uniswapV3SwapCallback(int256, int256, bytes calldata) external;
}

/// @notice {MockV3Pool} from ArgusTaxToken.t.sol with ONE knob added: the pool can
///         report an output delta it does not actually pay in native.
///
/// @dev This is the boundary the fork shim cannot execute. On Arc the pool's
///      USDC leg is a `0x3600.transfer`, which the node mirrors onto the native
///      balance at 1e12. `nativePayBps` models a mirror that credits less than
///      the swap reported, or nothing at all.
contract ShortPayingPool {
    uint256 private constant Q96 = 1 << 96;

    address public immutable token0;
    address public immutable token1;
    address public immutable argusToken;
    uint24 public constant fee = 10_000;
    int24 public constant tickSpacing = 200;

    uint160 public sqrtPriceX96;
    uint128 public liquidity;

    /// @dev 10_000 = the honest mirror. 0 = the credit never lands.
    uint16 public nativePayBps = 10_000;

    bool public locked;

    constructor(address argusToken_, uint160 sqrtPriceX96_, uint128 liquidity_) {
        argusToken = argusToken_;
        token0 = argusToken_;
        token1 = ArgusUnits.USDC;
        sqrtPriceX96 = sqrtPriceX96_;
        liquidity = liquidity_;
    }

    function setNativePayBps(uint16 v) external {
        nativePayBps = v;
    }

    function slot0() external view returns (uint160, int24, uint16, uint16, uint16, uint8, bool) {
        return (sqrtPriceX96, 0, 0, 0, 0, 0, !locked);
    }

    function swap(address recipient, bool zeroForOne, int256 amountSpecified, uint160, bytes calldata data)
        external
        returns (int256 amount0, int256 amount1)
    {
        require(!locked, "LOK");
        require(zeroForOne, "sell only");
        require(amountSpecified > 0, "exactIn only");
        locked = true;

        uint256 amountIn = uint256(amountSpecified);
        uint256 amountOut = _computeOut(amountIn);

        // The FULL delta is reported, exactly as a real pool would.
        (amount0, amount1) = (int256(amountIn), -int256(amountOut));

        // ... but only `nativePayBps` of it is actually credited.
        uint256 paid = (amountOut * ArgusUnits.SCALE * nativePayBps) / 10_000;
        if (paid != 0) {
            (bool ok,) = payable(recipient).call{value: paid}("");
            require(ok, "payout failed");
        }

        uint256 balanceBefore = IERC20Min(argusToken).balanceOf(address(this));
        IUniswapV3SwapCallback(msg.sender).uniswapV3SwapCallback(amount0, amount1, data);
        require(IERC20Min(argusToken).balanceOf(address(this)) >= balanceBefore + amountIn, "IIA");

        locked = false;
    }

    function _computeOut(uint256 amountIn) private returns (uint256 amountOut) {
        uint256 netIn = (amountIn * (1e6 - fee)) / 1e6;
        uint256 numerator1 = uint256(liquidity) << 96;
        uint160 sqrtP = sqrtPriceX96;
        uint160 sqrtQ = uint160(Math.mulDiv(numerator1, sqrtP, numerator1 + netIn * sqrtP));
        amountOut = Math.mulDiv(liquidity, sqrtP - sqrtQ, Q96);
        sqrtPriceX96 = sqrtQ;
    }

    receive() external payable {}
}

contract SpyProcessor {
    uint256 public receivedNative18;
    uint256 public processTaxCalls;
    uint256 public dispatchCalls;

    function processTax() external payable {
        ++processTaxCalls;
        receivedNative18 += msg.value;
    }

    function dispatch() external {
        ++dispatchCalls;
    }

    receive() external payable {}
}

/// @notice Does the tax pot's only exit actually seal shut if Arc's native
///         mirror under-credits or does not land?
///
/// @dev A prior report raised this as its highest-consequence item, phrased as
///      "`swapBack` would pay a bounty out of a balance it does not hold and
///      revert - sealing the only exit the tax pot has, on a contract with no
///      owner and no sweep."
///
///      These tests execute exactly that scenario against unmodified
///      `src/ArgusTaxToken.sol` and it does not happen. Three guards in the source
///      already absorb it:
///
///        1. `ArgusTaxToken.sol:473-476` - the bounty is a low-level `call` whose
///           failure is swallowed (`if (!ok) bountyNative18 = 0;`). A CALL with
///           value greater than the balance returns 0 on the stack; it does not
///           revert the caller.
///        2. `ArgusTaxToken.sol:480` - `processTax{value: address(this).balance}`
///           sends the ACTUAL balance, never the arithmetic `proceedsNative18`,
///           so it cannot over-send.
///        3. `ArgusTaxProcessor._intake` - `if (amountNative18 == 0) return;`, so
///           a zero-value `processTax` cannot revert either.
///
///      The pot is not sealed. It drains, with a mis-sized or forfeited bounty,
///      and a late credit is swept by the next call because `:480` forwards the
///      whole balance rather than this swap's proceeds.
contract SwapBackNativeMirrorTest is Test {
    uint256 internal constant SUPPLY = 1_000_000_000e18;
    uint256 internal constant POOL_TOKENS = 800_000_000e18;
    uint256 internal constant POOL_USDC6 = 80_000e6;

    address internal constant PORTAL = address(0xF0);
    address internal constant CREATOR = address(0xC0);
    address internal constant ALICE = address(0xA11CE);
    address internal constant KEEPER = address(0x4EEBE2);

    ArgusTaxToken internal impl;
    ArgusTaxToken internal token;
    ShortPayingPool internal pool;
    SpyProcessor internal processor;

    function setUp() public {
        impl = new ArgusTaxToken();
        processor = new SpyProcessor();
        token = ArgusTaxToken(payable(Clones.clone(address(impl))));

        pool = new ShortPayingPool(
            address(token), _sqrtPriceX96(), uint128(Math.sqrt(POOL_TOKENS * POOL_USDC6))
        );
        vm.deal(address(pool), 1_000_000e18);

        token.initialize(
            InitParams({
                name: "Argus Tax Token",
                symbol: "ARKT",
                logoURI: "",
                totalSupply: SUPPLY,
                supplyRecipient: PORTAL,
                owner: CREATOR,
                portal: PORTAL,
                taxProcessor: address(processor),
                dividendTracker: address(0),
                extraExempt: new address[](0),
                config: TaxConfig({
                    buyTaxBps: 500,
                    sellTaxBps: 500,
                    creatorBps: 4_000,
                    burnBps: 6_000,
                    // Zero, so the launch is legal with no tracker: this test is
                    // about the native mirror, not about share sync.
                    dividendBps: 0,
                    creatorWallet: CREATOR,
                    taxDuration: 0,
                    minimumShareBalance: 0
                })
            })
        );

        vm.startPrank(PORTAL);
        token.setMainPool(address(pool));
        token.graduate();
        token.transfer(address(pool), POOL_TOKENS);
        token.transfer(ALICE, 100_000_000e18);
        vm.stopPrank();
    }

    function _sqrtPriceX96() internal pure returns (uint160) {
        return uint160(Math.sqrt(Math.mulDiv(POOL_USDC6, 1 << 192, POOL_TOKENS)));
    }

    /// @dev Wallet -> token takes the exempt branch, so the supply invariant
    ///      holds (which `deal` would quietly break).
    function _fundAccumulator(uint256 amount) internal {
        vm.prank(ALICE);
        token.transfer(address(token), amount);
    }

    // ---------------------------------------------------------------- tests --

    /// @notice Baseline: with an honest mirror, everything behaves.
    function test_honestMirror_paysBountyAndForwardsTheRest() public {
        _fundAccumulator(10_000_000e18);

        vm.prank(KEEPER);
        uint256 proceeds = token.swapBack();

        assertGt(proceeds, 0, "sold something");
        assertEq(KEEPER.balance, (proceeds * 50) / 10_000, "keeper got 0.5%");
        assertEq(processor.receivedNative18(), proceeds - KEEPER.balance, "processor got the rest");
        assertEq(address(token).balance, 0, "token holds nothing");
    }

    /// @notice THE REFUTATION. The credit never lands. `swapBack` still succeeds.
    function test_mirrorNeverLands_swapBackStillSucceedsAndDoesNotSealThePot() public {
        _fundAccumulator(10_000_000e18);
        pool.setNativePayBps(0);

        uint256 accumulatedBefore = token.balanceOf(address(token));

        // No `expectRevert`: the claim under test is that this reverts.
        vm.prank(KEEPER);
        uint256 proceeds = token.swapBack();

        // The swap happened and was measured off the pool's reported delta.
        assertGt(proceeds, 0, "proceeds computed from the delta, not the balance");
        assertLt(token.balanceOf(address(token)), accumulatedBefore, "accumulator drained");

        // The bounty was FORFEITED, not fatal: `if (!ok) bountyNative18 = 0`.
        assertEq(KEEPER.balance, 0, "bounty silently forfeited");

        // `processTax` was still called, with the real balance (zero).
        assertEq(processor.processTaxCalls(), 1, "processor was still called");
        assertEq(processor.receivedNative18(), 0, "with what actually arrived");

        // And the pot is NOT sealed: a second call still works.
        pool.setNativePayBps(10_000);
        _fundAccumulator(10_000_000e18);
        vm.prank(KEEPER);
        token.swapBack();
        assertGt(processor.receivedNative18(), 0, "the exit is still open");
    }

    /// @notice A HALF credit: bounty is sized off the reported delta but paid out
    ///         of the real balance. It still does not revert, and nothing is
    ///         stranded, because `:480` forwards `address(this).balance`.
    function test_mirrorUnderCredits_bountyIsMisSizedButNothingReverts() public {
        _fundAccumulator(10_000_000e18);
        pool.setNativePayBps(5_000);

        vm.prank(KEEPER);
        uint256 proceeds = token.swapBack();

        uint256 actuallyCredited = proceeds / 2;
        uint256 bounty = (proceeds * 50) / 10_000;

        // The bounty is quoted off the arithmetic figure, not the balance, and
        // is payable here because half of a 100x-larger number still covers it.
        assertEq(KEEPER.balance, bounty, "bounty sized off the reported delta");
        assertEq(processor.receivedNative18(), actuallyCredited - bounty, "processor got the true remainder");
        assertEq(address(token).balance, 0, "nothing stranded on the token");
    }

    /// @notice A LATE credit is swept by the next swap-back, because `:480`
    ///         forwards the whole balance rather than this swap's proceeds.
    function test_lateCredit_isSweptByTheNextSwapBack() public {
        _fundAccumulator(10_000_000e18);
        pool.setNativePayBps(0);

        vm.prank(KEEPER);
        token.swapBack();
        assertEq(processor.receivedNative18(), 0, "nothing arrived yet");

        // The deferred credit lands afterwards.
        vm.deal(address(token), 7_777e18);

        pool.setNativePayBps(10_000);
        _fundAccumulator(10_000_000e18);
        vm.prank(KEEPER);
        uint256 proceeds = token.swapBack();

        assertEq(address(token).balance, 0, "swept");
        assertEq(
            processor.receivedNative18() + KEEPER.balance,
            proceeds + 7_777e18,
            "the late credit went out with the next batch"
        );
    }
}
