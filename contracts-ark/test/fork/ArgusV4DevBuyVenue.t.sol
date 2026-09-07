// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {ArgusV4FeeLocker} from "../../src/ArgusV4FeeLocker.sol";
import {ArgusV4Portal, IV4PoolManager, IV4PositionManagerPad, IV4StateView} from "../../src/ArgusV4Portal.sol";
import {ArgusUnits} from "../../src/libraries/ArgusUnits.sol";
import {Arc} from "../utils/Arc.sol";
import {ArcV4} from "../utils/ArcV4.sol";
import {ArcPoolFixture} from "../utils/ArcPoolFixture.sol";
import {ArcPrecompiles, MockToken} from "../utils/Fixtures.sol";
import {ArgusV4LaunchTokenMock} from "../utils/ArgusV4LaunchTokenMock.sol";
import {ArgusV4PortalHarness} from "../utils/ArgusV4PortalHarness.sol";
import {
    AcceptingCreator,
    HostileV4Venue,
    PointedStateView,
    RefusingCreator,
    StrangerCaller
} from "../utils/HostileV4Venue.sol";

/*//////////////////////////////////////////////////////////////////////////
        THE DEV BUY AGAINST A VENUE THAT LIES

    ArgusV4Portal._devBuy carries four refusals that ARC'S REAL POOLMANAGER
    CANNOT TRIGGER, because it never over-reports its own spend, never
    returns a flipped sign, and never moves the Portal's balance behind its
    back. The twelve real-venue tests in ArgusV4Portal.t.sol therefore pass
    without ever reaching any of them: delete all four checks and that suite
    stays entirely green.

    This file reaches them, with a PoolManager double whose every dishonesty
    is a separate switch. Each switch is exercised twice - on, and off - and
    the "off" case is the same object running the same path to a successful
    buy. That pairing is what separates "the Portal refused a lie" from "the
    double was broken and nothing would have worked".

    STILL A FORK TEST, and that is not incidental. Every check under test is
    denominated in Arc's one balance seen two ways: the Portal snapshots
    `address(this).balance` at 18dp and spends through the 0x3600 ERC-20 view
    at 6dp. Only the real chain makes those two the same money.
//////////////////////////////////////////////////////////////////////////*/

abstract contract HostileVenueBase is ArcPoolFixture {
    uint256 internal constant PAD_FORK_BLOCK = 19_100_000;

    /// @dev Small enough that a whole test's numbers fit in the head, and a
    ///      round 1e12 multiple so nothing here is about grid dust - that is
    ///      tested on the real venue.
    uint256 internal constant SUPPLY = 1e24;
    uint256 internal constant OFFER_NATIVE18 = 100e18;
    uint256 internal constant OFFER_6 = 100e6;
    uint256 internal constant TOKENS_OUT = 1e21;

    uint16 internal constant LOCKER_TREASURY_BPS = 3_000;

    ArgusV4PortalHarness internal portal;
    HostileV4Venue internal venue;
    MockToken internal token;
    address internal treasury = address(0x7EA5);
    address internal creator = address(0xC4EA702);

    /// @dev Uncapped by default. The ceiling has its own suite on the real
    ///      venue, and a cap firing here would mask the refusal under test.
    function devBuyMaxBpsForSetUp() internal view virtual returns (uint16) {
        return 10_000;
    }

    function setUpHostileVenue() internal {
        vm.createSelectFork(vm.envString("ARC_RPC_URL"), PAD_FORK_BLOCK);
        require(block.chainid == Arc.CHAIN_ID, "ArgusV4DevBuyVenue.t: not Arc mainnet");
        (nativeShim, blocklistShim) = ArcPrecompiles.install();

        token = new MockToken("Hostile", "HST", SUPPLY);
        venue = new HostileV4Venue(address(token));
        venue.setTokensOut(TOKENS_OUT);

        // The venue pays out of its own holdings, exactly as a real one does:
        // tokens for `take`, quote for a mid-swap feed.
        token.transfer(address(venue), SUPPLY);
        fundNative18(address(venue), 1_000e18);

        portal = new ArgusV4PortalHarness(
            IV4PoolManager(address(venue)),
            IV4PositionManagerPad(ArcV4.POSITION_MANAGER),
            IV4StateView(address(new PointedStateView(address(venue)))),
            address(new ArgusV4LaunchTokenMock()),
            address(new ArgusV4FeeLocker()),
            treasury,
            LOCKER_TREASURY_BPS,
            devBuyMaxBpsForSetUp()
        );

        vm.label(address(portal), "ArgusV4PortalHarness");
        vm.label(address(venue), "HostileV4Venue");
        vm.label(Arc.USDC, "USDC(0x3600)");
    }

    function _buy() internal {
        fundNative18(creator, OFFER_NATIVE18);
        vm.prank(creator);
        portal.devBuy{value: OFFER_NATIVE18}(address(token), SUPPLY);
    }
}

