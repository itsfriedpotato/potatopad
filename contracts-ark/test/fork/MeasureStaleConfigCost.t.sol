// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {Vm} from "forge-std/Vm.sol";
import {console2} from "forge-std/console2.sol";
import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";

import {ArgusV4LaunchToken} from "../../src/ArgusV4LaunchToken.sol";
import {ArgusV4RewardTracker} from "../../src/ArgusV4RewardTracker.sol";
import {ArgusV4LaunchConfig, RewardConfig, RewardMode} from "../../src/ArgusV4LaunchConfig.sol";
import {ArgusV4FeeLocker} from "../../src/ArgusV4FeeLocker.sol";
import {
    ArgusV4Portal,
    IV4PoolManager,
    IV4PositionManagerPad,
    IV4StateView,
    V4LaunchParams,
    V4TokenMeta
} from "../../src/ArgusV4Portal.sol";
import {ArgusUnits} from "../../src/libraries/ArgusUnits.sol";
import {Arc} from "../utils/Arc.sol";
import {ArcV4} from "../utils/ArcV4.sol";
import {ArcPrecompiles} from "../utils/Fixtures.sol";

/*//////////////////////////////////////////////////////////////////////////
    WHAT A STALE REWARD CONFIG COSTS, ON A REAL ARC 5042 FORK

    THE STATE BEING MEASURED. `ArgusV4LaunchConfig` is keyed by creator and
    PERSISTS - its own natspec says so and calls it deliberate. A creator who
    once launched under `RewardMode.QUOTE` or `IN_KIND` and never rewrote the
    entry launches again under that same mode, however many months later. The
    frozen Portal carries no reward argument at all, so nothing on the launch
    path can contradict the registry; `ArgusV4LaunchToken._wireRewards` reads a
    mode that is not `NONE` and clones a tracker. From that point every ERC-20
    transfer of that token calls `setShare` on BOTH parties, forever, to a
    contract that nothing on this line ever funds.

    THE HOOKED LINE REFUSES THE OPPOSITE CASE AND ONLY THE OPPOSITE CASE.
    `ArgusV4HookedPortal` (branch `verify/v4-hooked-portal`, F-1) reverts on
    `p.dividendBps != 0 && rewardTracker() == address(0)` - a dividend sold with
    nobody to pay it. `dividendBps == 0` with a tracker present passes that
    check untouched, because the check does not look at it.

    WHY THIS MEASUREMENT IS VALID FOR BOTH LINES. The three files that carry the
    whole of the cost - `ArgusV4LaunchConfig.sol`, `ArgusV4LaunchToken.sol`,
    `ArgusV4RewardTracker.sol` - are BYTE-IDENTICAL on `arc-chain` and on
    `verify/v4-hooked-portal`; `test_Z2_theCostBearingSourcesHashToTheRecordedValues`
    hashes them from disk so the claim is checked and not asserted.

    PIN 19,370,000, matching `ArgusV4LaunchTokenFork.t.sol` so any disagreement
    with that file's figures is attributable to this rig rather than to the
    block. `test_Z1_gasDoesNotDependOnTheBlock` re-measures one arm at a second
    pin and requires the two to be EQUAL, which is what makes the pin choice
    free rather than lucky.

    HOW THE GAS IS MEASURED, AND WHAT THE NUMBER IS NOT. Every arm runs through
    {_measure}, which cools the token and the tracker (`vm.cool` marks the
    account and all its slots cold) and then re-warms ONLY the token account
    with an EXTCODESIZE. That is the warmth a real transaction has: `tx.to` is
    pre-warmed by EIP-2929, its storage is not, and the tracker - which the
    transaction never names - is cold. The figure is the execution cost of the
    call and EXCLUDES the 21,000 intrinsic and the calldata bytes, which are
    identical in every arm and would only dilute the percentages.
//////////////////////////////////////////////////////////////////////////*/

abstract contract StaleConfigBase is Test {
    uint256 internal constant PIN = 19_370_000;
    uint256 internal constant PIN_B = 19_120_000;
    uint256 internal constant SUPPLY = 1e27;

    address internal creator = address(0xC4EA702);
    address internal treasury = address(0x7EA5);
    address internal portalStub = address(0x9012A1);

    ArgusV4LaunchConfig internal cfgReg;
    ArgusV4RewardTracker internal trackerImpl;
    ArgusV4LaunchToken internal tokenImpl;

    address internal whale = address(0x3A1E);

    function _fork(uint256 pin) internal {
        vm.createSelectFork(vm.envString("ARC_RPC_URL"), pin);
        require(block.chainid == Arc.CHAIN_ID, "not Arc");
        ArcPrecompiles.install();

        cfgReg = new ArgusV4LaunchConfig();
        trackerImpl = new ArgusV4RewardTracker();
        tokenImpl = new ArgusV4LaunchToken(address(trackerImpl), ArcV4.POOL_MANAGER, ArgusUnits.USDC, cfgReg);
    }

    function _setMode(RewardMode m, uint96 minShare) internal {
        vm.prank(creator);
        cfgReg.setConfig(RewardConfig({mode: m, minimumShareBalance: minShare}));
    }

    /// @dev A token born the way `ArgusV4Portal._deployParts` births one - clone
    ///      the frozen implementation, then call the frozen eight-argument seam
    ///      with `owner = the creator that signed`. The Portal is not in the loop
    ///      because it contributes nothing to `_update`; `test_S0` drives the real
    ///      Portal separately and asserts this shortcut produces the same wiring.
    function _mint(RewardMode m, uint96 minShare) internal returns (ArgusV4LaunchToken t) {
        _setMode(m, minShare);
        t = ArgusV4LaunchToken(Clones.clone(address(tokenImpl)));
        address[] memory extra = new address[](0);
        t.initialize("Argus", "ARG", "ipfs://argus", SUPPLY, whale, creator, portalStub, extra);
    }

    /// @dev THE INSTRUMENT. Cool everything the call will touch, re-warm only the
    ///      account a real transaction would have warmed, then meter one transfer.
    function _measure(ArgusV4LaunchToken t, address from, address to, uint256 amount)
        internal
        returns (uint256 used)
    {
        address tracker = t.rewardTracker();
        vm.cool(address(t));
        if (tracker != address(0)) vm.cool(tracker);

        // EXTCODESIZE on the token, so `tx.to` is warm and its slots are not.
        // Assigned to a variable the compiler cannot elide.
        uint256 warm = address(t).code.length;
        require(warm != 0, "token has no code");

        vm.prank(from);
        uint256 g0 = gasleft();
        t.transfer(to, amount);
        used = g0 - gasleft();
    }

    function _pct(uint256 delta, uint256 base) internal pure returns (uint256 tenths) {
        return (delta * 1000) / base;
    }

    function _row(string memory label, uint256 none, uint256 stale) internal pure {
        console2.log(label);
        console2.log("   no tracker      :", none);
        console2.log("   stale tracker   :", stale);
        console2.log("   delta           :", stale - none);
        console2.log("   delta, %%x10     :", _pct(stale - none, none));
    }
}

