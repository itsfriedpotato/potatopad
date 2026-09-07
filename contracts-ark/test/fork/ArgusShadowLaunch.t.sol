// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {console2} from "forge-std/console2.sol";
import {Vm} from "forge-std/Vm.sol";

import {DeployArgusInfra} from "../../script/DeployArgusInfra.s.sol";
import {ArgusFeeLocker} from "../../src/ArgusFeeLocker.sol";
import {ArgusPortal, LaunchParams, TokenMeta} from "../../src/ArgusPortal.sol";
import {ArgusTaxToken} from "../../src/ArgusTaxToken.sol";
import {INonfungiblePositionManager, IUniswapV3Pool} from "../../src/interfaces/IUniswapV3.sol";
import {TickMath} from "../../src/libraries/TickMath.sol";
import {ArgusConstants, TaxConfig} from "../../src/types/ArgusTypes.sol";
import {Arc} from "../utils/Arc.sol";
import {ArcPoolFixture} from "../utils/ArcPoolFixture.sol";
import {DeployArgusInfraHarness} from "./DeployArgusInfraScript.t.sol";

/// @notice A DRESS REHEARSAL of the launch the operator is about to broadcast:
///         `script/DeployArgusInfra.s.sol` run with the operator's real chosen
///         immutables, then "The Argus" / ARK launched through the Portal it
///         produced, against real Uniswap v3 and real Arc USDC on a pinned
///         mainnet fork.
///
/// @dev WHY THIS FILE EXISTS AND WHAT IT IS NOT.
///
///      The operator is sizing a ~$1,300 self-buy off `tools/wallets.mjs`, an
///      OFF-CHAIN model whose first input is the opening price of this launch.
///      Nothing had ever checked that opening price against the contract that
///      sets it. This file checks exactly that one premise and stops there.
///
///      IT UNDERWRITES THE OPENING PRICE ONLY. It says nothing about the buy
///      ladder, nothing about the claimed 2.04x, and nothing about the
///      $1,298.70. A green run here is not clearance for the $1,300; it is
///      clearance for the number the ladder starts from. Whoever validates the
///      ladder needs a different file.
///
///      HOW THIS DIFFERS FROM THE FORK TESTS ALREADY HERE. `ArgusPortalLaunch` and
///      `ArgusPortalLifecycle` launch through a Portal a test constructed by hand
///      with test-shaped config - a $2,500 FDV, 5% taxes, a 3,000 bps locker
///      share, a 200 bps dev-buy cap and a `makeAddr` treasury. This one runs
///      the DEPLOY SCRIPT's own code path with the four values that are about to
///      be frozen on mainnet forever, and launches with the creator's real
///      parameters on top of it. The point is the specific configuration, not
///      the mechanism.
///
///      It also covers a combination no fork test reached before this one:
///      `dividendBps == 0`, which sends {ArgusPortal-_deployClones} down the
///      zero-tracker branch (no tracker clone at all; the processor is handed
///      {ArgusConstants-DEAD} as a sentinel, because its `initialize` rejects a
///      zero tracker unconditionally). Every fork launch that predates this file
///      uses `dividendBps = 5000`. It works - but if a dividend-free launch had
///      reverted, that would have been a finding about the operator's config
///      rather than a bug in this test, so it is asserted explicitly in
///      {_launch} rather than left to be implied by the launch returning.
///
///      NO SNAPSHOTS, NO {ArcPoolFixture-callAndRollBack}, ON PURPOSE. That
///      machinery exists because the USDC shim moves balances with an
///      un-journaled `vm.deal`, so a reverted frame leaves the world
///      inconsistent. Nothing in this file is expected to revert, and more to
///      the point A LAUNCH WITH NO DEV BUY NEVER MUTATES USDC AT ALL: it is
///      single-sided, so the position manager has no quote leg to pull. The one
///      USDC WRITE anywhere in this file is {ArcPoolFixture-fundUsdc6} in
///      {_launch}, and that is a `vm.deal` straight to the backend which never
///      enters the shim, nor the precompile the shim stands in for. Every other
///      touch is a `balanceOf` or a `.balance` READ, and the fixture's
///      real/emulated table marks `balanceOf` real. The "pool holds zero USDC"
///      assertion is therefore not shim-dependent. {ArgusPortalPrecompileProbe} in
///      `DeployArgusInfraScript.t.sol` already established the same thing the hard
///      way, by running a no-dev-buy launch on a fork with the precompiles left
///      raw; this file cites that rather than re-proving it.
///
///      BOTH TOKEN ORDERINGS, BECAUSE THE ADDRESS IS NOT CHOSEN. `0x3600...0000`
///      sits about 21% up the address space, so roughly one launched token in
///      five sorts BELOW the quote asset and the pair flips. The opening price
///      is the pool's price ratio, so reading that flip backwards is wrong by
///      the price squared - a $3,000 launch would be recorded as $3M or $3. The
///      salt is ground until each leg comes up, exactly as
///      `ArgusPortalLifecycle.t.sol` does, and each leg asserts the ordering it
///      actually got so a drifting grind fails loudly instead of quietly testing
///      the same leg twice.
///
///      WHAT THIS FILE DOES NOT COVER, stated here rather than left to be
///      discovered, because a green suite is otherwise easy to over-read:
///
///        - NO DEV BUY. `devBuyMaxBps = 10000` is asserted as an immutable and
///          never exercised. The dev-buy path is the only part of a launch that
///          moves USDC, and it has its own coverage in `ArgusPortalLaunch.t.sol`.
///        - NO FEE SPLIT. `lockerTreasuryBps = 1000` is asserted as stored
///          config; {ArgusFeeLocker-collect} and `_splitQuote` never run here, so
///          nothing below shows a dollar reaching the treasury or the creator.
///        - NO TAX. The 100/100 bps taxes are handed to `initialize` and never
///          charged: this file never trades. Worth carrying to whoever prices
///          the ladder, though, because it is a bigger term than the tick snap
///          this file exists to measure: {ArgusTaxToken-_update} takes the buy tax
///          out of the tokens the POOL delivers (`value - taxTokens` reaches the
///          buyer), so at 100 bps a fleet that means to END UP holding 30% of
///          supply has to buy 30.303% gross, not 30%.
///        - NO NODE-LEVEL BLOCKLIST. Arc blocks native value transfers BELOW the
///          EVM and neither revm nor {ArcPoolFixture} reproduces that at all, so
///          nothing here says the treasury address can actually be paid.
///        - AND THE BIG ONE: only the OPENING PRICE of the wallets.mjs model.
contract ArgusShadowLaunchTest is ArcPoolFixture {
    /*//////////////////////////////////////////////////////////////
              THE OPERATOR'S REAL, ABOUT-TO-BE-PERMANENT CONFIG
    //////////////////////////////////////////////////////////////*/

    /// @dev The real destination for both revenue streams. Deliberately NOT a
    ///      `makeAddr`: the value being rehearsed is this value.
    address internal constant TREASURY = 0x934DEA9Ab179De155db10519aA89a8C418C50705;

    uint16 internal constant ARK_FEE_BPS = 100; // 1% of the tax stream
    uint16 internal constant LOCKER_TREASURY_BPS = 1_000; // 10% of the LP fee quote leg
    uint16 internal constant DEV_BUY_MAX_BPS = 10_000; // the cap, disabled

    /*//////////////////////////////////////////////////////////////
                          THE LAUNCH BEING REHEARSED
    //////////////////////////////////////////////////////////////*/

    string internal constant NAME = "The Argus";
    string internal constant SYMBOL = "ARK";
    uint256 internal constant SUPPLY = 1_000_000_000e18;

    /// @dev The figure REQUESTED by `tools/wallets.mjs --plan-fdv 3000`, which is
    ///      not the figure the launch opens at. See {EXPECTED_TICK_START_TOKEN0}.
    ///
    ///      That model now snaps to spacing 200 itself and prices its ladder off
    ///      the reachable FDV rather than this one, using the two numbers this
    ///      file measured, and it carries a faithful port of
    ///      {ArgusPortal-_alignToSpacing} - truncate toward zero, round to nearest,
    ///      ties away - including the floor `getTickAtSqrtRatio` applies before
    ///      alignment.
    ///
    ///      THIS DOCSTRING DOES NOT TRACK THAT MODEL'S BUGS, deliberately: it
    ///      already carried one description of `wallets.mjs`'s internals that went
    ///      stale the moment the tool was fixed, and a second would go the same
    ///      way. What it offers instead is a REFERENCE to reconcile against.
    ///      `pool.liquidity()` on the token0 leg, logged by
    ///      {_assertPoolHoldsTheWholeSupplyAndNoQuote}, is the L any off-chain
    ///      curve model has to reproduce. The usual closed form
    ///      `supply / (1/sqrt(Pa) - 1/sqrt(Pb))` matches it to about 2e-12
    ///      relative - and `Pa` there is the SNAPPED opening price, never the
    ///      requested one. A model that takes its price from one and its liquidity
    ///      from the other is pricing a curve this launch did not create.
    uint256 internal constant START_FDV = 3_000e6;

    /// @dev NOT specified by the rehearsal brief, so it is taken from the pad's
    ///      own shipped constant (`app/create/page.tsx`, `BOND_FDV_USDC6`). It is
    ///      named here rather than buried because {LaunchParams} requires
    ///      `bondFdvUsdc6 > startFdvUsdc6` and because nothing below asserts
    ///      anything about bonding: the bond tick is checked only for internal
    ///      consistency with the ordering.
    uint256 internal constant BOND_FDV = 69_000e6;

    uint16 internal constant BUY_TAX_BPS = 100; // 1%
    uint16 internal constant SELL_TAX_BPS = 100; // 1%

    /// @dev A REAL 66-byte base32 CIDv1, not the 10-byte `ipfs://ark` every other
    ///      fixture in this repo uses, and the difference is a storage layout
    ///      rather than a nicety. Solidity packs a string of 31 bytes or fewer
    ///      into ONE slot alongside its length; anything longer spends a length
    ///      slot plus one slot per 32 bytes of data. Every existing test
    ///      round-trips the short form, so the multi-slot write and read that a
    ///      real IPFS URI takes had never been exercised through a launch. This
    ///      is also the case {ArgusPortal-TokenMeta} prices at 87.0k gas.
    string internal constant IMAGE_URI = "ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi";

    /*//////////////////////////////////////////////////////////////
                                TOLERANCES
    //////////////////////////////////////////////////////////////*/

    /// @dev How far the launched tick may sit from the tick this test derives
    ///      independently, and the budget is itemised because the whole point of
    ///      the FDV assertion is that its tolerance be defensible.
    ///
    ///        100 - {ArgusPortal-_alignToSpacing} snaps to the NEAREST multiple of
    ///              the 1% tier's spacing of 200, so half a spacing is the
    ///              irreducible term and it dominates everything else here.
    ///          2 - the Portal's own price derivation truncates twice: `Math.sqrt`
    ///              at Q128 rounds down, and `getTickAtSqrtRatio` floors.
    ///          2 - this test's independent derivation truncates in the same two
    ///              places, and its `sqrt` is at Q192.
    ///
    ///      A WHOLE TICK IS BUDGETED PER TRUNCATION, WHICH IS GENEROUS FOR TWO OF
    ///      THE FOUR. Both `sqrt`s are worth at most about 6e-7 of a tick at this
    ///      supply and FDV - the arithmetic is in the note on
    ///      {EXPECTED_TICK_START_TOKEN0} - while the two floors really can cost a
    ///      whole tick each. Budgeting all four alike is the cheap conservative
    ///      unit, not a claim that all four bite.
    ///
    ///      104 ticks is `1.0001**104 - 1` = 1.045% of price. THE FOUR TICKS OF
    ///      SLACK ARE NOT DECORATION: measured, this launch drifts 100 ticks on
    ///      the token0 leg and 99 on the token1 leg, so it SATURATES the
    ///      half-spacing term exactly. A bound of 100 would leave the two floors
    ///      no room at all: let the Portal's derivation and this one land either
    ///      side of an integer and the drift is 101.
    ///
    ///      DO NOT DELETE THIS AS REDUNDANT AGAINST THE EXACT PIN BELOW. The two
    ///      guard different things and neither subsumes the other. The exact pin
    ///      ({EXPECTED_TICK_START_TOKEN0} / `_TOKEN1`) is the regression guard on
    ///      the PORTAL: it fails if the Portal's opening tick ever moves. This
    ///      bound is the guard on the PIN: it is the only thing establishing that
    ///      the pinned numbers describe the requested $3,000 rather than having
    ///      been transcribed from whatever a buggy run happened to print. Delete
    ///      it and a wrong constant can be blessed by copying it in.
    int24 internal constant MAX_TICK_DRIFT = 104;

    /// @dev 1.1%, the price bound implied by {MAX_TICK_DRIFT} (1.045%) with a
    ///      little room, because FDV is exactly proportional to price on the
    ///      token0 leg and to its reciprocal on the token1 leg, so the tick
    ///      budget converts one-for-one into an FDV budget.
    ///
    ///      IT IS NOT A SIGN OF SLOP, AND THE ~1% IS REAL MONEY. A v3 pool can
    ///      only open at a tick, ticks in this tier are 200 apart, and 200 ticks
    ///      is ~2.02% of price. Opening "exactly at $3,000" is not a thing the
    ///      pool can do. What it does instead is measured and pinned exactly by
    ///      {EXPECTED_TICK_START_TOKEN0} / {EXPECTED_TICK_START_TOKEN1} below:
    ///      $2,969.96 on one leg and $3,029.96 on the other. Anything modelling
    ///      from a flat $3,000 is ~1% out before the first buy, in a direction it
    ///      does not get to choose.
    uint256 internal constant MAX_FDV_DRIFT = 1.1e16;

    /// @dev THE EXACT OPENING TICKS FOR THIS EXACT LAUNCH, recorded rather than
    ///      derived, and pinned so a change to {ArgusPortal-_tickForFdv} or to
    ///      {ArgusPortal-_alignToSpacing} cannot move the operator's opening price
    ///      silently. They are a pure function of the supply and the requested
    ///      FDV - the token's address selects the LEG, not the tick - so these
    ///      are deterministic and will not flake.
    ///
    ///      MEASURED, and this is the finding worth carrying out of this file:
    ///
    ///        token0 leg: pool tick -403,600, opening FDV $2,969.963132 (-1.001%)
    ///        token1 leg: pool tick +403,400, opening FDV $3,029.957337 (+0.999%)
    ///
    ///      A $3,000 LAUNCH DOES NOT OPEN AT $3,000, and the two legs are 2.02%
    ///      apart in dollars per token. FDV is proportional to the per-token
    ///      dollar price at a fixed supply, so the token1 leg really is the more
    ///      expensive entry, by 2.02%. Nobody chooses which leg they get: the
    ///      salt moves the address, and the address is what picks the side of
    ///      `0x3600`.
    ///
    ///      READ THE MECHANISM CAREFULLY, BECAUSE THE TICK SIGNS DO NOT SAY IT.
    ///      On the token1 leg the pool price is the RECIPROCAL - token wei per
    ///      USDC unit - so "+403,400 is a higher tick than -403,600" carries no
    ///      information about which is dearer. What actually happened:
    ///
    ///        1. The unsnapped tick is an exact mirror, -403,499.37 and
    ///           +403,499.37, because the two legs price the same ratio inverted.
    ///        2. `getTickAtSqrtRatio` FLOORS. Both this test's Q192 derivation and
    ///           the Portal's Q128 one land on -403,500 and +403,499 - logged by
    ///           {_assertOpeningFdv} as "tick (derived here)", and the Portal's
    ///           snapped output is consistent with the same pair.
    ///        3. -403,500 is EXACTLY on `_alignToSpacing`'s tie (`r == -100`),
    ///           which it breaks AWAY from zero, giving -403,600. +403,499 is one
    ///           tick short of the tie (`r == 99`), so it rounds toward zero,
    ///           giving +403,400. Both moved DOWN in signed tick terms.
    ///        4. Down is cheaper on the token0 leg and dearer on the token1 leg,
    ///           because of the inversion in (1). Hence opposite FDV errors from
    ///           the same direction of rounding.
    ///
    ///      SO THIS REQUEST SITS ON A KNIFE EDGE - BUT NOT THE ONE IT LOOKS LIKE,
    ///      AND NOT ONE ANY TRUNCATION DECIDES. The unsnapped tick is -403,499.37,
    ///      which sits 0.37 TICKS from the -403,499 boundary that would flip the
    ///      token0 leg to -403,400. One ulp of the Portal's `Math.sqrt` at Q128 is
    ///      about 6e-7 of a tick here (the root is ~3.2e10, so one ulp is ~3.1e-11
    ///      in the root and twice that in price, against 1e-4 of price per tick).
    ///      The margin is five orders of magnitude wider than the rounding. No
    ///      plausible change to the arithmetic moves this launch.
    ///
    ///      WHAT IS ACTUALLY FRAGILE IS THE REQUESTED FDV. For any non-integer
    ///      unsnapped tick `t`, `floor(-t) == -floor(t) - 1`, so the two legs hand
    ///      `_alignToSpacing` inputs one tick apart - and it maps them to mirrored
    ///      multiples anyway, EXCEPT while that one-tick offset straddles the snap
    ///      boundary. That is one tick in every 200: 0.5% of requested FDVs, and
    ///      a scan of two whole 200-tick periods puts it at 0.499%. At a 1e9
    ///      supply the split window is $2,999.810258 to $3,000.110239, thirty
    ///      cents wide, and the operator's round number landed inside it.
    ///
    ///      SO THE COIN FLIP IS AVOIDABLE BY MOVING THE REQUEST, not by changing
    ///      anything in the Portal. Ask for $2,950 and BOTH legs open at
    ///      $2,969.963132; ask for $3,050 and BOTH open at $3,029.957337. Only
    ///      $3,000 itself has to be launched without knowing the entry price.
    int24 internal constant EXPECTED_TICK_START_TOKEN0 = -403_600;
    int24 internal constant EXPECTED_TICK_START_TOKEN1 = 403_400;

    /// @dev The Portal's own {ArgusPortal-launchFdv} view against the FDV this test
    ///      reads out of `slot0`. Tight, because both describe the same tick and
    ///      the only difference is rounding: this is a consistency check on the
    ///      number the website shows, not a second opinion on the price.
    uint256 internal constant MAX_VIEW_DRIFT = 1e15; // 0.1%

    /*//////////////////////////////////////////////////////////////
                                  STATE
    //////////////////////////////////////////////////////////////*/

    DeployArgusInfraHarness internal harness;
    DeployArgusInfra.Deployed internal infra;
    ArgusPortal internal portal;

    /// @dev SIGNS the launch, and nothing else. It owns the token's two owner
    ///      functions and it is what {ArgusPortal-launches} records as `creator`,
    ///      but it is not paid by either revenue stream. Audit finding L-7 moved
    ///      the locker's payee off `msg.sender`; see {creatorWallet}.
    address internal creator;
    /// @dev Paid the creator share of BOTH streams: the tax stream, which it
    ///      always was, and - since L-7 - the quote side of every LP fee
    ///      collection, which used to go to whoever signed the launch. A
    ///      different address from {creator} on purpose, because that is the
    ///      only arrangement in which a payout landing on the signer instead of
    ///      the payee is visible at all: collapse the two and the bug L-7 fixed
    ///      passes every assertion in this file.
    address internal creatorWallet;
    address internal deployer;

    /// @notice One rehearsed launch, in the shape this file reads it.
    struct Shadow {
        address token;
        address pool;
        address processor;
        address tracker;
        address locker;
        uint256 positionId;
        int24 tickStart;
        int24 tickBond;
        bool tokenIsToken0;
    }

    function setUp() public {
        setUpArcFork();

        creator = makeAddr("argusCreator");
        creatorWallet = makeAddr("argusCreatorWallet");
        deployer = makeAddr("argusDeployer");

        harness = new DeployArgusInfraHarness();
        vm.label(address(harness), "DeployArgusInfraHarness");

        // The script is preflight-then-deploy, so the rehearsal runs the gate
        // too, pranked as a funded deployer because `_preflight` reads
        // `msg.sender.balance` and under `forge script` the script contract never
        // holds the gas.
        //
        // `_readConfig` is the one step of `run()` deliberately skipped. It pulls
        // the four values from `ARK_PORTAL_*` environment variables, and this
        // file is asserting one SPECIFIC set of values rather than whatever the
        // operator's env happens to hold at the moment the suite runs. Reading
        // env here would make the test agree with a misconfiguration.
        vm.deal(deployer, 10e18); // $10; the floor is $3
        vm.prank(deployer);
        harness.preflight(_infraConfig());

        infra = harness.deploy(_infraConfig());
        portal = infra.portal;
        vm.label(address(portal), "ArgusPortal");
        vm.label(TREASURY, "ArgusTreasury");
    }

    /*//////////////////////////////////////////////////////////////
                        0 - THE IMMUTABLES BEING FROZEN
    //////////////////////////////////////////////////////////////*/

    /// @dev The four the operator chose, read back off the deployed Portal. None
    ///      has a setter anywhere, and the Portal has no owner and no upgrade
    ///      path, so correcting one of these after the fact means deploying a
    ///      SECOND launchpad and leaving every token this one launched pointing
    ///      at the first.
    ///
    ///      `DeployArgusInfraScript.t.sol` already asserts that the constructor
    ///      wires all ten arguments into the right slots. This asserts the
    ///      VALUES, which is a different claim: that one is about the code, this
    ///      one is about the operator's choice.
    ///
    ///      ALL FOUR VALUES ARE WRITTEN OUT AS LITERALS, NOT AS THIS FILE'S OWN
    ///      CONSTANTS, and that is the entire point of the test. {TREASURY},
    ///      {ARK_FEE_BPS} and friends are what {_infraConfig} fed to the
    ///      constructor, so asserting the Portal against them proves the argument
    ///      arrived and nothing about whether it was the right argument.
    ///      Substituting the constants here would turn a check on the operator's
    ///      choice into a tautology. Change these only alongside a decision to
    ///      launch with different numbers.
    ///
    ///      THE ADDRESS IS THE ONE THAT MATTERS MOST and it was the one written
    ///      as `TREASURY` until an adversarial pass perturbed the constant and
    ///      watched every launch test stay green. It is the destination of both
    ///      revenue streams; a wrong value here is not a failed launch, it is a
    ///      launch that pays a stranger forever. `solc` rejects a mistyped hex
    ///      literal on its checksum, so a single-nibble slip in either copy fails
    ///      to COMPILE - but a wrong-yet-valid address does not, and only the
    ///      duplication catches that.
    function test_theFourImmutablesAreTheOperatorsChosenValues() public view {
        assertEq(
            portal.treasury(),
            0x934DEA9Ab179De155db10519aA89a8C418C50705,
            "treasury is not the operator's address"
        );
        assertEq(uint256(portal.argusFeeBps()), 100, "argusFeeBps is not 100");
        assertEq(uint256(portal.lockerTreasuryBps()), 1_000, "lockerTreasuryBps is not 1000");
        assertEq(uint256(portal.devBuyMaxBps()), 10_000, "devBuyMaxBps is not 10000");

        // Item 1 on the script's own "what this cannot check" list, reported
        // rather than asserted. The tax processor pays the treasury on a 30,000
        // gas stipend and PARKS the payout if it reverts; the locker pays on
        // 100,000. An EOA is fine on both. A contract may not be, and may differ
        // between the two streams.
        console2.log(
            "treasury code size (0 = EOA, and an EOA receives on both stipends):", TREASURY.code.length
        );
    }

    /*//////////////////////////////////////////////////////////////
                            1 - THE FULL REHEARSAL
    //////////////////////////////////////////////////////////////*/

    /// @dev THE RARE LEG, ROUGHLY ONE LAUNCH IN FIVE. `0x3600...` sits about 21%
    ///      up the address space, so only about a fifth of ground addresses sort
    ///      BELOW it, and only those make the token token0. The pool then opens
    ///      at the position's LOWER bound and a buy pushes the tick UP.
    ///
    ///      Do not "correct" this to the common case. The frequency and the
    ///      mechanics point opposite ways here, which is exactly why it is easy
    ///      to get backwards: token0 is the case a reader THINKS of as normal
    ///      (price rises with buys) and is the one that happens least.
    function test_shadowLaunch_tokenIsToken0() public {
        _rehearse(true);
    }

    /// @dev THE COMMON LEG, ROUGHLY FOUR LAUNCHES IN FIVE. The token sorts above
    ///      `0x3600`, so USDC is token0, the pool opens at the position's UPPER
    ///      bound, and a buy pushes the tick DOWN. The opening price is the same
    ///      in dollars and the reciprocal in pool terms; getting that backwards
    ///      is wrong by the price squared.
    ///
    ///      This being the likely leg is what decides the SIGN of the opening
    ///      price error - see {EXPECTED_TICK_START_TOKEN1}. The expected outcome
    ///      is the $3,029.96 open, i.e. paying about 1% MORE than a flat $3,000
    ///      model would predict, not less.
    function test_shadowLaunch_tokenIsToken1() public {
        _rehearse(false);
    }

    function _rehearse(bool tokenIsToken0) internal returns (Shadow memory s) {
        s = _launch(tokenIsToken0, 0);

        _assertOpeningFdv(s);
        _assertLockerOwnsAndIsBoundToThePosition(s);
        _assertLogoSurvivedTheLaunch(s);
        _assertPoolHoldsTheWholeSupplyAndNoQuote(s);
    }

    /*//////////////////////////////////////////////////////////////
                        2 - EVERY LAUNCH IS ITS OWN
    //////////////////////////////////////////////////////////////*/

    /// @dev "A FRESH locker" is a claim about two launches, so it takes two
    ///      launches to make it. One per ordering, which also proves the two legs
    ///      can coexist on one Portal rather than merely each working alone.
    ///
    ///      The position ids are NOT asserted adjacent. They come from the real
    ///      mainnet position manager's live counter, so their absolute values are
    ///      a property of Arc at {ArcPoolFixture-FORK_BLOCK} and not of anything
    ///      under test; only their distinctness is.
    function test_eachLaunchGetsItsOwnLockerAndPosition() public {
        Shadow memory a = _launch(true, 0);
        Shadow memory b = _launch(false, 0);

        assertTrue(a.token != b.token, "two launches, one token");
        assertTrue(a.pool != b.pool, "two launches, one pool");
        assertTrue(a.locker != b.locker, "the second launch reused the first launch's locker");
        assertTrue(a.processor != b.processor, "the second launch reused the first launch's processor");
        assertTrue(a.positionId != b.positionId, "two launches, one position");

        assertEq(INonfungiblePositionManager(Arc.NPM).ownerOf(a.positionId), a.locker, "first position moved");
        assertEq(
            INonfungiblePositionManager(Arc.NPM).ownerOf(b.positionId), b.locker, "second position moved"
        );
    }

    /*//////////////////////////////////////////////////////////////
                          THE OPENING PRICE / FDV
    //////////////////////////////////////////////////////////////*/

    /// @dev THE DELIVERABLE THE $1,300 RESTS ON.
    ///
    ///      Three separate claims, weakest evidence last:
    ///
    ///      1. The pool's LIVE price, read out of `slot0` and converted to a
    ///         valuation of the whole supply, is $3,000 within {MAX_FDV_DRIFT}.
    ///         This is the one that matters, and its input is the pool's own
    ///         state rather than anything the Portal reports about itself.
    ///
    ///      2. The launched tick sits within {MAX_TICK_DRIFT} of a tick derived
    ///         HERE by different arithmetic. {ArcPoolFixture-sqrtPriceX96For}
    ///         builds the price from a pair of RAW amounts at Q192 and takes one
    ///         square root; {ArgusPortal-_sqrtPriceX96FromFdv} works at Q128 and
    ///         shifts the result up by 32. Two roads to the same tick.
    ///
    ///      3. {ArgusPortal-launchFdv}, the view the website prints, agrees with
    ///         (1). NOTED AS A CONSISTENCY CHECK AND NOTHING MORE: that view runs
    ///         `_fdvFromTick`, which is the Portal's own inverse of the function
    ///         that produced the tick, so reading $3,000 back out of it proves
    ///         self-consistency and not correctness. It is asserted because the
    ///         website displays it, not because it is evidence.
    ///
    ///      Plus EXACT assertions on top of the three approximate ones, because
    ///      exactness ON THE TICK - not accuracy OF the tick - is what makes the
    ///      launch single-sided. The pool must be initialized at precisely
    ///      `getSqrtRatioAtTick(tickStart)`: a price one wei off that ratio still
    ///      reports the right tick, but the position manager then computes a
    ///      non-zero quote requirement from the gap and the launch dies at
    ///      `NotSingleSided` several calls later with nothing pointing at the
    ///      cause. The Portal already refuses to proceed otherwise
    ///      (`PoolMispriced`), so this is a regression guard on the guard. The
    ///      opening tick itself is then pinned to its recorded value, which is a
    ///      stronger statement than any tolerance: this launch does not merely
    ///      land near $3,000, it lands on one of two specific ticks.
    function _assertOpeningFdv(Shadow memory s) internal view {
        (uint160 sqrtPriceX96, int24 tick,,,,,) = IUniswapV3Pool(s.pool).slot0();

        assertEq(
            sqrtPriceX96, TickMath.getSqrtRatioAtTick(s.tickStart), "pool not opened exactly at the tick"
        );
        assertEq(tick, s.tickStart, "slot0 tick is not the recorded tickStart");
        assertEq(s.tickStart % Arc.SPACING_1PCT, 0, "tickStart is not on the 1% tier's spacing");

        // The recorded opening tick for this exact launch. See the note on
        // {EXPECTED_TICK_START_TOKEN0}: the two legs round in opposite directions
        // off the same unsnapped tick, so this is also the assertion that would
        // catch someone "tidying" the two constants into a mirrored pair.
        assertEq(
            s.tickStart,
            s.tokenIsToken0 ? EXPECTED_TICK_START_TOKEN0 : EXPECTED_TICK_START_TOKEN1,
            "the launch no longer opens at the recorded tick"
        );

        // (2) the independent derivation. `sqrtPriceX96For` is ordering-aware via
        // the token's address, so this needs no branch of its own.
        //
        // ITS Q192 FORM HAS A FLOOR THIS TEST SITS WELL ABOVE, and the number is
        // worth writing down because lowering the FDV in this file is an obvious
        // future edit. On the reversed leg it computes
        // `mulDiv(supply, 2**192, fdvUsdc6)`, whose result passes 2**256 - an OZ
        // panic inside the HARNESS, which will read like a contract bug - once
        // the FDV drops below `supply / 2**64`. At a 1e27 supply that floor is
        // about $54. This launch is at $3,000, i.e. 55x clear of it. The Portal's
        // own Q128 form has no such limit; see the note on
        // {ArgusPortal-_sqrtPriceX96FromFdv}.
        int24 want = TickMath.getTickAtSqrtRatio(sqrtPriceX96For(s.token, SUPPLY, START_FDV));
        int24 drift = s.tickStart - want;
        if (drift < 0) drift = -drift;
        assertLe(uint256(uint24(drift)), uint256(uint24(MAX_TICK_DRIFT)), "tickStart drifted off the target");

        // (1) the live price, as a valuation of the whole supply.
        //
        // `usdc6PerToken18X18` is USDC units per 1e18 token wei, carried at 1e18
        // extra precision - about 3e15 here, where a rounded integer read would
        // be 0 and useless. Multiplying by the supply in whole tokens
        // (`SUPPLY / 1e18`) and dropping the extra 1e18 gives the FDV in the same
        // 6dp units the launch was asked for.
        uint256 openFdv6 = Math.mulDiv(usdc6PerToken18X18(s.pool), SUPPLY / 1e18, 1e18);
        assertApproxEqRel(openFdv6, START_FDV, MAX_FDV_DRIFT, "the pool did not open at a $3,000 FDV");

        // (3) the view the website prints.
        (uint256 viewStartFdv6, uint256 viewBondFdv6) = portal.launchFdv(s.token);
        assertApproxEqRel(viewStartFdv6, openFdv6, MAX_VIEW_DRIFT, "launchFdv disagrees with slot0");
        assertApproxEqRel(viewBondFdv6, BOND_FDV, MAX_FDV_DRIFT, "the bond milestone is not $69,000");

        // The bond tick's DIRECTION, which is the one thing about bonding this
        // file has an opinion on. In a normal pair a higher valuation is a higher
        // tick; in a reversed pair it is a lower one. Backwards makes `bond()`
        // satisfiable at block one.
        if (s.tokenIsToken0) assertGt(s.tickBond, s.tickStart, "bond tick is not above start (token0)");
        else assertLt(s.tickBond, s.tickStart, "bond tick is not below start (token1)");

        console2.log("--- opening price, leg tokenIsToken0 =", s.tokenIsToken0);
        console2.log("  tickStart (launched)     ", int256(s.tickStart));
        console2.log("  tick (derived here)      ", int256(want));
        console2.log("  opening FDV, USDC 6dp    ", openFdv6);
        console2.log("  launchFdv() start, 6dp   ", viewStartFdv6);
    }

    /*//////////////////////////////////////////////////////////////
                        THE LOCKER OWNS THE POSITION
    //////////////////////////////////////////////////////////////*/

    /// @dev TWO CLAIMS THAT LOOK LIKE ONE. "Owned by a fresh ArgusFeeLocker" is
    ///      about the NFT's owner; "the locker is bound to it" is about the
    ///      locker's own storage. A locker that holds a position it never bound
    ///      would report `positionId == 0` and its `collect()` would revert
    ///      forever, with `ownerOf` looking perfectly correct.
    ///
    ///      `codehash == lockerImpl`-style checks are deliberately absent. The
    ///      locker's own header says why: every EIP-1167 clone of the same
    ///      implementation shares a codehash, so a codehash proves the SHAPE of
    ///      the contract and nothing about which launch it belongs to.
    ///      `ArgusPortal.launches(token).locker` is the only authoritative answer,
    ///      and that is what is read here.
    function _assertLockerOwnsAndIsBoundToThePosition(Shadow memory s) internal view {
        assertTrue(s.locker != address(0), "no locker");
        assertTrue(s.locker != infra.lockerImpl, "the launch bound the IMPLEMENTATION, not a clone");
        assertGt(s.locker.code.length, 0, "locker has no code");

        assertEq(
            INonfungiblePositionManager(Arc.NPM).ownerOf(s.positionId),
            s.locker,
            "the position is not owned by the locker"
        );

        ArgusFeeLocker locker = ArgusFeeLocker(payable(s.locker));
        assertEq(locker.positionId(), s.positionId, "the locker is not bound to the position it holds");
        assertEq(locker.token(), s.token, "the locker is bound to a different token");
        assertEq(locker.pool(), s.pool, "the locker is bound to a different pool");
        assertEq(locker.portal(), address(portal), "the locker answers to a different portal");
        assertEq(address(locker.positionManager()), Arc.NPM, "the locker holds a different NPM");

        // The two fee destinations and the split between them, frozen at
        // `initialize` with no setter on either side.
        //
        // THE CREATOR IS THE CONFIGURED WALLET, NOT THE SIGNER. This asserted
        // `creator` - the address that sent the launch - until audit finding
        // L-7, and it passed, because the Portal really did hand the locker its
        // own `msg.sender`. That is wrong for exactly the reason the "no setter"
        // sentence above makes serious: whatever address lands here is the
        // permanent recipient of ~90% of the LP fee stream, so a launch routed
        // through a batcher or a multisig module paid the ROUTER forever while
        // the token page named the creator's wallet. `creatorWallet` is the one
        // the operator typed in; `creator` is only who signed the transaction.
        assertEq(locker.treasury(), TREASURY, "the locker pays a different treasury");
        assertEq(locker.creator(), creatorWallet, "the locker pays a different creator");
        assertTrue(locker.creator() != creator, "the locker took its creator from msg.sender");
        assertEq(uint256(locker.treasuryBps()), uint256(LOCKER_TREASURY_BPS), "wrong locker split");

        // Read from the POSITION at bind time, not from the pool argument, and
        // it is the mirror of the launch's ordering. Inverted, `collect()` would
        // pay the treasury in launched tokens and burn the USDC.
        assertEq(locker.quoteIsToken0(), !s.tokenIsToken0, "the locker has the pair ordering backwards");

        // The position itself: the whole supply in one range that starts at the
        // opening tick and runs to the end of the usable range on the side buys
        // walk into.
        (,, address t0, address t1, uint24 fee, int24 lower, int24 upper, uint128 liq,,,,) =
            INonfungiblePositionManager(Arc.NPM).positions(s.positionId);
        assertEq(fee, Arc.FEE_1PCT, "not the 1% tier");
        assertEq(t0, s.tokenIsToken0 ? s.token : Arc.USDC, "position token0");
        assertEq(t1, s.tokenIsToken0 ? Arc.USDC : s.token, "position token1");
        assertGt(liq, 0, "the position has no liquidity");
        if (s.tokenIsToken0) {
            assertEq(lower, s.tickStart, "token0: position does not start at the opening tick");
            assertEq(upper, portal.MAX_USABLE_TICK(), "token0: position does not run to the top");
        } else {
            assertEq(lower, portal.MIN_USABLE_TICK(), "token1: position does not run to the bottom");
            assertEq(upper, s.tickStart, "token1: position does not end at the opening tick");
        }
    }

    /*//////////////////////////////////////////////////////////////
                                  logo()
    //////////////////////////////////////////////////////////////*/

    /// @dev THROUGH A REAL LAUNCH, which is the whole point of asserting it here
    ///      rather than in the unit suite. A direct `initialize` on a clone
    ///      proves the setter stores what it is handed; this proves the string
    ///      survives {ArgusPortal-launch} handing it to `_deployClones` as
    ///      `Built.logoURI`, into {InitParams}, and out again - a path with
    ///      calldata, memory and storage hops in it, on a 66-byte value that does
    ///      not fit the single-slot short-string layout every other fixture uses.
    ///
    ///      The length is asserted first, and on the CONSTANT rather than on the
    ///      return value. A fixture silently shortened to something that packs
    ///      into one slot would still make every other assertion here pass while
    ///      testing a layout no real launch will ever use.
    function _assertLogoSurvivedTheLaunch(Shadow memory s) internal view {
        assertEq(bytes(IMAGE_URI).length, 66, "the fixture URI is no longer a real 66-byte CIDv1");
        assertGt(bytes(IMAGE_URI).length, 31, "the fixture URI fits one slot: wrong storage layout");

        assertEq(ArgusTaxToken(payable(s.token)).logo(), IMAGE_URI, "logo() is not the imageURI that went in");
    }

    /*//////////////////////////////////////////////////////////////
                    THE POOL HOLDS THE SUPPLY AND NO QUOTE
    //////////////////////////////////////////////////////////////*/

    /// @dev EXHAUSTIVE, NOT APPROXIMATE. The other fork tests check the pool's
    ///      balance against the supply within 0.1%, because {ArgusPortal-_mintCurve}
    ///      accepts `tokenUsed >= supply - supply/1000` and sends whatever
    ///      rounding leaves behind to {ArgusConstants-DEAD}. Naming the residue
    ///      instead of tolerating it turns a band into an equation: every wei of
    ///      the supply is in the pool or in the burn address, and nowhere else.
    ///
    ///      THE ZERO-QUOTE HALF IS CHECKED IN BOTH VIEWS. On Arc the native
    ///      balance and the 6dp `0x3600` ERC-20 view are ONE balance exactly 1e12
    ///      apart, so a 1e12 slip moves one and not the other and a single-view
    ///      assertion would miss it.
    ///
    ///      What this does NOT prove is single-sidedness itself. What proves that
    ///      is the launch returning at all: `_mintCurve` reverts `NotSingleSided`
    ///      on any non-zero quote the REAL position manager reports having taken.
    ///      This is the observable shadow of it.
    function _assertPoolHoldsTheWholeSupplyAndNoQuote(Shadow memory s) internal view {
        IERC20 token = IERC20(s.token);

        assertEq(token.totalSupply(), SUPPLY, "the supply is not 1,000,000,000");

        uint256 inPool = token.balanceOf(s.pool);
        uint256 burned = token.balanceOf(ArgusConstants.DEAD);
        assertEq(inPool + burned, SUPPLY, "the supply is not fully accounted for by pool + burn");

        // The dust is real but must stay dust. `_mintCurve` itself refuses more
        // than 0.1%; this restates the bound so a regression shows up here as
        // well as there.
        assertLt(burned, SUPPLY / 1_000, "more than 0.1% of the supply was burned as residue");

        // Nobody else is holding any of it. The Portal in particular: it holds
        // the supply for the length of one internal call and a leftover balance
        // would make the pad look like a holder of every token it ever launched.
        assertEq(token.balanceOf(creator), 0, "the creator received tokens without a dev buy");
        assertEq(token.balanceOf(address(portal)), 0, "the Portal kept tokens");
        assertEq(token.balanceOf(s.locker), 0, "the locker holds tokens");
        assertEq(token.balanceOf(s.processor), 0, "the processor holds tokens");
        assertEq(token.balanceOf(TREASURY), 0, "the treasury holds tokens");

        // ZERO QUOTE, both views, on the pool and on everything the launch
        // touched.
        assertEq(
            IERC20(Arc.USDC).balanceOf(s.pool), 0, "the pool holds USDC: the launch was not single-sided"
        );
        assertEq(s.pool.balance, 0, "the pool holds quote natively");
        assertEq(IERC20(Arc.USDC).balanceOf(address(portal)), 0, "the Portal kept USDC");
        assertEq(address(portal).balance, 0, "the Portal kept quote natively");
        assertEq(s.locker.balance, 0, "the locker holds quote before a single fee was collected");

        console2.log("  supply in pool, wei      ", inPool);
        console2.log("  supply burned as residue ", burned);

        // REPORTED, NOT ASSERTED, and the asymmetry is the reason.
        //
        // Uniswap credits `slot0.liquidity` only while
        // `tickLower <= tick < tickUpper`. The upper bound is EXCLUSIVE. On the
        // token0 leg the range is `[tickStart, MAX]` and the pool opens at
        // `tickStart`, the inclusive lower bound, so the position is in range and
        // `pool.liquidity()` reads L. On the token1 leg the range is
        // `[MIN, tickStart]` and the pool opens at `tickStart`, the EXCLUSIVE
        // upper bound, so it is out of range at block zero and
        // `pool.liquidity()` reads 0 - while `positions().liquidity`, asserted
        // above, is non-zero on both.
        //
        // This is correct behaviour, not a defect: the first buy pushes the tick
        // DOWN on that leg, immediately into range. But it is the COMMON leg,
        // about four launches in five, and any quote helper that sizes off
        // `pool.liquidity()` rather than walking the tick bitmap will compute
        // zero output for it. Asserting `pool.liquidity() > 0` here would fail on
        // the correct leg, which is precisely why this is a log.
        console2.log("  pool.liquidity() at open ", IUniswapV3Pool(s.pool).liquidity());
    }

    /*//////////////////////////////////////////////////////////////
                                 THE LAUNCH
    //////////////////////////////////////////////////////////////*/

    /// @dev One launch on the requested leg, plus the assertions that are cheap
    ///      enough to be worth making at the point of the call rather than in a
    ///      named section: that the grind landed the side it was asked for, that
    ///      the creator paid nothing, and that the event carried the same image
    ///      URI the getter will.
    function _launch(bool tokenIsToken0, uint256 saltFrom) internal returns (Shadow memory s) {
        // The creator is HOLDING quote, so "the launch cost nothing" is asserted
        // against a wallet a charge could have come out of rather than against an
        // empty one where any charge would have reverted for lack of funds.
        fundUsdc6(creator, 1_000e6);
        uint256 nativeBefore = creator.balance;

        bytes32 salt = _saltFor(tokenIsToken0, saltFrom);

        vm.recordLogs();
        vm.prank(creator);
        // `value: 0`. A dev buy is the ONLY path by which a launch can cost the
        // creator anything, and it is deliberately not exercised here - see the
        // limitations note on this contract.
        address token = portal.launch{value: 0}(_params(), _meta(), salt);

        s = _read(token);

        assertEq(s.tokenIsToken0, tokenIsToken0, "the salt grind landed the wrong side of USDC");
        // Read the ordering back off the POOL as well. `launches().tokenIsToken0`
        // is the Portal's own record of a decision it made; the pool is where
        // that decision has consequences.
        assertEq(
            IUniswapV3Pool(s.pool).token0() == token,
            tokenIsToken0,
            "the pool disagrees with the Portal about the ordering"
        );

        assertEq(creator.balance, nativeBefore, "the creator paid quote to launch");

        // `dividendBps == 0`, so no tracker clone is deployed at all. This is the
        // branch the operator's config takes and no other fork test reaches it.
        assertEq(s.tracker, address(0), "a dividend tracker was deployed for a dividend-free launch");

        assertTrue(ArgusTaxToken(payable(token)).graduated(), "the token did not graduate during the launch");
        assertEq(ArgusTaxToken(payable(token)).mainPool(), s.pool, "the token points at a different pool");

        // The identity the operator is actually launching. Cheap, and the only
        // thing in this file that would catch a rehearsal of the wrong token.
        assertEq(ArgusTaxToken(payable(token)).name(), NAME, "the token is not named The Argus");
        assertEq(ArgusTaxToken(payable(token)).symbol(), SYMBOL, "the token's symbol is not ARK");

        _assertCreatedEventCarriedTheImageUri(token);

        vm.label(token, "ARK");
        vm.label(s.pool, "Pool(ARK/USDC 1%)");
        vm.label(s.locker, "ArgusFeeLocker");
        vm.label(s.processor, "ArgusTaxProcessor");
    }

    /// @dev The event and the getter serve DIFFERENT READERS - see the note on
    ///      {ArgusPortal-TokenMeta}: the event is the ordered feed our own indexer
    ///      follows, `logo()` is the only thing a wallet that never heard of us
    ///      can find. So they are asserted separately, and a launch that emitted
    ///      one URI while storing another would be caught by exactly one of them.
    ///
    ///      Decoded from recorded logs rather than matched with `vm.expectEmit`,
    ///      because the token and pool addresses are not known until the launch
    ///      returns and predicting them just to assert them would be predicting
    ///      the thing under test.
    function _assertCreatedEventCarriedTheImageUri(address token) internal {
        bytes32 wanted =
            keccak256("TokenCreated(address,address,string,string,address,string,string,string,string)");

        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].topics.length < 2 || logs[i].topics[0] != wanted) continue;
            if (address(uint160(uint256(logs[i].topics[1]))) != token) continue;

            (,,, string memory imageURI,,,) =
                abi.decode(logs[i].data, (string, string, address, string, string, string, string));
            assertEq(imageURI, IMAGE_URI, "TokenCreated carried a different imageURI than logo()");
            return;
        }
        fail("no TokenCreated event for the launched token");
    }

    /*//////////////////////////////////////////////////////////////
                                 HELPERS
    //////////////////////////////////////////////////////////////*/

    /// @dev The launch record, in the shape this file reads it. Its own function
    ///      because ten return values plus the caller's locals is stack-too-deep
    ///      on 0.8.24 without via-IR, and via-IR would change the bytecode of
    ///      every contract in this repo to accommodate one destructuring.
    function _read(address token) internal view returns (Shadow memory s) {
        s.token = token;
        (
            ,
            s.tickStart,
            s.tickBond,
            s.tokenIsToken0,,
            s.pool,
            s.processor,
            s.tracker,
            s.locker,
            s.positionId
        ) = portal.launches(token);
    }

    function _infraConfig() internal pure returns (DeployArgusInfra.Config memory c) {
        c.treasury = TREASURY;
        c.argusFeeBps = ARK_FEE_BPS;
        c.lockerTreasuryBps = LOCKER_TREASURY_BPS;
        // Uncapped here: these suites are about wiring, not the dev-buy ceiling.
        c.devBuyMaxBps = 10_000;
        c.devBuyMaxBps = DEV_BUY_MAX_BPS;
    }

    /// @dev The operator's chosen tax. `creatorBps + burnBps + dividendBps` must
    ///      be exactly 10000, and here the creator takes all of it: nothing is
    ///      burned and nothing is paid as dividends.
    function _cfg() internal view returns (TaxConfig memory) {
        return TaxConfig({
            buyTaxBps: BUY_TAX_BPS,
            sellTaxBps: SELL_TAX_BPS,
            creatorBps: 10_000,
            burnBps: 0,
            dividendBps: 0,
            creatorWallet: creatorWallet,
            taxDuration: 0, // permanent
            minimumShareBalance: 0
        });
    }

    function _params() internal view returns (LaunchParams memory) {
        return LaunchParams({
            name: NAME,
            symbol: SYMBOL,
            totalSupply: SUPPLY,
            startFdvUsdc6: START_FDV,
            bondFdvUsdc6: BOND_FDV,
            tax: _cfg()
        });
    }

    function _meta() internal pure returns (TokenMeta memory) {
        return TokenMeta({imageURI: IMAGE_URI, website: "", twitter: "", telegram: ""});
    }

    /// @notice A user salt whose launch lands the requested side of `0x3600`.
    ///
    /// @dev Mirrors {ArgusPortal-_grindSalt} at `tries == 0` rather than calling
    ///      {ArgusPortal-predictToken}, for cost: `predictToken` re-runs the grind
    ///      and every iteration is a real `getPool` against Arc's factory over
    ///      RPC. Safe to shortcut because the grind returns its first candidate
    ///      whenever nothing occupies the predicted address, which holds here -
    ///      no code, and no 1% pool for an address that has never existed.
    ///
    ///      `from` exists so a second launch in the same test starts past the
    ///      first one's salt. Not needed today, since the two legs necessarily
    ///      pick different salts, but a caller that wanted two launches on the
    ///      SAME leg would otherwise get the first token's address back, the
    ///      Portal would grind past it, and the ordering assertion would fail for
    ///      a reason that has nothing to do with the ordering.
    ///
    ///      {_launch} asserts the ordering it actually got, so drift between this
    ///      and the Portal fails loudly rather than silently testing one leg
    ///      twice.
    function _saltFor(bool wantTokenIsToken0, uint256 from) internal view returns (bytes32) {
        for (uint256 i = from; i < from + 4_000; ++i) {
            bytes32 userSalt = bytes32(i);
            bytes32 tokenSalt = bytes32(uint256(keccak256(abi.encode(creator, userSalt))));
            address predicted =
                Clones.predictDeterministicAddress(infra.tokenImpl, tokenSalt, address(portal));
            if (predicted.code.length != 0) continue;
            if ((uint160(predicted) < uint160(Arc.USDC)) == wantTokenIsToken0) return userSalt;
        }
        revert("no salt lands that ordering");
    }
}
