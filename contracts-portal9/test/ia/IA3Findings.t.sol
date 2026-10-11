// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Vm} from "forge-std/Vm.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "v4-core/interfaces/callback/IUnlockCallback.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {IHooks} from "v4-core/interfaces/IHooks.sol";
import {Hooks} from "v4-core/libraries/Hooks.sol";
import {CustomRevert} from "v4-core/libraries/CustomRevert.sol";
import {DeltaResolver} from "v4-periphery/src/base/DeltaResolver.sol";
import {ArgusV6LaneExecutor} from "../../src/ArgusV6LaneExecutor.sol";
import {ArgusV6Fees} from "../../src/libraries/ArgusV6Fees.sol";
import {IArgusV6LaneExecutor} from "../../src/interfaces/IArgusV6LaneExecutor.sol";
import {LaunchRecord, Lane} from "../../src/types/ArgusV6Types.sol";
import {FullLineUnitBase} from "../fullline/FullLineUnitBase.sol";

/// @notice IA-3 helper: anyone's `PoolManager.donate` to a launch pool. On ia-base launch hooks carried no before-donate
///         flag (0x28CC), so the donation accrued as fees to the launch's own locked position; since IA-R1 the hook
///         carries BEFORE_DONATE (0x28EC) and refuses it.
contract IA3Donor is IUnlockCallback {
    using SafeERC20 for IERC20;

    IPoolManager internal immutable pm;

    constructor(IPoolManager pm_) {
        pm = pm_;
    }

    function donate(PoolKey memory key, uint256 amount0, uint256 amount1) external {
        pm.unlock(abi.encode(key, amount0, amount1));
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        require(msg.sender == address(pm), "pm only");
        (PoolKey memory key, uint256 a0, uint256 a1) = abi.decode(data, (PoolKey, uint256, uint256));
        pm.donate(key, a0, a1, "");
        _pay(key.currency0, a0);
        _pay(key.currency1, a1);
        return "";
    }

    function _pay(Currency c, uint256 amount) internal {
        if (amount == 0) return;
        pm.sync(c);
        IERC20(Currency.unwrap(c)).safeTransfer(address(pm), amount);
        pm.settle();
    }
}