/*//////////////////////////////////////////////////////////////////////////
        THE HONEST RUN - the control every refusal below is measured against
//////////////////////////////////////////////////////////////////////////*/

contract ArgusV4DevBuyHonestVenueTest is HostileVenueBase {
    function setUp() public {
        setUpHostileVenue();
    }

    /// With every knob at its honest setting the buy completes, which is the
    /// only thing that makes the refusals in the suites below informative.
    function test_V1_control_theDisarmedDoubleCompletesTheBuy() public {
        _buy();
        assertEq(token.balanceOf(creator), TOKENS_OUT, "the creator did not get the tokens");
        assertEq(creator.balance, 0, "an honest full spend left a refund");
    }

    /// SYNC BEFORE SETTLE, and the currency synced is the 6dp ERC-20 view. v4
    /// reads the currency to settle out of transient storage and treats
    /// "nothing synced" as NATIVE, so this ordering is the difference between
    /// paying in the quote asset and paying in the wrong one.
    function test_V1_theQuoteLegIsSyncedBeforeItIsSettled() public {
        _buy();
        assertEq(venue.lastSynced(), ArgusUnits.USDC, "the Portal synced the wrong currency");
        assertTrue(venue.settledAfterSync(), "the Portal settled without syncing first");
    }

    /// The quote reaches the VENUE, not some other address, and in 6dp units.
    function test_V1_theVenueIsPaidInSixDecimalUnits() public {
        uint256 before = IERC20(ArgusUnits.USDC).balanceOf(address(venue));
        _buy();
        assertEq(
            IERC20(ArgusUnits.USDC).balanceOf(address(venue)) - before,
            OFFER_6,
            "the venue was not paid exactly what was offered"
        );
    }
}

/*//////////////////////////////////////////////////////////////////////////
        CHECK 2 - a venue that spends more than the creator sent
//////////////////////////////////////////////////////////////////////////*/

contract ArgusV4DevBuyOverspendTest is HostileVenueBase {
    function setUp() public {
        setUpHostileVenue();
        // Standing quote the Portal holds and nobody sent: without it an
        // overspend fails for want of funds and the bound is never reached.
        fundNative18(address(portal), 500e18);
    }

    /// A LAUNCH MAY SPEND ONLY WHAT THE CREATOR SENT. This venue charges 120%
    /// of the offer and reports it honestly, so the equality in check 1 holds
    /// perfectly - the balance really did fall by exactly what was reported.
    /// Only the bound catches it, and what it is protecting is the standing
    /// balance, which belongs to nobody.
    function test_V2_aVenueCannotReachPastTheOfferIntoThePortal() public {
        venue.setQuoteScale(12_000);
        fundNative18(creator, OFFER_NATIVE18);
        vm.prank(creator);
        vm.expectRevert(ArgusV4Portal.QuoteConsumed.selector);
        portal.devBuy{value: OFFER_NATIVE18}(address(token), SUPPLY);
    }

    /// CONTROL. The same standing balance, the same Portal, a venue charging
    /// exactly the offer: it goes through, and the standing balance is
    /// untouched. So the refusal above is the bound and not the funding.
    function test_V2_control_anHonestChargeLeavesTheStandingBalanceAlone() public {
        uint256 standing = address(portal).balance;
        _buy();
        assertEq(token.balanceOf(creator), TOKENS_OUT, "the honest buy did not complete");
        assertEq(address(portal).balance, standing, "an honest buy moved the standing balance");
    }

    /// One unit over the offer is refused, which is where the bound actually
    /// sits. A test only at 120% would also pass against a bound at 110%.
    function test_V2_theBoundIsAtTheOfferAndNotNearIt() public {
        venue.setQuoteScale(10_001);
        fundNative18(creator, OFFER_NATIVE18);
        vm.prank(creator);
        vm.expectRevert(ArgusV4Portal.QuoteConsumed.selector);
        portal.devBuy{value: OFFER_NATIVE18}(address(token), SUPPLY);
    }
}

/*//////////////////////////////////////////////////////////////////////////
        CHECK 1 - a venue that moves the Portal's balance behind its back
//////////////////////////////////////////////////////////////////////////*/

