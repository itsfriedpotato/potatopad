// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Vm} from "forge-std/Vm.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ArgusV6Escrow} from "../../src/ArgusV6Escrow.sol";
import {IArgusV6FeeRouter} from "../../src/interfaces/IArgusV6FeeRouter.sol";
import {IArgusV6Basket} from "../../src/interfaces/IArgusV6Baskets.sol";
import {LaunchParams, LaunchRecord, PayoutConfig, PayoutMode, RouterLeg} from "../../src/types/ArgusV6Types.sol";
import {FullLineBase} from "./FullLineBase.sol";

/// @notice R14 end-to-end flow on the full line, shared by the unit and Arc-fork suites. One call runs, on one quote:
///         1. six launches: WALLET, SPLIT(10), IDENTITY, each through `launch` and `launchWithPermit` (§9.2: <= 12.5M hard,
///            12M target; IA-M);
///         2. public trades on each (the real hook books every lane);
///         3. both crank groups on each by a keeper (the real executor: BUY burns every token it buys to dEaD,
///            LIQUIDITY grows the launch's own position);
///         4. dividends claimed by the holder (the real escrow pays in the quote);
///         5. creator payouts (WALLET payee, every SPLIT leg);
///         6. a CTO approved by the Safe on the WALLET launch (the real desk and registry);
///         7. a 2-of-3 identity claim of both IDENTITY launches (the real IdentityClaims and escrows);
///         8. the router: `redeem` the treasury 6909, `distribute` (a basket is unwrapped into its constituents first,
///            R-BSK-6), `withdraw` both legs.
abstract contract FullLineFlow is FullLineBase {
    uint256 constant SIGNER_PK = 0xA11CE5161;
    address constant W = address(0xC0FFEE);
    address constant APPLICANT = address(0xA991);
    address constant ID_RECIPIENT = address(0x1D1D);
    uint256 constant SUBJECT = 42;
    // IA-M (M's ruling, 2026-10-05; into the post-verify spec bump): 12M is §9.2's TARGET for a typical launch (Q-D7);
    // the hard limits are typical <= 12.5M and worst <= 15M (<= 50% of Arc's 30M block). A typical launch above the
    // target logs "TARGET EXCEEDED" and still passes.
    uint256 constant TYPICAL_GAS_TARGET = 12_000_000;
    uint256 constant TYPICAL_GAS = 12_500_000;
    uint256 constant WORST_GAS = 15_000_000;

    /// @dev The six launches of one flow, in order: WALLET/launch, WALLET/permit, SPLIT/launch, SPLIT/permit,
    ///      IDENTITY/launch, IDENTITY/permit.
    address[6] internal t6;
    uint256[6] internal gas6;

    function _launchOne(address quote, PayoutConfig memory payout) internal returns (address token) {
        (token,) = _launch(_params(CREATOR, quote, payout), CREATOR);
    }

    function _bal(address asset, address who) internal view returns (uint256) {
        return IERC20(asset).balanceOf(who);
    }

    // ================================================================ 1. launches
    function _launchSix(address quote) internal {
        address signer = vm.addr(SIGNER_PK);
        PayoutConfig[3] memory modes = [_wallet(W), _split(10, 0), _identity(X, SUBJECT)];
        string[3] memory names = ["WALLET", "SPLIT(10)", "IDENTITY"];
        for (uint256 m; m < 3; ++m) {
            for (uint256 e; e < 2; ++e) {
                address creator = e == 0 ? CREATOR : signer;
                LaunchParams memory p = _params(creator, quote, modes[m]);
                (address token, uint256 g) = e == 0 ? _launch(p, CREATOR) : _launchWithPermit(p, SIGNER_PK);
                emit log_named_uint(
                    string.concat("full-line launch gas, ", names[m], e == 0 ? ", launch" : ", launchWithPermit"), g
                );
                if (g > TYPICAL_GAS_TARGET) {
                    emit log_named_uint(
                        string.concat(
                            "TARGET EXCEEDED (typical > 12M), ", names[m], e == 0 ? ", launch" : ", launchWithPermit"
                        ),
                        g
                    );
                }
                assertLe(g, TYPICAL_GAS, "typical launch <= 12.5M (9.2 hard limit; 12M target; IA-M ruling)");
                LaunchRecord memory r = portal.launches(token);
                assertEq(r.quote, quote);
                assertEq(registry.escrowOf(token), r.escrow, "registry and Portal agree");
                assertEq(registry.creatorOfRecord(token), creator, "creator of record (R-CR-1b)");
                assertEq(ArgusV6Escrow(r.escrow).laneExecutor(), executor, "the escrow names the REAL executor");
                t6[2 * m + e] = token;
                gas6[2 * m + e] = g;
            }
        }
    }

    // ================================================================ the flow
    function _flow(address quote, uint256 unit) internal {
        _launchSix(quote);
        _next(10); // past the 3-second snipe window (R-HOOK-4)

        // 2-3. Trades, then both crank groups, on every launch.
        for (uint256 i; i < 6; ++i) {
            _tradeAndCrank(t6[i], unit);
        }

        // 4. Dividends: TRADER holds every token and claims from each escrow, paid in the quote.
        for (uint256 i; i < 6; ++i) {
            ArgusV6Escrow esc = ArgusV6Escrow(portal.launches(t6[i]).escrow);
            uint256 b0 = _bal(quote, TRADER);
            vm.prank(TRADER);
            uint256 paid = esc.claimDividends();
            assertGt(paid, 0, "dividends accrued to the holder");
            assertEq(_bal(quote, TRADER) - b0, paid, "dividends paid in the quote");
        }

        // 5. Creator payouts: the WALLET payee (by a keeper; not activity) and every SPLIT leg.
        for (uint256 i; i < 4; ++i) {
            ArgusV6Escrow esc = ArgusV6Escrow(portal.launches(t6[i]).escrow);
            uint256 accrued = esc.creatorAccrued();
            assertGt(accrued, 0, "the creator lane accrued");
            address[] memory payees = registry.payeesOf(t6[i]);
            uint256 sum0;
            for (uint256 j; j < payees.length; ++j) {
                sum0 += _bal(quote, payees[j]);
            }
            uint256 paid;
            if (payees.length == 1) {
                vm.prank(KEEPER);
                paid = esc.claimCreator();
            } else {
                for (uint256 j; j < payees.length; ++j) {
                    vm.prank(KEEPER);
                    paid += esc.claimCreatorLeg(0, j);
                }
            }
            uint256 sum1;
            for (uint256 j; j < payees.length; ++j) {
                sum1 += _bal(quote, payees[j]);
            }
            assertEq(sum1 - sum0, paid, "paid to the payees, in the quote");
            assertApproxEqAbs(paid, accrued, payees.length, "everything accrued, within per-leg flooring");
        }

        // 6. CTO on the WALLET launch.
        _cto(t6[0], unit);

        // 7. Identity claim of both IDENTITY launches, 2-of-3, paid in the quote in the same tx.
        bytes32 key = ic.identityKey(X, SUBJECT);
        uint256 owed = ArgusV6Escrow(portal.launches(t6[4]).escrow).identityOwed(key)
            + ArgusV6Escrow(portal.launches(t6[5]).escrow).identityOwed(key);
        assertGt(owed, 0, "the identity is owed");
        uint256 r0 = _bal(quote, ID_RECIPIENT);
        _claim(X, SUBJECT, ID_RECIPIENT, _two(t6[4], t6[5]));
        assertEq(_bal(quote, ID_RECIPIENT) - r0, owed, "the signed recipient gets exactly what the identity is owed");
        assertEq(ArgusV6Escrow(portal.launches(t6[4]).escrow).identityOwed(key), 0);

        // 8. The router.
        _router(quote);
    }

    /// @dev 2-3: four rounds of public trading, the reference settles, then BUY and LIQUIDITY by the keeper. Checks the
    ///      executor's effects against balances: dEaD receives tokens (the vault slot none: the BUY group is burn-only
    ///      since the lane removal, 2026-10-10), the own position grows, the executor keeps no quote.
    function _tradeAndCrank(address token, uint256 unit) internal {
        LaunchRecord memory r = portal.launches(token);
        _tradeRounds(token, 4, 300 * unit);
        uint256 dead0 = _bal(token, DEAD);
        uint256 vault0 = _bal(token, address(vault));
        uint256 liq0 = posm.getPositionLiquidity(r.positionId);
        (bool buyRan, bool liqRan, uint256 gBuy, uint256 gLiq) = _crankBoth(token);
        emit log_named_uint("crankBuy gas", gBuy);
        emit log_named_uint("crankLiquidity gas", gLiq);
        assertTrue(buyRan, "BUY executed");
        assertTrue(liqRan, "LIQUIDITY executed");
        assertGt(_bal(token, DEAD), dead0, "BUY burns to dEaD");
        assertEq(_bal(token, address(vault)), vault0, "nothing to the vault slot");
        assertGt(posm.getPositionLiquidity(r.positionId), liq0, "the launch's own position grew");
        assertEq(_bal(r.quote, executor), 0, "the executor keeps no quote");
    }

    /// @dev 6: APPLICANT buys the 10% hold and applies (250 USDC); three quiet days (a keeper's claim does not count);
    ///      the Safe approves: WALLET(APPLICANT), creator of record APPLICANT, epoch 1, 5% of supply to dEaD, the rest
    ///      back, 250 USDC to the router.
    function _cto(address token, uint256 unit) internal {
        uint256 supply = IERC20(token).totalSupply();
        uint256 hold = supply * 1_000 / 10_000;
        for (uint256 i; i < 60 && _bal(token, APPLICANT) < hold; ++i) {
            _swap(APPLICANT, token, true, 500 * unit);
            _next(1);
        }
        assertGe(_bal(token, APPLICANT), hold, "bought the hold");
        uint256 tokensBefore = _bal(token, APPLICANT);
        _give(USDC, APPLICANT, 250e6);
        vm.startPrank(APPLICANT);
        IERC20(token).approve(address(desk), type(uint256).max);
        IERC20(USDC).approve(address(desk), type(uint256).max);
        uint256 id = desk.applyForTakeover(token, 1, "tg:@new");
        vm.stopPrank();
        vm.warp(vm.getBlockTimestamp() + 4 days);
        vm.roll(vm.getBlockNumber() + 100);
        vm.prank(KEEPER);
        ArgusV6Escrow(portal.launches(token).escrow).claimCreator();
        uint256 dead0 = _bal(token, DEAD);
        uint256 ownedBefore = desk.routerFeesOwed();
        vm.prank(SAFE);
        desk.approve(token, id);
        assertEq(uint8(registry.configOf(token).mode), uint8(PayoutMode.WALLET));
        assertEq(registry.configOf(token).wallet, APPLICANT);
        assertEq(registry.creatorOfRecord(token), APPLICANT);
        assertEq(ArgusV6Escrow(portal.launches(token).escrow).currentEpoch(), 1, "epoch 0 closed");
        uint256 burn = supply * 500 / 10_000;
        assertEq(_bal(token, DEAD) - dead0, burn, "5% of supply burned");
        assertEq(_bal(token, APPLICANT), tokensBefore - burn, "the rest of the hold returned");
        assertEq(desk.routerFeesOwed() - ownedBefore, 250e6, "the fee is owed to the router");
        desk.withdrawRouterFees();
    }

    /// @dev 8: redeem the treasury 6909 of `quote` (and USDC, which the CTO fee added), distribute (a basket is
    ///      unwrapped first), withdraw both legs of every resulting token. The split is 80/20 by `buybackBps`.
    function _router(address quote) internal {
        router.redeem(quote);
        uint256 held = _bal(quote, address(router));
        assertGt(held, 0, "the router holds treasury fees in the quote");
        address[] memory outs;
        if (quote == address(basket)) {
            outs = IArgusV6Basket(quote).constituents();
            vm.expectEmit(true, false, false, true, address(router));
            emit IArgusV6FeeRouter.BasketUnwrapped(quote, held);
            router.distribute(quote);
            assertEq(_bal(quote, address(router)), 0, "the basket itself is never split");
            router.distribute(USDC); // the CTO fee (USDC is a constituent; a no-op if nothing is unallocated)
        } else {
            outs = new address[](1);
            outs[0] = quote;
            router.distribute(quote);
            if (quote != USDC) router.distribute(USDC);
        }
        for (uint256 i; i < outs.length; ++i) {
            uint256 pb = router.pending(RouterLeg.BUYBACK, outs[i]);
            uint256 pt = router.pending(RouterLeg.TEAM, outs[i]);
            assertGt(pb, 0, "buyback leg owed");
            assertGt(pt, 0, "team leg owed");
            uint256 b0 = _bal(outs[i], BUYBACK);
            uint256 m0 = _bal(outs[i], TEAM);
            router.withdraw(RouterLeg.BUYBACK, outs[i]);
            router.withdraw(RouterLeg.TEAM, outs[i]);
            assertEq(_bal(outs[i], BUYBACK) - b0, pb);
            assertEq(_bal(outs[i], TEAM) - m0, pt);
        }
    }

    // ================================================================ §9.2 worst case
    function _worstCase(address quote) internal {
        vm.prank(SAFE);
        lineControl.setLaunchFee(50e6);
        address signer = vm.addr(SIGNER_PK);
        for (uint256 e; e < 2; ++e) {
            address creator = e == 0 ? CREATOR : signer;
            LaunchParams memory p = _params(creator, quote, _split(10, e == 0 ? 0 : 0x100));
            p.name = "Sixty-four bytes of token name, the longest the Portal accepts!!";
            p.symbol = "SIXTEENBYTESYMBL";
            p.snipeList = new address[](25);
            for (uint256 i; i < 25; ++i) {
                // forge-lint: disable-next-line(unsafe-typecast)
                p.snipeList[i] = address(uint160(0x5100 + i));
            }
            p.tokenSalt = keccak256(abi.encode("worst", quote, e));
            _finalize(p, creator);
            assertEq(bytes(p.name).length, 64);
            (address token, uint256 g) = e == 0 ? _launch(p, CREATOR) : _launchWithPermit(p, SIGNER_PK);
            emit log_named_uint(
                e == 0
                    ? "full-line launch gas, worst case, launch"
                    : "full-line launch gas, worst case, launchWithPermit",
                g
            );
            assertLe(g, WORST_GAS, "worst case <= 15M (9.2, Q-D7)");
            assertEq(registry.configOf(token).split.length, 10);
        }
        vm.prank(SAFE);
        lineControl.setLaunchFee(0);
    }
}