/*//////////////////////////////////////////////////////////////////////////
    S - THE PREMISE, ON CHAIN, THROUGH THE REAL PORTAL
//////////////////////////////////////////////////////////////////////////*/

contract StaleConfigPremiseTest is StaleConfigBase {
    function setUp() public {
        _fork(PIN);
    }

    function _portal() internal returns (ArgusV4Portal p) {
        p = new ArgusV4Portal(
            IV4PoolManager(ArcV4.POOL_MANAGER),
            IV4PositionManagerPad(ArcV4.POSITION_MANAGER),
            IV4StateView(ArcV4.STATE_VIEW),
            address(tokenImpl),
            address(new ArgusV4FeeLocker()),
            treasury,
            3_000,
            // UNCAPPED. This suite measures what a STALE REWARD CONFIG costs per
            // transfer; it launches with no value, so the dev-buy ceiling is not
            // one of its variables and 10000 keeps it measuring what it did.
            10_000
        );
    }

    function _salt(ArgusV4Portal p) internal view returns (bytes32) {
        for (uint256 i; i < 8192; ++i) {
            address a = p.predictToken(creator, bytes32(i));
            if (uint160(a) < uint160(ArgusUnits.USDC)) return bytes32(i);
        }
        revert("no salt");
    }

    /// @notice A SECOND LAUNCH, MONTHS LATER, ASKING FOR NOTHING, GETS A TRACKER.
    ///
    /// @dev Two launches by the same creator through the SAME real Portal. The
    ///     first writes `RewardMode.QUOTE`; the second touches the registry not at
    ///     all. Both come back with a live tracker, because the registry entry is
    ///     the only thing either launch consults.
    ///
    ///     NEGATIVE CONTROL IN THE SAME TEST: a third launch, after the creator
    ///     rewrites the entry to `NONE`, comes back with `address(0)`. Without it
    ///     "the tracker is non-zero" would be consistent with a token that always
    ///     clones one.
    function test_S0_aStaleConfigSurvivesIntoALaterLaunch() public {
        ArgusV4Portal p = _portal();

        _setMode(RewardMode.QUOTE, 0);
        // 🔴 THE SALT IS RESOLVED BEFORE THE PRANK IS ARMED, AND IT HAS TO BE.
        // `_salt` makes an external `predictToken` call, and Solidity evaluates
        // arguments before the call they belong to - so `p.launch(..., _salt(p))`
        // spends the prank on the prediction and launches as the TEST CONTRACT.
        // That is not a hypothetical: it is what this file did on its first run,
        // and the symptom was a launch with no tracker, i.e. the premise appearing
        // to be refuted by a bug in the harness.
        bytes32 s1 = _salt(p);
        vm.prank(creator);
        address first = p.launch(
            V4LaunchParams({name: "A", symbol: "A", totalSupply: SUPPLY, startFdvUsdc6: 2_500e6}),
            V4TokenMeta({imageURI: "ipfs://a", website: "", twitter: "", telegram: "", description: ""}),
            s1
        );
        assertTrue(ArgusV4LaunchToken(first).rewardTracker() != address(0), "launch 1 has no tracker");

        // MONTHS LATER. The registry is not touched; nothing else is either.
        vm.warp(block.timestamp + 180 days);
        vm.roll(block.number + 1);

        bytes32 s2 = _salt(p);
        vm.prank(creator);
        address second = p.launch(
            V4LaunchParams({name: "B", symbol: "B", totalSupply: SUPPLY, startFdvUsdc6: 2_500e6}),
            V4TokenMeta({imageURI: "ipfs://b", website: "", twitter: "", telegram: "", description: ""}),
            s2
        );

        address stale = ArgusV4LaunchToken(second).rewardTracker();
        assertTrue(stale != address(0), "the stale config did not survive - premise refuted");
        assertTrue(stale != ArgusV4LaunchToken(first).rewardTracker(), "the two launches share a tracker");
        assertEq(uint8(ArgusV4LaunchToken(second).rewardMode()), uint8(RewardMode.QUOTE), "mode");
        assertEq(ArgusV4RewardTracker(payable(stale)).payoutAsset(), ArgusUnits.USDC, "payout asset");

        // NEGATIVE CONTROL. Rewriting the entry to NONE removes the tracker, so
        // the two assertions above measure the registry and not the token.
        _setMode(RewardMode.NONE, 0);
        vm.warp(block.timestamp + 1 days);
        bytes32 s3 = _salt(p);
        vm.prank(creator);
        address third = p.launch(
            V4LaunchParams({name: "C", symbol: "C", totalSupply: SUPPLY, startFdvUsdc6: 2_500e6}),
            V4TokenMeta({imageURI: "ipfs://c", website: "", twitter: "", telegram: "", description: ""}),
            s3
        );
        assertEq(
            ArgusV4LaunchToken(third).rewardTracker(), address(0), "control failed: NONE cloned a tracker"
        );
    }

    /// @notice WHAT A LAUNCH COSTS, WITH AND WITHOUT THE STALE TRACKER, AND WHAT
    ///         THE RIGHT GATE ON THAT NUMBER IS.
    ///
    /// @dev THE FIGURE IS PRINTED AND THE ASSERTIONS ARE RELATIONAL, DELIBERATELY.
    ///     A hard equality on a launch's gas cannot separate an intended change
    ///     from an unintended one - the arithmetic is in
    ///     `MEASURE_STALE_CONFIG_COST.md` section 8 - so what is asserted here is
    ///     the SHAPE: a stale config makes a launch strictly more expensive (a
    ///     tracker is deployed and initialized), and a launch still fits in an Arc
    ///     block by a wide margin. Both survive refactoring; both fail on a
    ///     structural change. The absolute numbers belong in a snapshot that shows
    ///     up in a diff, not in an assertion that goes red.
    function test_S2_launchGasWithAndWithoutTheStaleTracker() public {
        ArgusV4Portal p1 = _portal();
        _setMode(RewardMode.NONE, 0);
        bytes32 sa = _salt(p1);
        vm.prank(creator);
        uint256 g0 = gasleft();
        p1.launch(
            V4LaunchParams({name: "N", symbol: "N", totalSupply: SUPPLY, startFdvUsdc6: 2_500e6}),
            V4TokenMeta({imageURI: "ipfs://n", website: "", twitter: "", telegram: "", description: ""}),
            sa
        );
        uint256 plain = g0 - gasleft();

        ArgusV4Portal p2 = _portal();
        _setMode(RewardMode.QUOTE, 0);
        bytes32 sb = _salt(p2);
        vm.prank(creator);
        uint256 g1 = gasleft();
        p2.launch(
            V4LaunchParams({name: "S", symbol: "S", totalSupply: SUPPLY, startFdvUsdc6: 2_500e6}),
            V4TokenMeta({imageURI: "ipfs://s", website: "", twitter: "", telegram: "", description: ""}),
            sb
        );
        uint256 withTracker = g1 - gasleft();

        console2.log("=== LAUNCH GAS, FROZEN ArgusV4Portal, ARC 5042 ===");
        console2.log("  RewardMode.NONE  :", plain);
        console2.log("  stale QUOTE      :", withTracker);
        console2.log("  the one-off cost of cloning an unfundable tracker:", withTracker - plain);
        console2.log(
            "  as a share of the 30,000,000 Arc block limit, %%x10:", (withTracker * 1000) / 30_000_000
        );

        assertGt(withTracker, plain, "a stale config deployed no tracker - the premise moved");
        // CONSEQUENCE-ANCHORED, not taste-anchored: past this a launch stops
        // fitting in a block on this chain, which is the only hard fact about a
        // launch's gas that does not depend on anybody's opinion of it.
        assertLt(withTracker, 30_000_000, "a launch no longer fits in an Arc block");
    }

    /// @notice The shortcut the gas rig uses produces the same wiring as the real
    ///         Portal, so the gas figures are about the token and not about the rig.
    function test_S1_theRigsTokenIsWiredLikeAPortalLaunch() public {
        ArgusV4Portal p = _portal();
        _setMode(RewardMode.QUOTE, 0);
        bytes32 s = _salt(p); // before the prank - see test_S0
        vm.prank(creator);
        address launched = p.launch(
            V4LaunchParams({name: "A", symbol: "A", totalSupply: SUPPLY, startFdvUsdc6: 2_500e6}),
            V4TokenMeta({imageURI: "ipfs://a", website: "", twitter: "", telegram: "", description: ""}),
            s
        );

        ArgusV4LaunchToken rig = _mint(RewardMode.QUOTE, 0);

        assertEq(uint8(rig.rewardMode()), uint8(ArgusV4LaunchToken(launched).rewardMode()), "mode");
        ArgusV4RewardTracker a = ArgusV4RewardTracker(payable(rig.rewardTracker()));
        ArgusV4RewardTracker b = ArgusV4RewardTracker(payable(ArgusV4LaunchToken(launched).rewardTracker()));
        assertEq(a.payoutAsset(), b.payoutAsset(), "payout asset");
        assertEq(a.venue(), b.venue(), "venue");
        assertEq(a.payoutDecimals(), b.payoutDecimals(), "decimals");
        assertEq(a.minimumShareBalance(), b.minimumShareBalance(), "min share");
        // The one deliberate difference: the rig's supply recipient is a holder,
        // the Portal's is the Portal (exempt) with the supply then moved to the pool.
        assertEq(rig.isExempt(ArcV4.POOL_MANAGER), true, "venue not exempt in the rig");
    }
}

