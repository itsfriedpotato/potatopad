// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {IV4PoolManager, IV4PositionManagerPad, IV4StateView} from "../../src/ArgusV4Portal.sol";
import {ArgusV4HookedPortal} from "../../src/ArgusV4HookedPortal.sol";
import {ArgusV4HookedLocker} from "../../src/ArgusV4HookedLocker.sol";
import {ArgusV4HookedSplitter} from "../../src/ArgusV4HookedSplitter.sol";
import {ArgusUnits} from "../../src/libraries/ArgusUnits.sol";
import {Arc} from "../utils/Arc.sol";
import {ArcV4} from "../utils/ArcV4.sol";
import {ArcPoolFixture} from "../utils/ArcPoolFixture.sol";
import {ArcPrecompiles, MockToken} from "../utils/Fixtures.sol";
import {ArgusV4LaunchConfig} from "../../src/ArgusV4LaunchConfig.sol";
import {ArgusV4LaunchToken} from "../../src/ArgusV4LaunchToken.sol";
import {ArgusV4RewardTracker} from "../../src/ArgusV4RewardTracker.sol";
import {ArgusV4HookedDevBuyHarness} from "../utils/ArgusV4HookedPortalHarness.sol";
import {HostileV4Venue, PointedStateView} from "../utils/HostileV4Venue.sol";

/*//////////////////////////////////////////////////////////////////////////
        THE HOOKED OPENING BUY AGAINST A VENUE THAT LIES

    🔴 WHY THIS FILE HAD TO EXIST BEFORE LEVER B COULD BE CALLED VERIFIED.

    `ArgusV4DevBuy` carries three refusals that ARC'S REAL POOLMANAGER CANNOT
    TRIGGER: it never over-reports its own spend, never returns a flipped
    sign, and never moves the Portal's balance behind its back. So the
    eighteen real-venue tests in `ArgusV4HookedDevBuy.t.sol` pass without ever
    reaching one of them.

    THAT IS NOT A HYPOTHESIS. It was measured: with each of the three guards
    destroyed in turn, all 631 fork tests passed, and so did the new
    real-venue suite. A guard that moved into a delegatecall and stopped being
    reachable looks EXACTLY like a guard that works, and until a hooked-line
    test kills its mutant the two are indistinguishable.

    This file is the frozen line's `ArgusV4DevBuyVenue.t.sol` re-aimed at the
    hooked harness, which under lever B calls the LIBRARY rather than an
    internal - so the code these tests drive is the code that moved.

    Each switch is exercised twice, on and off, and the "off" case is the same
    object running the same path to a successful buy. That pairing separates
    "the Portal refused a lie" from "the double was broken".

    STILL A FORK TEST, and not incidentally: every check under test is
    denominated in Arc's one balance seen two ways, at 18dp through
    `address(this).balance` and at 6dp through the 0x3600 ERC-20 view. Only
    the real chain makes those the same money.
//////////////////////////////////////////////////////////////////////////*/

abstract contract HookedHostileVenueBase is ArcPoolFixture {
    uint256 internal constant PAD_FORK_BLOCK = 19_100_000;

    uint256 internal constant SUPPLY = 1e24;
    uint256 internal constant OFFER_NATIVE18 = 100e18;
    uint256 internal constant TOKENS_OUT = 1e21;

    uint16 internal constant TREASURY_BPS = 1_000;

    /// @dev Any address at all. The venue ignores the `PoolKey`, and the hook
    ///      is only ever carried through the payload on this path.
    address internal constant HOOK = address(0x4444);

    ArgusV4HookedDevBuyHarness internal portal;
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
        require(block.chainid == Arc.CHAIN_ID, "ArgusV4HookedDevBuyVenue.t: not Arc mainnet");
        (nativeShim, blocklistShim) = ArcPrecompiles.install();

        token = new MockToken("Hostile", "HST", SUPPLY);
        venue = new HostileV4Venue(address(token));
        venue.setTokensOut(TOKENS_OUT);

        // The venue pays out of its own holdings, exactly as a real one does:
        // tokens for `take`, quote for a mid-swap feed.
        token.transfer(address(venue), SUPPLY);
        fundNative18(address(venue), 1_000e18);

        portal = new ArgusV4HookedDevBuyHarness(
            IV4PoolManager(address(venue)),
            IV4PositionManagerPad(ArcV4.POSITION_MANAGER),
            IV4StateView(address(new PointedStateView(address(venue)))),
            // THE REAL TOKEN IMPLEMENTATION, not the frozen line's mock, and
            // the constructor is why: F-3 makes the hooked Portal read
            // `quoteAsset()` off `tokenImpl` and pin it, where the frozen one
            // writes `ArgusUnits.USDC` directly and reads nothing. The mock has
            // no such getter, so the constructor reverted on an unrecognised
            // selector. Nothing here ever clones it - no launch happens on this
            // venue - so it is read once at construction and never again.
            address(
                new ArgusV4LaunchToken(
                    address(new ArgusV4RewardTracker()),
                    address(venue),
                    ArgusUnits.USDC,
                    new ArgusV4LaunchConfig()
                )
            ),
            address(new ArgusV4HookedLocker()),
            address(new ArgusV4HookedSplitter()),
            ArgusUnits.USDC,
            treasury,
            TREASURY_BPS,
            devBuyMaxBpsForSetUp(),
            0xf5A088fd51f93f798AD3f11e13B737DeD990eeEB
        );

        vm.label(address(portal), "ArgusV4HookedDevBuyHarness");
        vm.label(address(venue), "HostileV4Venue");
        vm.label(Arc.USDC, "USDC(0x3600)");
    }

    function _buy() internal {
        fundNative18(creator, OFFER_NATIVE18);
        vm.prank(creator);
        portal.devBuy{value: OFFER_NATIVE18}(address(token), HOOK, SUPPLY);
    }
}

