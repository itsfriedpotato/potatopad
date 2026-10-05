// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Vm} from "forge-std/Vm.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "v4-core/interfaces/callback/IUnlockCallback.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {IHooks} from "v4-core/interfaces/IHooks.sol";
import {Hooks} from "v4-core/libraries/Hooks.sol";
import {CustomRevert} from "v4-core/libraries/CustomRevert.sol";
import {IArgusV6LaneExecutor} from "../../src/interfaces/IArgusV6LaneExecutor.sol";
import {LaunchRecord, Lane} from "../../src/types/ArgusV6Types.sol";
import {FullLineUnitBase} from "../fullline/FullLineUnitBase.sol";

/// @notice IA-1 helper: any account donates to a v4 pool through `PoolManager.donate` and pays for it in the same unlock.
///         Since IA-R1 the launch hook carries BEFORE_DONATE (0x28EC) and refuses it; on ia-base (0x28CC) nothing gated it.
contract IA1Donor is IUnlockCallback {
    IPoolManager public immutable pm;

    constructor(IPoolManager pm_) {
        pm = pm_;
    }

    function donate(PoolKey calldata key, uint256 a0, uint256 a1) external {
        pm.unlock(abi.encode(key, a0, a1));
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        (PoolKey memory key, uint256 a0, uint256 a1) = abi.decode(data, (PoolKey, uint256, uint256));
        pm.donate(key, a0, a1, "");
        if (a0 != 0) _pay(key.currency0, a0);
        if (a1 != 0) _pay(key.currency1, a1);
        return "";
    }

    function _pay(Currency c, uint256 amount) internal {
        pm.sync(c);
        // forge-lint: disable-next-line(erc20-unchecked-transfer)
        IERC20(Currency.unwrap(c)).transfer(address(pm), amount);
        pm.settle();
    }
}

/// @notice IA-1 findings PoCs (docs/portal9/audit/IA1_FINDINGS.md), flipped into regression tests by IA-R1: each now
///         asserts the FIXED behaviour and fails on ia-base. Fixture: the full line, unit environment (`FullLineUnitBase`: every contract real except
///         the lock vault, which these tests do not reach).
contract IA1FindingsTest is FullLineUnitBase {
    address constant GRIEFER = address(0x6B1EF);

    /// @dev A USDC launch (WALLET payout), past the snipe window, four rounds of public trading, reference settled.
    function _tradedLaunch() internal returns (address token) {
        (token,) = _launch(_params(CREATOR, USDC, _wallet(W)), CREATOR);
        _next(10);
        _tradeRounds(token, 4, 300e6);
    }

    /// @dev The quote the locker actually added in the `crankLiquidity` just run (`LiquidityAdded.quoteAdded`).
    function _quoteAdded(Vm.Log[] memory logs) internal view returns (uint256 q) {
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter == executor && logs[i].topics[0] == IArgusV6LaneExecutor.LiquidityAdded.selector) {
                (,, q,,) = abi.decode(logs[i].data, (uint256, uint256, uint256, uint256, uint128));
            }
        }
    }

    // ================================================================ IA1-001
    /// @notice IA1-001 (regression since IA-R1). Was: a donation to the launch pool, credited to the locker's position
    ///         as fees, made the add's PositionManager delta POSITIVE, so the locker's `SETTLE(currency, OPEN_DELTA,
    ///         false)` reverted `DeltaNotNegative` and every LIQUIDITY crank (and `crank(token)`) reverted. Fixed in two
    ///         layers (v2.24 §0.16): the hook carries BEFORE_DONATE and `beforeDonate` refuses every donation (asserted
    ///         here), and the locker resolves a credit if one ever reaches it (`test/ia/IAR1LockerCredit.t.sol`).
    ///         Same scenario as the PoC: the griefer's donation of twice the crank's quote leg reverts in the
    ///         PoolManager with the hook's `DonationRefused`, and the LIQUIDITY crank and `crank(token)` execute, then
    ///         keep executing after four more rounds of trading, the position growing each time.
    ///         Fails on ia-base (`4f507edc`): there the donation succeeds and the cranks revert.
    function test_IA1_001_donationBricksLiquidityCrank() public {
        address token = _tradedLaunch();
        LaunchRecord memory r = portal.launches(token);
        (PoolKey memory key, bool q0) = _key(token);
        IArgusV6LaneExecutor ex = IArgusV6LaneExecutor(executor);

        // Control: K blocks on, the keeper's LIQUIDITY crank executes and adds `qAdd` quote.
        _next(10);
        uint256 snap = vm.snapshotState();
        vm.recordLogs();
        vm.prank(KEEPER, KEEPER);
        ex.crankLiquidity(token);
        uint256 qAdd = _quoteAdded(vm.getRecordedLogs());
        assertGt(qAdd, 0, "control: the LIQUIDITY crank executed and added quote");
        vm.revertToState(snap);

        // The griefer tries to donate twice the quote that crank would have added, in the quote: refused.
        uint256 d = 2 * qAdd;
        IA1Donor donor = new IA1Donor(pm);
        _give(USDC, address(donor), d);
        vm.prank(GRIEFER, GRIEFER);
        vm.expectRevert(_donationRefused(r.hook));
        donor.donate(key, q0 ? d : 0, q0 ? 0 : d);
        // The launch-token side is refused the same way (nothing is paid before the hook runs).
        vm.prank(GRIEFER, GRIEFER);
        vm.expectRevert(_donationRefused(r.hook));
        donor.donate(key, q0 ? 0 : 1e18, q0 ? 1e18 : 0);

        uint256 budget0 = _escrow(token).laneBudget(Lane.LIQUIDITY);
        uint128 liq0 = posm.getPositionLiquidity(r.positionId);
        vm.prank(KEEPER, KEEPER);
        ex.crankLiquidity(token);
        uint128 liq1 = posm.getPositionLiquidity(r.positionId);
        assertGt(liq1, liq0, "the LIQUIDITY crank executes and grows the position");

        // It stays live: more public trading, later blocks, `crank(token)` executes both groups.
        _tradeRounds(token, 4, 300e6);
        _next(10);
        assertGt(_escrow(token).laneBudget(Lane.LIQUIDITY), 0, "the lane has budget");
        vm.prank(KEEPER, KEEPER);
        ex.crank(token);
        (,, uint32 lb, uint32 ll) = ex.launchState(token);
        assertEq(lb, vm.getBlockNumber(), "crank(token): BUY executed");
        assertEq(ll, vm.getBlockNumber(), "crank(token): LIQUIDITY executed");
        assertGt(posm.getPositionLiquidity(r.positionId), liq1, "the launch's own position keeps growing");
        emit log_named_uint("liquidity crank quote leg (USDC raw)", qAdd);
        emit log_named_uint("refused donation (USDC raw)", d);
        emit log_named_uint("LIQUIDITY lane budget before the cranks (USDC raw)", budget0);
    }

    /// @dev The PoolManager's wrapping of the hook's `DonationRefused()` (v4-core `Hooks.callHook`). The selector is
    ///      spelled out (not `IArgusV6TaxHook.DonationRefused.selector`) so this file also compiles against ia-base.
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
