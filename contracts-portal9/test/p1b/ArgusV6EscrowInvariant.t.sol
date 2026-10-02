// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {ArgusV6Token} from "../../src/ArgusV6Token.sol";
import {ArgusV6Escrow} from "../../src/ArgusV6Escrow.sol";
import {IArgusV6Escrow} from "../../src/interfaces/IArgusV6Escrow.sol";
import {Lane} from "../../src/types/ArgusV6Types.sol";
import {MockERC20D} from "../p1a/mocks/MockTokens.sol";
import {MockTaxHook, MockCreatorRegistry, MockTakeoverDesk, MockLaneExecutor} from "./mocks/P1bMocks.sol";
import {P1bBase} from "./P1bBase.sol";

/// @notice Random actions on one launch: fee bookings (the P1c hook stand-in), holder transfers and buys, dividend
///         pull/push, creator leg claims (SPLIT of 3), treasury pushes, executor draws and refunds, donations, CTO and
///         per-leg recovery. Every call is made the way a real caller would; reverts are allowed only where the spec
///         says a call may fail.
contract P1bHandler is Test {
    ArgusV6Token public token;
    ArgusV6Escrow public escrow;
    MockERC20D public quote;
    MockTaxHook public hook;
    MockCreatorRegistry public registry;
    MockTakeoverDesk public desk;
    MockLaneExecutor public executor;
    address public portal;

    address[4] public actors = [address(0xA1), address(0xA2), address(0xA3), address(0xA4)];
    uint256 public ctos;
    uint256 public donated;

    constructor(
        ArgusV6Token token_,
        ArgusV6Escrow escrow_,
        MockERC20D quote_,
        MockTaxHook hook_,
        MockCreatorRegistry registry_,
        MockTakeoverDesk desk_,
        MockLaneExecutor executor_,
        address portal_
    ) {
        token = token_;
        escrow = escrow_;
        quote = quote_;
        hook = hook_;
        registry = registry_;
        desk = desk_;
        executor = executor_;
        portal = portal_;
    }

    function actorCount() external pure returns (uint256) {
        return 4;
    }

    function book(uint256 fee, uint256 surcharge) external {
        fee = bound(fee, 1e4, 1e15); // a 1-10% fee on a swap above the hook's dust floor (P1c)
        surcharge = bound(surcharge, 0, fee * 9);
        address payer = address(0xBA1E);
        quote.mint(payer, fee + surcharge);
        vm.prank(payer);
        quote.approve(address(hook), fee + surcharge);
        hook.book(payer, fee, surcharge);
    }

    function buy(uint256 who, uint256 amount) external {
        address to = actors[who % 4];
        amount = bound(amount, 1, 1e25);
        if (token.balanceOf(portal) < amount) return;
        vm.prank(portal);
        // forge-lint: disable-next-line(erc20-unchecked-transfer)
        token.transfer(to, amount);
    }

    function move(uint256 from, uint256 to, uint256 amount) external {
        address f = actors[from % 4];
        address t = actors[to % 4];
        amount = bound(amount, 0, token.balanceOf(f));
        vm.prank(f);
        // forge-lint: disable-next-line(erc20-unchecked-transfer)
        token.transfer(t, amount);
    }

    function sellToPool(uint256 from, uint256 amount) external {
        address f = actors[from % 4];
        amount = bound(amount, 0, token.balanceOf(f));
        address pool = address(escrow.poolManager()); // evaluated BEFORE the prank (a call would consume it)
        vm.prank(f);
        // forge-lint: disable-next-line(erc20-unchecked-transfer)
        token.transfer(pool, amount); // excluded: leaves the cohort
    }

    function claimDividends(uint256 who, bool push) external {
        address h = actors[who % 4];
        if (push) escrow.claimDividendsFor(h);
        else {
            vm.prank(h);
            escrow.claimDividends();
        }
    }

    function claimLeg(uint256 epoch, uint256 leg) external {
        uint256 cur = escrow.currentEpoch();
        epoch = bound(epoch, 0, cur);
        (,, address[] memory payees,) = escrow.epochInfo(epoch);
        leg = bound(leg, 0, payees.length - 1);
        escrow.claimCreatorLeg(epoch, leg);
    }

    function pushTreasury() external {
        escrow.pushTreasury();
    }

    function draw(uint8 laneSeed, uint256 amount) external {
        Lane lane = laneSeed % 3 == 0 ? Lane.BURN : laneSeed % 3 == 1 ? Lane.LIQUIDITY : Lane.LOCK;
        amount = bound(amount, 0, escrow.laneBudget(lane));
        executor.draw(IArgusV6Escrow(address(escrow)), amount, lane);
    }

    function refund(uint8 laneSeed, uint256 amount) external {
        Lane lane = laneSeed % 3 == 0 ? Lane.BURN : laneSeed % 3 == 1 ? Lane.LIQUIDITY : Lane.LOCK;
        uint256 have = quote.balanceOf(address(executor));
        uint256 d = escrow.drawn(lane);
        amount = bound(amount, 0, have < d ? have : d);
        executor.refund(IArgusV6Escrow(address(escrow)), address(quote), lane, amount);
    }

    function donate(uint256 amount) external {
        amount = bound(amount, 0, 1e12);
        quote.mint(address(escrow), amount);
        donated += amount;
    }

    function cto(uint256 who) external {
        if (ctos >= 3) return;
        ++ctos;
        // casting is safe: the value is bounded by construction in this test.
        // forge-lint: disable-next-line(unsafe-typecast)
        desk.approve(address(token), address(uint160(0xC70 + who % 7)));
    }

    function recover(uint256 leg, uint256 who) external {
        // recoverLeg (P2) on the current config (WALLET leg 0, or a SPLIT leg).
        (,, address[] memory payees,) = escrow.epochInfo(escrow.currentEpoch());
        // casting is safe: the value is bounded by construction in this test.
        // forge-lint: disable-next-line(unsafe-typecast)
        registry.recoverLeg(address(token), uint8(leg % payees.length), address(uint160(0xD00 + who % 5)));
    }
}