/*//////////////////////////////////////////////////////////////////////////
    M - THE GAS TABLE
//////////////////////////////////////////////////////////////////////////*/

contract StaleConfigGasTest is StaleConfigBase {
    address internal alice = address(0xA11CE);
    address internal bob = address(0xB0B);

    ArgusV4LaunchToken internal none;
    ArgusV4LaunchToken internal stale;

    uint256 internal constant UNIT = 1e18;

    function setUp() public {
        _fork(PIN);
        none = _mint(RewardMode.NONE, 0);
        stale = _mint(RewardMode.QUOTE, 0);
        assertEq(none.rewardTracker(), address(0), "the NONE arm cloned a tracker");
        assertTrue(stale.rewardTracker() != address(0), "the stale arm has no tracker");
    }

    /// @dev Give the venue an inventory and establish two ordinary holders, on
    ///      BOTH tokens identically, so the two arms differ by the tracker alone.
    function _prime(ArgusV4LaunchToken t) internal {
        vm.startPrank(whale);
        t.transfer(ArcV4.POOL_MANAGER, 100_000 * UNIT);
        t.transfer(alice, 10_000 * UNIT);
        t.transfer(bob, 10_000 * UNIT);
        vm.stopPrank();
    }

    /// @notice THE TABLE. Five shapes, both arms, same amounts, same block.
    ///
    /// @dev The shapes are the three a token actually sees, split by whether the
    ///     receiving holder is being recorded for the FIRST time. A v4 swap
    ///     settles ERC-20 out of or into the PoolManager, which this token
    ///     exempts, so a buy and a sell each have exactly one leg that does work;
    ///     a wallet-to-wallet transfer has two. That is the whole of the "both
    ///     legs" question and it is why the common case is not the expensive one.
    ///
    ///     🔴 READ ROWS 2 AND 3 AS A PER-HOP PRICE, NOT A PER-SWAP ONE. They model
    ///     a swap that settles the ERC-20 STRAIGHT between the trader and the
    ///     PoolManager, which is what this repository's own swap fixtures do. A
    ///     route that takes custody in an intermediate contract performs a second
    ///     ERC-20 transfer, and that one - trader to router, neither exempt - is a
    ///     row 5. No swap through `UniversalRouter` was measured here, so the
    ///     claim is the invariant and not a per-swap total: a hop between two
    ///     non-exempt parties costs row 5, a hop with the venue on one side costs
    ///     row 2, and the number of hops belongs to the route.
    function test_M1_theGasTable() public {
        _prime(none);
        _prime(stale);

        // 1. BUY, FIRST TOUCH. Venue -> a holder nobody has seen before.
        uint256 n1 = _measure(none, ArcV4.POOL_MANAGER, address(0x1111), 500 * UNIT);
        uint256 s1 = _measure(stale, ArcV4.POOL_MANAGER, address(0x1111), 500 * UNIT);

        // 2. BUY, SUBSEQUENT. Venue -> an established holder.
        uint256 n2 = _measure(none, ArcV4.POOL_MANAGER, alice, 500 * UNIT);
        uint256 s2 = _measure(stale, ArcV4.POOL_MANAGER, alice, 500 * UNIT);

        // 3. SELL. An established holder -> the venue. Always subsequent: a
        //    seller necessarily received the tokens first.
        uint256 n3 = _measure(none, alice, ArcV4.POOL_MANAGER, 500 * UNIT);
        uint256 s3 = _measure(stale, alice, ArcV4.POOL_MANAGER, 500 * UNIT);

        // 4. WALLET TO WALLET, RECIPIENT FIRST TOUCH.
        uint256 n4 = _measure(none, alice, address(0x2222), 500 * UNIT);
        uint256 s4 = _measure(stale, alice, address(0x2222), 500 * UNIT);

        // 5. WALLET TO WALLET, BOTH SUBSEQUENT. The steady state.
        uint256 n5 = _measure(none, alice, bob, 500 * UNIT);
        uint256 s5 = _measure(stale, alice, bob, 500 * UNIT);

        console2.log("=== TRANSFER GAS, EXECUTION ONLY, 21000 INTRINSIC EXCLUDED ===");
        _row("1. buy, recipient first touch      ", n1, s1);
        _row("2. buy, recipient established      ", n2, s2);
        _row("3. sell, to the venue              ", n3, s3);
        _row("4. w2w, recipient first touch      ", n4, s4);
        _row("5. w2w, both established           ", n5, s5);

        // Every arm must be more expensive with the tracker. A zero anywhere
        // means the rig stopped measuring the thing it is named for.
        assertGt(s1, n1, "shape 1 shows no cost");
        assertGt(s2, n2, "shape 2 shows no cost");
        assertGt(s3, n3, "shape 3 shows no cost");
        assertGt(s4, n4, "shape 4 shows no cost");
        assertGt(s5, n5, "shape 5 shows no cost");

        // The two-leg shape must exceed the one-leg shapes BY A MARGIN. This is
        // the claim "_update syncs from AND to" expressed as a comparison rather
        // than as a reading of the source.
        //
        // 🔴 THE MARGIN IS NOT DECORATION AND A BARE `assertGt` HERE WAS A DEAD
        // INSTRUMENT. Delete one leg from `_update` and these two quantities
        // become EQUAL, not inverted - so a bare `assertGt` passes on any jitter
        // at all, and `test_C4` measures the rig's jitter at up to 4 gas. The
        // mutation harness caught exactly that: mutant M2 survived this assertion
        // and had to be caught by an event check in `test_N2` instead.
        //
        // 3,000 is chosen between two MEASURED quantities rather than by taste:
        // it is 750x the rig's 4-gas jitter, and the real margin it has to clear
        // is 7,662 (37,920 against 30,258), so it sits 2.5x under the true value.
        // It separates "a second leg is there" from "it is not" without pinning
        // what the leg costs, which is the number that legitimately moves.
        uint256 leg = 3_000;
        assertGt(s5 - n5, (s3 - n3) + leg, "w2w carries no second working leg over a sell");
        assertGt(s5 - n5, (s2 - n2) + leg, "w2w carries no second working leg over a buy");
    }

    /// @notice IS 120,000 A CAP THAT IS APPROACHED, OR A BUDGET BARELY TOUCHED?
    ///
    /// @dev The transfer figures bundle two syncs with ERC20's own `_update`, so
    ///     they cannot answer this. This calls `setShare` DIRECTLY, as the token,
    ///     in the two states that bound it: a first-time holder with the supply
    ///     cache still cold (the worst case the constant was sized against) and an
    ///     established holder (the case every later transfer pays).
    function test_M2_actualConsumptionAgainstTheCap() public {
        ArgusV4RewardTracker tr = ArgusV4RewardTracker(payable(stale.rewardTracker()));
        _prime(stale);

        address fresh = address(0x3333);
        vm.cool(address(tr));
        vm.prank(address(stale));
        uint256 g0 = gasleft();
        tr.setShare(fresh, 500 * UNIT);
        uint256 first = g0 - gasleft();

        vm.cool(address(tr));
        vm.prank(address(stale));
        uint256 g1 = gasleft();
        tr.setShare(fresh, 600 * UNIT);
        uint256 repeat = g1 - gasleft();

        vm.cool(address(tr));
        vm.prank(address(stale));
        uint256 g2 = gasleft();
        tr.setShare(ArcV4.POOL_MANAGER, 999 * UNIT);
        uint256 earlyOut = g2 - gasleft();

        console2.log("=== setShare CONSUMPTION vs THE 120,000 CAP ===");
        console2.log("  first-time holder   :", first);
        console2.log("  established holder  :", repeat);
        console2.log("  excluded (early out):", earlyOut);
        console2.log("  worst case as %%x10 of the cap:", _pct(first, 120_000));

        assertLt(first, 120_000, "the cap does not clear a first-time setShare");
        assertLt(repeat, first, "a repeat costs at least as much as a first touch");
        assertLt(earlyOut, repeat, "the early-out is not cheaper than real work");
    }

    /// @notice DOES IT SCALE WITH HOLDER COUNT?
    ///
    /// @dev `setShare` touches four slots and no array, so flat is the expected
    ///     answer - which is exactly why it is measured rather than argued. The
    ///     transfer measured is the steady-state shape (both parties established)
    ///     at three population sizes on ONE token, so the population is the only
    ///     thing that changes between readings.
    function test_M3_holderCountScaling() public {
        _prime(stale);
        _prime(none);

        uint256 at2 = _measure(stale, alice, bob, 100 * UNIT);
        uint256 base2 = _measure(none, alice, bob, 100 * UNIT);

        _addHolders(stale, 2, 50);
        _addHolders(none, 2, 50);
        uint256 at50 = _measure(stale, alice, bob, 100 * UNIT);
        uint256 base50 = _measure(none, alice, bob, 100 * UNIT);

        _addHolders(stale, 50, 200);
        _addHolders(none, 50, 200);
        uint256 at200 = _measure(stale, alice, bob, 100 * UNIT);
        uint256 base200 = _measure(none, alice, bob, 100 * UNIT);

        console2.log("=== PER-TRANSFER COST vs HOLDER COUNT (w2w, both established) ===");
        console2.log("    2 holders: stale", at2, "none", base2);
        console2.log("   50 holders: stale", at50, "none", base50);
        console2.log("  200 holders: stale", at200, "none", base200);
        console2.log("  deltas:", at2 - base2, at50 - base50, at200 - base200);

        ArgusV4RewardTracker tr = ArgusV4RewardTracker(payable(stale.rewardTracker()));
        console2.log("  totalShares now:", tr.totalShares());

        assertEq(at2 - base2, at50 - base50, "the tracker's cost moved between 2 and 50 holders");
        assertEq(at50 - base50, at200 - base200, "the tracker's cost moved between 50 and 200 holders");
    }

    function _addHolders(ArgusV4LaunchToken t, uint256 from, uint256 to) internal {
        vm.startPrank(whale);
        for (uint256 i = from; i < to; ++i) {
            t.transfer(address(uint160(0x100000 + i)), 5 * UNIT);
        }
        vm.stopPrank();
    }
}

