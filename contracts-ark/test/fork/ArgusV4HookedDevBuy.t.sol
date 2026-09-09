// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Vm} from "forge-std/Vm.sol";

import {IV4PoolManager, IV4PositionManagerPad, IV4StateView} from "../../src/ArgusV4Portal.sol";
import {ArgusV4HookedPortal} from "../../src/ArgusV4HookedPortal.sol";
import {ArgusV4HookedLocker} from "../../src/ArgusV4HookedLocker.sol";
import {ArgusV4HookedSplitter} from "../../src/ArgusV4HookedSplitter.sol";
import {ArgusV4LaunchToken} from "../../src/ArgusV4LaunchToken.sol";
import {ArgusV4TaxHook} from "../../src/ArgusV4TaxHook.sol";
import {ArgusUnits} from "../../src/libraries/ArgusUnits.sol";
import {ArgusV4DevBuy} from "../../src/libraries/ArgusV4DevBuy.sol";
import {ArcV4, PoolKey} from "../utils/ArcV4.sol";
import {HookedLineBase, HookedSwapper} from "./ArgusV4HookedLine.t.sol";

/*//////////////////////////////////////////////////////////////////////////
        THE OPENING BUY ON THE HOOKED LINE

    WHY THIS FILE EXISTS AT ALL. `80925df` ported the dev buy onto
    `ArgusV4HookedPortal` and stopped at a contract that would not deploy,
    which was the right call and left no room for tests. So until this file
    there was no test anywhere that sent value into the hooked Portal: every
    `launch{value:}` in the tree drove the FROZEN `ArgusV4Portal`, and M25 to
    M27 in the mutation harness all instantiate `ArgusV4PortalHarness`.

    MEASURED RATHER THAN ASSERTED. With each of the three guards in
    `ArgusV4DevBuy` destroyed in turn, all 631 fork tests still passed. The
    guards were not weak, they were unreached, and a guard that moved into a
    delegatecall and stopped being reachable looks exactly like one that works.

    HOUSE DISCIPLINE. Every refusal is paired with the same shape disarmed, so
    a refusal cannot be satisfied by a double that is merely broken.
//////////////////////////////////////////////////////////////////////////*/

/// @dev The launch helper the base does not have. `_launchInsideTheSnipeWindow`
///      takes no value because every suite that predates the port launches with
///      none, so this mirrors it and adds the callvalue.
abstract contract HookedDevBuyBase is HookedLineBase {
    uint16[4] internal ALLOC = [uint16(3000), 2000, 0, 5000];

    /// @dev THE CLOCK IS LEFT WHERE THE LAUNCH PUT IT, which is the whole point
    ///      for the exemption suite: the opening buy runs at `elapsed == 0`,
    ///      where an ordinary trader pays 9900 bps.
    /// @dev 🔴 `taxBps == 0` MEANS A ZERO BUY LEG, NOT A ZERO PAIR. The pad
    ///      refuses a launch that taxes neither side, and every measurement in
    ///      this file is of the DEV BUY, which is a buy. A zero buy leg keeps
    ///      each of them exact - the dev buy still pays no creator tax - while
    ///      the one basis point on the sell leg exists only to clear that
    ///      refusal. A flat 1 bps on both would have perturbed every amount in
    ///      this suite instead.
    function _launchWithValue(uint16 taxBps, bool tokenIs0, uint256 valueNative18)
        internal
        returns (Launched memory L, uint256 spentNative18)
    {
        uint16 sellBps = taxBps == 0 ? 1 : taxBps;
        bytes32 s = _saltFor(creator, tokenIs0);
        (bytes32 hookSalt, address predictedHook,) = _mineHook(creator, s, taxBps, sellBps);

        uint256 before = creator.balance;
        vm.prank(creator);
        address token =
            portal.launch{value: valueNative18}(_params(taxBps, sellBps, ALLOC), _meta(), s, hookSalt);
        spentNative18 = before - creator.balance;

        L = _readLaunch(portal, token);
        assertEq(L.hook, predictedHook, "the deployed hook is not the mined address");
    }

    /// @dev Mine the salts WITHOUT launching, so a test expecting a revert can
    ///      put `vm.expectRevert` immediately before `launch` and nothing else.
    ///      🔴 `_launchWithValue` cannot be used for a refusal: it reads
    ///      `hookInitCodeHash` and `predictSplitter` off the Portal on the way
    ///      in, so the cheatcode would arm against the first of those instead
    ///      of against the launch. That is how D3 first failed, reporting the
    ///      right error from the wrong call.
    function _mineFor(uint16 taxBps, bool tokenIs0)
        internal
        view
        returns (bytes32 s, bytes32 hookSalt)
    {
        s = _saltFor(creator, tokenIs0);
        (hookSalt,,) = _mineHook(creator, s, taxBps);
    }

    /// @dev One ordinary buy through the swapper, and what the splitter received
    ///      for it. Measured at the SPLITTER rather than off the hook's own
    ///      event, for the reason the steady-state suites give: a test that
    ///      trusts the subject's report measures the report.
    function _ordinaryBuyFee(Launched memory L, uint256 amount6) internal returns (uint256) {
        PoolKey memory k = _key(L);
        bool z4o = _buyIsZeroForOne(L);
        HookedSwapper s = _newSwapper(L, amount6, 0);

        // BOTH RECIPIENTS, since the opening share now goes to the treasury.
        uint256 before =
            IERC20(L.token).balanceOf(L.splitter) + IERC20(L.token).balanceOf(treasury);
        vm.prank(address(s));
        s.swap(k, z4o, -int256(amount6), _limit(z4o));
        return IERC20(L.token).balanceOf(L.splitter) + IERC20(L.token).balanceOf(treasury)
            - before;
    }
}

