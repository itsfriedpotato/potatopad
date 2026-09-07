// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {ArgusV4HookedPortal} from "../../src/ArgusV4HookedPortal.sol";
import {ArgusUnits} from "../../src/libraries/ArgusUnits.sol";
import {Arc} from "../utils/Arc.sol";
import {HookedDevBuyBase} from "./ArgusV4HookedDevBuy.t.sol";

/*//////////////////////////////////////////////////////////////////////////

    IS THERE A THIRD-PARTY ROUTE TO `poolManager.swap` THROUGH THE PORTAL?

    `ArgusV4TaxHook.afterSwap` exempts `portal` from an opening tax reaching
    9,900 bps, and `ArgusV4HookedPortal.unlockCallback` reaches
    `poolManager.swap` as that exempt address. Three things bound that today,
    and until this file NONE of them was named by a test:

      (a) the exemption sits BELOW `rate = taxBps`, so a taxed launch's opening
          buy still pays the creator's own tax;
      (b) `unlockCallback` requires `msg.sender == poolManager` AND
          `_reentrancyGuardEntered()`, and `nonReentrant` appears on exactly one
          function, `launch()`;
      (c) there is no entry point a third party can use to route a swap through
          the Portal.

    (a) AND (b) ARE NOW PINNED IN `test/unit/HookedPortalUnlockSurface.t.sol`,
    which runs under `make verify`. (c) IS A CLAIM ABOUT REACHABILITY ON A REAL
    CHAIN, so it is measured here.

    🔴 THE FAILURE MODE THIS IS SHAPED AGAINST PRODUCED NO REVERT AND NO BAD
    ACCOUNTING. The same pattern was live on the OTHER exempt sender: the
    splitter has a `receive()`, counts donated quote as revenue and has a
    permissionless `distribute()`, so a donated-quote crank bought token at the
    untaxed price - bypassing `devBuyMaxBps` as well as the tax. Nothing
    reverted; nothing was mis-accounted. It was found by running the same launch
    twice, once with the donation and once without, and comparing the numbers.
    That is the shape of every test below: a NEGATIVE result is only worth
    something beside a control showing the same comparison CAN see a positive.

//////////////////////////////////////////////////////////////////////////*/

/// @notice A creator that reenters the Portal the moment it is handed control.
///
/// @dev THE HOOK IS REAL, NOT INVENTED. `ArgusV4DevBuy.devBuy` ends with
///      `msg.sender.call{value: refund}("")`, so an opening buy that does not
///      spend the whole offer hands arbitrary code execution to the creator -
///      INSIDE `launch`, with the reentrancy flag SET. That is the "stranger,
///      in-window" cell, and it is produced by the launch itself rather than by
///      a cheatcode.
contract ReenteringCreator {
    ArgusV4HookedPortal public immutable portal;

    bool public armed;
    bool public fired;
    bool public succeeded;
    bytes4 public lastError;

    constructor(ArgusV4HookedPortal p) {
        portal = p;
    }

    function arm(bool on) external {
        armed = on;
    }

    receive() external payable {
        if (!armed) return;
        fired = true;
        // A payload naming a pool of this attacker's choosing. If the guard let
        // this through, `unlockBody` would swap AS THE PORTAL - the address the
        // hook exempts.
        bytes memory payload = abi.encode(address(this), address(this), uint256(1_000_000));
        // solhint-disable-next-line avoid-low-level-calls
        (bool ok, bytes memory ret) =
            address(portal).call(abi.encodeCall(ArgusV4HookedPortal.unlockCallback, (payload)));
        succeeded = ok;
        if (!ok && ret.length >= 4) {
            lastError = bytes4(ret);
        }
    }
}