/// @title IA3Findings - IA-3 PoCs (IA_SCOPE §9.2), flipped into regression tests by IA-R1: each asserts the FIXED
///        behaviour and fails on ia-base.
/// @notice Real full line, unit environment (`FullLineUnitBase`): every contract is real except the lock vault
///         (`MockVestingVault`, the vesting-vault slot stand-in; not on any path these tests exercise).
contract IA3FindingsTest is FullLineUnitBase {
    IA3Donor internal donor;

    function setUp() public override {
        super.setUp();
        donor = new IA3Donor(pm);
    }

    /// @dev A USDC launch with lane income and a converged reference, ready for both crank groups.
    function _readyLaunch() internal returns (address token) {
        token = _launchOne(USDC, _wallet(W));
        _next(10);
        _tradeRounds(token, 4, 300e6);
        _next(ArgusV6Fees.K);
    }

    function _selector(bytes memory err) internal pure returns (bytes4 s) {
        if (err.length >= 4) {
            assembly {
                s := mload(add(err, 0x20))
            }
        }
    }

    struct Windows {
        uint256 executed;
        uint256 deltaReverts;
        uint256 otherReverts;
        uint256 maxQuoteAdded;
        uint256 maxTokensAdded;
    }

    /// @dev One LIQUIDITY crank by the keeper; parses `LiquidityAdded` (quoteAdded, tokensAdded) when it executes.
    function _liq(address token, Windows memory w) internal {
        ArgusV6LaneExecutor e = _ex();
        vm.recordLogs();
        vm.prank(KEEPER, KEEPER);
        try e.crankLiquidity(token) {
            Vm.Log[] memory logs = vm.getRecordedLogs();
            for (uint256 i; i < logs.length; ++i) {
                if (logs[i].emitter != address(e) || logs[i].topics[0] != IArgusV6LaneExecutor.LiquidityAdded.selector)
                {
                    continue;
                }
                (,, uint256 qa, uint256 ta,) = abi.decode(logs[i].data, (uint256, uint256, uint256, uint256, uint128));
                ++w.executed;
                if (qa > w.maxQuoteAdded) w.maxQuoteAdded = qa;
                if (ta > w.maxTokensAdded) w.maxTokensAdded = ta;
            }
        } catch (bytes memory err) {
            if (_selector(err) == DeltaResolver.DeltaNotNegative.selector) ++w.deltaReverts;
            else ++w.otherReverts;
        }
    }

    /// @dev The first LIQUIDITY crank, then `n` windows of public trading (2 rounds of 300 USDC), a BUY crank and a
    ///      LIQUIDITY crank each, one BUCKET_WINDOW apart.
    function _windows(address token, uint256 n) internal returns (Windows memory w) {
        _liq(token, w);
        for (uint256 i; i < n; ++i) {
            _tradeRounds(token, 2, 300e6);
            _next(ArgusV6Fees.BUCKET_WINDOW);
            vm.prank(KEEPER, KEEPER);
            _ex().crankBuy(token);
            _next(ArgusV6Fees.K);
            _liq(token, w);
        }
    }

    // ================================================================ IA3-001
    /// @notice IA3-001 (regression since IA-R1). Was: with `5 x maxQ` of USDC donated to the pool first (no hook ran),
    ///         every one of the 21 LIQUIDITY cranks reverted `DeltaNotNegative`, `crank(token)` with it, and the
    ///         LIQUIDITY budget only grew. Now the hook carries BEFORE_DONATE (0x28EC) and refuses the donation, so the
    ///         same 20 windows run exactly as the undonated control: 21 of 21 LIQUIDITY cranks execute with the same
    ///         largest quote leg, `crank(token)` executes, and nothing reverts. Fails on ia-base (`4f507edc`).
    function test_IA3_001_donationFreezesLiquidityLane() public {
        address token = _readyLaunch();
        uint256 snap = vm.snapshotState();
        Windows memory ctl = _windows(token, 20);
        assertEq(ctl.executed, 21, "control: every LIQUIDITY crank executes without a donation");
        assertEq(ctl.deltaReverts + ctl.otherReverts, 0);
        vm.revertToState(snap);

        uint256 donation = 5 * ctl.maxQuoteAdded;
        (bool donated, bytes memory err) = _tryDonate(token, donation);
        assertFalse(donated, "the donation is refused");
        assertEq(err, _donationRefused(portal.launches(token).hook), "by the hook's beforeDonate (DonationRefused)");
        uint256 snap2 = vm.snapshotState();
        vm.prank(KEEPER, KEEPER);
        _ex().crank(token);
        (,, uint32 lb, uint32 ll) = _ex().launchState(token);
        assertEq(lb, vm.getBlockNumber(), "crank(token): BUY executes");
        assertEq(ll, vm.getBlockNumber(), "crank(token): LIQUIDITY executes");
        vm.revertToState(snap2);
        Windows memory atk = _windows(token, 20);
        assertEq(atk.executed, 21, "every LIQUIDITY crank of the same 21 executes");
        assertEq(atk.deltaReverts + atk.otherReverts, 0, "none reverts");
        assertEq(atk.maxQuoteAdded, ctl.maxQuoteAdded, "exactly as the control");
        emit log_named_uint("control: largest LIQUIDITY quote leg, 21 cranks (USDC raw)", ctl.maxQuoteAdded);
        emit log_named_uint("refused donation (USDC raw)", donation);
    }

    // ================================================================ IA3-002
    /// @notice IA3-002 (regression since IA-R1). Was: a donation BELOW the add's principal was collected as fees inside
    ///         the add, `LiquidityAdded.quoteAdded` under-reported the LP quote by exactly the donation and the donation
    ///         was booked into the LIQUIDITY lane. Now the donation is refused (hook), so the crank adds and reports
    ///         exactly what the undonated control does. Fails on ia-base (`4f507edc`). The reporting fix itself (with a
    ///         credit present, `quoteAdded` / `tokensAdded` are the principal the locker measured) is asserted with a
    ///         credit made without a donation in `test/ia/IAR1LockerCredit.t.sol`.
    function test_IA3_002_smallDonationMisreportedAndBookedToLiquidity() public {
        address token = _readyLaunch();
        uint256 snap = vm.snapshotState();
        Windows memory ctl;
        _liq(token, ctl);
        uint256 budgetCtl = _escrow(token).laneBudget(Lane.LIQUIDITY);
        assertEq(ctl.executed, 1);
        vm.revertToState(snap);

        uint256 donation = ctl.maxQuoteAdded / 4;
        assertGt(donation, 0);
        (bool donated,) = _tryDonate(token, donation);
        assertFalse(donated, "the donation is refused");
        Windows memory w;
        _liq(token, w);
        assertEq(w.executed, 1, "the crank executes");
        assertEq(w.maxQuoteAdded, ctl.maxQuoteAdded, "LiquidityAdded.quoteAdded is the control's principal");
        assertEq(_escrow(token).laneBudget(Lane.LIQUIDITY), budgetCtl, "nothing extra lands in the LIQUIDITY lane");
        assertEq(IERC20(USDC).balanceOf(executor), 0, "the executor keeps nothing");
    }

    /// @dev Tries the donation; returns whether it went through and the revert data if not.
    function _tryDonate(address token, uint256 quoteAmt) internal returns (bool ok, bytes memory err) {
        (PoolKey memory k, bool q0) = _key(token);
        (uint256 a0, uint256 a1) = q0 ? (quoteAmt, uint256(0)) : (uint256(0), quoteAmt);
        _give(USDC, address(donor), quoteAmt);
        try donor.donate(k, a0, a1) {
            ok = true;
        } catch (bytes memory e) {
            err = e;
        }
    }

    /// @dev The PoolManager's wrapping of the hook's `DonationRefused()` (v4-core `Hooks.callHook`). The selector is
    ///      spelled out so this file also compiles against ia-base.
    function _donationRefused(address hook) internal pure returns (bytes memory) {
        return abi.encodeWithSelector(
            CustomRevert.WrappedError.selector,
            hook,
            IHooks.beforeDonate.selector,
            abi.encodeWithSelector(bytes4(keccak256("DonationRefused()"))),
            abi.encodeWithSelector(Hooks.HookCallFailed.selector)
        );
    }
}