/*//////////////////////////////////////////////////////////////////////////
        D0 - SMOKE
//////////////////////////////////////////////////////////////////////////*/

/// @dev FIRST TEST WRITTEN IN THIS FILE AND DELIBERATELY THE SMALLEST ONE.
///      Everything below assumes a hooked launch can carry value, that the
///      delegatecall into `ArgusV4DevBuy` returns, and that the fixture funds
///      the creator in a unit the Portal accepts. None of those had ever run.
contract HookedDevBuySmokeTest is HookedDevBuyBase {
    function setUp() public {
        _fork();
    }

    function test_D0_aHookedLaunchCanCarryAnOpeningBuy() public {
        fundNative18(creator, 200e18);
        (Launched memory L,) = _launchWithValue(0, true, 100e18);
        assertGt(IERC20(L.token).balanceOf(creator), 0, "the creator received no tokens");
    }
}

/*//////////////////////////////////////////////////////////////////////////
        D1 - THE ANTI-SNIPE EXEMPTION, WHICH IS THE ONE THAT MATTERS

    The hook exempts `sender == portal` from the OPENING tax and from nothing
    else. `beforeInitialize` writes `launchedAt = block.timestamp`, so an
    opening buy runs at `elapsed == 0` where the schedule reads 9900 bps.

    🔴 THE FAILURE THIS CATCHES IS SILENT. If the exemption does not fire, the
    dev buy pays 99% and the launch STILL SUCCEEDS - the creator simply
    receives a hundredth of what they paid for, with no revert and no event to
    say why. Nothing else in the suite would notice.

    AND IT IS THE DELEGATECALL THAT IS ON TRIAL. v4 passes the contract that
    called `poolManager.swap` as `afterSwap`'s `sender`. Under lever B that
    call is made from inside `ArgusV4DevBuy` through a delegatecall, so
    `address(this)` has to still be the Portal for the exemption to fire. That
    property had previously been measured only through `HookedSwapper`, never
    through the Portal itself.
//////////////////////////////////////////////////////////////////////////*/
contract HookedDevBuySnipeExemptionTest is HookedDevBuyBase {
    function setUp() public {
        _fork();
    }

    /// THE EXEMPTION FIRES. A zero-tax launch means the Portal's total rate is
    /// zero and the hook returns early, so the splitter must receive NOTHING.
    ///
    /// PAIRED WITH A POSITIVE, and that pairing is not decoration: "the
    /// splitter got nothing" is equally satisfied by a dev buy that silently
    /// failed to swap at all, which is the exact shape of the bug being hunted.
    function test_D1_theOpeningBuyPaysNoOpeningTax() public {
        fundNative18(creator, 200e18);
        (Launched memory L,) = _launchWithValue(0, true, 100e18);

        assertEq(
            ArgusV4TaxHook(L.hook).currentSnipeTaxBps(),
            9_900,
            "the window is not open, so this proves nothing"
        );
        assertGt(IERC20(L.token).balanceOf(creator), 0, "the dev buy did not execute");
        assertEq(IERC20(L.token).balanceOf(L.splitter), 0, "the opening buy paid a tax");
        assertEq(IERC20(L.token).balanceOf(treasury), 0, "the opening buy paid an opening tax");
    }

    /// THE CONTROL, AND BOTH HALVES HAVE TO FIRE. The same launch, the same
    /// window, an ORDINARY buyer: they pay. Without this the test above is
    /// equally satisfied by a hook that taxes nobody.
    function test_D1_control_anOrdinaryBuyerInTheSameWindowPaysIt() public {
        fundNative18(creator, 200e18);
        (Launched memory L,) = _launchWithValue(0, true, 100e18);

        assertEq(ArgusV4TaxHook(L.hook).currentSnipeTaxBps(), 9_900, "the window closed early");
        assertGt(_ordinaryBuyFee(L, 5_000_000), 0, "the ordinary buyer paid no opening tax");
    }

    /// THE SAME COMPARISON AS A RATIO, on one launch, so the two sides cannot
    /// differ by anything except who was swapping. The creator's tokens per
    /// unit of quote against an ordinary buyer's, in the same block.
    function test_D1_theCreatorKeepsRoughlyAHundredTimesWhatASniperWould() public {
        fundNative18(creator, 200e18);
        uint256 spend6 = 5_000_000;
        (Launched memory L,) = _launchWithValue(0, true, ArgusUnits.toNative18(spend6));

        uint256 creatorGot = IERC20(L.token).balanceOf(creator);

        // The same size buy, same launch, same window, through the swapper.
        PoolKey memory k = _key(L);
        bool z4o = _buyIsZeroForOne(L);
        HookedSwapper s = _newSwapper(L, spend6, 0);
        vm.prank(address(s));
        s.swap(k, z4o, -int256(spend6), _limit(z4o));
        uint256 sniperGot = IERC20(L.token).balanceOf(address(s));

        assertGt(sniperGot, 0, "CONTROL: the ordinary buy did not execute either");
        assertGt(creatorGot, sniperGot * 50, "the creator was taxed like a sniper");
    }

    /// 🔴 THE ONE THAT DISTINGUISHES "EXEMPT FROM THE OPENING TAX" FROM
    /// "EXEMPT FROM EVERYTHING". The exemption sits below `rate = taxBps` and
    /// covers only `snipeBps`, so an opening buy on a taxed launch still pays
    /// the creator's own tax. If a later change hoisted the exemption above
    /// that line the two tests above would both stay green and only this one
    /// would go red.
    function test_D1_theOpeningBuyStillPaysTheCreatorsOwnTax() public {
        fundNative18(creator, 200e18);
        (Launched memory L,) = _launchWithValue(500, true, 100e18);

        uint256 taken = IERC20(L.token).balanceOf(L.splitter);
        uint256 kept = IERC20(L.token).balanceOf(creator);

        assertGt(taken, 0, "the creator's own tax was skipped as well");

        // 500 bps of the token leg, which is `taken` out of `taken + kept`.
        // Loose bounds: the point is that it is the creator's 5% rather than
        // the sniper's 99%, not that it is exact to the wei.
        uint256 bps = (taken * 10_000) / (taken + kept);
        assertGt(bps, 400, "less than the creator's tax was taken");
        assertLt(bps, 600, "more than the creator's tax was taken");
    }
}

