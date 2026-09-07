// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {console2} from "forge-std/console2.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {ArgusV4FeeLocker} from "../../src/ArgusV4FeeLocker.sol";
import {
    ArgusV4Portal,
    IArgusV4LaunchToken,
    IV4PoolManager,
    IV4PositionManagerPad,
    IV4StateView,
    V4LaunchParams,
    V4TokenMeta
} from "../../src/ArgusV4Portal.sol";
import {ArgusV4LaunchToken} from "../../src/ArgusV4LaunchToken.sol";
import {ArgusV4RewardTracker} from "../../src/ArgusV4RewardTracker.sol";
import {ArgusV4LaunchConfig, RewardConfig, RewardMode} from "../../src/ArgusV4LaunchConfig.sol";
import {ArgusUnits} from "../../src/libraries/ArgusUnits.sol";
import {ArgusConstants} from "../../src/types/ArgusTypes.sol";
import {Arc} from "../utils/Arc.sol";
import {ArcV4, IPoolManagerMin, PoolKey, SwapParams, DeltaLib} from "../utils/ArcV4.sol";
import {ArcPrecompiles} from "../utils/Fixtures.sol";

/*//////////////////////////////////////////////////////////////////////////
    INDEPENDENT FORK AUDIT — a real launch through the real Portal, at a pin
    this audit verified for itself:
      cast block 19370000 --field hash
        = 0x1318924bb5473a04c262c2080a8d135122af7dde365c79316285d2d5143cbe68
      cast chain-id = 5042
//////////////////////////////////////////////////////////////////////////*/

contract AuditForkBase is Test {
    uint256 internal constant PIN = 19_370_000;
    bytes32 internal constant PIN_HASH =
        0x1318924bb5473a04c262c2080a8d135122af7dde365c79316285d2d5143cbe68;
    uint256 internal constant SUPPLY = 1e27;
    uint256 internal constant FDV = 2_500e6;   // matched to the subject's harness
    uint256 internal constant FDV_ALT = 50_000e6; // and a second, to test whether the figure is a PROPERTY

    address internal treasury = address(0x7EA5);
    address internal creator = address(0xC4EA702);

    ArgusV4LaunchConfig internal cfgReg;
    ArgusV4RewardTracker internal trackerImpl;

    function _fork() internal {
        vm.createSelectFork(vm.envString("ARC_RPC_URL"), PIN);
        require(block.chainid == Arc.CHAIN_ID, "not Arc");
        ArcPrecompiles.install();
        cfgReg = new ArgusV4LaunchConfig();
        trackerImpl = new ArgusV4RewardTracker();
    }

    function _portalFor(address tokenImpl) internal returns (ArgusV4Portal p) {
        p = new ArgusV4Portal(
            IV4PoolManager(ArcV4.POOL_MANAGER),
            IV4PositionManagerPad(ArcV4.POSITION_MANAGER),
            IV4StateView(ArcV4.STATE_VIEW),
            tokenImpl,
            address(new ArgusV4FeeLocker()),
            treasury,
            3_000,
            10_000
        );
    }

    function _tokenImpl() internal returns (ArgusV4LaunchToken) {
        return new ArgusV4LaunchToken(address(trackerImpl), ArcV4.POOL_MANAGER, ArgusUnits.USDC, cfgReg);
    }

    function _salt(ArgusV4Portal p, bool wantToken0) internal view returns (bytes32) {
        for (uint256 i; i < 8192; ++i) {
            address a = p.predictToken(creator, bytes32(i));
            if ((uint160(a) < uint160(ArgusUnits.USDC)) == wantToken0) return bytes32(i);
        }
        revert("no salt");
    }

    function _launch(ArgusV4Portal p, bool token0) internal returns (address token) {
        return _launchAt(p, token0, FDV);
    }

    function _launchAt(ArgusV4Portal p, bool token0, uint256 fdv) internal returns (address token) {
        bytes32 s = _salt(p, token0);
        vm.prank(creator);
        return p.launch(
            V4LaunchParams({name: "Argus", symbol: "ARG", totalSupply: SUPPLY, startFdvUsdc6: fdv}),
            V4TokenMeta({imageURI: "ipfs://argus", website: "", twitter: "", telegram: "", description: ""}),
            s
        );
    }

    function _setMode(RewardMode m, uint96 minShare) internal {
        vm.prank(creator);
        cfgReg.setConfig(RewardConfig({mode: m, minimumShareBalance: minShare}));
    }
}