/*//////////////////////////////////////////////////////////////////////////
    C - THE CONTROLS. A ZERO FROM AN INSTRUMENT THAT CANNOT SEE A DIFFERENCE
        IS NOT EVIDENCE.
//////////////////////////////////////////////////////////////////////////*/

contract StaleConfigControlTest is StaleConfigBase {
    address internal alice = address(0xA11CE);
    address internal bob = address(0xB0B);
    uint256 internal constant UNIT = 1e18;

    function setUp() public {
        _fork(PIN);
    }

    function _primed(RewardMode m, uint96 minShare) internal returns (ArgusV4LaunchToken t) {
        t = _mint(m, minShare);
        vm.startPrank(whale);
        t.transfer(ArcV4.POOL_MANAGER, 100_000 * UNIT);
        t.transfer(alice, 10_000 * UNIT);
        t.transfer(bob, 10_000 * UNIT);
        vm.stopPrank();
    }

    /// @notice CONTROL 1 - A FUNDED TRACKER, AND THE PREDICTION WAS WRONG.
    ///
    /// @dev The brief expected a funded tracker to cost the SAME as an unfundable
    ///     one, on the reasoning that the waste is in the sync and not in the
    ///     payout. It is not the same and it cannot be, and the reason is one
    ///     branch: {ArgusV4RewardTracker-_settle} returns on its first line while
    ///     `_debtX128[user] == accPerShareX128`, which for a tracker that has
    ///     never been funded is `0 == 0` for every holder forever. Fund it once
    ///     and `accPerShareX128` moves, so every settling leg additionally WRITES
    ///     `_debtX128` and `pending` - two cold SSTOREs the unfunded path never
    ///     pays.
    ///
    ///     That makes this a BETTER control than the one asked for, not a failed
    ///     one: the rig is shown detecting a difference between two states it was
    ///     not built to separate, and the direction is the useful one - THE
    ///     STALE-CONFIG NUMBER IS THE FLOOR. A tracker that anybody ever sends a
    ///     dollar to costs strictly more per transfer than the one measured in the
    ///     table.
    function test_C1_aFundedTrackerCostsMoreAndTheRigSeesIt() public {
        ArgusV4LaunchToken unfunded = _primed(RewardMode.QUOTE, 0);
        ArgusV4LaunchToken funded = _primed(RewardMode.QUOTE, 0);

        ArgusV4RewardTracker tr = ArgusV4RewardTracker(payable(funded.rewardTracker()));
        assertEq(tr.accPerShareX128(), 0, "the funded arm started funded");

        // On Arc the quote asset is an ERC-20 view onto the native balance, so a
        // native credit IS a payout-asset credit. `syncDeposit` is the entry point
        // that exists precisely because value can arrive without an ERC-20 call.
        // 🔴 SCALE. `0x3600` reports SIX decimals over an EIGHTEEN-decimal native
        // balance, so a 1,000 USDC credit is 1_000e6 * ArgusUnits.SCALE of native.
        // Dealing 1_000e6 wei credits 0.000001 USDC, which rounds to zero and
        // makes `syncDeposit` revert `NothingDeposited` - which is what happened.
        vm.deal(address(tr), 1_000e6 * ArgusUnits.SCALE);
        tr.syncDeposit();
        assertGt(tr.accPerShareX128(), 0, "the deposit did not distribute");

        uint256 u = _measure(unfunded, alice, bob, 100 * UNIT);
        uint256 f = _measure(funded, alice, bob, 100 * UNIT);

        console2.log("=== CONTROL 1: FUNDED vs UNFUNDABLE (w2w, both established) ===");
        console2.log("  unfundable tracker:", u);
        console2.log("  funded tracker    :", f);
        console2.log("  difference        :", f - u);

        assertGt(f, u, "CONTROL FAILED: the rig cannot separate a funded tracker from an unfunded one");
    }

    /// @notice CONTROL 2 - THE CALL HAPPENS AND DOES NO WORK.
    ///
    /// @dev A transfer whose amounts leave both parties below
    ///     `minimumShareBalance` still makes both external calls; `setShare`
    ///     computes `newShare == oldShare == 0` and returns before the settle. So
    ///     this arm isolates the CALL OVERHEAD from the SHARE ACCOUNTING, and it
    ///     must land strictly between the no-tracker arm and the working arm. An
    ///     instrument that cannot separate three states it is pointed at cannot be
    ///     trusted to have separated two.
    function test_C2_theEarlyOutLandsBetweenTheTwoArms() public {
        ArgusV4LaunchToken plain = _primed(RewardMode.NONE, 0);
        // Dust filter at 1% of supply: 100 * UNIT is far below it, so both parties
        // score zero shares and every setShare early-outs.
        ArgusV4LaunchToken dusty = _mint(RewardMode.QUOTE, uint96(SUPPLY / 100));
        ArgusV4LaunchToken working = _primed(RewardMode.QUOTE, 0);

        vm.startPrank(whale);
        dusty.transfer(address(0xD051), 100 * UNIT);
        dusty.transfer(address(0xD052), 100 * UNIT);
        vm.stopPrank();

        ArgusV4RewardTracker dtr = ArgusV4RewardTracker(payable(dusty.rewardTracker()));
        assertEq(dtr.shareOf(address(0xD051)), 0, "the dust holder was recorded - the filter is not in force");

        uint256 a = _measure(plain, alice, bob, 100 * UNIT);
        uint256 b = _measure(dusty, address(0xD051), address(0xD052), 10 * UNIT);
        uint256 c = _measure(working, alice, bob, 100 * UNIT);

        console2.log("=== CONTROL 2: THREE STATES THE RIG MUST SEPARATE ===");
        console2.log("  no tracker at all      :", a);
        console2.log("  tracker, both early-out:", b);
        console2.log("  tracker, both settle   :", c);

        assertGt(b, a, "CONTROL FAILED: two external calls cost nothing");
        assertGt(c, b, "CONTROL FAILED: real share accounting costs no more than an early-out");
    }

    /// @notice CONTROL 4 - THE MODE DOES NOT CHANGE THE TAX, AND THE 4 GAS THAT
    ///         LOOKED LIKE IT DOES BELONGS TO THE RIG. MEASURED, NOT ARGUED.
    ///
    /// @dev Controls 1 and 2 show the rig SEPARATING states that differ. This one
    ///     started as its mirror - `QUOTE` and `IN_KIND` differ by ONE stored
    ///     address and by nothing on the transfer path (the tracker's P-1), so
    ///     they must cost the same - and it FAILED BY 3 GAS on its first run,
    ///     53,613 against 53,616.
    ///
    ///     🔴 THREE GAS IS THE SIZE OF ONE WORD OF MEMORY EXPANSION, WHICH IS A
    ///     PROPERTY OF THE CALLER, NOT OF THE MODE. So the question is not "which
    ///     mode is dearer" but "does the reading depend on WHEN it was taken",
    ///     and a two-reading test cannot tell those apart. FOUR readings, in the
    ///     order Q, K, K, Q, can:
    ///
    ///       * if the MODE is the cause, the two Q readings agree, the two K
    ///         readings agree, and Q != K;
    ///       * if the POSITION is the cause, readings 1 and 4 differ from each
    ///         other and the pairing by mode dissolves.
    ///
    ///     🔴 THE ANSWER, MEASURED: POSITION. Readings 1 and 4 are BOTH `QUOTE`
    ///     and disagree (53,613 against 53,617); readings 2 and 3 are both
    ///     `IN_KIND` and agree exactly. The pairing by mode dissolves and the
    ///     pairing by position does not, so P-1 holds and the rig carries a
    ///     position-dependent jitter of at most 4 gas - the size of one word of
    ///     memory expansion in the calling frame.
    ///
    ///     So this test asserts the one thing that has to be true for the section
    ///     3 table to mean anything: THE SPREAD IS NEGLIGIBLE AGAINST THE EFFECT.
    ///     4 gas under a 37,920-gas delta is 0.01% and changes no figure in the
    ///     report; a rig that could not BOUND it would, which is why the assertion
    ///     is on the spread rather than on equality. It is also the explanation for
    ///     the 1-2 gas drift in `test_M3`'s absolute columns, which appears in the
    ///     no-tracker arm too and cancels in every delta.
    function test_C4_theModeDoesNotExplainTheSpread() public {
        ArgusV4LaunchToken q1 = _primed(RewardMode.QUOTE, 0);
        ArgusV4LaunchToken k1 = _primed(RewardMode.IN_KIND, 0);
        ArgusV4LaunchToken k2 = _primed(RewardMode.IN_KIND, 0);
        ArgusV4LaunchToken q2 = _primed(RewardMode.QUOTE, 0);

        assertEq(ArgusV4RewardTracker(payable(q1.rewardTracker())).payoutAsset(), ArgusUnits.USDC, "quote");
        assertEq(ArgusV4RewardTracker(payable(k1.rewardTracker())).payoutAsset(), address(k1), "in-kind");

        uint256 a = _measure(q1, alice, bob, 100 * UNIT); // position 1, QUOTE
        uint256 b = _measure(k1, alice, bob, 100 * UNIT); // position 2, IN_KIND
        uint256 c = _measure(k2, alice, bob, 100 * UNIT); // position 3, IN_KIND
        uint256 d = _measure(q2, alice, bob, 100 * UNIT); // position 4, QUOTE

        console2.log("=== CONTROL 4: Q,K,K,Q IN READING ORDER ===");
        console2.log("  1 QUOTE  :", a);
        console2.log("  2 IN_KIND:", b);
        console2.log("  3 IN_KIND:", c);
        console2.log("  4 QUOTE  :", d);

        bool modeExplains = (a == d) && (b == c) && (a != b);
        bool positionExplains = (a != d) || (b != c);
        console2.log("  the MODE explains it   :", modeExplains);
        console2.log("  the POSITION explains it:", positionExplains);

        uint256 hi = a;
        uint256 lo = a;
        uint256[4] memory all = [a, b, c, d];
        for (uint256 i; i < 4; ++i) {
            if (all[i] > hi) hi = all[i];
            if (all[i] < lo) lo = all[i];
        }
        console2.log("  spread across all four :", hi - lo);

        // THE BOUND THAT MATTERS. Whatever the cause, it must be too small to
        // move a figure in the report. 100 gas is two orders of magnitude under
        // the smallest delta in the table (30,258).
        assertLt(
            hi - lo, 100, "the readings disagree by enough to matter - the rig is measuring something else"
        );
    }

    /// @notice CONTROL 3 - THE RIG REPEATS.
    /// @dev Two identical measurements must agree EXACTLY. Gas is deterministic;
    ///     a rig whose readings drift is measuring its own state, not the code.
    function test_C3_theRigIsDeterministic() public {
        ArgusV4LaunchToken t = _primed(RewardMode.QUOTE, 0);
        uint256 x = _measure(t, alice, bob, 100 * UNIT);
        uint256 y = _measure(t, alice, bob, 100 * UNIT);
        assertEq(x, y, "the same measurement twice gave two answers");
    }
}