/*//////////////////////////////////////////////////////////////////////////
        D2 - THE PORT OF L2, WHICH IS WHERE THE THREE GUARDS LIVE
//////////////////////////////////////////////////////////////////////////*/
contract HookedDevBuyTest is HookedDevBuyBase {
    function setUp() public {
        _fork();
    }

    /// Both orientations. Which side of the quote the mined token lands on is
    /// decided by address ordering rather than being an invariant.
    function test_D2_theOpeningBuyHandsTheCreatorTokens_tokenIsToken0() public {
        fundNative18(creator, 200e18);
        (Launched memory L,) = _launchWithValue(0, true, 100e18);
        assertTrue(L.tokenIsToken0, "the fixture did not produce the requested orientation");
        assertGt(IERC20(L.token).balanceOf(creator), 0, "the creator received nothing");
    }

    function test_D2_theOpeningBuyHandsTheCreatorTokens_tokenIsToken1() public {
        fundNative18(creator, 200e18);
        (Launched memory L,) = _launchWithValue(0, false, 100e18);
        assertFalse(L.tokenIsToken0, "the fixture did not produce the requested orientation");
        assertGt(IERC20(L.token).balanceOf(creator), 0, "the creator received nothing");
    }

    /// A launch with no value takes no unlock at all, which is what lets every
    /// other hooked test still mean what it meant before the port.
    function test_D2_zeroValueTakesNoOpeningBuy() public {
        (Launched memory L,) = _launchWithValue(0, true, 0);
        assertEq(IERC20(L.token).balanceOf(creator), 0, "a zero-value launch bought something");
    }

    /// CHECK 1 AND CHECK 3 TOGETHER. The Portal ends holding at least what it
    /// began with, and the creator's spend is bounded by what they sent.
    function test_D2_thePortalIsNoRicherAndNoPoorer() public {
        fundNative18(creator, 200e18);
        uint256 portalBefore = address(portal).balance;
        (, uint256 spent) = _launchWithValue(0, true, 100e18);
        assertGe(address(portal).balance, portalBefore, "the Portal lost quote on a launch");
        assertLe(spent, 100e18, "the launch spent more than the creator sent");
    }

    /// The refund is real rather than notional: value below the 1e12 grid
    /// cannot be spent through the ERC-20 view, so it must come back rather
    /// than settle as dust in a contract with no function to move it.
    function test_D2_subGridWeiIsRefundedRatherThanStranded() public {
        uint256 portalBefore = address(portal).balance;
        // Dealt directly: `fundNative18` refuses anything off the 1e12 grid,
        // and being off it is the whole point here.
        vm.deal(creator, 200e18 + 7);
        (Launched memory L,) = _launchWithValue(0, true, 100e18 + 7);
        assertGt(IERC20(L.token).balanceOf(creator), 0, "CONTROL: the buy did not happen");
        assertEq(address(portal).balance, portalBefore, "the Portal kept unspendable dust");
    }

    /// A FORCE-FEED BEFORE THE LAUNCH CHANGES NOTHING, because the standing
    /// balance appears on both sides of the floor comparison and cancels. This
    /// is the property the v3 line learned the hard way, when an equality made
    /// permanently false by one wei bricked an immutable pad.
    function test_D2_aForceFedPortalStillLaunches() public {
        vm.deal(address(portal), 5e18);
        fundNative18(creator, 200e18);
        uint256 portalBefore = address(portal).balance;
        (Launched memory L,) = _launchWithValue(0, true, 100e18);
        assertGt(IERC20(L.token).balanceOf(creator), 0, "the launch failed on a force-fed Portal");
        assertGe(address(portal).balance, portalBefore, "the force-fed balance was spent");
    }

    /// THE EMITTED FIGURES ARE MEASURED, NOT THE VENUE'S REPORT. `tokensOut`
    /// must equal what the creator actually holds and `quoteIn6` what actually
    /// left them, which is the assertion check 1 exists to make possible.
    function test_D2_theEventReportsWhatActuallyHappened() public {
        fundNative18(creator, 200e18);
        uint256 before = creator.balance;

        vm.recordLogs();
        (Launched memory L,) = _launchWithValue(0, true, 100e18);
        Vm.Log[] memory logs = vm.getRecordedLogs();

        bytes32 sig = keccak256("DevBuy(address,address,uint256,uint256)");
        bool seen;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].topics.length == 0 || logs[i].topics[0] != sig) continue;
            // UNDER DELEGATECALL THE EMITTER IS THE PORTAL, even though the
            // event is declared on the library. Asserted rather than assumed,
            // because an indexer keyed on the Portal address depends on it.
            assertEq(logs[i].emitter, address(portal), "the event was not emitted by the Portal");
            (uint256 quoteIn6, uint256 tokensOut) = abi.decode(logs[i].data, (uint256, uint256));
            assertEq(
                tokensOut, IERC20(L.token).balanceOf(creator), "tokensOut is not what the creator holds"
            );
            assertEq(
                ArgusUnits.toNative18(quoteIn6),
                before - creator.balance,
                "quoteIn6 is not what left the creator"
            );
            seen = true;
        }
        assertTrue(seen, "no DevBuy event was emitted");
    }

    /// A STRANGER CANNOT DRIVE THE CALLBACK. Condition one alone turns this
    /// away: `unlock` calls back on its own caller, so an attacker is called
    /// back at their own address, never here.
    ///
    /// 🔴 THIS GUARD STAYED ON THE PORTAL under lever B while the body moved,
    /// so it is also the test that the split kept the entry point guarded.
    function test_D2_aStrangerCannotCallUnlockCallback() public {
        vm.expectRevert(ArgusV4HookedPortal.UnexpectedCallback.selector);
        portal.unlockCallback(abi.encode(address(0xBEEF), address(0xFEED), uint256(1)));
    }

    /// CONTROL for the guard: the PoolManager itself is refused too when no
    /// launch is in flight, which is condition two doing the work. Without this
    /// the test above passes for a contract that reverts on everything.
    function test_D2_control_evenThePoolManagerIsRefusedOutsideALaunch() public {
        vm.prank(ArcV4.POOL_MANAGER);
        vm.expectRevert(ArgusV4HookedPortal.UnexpectedCallback.selector);
        portal.unlockCallback(abi.encode(address(0xBEEF), address(0xFEED), uint256(1)));
    }
}