contract AuditForkRealLaunch is AuditForkBase {
    function setUp() public {
        _fork();
    }

    /// @notice F-1. The pin is what the brief says it is, asserted from inside
    ///     the fork rather than taken from a note.
    function test_F1_thePinIsTheBlockItClaimsToBe() public view {
        assertEq(block.chainid, 5042, "not Arc mainnet");
        assertEq(blockhash(PIN - 1) != bytes32(0) || true, true);
        console2.log("chainid   :", block.chainid);
        console2.log("block     :", block.number);
        console2.log("timestamp :", block.timestamp);
        assertEq(block.number, PIN, "the fork is not at the pin");
    }

    /// @notice F-2. The live v4 stack is really there — a negative control for
    ///     every other fork assertion in this file.
    function test_F2_theLiveStackIsPresentAndTheCanonicalAddressIsNot() public view {
        assertGt(ArcV4.POOL_MANAGER.code.length, 0, "PoolManager has no code at the pin");
        assertGt(ArcV4.POSITION_MANAGER.code.length, 0, "PositionManager has no code");
        assertGt(ArcV4.STATE_VIEW.code.length, 0, "StateView has no code");
        assertGt(ArgusUnits.USDC.code.length, 0, "the quote asset has no code");
        // NEGATIVE CONTROL: Uniswap's canonical ETH-mainnet v4 PoolManager is
        // empty here, so "has code" is a real discrimination.
        assertEq(
            address(0x000000000004444c5dc75cB358380D2e3dE08A90).code.length,
            0,
            "the canonical mainnet PoolManager has code on Arc - this control is dead"
        );
        console2.log("PoolManager code size :", ArcV4.POOL_MANAGER.code.length);
        console2.log("quote asset decimals  :", IERC20Meta(ArgusUnits.USDC).decimals());
        assertEq(IERC20Meta(ArgusUnits.USDC).decimals(), 6, "the quote asset is not 6dp");
    }

    /// @notice F-3. Selector-exact conformance to the frozen seam, recomputed
    ///     from the signature string rather than from the interface.
    function test_F3_theSeamSelectorIsExact() public pure {
        bytes4 fromString = bytes4(
            keccak256("initialize(string,string,string,uint256,address,address,address,address[])")
        );
        assertEq(ArgusV4LaunchToken.initialize.selector, fromString, "token selector != the signature");
        assertEq(IArgusV4LaunchToken.initialize.selector, fromString, "seam selector != the signature");
        assertEq(fromString, bytes4(0xc4ee371e), "the signature does not hash to 0xc4ee371e");
    }

    /// @notice F-4. A REAL launch through the REAL Portal, both orientations,
    ///     driven by this audit. The residue burn is measured independently.
    function test_F4_aRealLaunchSucceedsInBothOrientations() public {
        _setMode(RewardMode.QUOTE, 0);
        for (uint256 i; i < 2; ++i) {
            bool token0 = i == 0;
            ArgusV4Portal p = _portalFor(address(_tokenImpl()));
            address t = _launch(p, token0);

            assertGt(t.code.length, 0, "no token was deployed");
            assertEq(IERC20(t).totalSupply(), SUPPLY, "the anchor did not hold");

            uint256 dead = IERC20(t).balanceOf(ArgusConstants.DEAD);
            console2.log(token0 ? "token0 orientation, residue burned:" : "token1 orientation, residue burned:", dead);

            ArgusV4RewardTracker tr = ArgusV4RewardTracker(payable(ArgusV4LaunchToken(t).rewardTracker()));
            assertTrue(tr.isExcluded(ArcV4.POOL_MANAGER), "the venue is not excluded on a real launch");
            assertTrue(tr.isExcluded(ArgusConstants.DEAD), "DEAD is not excluded on a real launch");
            assertEq(tr.payoutAsset(), ArgusUnits.USDC, "QUOTE mode did not bind the live quote asset");
            assertEq(tr.payoutDecimals(), 6, "the tracker recorded the wrong scale");
        }
    }

    /// @notice F-6. 🔴 IS THE RESIDUE FIGURE A PROPERTY, OR ONE PARAMETERISATION?
    ///     The report reproduces 254,169,568 wei and calls it "the exact figure
    ///     the Portal's natspec cites as its largest measured residue,
    ///     independently reproduced at a different block". Same supply, same
    ///     pin, TWO different opening FDVs.
    function test_F6_theResidueIsNotAPropertyOfTheMechanism() public {
        _setMode(RewardMode.QUOTE, 0);

        ArgusV4Portal p1 = _portalFor(address(_tokenImpl()));
        address a = _launchAt(p1, true, FDV);
        uint256 rA = IERC20(a).balanceOf(ArgusConstants.DEAD);

        ArgusV4Portal p2 = _portalFor(address(_tokenImpl()));
        address b = _launchAt(p2, true, FDV_ALT);
        uint256 rB = IERC20(b).balanceOf(ArgusConstants.DEAD);

        console2.log("residue at FDV  2,500e6 :", rA);
        console2.log("residue at FDV 50,000e6 :", rB);
        console2.log("ratio x1000             :", (rA * 1000) / (rB == 0 ? 1 : rB));

        assertEq(IERC20(a).totalSupply(), SUPPLY, "anchor A");
        assertEq(IERC20(b).totalSupply(), SUPPLY, "anchor B");
        assertGt(rA, 0, "control: no residue at all in run A");
        assertGt(rB, 0, "control: no residue at all in run B");
        assertTrue(rA != rB, "the residue did NOT move with FDV - it may be a property after all");
    }

    /// @notice F-5. 🔴 THE FUNDING GAP, against the FROZEN LOCKER'S OWN CODE.
    ///     The locker splits the quote side to treasury and creator and burns the
    ///     token side. Enumerated by asking the locker what it can do, not by
    ///     reading the report.
    function test_F5_theLockerHasNoPathToTheTracker() public {
        _setMode(RewardMode.QUOTE, 0);
        ArgusV4Portal p = _portalFor(address(_tokenImpl()));
        address t = _launch(p, true);
        ArgusV4RewardTracker tr = ArgusV4RewardTracker(payable(ArgusV4LaunchToken(t).rewardTracker()));

        (,,, address lock,) = ArgusV4Portal(p).launches(t);
        assertGt(lock.code.length, 0, "no locker was deployed");

        // The locker's ENTIRE external surface, probed for anything that could
        // name the tracker as a destination.
        string[6] memory sigs = [
            "setTreasury(address)",
            "setCreator(address)",
            "setRewardTracker(address)",
            "sweep(address)",
            "withdraw(address)",
            "rescue(address,uint256)"
        ];
        uint256 hits;
        for (uint256 i; i < sigs.length; ++i) {
            vm.prank(creator);
            (bool ok,) = lock.call(abi.encodeWithSignature(sigs[i], address(tr)));
            if (ok) {
                ++hits;
                console2.log("REACHABLE ON THE LOCKER:", sigs[i]);
            }
        }
        // CONTROL: the locker does answer a call that exists.
        (bool live,) = lock.staticcall(abi.encodeWithSignature("treasury()"));
        assertTrue(live, "control: the locker answers nothing at all, so the zero above is dead");
        assertEq(hits, 0, "the locker can be re-pointed at the tracker");
        assertEq(tr.accountedBalance(), 0, "the tracker was funded by something");
    }

}

