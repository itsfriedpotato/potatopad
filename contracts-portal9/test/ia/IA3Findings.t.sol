// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Vm} from "forge-std/Vm.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "v4-core/interfaces/callback/IUnlockCallback.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {DeltaResolver} from "v4-periphery/src/base/DeltaResolver.sol";
import {ArgusV6LaneExecutor} from "../../src/ArgusV6LaneExecutor.sol";
import {ArgusV6Fees} from "../../src/libraries/ArgusV6Fees.sol";
import {IArgusV6LaneExecutor} from "../../src/interfaces/IArgusV6LaneExecutor.sol";
import {LaunchRecord, Lane} from "../../src/types/ArgusV6Types.sol";
import {FullLineUnitBase} from "../fullline/FullLineUnitBase.sol";

/// @notice IA-3 helper: anyone's `PoolManager.donate` to a launch pool. Launch hooks carry no before-donate flag
///         (`ArgusV6TaxHook.HOOK_FLAGS` = 0x28CC), so the PoolManager calls no hook and the donation accrues as fees to
///         the only in-range position: the launch's own locked position.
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

/// @title IA3Findings - IA-3 PoCs (IA_SCOPE §9.2). Each test PASSES while its finding exists.
/// @notice Real full line, unit environment (`FullLineUnitBase`): every contract is real except the lock vault
///         (`MockLockVault`, R-LV-1 placeholder; not on any path these tests exercise).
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

    function _donate(address token, uint256 quoteAmt) internal {
        (PoolKey memory k, bool q0) = _key(token);
        (uint256 a0, uint256 a1) = q0 ? (quoteAmt, uint256(0)) : (uint256(0), quoteAmt);
        _give(USDC, address(donor), quoteAmt);
        donor.donate(k, a0, a1);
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
    /// @notice IA3-001. Calibrated on the same launch and the same 20 windows: without a donation every LIQUIDITY crank
    ///         executes (the largest quote leg one of them pays into the position is `maxQ`; it plateaus, being
    ///         bucket-bound). With `5 x maxQ` of USDC
    ///         donated to the pool first (no hook runs: `HOOK_FLAGS` has no before-donate bit), every one of those
    ///         LIQUIDITY cranks reverts with the PositionManager's `DeltaNotNegative` (its SETTLE(OPEN_DELTA) sees the
    ///         donated fees exceed the add's principal), `crank(token)` reverts with it, and BUY keeps running, so the
    ///         LIQUIDITY budget only grows. No skip, no event: the freeze is invisible on chain.
    function test_IA3_001_donationFreezesLiquidityLane() public {
        address token = _readyLaunch();
        uint256 snap = vm.snapshotState();
        Windows memory ctl = _windows(token, 20);
        assertEq(ctl.executed, 21, "control: every LIQUIDITY crank executes without a donation");
        assertEq(ctl.deltaReverts + ctl.otherReverts, 0);
        vm.revertToState(snap);

        uint256 donation = 5 * ctl.maxQuoteAdded;
        _donate(token, donation);
        uint256 budget0 = _escrow(token).laneBudget(Lane.LIQUIDITY);
        vm.prank(KEEPER, KEEPER);
        try _ex().crank(token) {
            fail("expected crank(token) to revert");
        } catch (bytes memory err) {
            assertEq(_selector(err), DeltaResolver.DeltaNotNegative.selector, "crank(token) dies with LIQUIDITY");
        }
        Windows memory atk = _windows(token, 20);
        assertEq(atk.deltaReverts, 21, "every LIQUIDITY crank of the same 21 reverts");
        assertEq(atk.executed + atk.otherReverts, 0);
        uint256 budget1 = _escrow(token).laneBudget(Lane.LIQUIDITY);
        assertGt(budget1, budget0, "the frozen LIQUIDITY budget keeps growing");
        (,, uint32 lb,) = _ex().launchState(token);
        assertGt(lb, 0, "BUY still executes through crankBuy");
        emit log_named_uint("control: largest LIQUIDITY quote leg, 21 cranks (USDC raw)", ctl.maxQuoteAdded);
        emit log_named_uint("donation (USDC raw)", donation);
        emit log_named_uint("LIQUIDITY budget at the donation (USDC raw)", budget0);
        emit log_named_uint("LIQUIDITY budget frozen after 20 windows (USDC raw)", budget1);
    }

    // ================================================================ IA3-002
    /// @notice IA3-002. A donation BELOW the add's principal does not revert: `increaseLiquidity` collects it as fees,
    ///         SWEEP returns it to the executor, and `_addLiquidity` measures `quoteAdded` by what came back, so the
    ///         event under-reports the LP quote by exactly the donation and `refundBudget` books the donation into the
    ///         LIQUIDITY lane (it decrements `drawn[LIQUIDITY]`), outside R-ESC-1's split.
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
        _donate(token, donation);
        Windows memory w;
        _liq(token, w);
        assertEq(w.executed, 1, "the crank executes");
        assertApproxEqAbs(
            w.maxQuoteAdded, ctl.maxQuoteAdded - donation, 2, "LiquidityAdded.quoteAdded short by the donation"
        );
        assertApproxEqAbs(
            _escrow(token).laneBudget(Lane.LIQUIDITY),
            budgetCtl + donation,
            2,
            "the donation lands in the LIQUIDITY lane through refundBudget"
        );
        assertEq(IERC20(USDC).balanceOf(executor), 0, "the executor keeps nothing");
    }
}
