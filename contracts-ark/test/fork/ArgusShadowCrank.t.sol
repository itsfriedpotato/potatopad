// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {console2} from "forge-std/console2.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {ArgusDividendTracker} from "../../src/ArgusDividendTracker.sol";
import {ArgusFeeLocker} from "../../src/ArgusFeeLocker.sol";
import {ArgusPortal, LaunchParams, TokenMeta} from "../../src/ArgusPortal.sol";
import {ArgusTaxProcessor} from "../../src/ArgusTaxProcessor.sol";
import {ArgusTaxToken} from "../../src/ArgusTaxToken.sol";
import {
    INonfungiblePositionManager,
    IUniswapV3Factory,
    IUniswapV3Pool
} from "../../src/interfaces/IUniswapV3.sol";
import {ArgusUnits} from "../../src/libraries/ArgusUnits.sol";
import {ArgusConstants, ArgusErrors, TaxConfig} from "../../src/types/ArgusTypes.sol";
import {Arc} from "../utils/Arc.sol";
import {ArcPoolFixture} from "../utils/ArcPoolFixture.sol";
import {NativeRejector} from "../utils/Fixtures.sol";

/// @notice The revenue path cranked end to end, in the OPERATOR'S OWN CONFIG,
///         before any of it is done with money.
///
/// @dev WHY THIS FILE EXISTS SEPARATELY FROM ArgusPortalLifecycle.t.sol.
///
///      That file proves the lifecycle works. It cannot answer the questions an
///      operator asks the night before a launch, for two reasons:
///
///        1. It runs a 30/20/50 creator/burn/dividend split at
///           `lockerTreasuryBps = 3000`. The Portal that is actually deployed on
///           Arc mainnet - see DEPLOYED.md - carries `argusFeeBps = 100` and
///           `lockerTreasuryBps = 1000`, and the launch about to be made puts
///           `creatorBps = 10000` with burn and dividends at zero. Different
///           numbers, different rounding, different code paths (no tracker is
///           even deployed at `dividendBps == 0`).
///        2. Its assertions on the tax split are `assertGt` on destinations, not
///           equalities. That is the right choice there - which contract pushes
///           has changed once already - but "the creator got SOMETHING" is not
///           what someone about to route their income through this needs.
///
///      So this file asserts DESTINATIONS TO THE WEI, prices the swap-back
///      bounty in dollars at a real gas price, exercises the parked-payout
///      recovery on both contracts that have one, and simulates a month in which
///      nobody cranks anything.
///
///      IT DELIBERATELY DOES NOT re-assert the launch shape, the LP lock, the
///      bond flag, or tradeability. Those are ArgusPortalLaunch.t.sol's and
///      ArgusPortalLifecycle.t.sol's, and a third file asserting them is a third
///      file to update.
///
///      WHAT THE WEI-EXACT CLAIM IS AND IS NOT. The claim "everything after the
///      1% protocol fee reaches the creator wallet, exactly" is a property of
///      THIS CONFIG, not of the contract. {ArgusTaxProcessor-_intake} runs three
///      truncating divisions on the post-fee remainder and sweeps up to 2 wei of
///      dust into the treasury bucket. At `creatorBps = 10000` two of those
///      divisions are of zero and the DUST is provably zero, so the two
///      destinations sum to the intake with nothing left over.
///
///      That is not the same as "no rounding anywhere", and the difference has a
///      direction. The protocol fee is still a truncating division of its own,
///      so it floors, and whatever it floors away stays in `rest` - which at
///      this allocation is the creator's entire share. Rounding here is
///      one-directional and it favours the CREATOR, never the treasury.
///      {test_bucketArithmeticIsExactAtCreatorBps10000} pins that on an amount
///      chosen to make the fee truncate, and
///      {test_dustFromAThreeWaySplitLandsOnTheTreasury} pins the opposite case,
///      where three-way dust goes the other way, so nobody reads the headline
///      number as universal.
///
///      ON `vm.expectRevert` HERE. {ArcPoolFixture} warns that a reverted frame
///      does not undo a USDC move, because the shim moves balances with an
///      un-journaled `vm.deal`, and routes failing swaps through
///      {ArcPoolFixture-callAndRollBack}. That hazard does not reach this file.
///      Exactly two errors are expected anywhere in it -
///      `BelowSwapBackThreshold` and `NothingToClaim` - and both are raised
///      before any USDC moves: `NothingToClaim` off a storage read alone,
///      `BelowSwapBackThreshold` after ONE view call on the pool (`slot0`,
///      inside {ArgusTaxToken-_sellAccumulated}, before it even reads
///      `liquidity()`) and before the swap. So there is nothing un-journaled to
///      roll back and a snapshot would only add noise. No test here expects a
///      SWAP to fail.
///
///      WHAT THIS FILE CANNOT PROVE, stated as prominently as what it can:
///
///        - Every payout here is a native `.call{value:}` and Arc's blocklist on
///          native sends is enforced at the NODE, below the EVM. Neither revm
///          nor {ArcBlocklistShim} reproduces it. The parked-payout tests use
///          {NativeRejector}, which really does refuse, so they prove the
///          PARKING MECHANISM works - they prove nothing about whether a
///          blocklisted treasury would actually trigger it.
///        - USDC transfers move through a shim. See the table at the head of
///          {ArcPoolFixture}.
///        - Gas figures are Foundry's accounting on a forked pool, not a
///          mainnet receipt, and the intrinsic 21,064 is added by hand rather
///          than observed. Treat them as within a few percent, not exact. What
///          they are NOT is a single number: the first swap-back on a launch
///          measures 338k and the second 163k, because the first pays for every
///          zero-to-non-zero storage write and two account creations. Both are
///          reported, because quoting either alone misleads.
///        - Nothing here is a claim about MEV. The swap-back bounty is visible
///          in the mempool and a searcher can take it from an honest keeper by
///          paying more gas; that is a property of the chain, not of this code,
///          and no fork test can settle it.
contract ArgusShadowCrankTest is ArcPoolFixture {
    /*//////////////////////////////////////////////////////////////
                  THE DEPLOYED PORTAL'S IMMUTABLES, COPIED
    //////////////////////////////////////////////////////////////*/

    /// @dev The live Portal's own values, recorded in DEPLOYED.md, and
    ///      {test_theDeployedPortalCarriesTheRatesThisFileAssumes} reads them
    ///      back off chain rather than trusting this block.
    ///
    ///      THAT TEST IS NOT DECORATION, because the rest of this file cannot do
    ///      the same thing. The Portal landed at block 18,298,472 and
    ///      {ArcPoolFixture-FORK_BLOCK} is 18,050,000, so at the block every
    ///      OTHER test here runs on, the deployed Portal DOES NOT EXIST - its
    ///      `extcodesize` is zero, asserted - and {setUp} builds its own Portal
    ///      out of these three constants instead.
    ///
    ///      WHICH MEANS THE SPLIT TESTS DO NOT PIN THE RATES. `setUp` constructs
    ///      a Portal FROM these numbers and {_assertTaxSplitToTheWei} and
    ///      {_assertLockerSplit} then compute their expectations from the SAME
    ///      numbers, so both sides move together. Verified by doing it rather
    ///      than reasoned about:
    ///
    ///        - `ARK_FEE_BPS = 200`: both
    ///          {test_everyWeiAfterTheProtocolFeeReachesTheCreator_tokenIsToken0}
    ///          and its token1 twin still pass, at a 2% protocol fee. The only
    ///          test that noticed was
    ///          {test_bucketArithmeticIsExactAtCreatorBps10000}, and it noticed
    ///          by ACCIDENT - its `fee * 100 == amount - 1` line happens to
    ///          encode the 1-in-100 ratio - so it failed saying "the protocol
    ///          fee did not truncate", which names the wrong cause entirely.
    ///        - `LOCKER_TREASURY_BPS = 3000`: NOTHING failed. A test called
    ///          `test_lpFeesSplitTenNinety` passed on a 30/70 split.
    ///
    ///      What those tests DO establish is the plumbing, and it is worth
    ///      having: that the Portal's fee reaches the processor at all, that it
    ///      is applied to the right BASE (proceeds less the bounty, not
    ///      proceeds), that it lands at the TREASURY with the remainder at the
    ///      creator, and that the locker's two legs are not swapped. The RATES
    ///      themselves are pinned in exactly one place, and it is the live read.
    uint16 internal constant ARK_FEE_BPS = 100; // 1% of the tax stream
    uint16 internal constant LOCKER_TREASURY_BPS = 1_000; // 10% of LP fees
    uint16 internal constant DEV_BUY_MAX_BPS = 10_000; // no cap

    /// @dev The Portal on Arc mainnet, and the treasury it pays. Both from
    ///      DEPLOYED.md, both read back in the test named above.
    address internal constant DEPLOYED_PORTAL = 0x0F1C7Cb26D6cD36BD4189E41947658b39437587A;
    address internal constant DEPLOYED_TREASURY = 0x934DEA9Ab179De155db10519aA89a8C418C50705;

    /// @dev A block after the Portal's deploy at 18,298,472, and settled a few
    ///      thousand behind the head at the time of writing.
    ///
    ///      A SECOND FORK rather than a move of {ArcPoolFixture-FORK_BLOCK}.
    ///      That constant is shared by every fork suite in this repo, and moving
    ///      it re-prices every live pool all of them trade against - a change
    ///      with a much wider blast radius than the one fact it would buy here.
    uint256 internal constant DEPLOYED_PORTAL_BLOCK = 18_818_000;

    /*//////////////////////////////////////////////////////////////
                            THE LAUNCH ITSELF
    //////////////////////////////////////////////////////////////*/

    uint256 internal constant SUPPLY = 1_000_000_000e18;
    /// @dev The FDV the operator is planning: `wallets.mjs --plan-fdv 3000`.
    uint256 internal constant START_FDV = 3_000e6;
    uint256 internal constant BOND_FDV = 69_000e6;

    /// @dev Enough that the 5% buy tax clears the $10 swap-back trigger with
    ///      room. Re-derive it and you get `BelowSwapBackThreshold`, which reads
    ///      like a contract fault and is not one.
    uint256 internal constant OPENING_BUY_USDC6 = 400e6;

    /*//////////////////////////////////////////////////////////////
                          PRICING GAS IN DOLLARS
    //////////////////////////////////////////////////////////////*/

    /// @dev The price ArgusConstants' own cost note assumes, so the numbers this
    ///      file prints can be compared against the ones the source claims.
    ///      Arc's gas token IS USDC, so gas cost in dollars is just
    ///      `gas * price / 1e18` - there is no exchange rate to be wrong about,
    ///      which is the one thing that makes this exercise worth doing at all.
    uint256 internal constant GAS_PRICE_WEI = 25 gwei;

    /// @dev 21,000 for the transaction plus 4 non-zero calldata bytes at 16 gas
    ///      for a bare selector. `gasleft()` bracketing inside a test measures
    ///      only the CALL, so leaving this out makes every keeper look about
    ///      $0.0005 more profitable than it is.
    uint256 internal constant INTRINSIC_GAS = 21_000 + 4 * 16;

    ArgusPortal internal portal;

    address internal tokenImpl;
    address internal processorImpl;
    address internal trackerImpl;
    address internal lockerImpl;

    /// @dev The launcher, and only that. It signs, it owns the token's owner
    ///      functions, and no stream pays it. It used to receive the LOCKER's 90%
    ///      of LP fees, because the Portal handed the locker its own
    ///      `msg.sender`; audit finding L-7 moved that to {creatorWallet}.
    address internal creator;
    /// @dev Receives the creator's share of BOTH streams: the tax stream, and
    ///      since L-7 the locker's 90% of the LP fee quote leg. Deliberately a
    ///      different address from {creator}: the Portal treats "who signed it"
    ///      and "who is paid by it" as two roles, and collapsing them would hide
    ///      both a leg swap and L-7 itself.
    ///
    ///      ONE ADDRESS, TWO STREAMS, so every assertion on its balance below is
    ///      a delta bracketed around a single call and never an absolute. The
    ///      LP-fee tests are safe from the tax stream anyway - {ArgusTaxToken-_update}
    ///      has no auto-swap-back trigger, so nothing pays this wallet unless a
    ///      test calls `swapBack()` itself - but the bracket is what makes that
    ///      independence a property of the test rather than of the token.
    address internal creatorWallet;
    /// @dev Receives the 1% protocol fee AND the locker's 10%. Two streams, one
    ///      address, so every assertion on it is a tight delta around one call.
    address internal treasury;

    address internal alice;
    address internal whale;
    address internal keeper;
    address internal anyone;

    struct Launched {
        address token;
        address pool;
        address processor;
        address tracker;
        address locker;
        uint256 positionId;
        int24 tickStart;
        bool tokenIsToken0;
    }

    function setUp() public {
        setUpArcFork();

        tokenImpl = address(new ArgusTaxToken());
        processorImpl = address(new ArgusTaxProcessor());
        trackerImpl = address(new ArgusDividendTracker());
        lockerImpl = address(new ArgusFeeLocker());

        creator = makeAddr("creator");
        creatorWallet = makeAddr("creatorWallet");
        treasury = makeAddr("treasury");
        alice = makeAddr("alice");
        whale = makeAddr("whale");
        keeper = makeAddr("keeper");
        anyone = makeAddr("anyone");

        portal = new ArgusPortal(
            IUniswapV3Factory(Arc.V3_FACTORY),
            INonfungiblePositionManager(Arc.NPM),
            tokenImpl,
            processorImpl,
            trackerImpl,
            lockerImpl,
            treasury,
            ARK_FEE_BPS,
            LOCKER_TREASURY_BPS,
            DEV_BUY_MAX_BPS
        );
        vm.label(address(portal), "ArgusPortal");
    }

    /*//////////////////////////////////////////////////////////////
              0 - THE CONFIG THIS FILE CLAIMS TO BE MEASURING
    //////////////////////////////////////////////////////////////*/

    /// @dev THE ONE TEST HERE THAT READS THE REAL DEPLOYMENT.
    ///
    ///      Every other test measures the Portal {setUp} builds out of the
    ///      constants above, which makes all of them self-consistent about the
    ///      rates by construction - see the note on those constants for the
    ///      perturbation that shows it. This is what stops the file's premise
    ///      being a transcription exercise: it forks at a block where the
    ///      deployed Portal exists and reads its immutables back. If DEPLOYED.md
    ///      is wrong, or a second Portal is deployed and the address moves, this
    ///      is the test that fails, and every "to the wei" figure in this file is
    ///      then a figure about a Portal nobody is launching through.
    ///
    ///      A read at one block is a read at every later block: there is no
    ///      setter for any of the four, no owner, and no upgrade path.
    function test_theDeployedPortalCarriesTheRatesThisFileAssumes() public {
        // The premise, made falsifiable. At the block the rest of this file runs
        // on, the address DEPLOYED.md names is EMPTY - which is exactly why the
        // constants above are copied rather than read. If {ArcPoolFixture} ever
        // moves FORK_BLOCK past the deployment, this line fails and tells the
        // next reader to stop copying and start reading.
        assertEq(
            DEPLOYED_PORTAL.code.length,
            0,
            "the deployed Portal now has code at FORK_BLOCK: read its immutables rather than copying them"
        );

        // envString, not rpcUrl: the same accessor {ArcPoolFixture-setUpArcFork}
        // uses, so a working fork there is a working fork here.
        vm.createSelectFork(vm.envString("ARC_RPC_URL"), DEPLOYED_PORTAL_BLOCK);
        assertEq(block.chainid, Arc.CHAIN_ID, "the second fork is not Arc mainnet");
        assertGt(DEPLOYED_PORTAL.code.length, 0, "no contract at the address DEPLOYED.md names");

        ArgusPortal live = ArgusPortal(DEPLOYED_PORTAL);
        assertEq(uint256(live.argusFeeBps()), uint256(ARK_FEE_BPS), "the live Portal's protocol fee is not 1%");
        assertEq(
            uint256(live.lockerTreasuryBps()),
            uint256(LOCKER_TREASURY_BPS),
            "the live Portal's LP-fee cut is not 10%"
        );
        assertEq(
            uint256(live.devBuyMaxBps()), uint256(DEV_BUY_MAX_BPS), "the live Portal caps dev buys after all"
        );
        assertEq(
            live.treasury(), DEPLOYED_TREASURY, "the live Portal pays a treasury this file does not name"
        );
    }

    /*//////////////////////////////////////////////////////////////
        1 - SWAPBACK: DOES IT FIRE, AND IS THE BOUNTY WORTH ANYONE'S TIME
    //////////////////////////////////////////////////////////////*/

    function test_swapBackFiresAtTheThresholdAndPaysTheBounty_tokenIsToken0() public {
        _swapBackBountyEconomics(true);
    }

    function test_swapBackFiresAtTheThresholdAndPaysTheBounty_tokenIsToken1() public {
        _swapBackBountyEconomics(false);
    }

    struct Bounty {
        uint256 potTokens;
        uint256 thresholdTokens;
        uint256 proceeds;
        uint256 paid;
        uint256 gasUsed;
        uint256 costWei;
    }

    /// @dev THE QUESTION IS NOT "DOES IT PAY", IT IS "WOULD A STRANGER DO IT".
    ///
    ///      `swapBack()` is the only crank in this system that pays its caller,
    ///      and the entire "permissionless core, bot as convenience" claim in the
    ///      README rests on that payment being worth more than the gas. On Arc
    ///      the two are denominated in the SAME asset, so the comparison is a
    ///      subtraction with no exchange rate in it and the answer is exact.
    ///
    ///      Two things this measurement gets right that a back-of-envelope one
    ///      does not:
    ///
    ///        - The bounty is 0.5% of REALISED proceeds, not of the $10 trigger,
    ///          and it lands either side of $0.05. A slice priced at exactly $10
    ///          of spot fills for LESS than $10 after the pool's 1% fee and its
    ///          own impact. But nobody arrives at exactly the trigger - tax
    ///          accrues one whole trade at a time, so the pot OVERSHOOTS - and
    ///          {test_theBountyAtTheTriggerIsTheMarginalDecision} measures
    ///          $0.052100 on a pot that crossed $10 one $20 buy earlier. "$0.05"
    ///          is the scale of the thing, not a ceiling on it.
    ///        - `gasleft()` bracketing measures the CALL. A transaction also
    ///          costs 21,000 plus calldata before it reaches the first opcode,
    ///          and at these sizes that is a third of the bill.
    function _swapBackBountyEconomics(bool tokenIsToken0) internal {
        Launched memory l = _launch(tokenIsToken0, _operatorConfig());
        ArgusTaxToken tok = ArgusTaxToken(payable(l.token));

        // BEFORE the threshold: refused, and nothing moves. This is the trigger
        // working, not a fault, and it is the state every Argus token spends most
        // of its life in.
        assertEq(tok.accumulatedTax(), 0, "tax accrued before anyone traded");
        vm.expectRevert(ArgusErrors.BelowSwapBackThreshold.selector);
        vm.prank(keeper);
        tok.swapBack();

        _buy(l, alice, OPENING_BUY_USDC6);

        Bounty memory b;
        b.potTokens = tok.accumulatedTax();
        b.thresholdTokens = tok.swapBackThreshold();
        assertGe(b.potTokens, b.thresholdTokens, "the opening buy did not clear the $10 trigger");

        uint256 keeperBefore = keeper.balance;

        // `vm.prank` before the bracket: the cheat itself costs gas in this
        // frame and would otherwise be billed to the keeper.
        vm.prank(keeper);
        uint256 g0 = gasleft();
        b.proceeds = tok.swapBack();
        b.gasUsed = g0 - gasleft() + INTRINSIC_GAS;

        b.paid = keeper.balance - keeperBefore;
        b.costWei = b.gasUsed * GAS_PRICE_WEI;

        // The bounty is exactly 0.5% of proceeds. Asserted as an equality rather
        // than "the keeper was paid", because the whole economic argument is
        // about the size of the number, not its existence.
        assertEq(
            b.paid,
            (b.proceeds * ArgusConstants.SWAPBACK_BOUNTY_BPS) / ArgusConstants.BPS,
            "the bounty is not 0.5% of realised proceeds"
        );
        assertEq(tok.accumulatedTax(), 0, "the pot did not drain");
        assertEq(address(tok).balance, 0, "the token kept quote instead of forwarding it");

        // The number the operator asked for, and the one that decides whether a
        // third party ever cranks this token for free.
        console2.log("-- swapBack bounty economics, tokenIsToken0 =", tokenIsToken0);
        console2.log("   pot at trigger (tokens 18dp) ", b.potTokens);
        console2.log("   trigger        (tokens 18dp) ", b.thresholdTokens);
        console2.log("   proceeds       (usdc 1e-6)   ", ArgusUnits.toUsdc6(b.proceeds));
        console2.log("   bounty paid    (usdc 1e-6)   ", ArgusUnits.toUsdc6(b.paid));
        console2.log("   bounty paid    (wei native)  ", b.paid);
        console2.log("   gas used incl. intrinsic     ", b.gasUsed);
        console2.log("   gas cost at 25 gwei (1e-6)   ", ArgusUnits.toUsdc6(b.costWei));
        console2.log("   net to keeper       (1e-6)   ", ArgusUnits.toUsdc6(b.paid - b.costWei));
        console2.log("   bounty / gas x1000           ", (b.paid * 1000) / b.costWei);

        // The claim under test, made falsifiable. ArgusConstants asserts the
        // bounty is "$0.05 against $0.0063 of gas", i.e. ~8x. If a change to the
        // swap path ever pushes gas past the bounty, this is where it surfaces -
        // and at that moment nobody outside the project has a reason to crank
        // anything.
        assertGt(b.paid, b.costWei, "the swap-back bounty does not cover its own gas at 25 gwei");
    }

    /// @dev THE MARGINAL CASE, WHICH IS THE ONE THAT DECIDES IT.
    ///
    ///      The test above cranks a pot worth twice the trigger, because that is
    ///      what a $400 opening buy produces. But a keeper never faces that
    ///      choice: it faces the FIRST MOMENT the call is legal, when the pot has
    ///      only just crossed $10 and the bounty is at its smallest it will ever
    ///      be. If it is unprofitable anywhere it is unprofitable there, so that
    ///      is the number the "permissionless core, bot as convenience" claim
    ///      actually rests on. This walks the pot up in small buys until the
    ///      trigger is crossed and measures exactly that.
    ///
    ///      It also measures the SECOND swap-back, which is TWICE AS CHEAP, and
    ///      the reason is worth naming because it changes which number to quote.
    ///      The premium is ~176k gas, and the part of it that is certain is
    ///      MEASURED here rather than reasoned about: the test cranks once with
    ///      the three accounts that receive native for the first time already
    ///      created, rolls that back, and cranks again with them empty as they
    ///      really are. That single change accounts for 80,010 of the premium.
    ///      Those three are `creatorWallet`, `treasury`, and the keeper
    ///      collecting its first bounty, and it is a one-off per launch.
    ///
    ///      WHAT THE PREMIUM IS NOT is the four tax buckets warming up. An
    ///      earlier version of this note said it was, and it does not survive
    ///      reading {ArgusTaxProcessor-dispatch}: that function debits every
    ///      bucket back to ZERO at the end of every swap-back, so `creatorBucket`
    ///      and `treasuryBucket` go zero-to-non-zero on EVERY call and are not a
    ///      one-off at all - while at this allocation `burnBucket` and
    ///      `dividendBucket` are written zero-to-zero every call and never pay
    ///      the 20,000 either. The counter that genuinely warms once is
    ///      `totalReceivedNative18`. The remaining ~96k of the premium is cold
    ///      storage on first touch and is not decomposed here.
    ///
    ///      Quoting the first call as the running cost roughly doubles a
    ///      keeper's apparent bill.
    function test_theBountyAtTheTriggerIsTheMarginalDecision() public {
        Launched memory l = _launch(true, _operatorConfig());
        ArgusTaxToken tok = ArgusTaxToken(payable(l.token));

        // Walk up to the trigger in small steps so the pot lands just over it
        // rather than well past it. Bounded, because an unbounded loop would
        // hide a threshold that never becomes reachable.
        uint256 buys;
        while (tok.accumulatedTax() < tok.swapBackThreshold() && buys < 40) {
            _buy(l, alice, 20e6);
            ++buys;
        }
        assertLt(buys, 40, "the pot never reached the trigger in 40 buys of $20");

        // The same crank, with the three payout accounts PRE-CREATED, measured
        // and rolled back. Every other input to the two calls is identical by
        // construction, so the difference between this and `first` below is
        // account creation and nothing else.
        //
        // Snapshotting around a SUCCEEDING swap is safe. {ArcPoolFixture} warns
        // that a REVERTED frame does not undo the shim's un-journaled `vm.deal`,
        // and says in the same breath that snapshots DO capture balances.
        // Nothing in this block reverts.
        uint256 warmAccountsGas;
        {
            uint256 snap = vm.snapshotState();
            vm.deal(creatorWallet, 1);
            vm.deal(treasury, 1);
            vm.deal(keeper, 1);
            vm.prank(keeper);
            uint256 gw = gasleft();
            tok.swapBack();
            warmAccountsGas = gw - gasleft() + INTRINSIC_GAS;
            vm.revertToState(snap);
        }

        Bounty memory first;
        first.potTokens = tok.accumulatedTax();
        first.thresholdTokens = tok.swapBackThreshold();

        uint256 keeperBefore = keeper.balance;
        vm.prank(keeper);
        uint256 g0 = gasleft();
        first.proceeds = tok.swapBack();
        first.gasUsed = g0 - gasleft() + INTRINSIC_GAS;
        first.paid = keeper.balance - keeperBefore;
        first.costWei = first.gasUsed * GAS_PRICE_WEI;

        // Round two, with both destinations already funded.
        buys = 0;
        while (tok.accumulatedTax() < tok.swapBackThreshold() && buys < 40) {
            _buy(l, alice, 20e6);
            ++buys;
        }

        Bounty memory second;
        keeperBefore = keeper.balance;
        vm.prank(keeper);
        uint256 g1 = gasleft();
        second.proceeds = tok.swapBack();
        second.gasUsed = g1 - gasleft() + INTRINSIC_GAS;
        second.paid = keeper.balance - keeperBefore;
        second.costWei = second.gasUsed * GAS_PRICE_WEI;

        console2.log("-- the bounty at the trigger --");
        console2.log("   $20 buys to reach the trigger   ", buys);
        console2.log("   FIRST  proceeds (usdc 1e-6)     ", ArgusUnits.toUsdc6(first.proceeds));
        console2.log("   FIRST  bounty   (usdc 1e-6)     ", ArgusUnits.toUsdc6(first.paid));
        console2.log("   FIRST  gas incl. intrinsic      ", first.gasUsed);
        console2.log("   FIRST  gas cost (usdc 1e-6)     ", ArgusUnits.toUsdc6(first.costWei));
        console2.log("   FIRST  bounty/gas x1000         ", (first.paid * 1000) / first.costWei);
        console2.log("   SECOND proceeds (usdc 1e-6)     ", ArgusUnits.toUsdc6(second.proceeds));
        console2.log("   SECOND bounty   (usdc 1e-6)     ", ArgusUnits.toUsdc6(second.paid));
        console2.log("   SECOND gas incl. intrinsic      ", second.gasUsed);
        console2.log("   SECOND gas cost (usdc 1e-6)     ", ArgusUnits.toUsdc6(second.costWei));
        console2.log("   SECOND bounty/gas x1000         ", (second.paid * 1000) / second.costWei);
        console2.log("   FIRST  gas, payout accounts warm ", warmAccountsGas);
        console2.log("   saved by pre-creating those three", first.gasUsed - warmAccountsGas);

        // A FLOOR TAKEN FROM THE EVM, not a tolerance tuned until it passed. A
        // value-bearing CALL to an account that does not exist carries a fixed
        // 25,000 surcharge.
        //
        // TWO of them, not three, since the creator's slice started parking.
        // Parking is a storage write to `claimable`, not a call, so the creator's
        // wallet is never touched during a swap-back and never pays the
        // new-account surcharge - it pays it later, on their own claim, out of
        // their own gas. The saving fell from ~80,010 to the ~52,510 measured
        // here, and that drop IS the third surcharge no longer being paid by the
        // keeper.
        //
        // Worth stating because it cuts the other way from how parking usually
        // reads: it makes the crank cheaper for whoever funds it, on every single
        // sweep, for the life of the token.
        assertGe(
            first.gasUsed - warmAccountsGas,
            2 * 25_000,
            "pre-creating the two pushed payout accounts did not save the EVM's own new-account surcharge"
        );

        // Both must clear their own gas, or a quiet token has no keeper of any
        // kind and the tax pot only ever moves when the project pays for it.
        assertGt(first.paid, first.costWei, "the first swap-back at the trigger does not cover its gas");
        assertGt(
            second.paid, second.costWei, "a steady-state swap-back at the trigger does not cover its gas"
        );
        assertLt(
            second.gasUsed,
            first.gasUsed,
            "the second swap-back was not cheaper: the first call's cold writes are not a one-off after all"
        );
    }

    /*//////////////////////////////////////////////////////////////
        2 - DISPATCH: THE FOUR BUCKETS, AND THE DESTINATIONS, TO THE WEI
    //////////////////////////////////////////////////////////////*/

    function test_everyWeiAfterTheProtocolFeeReachesTheCreator_tokenIsToken0() public {
        _assertTaxSplitToTheWei(true);
    }

    function test_everyWeiAfterTheProtocolFeeReachesTheCreator_tokenIsToken1() public {
        _assertTaxSplitToTheWei(false);
    }

    /// @dev MEASURED ON THE DESTINATIONS, NOT ON THE BUCKETS, and here that is
    ///      forced rather than chosen: `swapBack()` calls `dispatch()` itself at
    ///      the end, so by the time a test could read `buckets()` they are
    ///      already empty. Asserting on an empty bucket would assert nothing.
    ///      {test_bucketArithmeticIsExactAtCreatorBps10000} covers the bucket
    ///      arithmetic directly, by paying the processor without going through a
    ///      swap at all.
    ///
    ///      THE INTAKE IS `address(this).balance`, NOT THE PROCEEDS.
    ///      {ArgusTaxToken-_swapBack} forwards the token's WHOLE balance after
    ///      paying the bounty, on purpose - there is no sweep function, so
    ///      native that arrived any other way would be stranded. On a launch
    ///      where nobody has donated, that is exactly `proceeds - bounty`, and
    ///      the assertions below only hold because of it. A donation to the
    ///      token address before a swap-back would make the creator's cut LARGER
    ///      than this arithmetic, not smaller.
    function _assertTaxSplitToTheWei(bool tokenIsToken0) internal {
        Launched memory l = _launch(tokenIsToken0, _operatorConfig());
        ArgusTaxToken tok = ArgusTaxToken(payable(l.token));
        ArgusTaxProcessor processor = ArgusTaxProcessor(payable(l.processor));

        assertEq(l.tracker, address(0), "a dividend tracker was deployed for a launch that pays none");

        _buy(l, alice, OPENING_BUY_USDC6);

        uint256 creatorWalletBefore = creatorWallet.balance;
        uint256 creatorClaimableBefore = processor.claimable(creatorWallet);
        uint256 treasuryBefore = treasury.balance;
        uint256 keeperBefore = keeper.balance;
        uint256 receivedBefore = processor.totalReceivedNative18();

        vm.prank(keeper);
        uint256 proceeds = tok.swapBack();

        uint256 bounty = (proceeds * ArgusConstants.SWAPBACK_BOUNTY_BPS) / ArgusConstants.BPS;
        uint256 intake = proceeds - bounty;
        uint256 expectedFee = (intake * ARK_FEE_BPS) / ArgusConstants.BPS;
        uint256 expectedCreator = intake - expectedFee;

        assertEq(keeper.balance - keeperBefore, bounty, "the keeper's bounty is not 0.5% of proceeds");
        assertEq(
            processor.totalReceivedNative18() - receivedBefore,
            intake,
            "the processor booked something other than proceeds-less-bounty"
        );

        // THE HEADLINE. At creatorBps 10000 with burn and dividends at zero,
        // `_intake` computes `dust = rest - rest - 0 - 0`, which is provably
        // zero, so there is no rounding residue anywhere and the two destination
        // deltas sum to the intake exactly.
        assertEq(
            treasury.balance - treasuryBefore, expectedFee, "the 1% protocol fee did not land at the treasury"
        );
        // The creator's leg PARKS rather than pushing, so the delta to measure is
        // on `claimable`, not on the wallet. The arithmetic being tested here -
        // that the split loses and invents nothing - is identical either way.
        assertEq(
            processor.claimable(creatorWallet) - creatorClaimableBefore,
            expectedCreator,
            "the creator's parked balance did not receive every wei after the protocol fee"
        );
        assertEq(
            creatorWallet.balance,
            creatorWalletBefore,
            "the creator's slice was pushed when it should have parked"
        );
        assertEq(
            (treasury.balance - treasuryBefore)
                + (processor.claimable(creatorWallet) - creatorClaimableBefore),
            intake,
            "the split lost or invented quote"
        );
        // Claim before summing. The conservation law being checked is over
        // DESTINATIONS, and the creator's destination is now their claim rather
        // than a push - so the sum is only meaningful once the parked slice has
        // been withdrawn. It doubles as proof the parked amount is reachable.
        processor.claim(creatorWallet);
        assertEq(
            (keeper.balance - keeperBefore) + (treasury.balance - treasuryBefore)
                + (creatorWallet.balance - creatorWalletBefore),
            proceeds,
            "bounty plus fee plus creator is not the whole of the proceeds"
        );

        // Nothing left behind: no bucket, no parked payout, no stray balance.
        _assertProcessorFullyDrained(processor);
        assertEq(processor.claimable(creatorWallet), 0, "the creator's share parked instead of paying");
        assertEq(processor.claimable(treasury), 0, "the protocol fee parked instead of paying");

        console2.log("-- tax split, tokenIsToken0 =", tokenIsToken0);
        console2.log("   proceeds       (usdc 1e-6) ", ArgusUnits.toUsdc6(proceeds));
        console2.log("   keeper bounty  (usdc 1e-6) ", ArgusUnits.toUsdc6(bounty));
        console2.log("   treasury 1%    (usdc 1e-6) ", ArgusUnits.toUsdc6(expectedFee));
        console2.log("   creator wallet (usdc 1e-6) ", ArgusUnits.toUsdc6(expectedCreator));
    }

    /// @dev The bucket arithmetic, read directly, with no swap in the way.
    ///
    ///      `processTax()` is unauthenticated and payable by design - see
    ///      {ArgusTaxProcessor-_intake}, which explains why an auth check there
    ///      would seal the token's tax pot shut - so a stranger paying the
    ///      processor exercises exactly the same code the token does. That is
    ///      the only way to observe all four buckets between an intake and a
    ///      dispatch, and it is why this test exists alongside the one above.
    ///
    ///      THE AMOUNT IS DELIBERATELY NOT A 1e12 MULTIPLE, which is why this
    ///      funds with a bare `vm.deal` instead of {ArcPoolFixture-fundNative18}.
    ///      That helper refuses anything unrepresentable in the 6dp view,
    ///      because an actor funded with a stray remainder breaks
    ///      `balance == balanceOf * 1e12` by construction and every later
    ///      assertion of THAT invariant would be testing the fixture's
    ///      sloppiness. Nothing here asserts that invariant on `anyone`; what is
    ///      being tested is the processor's arithmetic on a value with a
    ///      remainder in it, and such values are not hypothetical - the
    ///      swap-back bounty is `proceeds / 200`, which the runs above show
    ///      landing on 110,349,840,000,000,000 wei, itself not a 1e12 multiple.
    ///      The trailing `+ 1` makes the protocol fee's own division truncate,
    ///      and at `creatorBps = 10000` the truncated wei can only go one place.
    function test_bucketArithmeticIsExactAtCreatorBps10000() public {
        Launched memory l = _launch(true, _operatorConfig());
        ArgusTaxProcessor processor = ArgusTaxProcessor(payable(l.processor));

        uint256 amount = 21_959_668_320_000_000_001; // ~$21.96, with a stray wei
        vm.deal(anyone, amount);

        vm.prank(anyone);
        processor.processTax{value: amount}();

        (uint256 c, uint256 b, uint256 d, uint256 t) = processor.buckets();
        uint256 fee = (amount * ARK_FEE_BPS) / ArgusConstants.BPS;

        assertEq(t, fee, "the treasury bucket is not the 1% protocol fee");
        assertEq(c, amount - fee, "the creator bucket is not everything after the fee");
        // Where the truncated wei went. `fee` floors, so the remainder stays in
        // `rest`, and `rest` is the creator's whole share at this allocation.
        // Rounding at creatorBps 10000 therefore always favours the CREATOR,
        // never the treasury - the opposite of the three-way case below.
        assertEq(fee * 100, amount - 1, "the protocol fee did not truncate, so the stray wei proves nothing");
        assertEq(b, 0, "the burn bucket took a share of a launch that configured none");
        assertEq(d, 0, "the dividend bucket took a share of a launch that configured none");
        assertEq(c + b + d + t, amount, "the four buckets do not sum to what arrived");
        assertEq(processor.totalReceivedNative18(), amount, "the intake was booked wrong");

        uint256 creatorBefore = creatorWallet.balance;
        uint256 treasuryBefore = treasury.balance;

        vm.prank(anyone);
        processor.dispatch();

        // Parked, then claimed - both halves, because the bucket reaching
        // `claimable` and the creator being able to get it out are two different
        // claims and this test is the one place that proves the pair.
        assertEq(processor.claimable(creatorWallet), c, "the creator bucket did not reach `claimable`");
        processor.claim(creatorWallet);
        assertEq(creatorWallet.balance - creatorBefore, c, "the claim did not reach the wallet");
        assertEq(treasury.balance - treasuryBefore, t, "the treasury bucket did not reach the treasury");
        _assertProcessorFullyDrained(processor);

        // A second dispatch on empty buckets is a NO-OP, not a revert. Section 9
        // has a keeper calling this blind on a loop, and sweep.mjs reads the
        // absence of a `NothingToDispatch()` selector as the tell for this build.
        vm.prank(anyone);
        processor.dispatch();
        _assertProcessorFullyDrained(processor);
    }

    /// @dev THE CONTRAST THAT STOPS THE HEADLINE BEING MISREAD. Under a
    ///      three-way split the same `_intake` loses up to 2 wei to truncation,
    ///      and it goes to the TREASURY rather than to a share bucket, so a
    ///      creator who zeroed an allocation really does get exactly zero there.
    ///      Without this test, "the buckets split to the wei" reads as a
    ///      property of the contract instead of a property of one config.
    ///
    ///      This is also the only place in this file where the burn and dividend
    ///      buckets are ever non-zero. Note what that does NOT amount to:
    ///      {ArgusTaxProcessor-executeBurn} is reached by NO test in this file,
    ///      this one included, because this one stops at the buckets and never
    ///      calls `dispatch()`. Every other test runs the operator's config,
    ///      where `burnBps` is zero and the burn leg does not exist at all. So
    ///      the burn buyback - the one crank carrying a documented deadlock in
    ///      its own NatSpec - is entirely uncovered here, which is worth knowing
    ///      before trusting a sweep decision that simulates it.
    function test_dustFromAThreeWaySplitLandsOnTheTreasury() public {
        TaxConfig memory cfg = _operatorConfig();
        cfg.creatorBps = 3_333;
        cfg.burnBps = 3_333;
        cfg.dividendBps = 3_334;

        Launched memory l = _launch(true, cfg);
        ArgusTaxProcessor processor = ArgusTaxProcessor(payable(l.processor));
        assertTrue(l.tracker != address(0), "dividendBps > 0 and no tracker was deployed");

        // Same amount, same reason for the bare `vm.deal` - see the note on
        // {test_bucketArithmeticIsExactAtCreatorBps10000}.
        uint256 amount = 21_959_668_320_000_000_001;
        vm.deal(anyone, amount);
        vm.prank(anyone);
        processor.processTax{value: amount}();

        uint256 fee = (amount * ARK_FEE_BPS) / ArgusConstants.BPS;
        uint256 rest = amount - fee;
        uint256 expectedCreator = (rest * cfg.creatorBps) / ArgusConstants.BPS;
        uint256 expectedBurn = (rest * cfg.burnBps) / ArgusConstants.BPS;
        uint256 expectedDividend = (rest * cfg.dividendBps) / ArgusConstants.BPS;
        uint256 dust = rest - expectedCreator - expectedBurn - expectedDividend;

        (uint256 c, uint256 b, uint256 d, uint256 t) = processor.buckets();
        assertEq(c, expectedCreator, "creator bucket");
        assertEq(b, expectedBurn, "burn bucket");
        assertEq(d, expectedDividend, "dividend bucket");
        assertEq(t, fee + dust, "the dust did not go to the treasury bucket");
        assertEq(c + b + d + t, amount, "the four buckets do not sum to what arrived");
        assertGt(dust, 0, "this amount produced no dust, so the test proves nothing");
        assertLe(dust, 2, "more than 2 wei of dust from three truncating divisions");
    }

    /*//////////////////////////////////////////////////////////////
              3 - COLLECT: LP FEES SPLIT 10% TREASURY / 90% CREATOR
    //////////////////////////////////////////////////////////////*/

    function test_lpFeesSplitTenNinety_tokenIsToken0() public {
        _assertLockerSplit(true);
    }

    function test_lpFeesSplitTenNinety_tokenIsToken1() public {
        _assertLockerSplit(false);
    }

    /// @dev BOTH LEGS ASSERTED, and the split recomputed here rather than read
    ///      off an event.
    ///
    ///      The two legs carry different SCALES - 6dp on the quote because it is
    ///      a raw `0x3600` amount, 18dp on the token because it is the launched
    ///      ERC-20's own - so reading them the wrong way round is a factor of
    ///      1e12 and would still look like a plausible number. Which is which
    ///      comes from `quoteIsToken0()`, never from an assumption.
    ///
    ///      `lockerTreasuryBps = 1000` is asymmetric, which matters: an even
    ///      split would make a treasury/creator swap in
    ///      {ArgusFeeLocker-_splitQuote} invisible. Rounding in that function can
    ///      only ever favour the CREATOR, because the creator's half is computed
    ///      as the remainder.
    /// @dev A struct rather than a dozen locals because this frame is
    ///      stack-too-deep on 0.8.24 without via-IR otherwise - the same wall
    ///      {ArgusPortal-launch} and {ArgusPortalLifecycleTest} both hit.
    struct Harvest {
        uint256 treasuryBefore;
        /// @dev The PAYEE's balance, which is `p.tax.creatorWallet` since audit
        ///      finding L-7 and was the launcher's before it.
        uint256 creatorWalletBefore;
        /// @dev The LAUNCHER's, carried only so the split can assert it did not
        ///      move. A getter check on `locker.creator()` would still pass if
        ///      somebody reintroduced the old behaviour spelled `tx.origin`;
        ///      this is where the money actually has to not be.
        uint256 launcherBefore;
        uint256 deadBefore;
        uint256 quoteUsdc6;
        uint256 tokenFees18;
        uint256 expectedTreasury;
        uint256 expectedCreator;
        uint256 gasUsed;
    }

    function _assertLockerSplit(bool tokenIsToken0) internal {
        Launched memory l = _launch(tokenIsToken0, _operatorConfig());
        ArgusFeeLocker locker = ArgusFeeLocker(payable(l.locker));

        // Trade both ways so the position earns on BOTH legs: quote from the
        // buys, token from the sells. One-sided fees would only test half of the
        // split.
        _buy(l, alice, OPENING_BUY_USDC6);
        _sellFraction(l, alice, 3);

        assertEq(address(locker).balance, 0, "the locker held quote before collecting any");
        assertEq(IERC20(l.token).balanceOf(l.locker), 0, "the locker held tokens before collecting any");

        Harvest memory h;
        h.treasuryBefore = treasury.balance;
        h.creatorWalletBefore = creatorWallet.balance;
        h.launcherBefore = creator.balance;
        h.deadBefore = IERC20(l.token).balanceOf(ArgusConstants.DEAD);

        {
            vm.prank(anyone);
            uint256 g0 = gasleft();
            (uint256 amount0, uint256 amount1) = locker.collect();
            h.gasUsed = g0 - gasleft() + INTRINSIC_GAS;

            bool quoteIs0 = locker.quoteIsToken0();
            assertEq(quoteIs0, !tokenIsToken0, "the locker has the fee legs the wrong way round");
            h.quoteUsdc6 = quoteIs0 ? amount0 : amount1;
            h.tokenFees18 = quoteIs0 ? amount1 : amount0;
        }

        assertGt(h.quoteUsdc6, 0, "the position earned no quote-side fees from the buys");
        assertGt(h.tokenFees18, 0, "the position earned no token-side fees from the sells");

        h.expectedTreasury = ArgusUnits.toNative18((h.quoteUsdc6 * LOCKER_TREASURY_BPS) / ArgusConstants.BPS);
        h.expectedCreator = ArgusUnits.toNative18(h.quoteUsdc6) - h.expectedTreasury;

        // THE 90% IS THE CONFIGURED WALLET'S, NOT THE SIGNER'S - audit finding
        // L-7. `locker.creator` comes from `p.tax.creatorWallet` and no longer
        // from the Portal's `msg.sender`, so a launch sent by a batcher pays the
        // creator rather than the batcher. The launcher's balance is asserted
        // unchanged alongside it: with the two addresses distinct, "who got the
        // money" and "who did not" are two separate facts and this file exists
        // to keep them separate.
        assertEq(treasury.balance - h.treasuryBefore, h.expectedTreasury, "the treasury's 10% is wrong");
        assertEq(
            creatorWallet.balance - h.creatorWalletBefore, h.expectedCreator, "the creator's 90% is wrong"
        );
        assertEq(creator.balance, h.launcherBefore, "the 90% went to the launcher instead of the wallet");
        assertEq(
            (treasury.balance - h.treasuryBefore) + (creatorWallet.balance - h.creatorWalletBefore),
            ArgusUnits.toNative18(h.quoteUsdc6),
            "the split lost or invented quote"
        );
        assertEq(address(locker).balance, 0, "the locker kept quote it had already split");
        assertEq(locker.claimableNative18(treasury), 0, "the treasury's push parked instead of paying");
        assertEq(locker.claimableNative18(creatorWallet), 0, "the creator's push parked instead of paying");
        assertEq(locker.claimableNative18(creator), 0, "the locker parked anything at all for the launcher");

        // The token leg is burned, not paid. Nobody has an honest claim on it.
        assertEq(
            IERC20(l.token).balanceOf(ArgusConstants.DEAD) - h.deadBefore,
            h.tokenFees18,
            "the token leg was not burned"
        );
        assertEq(IERC20(l.token).balanceOf(l.locker), 0, "the locker kept token fees");

        // `collect()` on an empty position SUCCEEDS. Keepers call it
        // speculatively and sweep.mjs simulates it every pass; a revert on
        // "nothing to do" would turn that into a failed transaction.
        vm.prank(anyone);
        (uint256 a0, uint256 a1) = locker.collect();
        assertEq(a0 + a1, 0, "the position paid fees twice for the same trades");

        console2.log("-- locker collect, tokenIsToken0 =", tokenIsToken0);
        console2.log("   quote fees   (usdc 1e-6)  ", h.quoteUsdc6);
        console2.log("   treasury 10% (usdc 1e-6)  ", ArgusUnits.toUsdc6(h.expectedTreasury));
        console2.log("   creator  90% (usdc 1e-6)  ", ArgusUnits.toUsdc6(h.expectedCreator));
        console2.log("   token leg burned (18dp)   ", h.tokenFees18);
        console2.log("   gas incl. intrinsic       ", h.gasUsed);
        console2.log("   gas cost at 25 gwei (1e-6)", ArgusUnits.toUsdc6(h.gasUsed * GAS_PRICE_WEI));
    }

    /*//////////////////////////////////////////////////////////////
                 4 - A FAILED PUSH PARKS, AND CLAIM RECOVERS IT
    //////////////////////////////////////////////////////////////*/

    /// @dev THE PROPERTY: one destination that cannot receive must not be able
    ///      to revert the whole distribution. If it could, anybody who could
    ///      make one payout fail would seal the tax pot shut permanently - there
    ///      is no owner function on any of these contracts to unstick it.
    ///
    ///      `creatorWallet` is fixed at `initialize` with no setter, which is the
    ///      immutability promise and stays. So the failure is induced by etching
    ///      {NativeRejector}'s runtime code onto the address rather than by
    ///      pointing the launch at a different one. Same observable behaviour to
    ///      the processor, and it can be undone in one line so `claim()` has
    ///      somewhere to pay.
    ///
    ///      HOW FAR THIS REACHES. {NativeRejector} refuses for its own reasons.
    ///      The production motivation is Arc's blocklist on native sends, which
    ///      is enforced at the NODE, below the EVM, and cannot be emulated here
    ///      at all - see the table at the head of {ArcPoolFixture}. So this
    ///      proves the parking and recovery MACHINERY, and nothing about whether
    ///      a blocklisted treasury really lands in it.
    function test_aFailedCreatorPushParksAndClaimRecoversIt() public {
        Launched memory l = _launch(true, _operatorConfig());
        ArgusTaxToken tok = ArgusTaxToken(payable(l.token));
        ArgusTaxProcessor processor = ArgusTaxProcessor(payable(l.processor));

        _buy(l, alice, OPENING_BUY_USDC6);

        // The creator wallet stops being able to receive, between earning and
        // being paid.
        vm.etch(creatorWallet, address(new NativeRejector()).code);

        uint256 treasuryBefore = treasury.balance;

        vm.prank(keeper);
        uint256 proceeds = tok.swapBack();

        uint256 intake = proceeds - (proceeds * ArgusConstants.SWAPBACK_BOUNTY_BPS) / ArgusConstants.BPS;
        uint256 expectedFee = (intake * ARK_FEE_BPS) / ArgusConstants.BPS;
        uint256 expectedCreator = intake - expectedFee;

        // The swap-back did NOT revert, and the leg that could be paid was paid.
        assertEq(
            treasury.balance - treasuryBefore, expectedFee, "a failing creator push blocked the treasury"
        );
        assertEq(creatorWallet.balance, 0, "the rejector accepted native");

        // The amount parked rather than vanishing or reverting.
        assertEq(processor.claimable(creatorWallet), expectedCreator, "the failed push did not park");
        assertEq(processor.totalClaimable(), expectedCreator, "totalClaimable did not move with it");
        assertEq(
            address(processor).balance, expectedCreator, "the processor is not holding the parked amount"
        );
        assertEq(processor.untrackedNative18(), 0, "the parked amount reads as untracked");

        // The bucket was DEBITED, not restored. That is the deliberate
        // asymmetry: a `_push` that fails moves the money into `claimable`, so
        // re-running dispatch must not pay it twice.
        (uint256 c,,, uint256 t) = processor.buckets();
        assertEq(c, 0, "the creator bucket was restored as well as parked: double credit");
        assertEq(t, 0, "the treasury bucket did not drain");

        vm.prank(anyone);
        processor.dispatch();
        assertEq(
            processor.claimable(creatorWallet), expectedCreator, "a second dispatch re-parked the amount"
        );

        // Recovery. The wallet becomes payable again and ANYBODY may push the
        // claim through - it pays `account`, not `msg.sender`, and forwards all
        // gas, so a contract wallet too expensive for the 30k stipend still gets
        // paid here.
        vm.etch(creatorWallet, "");

        vm.prank(anyone);
        uint256 claimed = processor.claim(creatorWallet);

        assertEq(claimed, expectedCreator, "claim returned the wrong amount");
        assertEq(creatorWallet.balance, expectedCreator, "the creator was not made whole");
        assertEq(processor.claimable(creatorWallet), 0, "the entitlement survived being paid");
        _assertProcessorFullyDrained(processor);

        vm.expectRevert(ArgusTaxProcessor.NothingToClaim.selector);
        vm.prank(anyone);
        processor.claim(creatorWallet);
    }

    /// @dev The same property on the OTHER contract that has one. The locker's
    ///      `claim()` is self-service - it pays `msg.sender` and nobody else -
    ///      where the processor's pays a named account. Two different shapes for
    ///      the same idea, and both are on the critical path for the LP fee
    ///      stream, so both are exercised.
    ///
    ///      Note the stipends differ: {ArgusFeeLocker} forwards 100,000 gas on a
    ///      push, {ArgusTaxProcessor} forwards 30,000. A contract wallet can
    ///      therefore be paid by one and parked by the other, which is worth
    ///      knowing before assuming a payout that worked once will work
    ///      everywhere.
    function test_aFailedLpFeePushParksAndTheOwnerClaimsIt() public {
        Launched memory l = _launch(true, _operatorConfig());
        ArgusFeeLocker locker = ArgusFeeLocker(payable(l.locker));

        _buy(l, alice, OPENING_BUY_USDC6);
        _sellFraction(l, alice, 3);

        // `creatorWallet`, BECAUSE THAT IS WHO THE LOCKER PAYS. This etched the
        // LAUNCHER until audit finding L-7, on the reasoning that the locker's
        // `creator` was the Portal's `msg.sender` and `creatorWallet` was the
        // tax stream's alone. That reasoning was the bug: the Portal now passes
        // `p.tax.creatorWallet` to `initialize`, so the launcher has no role in
        // this stream at all and etching it would make the collect succeed
        // cleanly, park nothing, and leave every assertion below testing an
        // empty mapping. The rejector has to sit on the payee or the test is
        // vacuous.
        //
        // Safe for the tax stream too, which shares this address: nothing here
        // calls `swapBack()`, and {ArgusTaxToken-_update} never triggers one on
        // its own, so the only push aimed at this wallet is the locker's.
        vm.etch(creatorWallet, address(new NativeRejector()).code);

        uint256 treasuryBefore = treasury.balance;

        vm.prank(anyone);
        (uint256 amount0, uint256 amount1) = locker.collect();

        uint256 quoteUsdc6 = locker.quoteIsToken0() ? amount0 : amount1;
        uint256 expectedTreasury = ArgusUnits.toNative18((quoteUsdc6 * LOCKER_TREASURY_BPS) / ArgusConstants.BPS);
        uint256 expectedCreator = ArgusUnits.toNative18(quoteUsdc6) - expectedTreasury;

        assertEq(
            treasury.balance - treasuryBefore, expectedTreasury, "a failing creator push blocked the treasury"
        );
        assertEq(locker.claimableNative18(creatorWallet), expectedCreator, "the failed push did not park");
        assertEq(
            locker.claimableNative18(creator), 0, "the locker parked the launcher's share, not the payee's"
        );
        assertEq(address(locker).balance, expectedCreator, "the locker is not holding the parked amount");

        vm.etch(creatorWallet, "");

        // Self-service, so the claim is pranked as the PAYEE. Pranking the
        // launcher here would revert `NothingToClaim` - which is itself the
        // shape of the finding, and is asserted as such at the end.
        uint256 creatorWalletBefore = creatorWallet.balance;
        vm.prank(creatorWallet);
        uint256 claimed = locker.claim();

        assertEq(claimed, expectedCreator, "claim returned the wrong amount");
        assertEq(
            creatorWallet.balance - creatorWalletBefore, expectedCreator, "the creator was not made whole"
        );
        assertEq(locker.claimableNative18(creatorWallet), 0, "the entitlement survived being paid");
        assertEq(address(locker).balance, 0, "the locker kept quote after everything was claimed");

        // Self-service means exactly that: a stranger cannot pull it. THE
        // LAUNCHER IS ONE OF THE STRANGERS, and that is the discriminating
        // assertion here rather than a flourish - before L-7 the launcher was
        // the locker's `creator` and this exact call would have paid it.
        vm.expectRevert(ArgusFeeLocker.NothingToClaim.selector);
        vm.prank(anyone);
        locker.claim();

        vm.expectRevert(ArgusFeeLocker.NothingToClaim.selector);
        vm.prank(creator);
        locker.claim();
    }

    /*//////////////////////////////////////////////////////////////
                 5 - A MONTH IN WHICH NOBODY CRANKS ANYTHING
    //////////////////////////////////////////////////////////////*/

    struct Month {
        uint256 volumeUsdc6;
        uint256 potTokens;
        uint256 potValueUsdc6;
        uint256 thresholdTokens;
        uint256 capTokens;
        uint256 pendingQuoteUsdc6;
        uint256 pendingTokens18;
        uint256 calls;
        uint256 recovered;
    }

    /// @dev THE QUESTION THE OPERATOR ACTUALLY ASKED. DEPLOYED.md's outstanding
    ///      item 2 says it plainly: nothing is cranking, and until something
    ///      does, "tax accrues as tokens inside each token and LP fees accrue
    ///      inside the position: nothing is lost, nothing is paid, and from
    ///      outside it looks like a plain token." This test is that sentence
    ///      made falsifiable.
    ///
    ///      Thirty days of small trades, no keeper, then one crank. What has to
    ///      be established is not that the money is there - it obviously is -
    ///      but that a MONTH of accrual does not put the pot into a state the
    ///      first crank cannot get it out of. There is a real mechanism by which
    ///      it could: `_sellAccumulated` sizes each slice against
    ///      {ArgusConstants-MAX_PRICE_IMPACT_BPS} of the pool's in-range reserve,
    ///      so a pot that outgrows that cap cannot be sold in one call. What the
    ///      cap does NOT do is revert - it sells `min(pot, cap)` - so an
    ///      oversized pot drains over several calls instead of none. That is the
    ///      difference between "slow" and "stranded", and it is the finding.
    ///
    ///      The other half is what an outside observer sees. Nothing in this
    ///      system emits anything while it waits, `accumulatedTax()` is just
    ///      `balanceOf(token)` and no UI in ark-web reads it, so a month of
    ///      unclaimed revenue is invisible unless someone goes looking.
    function test_aMonthWithNobodyCranking() public {
        Launched memory l = _launch(true, _operatorConfig());
        ArgusTaxToken tok = ArgusTaxToken(payable(l.token));
        ArgusTaxProcessor processor = ArgusTaxProcessor(payable(l.processor));
        ArgusFeeLocker locker = ArgusFeeLocker(payable(l.locker));

        Month memory m;

        // Thirty days. Each day a buyer arrives, and every third day one of them
        // takes some profit. Deliberately buy-heavy: a sell-heavy month walks
        // the price back to `tickStart`, which is a different failure and gets
        // its own test below.
        for (uint256 day = 1; day <= 30; ++day) {
            vm.warp(block.timestamp + 1 days);
            vm.roll(block.number + 7_200);

            address buyer = address(uint160(uint256(keccak256(abi.encode("shadow.buyer", day)))));
            _buy(l, buyer, 40e6);
            m.volumeUsdc6 += 40e6;

            if (day % 3 == 0) {
                _sellFraction(l, buyer, 4);
            }

            // The point of the exercise: NOBODY CRANKS. No swapBack, no
            // dispatch, no collect, for the whole month.
            assertEq(creatorWallet.balance, 0, "somebody paid the creator during the no-keeper month");
            assertEq(treasury.balance, 0, "somebody paid the treasury during the no-keeper month");
        }

        // ---- what is sitting there, unclaimed ----

        m.potTokens = tok.accumulatedTax();
        m.thresholdTokens = tok.swapBackThreshold();
        {
            (uint160 sqrtPriceX96,,,,,,) = IUniswapV3Pool(l.pool).slot0();
            m.potValueUsdc6 = _spotQuoteUsdc6(m.potTokens, sqrtPriceX96, l.tokenIsToken0);
            m.capTokens = _safeSellCap(sqrtPriceX96, IUniswapV3Pool(l.pool).liquidity(), l.tokenIsToken0);
        }

        // The LP fees, read the only honest way: by simulating the collect and
        // rolling it back. `positions()` fee-growth arithmetic is easy to get
        // wrong and the position manager will just tell us.
        {
            uint256 snap = vm.snapshotState();
            vm.prank(anyone);
            (uint256 a0, uint256 a1) = locker.collect();
            bool quoteIs0 = locker.quoteIsToken0();
            m.pendingQuoteUsdc6 = quoteIs0 ? a0 : a1;
            m.pendingTokens18 = quoteIs0 ? a1 : a0;
            vm.revertToState(snap);
        }

        assertGt(m.potTokens, 0, "a month of trading accrued no tax");
        assertGt(m.pendingQuoteUsdc6, 0, "a month of trading earned the position no quote fees");

        // Nothing has been paid to anybody, and nothing is parked either. This
        // is the state DEPLOYED.md describes.
        assertEq(creatorWallet.balance, 0, "the creator was paid without a crank");
        assertEq(treasury.balance, 0, "the treasury was paid without a crank");
        assertEq(address(processor).balance, 0, "the processor holds quote before any swap-back");
        assertEq(processor.totalReceivedNative18(), 0, "the processor booked income without a crank");
        assertEq(processor.totalClaimable(), 0, "something parked without a crank");

        console2.log("-- 30 days, nobody cranking --");
        console2.log("   volume traded      (usdc 1e-6) ", m.volumeUsdc6);
        console2.log("   tax pot            (tokens 18dp)", m.potTokens);
        console2.log("   tax pot at spot    (usdc 1e-6) ", m.potValueUsdc6);
        console2.log("   swap-back trigger  (tokens 18dp)", m.thresholdTokens);
        console2.log("   one-slice sell cap (tokens 18dp)", m.capTokens);
        console2.log("   LP fees pending    (usdc 1e-6) ", m.pendingQuoteUsdc6);
        console2.log("   LP token leg pending (18dp)    ", m.pendingTokens18);

        // ---- and now somebody finally cranks ----

        // The recoverability claim, tested by doing it rather than by reasoning
        // about it: keep calling until the pot is back under the trigger, and
        // count the calls. The loop is bounded, because an unbounded one would
        // hide exactly the failure this test is looking for.
        while (tok.accumulatedTax() >= tok.swapBackThreshold() && m.calls < 20) {
            vm.prank(keeper);
            m.recovered += tok.swapBack();
            ++m.calls;
        }

        assertGt(m.calls, 0, "the month's accrual never reached the trigger");
        assertLt(m.calls, 20, "a month of accrual could not be drained in 20 calls");
        assertLt(tok.accumulatedTax(), tok.swapBackThreshold(), "the pot is still above the trigger");

        // The whole month's revenue reached its destinations, in one pass. The
        // creator's share parked across every sweep in the month; one claim
        // collects the lot, which is exactly the behaviour the claim card is
        // built on - a month of accrual, withdrawn in a single transaction.
        assertGt(processor.claimable(creatorWallet), 0, "the creator's month never parked");
        processor.claim(creatorWallet);
        assertGt(creatorWallet.balance, 0, "the creator was never paid");
        assertGt(treasury.balance, 0, "the treasury was never paid");
        assertEq(
            creatorWallet.balance + treasury.balance + keeper.balance,
            m.recovered,
            "the month's proceeds did not all reach a destination"
        );
        _assertProcessorFullyDrained(processor);

        console2.log("   swapBack calls to drain it     ", m.calls);
        console2.log("   recovered          (usdc 1e-6) ", ArgusUnits.toUsdc6(m.recovered));
        console2.log("   to creator wallet  (usdc 1e-6) ", ArgusUnits.toUsdc6(creatorWallet.balance));
        console2.log("   to treasury        (usdc 1e-6) ", ArgusUnits.toUsdc6(treasury.balance));
        console2.log("   to keeper (bounty) (usdc 1e-6) ", ArgusUnits.toUsdc6(keeper.balance));

        // And the LP side is equally unhurried: a month of pending fees collects
        // in one call, and the split is the same 10/90 it would have been on day
        // one. Fees do not expire in a v3 position; waiting costs time, nothing
        // else.
        // DELTAS, AND THEY HAVE TO BE. `creatorWallet` is already holding the
        // month's TAX revenue by this point - it was paid by the swapBack loop
        // twenty lines up - and since audit finding L-7 it is the locker's payee
        // as well. Bracketing tightly around this one `collect()` is what keeps
        // the two streams apart; the absolute conservation check above, which
        // sums this wallet with the treasury and the keeper, is deliberately
        // taken BEFORE the collect for the same reason and must stay there.
        uint256 treasuryBefore = treasury.balance;
        uint256 creatorWalletBefore = creatorWallet.balance;
        uint256 launcherBefore = creator.balance;
        vm.prank(anyone);
        (uint256 c0, uint256 c1) = locker.collect();
        uint256 quoteUsdc6 = locker.quoteIsToken0() ? c0 : c1;
        assertGe(quoteUsdc6, m.pendingQuoteUsdc6, "the pending fees shrank while nobody collected");
        assertEq(
            (treasury.balance - treasuryBefore) + (creatorWallet.balance - creatorWalletBefore),
            ArgusUnits.toNative18(quoteUsdc6),
            "a month of pending fees did not split cleanly"
        );
        assertEq(creator.balance, launcherBefore, "a month of LP fees paid the launcher");
    }

    /*//////////////////////////////////////////////////////////////
             6 - THE ONE STATE THAT LOOKS LIKE IT CANNOT RECOVER
    //////////////////////////////////////////////////////////////*/

    /// @dev THE ANSWER TO "IS THERE ANY STATE IT CANNOT RECOVER FROM", and it is
    ///      not the one the tooling expects.
    ///
    ///      THE STATE EVERYONE IS AFRAID OF. The curve is ONE position anchored
    ///      at `tickStart`. In the reversed ordering it is
    ///      `[MIN_USABLE_TICK, tickStart]`, and Uniswap counts a position as
    ///      in-range only while `tickLower <= tick < tickUpper`, so at exactly
    ///      `tickStart` the position is OUT of range and `pool.liquidity()` reads
    ///      ZERO. With zero in-range liquidity {ArgusTaxToken-_safeSellCap} returns
    ///      zero, the slice is zero, and `swapBack()` reverts
    ///      `NothingToSwapBack` for EVERY slice size - which is why the sized
    ///      overload cannot rescue it either. sweep.mjs treats this as
    ///      AUDIT-MAINNET.md finding 5 and classifies it BLOCKED/protocol.
    ///
    ///      THE FINDING: THAT STATE AND A NON-EMPTY TAX POT CANNOT COEXIST, and
    ///      the reason is conservation. `pool.liquidity()` falls to zero only
    ///      when the tick is back at `tickStart`, and the tick is back at
    ///      `tickStart` only when the position's token reserve is back to the
    ///      whole supply. Every token the tax pot holds is a token the pool does
    ///      NOT hold, so a non-empty pot is exactly the gap that keeps the tick
    ///      inside the range. And it cannot be closed even by draining the pot:
    ///      every swap leaves 1% of its input in the pool as FEES rather than in
    ///      the position, so each round trip loses ground permanently. The pool
    ///      can approach `tickStart` and never reach it.
    ///
    ///      This test drives the most extreme sell-out the token's own mechanics
    ///      allow - a buy, a swap-back that returns the whole pot to the pool,
    ///      then a LITERAL max-sell - and measures how far short it lands. Then
    ///      it cranks anyway, to show the pot at that extreme is still sellable.
    ///
    ///      The word "most" is load-bearing and was earned the hard way: this
    ///      used to sell 95% and leave a sliver, which kept the sell surcharge
    ///      alive and parked 5% of the seller's balance in the tax pot instead
    ///      of returning it to the pool. That version landed 133 ticks short.
    ///      The real extreme lands 24. Anything that holds tokens back from the
    ///      pool flatters this measurement, and it flatters it by a factor of
    ///      five and a half. See {_sellAll}.
    ///
    ///      WHAT IS NOT PROVEN, and there are two of them.
    ///
    ///      FIRST, that the stall is unreachable by ANY route. It is reachable
    ///      by construction - anyone holding tokens can send them straight to
    ///      the token address, where `accumulatedTax()` (which is just
    ///      `balanceOf(token)`) counts them as tax, and a mis-send is not rare.
    ///      It would still take that donation landing while the tick is at
    ///      `tickStart`, which the paragraph above says trading cannot produce.
    ///      What this file establishes is that ORDINARY TRADING does not get
    ///      there; it does not establish that nothing does. Constructing it
    ///      would mean fabricating a token balance, which would prove the
    ///      fixture works and nothing else.
    ///
    ///      SECOND, and this is the bigger gap: zero in-range liquidity is only
    ///      ONE of the two ways a swap-back can refuse forever. The other is a
    ///      CAP-SIZED slice that still misses the 85% floor, which
    ///      {ArgusTaxToken-_sellAccumulated} names in its own comments - the cap
    ///      comes off `pool.liquidity()`, which is IN-RANGE liquidity only, so a
    ///      third-party concentrated position sitting on the current tick makes
    ///      the pool look deeper than it is a few ticks away, and the automatic
    ///      slice can be too large there. Nothing in this file exercises it,
    ///      because inducing it means minting a foreign position to shape the
    ///      book rather than trading. It is also the case with a designed way
    ///      out - `swapBack(maxTokens, minOut)`, sized by a caller who can see
    ///      the book - so read "no state it cannot recover from" as a statement
    ///      about the NO-ARG path, not about the contract.
    function test_ordinaryTradingCannotReachTheZeroLiquidityStall() public {
        Launched memory l = _launch(false, _operatorConfig()); // the reversed ordering
        ArgusTaxToken tok = ArgusTaxToken(payable(l.token));

        // THE ONE ZERO-LIQUIDITY WINDOW THIS LAUNCH SHAPE HAS, and it is the
        // opening one. Surprising and worth stating: in the reversed ordering
        // the pool is initialized AT its position's upper bound, so it reports
        // no in-range liquidity until the first buy crosses into the range. A
        // buy still works - the swap crosses `tickStart` downward and picks the
        // position up on the way - which is why no launch has ever noticed.
        assertEq(IUniswapV3Pool(l.pool).liquidity(), 0, "the reversed pair opened with in-range liquidity");

        // In that window the pot is empty, so the refusal is the THRESHOLD, not
        // the liquidity. Nothing is stranded, because there is nothing there.
        assertEq(tok.accumulatedTax(), 0, "tax existed before anyone traded");
        vm.expectRevert(ArgusErrors.BelowSwapBackThreshold.selector);
        vm.prank(keeper);
        tok.swapBack();

        _buy(l, alice, OPENING_BUY_USDC6);
        assertGt(IUniswapV3Pool(l.pool).liquidity(), 0, "a buy did not bring the position into range");

        // Give the pool back everything the tax took, so the sell-out below is
        // the most complete one available. Without this the pot alone guarantees
        // the shortfall and the test would be proving its own set-up.
        vm.prank(keeper);
        tok.swapBack();
        assertEq(tok.accumulatedTax(), 0, "the pot did not drain before the sell-out");

        // A literal max-sell, which is the extreme precisely BECAUSE it pays no
        // surcharge: the charge is levied on the seller's REMAINING balance and
        // a max-sell leaves none, so every token the seller holds goes back to
        // the pool instead of 5% of them stopping in the tax pot on the way.
        // {_sellAll} records what the weaker version cost this measurement.
        _sellAll(l, alice);

        (, int24 tick,,,,,) = IUniswapV3Pool(l.pool).slot0();
        assertLt(tick, l.tickStart, "the tick reached tickStart: the conservation argument is wrong");
        assertGt(
            IUniswapV3Pool(l.pool).liquidity(),
            0,
            "in-range liquidity hit zero: the finding-5 stall IS reachable by trading"
        );

        console2.log("-- how close a full sell-out gets to tickStart --");
        console2.log("   tickStart                 ", l.tickStart);
        console2.log("   tick after selling out    ", tick);
        console2.log("   ticks short of the stall  ", uint256(int256(l.tickStart - tick)));

        // And at that extreme the pot is still sellable. The max-sell leaves the
        // pot at EXACTLY zero - that is what "pays no surcharge" means - so
        // there is nothing to swap back until somebody trades again, and one buy
        // is what refills it.
        assertEq(tok.accumulatedTax(), 0, "the max-sell paid a surcharge, so it was not the extreme");
        _buy(l, whale, OPENING_BUY_USDC6);
        assertGe(tok.accumulatedTax(), tok.swapBackThreshold(), "the top-up buy did not clear the trigger");

        vm.prank(keeper);
        uint256 proceeds = tok.swapBack();
        assertGt(proceeds, 0, "a swap-back at the thinnest point of the curve returned nothing");
        assertEq(tok.accumulatedTax(), 0, "the pot did not drain at the thinnest point of the curve");
    }

    /*//////////////////////////////////////////////////////////////
       7 - THE FACTS tools/sweep.mjs DECIDES ON, CHECKED AGAINST THE CHAIN
    //////////////////////////////////////////////////////////////*/

    /// @dev sweep.mjs decides what to crank by simulating each entry point with
    ///      `eth_call` and reading state around it. Its decisions are only as
    ///      good as the assumptions behind them, and three of those are
    ///      assertable here. This test is the on-chain half of the review in the
    ///      report; the other half is reading the tool.
    ///
    ///      (a) `evalDispatch` calls the bucket total `movable` and reports
    ///          "moves $X". A `_push` that FAILS still empties the bucket - into
    ///          `claimable` - so the simulation succeeds, the buckets go to
    ///          zero, and sweep credits itself with money that reached nobody.
    ///          Asserted below. sweep has no `claim()` crank, so there is no
    ///          later pass that corrects the picture.
    ///
    ///      (b) `evaluateLaunch` warns when `untrackedNative18() > 0`, which is
    ///          the closest thing it has to a parked-money alarm. That view
    ///          SUBTRACTS `totalClaimable`, so a parked payout reads as zero
    ///          untracked and the alarm stays silent. Asserted below.
    ///
    ///      (c) `evalCollect` gates on the QUOTE leg only: `d.value` is the
    ///          quote side, and a position whose fees are all on the token side
    ///          is judged "under the floor" however large the token leg is.
    ///          Asserted below by measuring both legs after a sell-only stretch.
    function test_sweepDecisionAssumptions() public {
        Launched memory l = _launch(true, _operatorConfig());
        ArgusTaxToken tok = ArgusTaxToken(payable(l.token));
        ArgusTaxProcessor processor = ArgusTaxProcessor(payable(l.processor));
        ArgusFeeLocker locker = ArgusFeeLocker(payable(l.locker));

        _buy(l, alice, OPENING_BUY_USDC6);

        // (a) and (b): a dispatch whose creator leg cannot be delivered.
        vm.etch(creatorWallet, address(new NativeRejector()).code);
        vm.prank(keeper);
        tok.swapBack();

        (uint256 c, uint256 b, uint256 d, uint256 t) = processor.buckets();
        assertEq(c + b + d + t, 0, "the buckets did not empty, so sweep would not have called it CALL");
        assertGt(processor.totalClaimable(), 0, "nothing parked, so this is not the case under test");
        assertEq(
            processor.untrackedNative18(),
            0,
            "untrackedNative18 no longer hides parked money: sweep's alarm may now fire"
        );
        assertEq(creatorWallet.balance, 0, "the creator was paid, so nothing was overstated");
        vm.etch(creatorWallet, "");

        // (c): the token leg alone. Selling accrues fees on the token side of
        // the position; the quote side does not grow.
        vm.prank(anyone);
        locker.collect(); // clear both legs first, so the next read is sell-only

        _sellFraction(l, alice, 2);

        uint256 snap = vm.snapshotState();
        vm.prank(anyone);
        (uint256 a0, uint256 a1) = locker.collect();
        vm.revertToState(snap);

        bool quoteIs0 = locker.quoteIsToken0();
        uint256 quoteLeg = quoteIs0 ? a0 : a1;
        uint256 tokenLeg = quoteIs0 ? a1 : a0;
        assertEq(quoteLeg, 0, "a sell-only stretch earned quote fees after all");
        assertGt(tokenLeg, 0, "a sell-only stretch earned no token fees, so the gap is not reachable");

        console2.log("-- sweep assumptions --");
        console2.log(
            "   parked, invisible to untrackedNative18 (1e-6)", ArgusUnits.toUsdc6(processor.totalClaimable())
        );
        console2.log("   sell-only fees: quote leg (usdc 1e-6)        ", quoteLeg);
        console2.log("   sell-only fees: token leg (18dp)             ", tokenLeg);
    }

    /*//////////////////////////////////////////////////////////////
                                 HELPERS
    //////////////////////////////////////////////////////////////*/

    /// @dev The config the operator is actually about to launch: the whole tax
    ///      stream to one wallet, no burn, no dividends.
    function _operatorConfig() internal view returns (TaxConfig memory) {
        return TaxConfig({
            buyTaxBps: 500,
            sellTaxBps: 500,
            creatorBps: 10_000,
            burnBps: 0,
            dividendBps: 0,
            creatorWallet: creatorWallet,
            // Permanent. A duration would make the month simulation stop
            // accruing part-way through and quietly weaken it.
            taxDuration: 0,
            minimumShareBalance: 0
        });
    }

    function _params(TaxConfig memory cfg) internal pure returns (LaunchParams memory) {
        return LaunchParams({
            name: "Argus Shadow",
            symbol: "ARKS",
            totalSupply: SUPPLY,
            startFdvUsdc6: START_FDV,
            bondFdvUsdc6: BOND_FDV,
            tax: cfg
        });
    }

    function _meta() internal pure returns (TokenMeta memory) {
        return TokenMeta({imageURI: "ipfs://ark", website: "", twitter: "", telegram: ""});
    }

    function _launch(bool tokenIsToken0, TaxConfig memory cfg) internal returns (Launched memory l) {
        vm.prank(creator);
        address token = portal.launch{value: 0}(_params(cfg), _meta(), _saltFor(tokenIsToken0));

        l.token = token;
        (, l.tickStart,, l.tokenIsToken0,, l.pool, l.processor, l.tracker, l.locker, l.positionId) =
            portal.launches(token);

        assertEq(l.tokenIsToken0, tokenIsToken0, "the salt grind landed the wrong side of USDC");

        vm.label(l.token, "ArgusToken");
        vm.label(l.pool, "Pool(ArgusToken/USDC 1%)");
        vm.label(l.processor, "ArgusTaxProcessor");
        vm.label(l.locker, "ArgusFeeLocker");
    }

    /// @dev Buys through SwapRouter02, the path a real buyer takes, so the tax
    ///      branches run inside a genuine `pool.swap`.
    function _buy(Launched memory l, address who, uint256 usdc6) internal {
        fundUsdc6(who, IERC20(Arc.USDC).balanceOf(who) + usdc6);
        buyViaRouter02(l.token, who, usdc6, 0);
    }

    /// @dev A FRACTION, never the lot. See the range note on
    ///      {test_ordinaryTradingCannotReachTheZeroLiquidityStall}: giving back
    ///      everything the buys brought in walks the tick toward `tickStart`,
    ///      drives the single curve position toward the edge of its range, and
    ///      would make every later step in a test that did not intend it depend
    ///      on the pool's depth rather than on the code under test.
    function _sellFraction(Launched memory l, address who, uint256 denominator) internal {
        uint256 amount = IERC20(l.token).balanceOf(who) / denominator;
        if (amount == 0) return;
        sellViaRouter02(l.token, who, amount, 0);
    }

    /// @dev Only used where walking the price back to `tickStart` is the POINT,
    ///      and a LITERAL max-sell for exactly that reason.
    ///
    ///      This used to leave a 5% sliver behind, on the argument that the sell
    ///      tax is a surcharge on the seller's REMAINING balance so a literal
    ///      max-sell pays none - see {ArgusTaxToken-_update}, which proves that
    ///      clamp and calls it unavoidable. The argument is correct and it is
    ///      the reason the sliver was WRONG here. The surcharge it preserved was
    ///      5% of the seller's balance, about 5.2M tokens on the run this file
    ///      makes, and every one of those is a token the pool does not get back.
    ///      Measured: the sliver version stopped 133 ticks short of `tickStart`
    ///      where the real extreme stops 24, so it reported a safety margin 5.5x
    ///      larger than the mechanics actually leave.
    ///
    ///      A surcharge-bearing sell is what {_sellFraction} is for. The single
    ///      question this helper exists to answer is how close ordinary trading
    ///      can drive in-range liquidity to zero, and the answer to that is the
    ///      sell that returns the most tokens to the pool.
    function _sellAll(Launched memory l, address who) internal {
        sellViaRouter02(l.token, who, IERC20(l.token).balanceOf(who), 0);
    }

    /// @dev NOT `view` any more, and the reason is the point of the helper. The
    ///      creator's slice parks instead of pushing, so a healthy processor is
    ///      NOT empty after a dispatch - it holds exactly what the creator has
    ///      not claimed yet. Claiming here before asserting is what turns "the
    ///      money is parked" into "the money is parked AND reachable", which is
    ///      the only new risk parking introduces. A parked balance nobody can
    ///      withdraw would otherwise pass every other assertion in this file.
    function _assertProcessorFullyDrained(ArgusTaxProcessor processor) internal {
        if (processor.claimable(creatorWallet) != 0) processor.claim(creatorWallet);
        (uint256 c, uint256 b, uint256 d, uint256 t) = processor.buckets();
        assertEq(c + b + d + t, 0, "a bucket still holds quote");
        assertEq(processor.totalClaimable(), 0, "a payout is still parked");
        assertEq(address(processor).balance, 0, "the processor holds quote no bucket accounts for");
        assertEq(processor.untrackedNative18(), 0, "the processor holds untracked quote");
    }

    /// @dev A local mirror of {ArgusTaxToken-_safeSellCap}, for reporting only.
    ///      Nothing is ASSERTED against it - it exists so the month report can
    ///      state how close the pot came to the one-slice ceiling, which is the
    ///      number that decides whether a backlog drains in one call or ten.
    function _safeSellCap(uint160 sqrtPriceX96, uint128 poolLiquidity, bool tokenIs0)
        internal
        pure
        returns (uint256)
    {
        if (poolLiquidity == 0 || sqrtPriceX96 == 0) return 0;
        uint256 budget = (uint256(poolLiquidity) * ArgusConstants.MAX_PRICE_IMPACT_BPS) / ArgusConstants.BPS;
        uint256 q96 = 1 << 96;
        return tokenIs0 ? Math.mulDiv(budget, q96, sqrtPriceX96) : Math.mulDiv(budget, sqrtPriceX96, q96);
    }

    /// @dev A local mirror of {ArgusTaxToken-_spotQuoteUsdc6}, for reporting only.
    function _spotQuoteUsdc6(uint256 amountTokens, uint160 sqrtPriceX96, bool tokenIs0)
        internal
        pure
        returns (uint256)
    {
        uint256 q96 = 1 << 96;
        if (tokenIs0) {
            return Math.mulDiv(Math.mulDiv(amountTokens, sqrtPriceX96, q96), sqrtPriceX96, q96);
        }
        return Math.mulDiv(Math.mulDiv(amountTokens, q96, sqrtPriceX96), q96, sqrtPriceX96);
    }

    /// @notice A user salt whose launch lands the requested side of `0x3600`.
    /// @dev Mirrors {ArgusPortal-_grindSalt} at `tries == 0` rather than calling
    ///      `predictToken`, for cost: `predictToken` runs the whole grind and
    ///      every iteration is a real `getPool` against Arc's factory over RPC.
    ///      Safe to shortcut because the grind returns its first candidate
    ///      whenever nothing occupies the predicted address, which on a fresh
    ///      fork is always. {_launch} asserts the ordering it actually got, so a
    ///      drift between this and the Portal fails loudly.
    function _saltFor(bool wantTokenIsToken0) internal view returns (bytes32) {
        for (uint256 i; i < 4_000; ++i) {
            bytes32 userSalt = bytes32(i);
            bytes32 tokenSalt = bytes32(uint256(keccak256(abi.encode(creator, userSalt))));
            address predicted = Clones.predictDeterministicAddress(tokenImpl, tokenSalt, address(portal));
            if ((uint160(predicted) < uint160(Arc.USDC)) == wantTokenIsToken0) return userSalt;
        }
        revert("no salt lands that ordering");
    }
}