/*//////////////////////////////////////////////////////////////////////////
        THE HONEST RUN - the control every refusal below is measured against
//////////////////////////////////////////////////////////////////////////*/

contract HookedDevBuyHonestVenueTest is HookedHostileVenueBase {
    function setUp() public {
        setUpHostileVenue();
    }

    /// Without this the whole file is unfalsifiable: every refusal below would
    /// be equally satisfied by a double that cannot complete a buy at all.
    function test_V1_anHonestVenueCompletesTheBuy() public {
        _buy();
        assertEq(token.balanceOf(creator), TOKENS_OUT, "the honest buy did not complete");
    }
}

/*//////////////////////////////////////////////////////////////////////////
        CHECK 2 - a venue that spends past the offer
//////////////////////////////////////////////////////////////////////////*/

contract HookedDevBuyOverspendTest is HookedHostileVenueBase {
    function setUp() public {
        setUpHostileVenue();
        // Standing quote the Portal holds and nobody sent: without it an
        // overspend fails for want of funds and the bound is never reached.
        fundNative18(address(portal), 500e18);
    }

    /// A LAUNCH MAY SPEND ONLY WHAT THE CREATOR SENT. This venue charges 120%
    /// of the offer and reports it honestly, so the equality in check 1 holds
    /// perfectly - the balance really did fall by exactly what was reported.
    /// Only the bound catches it, and what it protects is the standing
    /// balance, which belongs to nobody.
    function test_V2_aVenueCannotReachPastTheOfferIntoThePortal() public {
        venue.setQuoteScale(12_000);
        fundNative18(creator, OFFER_NATIVE18);
        vm.prank(creator);
        vm.expectRevert(ArgusV4HookedPortal.QuoteConsumed.selector);
        portal.devBuy{value: OFFER_NATIVE18}(address(token), HOOK, SUPPLY);
    }

    /// CONTROL. The same standing balance, the same Portal, a venue charging
    /// exactly the offer: it goes through and the standing balance is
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
        vm.expectRevert(ArgusV4HookedPortal.QuoteConsumed.selector);
        portal.devBuy{value: OFFER_NATIVE18}(address(token), HOOK, SUPPLY);
    }
}

/*//////////////////////////////////////////////////////////////////////////
        CHECK 1 - a venue that moves the Portal's balance behind its back
//////////////////////////////////////////////////////////////////////////*/

contract HookedDevBuyMidSwapFeedTest is HookedHostileVenueBase {
    function setUp() public {
        setUpHostileVenue();
    }

    /// THE EMITTED AND REFUNDED NUMBER IS A MEASUREMENT, NOT A REPORT. This
    /// venue charges honestly and reports honestly, then pushes extra quote
    /// into the Portal while the lock is open. Nothing it SAID was false; the
    /// balance simply no longer reconciles, and the Portal refuses rather than
    /// refund and emit a figure it can no longer vouch for.
    function test_V3_quoteArrivingDuringTheSwapBreaksTheReconciliation() public {
        venue.setFeedMidSwap(5e6);
        fundNative18(creator, OFFER_NATIVE18);
        vm.prank(creator);
        vm.expectRevert(ArgusV4HookedPortal.QuoteConsumed.selector);
        portal.devBuy{value: OFFER_NATIVE18}(address(token), HOOK, SUPPLY);
    }

    /// CONTROL. The same quantity of quote, force-fed BEFORE the buy instead of
    /// during it, is fine: it lands before the snapshot and cancels on both
    /// sides of the equality. Without this the test above is equally satisfied
    /// by a Portal that refuses to hold any quote at all, which is a materially
    /// different and much worse contract.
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
        vm.expectRevert(ArgusV4HookedPortal.QuoteConsumed.selector);
        portal.devBuy{value: OFFER_NATIVE18}(address(token), HOOK, SUPPLY);
    }
}