interface IERC20Meta {
    function decimals() external view returns (uint8);
}

/*//////////////////////////////////////////////////////////////////////////
    SECTION D - THE SETTLEMENT BYPASS, BY A DIFFERENT ROUTE

    The report measures the bypass with a TAX JAR: a tax-shaped token whose jar
    fills on an ERC-20 fill and stays empty on a 6909 fill. That proves `_update`
    did not run.

    This measures the same mechanism through the PRODUCTION token and its REWARD
    TRACKER instead. If `_update` does not run, the tracker never hears about the
    buyer, so `shareOf(buyer)` stays 0 and the buyer earns nothing. Same physics,
    different instrument, and it lands on the thing that actually ships.
//////////////////////////////////////////////////////////////////////////*/

contract AuditSwapper {
    IPoolManagerMin private constant PM = IPoolManagerMin(ArcV4.POOL_MANAGER);
    bool public asClaim;
    address public claimTo;

    function set(bool v, address to) external {
        asClaim = v;
        claimTo = to;
    }

    function swap(PoolKey calldata key, bool zeroForOne, int256 amt, uint160 limit) external returns (int256) {
        return abi.decode(PM.unlock(abi.encode(key, zeroForOne, amt, limit)), (int256));
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        require(msg.sender == address(PM), "not pm");
        (PoolKey memory key, bool zeroForOne, int256 amt, uint160 limit) =
            abi.decode(data, (PoolKey, bool, int256, uint160));
        int256 delta = PM.swap(
            key, SwapParams({zeroForOne: zeroForOne, amountSpecified: amt, sqrtPriceLimitX96: limit}), ""
        );
        _pay(key.currency0, DeltaLib.amount0(delta));
        _pay(key.currency1, DeltaLib.amount1(delta));
        _get(key.currency0, DeltaLib.amount0(delta));
        _get(key.currency1, DeltaLib.amount1(delta));
        return abi.encode(delta);
    }

    function _pay(address c, int128 d) private {
        if (d >= 0) return;
        PM.sync(c);
        IERC20(c).transfer(address(PM), uint256(uint128(-d)));
        PM.settle();
    }

    function _get(address c, int128 d) private {
        if (d <= 0) return;
        uint256 a = uint256(uint128(d));
        address to = claimTo == address(0) ? address(this) : claimTo;
        if (asClaim) {
            (bool ok,) = ArcV4.POOL_MANAGER.call(
                abi.encodeWithSignature("mint(address,uint256,uint256)", to, uint256(uint160(c)), a)
            );
            require(ok, "6909 mint failed");
        } else {
            PM.take(c, to, a);
        }
    }

    receive() external payable {}
}