/*//////////////////////////////////////////////////////////////////////////
    Z - THE TWO CLAIMS THIS FILE MAKES ABOUT ITSELF
//////////////////////////////////////////////////////////////////////////*/

contract StaleConfigSelfCheckTest is StaleConfigBase {
    address internal alice = address(0xA11CE);
    address internal bob = address(0xB0B);
    uint256 internal constant UNIT = 1e18;

    function _reading() internal returns (uint256 stale, uint256 none) {
        ArgusV4LaunchToken s = _mint(RewardMode.QUOTE, 0);
        ArgusV4LaunchToken n = _mint(RewardMode.NONE, 0);
        vm.startPrank(whale);
        s.transfer(alice, 10_000 * UNIT);
        s.transfer(bob, 10_000 * UNIT);
        n.transfer(alice, 10_000 * UNIT);
        n.transfer(bob, 10_000 * UNIT);
        vm.stopPrank();
        stale = _measure(s, alice, bob, 100 * UNIT);
        none = _measure(n, alice, bob, 100 * UNIT);
    }

    /// @notice The figures do not depend on the pin, so the pin is free.
    function test_Z1_gasDoesNotDependOnTheBlock() public {
        _fork(PIN);
        (uint256 s1, uint256 n1) = _reading();

        _fork(PIN_B);
        (uint256 s2, uint256 n2) = _reading();

        console2.log("pin", PIN, "delta:", s1 - n1);
        console2.log("pin", PIN_B, "delta:", s2 - n2);
        assertEq(s1, s2, "the stale arm changed with the block");
        assertEq(n1, n2, "the no-tracker arm changed with the block");
    }

    /// @notice The three files that carry the whole of this cost are identical on
    ///         `arc-chain` and on the hooked line, so one measurement covers both.
    /// @dev Read from disk through `fs_permissions`, hashed here. A claim about
    ///     two branches that a test on one branch can actually check.
    function test_Z2_theCostBearingSourcesHashToTheRecordedValues() public view {
        // Hashes recorded by the round that wrote this file, taken with
        // `git show <ref>:contracts-ark/src/<file>` on BOTH refs and compared.
        // If a later change to any of these three files lands, this goes red and
        // the report's cross-branch claim must be re-measured rather than reused.
        assertEq(
            keccak256(bytes(vm.readFile("src/ArgusV4LaunchConfig.sol"))),
            LAUNCH_CONFIG_HASH,
            "ArgusV4LaunchConfig.sol changed since the measurement"
        );
        assertEq(
            keccak256(bytes(vm.readFile("src/ArgusV4LaunchToken.sol"))),
            LAUNCH_TOKEN_HASH,
            "ArgusV4LaunchToken.sol changed since the measurement"
        );
        assertEq(
            keccak256(bytes(vm.readFile("src/ArgusV4RewardTracker.sol"))),
            REWARD_TRACKER_HASH,
            "ArgusV4RewardTracker.sol changed since the measurement"
        );
    }

    bytes32 internal constant LAUNCH_CONFIG_HASH =
        0x05455b3eced123086e10b04c13a9972c1b60513703eb1eea71ef6137a231dc8e;
    bytes32 internal constant LAUNCH_TOKEN_HASH =
        0x9335730c83eab70860b2a6d950fe9151f3424dde464c3477f5108396a9ce9969;
    bytes32 internal constant REWARD_TRACKER_HASH =
        0x189bb1c39c4a393bd5867e474c895411272b2c5981adeb1ba4c04c33945f85f8;
}