/// @notice Invariants for R-ESC-1 (the accounting identity, with the named `surplus`), I-3 (solvency: ERC-20 + 6909
///         cover every owed lane plus the token ledger's raw liability), I-4 (creator draws within entitlement, per
///         leg), R-ESC-7 (no lane drawn past its share) and the dividend ledger's conservation (R-TOK-3).
contract ArgusV6EscrowInvariantTest is P1bBase {
    P1bHandler handler;

    function setUp() public override {
        super.setUp();
        address[] memory w = new address[](3);
        w[0] = address(0xA1);
        w[1] = address(0xA2);
        w[2] = address(0xB9);
        uint16[] memory bps = new uint16[](3);
        bps[0] = 5_000;
        bps[1] = 3_333;
        bps[2] = 1_667;
        registry.setSplit(address(token), w, bps);
        handler = new P1bHandler(token, escrow, quote, hook, registry, desk, executor, address(this));
        targetContract(address(handler));
    }

    /// @notice R-ESC-1: ERC20 + 6909 + Σdrawn + dividendsPaid + reclassified + poolForfeitPaid >= Σ(toEscrow +
    ///         reclassified) over FeeBooked, and the difference (`surplus`) is exactly the donations.
    /// forge-config: default.invariant.fail-on-revert = true
    function invariant_R_ESC_1_identityAndSurplus() public view {
        assertEq(_surplus(), handler.donated());
    }

    /// @notice I-3 / R-ESC-1: what the escrow holds covers every owed lane plus the token's raw dividend liability.
    /// forge-config: default.invariant.fail-on-revert = true
    function invariant_I_3_escrowSolvent() public view {
        uint256 holdings = quote.balanceOf(address(escrow)) + _claims(address(escrow));
        uint256 owed = escrow.owedTreasury() + escrow.poolForfeitOwed() + escrow.dividendSurplusOwed()
            + (escrow.creatorAccrued() - escrow.creatorDrawn()) + escrow.laneBudget(Lane.BURN)
            + escrow.laneBudget(Lane.LIQUIDITY) + escrow.laneBudget(Lane.LOCK) + token.rawLiability();
        assertGe(holdings, owed);
    }

    /// @notice I-4 / R-ESC-7: creator draws never exceed the creator entitlement; no executor lane past its share; the
    ///         dividend lane's spending never exceeds its share.
    /// forge-config: default.invariant.fail-on-revert = true
    function invariant_I_4_drawsWithinEntitlement() public view {
        assertLe(escrow.creatorDrawn() + escrow.identityCarryTotal(), escrow.creatorAccrued());
        assertLe(escrow.drawn(Lane.BURN), escrow.laneAccrued(Lane.BURN));
        assertLe(escrow.drawn(Lane.LIQUIDITY), escrow.laneAccrued(Lane.LIQUIDITY));
        assertLe(escrow.drawn(Lane.LOCK), escrow.laneAccrued(Lane.LOCK));
        assertLe(escrow.dividendSpent() + token.rawLiability(), escrow.laneAccrued(Lane.DIVIDENDS));
        // v2.11 R-ESC-9: the dividend surplus paid never exceeds the floored dividend share of receipts minus every
        // slice the hook accrued, i.e. it never takes a holder's quote (checked without the view's saturation).
        assertLe(
            token.totalAccruedRaw() + escrow.dividendSurplusPaid(),
            (escrow.receipts() * escrow.dividendShareBps()) / 10_000
        );
        // Every leg of every epoch is readable (no leg's drawn exceeds its entitlement: legOwed would underflow).
        for (uint256 e; e <= escrow.currentEpoch(); ++e) {
            (,, address[] memory payees,) = escrow.epochInfo(e);
            for (uint256 i; i < payees.length; ++i) {
                escrow.legOwed(e, i);
            }
        }
    }

    /// @notice R-TOK-3 ledger conservation: accepted = reclassified-in-ledger + withdrawn + raw liability; holders'
    ///         pending sums to the liability within one wei per holder plus the carry.
    /// forge-config: default.invariant.fail-on-revert = true
    function invariant_R_TOK_3_ledgerConserves() public view {
        (uint256 accepted, uint256 reclassIn, uint256 withdrawn,) = token.ledgerTotals();
        assertEq(accepted, reclassIn + withdrawn + token.rawLiability());
        uint256 pendingSum;
        for (uint256 i; i < 4; ++i) {
            pendingSum += token.pendingOf(handler.actors(i));
        }
        uint256 liability = token.rawLiability();
        assertLe(pendingSum, liability);
        assertLe(liability - pendingSum, 4 + 2, "flooring dust only");
        assertEq(
            token.eligibleSupply(),
            token.balanceOf(handler.actors(0)) + token.balanceOf(handler.actors(1)) + token.balanceOf(handler.actors(2))
                + token.balanceOf(handler.actors(3))
        );
    }
}