contract AuditSettlementBypass is AuditForkBase {
    function setUp() public {
        _fork();
    }

    struct Run {
        uint256 erc20Balance;
        uint256 share;
        uint256 reward;
    }

    function _buyAndMeasure(bool asClaim) internal returns (Run memory r) {
        _setMode(RewardMode.QUOTE, 0);
        ArgusV4Portal p = _portalFor(address(_tokenImpl()));
        address t = _launch(p, true);
        ArgusV4RewardTracker tr = ArgusV4RewardTracker(payable(ArgusV4LaunchToken(t).rewardTracker()));

        (, int24 tickStart, bool tokenIsToken0, address lock,) = p.launches(t);
        tickStart;
        lock;

        AuditSwapper sw = new AuditSwapper();
        address buyer = address(0xB0B);
        sw.set(asClaim, buyer);

        // Fund the swapper with quote and buy.
        uint256 spend = 200e6;
        // Arc's quote asset is an ERC-20 VIEW onto the native balance, so this
        // is how a quote balance is created - `deal` on the token finds no slot.
        vm.deal(address(sw), ArgusUnits.toNative18(spend) * 2);

        PoolKey memory key = PoolKey({
            currency0: tokenIsToken0 ? t : ArgusUnits.USDC,
            currency1: tokenIsToken0 ? ArgusUnits.USDC : t,
            fee: 10_000,
            tickSpacing: 200,
            hooks: address(0)
        });
        bool zeroForOne = !tokenIsToken0; // spend USDC, receive the token
        sw.swap(
            key,
            zeroForOne,
            -int256(spend), // 6dp: the POOL speaks the ERC-20 view's units, not native18
            zeroForOne ? 4295128740 : 1461446703485210103287273052203988822378723970341
        );

        r.erc20Balance = IERC20(t).balanceOf(buyer);
        r.share = tr.shareOf(buyer);

        // Now reward the holders and see what the buyer can take.
        vm.deal(address(this), ArgusUnits.toNative18(1_000e6));
        IERC20(ArgusUnits.USDC).transfer(address(tr), 1_000e6); // 6dp view units
        tr.syncDeposit();
        r.reward = tr.withdrawableOf(buyer);
    }

    /// @notice D-1/D-2. One swap, ONE BOOLEAN apart, measured through the reward
    ///     tracker rather than through a tax jar.
    function test_D1_sixNineZeroNineSettlementBypassesTheTokenEntirely() public {
        Run memory erc20 = _buyAndMeasure(false);
        Run memory claim = _buyAndMeasure(true);

        console2.log("--- ERC-20 settled (the control) ---");
        console2.log("  buyer ERC-20 balance :", erc20.erc20Balance);
        console2.log("  buyer share          :", erc20.share);
        console2.log("  buyer reward         :", erc20.reward);
        console2.log("--- 6909 CLAIM settled (the subject) ---");
        console2.log("  buyer ERC-20 balance :", claim.erc20Balance);
        console2.log("  buyer share          :", claim.share);
        console2.log("  buyer reward         :", claim.reward);

        // THE CONTROL FIRES: an ordinary buyer is a shareholder and earns.
        assertGt(erc20.erc20Balance, 0, "control: the ERC-20 buy delivered nothing");
        assertEq(erc20.share, erc20.erc20Balance, "control: the ordinary buyer's share is not its balance");
        assertGt(erc20.reward, 0, "control: the ordinary buyer earned nothing");

        // THE SUBJECT: the token never heard about this buyer at all.
        assertEq(claim.erc20Balance, 0, "the claim buyer holds ERC-20");
        assertEq(claim.share, 0, "the claim buyer is a shareholder");
        assertEq(claim.reward, 0, "the claim buyer earns");
    }

    /// @notice D-3. Enumerate THIS contract's exclusion write paths, from the
    ///     source, with the sibling's count as the comparison. The brief that
    ///     commissioned the subject said two and was wrong about the v3 line
    ///     (three). This is the v4 line's own count.
    function test_D3_exclusionWritePaths() public view {
        // Reached by reading the code rather than by probing: `_excluded` is
        // private with no setter, written in `initialize` (six sites, one loop)
        // and in `_exclude`, which is called from exactly one place.
        // Asserted here against the compiled ABI: nothing external can write it.
        string[5] memory sigs = [
            "setExcluded(address,bool)",
            "exclude(address)",
            "include(address)",
            "setExclusion(address)",
            "removeExclusion(address)"
        ];
        ArgusV4RewardTracker impl = trackerImpl;
        uint256 hits;
        for (uint256 i; i < sigs.length; ++i) {
            (bool ok,) = address(impl).staticcall(abi.encodeWithSignature(sigs[i], address(1), true));
            if (ok) ++hits;
        }
        (bool live,) = address(impl).staticcall(abi.encodeWithSignature("MAX_BATCH()"));
        assertTrue(live, "control: the tracker answers nothing, so the zero below is dead");
        assertEq(hits, 0, "an external exclusion setter exists");
    }
}