contract ArgusV4DevBuyMidSwapFeedTest is HostileVenueBase {
    function setUp() public {
        setUpHostileVenue();
    }

    /// THE EMITTED AND REFUNDED NUMBER IS A MEASUREMENT, NOT A REPORT. This
    /// venue charges honestly and reports honestly, and then pushes extra quote
    /// into the Portal while the lock is open. Nothing it SAID was false; the
    /// balance simply no longer reconciles, and the Portal refuses rather than
    /// refund and emit a figure it can no longer vouch for.
    function test_V3_quoteArrivingDuringTheSwapBreaksTheReconciliation() public {
        venue.setFeedMidSwap(5e6);
        fundNative18(creator, OFFER_NATIVE18);
        vm.prank(creator);
        vm.expectRevert(ArgusV4Portal.QuoteConsumed.selector);
        portal.devBuy{value: OFFER_NATIVE18}(address(token), SUPPLY);
    }

    /// CONTROL. The same quantity of quote, force-fed BEFORE the buy instead of
    /// during it, is fine - it lands before the snapshot and cancels on both
    /// sides of the equality. Without this the test above is equally satisfied
    /// by a Portal that simply refuses to hold any quote at all, which is a
    /// materially different and much worse contract.
    function test_V3_control_theSameQuoteFedBeforeTheBuyIsHarmless() public {
        fundNative18(address(portal), 5e18);
        _buy();
        assertEq(token.balanceOf(creator), TOKENS_OUT, "a pre-fed Portal could not buy");
        assertEq(address(portal).balance, 5e18, "the pre-fed quote was spent");
    }

    /// One 6dp unit is enough. The equality is exact on purpose, and a test at
    /// 5 USDC would also pass against a tolerance.
    function test_V3_oneUnitIsEnoughToBreakIt() public {
        venue.setFeedMidSwap(1);
        fundNative18(creator, OFFER_NATIVE18);
        vm.prank(creator);
        vm.expectRevert(ArgusV4Portal.QuoteConsumed.selector);
        portal.devBuy{value: OFFER_NATIVE18}(address(token), SUPPLY);
    }
}

/*//////////////////////////////////////////////////////////////////////////
        THE SIGN CHECK - a venue whose delta does not describe a purchase
//////////////////////////////////////////////////////////////////////////*/

contract ArgusV4DevBuySignTest is HostileVenueBase {
    function setUp() public {
        setUpHostileVenue();
    }

    /// THE QUOTE LEG MUST BE A DEBT. Handed back as a credit it would mean the
    /// pool owed the Portal quote - a trade that is not a purchase. The Portal
    /// refuses rather than branching, because settling a credit is arithmetic
    /// on a sign that cannot occur.
    function test_V4_aQuoteCreditIsNotAPurchase() public {
        venue.setFlipQuoteSign(true);
        fundNative18(creator, OFFER_NATIVE18);
        vm.prank(creator);
        vm.expectRevert(ArgusV4Portal.NotSingleSided.selector);
        portal.devBuy{value: OFFER_NATIVE18}(address(token), SUPPLY);
    }

    /// THE TOKEN LEG MUST BE A CREDIT. Handed back as a debt it would mean the
    /// Portal owed the pool tokens, and `take` on a debt is the same category
    /// of impossible.
    function test_V4_aTokenDebtIsNotAPurchase() public {
        venue.setFlipTokenSign(true);
        fundNative18(creator, OFFER_NATIVE18);
        vm.prank(creator);
        vm.expectRevert(ArgusV4Portal.NotSingleSided.selector);
        portal.devBuy{value: OFFER_NATIVE18}(address(token), SUPPLY);
    }

    /// CONTROL. The same two legs, both the right way round, on the same
    /// venue: accepted. The refusals above are about the signs and not about
    /// the double being unusable.
    function test_V4_control_theCorrectSignsAreAccepted() public {
        _buy();
        assertEq(token.balanceOf(creator), TOKENS_OUT, "correct signs were refused");
    }

    /// BOTH ORIENTATIONS. Which currency index the quote lands on is decided by
    /// address ordering on Arc, so a sign check written for one orientation
    /// would pass every test above and be wrong half the time in production.
    /// This deploys until the token lands on the other side and re-runs the
    /// refusal there.
    function test_V4_theSignCheckHoldsInTheOtherOrientation() public {
        bool want = !venue.tokenIsToken0();
        MockToken other;
        for (uint256 i; i < 256; ++i) {
            other = new MockToken("Other", "OTH", SUPPLY);
            if ((uint160(address(other)) < uint160(ArgusUnits.USDC)) == want) break;
            other = MockToken(address(0));
        }
        require(address(other) != address(0), "no token on the other side in 256 tries");

        HostileV4Venue v2 = new HostileV4Venue(address(other));
        v2.setTokensOut(TOKENS_OUT);
        other.transfer(address(v2), SUPPLY);

        ArgusV4PortalHarness p2 = new ArgusV4PortalHarness(
            IV4PoolManager(address(v2)),
            IV4PositionManagerPad(ArcV4.POSITION_MANAGER),
            IV4StateView(address(new PointedStateView(address(v2)))),
            address(new ArgusV4LaunchTokenMock()),
            address(new ArgusV4FeeLocker()),
            treasury,
            LOCKER_TREASURY_BPS,
            10_000
        );

        // The control first, so a failure below cannot be the new venue.
        fundNative18(creator, OFFER_NATIVE18 * 2);
        vm.prank(creator);
        p2.devBuy{value: OFFER_NATIVE18}(address(other), SUPPLY);
        assertEq(other.balanceOf(creator), TOKENS_OUT, "the other orientation could not buy at all");

        v2.setFlipQuoteSign(true);
        vm.prank(creator);
        vm.expectRevert(ArgusV4Portal.NotSingleSided.selector);
        p2.devBuy{value: OFFER_NATIVE18}(address(other), SUPPLY);
    }
}