/*//////////////////////////////////////////////////////////////////////////
        THE SIGN CHECK - a venue whose delta does not describe a purchase
//////////////////////////////////////////////////////////////////////////*/

contract HookedDevBuySignTest is HookedHostileVenueBase {
    function setUp() public {
        setUpHostileVenue();
    }

    /// THE QUOTE LEG MUST BE A DEBT. Handed back as a credit it would mean the
    /// pool owed the Portal quote, which is not a purchase. The Portal refuses
    /// rather than branching, because settling a credit is arithmetic on a sign
    /// that cannot occur.
    function test_V4_aQuoteCreditIsNotAPurchase() public {
        venue.setFlipQuoteSign(true);
        fundNative18(creator, OFFER_NATIVE18);
        vm.prank(creator);
        vm.expectRevert(ArgusV4HookedPortal.NotSingleSided.selector);
        portal.devBuy{value: OFFER_NATIVE18}(address(token), HOOK, SUPPLY);
    }

    /// THE OTHER LEG, ON ITS OWN. The token side handed back as a DEBT is the
    /// second half of the same refusal, and the mutation harness turns the `||`
    /// into an `&&` precisely so each leg has to be checked separately: a
    /// deletion is killed by either test, the `&&` only by both.
    function test_V4_aTokenDebtIsNotAPurchaseEither() public {
        venue.setFlipTokenSign(true);
        fundNative18(creator, OFFER_NATIVE18);
        vm.prank(creator);
        vm.expectRevert(ArgusV4HookedPortal.NotSingleSided.selector);
        portal.devBuy{value: OFFER_NATIVE18}(address(token), HOOK, SUPPLY);
    }

    /// CONTROL. Both switches off, the same venue, the same path: the buy
    /// completes. Without it the two refusals above are satisfied by a venue
    /// that cannot produce a valid delta at all.
    function test_V4_control_bothSignsRightAndTheBuyCompletes() public {
        _buy();
        assertEq(token.balanceOf(creator), TOKENS_OUT, "the honest buy did not complete");
    }
}

/*//////////////////////////////////////////////////////////////////////////
        THE REFUND THAT COULD NOT BE DELIVERED
//////////////////////////////////////////////////////////////////////////*/

/// @notice A creator that cannot be paid back.
/// @dev No `receive`, no `fallback`. Holds the token fine, since that leg is an
///      ERC-20 transfer, and refuses only the native refund. The frozen line's
///      `RefusingCreator` calls a TWO-argument `devBuy` and so does not fit the
///      hooked signature; this is the same double with the hook carried.
contract HookedRefusingCreator {
    function buy(address harness, address token, address hook, uint256 supply, uint256 value)
        external
    {
        (bool ok, bytes memory ret) = harness.call{value: value}(
            abi.encodeWithSignature("devBuy(address,address,uint256)", token, hook, supply)
        );
        if (!ok) {
            assembly ("memory-safe") {
                revert(add(ret, 0x20), mload(ret))
            }
        }
    }
}

/// @notice The same creator, able to be paid back. The CONTROL for the one above.
contract HookedAcceptingCreator is HookedRefusingCreator {
    receive() external payable {}
}

contract HookedDevBuyRefundTest is HookedHostileVenueBase {
    function setUp() public {
        setUpHostileVenue();
        // HALF THE OFFER IS SPENT, so there is a real refund to deliver. At the
        // default scale the venue charges exactly the offer and the refund
        // branch is never entered at all - which is precisely how this guard
        // stayed unreached.
        venue.setQuoteScale(5_000);
    }

    /// AN UNDELIVERABLE REFUND IS A REFUSAL, NOT A SHRUG. Swallowing it would
    /// strand the unspent quote in a Portal with no function to move it.
    function test_V5_aCreatorWhoCannotBePaidBackIsRefused() public {
        HookedRefusingCreator c = new HookedRefusingCreator();
        fundNative18(address(c), OFFER_NATIVE18);

        vm.expectRevert(ArgusV4HookedPortal.RefundFailed.selector);
        c.buy(address(portal), address(token), HOOK, SUPPLY, OFFER_NATIVE18);
    }

    /// CONTROL. The same shape with a `receive`, so the refusal above is the
    /// refund failing rather than anything else on the path, and the refund is
    /// asserted to have actually arrived.
    function test_V5_control_aCreatorWhoCanBePaidBackGetsTheChange() public {
        HookedAcceptingCreator c = new HookedAcceptingCreator();
        fundNative18(address(c), OFFER_NATIVE18);

        c.buy(address(portal), address(token), HOOK, SUPPLY, OFFER_NATIVE18);

        assertEq(token.balanceOf(address(c)), TOKENS_OUT, "the buy did not complete");
        assertEq(address(c).balance, OFFER_NATIVE18 / 2, "the unspent half was not refunded");
    }
}