contract HookedPortalThirdPartyRoute is HookedDevBuyBase {
    ReenteringCreator internal hostile;

    /// @dev 🔴 THE SIZE OF THIS NUMBER IS LOAD-BEARING AND THE FIRST DRAFT GOT
    ///      IT WRONG. Every test below compares two runs and asserts a number
    ///      did NOT move, which is worth nothing if the number COULD not move.
    ///
    ///      The obvious choice was an offer large enough to leave change - the
    ///      50,000e18 of `test_D4_anEnormousOpeningBuyIsStoppedAtTheCeiling` -
    ///      because change is what makes the refund `call`, and the refund is
    ///      what hands the attacker control. MEASURED: at that size the buy is
    ///      bounded by the PRICE CEILING rather than by the offer, so
    ///      `tokensOut` is identical for 25,000e18 and 12,500e18. Halving the
    ///      money changed nothing, and `test_R3_control` said so and went red.
    ///      Every equality in this file would have passed on a Portal that
    ///      really did spend a donation.
    ///
    ///      So the offer is small enough to be OFFER-BOUND - `test_D4_control`
    ///      measures 10e18 as nowhere near the ceiling and fully spent - and the
    ///      change comes from SUB-GRID DUST instead: seven wei cannot be spent
    ///      through the 6dp ERC-20 view, so it is refunded, which fires the
    ///      creator's `receive()` exactly as an oversized offer would.
    ///      `test_D2_subGridWeiIsRefundedRatherThanStranded` is where THAT
    ///      number comes from.
    uint256 internal constant OFFER = 10e18;
    uint256 internal constant DUST = 7;

    function setUp() public {
        _fork();
        hostile = new ReenteringCreator(portal);
        // The creator IS the attacker for every test in this suite.
        creator = address(hostile);
        vm.label(creator, "ReenteringCreator");
    }

    /*//////////////////////////////////////////////////////////////////
        R1 - THE REENTRY, DRIVEN
    //////////////////////////////////////////////////////////////////*/

    /// @notice THE ATTACK: a creator reenters `unlockCallback` from its own
    ///         refund callback, in-window, and is REFUSED - by the guard, and
    ///         by name.
    ///
    /// @dev This is the only place in a launch where code the Portal does not
    ///      own runs while the reentrancy flag is set. Everything else it calls
    ///      - the token, the locker, the splitter, the hook - it deployed
    ///      itself from its own creation code.
    function test_R1_aCreatorReenteringFromItsRefundIsRefused() public {
        hostile.arm(true);
        vm.deal(creator, 100_000e18 + DUST);
        _launchWithValue(0, true, OFFER + DUST);

        // THE CONTROL COMES FIRST, because a test of a refusal that never
        // happened is a test of nothing. Before asserting what the reentry got,
        // assert that it HAPPENED.
        assertTrue(hostile.fired(), "CONTROL FAILED: the creator never got control, so nothing was tried");

        assertFalse(hostile.succeeded(), "a creator drove unlockCallback to completion from inside a launch");
        assertEq(
            hostile.lastError(),
            ArgusV4HookedPortal.UnexpectedCallback.selector,
            "the reentry was refused, but not by the callback guard"
        );
    }

    /// @notice AND THE LAUNCH SURVIVES IT. Without this, R1 is satisfied by a
    ///         Portal in which the whole transaction failed for some unrelated
    ///         reason and the refusal was incidental.
    function test_R1_control_theLaunchCompletesAroundTheReentry() public {
        hostile.arm(true);
        vm.deal(creator, 100_000e18 + DUST);
        (Launched memory L,) = _launchWithValue(0, true, OFFER + DUST);
        assertGt(IERC20(L.token).balanceOf(creator), 0, "the launch did not survive the reentry");
    }

    /// @notice 🔴 THE PAIRED ARM. Armed and disarmed, the SAME launch produces
    ///         the SAME tokens and the SAME spend.
    ///
    /// @dev This is the assertion the splitter's bug would have failed. There,
    ///      nothing reverted and no accounting was wrong - the only witness was
    ///      that the same crank, run two ways, bought different amounts. If the
    ///      reentry above bought so much as one extra unit through the exempt
    ///      address, these numbers would differ.
    function test_R2_theReentryChangesNOTHINGThatCanBeMeasured() public {
        uint256 snap = vm.snapshotState();

        hostile.arm(false);
        vm.deal(creator, 100_000e18 + DUST);
        (Launched memory a, uint256 spentA) = _launchWithValue(0, true, OFFER + DUST);
        uint256 gotA = IERC20(a.token).balanceOf(creator);

        vm.revertToState(snap);

        hostile.arm(true);
        vm.deal(creator, 100_000e18 + DUST);
        (Launched memory b, uint256 spentB) = _launchWithValue(0, true, OFFER + DUST);
        uint256 gotB = IERC20(b.token).balanceOf(creator);

        assertTrue(hostile.fired(), "CONTROL FAILED: the armed run never reentered");
        assertGt(gotA, 0, "CONTROL FAILED: the disarmed run bought nothing, so there is nothing to compare");
        assertEq(gotB, gotA, "the reentry changed what the creator received");
        assertEq(spentB, spentA, "the reentry changed what the creator spent");
    }

    /*//////////////////////////////////////////////////////////////////
        R3 - THE SPLITTER'S OWN SHAPE, TRIED ON THE PORTAL

        The splitter was exploitable because value could be DONATED to it and
        a permissionless function then spent it. The Portal has no `receive`
        and no `fallback` - pinned in the unit suite - but on Arc the quote is
        the GAS TOKEN seen through `0x3600`, so a balance can still be put
        there by force-feed. The question is whether anything spends it.
    //////////////////////////////////////////////////////////////////*/

    /// @notice DONATED QUOTE BUYS NOTHING. A Portal force-fed before a launch
    ///         produces byte-identical numbers to one that was not, and still
    ///         holds the donation afterwards.
    ///
    /// @dev `test_D2_aForceFedPortalStillLaunches` already shows the launch
    ///      SURVIVES a force-feed. It does not show the donation is
    ///      UNSPENDABLE, which is the splitter's actual defect: there, the
    ///      launch survived too and the donation was quietly converted into
    ///      token at the exempt price.
    function test_R3_donatedQuoteDoesNotBuyOneExtraUnit() public {
        uint256 snap = vm.snapshotState();

        hostile.arm(false);
        fundNative18(creator, 100_000e18);
        (Launched memory a, uint256 spentA) = _launchWithValue(0, true, OFFER);
        uint256 gotA = IERC20(a.token).balanceOf(creator);

        vm.revertToState(snap);

        uint256 donation = 5_000e18;
        vm.deal(address(portal), donation);
        hostile.arm(false);
        fundNative18(creator, 100_000e18);
        (Launched memory b, uint256 spentB) = _launchWithValue(0, true, OFFER);
        uint256 gotB = IERC20(b.token).balanceOf(creator);

        assertEq(gotB, gotA, "donated quote bought token");
        assertEq(spentB, spentA, "donated quote changed what the creator spent");
        assertGe(address(portal).balance, donation, "the donation was spent");
    }

    /// @notice 🔴 THE CONTROL FOR R3, AND IT IS THE ONE THAT MATTERS.
    ///
    /// @dev R3 asserts two numbers are EQUAL. That is satisfied by a comparison
    ///      that cannot tell anything apart - if `tokensOut` were pinned by the
    ///      price ceiling regardless of input, R3 would pass on a Portal that
    ///      really did spend the donation. So: the same comparison is shown to
    ///      SEE a difference when the money genuinely changes, by moving the
    ///      creator's own offer instead of the donation.
    function test_R3_control_theSameComparisonSEESAGenuineChange() public {
        uint256 snap = vm.snapshotState();

        hostile.arm(false);
        fundNative18(creator, 100_000e18);
        (Launched memory a,) = _launchWithValue(0, true, OFFER);
        uint256 gotA = IERC20(a.token).balanceOf(creator);

        vm.revertToState(snap);

        hostile.arm(false);
        fundNative18(creator, 100_000e18);
        (Launched memory b,) = _launchWithValue(0, true, OFFER / 2);
        uint256 gotB = IERC20(b.token).balanceOf(creator);

        assertTrue(gotA != gotB, "CONTROL FAILED: this comparison cannot see a real change in the money");
    }

    /*//////////////////////////////////////////////////////////////////
        R4 - THE EXEMPTION IS PARTIAL, AND THAT IS CONDITION (a)
    //////////////////////////////////////////////////////////////////*/

    /// @notice THE OPENING BUY IS EXEMPT FROM THE SNIPE TAX AND NOT FROM THE
    ///         CREATOR'S. `rate = taxBps` sits ABOVE the `sender != portal`
    ///         branch in `ArgusV4TaxHook.afterSwap`, so a taxed launch's own
    ///         opening buy still pays.
    ///
    /// @dev Named here because it is the first of the three conditions that
    ///      bound the exempt-address-plus-swap-path shape, and because it is the
    ///      one a reader is most likely to assume is total. It is measured at
    ///      the SPLITTER, not off the hook's own event: a test that trusts the
    ///      subject's report measures the report.
    function test_R4_theExemptOpeningBuyStillPaysTheCreatorsOwnTax() public {
        hostile.arm(false);
        fundNative18(creator, 100_000e18);
        (Launched memory L,) = _launchWithValue(900, true, OFFER);
        assertGt(
            IERC20(L.token).balanceOf(L.splitter),
            0,
            "the opening buy paid no tax at all - the exemption is total, not partial"
        );
    }

    /// @notice CONTROL. On a `taxBps == 0` launch the same measurement reads
    ///         ZERO, so R4 is reading the creator's tax rather than some other
    ///         token the splitter happens to hold at that point in a launch.
    function test_R4_control_aZeroTaxLaunchPaysNothing() public {
        hostile.arm(false);
        fundNative18(creator, 100_000e18);
        (Launched memory L,) = _launchWithValue(0, true, OFFER);
        assertEq(
            IERC20(L.token).balanceOf(L.splitter),
            0,
            "CONTROL FAILED: the splitter holds token on a zero-tax launch, so R4 measures something else"
        );
    }
}