/*//////////////////////////////////////////////////////////////////////////
        THE CALLBACK'S FIRST GUARD, ALONE
//////////////////////////////////////////////////////////////////////////*/

contract ArgusV4DevBuyCallbackGuardTest is HostileVenueBase {
    StrangerCaller internal stranger;

    function setUp() public {
        setUpHostileVenue();
        stranger = new StrangerCaller();
    }

    /// THE SENDER CHECK DOES WORK ON ITS OWN. Every other test of this guard
    /// calls in with nothing in flight, where BOTH conditions fail and neither
    /// is shown to matter. Here a dev buy is genuinely open - the guard flag is
    /// set, so the second condition is satisfied - and a stranger calls
    /// `unlockCallback` anyway. Only the sender is wrong, and it is refused.
    function test_V5_aStrangerIsRefusedEvenWithALaunchInFlight() public {
        venue.setStranger(address(stranger));
        _buy();

        assertTrue(stranger.called(), "the stranger never got to try");
        assertEq(
            stranger.lastError(),
            ArgusV4Portal.UnexpectedCallback.selector,
            "the stranger was refused for the wrong reason"
        );
    }

    /// CONTROL. The stranger's attempt does not break the buy around it. This
    /// is what makes the test above a statement about the guard rather than
    /// about the whole transaction failing for some other reason.
    function test_V5_control_theRealBuyStillCompletesAroundIt() public {
        venue.setStranger(address(stranger));
        _buy();
        assertEq(token.balanceOf(creator), TOKENS_OUT, "the buy did not survive the stranger");
    }
}

/*//////////////////////////////////////////////////////////////////////////
        THE REFUND - fatal, and why that is right here
//////////////////////////////////////////////////////////////////////////*/

contract ArgusV4DevBuyRefundTest is HostileVenueBase {
    function setUp() public {
        setUpHostileVenue();
    }

    /// A CREATOR WHO CANNOT BE PAID BACK LOSES THE LAUNCH, NOT THE MONEY.
    /// The refund is a native `call{value:}`, so the only way it fails is the
    /// recipient's own code refusing it - there is no token contract in that
    /// path and so no blocklist that could make this someone else's decision.
    /// Reverting costs a contract creator a transaction; the alternative
    /// strands their quote in a Portal with no function to move it.
    function test_V6_aRefundThatCannotBeDeliveredIsFatal() public {
        venue.setQuoteScale(5_000);
        RefusingCreator c = new RefusingCreator();
        vm.deal(address(c), OFFER_NATIVE18);
        vm.expectRevert(ArgusV4Portal.RefundFailed.selector);
        c.buy(address(portal), address(token), SUPPLY, OFFER_NATIVE18);
    }

    /// CONTROL. The same contract with a `receive` added, the same half-spend,
    /// the same everything else: paid back to the wei. So the refusal above is
    /// the refund and not a contract caller being rejected generally.
    function test_V6_control_aCreatorThatCanReceiveIsPaidBack() public {
        venue.setQuoteScale(5_000);
        AcceptingCreator c = new AcceptingCreator();
        vm.deal(address(c), OFFER_NATIVE18);
        c.buy(address(portal), address(token), SUPPLY, OFFER_NATIVE18);

        assertEq(address(c).balance, OFFER_NATIVE18 / 2, "the refund was not the unspent half");
        assertEq(token.balanceOf(address(c)), TOKENS_OUT, "the contract creator got no tokens");
    }

    /// A FULL SPEND ATTEMPTS NO REFUND AT ALL, which is why the refusing
    /// creator above needed a venue that underspends. Without this the fatal
    /// test could be read as "contracts cannot dev buy", and they can.
    function test_V6_aFullSpendRefusesNothingBecauseItRefundsNothing() public {
        RefusingCreator c = new RefusingCreator();
        vm.deal(address(c), OFFER_NATIVE18);
        c.buy(address(portal), address(token), SUPPLY, OFFER_NATIVE18);
        assertEq(token.balanceOf(address(c)), TOKENS_OUT, "a full spend should need no refund");
    }
}