/*//////////////////////////////////////////////////////////////////////////
    N - IS GAS THE WHOLE COST? A CREATOR-FACING LIE WOULD BE WORSE.
//////////////////////////////////////////////////////////////////////////*/

contract StaleConfigNonGasTest is StaleConfigBase {
    address internal alice = address(0xA11CE);
    address internal bob = address(0xB0B);
    uint256 internal constant UNIT = 1e18;

    ArgusV4LaunchToken internal t;
    ArgusV4RewardTracker internal tr;

    event RewardTrackerCreated(address indexed tracker, RewardMode mode, address payoutAsset);
    event ShareUpdated(address indexed user, uint256 oldShare, uint256 newShare);

    function setUp() public {
        _fork(PIN);
        t = _mint(RewardMode.QUOTE, 0);
        tr = ArgusV4RewardTracker(payable(t.rewardTracker()));
        vm.startPrank(whale);
        t.transfer(alice, 10_000 * UNIT);
        t.transfer(bob, 10_000 * UNIT);
        vm.stopPrank();
    }

    /// @notice THE TOKEN'S OWN VIEW SURFACE ADVERTISES A REWARD PROGRAMME.
    ///
    /// @dev These four reads are what a front end, an explorer and this repo's own
    ///     `tools/keeper/lib/discover.mjs` use to decide whether a launch has
    ///     rewards. All four answer yes. The only read that tells the truth is the
    ///     one nobody puts on a launch card - the balance.
    function test_N1_theViewSurfaceSaysThereAreRewards() public view {
        assertTrue(t.rewardTracker() != address(0), "rewardTracker() reads as absent");
        assertEq(uint8(t.rewardMode()), uint8(RewardMode.QUOTE), "rewardMode() reads as NONE");
        assertEq(tr.payoutAsset(), ArgusUnits.USDC, "payoutAsset() is not the quote asset");
        assertEq(tr.payoutDecimals(), 6, "payoutDecimals() did not read the asset");
        assertGt(tr.totalShares(), 0, "totalShares() is zero, which would at least look inert");

        // AND THE HONEST READS, WHICH AGREE THE PROGRAMME IS EMPTY.
        assertEq(tr.totalDeposited(), 0, "something funded this tracker");
        assertEq(tr.withdrawableOf(alice), 0, "a holder is owed something");
        assertEq(tr.accPerShareX128(), 0, "the accumulator moved");
    }

    /// @notice IT EMITS A LIVE-LOOKING EVENT STREAM, ON EVERY TRANSFER, FOREVER.
    /// @dev `RewardTrackerCreated` at launch is the one an indexer keys the
    ///     launch's "has rewards" flag on; `ShareUpdated` is the heartbeat that
    ///     makes the programme look active afterwards. Neither event carries any
    ///     field an indexer could use to tell this tracker from a funded one -
    ///     that difference is only visible in `totalDeposited`, which is a read
    ///     nobody makes because nothing suggests it is needed.
    function test_N2_theEventStreamLooksLikeALiveProgramme() public {
        vm.expectEmit(true, true, true, true, address(tr));
        emit ShareUpdated(alice, 10_000 * UNIT, 9_900 * UNIT);
        vm.prank(alice);
        t.transfer(bob, 100 * UNIT);

        // And the launch event, replayed on a fresh clone so the emitter is known.
        _setMode(RewardMode.IN_KIND, 0);
        ArgusV4LaunchToken fresh = ArgusV4LaunchToken(Clones.clone(address(tokenImpl)));
        address[] memory extra = new address[](0);
        vm.recordLogs();
        fresh.initialize("X", "X", "", SUPPLY, whale, creator, portalStub, extra);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        bool sawCreated;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].topics[0] == keccak256("RewardTrackerCreated(address,uint8,address)")) {
                sawCreated = true;
            }
        }
        assertTrue(sawCreated, "a stale IN_KIND launch announced no reward tracker");
    }

    /// @notice `distribute()` IS CALLABLE, SUCCEEDS, PAYS NOBODY AND COSTS GAS.
    /// @dev The keeper path. It does not revert - which is the problem, because a
    ///     revert would be a signal. It returns `paidCount == 0` and burns the
    ///     caller's gas on a batch that was never going to pay anyone.
    function test_N3_distributeSucceedsAndPaysNothing() public {
        address[] memory users = new address[](2);
        users[0] = alice;
        users[1] = bob;

        uint256 g0 = gasleft();
        uint256 paid = tr.distribute(users);
        uint256 used = g0 - gasleft();

        console2.log("distribute([alice,bob]) on an unfundable tracker: paidCount", paid, "gas", used);
        assertEq(paid, 0, "somebody was paid out of an empty tracker");

        // The two entry points that DO refuse, for contrast: a holder asking for
        // their own money learns there is none, and a sync learns there is nothing
        // to account. Only the batch path is silent.
        vm.prank(alice);
        vm.expectRevert(ArgusV4RewardTracker.NothingToClaim.selector);
        tr.claim();
        vm.expectRevert(ArgusV4RewardTracker.NothingDeposited.selector);
        tr.syncDeposit();
    }

    /// @notice THERE IS NO OFF SWITCH, AND THAT IS THE FINDING THAT DECIDES THE
    ///         RECOMMENDATION.
    ///
    /// @dev A front-end fix is PROSPECTIVE ONLY. `rewardTracker` and `rewardMode`
    ///     are written once in `initialize` and there is no setter for either on
    ///     the token, and no path on the tracker that can make the token stop
    ///     calling it. So a token already launched under a stale config carries the
    ///     per-transfer cost for the rest of its life, and no interface change
    ///     reaches it. This test enumerates the token's ENTIRE external surface
    ///     from the compiled ABI rather than from a list somebody typed, so a
    ///     setter added later fails it.
    function test_N4_nothingCanTurnItOffAfterTheLaunch() public view {
        // `methodIdentifiers` is the COMPILER'S list of every external entry
        // point, keyed by full signature. Enumerating it - rather than reading the
        // source and typing a list - is what makes this a measurement: a function
        // added later is not in `_isKnownSurface` and this goes red, so the
        // finding gets re-examined instead of quietly expiring.
        string memory art = vm.readFile("out/ArgusV4LaunchToken.sol/ArgusV4LaunchToken.json");
        string[] memory sigs = vm.parseJsonKeys(art, ".methodIdentifiers");

        uint256 mutable_;
        for (uint256 i; i < sigs.length; ++i) {
            assertTrue(_isKnownSurface(sigs[i]), string.concat("unclassified entry point: ", sigs[i]));
            if (_isMutable(sigs[i])) ++mutable_;
        }

        console2.log("external entry points on ArgusV4LaunchToken:", sigs.length);
        console2.log("  of which state-changing               :", mutable_);
        assertEq(sigs.length, 20, "the token's external surface changed");
        assertEq(
            mutable_, 4, "the token's MUTABLE surface changed - re-check whether rewards can now be rewired"
        );
    }

    /// @dev The four that can change state: three ERC-20 movers and the one-shot
    ///      seam. None of them touches `rewardTracker` or `rewardMode`.
    function _isMutable(string memory sig) internal pure returns (bool) {
        bytes32 h = keccak256(bytes(sig));
        return h == keccak256("approve(address,uint256)") || h == keccak256("transfer(address,uint256)")
            || h == keccak256("transferFrom(address,address,uint256)")
            || h == keccak256("initialize(string,string,string,uint256,address,address,address,address[])");
    }

    function _isKnownSurface(string memory sig) internal pure returns (bool) {
        if (_isMutable(sig)) return true;
        bytes32 h = keccak256(bytes(sig));
        return h == keccak256("allowance(address,address)") || h == keccak256("balanceOf(address)")
            || h == keccak256("decimals()") || h == keccak256("isExempt(address)")
            || h == keccak256("launchConfig()") || h == keccak256("logo()") || h == keccak256("name()")
            || h == keccak256("owner()") || h == keccak256("poolManager()") || h == keccak256("portal()")
            || h == keccak256("quoteAsset()") || h == keccak256("rewardMode()")
            || h == keccak256("rewardTracker()") || h == keccak256("symbol()")
            || h == keccak256("totalSupply()") || h == keccak256("trackerImpl()");
    }

    /// @notice WHAT IT COSTS IN MONEY, AT THE FEE THIS CHAIN WAS ACTUALLY
    ///         CHARGING AT THE PIN.
    /// @dev Arc's gas token IS USDC (6dp), so a gas figure converts to dollars
    ///     with one multiplication and no price feed. `block.basefee` is read from
    ///     the forked header - a measurement of the chain, not an assumption about
    ///     it. Reported, not asserted: a fee is a market and this is one reading.
    function test_N5_theFeeAtThePin() public view {
        uint256 fee = block.basefee;
        console2.log("=== ARC 5042 BASEFEE AT THE PIN ===");
        console2.log("  block           :", block.number);
        console2.log("  basefee (wei)   :", fee);
        console2.log("  cost of 100,000 gas, in USDC 1e-6 units:", (fee * 100_000) / 1e12);
        assertGt(fee, 0, "the fork reported a zero basefee");
    }
}