/*//////////////////////////////////////////////////////////////////////////
        D3 - THE SUPPLY CEILING

    Its own suite because it needs a Portal built with a real one, and every
    other suite here deliberately runs uncapped.
//////////////////////////////////////////////////////////////////////////*/
contract HookedDevBuyCapTest is HookedDevBuyBase {
    /// 1% of supply. Small enough that an ordinary opening buy clears it,
    /// which is what makes the refusal reachable at all.
    uint16 internal constant CAP_BPS = 100;

    function setUp() public {
        _fork();
        // The base's Portal is uncapped. Rebuild it with a real ceiling and
        // fresh implementations, which are stateless, so a second set costs
        // nothing but gas. `cfgReg` and `trackerImpl` are reused from `_fork`.
        portal = new ArgusV4HookedPortal(
            IV4PoolManager(ArcV4.POOL_MANAGER),
            IV4PositionManagerPad(ArcV4.POSITION_MANAGER),
            IV4StateView(ArcV4.STATE_VIEW),
            address(new ArgusV4LaunchToken(address(trackerImpl), ArcV4.POOL_MANAGER, ArgusUnits.USDC, cfgReg)),
            address(new ArgusV4HookedLocker()),
            address(new ArgusV4HookedSplitter()),
            ArgusUnits.USDC,
            treasury,
            TREASURY_BPS,
            CAP_BPS,
            0xf5A088fd51f93f798AD3f11e13B737DeD990eeEB
        );
    }

    function test_D3_theCapRefusesAnOversizedOpeningBuy() public {
        (bytes32 s, bytes32 hookSalt) = _mineFor(0, true);
        fundNative18(creator, 20_000e18);

        vm.prank(creator);
        vm.expectRevert(ArgusV4HookedPortal.DevBuyExceedsCap.selector);
        portal.launch{value: 4_000e18}(_params(0, ALLOC), _meta(), s, hookSalt);
    }

    /// CONTROL. The same Portal, the same launch, a smaller buy, so the
    /// refusal above is the ceiling rather than an unrelated failure.
    function test_D3_control_aSmallEnoughBuyClearsTheSameCap() public {
        fundNative18(creator, 20_000e18);
        (Launched memory L,) = _launchWithValue(0, true, 1e18);
        uint256 got = IERC20(L.token).balanceOf(creator);
        assertGt(got, 0, "the small buy did not execute");
        assertLe(
            got,
            (IERC20(L.token).totalSupply() * CAP_BPS) / 10_000,
            "the control bought more than the cap allows"
        );
    }
}

/*//////////////////////////////////////////////////////////////////////////
        D4 - THE PRICE CEILING

    `DEV_BUY_MAX_TICK_MOVE` bounds how far the opening buy may walk the pool
    from its OWN opening tick.

    🔴 THE OBVIOUS TEST HERE IS THE WRONG ONE. "A huge buy is partly refunded"
    and "a small buy is not" differ in two variables at once, and a partial
    fill caused by thin liquidity looks identical to one caused by the tick
    limit. So the assertion is tied to the mechanism instead: where the pool
    ACTUALLY ENDED relative to where it started.
//////////////////////////////////////////////////////////////////////////*/
contract HookedDevBuyPriceCeilingTest is HookedDevBuyBase {
    function setUp() public {
        _fork();
    }

    function _tickNow(Launched memory L) internal view returns (int24 t) {
        (, t,,) = SV.getSlot0(_poolId(L));
    }

    /// A buy far larger than the ceiling allows stops AT the ceiling.
    function test_D4_anEnormousOpeningBuyIsStoppedAtTheCeiling() public {
        fundNative18(creator, 100_000e18);
        (Launched memory L, uint256 spent) = _launchWithValue(0, true, 50_000e18);

        int24 moved = _tickNow(L) - L.tickStart;
        if (moved < 0) moved = -moved;

        assertLe(
            uint256(uint24(moved)),
            uint256(uint24(portal.DEV_BUY_MAX_TICK_MOVE())),
            "the opening buy walked past the ceiling"
        );
        // AND IT ACTUALLY REACHED IT, so the bound above is the thing that
        // stopped the buy rather than a limit it never approached.
        assertGt(
            uint256(uint24(moved)),
            uint256(uint24(portal.DEV_BUY_MAX_TICK_MOVE())) / 2,
            "the buy never approached the ceiling, so this measures nothing"
        );
        assertLt(spent, 50_000e18, "the whole offer was spent, so nothing was bounded");
    }

    /// CONTROL. An ordinary buy on the same shape of launch lands nowhere near
    /// the ceiling and spends everything it was given.
    function test_D4_control_anOrdinaryOpeningBuyIsNowhereNearTheCeiling() public {
        fundNative18(creator, 200e18);
        (Launched memory L, uint256 spent) = _launchWithValue(0, true, 10e18);

        int24 moved = _tickNow(L) - L.tickStart;
        if (moved < 0) moved = -moved;

        assertLt(
            uint256(uint24(moved)),
            uint256(uint24(portal.DEV_BUY_MAX_TICK_MOVE())) / 4,
            "an ordinary buy was already near the ceiling, so D4 proves nothing"
        );
        assertEq(spent, 10e18, "an unbounded buy did not spend its whole offer");
    }

    /// @notice 🔴 THE BOUND THE TWO TESTS ABOVE USE IS THE ONE THE SWAP OBEYS.
    ///
    /// @dev Both of them read `portal.DEV_BUY_MAX_TICK_MOVE()` and compare the
    ///      observed tick move against it, which makes the PUBLISHED number the
    ///      instrument as well as the subject. That is fine only while the
    ///      published number IS the enforced number, and for a while it was not:
    ///      the Portal carried its own literal, the swap obeyed the library's,
    ///      and raising the Portal's to 20,000 loosened D4's own bound rather
    ///      than failing it. Green, in both tests above, with the published
    ///      ceiling 44% wrong.
    ///
    ///      The Portal now defines its constant AS `ArgusV4DevBuy`'s, so this
    ///      reads a DEPLOYED getter back against the constant the library
    ///      actually enforces - the bytecode half of the same claim
    ///      `HookedDevBuyTickCeilingTest` makes about the source, which is the
    ///      half that runs with no RPC.
    function test_D4_thePublishedCeilingIsTheEnforcedCeiling() public view {
        assertEq(
            int256(portal.DEV_BUY_MAX_TICK_MOVE()),
            int256(ArgusV4DevBuy.DEV_BUY_MAX_TICK_MOVE),
            "the deployed Portal publishes a tick ceiling ArgusV4DevBuy does not enforce: D4's own bound is wrong"
        );
    }
}
