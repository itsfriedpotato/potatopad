// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

import {IArgusDividendTracker} from "./interfaces/IArgusDividendTracker.sol";
import {IArgusTaxToken} from "./interfaces/IArgusTaxToken.sol";
import {ArgusConstants, ArgusErrors} from "./types/ArgusTypes.sol";

/// @title ArgusDividendTracker
/// @notice Pro-rata native-USDC dividends for holders of one Argus tax token.
///
/// @dev Ported from {PotatoRewardToken}'s X128 accumulator, which is live and
///      proven, with three deliberate departures. Each one is a place the source
///      cannot be copied verbatim without being wrong here:
///
///      1. {setShare} settles against the tracker's OWN stored share, never the
///         `balance` argument. The source settles inside `_update`, BEFORE the
///         balance moves, so "stored share" and "current balance" are the same
///         number there. Here they are not: `balance` is the POST-transfer figure
///         and settling against it would reprice the window that just closed.
///      2. A failed payout credits back to pending and never reverts. The source
///         reverts. Arc enforces a blocklist on native value transfers at the
///         NODE level, below the EVM, so a payout to a blocked holder fails no
///         matter how this contract is written - bubbling it would let one
///         address brick a 200-holder batch. See {_withdrawFor}.
///      3. `_syncEligibleSupply` in the source is delta-based (it sees the
///         transfer amount). An absolute-balance `setShare` has no delta, so the
///         denominator is maintained as `total - old + new`.
///
///      All amounts are native USDC at 18 decimals. Nothing here touches the
///      6-decimal ERC-20 view: payouts are native sends, so no dust split is
///      needed. See {ArgusUnits}.
///
///      EIP-1167 clone target: nothing is `immutable`, all config lands in
///      storage in {initialize}. (OpenZeppelin's ReentrancyGuard is clone-safe
///      as written - its check is `== ENTERED`, so an unconstructed slot of 0
///      reads as not-entered rather than permanently locked.)
contract ArgusDividendTracker is IArgusDividendTracker, ReentrancyGuard {
    /// @notice Largest batch {distributeDividend} will attempt.
    /// @dev A ceiling, not a target. The worst case measured by
    ///      {ArgusBatchGasCeilingTest} is 90,573 gas per holder - 200 contract
    ///      recipients that each burn the whole 30,000-gas stipend, each carrying
    ///      a live {strandedSince} marker, every account re-cooled - so a full 200
    ///      costs 18,114,739 against Arc's 30M block limit, 60.38% of a block.
    ///      That fits, but only just: the trigger bot should size batches on the
    ///      measured cost rather than assume 200 is always safe.
    ///
    ///      This paragraph said "~85k" and "~17M" from the marker's introduction
    ///      until `close/stranded-since`, under the word "Measured", and both
    ///      figures were below the measured worst case - the same shape as the
    ///      three false natspec sentences this contract has already carried. The
    ///      cheap-recipient end of the range is 16,606,195 for 200 cold EOAs,
    ///      {ArgusBatchGasProbeTest}; the ~85k was closer to that.
    uint256 public constant MAX_BATCH = 200;

    /// @notice Ceiling on the dust filter's EFFECT, as a share of total supply.
    /// @dev `minimumShareBalance` is a `uint96` chosen by the creator, and
    ///      unbounded it is not a dust filter but a funnel: set just under total
    ///      supply, every holder but one reads as share zero and that one holder
    ///      takes every subsequent deposit. It looks like a dust setting in the
    ///      launch config, which is what makes it worth bounding rather than
    ///      documenting.
    ///
    ///      0.1% of supply is far above any plausible dust threshold (1M tokens
    ///      on a 1B supply) and far below a level that could concentrate
    ///      dividends. The bound is applied to the filter's effect rather than
    ///      rejected at initialize - see {_effectiveMinShare} for why it cannot
    ///      be an initialize-time check.
    uint16 public constant MAX_MINIMUM_SHARE_BPS = 10; // 0.1%

    /// @notice Aggregate share that must exist before a banked deposit is
    ///         released, as a share of total supply.
    /// @dev Without it a single one-wei share arriving first takes the entire
    ///      bank, which at launch is every dividend paid before anyone held.
    uint16 public constant HELD_FLUSH_MIN_SHARE_BPS = 10; // 0.1%

    /// @notice How long a banked deposit may wait on {HELD_FLUSH_MIN_SHARE_BPS}
    ///         before it is released regardless.
    /// @dev The floor above, alone, is a permanent lock: a token that never gets
    ///      0.1% of supply into eligible hands would hold the bank forever, with
    ///      no owner and no sweep to recover it. That is the same class of bug as
    ///      the two this audit item sits beside, so the floor gets an expiry.
    ///
    ///      Denominated in SECONDS, deliberately. Arc produces a block roughly
    ///      every 0.506s, so any block count carried over from another chain
    ///      means something very different here.
    ///
    ///      This comment used to claim the expiry guarantees "the value is never
    ///      locked", and the 2026-09-03 audit was right that it did not.
    ///      {_deposit} returns on its `supply == 0` branch BEFORE reaching
    ///      {_bankReleasable}, so while nobody clears the dust filter the clock
    ///      cannot even be read; and once somebody does clear it, the release
    ///      still waits on a FURTHER deposit arriving, which on a token whose tax
    ///      has stopped flowing may never happen. {flushBank} is what closes
    ///      both halves: it evaluates this same rule on demand, so the exit no
    ///      longer depends on a depositor showing up.
    ///
    ///      What the expiry costs, stated precisely rather than softened, because
    ///      the softened version is what made the old comment wrong. The 0.1%
    ///      floor is not a fairness guarantee, it is a PRICE, and it is measured
    ///      on the AGGREGATE eligible share: the first address to hold 0.1% of
    ///      supply while nobody else is eligible already takes the entire bank
    ///      through the floor branch, with no waiting at all. The expiry does not
    ///      create that capture. It lowers the price of it - after a week a
    ///      one-wei share takes the same bank for nothing, and {flushBank} now
    ///      lets that address trigger the release itself instead of waiting for a
    ///      depositor, so the fix for the lock is also a discount on the capture.
    ///      That trade is taken deliberately: the bank is value NOBODY holds a
    ///      claim on, since every wei of it accrued while no address was eligible
    ///      to earn. A lock destroys it outright; a cheap release hands it to an
    ///      arbitrary real holder. Destruction is the worse of the two.
    ///
    ///      Capping the expiry release in proportion to the eligible share - pay
    ///      out `bank * currentShares / floor` and re-bank the rest - was
    ///      designed and rejected. It truncates to zero in exactly the degenerate
    ///      case the expiry exists to serve (one wei of share against a floor of
    ///      1e24 wei), which is the permanent lock again wearing a fix's clothes,
    ///      and it leaves the floor-branch capture above completely untouched.
    ///      The capture that the audit actually demonstrated goes through the
    ///      floor, not through the expiry.
    uint256 public constant HELD_FLUSH_MAX_WAIT = 7 days;

    /// @notice How long a holder must have been demonstrably unpayable before
    ///         {reclaimStranded} may fold its dividends back to everyone else.
    /// @dev Long on purpose. The window is not a formality between two probes:
    ///      it is the whole defence for a contract that is TEMPORARILY unable to
    ///      receive - a vault mid-migration, an escrow paused by its own
    ///      guardian - against having a month's dividends taken while it is down.
    ///      A month is far longer than any such outage that gets fixed, and far
    ///      shorter than "forever", which is what the alternative was.
    uint256 public constant STRANDED_GRACE = 30 days;

    /// @notice {StrandedCleared} reason: a payout to the holder's OWN address
    ///         succeeded, so it is demonstrably payable. {claim},
    ///         {withdrawDividends}, {withdrawDividendsFor}, {distributeDividend}
    ///         and {reclaimStranded}'s payout branch.
    uint8 public constant CLEAR_PAID_OWN_ADDRESS = 1;

    /// @notice {StrandedCleared} reason: the holder itself made an outbound
    ///         call, so it is not in the class {reclaimStranded} serves. It says
    ///         NOTHING about whether the holder can receive - {claimTo} pays a
    ///         destination the holder nominated, precisely because the holder
    ///         cannot. Read the `strandedSince` natspec before acting on this.
    uint8 public constant CLEAR_CALLER_COULD_CALL = 2;

    /// @notice {StrandedCleared} reason: the marker was retired along with the
    ///         balance it guarded, inside {reclaimStranded}'s fold.
    uint8 public constant CLEAR_REDISTRIBUTED = 3;

    error BatchTooLarge();
    error NothingToClaim();
    error PayoutFailed();
    /// @dev {flushBank} found nothing banked, nobody eligible to receive it, or a
    ///      bank that has not yet earned its release under {_bankReleasable}.
    error BankNotReleasable();
    /// @dev {reclaimStranded} was aimed at an address with no code. An EOA is
    ///      never eligible: it can always sign, so {claimTo} is its exit.
    error NotAContract();

    /// @notice Emitted when a deposit lands with nobody eligible to receive it.
    ///         The value is banked, not burnt: the next deposit distributes both.
    event DepositHeld(uint256 amountNative18, uint256 totalHeldNative18);

    /// @notice Emitted once, when the tracker learns the main pool's address and
    ///         stops counting it as a holder.
    event PoolExcluded(address indexed pool);

    /// @notice A banked deposit was distributed to the shareholders who existed
    ///         at that moment.
    event DepositHeldReleased(uint256 amountNative18, uint256 totalShares);

    /// @notice A holder rescued its own dividends to a different address.
    event ClaimedTo(address indexed user, address indexed destination, uint256 amountNative18);

    /// @notice {reclaimStranded} tried to pay `user` at full gas and could not.
    ///         `redistributableAt` is when a second failure would fold the value
    ///         back to the other holders.
    event StrandedProbed(address indexed user, uint256 amountNative18, uint256 redistributableAt);

    /// @notice A holder that failed two full-gas payouts a grace window apart had
    ///         its settled dividends folded back to the remaining shareholders,
    ///         and was removed from the denominator so it cannot strand more.
    event StrandedRedistributed(address indexed user, uint256 amountNative18, uint256 totalShares);

    /// @notice A live stranded marker was cleared, and why.
    /// @dev The state machine {StrandedProbed} opens had no closing event: the
    ///      only clear in the contract was a silent SSTORE inside
    ///      {reclaimStranded}, so an indexer that credited a marker from
    ///      {StrandedProbed} could never see it go away and would keep showing a
    ///      holder as stranded forever. Since the whole point of this marker is
    ///      that it is watched off chain - the 2026-09-05 measurement scanned
    ///      the chain for exactly these two topics - the clear is now as visible
    ///      as the set.
    ///
    ///      `reason` is one of {CLEAR_PAID_OWN_ADDRESS}, {CLEAR_CALLER_COULD_CALL}
    ///      or {CLEAR_REDISTRIBUTED}. It is emitted rather than inferred because
    ///      the three carry DIFFERENT evidence and an indexer that treats them
    ///      alike would repeat this contract's own mistake - see the
    ///      `strandedSince` natspec.
    event StrandedCleared(address indexed user, uint8 reason);

    /// @dev Slot 0: 20 + 12 bytes.
    address public token;
    uint96 public minimumShareBalance;

    address public taxProcessor;
    bool private _initialized;
    /// @notice When {heldNative18} first became non-zero. Zero when nothing is
    ///         banked. Drives {HELD_FLUSH_MAX_WAIT}.
    uint64 public heldSince;

    /// @notice The token's total supply, cached on first read.
    /// @dev Resolved lazily for the same reason {mainPool} is: at the moment the
    ///      tracker is initialized the token has not been initialized yet, so its
    ///      supply is zero. Safe to cache because the token mints once and never
    ///      burns, so the figure is constant - verified rather than assumed.
    uint256 public totalSupplyCache;

    /// @notice The graduation pool, cached the first time the token reports one.
    /// @dev Learned lazily rather than pushed by the token, so no external actor
    ///      is obliged to call anything for the exclusion to take effect. That
    ///      matters: the pool holds the entire graduation LP, so between
    ///      graduation and the exclusion it would be the dominant shareholder and
    ///      would swallow most of the first distribution into a share nobody can
    ///      claim.
    address public mainPool;

    uint256 public accPerShareX128;
    uint256 public totalShares;

    /// @notice Deposits that arrived with no eligible holder to receive them.
    ///         Banked, not burnt: rolled into the next deposit that lands with a
    ///         non-zero supply.
    uint256 public heldNative18;

    uint256 public totalDepositedNative18;
    uint256 public totalPaidNative18;

    /// @notice Settled-but-unpaid dividends. Also where a failed payout lands.
    mapping(address => uint256) public pending;

    /// @notice When {reclaimStranded} first proved `user` could not be reached by
    ///         ANY route, and no route has worked since. Zero otherwise.
    ///
    /// @dev THE INVARIANT, stated so it can be falsified:
    ///      `strandedSince[u] != 0` if and only if a full-gas payout to `u`'s own
    ///      address has failed, and since that instant NONE of the following has
    ///      happened - a payout to `u`'s own address succeeding at any gas, `u`
    ///      itself making an outbound call into {claimTo}, or `u`'s balance being
    ///      folded away by {reclaimStranded}. So the timestamp is the start of an
    ///      UNBROKEN interval of demonstrated unreachability, which is the only
    ///      reading under which measuring {STRANDED_GRACE} from it means anything.
    ///
    ///      PROVED BY: {ArgusStrandedSinceFixTest} in
    ///      test/unit/ArgusStrandedSinceFix.t.sol, in THREE tests, because one
    ///      cannot do this job:
    ///
    ///        * `test_fix_docstring_everyPathThatEndsTheConditionClearsTheMarker`
    ///          DRIVES all seven paths and asserts each one clears. It fails
    ///          when a LISTED path regresses. It is a hardcoded list of seven
    ///          blocks and it has no mechanism by which an EIGHTH path could
    ///          enter its field of view - the earlier version of this sentence
    ///          claimed it did, and an independent audit refuted that by adding
    ///          a `claimAll` shaped exactly like {claim} with its clear omitted
    ///          and getting 419 of 419 green with the original defect fully
    ///          restored.
    ///        * `test_fix_docstring_theExternalSurfaceIsCensused` pins every
    ///          externally callable signature against the COMPILED ARTIFACT, so
    ///          a function ADDED to this contract - value-bearing or not - fails
    ///          until somebody classifies it.
    ///        * `test_fix_docstring_everyValueBearingCallSiteAlsoClears` reads
    ///          this file and asserts that every function containing an outbound
    ///          value call also calls {_clearStranded}, so a payout added inside
    ///          an EXISTING function fails too - which the census cannot see,
    ///          because it changes no selector.
    ///
    ///      WHAT THE THREE CATCH AND WHAT THEY DO NOT. This is the THIRD version
    ///      of this paragraph. The first two were both completeness claims and
    ///      both were false, and both were caught by an audit rather than by a
    ///      test - the second one within a single round of the first. So the
    ///      rule this file already states is applied to the paragraph itself:
    ///      every line below names a RUNNABLE mutant, and a reader who wants to
    ///      know what is covered should run it rather than read this.
    ///
    ///        * AN EIGHTH PAYOUT PATH with no clear fails the third, in all EIGHT
    ///          spellings of an outbound native call: `.call{value:` and
    ///          `.call{gas:, value:` at high level, and the assembly `call` and
    ///          `callcode` opcodes however the result is consumed - assigned,
    ///          `iszero`, `pop`, bare. The two spellings a line-based scan cannot
    ///          model - options split across lines, a space before the opcode's
    ///          paren - are REFUSED by name rather than missed.
    ///          `tools/mutate/mutants/payout_shape.py`, eight of eight red.
    ///          The previous sentence here claimed this when the scan matched
    ///          exactly TWO of those eight; the other six took 455 of 455 green
    ///          with the marker never cleared, and two of the six contained no
    ///          assembly at all.
    ///        * A NEW EXTERNAL FUNCTION, value-bearing or not, fails the second.
    ///        * A SECOND VALUE CALL inside a function that already clears fails
    ///          the third's site count, 4 -> 5. The previous sentence here named
    ///          this as the one thing NOTHING caught; it was wrong in that
    ///          direction too.
    ///        * A PAYOUT IN A BASE CONTRACT is refused: the scan reads this file
    ///          only, so the inheritance line is pinned and a new base fails
    ///          until somebody scans it.
    ///
    ///      AND WHAT IS STILL NOT CAUGHT - a LIVE GAP, not a closed one, and the
    ///      reason this paragraph no longer ends in a complete-sounding list. The
    ///      scan is a string scan over one file. It asks whether a function that
    ///      pays also CONTAINS a clear; it cannot ask whether that clear is ON
    ///      THE PATH THE VALUE TOOK, because that is dataflow. A helper whose
    ///      clear sits behind a `bool` parameter - passed `true` from {claim} so
    ///      every driven path still clears, and `false` from a hidden internal
    ///      path - holds every count and every set equality this file asserts and
    ///      takes 455 of 455 GREEN with value leaving and the marker never
    ///      cleared. That is measured, not feared, and it is committed so it goes
    ///      stale loudly: `MUT_SHAPE=parameterised_clear` against
    ///      `tools/mutate/mutants/path_insensitive_clear.py`. A porter adding a
    ///      payout helper has to check this by READING it. Nothing here does it
    ///      for them.
    ///
    ///      THE CONVENTION THAT TEST EXISTS TO ESTABLISH, and the reason it is
    ///      named here rather than merely written: in this file an invariant
    ///      sentence NAMES THE TEST THAT PROVES IT. A sentence with no named test
    ///      is a claim, not an invariant, and should be read as one. This is the
    ///      third false natspec sentence found in this program's contracts, and
    ///      all three were false in the same way - a property asserted about code
    ///      that no test ever checked, in a comment nobody re-read when the code
    ///      around it grew.
    ///
    ///      HISTORY. From commit `71599e8` (2026-09-03), where this marker was
    ///      introduced, until this change, the sentence above read *"cleared the
    ///      moment a later full-gas attempt succeeds"* and that was FALSE of the
    ///      code: the marker was written only by {reclaimStranded}, so a holder
    ///      paid in full through {claim}, {claimTo} or {_withdrawFor} kept a live
    ///      marker, lost the remainder of its grace window, and could then have
    ///      its entire settled balance folded to the other holders by a single
    ///      later failure - with no second probe and no window. The defect never
    ///      reached a live holder: the deployed implementation predates the
    ///      feature and contains none of it, and the only Argus-family token on
    ///      Arc launched at `dividendBps = 0` so no tracker was ever cloned. Full
    ///      measurement, with the on-chain evidence, in
    ///      contracts-ark/STRANDED_SINCE_MEASUREMENT.md.
    ///
    ///      THE OLD DEV NOTE ALSO CARRIED A GAS ARGUMENT, and it is retired rather
    ///      than deleted because half of it survives. It said keeping the marker
    ///      off {_withdrawFor} avoided putting a constant on "the one loop whose
    ///      gas ceiling is a live constraint". Measured, rather than asserted -
    ///      and the word is now attached to numbers that were actually measured,
    ///      which the first version of this paragraph got wrong: it quoted the
    ///      420,000 / +2.60% ARITHMETIC ESTIMATE, the very figure the fix report
    ///      records as 6.6% low, under the words "measured, rather than
    ///      asserted". Two cases, both measured, both asserted in tests:
    ///
    ///        * 200 COLD EOAs - the cheapest recipient this function can have -
    ///          16,156,573 -> 16,606,195 gas, +449,622, **+2.783%**, taking a
    ///          full batch from 53.86% to 55.35% of Arc's 30M block limit.
    ///          {ArgusBatchGasProbeTest}. This route uses no `vm.cool` and
    ///          reproduces to the gas on every toolchain tried.
    ///        * THE REACHABLE CEILING - 200 contract recipients that each burn
    ///          the whole 30,000-gas stipend, each carrying a live marker, every
    ///          account re-cooled - **between 17,554,739 and 18,114,739 gas**
    ///          against a 16,755,717 baseline, so **+4.77% to +8.111%**, taking
    ///          a full batch from 55.85% to between **58.52%** and **60.38%** of
    ///          a block. {ArgusBatchGasCeilingTest}.
    ///
    ///      🔴 THAT SECOND FIGURE IS A BAND AND NOT A DIGIT, AND THE REASON IS
    ///      WORTH THE FOUR LINES. It is re-cooled with `vm.cool`, and a
    ///      `vm.cool`-derived gas reading is a property of the forge binary as
    ///      well as of this contract. Under **forge 1.5.1-stable** (commit
    ///      `b0a9dd9`) the ceiling measures **17,554,739**; the machine that
    ///      first recorded it measured **18,114,739**. Both are real readings of
    ///      the same source at the same pinned solc 0.8.24. The whole difference
    ///      is downstream of ONE number - see {_clearStranded}'s note on the
    ///      per-marker clear - and it multiplies out exactly:
    ///      `(4,541 - 1,741) x 200 = 560,000 = 18,114,739 - 17,554,739`. One
    ///      root cause, not two disagreeing measurements, and a later reader who
    ///      reproduces either figure should not conclude the other was wrong.
    ///
    ///      WHAT IS NOT AT STAKE: the batch still fits an Arc block on both
    ///      readings, with margin, and the cliff below is quoted from the higher
    ///      one so it stays the conservative statement.
    ///
    ///      It does not change whether a 200-batch fits, and the two cliffs must
    ///      be quoted with the route that produced them, because the previous
    ///      version of this clause joined one to the other with a "so". On the
    ///      SAME worst case as the ceiling figure above - stipend-burning
    ///      contracts, all marked, all re-cooled - the cliff is 330 holders, so
    ///      the margin at `MAX_BATCH` = 200 is 1.65x. On typical cold-EOA
    ///      recipients it is 345, a different route and a different 1.725x. Both
    ///      {ArgusBatchGasCeilingTest}, and both are properties of a transiently
    ///      raised `MAX_BATCH` rather than of this contract, which reverts
    ///      `BatchTooLarge` above 200. So it is a cost, not a wall, and it was not
    ///      worth a wrong marker. What DOES survive is the other half:
    ///      {_withdrawFor}'s FAILURE branch must still write nothing.
    ///      A stipend failure is routine for any contract with a non-trivial
    ///      `receive()` and is evidence of nothing at all - a permissionless
    ///      batch run twice, a month apart, would otherwise fold the balance of a
    ///      holder {claim} pays without complaint. See
    ///      `test_hazard43_aFailedBatchPayoutDoesNotStampAMarkerEither`, and
    ///      {ArgusBatchGasProbeTest} for the two gas figures.
    ///
    ///      WRITE SITES, complete: set at one place in {reclaimStranded}; cleared
    ///      through {_clearStranded} and nowhere else.
    mapping(address => uint64) public strandedSince;

    mapping(address => uint256) private _share;
    mapping(address => uint256) private _debtX128;
    mapping(address => bool) private _excluded;

    // ------------------------------------------------------------- lifecycle --

    /// @dev Locks the implementation. A clone gets fresh storage and initializes
    ///      normally; the implementation itself can never be initialized, so
    ///      nobody can claim the address every clone points at.
    ///
    ///      Audit finding L-4, 2026-09-03: this was the last of the four clone
    ///      targets shipping without it, and the reason it was last is that
    ///      nobody could show a fund path off a claimed tracker - a claimed
    ///      implementation lets a stranger mint shares and deposit, but
    ///      {_deposit} only ever advances the accumulator by value the caller
    ///      actually sent, so every payout is bounded by that caller's own
    ///      deposit and a stray balance survives it. "No demonstrated path" is a
    ///      weaker thing to rest on than a locked constructor, and it was resting
    ///      on the current shape of {_deposit} rather than on anything
    ///      structural. It also left an address that answers `token()`, `owner`-
    ///      free but attacker-configured, sitting next to three locked siblings
    ///      for anyone reading the deployment to misread.
    ///
    ///      Note what this does NOT change: the ReentrancyGuard. Its slot is now
    ///      NOT_ENTERED on the implementation and still a raw zero on every
    ///      clone, which is safe for the reason given at the top of this file -
    ///      OZ checks `== ENTERED` - and is pinned by
    ///      `test_Clone_ReentrancyGuardIsNotStuck` rather than left to luck.
    constructor() {
        _initialized = true;
    }

    /// @param token_ the ArgusTaxToken clone; the only address allowed to move shares
    /// @param taxProcessor_ the ArgusTaxProcessor clone; the only expected depositor
    /// @param minimumShareBalance_ dust filter, in TOKEN units (18dp)
    function initialize(address token_, address taxProcessor_, uint96 minimumShareBalance_) external {
        if (_initialized) revert ArgusErrors.AlreadyInitialized();
        if (token_ == address(0) || taxProcessor_ == address(0)) revert ArgusErrors.ZeroAddress();
        _initialized = true;

        token = token_;
        taxProcessor = taxProcessor_;
        minimumShareBalance = minimumShareBalance_;

        // Section 1's exclusion list, minus the pool - that address does not
        // exist yet and is picked up by {_syncPool}.
        _excluded[address(this)] = true;
        _excluded[token_] = true;
        _excluded[taxProcessor_] = true;
        _excluded[ArgusConstants.DEAD] = true;
        _excluded[address(0)] = true;
    }

    // ----------------------------------------------------------- share hooks --

    /// @inheritdoc IArgusDividendTracker
    /// @dev Runs inside `pool.swap()` on every taxed trade. Kept deliberately
    ///      thin: no loops, no transfers, and the only external call is the
    ///      one-time pool lookup, which is a `staticcall` whose failure is
    ///      swallowed rather than bubbled.
    function setShare(address user, uint256 balance) external {
        if (msg.sender != token) revert ArgusErrors.OnlyToken();
        _syncPool();

        uint256 newShare = (_excluded[user] || balance < _effectiveMinShare()) ? 0 : balance;
        uint256 oldShare = _share[user];

        // Nothing to do, and nothing lost by skipping the settle: accrual is
        // linear in a share that did not change, so crediting it now or at the
        // next real change produces the same number. Excluded addresses and
        // sub-minimum dust holders take this branch every trade for ~200 gas.
        if (newShare == oldShare) return;

        _settle(user); // settles the window that just closed, at the OLD share

        _share[user] = newShare;
        totalShares = totalShares - oldShare + newShare;

        emit ShareUpdated(user, oldShare, newShare);
    }

    /// @notice The dust filter actually in force: the configured value, capped at
    ///         {MAX_MINIMUM_SHARE_BPS} of total supply.
    /// @dev Applied to the filter's EFFECT rather than checked at initialize,
    ///      because an initialize-time check is not available here: both launch
    ///      paths construct the tracker BEFORE the token is initialized
    ///      (ArgusPortal initializes the tracker at :414 and the token at :435;
    ///      DeployArgus does the same), so `totalSupply()` reads zero at that
    ///      moment and there is no supply to take a fraction of. Anyone adding a
    ///      third launch path will hit the same wall, and this clamp - not an
    ///      argument check - is what stands between a mis-set filter and a
    ///      dividend funnel.
    ///
    ///      Fails toward INCLUSION: if the supply cannot be read the filter is
    ///      dropped entirely rather than applied unbounded, so an unreadable
    ///      supply can never be the thing that concentrates dividends.
    function _effectiveMinShare() internal returns (uint256) {
        uint256 configured = minimumShareBalance;
        if (configured == 0) return 0;

        uint256 supply = _supply();
        if (supply == 0) return 0;

        uint256 cap = (supply * MAX_MINIMUM_SHARE_BPS) / ArgusConstants.BPS;
        return configured > cap ? cap : configured;
    }

    /// @dev Cached after the first successful read. Swallows failure like
    ///      {_syncPool}: this sits on the transfer path.
    function _supply() internal returns (uint256) {
        uint256 cached = totalSupplyCache;
        if (cached != 0) return cached;

        (bool ok, bytes memory ret) = token.staticcall(abi.encodeWithSelector(IERC20.totalSupply.selector));
        if (!ok || ret.length < 32) return 0;

        uint256 supply = abi.decode(ret, (uint256));
        if (supply != 0) totalSupplyCache = supply;
        return supply;
    }

    /// @notice Mirror the token's `mainPool()` into the exclusion set. Anyone may
    ///         call it; {setShare} does it automatically anyway.
    function syncPool() external {
        _syncPool();
    }

    /// @dev One `staticcall` per {setShare} until the pool exists, none after.
    ///      Every failure mode returns quietly: this sits on the transfer path,
    ///      and a revert here is a reverted trade.
    function _syncPool() internal {
        if (mainPool != address(0)) return;

        (bool ok, bytes memory ret) = token.staticcall(abi.encodeWithSelector(IArgusTaxToken.mainPool.selector));
        if (!ok || ret.length < 32) return;

        // Decoded as uint256 and narrowed by hand: `abi.decode(ret, (address))`
        // reverts on dirty high bits, and this function must not revert.
        address pool = address(uint160(abi.decode(ret, (uint256))));
        if (pool == address(0)) return;

        mainPool = pool;
        _exclude(pool);
        emit PoolExcluded(pool);
    }

    /// @dev Removes an address from the denominator for good. Settles first: any
    ///      dividend it earned while still eligible is genuinely its own and
    ///      stays claimable - dropping it would destroy value that is already
    ///      accounted for elsewhere.
    function _exclude(address account) internal {
        if (_excluded[account]) return;
        _excluded[account] = true;

        uint256 oldShare = _share[account];
        if (oldShare == 0) return;

        _settle(account);
        _share[account] = 0;
        totalShares -= oldShare;

        emit ShareUpdated(account, oldShare, 0);
    }

    /// @dev Crystallizes what `account` earned since its last checkpoint, at its
    ///      CURRENT stored share, then marks it current.
    function _settle(address account) internal {
        uint256 perShare = accPerShareX128;
        uint256 debt = _debtX128[account];
        if (debt == perShare) return;

        _debtX128[account] = perShare;

        uint256 shares = _share[account];
        if (shares == 0) return; // held no share over that window

        pending[account] += (shares * (perShare - debt)) >> 128;
    }

    /// @dev The ONLY place `strandedSince` is cleared. Every clear in this
    ///      contract routes through here so that the set of clear sites is a
    ///      list of CALL SITES rather than a list of assignments scattered
    ///      through five functions, which is the shape the defect grew in.
    ///
    ///      ORDERING, and it is load-bearing: every caller invokes this AFTER
    ///      its external call, never before. {claim} and {claimTo} revert on a
    ///      failed payout so the two are equivalent there, but {_withdrawFor}
    ///      does NOT revert - it restores `pending` and returns 0 - so a clear
    ///      placed before the send would survive a failed payout. A keeper
    ///      batching daily would then clear a genuinely unpayable holder's
    ///      marker every day, {reclaimStranded} could re-stamp but never reach
    ///      its window, and finding M-2 would be fully re-opened by a patch whose
    ///      stated purpose was to make this marker more accurate. One rule for
    ///      all three sites is what keeps that from being re-introduced by
    ///      someone editing only one of them. See
    ///      `test_hazard45_aDailyKeeperCannotHoldTheWindowOpenForever`.
    ///
    ///      KEYED ON THE EVENT, NOT ON THE STATE. The trigger is "a payout to
    ///      `user`'s own address succeeded", never "`pending[user]` reached
    ///      zero". They are the same rule today only because there is no partial
    ///      withdrawal in this contract; the state-shaped version already
    ///      mis-fires inside {_withdrawFor}, where `pending` is zeroed before the
    ///      send and restored after a failure, and it would mis-fire far worse
    ///      the day a partial payout exists. See
    ///      `test_hazard44_theZeroedPendingInsideAFailedPayoutIsNotAClearingEvent`.
    ///
    ///      Reads before it writes: for the overwhelming majority of holders,
    ///      which never had a marker, this is one `SLOAD` and no `SSTORE`.
    function _clearStranded(address user, uint8 reason) internal {
        if (strandedSince[user] == 0) return;
        strandedSince[user] = 0;
        emit StrandedCleared(user, reason);
    }

    // -------------------------------------------------------------- deposits --

    /// @inheritdoc IArgusDividendTracker
    function deposit() external payable {
        _deposit(msg.value);
    }

    /// @notice Whether the banked balance may be distributed to the current
    ///         shareholders.
    /// @dev Two ways to qualify, and the second exists so the first can never be
    ///      a permanent lock:
    ///        1. enough of the supply is in eligible hands to make the bank a
    ///           proportionate payout rather than a windfall to one address, or
    ///        2. the bank has waited out {HELD_FLUSH_MAX_WAIT}.
    ///      An unreadable supply releases rather than holds - stranding the value
    ///      is the worse failure, and the condition is unreachable anyway since a
    ///      non-zero share means the token has minted.
    ///
    ///      Two callers, deliberately identical rule: {_deposit}, which asks the
    ///      question whenever new value arrives, and {flushBank}, which asks it
    ///      on demand so that no further deposit is needed. Anything that
    ///      qualified a bank for release under one must qualify it under the
    ///      other, or the on-demand exit would be a second, weaker rule.
    function _bankReleasable(uint256 currentShares) internal returns (bool) {
        uint64 since = heldSince;
        if (since != 0 && block.timestamp >= uint256(since) + HELD_FLUSH_MAX_WAIT) return true;

        uint256 supply = _supply();
        if (supply == 0) return true;

        return currentShares >= (supply * HELD_FLUSH_MIN_SHARE_BPS) / ArgusConstants.BPS;
    }

    function _deposit(uint256 amountNative18) internal {
        if (amountNative18 == 0) return;
        totalDepositedNative18 += amountNative18;

        uint256 supply = totalShares;

        if (supply == 0) {
            // Nobody eligible holds anything (pre-first-buy the pool holds it
            // all). Do NOT advance the checkpoint: dividing by a supply that
            // does not exist would burn the deposit instead of banking it for
            // whoever holds next. Verbatim from {PotatoRewardToken._accrue}.
            if (heldNative18 == 0) heldSince = uint64(block.timestamp);
            heldNative18 += amountNative18;
            emit DepositHeld(amountNative18, heldNative18);
            emit Deposited(amountNative18, accPerShareX128);
            return;
        }

        // The new deposit always goes to whoever holds now. Only the BANK waits:
        // releasing it to the first one-wei share would hand that address every
        // dividend paid before anybody held.
        uint256 amount = amountNative18;
        uint256 bank = heldNative18;
        if (bank != 0 && _bankReleasable(supply)) {
            amount += bank;
            heldNative18 = 0;
            heldSince = 0;
            emit DepositHeldReleased(bank, supply);
        }

        // The division truncates, and the lost wei STAYS in the contract rather
        // than being carried forward. That is deliberate, and an earlier version
        // of this function got it wrong: recomputing `(delta * supply) >> 128`
        // and banking `amount - credited` looks exact per deposit, but a holder
        // settles many deposits at once and one floor over the summed growth
        // recovers wei that each per-deposit floor had given away. Both sides
        // then claim it, the tracker promises ~1 wei per deposit more than it
        // holds, and the shortfall surfaces as the LAST claimer's payout failing
        // - the residual-carry bug {ArgusUnits} describes, in its other form.
        // Stranding it instead leaves a monotonically growing buffer of at most
        // one wei per deposit (X128 precision against an 18dp supply), which is
        // the same trade {PotatoRewardToken} makes.
        accPerShareX128 += (amount << 128) / supply;

        emit Deposited(amountNative18, accPerShareX128);
    }

    /// @inheritdoc IArgusDividendTracker
    /// @dev Audit finding M-3. The bank had exactly one exit - the NEXT deposit -
    ///      and two ways for that exit to never open. While `totalShares` is zero
    ///      {_deposit} banks and returns before {_bankReleasable} is ever
    ///      consulted, so the 7-day clock cannot be read no matter how long it
    ///      has run; and once shares do exist, the release still waits on a
    ///      further deposit, which a token whose tax flow has stopped will not
    ///      produce. The audit called that "no exit" and its own test showed one -
    ///      the first address to clear the floor takes the bank - so the accurate
    ///      statement is that the bank is CONDITIONALLY stuck: stuck exactly when
    ///      nothing further is deposited, and released in one lump to whoever
    ///      happens to hold when it is. This function removes the condition. It
    ///      does not, and should not, remove the lump - see {HELD_FLUSH_MAX_WAIT}
    ///      for why the windfall is the accepted half of the trade and why
    ///      rationing it was designed and rejected.
    ///
    ///      Permissionless, like every other crank here, and it pays the caller
    ///      nothing: the released bank goes into the accumulator for the current
    ///      shareholders, exactly as {_deposit} would have credited it. A caller
    ///      who is also a shareholder is paid as a shareholder and not a wei more.
    ///
    ///      `nonReentrant` even though nothing here sends value, because it does
    ///      make an external call - {_supply}'s `staticcall` into the token, on a
    ///      function that then writes `accPerShareX128`. A staticcall cannot
    ///      re-enter and write, so the guard is not load-bearing today; it is here
    ///      so that the invariant "every external entrypoint on this contract is
    ///      guarded" needs no exceptions to state.
    function flushBank() external nonReentrant returns (uint256 releasedNative18) {
        uint256 bank = heldNative18;
        if (bank == 0) revert BankNotReleasable();

        // The denominator, and the reason this cannot simply mirror {_deposit}'s
        // `supply == 0` branch: with nobody eligible there is no one to divide
        // the bank among, and advancing the accumulator against a zero supply
        // would divide by zero. Nothing is lost by refusing - the bank keeps
        // waiting, and the clock keeps running while it waits, so the first
        // eligible holder to appear can flush it immediately.
        uint256 supply = totalShares;
        if (supply == 0) revert BankNotReleasable();

        if (!_bankReleasable(supply)) revert BankNotReleasable();

        heldNative18 = 0;
        heldSince = 0;

        // One division here against {_deposit}'s single division over
        // `deposit + bank`. The two differ by at most a wei of truncation, and
        // that wei is stranded in the contract rather than over-promised, which
        // is the same direction {_deposit} documents at length.
        accPerShareX128 += (bank << 128) / supply;

        emit DepositHeldReleased(bank, supply);
        // {Deposited}'s second field is the accumulator, and {_deposit} emits it
        // on EVERY branch - including the one where the accumulator does not
        // move - so an indexer reconstructing entitlements from events treats
        // that event as the accumulator's only publisher. This path advances the
        // accumulator, so it has to publish too or the indexer silently
        // under-reports every holder from here on. The amount is zero because it
        // is zero: no new value arrived, and `totalDepositedNative18` does not
        // move either.
        emit Deposited(0, accPerShareX128);
        return bank;
    }

    // --------------------------------------------------------------- claiming --

    /// @inheritdoc IArgusDividendTracker
    function withdrawableDividendOf(address user) public view returns (uint256 amountNative18) {
        uint256 shares = _share[user];
        uint256 earned = shares == 0 ? 0 : (shares * (accPerShareX128 - _debtX128[user])) >> 128;
        return pending[user] + earned;
    }

    /// @inheritdoc IArgusDividendTracker
    function withdrawDividends() external nonReentrant returns (uint256 amountNative18) {
        return _withdrawFor(msg.sender);
    }

    /// @inheritdoc IArgusDividendTracker
    function withdrawDividendsFor(address user) external nonReentrant returns (uint256 amountNative18) {
        return _withdrawFor(user);
    }

    /// @notice Full-gas pull for a single holder. Permissionless: the caller pays
    ///         the gas, `user` receives the dividends.
    /// @dev The counterpart to {withdrawDividendsFor}, and the reason both exist.
    ///      Every automation path - {withdrawDividendsFor}, {distributeDividend},
    ///      and the send inside {_withdrawFor} - forwards only
    ///      PAYOUT_GAS_STIPEND, because a keeper batching 200 holders cannot let
    ///      one hostile `receive()` burn 63/64 of its transaction. That stipend is
    ///      correct there and unpayable here: a contract holder whose `receive()`
    ///      costs more than 30k - a DAO treasury, a vault, a 4337 account, which
    ///      are exactly the addresses holding the largest balances - could not be
    ///      paid by ANY caller, including itself, because `withdrawDividends()`
    ///      forwards the same 30k however much gas the transaction carries.
    ///      With no owner, no sweep and no upgrade path on a clone, their
    ///      dividends would be unreachable for good.
    ///
    ///      So the cap stays exactly where it is and this is the fourth exit.
    ///      It reverts rather than crediting back: a single-address pull has no
    ///      batch to protect, and a caller who asked for one payout needs to be
    ///      told it failed.
    function claim(address user) external nonReentrant returns (uint256 amountNative18) {
        if (user == address(0)) revert ArgusErrors.ZeroAddress();

        _settle(user);

        amountNative18 = pending[user];
        if (amountNative18 == 0) revert NothingToClaim();

        pending[user] = 0;
        totalPaidNative18 += amountNative18;

        (bool ok,) = user.call{value: amountNative18}("");
        if (!ok) revert PayoutFailed();

        // A full-gas payout to the holder's OWN address just succeeded. That is
        // the identical probe {reclaimStranded} clears on - same gas, same
        // address - so it must clear here too, and its silence here was the
        // defect. After the call, per {_clearStranded}.
        _clearStranded(user, CLEAR_PAID_OWN_ADDRESS);

        emit Claimed(user, msg.sender, amountNative18);
    }

    /// @notice Send YOUR OWN dividends to an address you nominate. Callable only
    ///         by the holder the dividends belong to.
    /// @dev The recovery path for a holder that cannot receive. Arc enforces a
    ///      blocklist on native transfers at the node level, so a blocklisted
    ///      holder fails {withdrawDividendsFor} (parks), fails {claim} (reverts),
    ///      and would otherwise have its dividends stranded permanently - there
    ///      is no owner, no sweep, and this is a non-upgradeable clone.
    ///
    ///      This does NOT weaken the immutability promise. It cannot redirect
    ///      anyone else's dividends and it cannot change where future dividends
    ///      accrue: `msg.sender` still earns to its own share, and only value
    ///      already settled to `msg.sender` moves. A blocklisted address can
    ///      still SIGN; it just cannot receive.
    ///
    ///      Repeatable, not a one-time fix: the holder keeps its share and keeps
    ///      accruing, so it will need to call this again for each new accrual.
    function claimTo(address destination) external nonReentrant returns (uint256 amountNative18) {
        if (destination == address(0)) revert ArgusErrors.ZeroAddress();

        _settle(msg.sender);

        amountNative18 = pending[msg.sender];
        if (amountNative18 == 0) revert NothingToClaim();

        pending[msg.sender] = 0;
        totalPaidNative18 += amountNative18;

        (bool ok,) = destination.call{value: amountNative18}("");
        if (!ok) revert PayoutFailed();

        // THE EVIDENCE HERE IS DIFFERENT, AND THE DIFFERENCE IS THE WHOLE POINT.
        //
        // This payout went to `destination`, not to `msg.sender`, and the reason
        // this function exists is that `msg.sender` CANNOT receive. So "the
        // payout succeeded" proves nothing about the holder, and clearing on
        // that reading would clear the marker on exactly the population the
        // marker's literal sentence is true for.
        //
        // What the clear rests on instead: `msg.sender` demonstrably MADE AN
        // OUTBOUND CALL - it is executing one right now - and the class
        // {reclaimStranded} serves is a contract that can neither call nor
        // receive. A holder that can call was never stranded; {claimTo} is its
        // exit and it has just used it. The marker is therefore false of it, and
        // leaving it set would let a later single failure fold a holder that has
        // a working exit.
        //
        // WHAT WOULD BREAK THIS. A relayed or signature-authorised {claimTo} - a
        // holder authorising an operator to route its dividends - makes
        // `msg.sender` somebody other than the holder, at which point the
        // "it could call" evidence evaporates while this line stays, and a
        // blocklisted holder becomes permanently un-reclaimable: it stays in the
        // denominator and diverts a fixed fraction of every future deposit into
        // a hole, which is finding M-2's compounding half re-opened. If that
        // feature is ever added, this clear must be gated on the holder itself
        // being the caller, or removed. `test_hazard41_theClearMeansCouldCall_notCouldReceive`
        // is positioned on exactly that seam.
        //
        // `destination`'s own marker, if it has one, is deliberately untouched:
        // it did not call anything, it was named by somebody else, and no
        // conclusion about it follows from this transaction. See
        // `test_hazard41_claimToDoesNotTouchTheDestinationsMarker`.
        _clearStranded(msg.sender, CLEAR_CALLER_COULD_CALL);

        emit ClaimedTo(msg.sender, destination, amountNative18);
    }

    /// @inheritdoc IArgusDividendTracker
    /// @dev Audit finding M-2, and the last hole in the four exits above. The
    ///      docstring on {claimTo} justifies itself on "a blocklisted address can
    ///      still SIGN". That is true of an EOA and false of a contract, and the
    ///      class it is false for is not exotic: a SECONDARY Uniswap v3 pool at a
    ///      non-canonical fee tier is the obvious one, since only `mainPool` is
    ///      excluded from shares. Such a pool holds the token, earns dividends,
    ///      has no `receive()`, and cannot be made to call anything - so
    ///      {withdrawDividendsFor} parks, {distributeDividend} skips, {claim}
    ///      reverts and {claimTo} is unreachable. With no owner and no sweep the
    ///      value is gone, and the compounding half is worse than the principal:
    ///      the address stays in the denominator forever and diverts a fixed
    ///      fraction of every future deposit into the same hole.
    ///
    ///      Note the class this deliberately does NOT serve. A contract that can
    ///      make arbitrary calls - a vault, a bridge, a 4337 account - is not
    ///      stuck at all: it can call {claimTo} itself and name a payable
    ///      address. Only a contract that cannot call and cannot receive is
    ///      stranded, and that is what the code check and the two live probes
    ///      below are shaped to identify.
    ///
    ///      WHY TWO PROBES A MONTH APART, rather than the audit's "after K failed
    ///      attempts". A failure counter is the wrong instrument, and cheaply so:
    ///      every automated path here forwards only PAYOUT_GAS_STIPEND, so ANY
    ///      contract with a non-trivial `receive()` - a perfectly payable one -
    ///      fails it, and an attacker could run such a counter to K inside a
    ///      single transaction against a holder that {claim} would pay without
    ///      complaint. So the gate is not a count of anything. It is a live
    ///      full-gas payout attempt, made here, right now: if the holder CAN be
    ///      paid it simply is paid, and there is nothing left to reclaim. Only a
    ///      holder that fails that attempt twice, a whole {STRANDED_GRACE} apart,
    ///      is treated as stranded - which additionally protects a contract that
    ///      is merely down for a while, and lets a recovery inside the window
    ///      clear the marker rather than punish it.
    ///
    ///      WHAT IT CANNOT DO, which is the property to check this against: it
    ///      cannot move value to the caller. The reclaimed amount goes into
    ///      `accPerShareX128` for the REMAINING shareholders, so a caller holding
    ///      no share receives nothing at all and a caller holding a share
    ///      receives its pro-rata slice and no more - the identical treatment it
    ///      would get from an ordinary deposit. It cannot be aimed at an EOA. It
    ///      cannot be aimed at a contract that is payable. It cannot be aimed at
    ///      a holder whose settled balance is zero. The residual, stated rather
    ///      than hidden: a shareholder holding most of the supply does capture
    ///      most of a genuinely stranded holder's dividends, because pro-rata is
    ///      what pro-rata means. The alternative was leaving the value where
    ///      nobody at all can reach it.
    ///
    ///      The exclusion is the other half of the fix and it is PERMANENT, with
    ///      no owner to undo it. That is the price of closing the compounding
    ///      half: an address that has twice proven it cannot be paid would
    ///      otherwise re-strand a share of every deposit that follows, and each
    ///      round would need its own month. A contract that later becomes payable
    ///      keeps every wei it had already earned - {_exclude} settles before it
    ///      zeroes - and stops earning from that point.
    function reclaimStranded(address user)
        external
        nonReentrant
        returns (uint256 paidNative18, uint256 redistributedNative18)
    {
        if (user == address(0)) revert ArgusErrors.ZeroAddress();
        // An EOA always has an exit: it can sign {claimTo} even when Arc's
        // node-level blocklist stops it receiving. Refusing them here is what
        // keeps this function away from ordinary holders entirely.
        if (user.code.length == 0) revert NotAContract();

        _settle(user);

        uint256 amountNative18 = pending[user];
        if (amountNative18 == 0) revert NothingToClaim();

        // Effects before the call, undone on the branch that keeps the money
        // owed, exactly as {_withdrawFor} does it.
        pending[user] = 0;

        // FULL gas: the whole point is to find out whether this holder can be
        // paid at all, and the stipend answers a different question. Return data
        // is discarded in assembly for the H-2 reason documented in
        // {_withdrawFor} - here it also stops a ~96KB revert payload from
        // out-of-gassing the probe and making an unpayable holder look payable
        // in the one direction that would matter.
        //
        // `gas()` means the CALLER picks the budget, so the obvious question is
        // whether a caller can starve a payable holder into a false failure and
        // reclaim from it. The arithmetic says no by a wide margin: EIP-150
        // leaves the callee 63/64 of what remains, and the redistribute tail
        // below costs roughly 55-60k, so manufacturing a failure needs a victim
        // whose `receive()` costs more than about 3.8M gas AND a caller willing
        // to supply exactly that much and no more - twice, a month apart. A
        // `receive()` that expensive cannot be paid by anyone, by any route,
        // which is the definition of the class this function serves.
        bool ok;
        assembly ("memory-safe") {
            ok := call(gas(), user, amountNative18, 0, 0, 0, 0)
        }

        if (ok) {
            totalPaidNative18 += amountNative18;
            // Was an inline `if (strandedSince[user] != 0) strandedSince[user] = 0;`
            // and was the ONLY clear in the contract. Routed through the shared
            // helper so this site cannot drift away from the other four.
            _clearStranded(user, CLEAR_PAID_OWN_ADDRESS);
            emit Claimed(user, msg.sender, amountNative18);
            return (amountNative18, 0);
        }

        // `+=` rather than `=`: the failed call reverted its own state changes,
        // so nothing can have been credited in between today - but assignment
        // would silently clobber such a credit if a future path ever allowed
        // one, and this is the branch where being wrong loses a holder's money.
        pending[user] += amountNative18;

        uint64 since = strandedSince[user];
        if (since == 0) {
            strandedSince[user] = uint64(block.timestamp);
            emit StrandedProbed(user, amountNative18, block.timestamp + STRANDED_GRACE);
            return (0, 0);
        }

        uint256 readyAt = uint256(since) + STRANDED_GRACE;
        if (block.timestamp < readyAt) {
            emit StrandedProbed(user, amountNative18, readyAt);
            return (0, 0);
        }

        // Twice unpayable at full gas, a grace window apart. Fold it back.
        // `-=` for the mirror image of the reason above: it removes exactly what
        // was restored and nothing else, where `= 0` would swallow any balance
        // that had arrived by another route.
        pending[user] -= amountNative18;

        // BEFORE the fold, not after: a holder that still counted in the
        // denominator would earn back a slice of its own reclaimed dividends and
        // strand that slice too.
        _exclude(user);

        // The marker is retired with the balance it guarded. State the reason
        // explicitly, because the tempting one is wrong: this is NOT "the clear
        // fires because `pending` reached zero" - that rule would be keyed on
        // state, and this is the one branch where the holder has been PROVEN
        // unpayable, so a balance-keyed clear would be backwards here. The
        // reason is that a marker outliving the condition it names is what this
        // audit item is about, and this one outlives it too.
        //
        // Measured INERT today, and reported that way rather than dressed up as
        // a live finding: {_exclude} pins the share at zero, {setShare}
        // short-circuits on `_excluded`, so nothing can accrue to `pending`
        // again and this function can never get past its {NothingToClaim} guard
        // for this address. It matters for one future: the day anybody makes
        // exclusion reversible, a STALE marker arms an immediate re-fold with no
        // grace at all, while a cleared one gives the re-included holder the
        // full {STRANDED_GRACE} it is owed. Clearing is the safe direction and
        // costs one warm `SSTORE` on a slot this branch has already read.
        _clearStranded(user, CLEAR_REDISTRIBUTED);

        uint256 remaining = totalShares;
        if (remaining == 0) {
            // Nobody left to divide it among. Bank it under the ordinary rules
            // rather than inventing a second holding place, so it leaves by
            // {_deposit} or {flushBank} like any other banked value.
            if (heldNative18 == 0) heldSince = uint64(block.timestamp);
            heldNative18 += amountNative18;
            emit DepositHeld(amountNative18, heldNative18);
        } else {
            // Never `totalDepositedNative18`: this value was counted as deposited
            // when it arrived, and counting it twice would make
            // {unfundedNative18} report a shortfall that does not exist.
            // `totalPaidNative18` stays put for the same reason - nothing left
            // the contract.
            accPerShareX128 += (amountNative18 << 128) / remaining;
            // Publishes the accumulator for the same reason {flushBank} does:
            // {Deposited} is what an indexer reads it from, and an advance it
            // never sees is an entitlement it never credits.
            emit Deposited(0, accPerShareX128);
        }

        emit StrandedRedistributed(user, amountNative18, remaining);
        return (0, amountNative18);
    }

    /// @inheritdoc IArgusDividendTracker
    /// @dev `skipped` counts every entry that produced no payment - zero address,
    ///      nothing owed, or a send that failed. A failure is one skipped entry,
    ///      never an aborted batch.
    function distributeDividend(address[] calldata users)
        external
        nonReentrant
        returns (uint256 paidNative18, uint256 skipped)
    {
        uint256 n = users.length;
        if (n > MAX_BATCH) revert BatchTooLarge();

        for (uint256 i; i < n;) {
            uint256 got = _withdrawFor(users[i]);
            if (got == 0) {
                unchecked {
                    ++skipped;
                }
            } else {
                paidNative18 += got;
            }
            unchecked {
                ++i;
            }
        }
    }

    /// @dev Effects land before the send and are undone on failure, so a hostile
    ///      recipient cannot be paid twice; every external entrypoint that
    ///      reaches this is `nonReentrant` on top of that.
    function _withdrawFor(address user) internal returns (uint256 amountNative18) {
        if (user == address(0)) return 0;

        _settle(user);

        amountNative18 = pending[user];
        if (amountNative18 == 0) return 0;

        pending[user] = 0;
        totalPaidNative18 += amountNative18;

        // Stipend-capped ON PURPOSE, and it must stay that way: this is the path
        // a keeper batches 200 holders through, and forwarding all gas would let
        // one hostile `receive()` eat 63/64 of the keeper's transaction. A holder
        // that legitimately needs more gas is paid by {claim} instead.
        // ASSEMBLY, for gas rather than for style, and it closes a griefing
        // vector rather than shaving a constant.
        //
        // The high-level form - `(bool ok,) = user.call{...}("")` - copies the
        // callee's return data into freshly allocated memory even though the
        // `bytes` half is discarded, and the free-memory pointer never rewinds
        // inside a batch loop. The stipend bounds what the CALLEE spends, not
        // what the CALLER is billed. A recipient that reverts with ~96KB of
        // return data therefore forces THIS contract to expand its own memory by
        // ~3,000 words per holder, and memory is priced n^2/512.
        //
        // Measured: 20 such holders take a batch from 2.5M to 9.8M gas, and 40
        // take it to 33.7M - past Arc's 30M block limit. Roughly forty minimal
        // contracts, well under $0.10 to deploy, each holding just enough to
        // clear `minimumShareBalance`, make every keeper batch built from the
        // holder list permanently unmineable. It fails as an out-of-gas, which
        // looks like a batch that is too big rather than like an attack.
        // Discarding the return data outright makes the cost strictly linear at
        // about 120k per holder.
        //
        // The argument order is (gas, address, value, inOffset, inSize,
        // outOffset, outSize). Getting `value` wrong here would send nothing
        // while still returning ok == true, which marks a holder paid and pays
        // them nothing - the worst failure this function has - so the tests
        // assert the RECIPIENT'S BALANCE moved, never merely that the call
        // succeeded. A constant cannot be read from inline assembly, hence the
        // local.
        uint256 stipend = ArgusConstants.PAYOUT_GAS_STIPEND;
        bool ok;
        assembly ("memory-safe") {
            ok := call(stipend, user, amountNative18, 0, 0, 0, 0)
        }
        if (!ok) {
            // Mandatory on Arc, not defensive. Arc has TWO blocklists and only
            // one governs this line: the CONTRACT-level one that `0x3600` checks
            // on `transferFrom`'s spender is irrelevant to a native send, but the
            // NODE-level one is enforced on native value transfers below the EVM,
            // so a payout to a blocked holder fails however this is written.
            // Bubbling it would take the other 199 holders in the batch down too.
            //
            // Nothing on a fork reproduces the node-level rule, so the tests
            // stand this in with a `receive()` that reverts. That exercises this
            // branch faithfully; it is not evidence about the blocklist itself.
            // WRITES NOTHING TO `strandedSince`, deliberately, and this is the
            // half of the old gas comment that survives being measured. A
            // stipend failure is routine for any contract with a non-trivial
            // `receive()` and is evidence of nothing; stamping here would let an
            // attacker call this permissionless batch twice, a month apart, and
            // fold the balance of a holder {claim} pays without complaint. The
            // gate is not a count of failures - see {reclaimStranded}.
            pending[user] = amountNative18;
            totalPaidNative18 -= amountNative18;
            emit ClaimFailed(user, amountNative18);
            return 0;
        }

        // A payout to the holder's OWN address succeeded at a 30,000-gas
        // stipend. That is direct evidence against what the marker asserts -
        // "could not be reached by ANY route" - because this WAS a route and it
        // worked. This path staying silent while {reclaimStranded}'s cleared was
        // the least defensible part of the defect, since this is the only path
        // that runs unattended.
        //
        // IT IS NOT EVIDENCE THAT A FULL-GAS PAYOUT WOULD SUCCEED. This comment
        // used to say "anything payable at 30k is payable at full gas", making
        // the stipend STRICTLY STRONGER evidence than the full-gas probe. That
        // is a false universal and an independent audit constructed the
        // counter-example: a `receive()` that reverts above a gas threshold is
        // payable at the stipend and unpayable at full gas, so for that holder
        // the stipend is strictly WEAKER evidence. Reproduced and run in
        // `test_f6_aHolderPayableAtTheStipendCanBeUnpayableAtFullGas`. The clear
        // does not need the stronger claim, and it no longer makes it.
        //
        // The cost is one cold `SLOAD` per paid holder - +2.783% on a 200-holder
        // batch of cold EOAs, measured, not projected - plus an `SSTORE` and a
        // `LOG2` on the holders that actually carry a marker, measured on a
        // clean cold slot at BETWEEN 1,741 AND 4,541 GAS EACH, which at 200 of
        // them is the banded ceiling in the `strandedSince` natspec.
        //
        // 🔴 A BAND BECAUSE THIS ONE READING IS TOOLCHAIN-DEPENDENT, AND IT IS
        // THE ONLY NUMBER IN THIS FILE THAT IS. `test_ceiling_d` in
        // {ArgusBatchGasCeilingTest} prints 4,541 on the machine that first took
        // it and 1,741 under forge 1.5.1-stable (commit `b0a9dd9`), from
        // identical source at the same pinned solc. That test's own comment
        // carries both readings and the reason its floor was widened from 2,000
        // to 500: the clear's `SSTORE` goes non-zero to zero and earns a refund,
        // and `gasleft()` does not model refunds, so how much of one surfaces is
        // a property of the revm build. Everything else here is measured without
        // `vm.cool` and reproduces to the gas.
        //
        // The 2.6x spread does not reach any decision this contract makes. It is
        // 560,000 gas across a full 200-batch against a 30M block, the batch fits
        // on both readings, and {MAX_BATCH} is pinned at 200 regardless. AFTER
        // the send, never before:
        // this function does not revert on failure, so a pre-call clear would
        // survive one. {_clearStranded} carries that argument in full.
        _clearStranded(user, CLEAR_PAID_OWN_ADDRESS);

        emit Claimed(user, msg.sender, amountNative18);
    }

    // ------------------------------------------------------------------ views --

    function shareOf(address user) external view returns (uint256) {
        return _share[user];
    }

    function rewardDebtX128Of(address user) external view returns (uint256) {
        return _debtX128[user];
    }

    /// @inheritdoc IArgusDividendTracker
    /// @dev The PERMANENT exclusion set only. The `minimumShareBalance` dust
    ///      filter is a separate, balance-dependent rule that would need a token
    ///      read to answer here; it shows up in {shareOf} instead.
    function isExcluded(address account) external view returns (bool) {
        return _excluded[account];
    }

    /// @notice Dividends owed to holders that the contract is not yet holding.
    ///         Always zero unless a depositor under-funded the tracker.
    function unfundedNative18() external view returns (uint256) {
        uint256 owed = totalDepositedNative18 - totalPaidNative18;
        uint256 funded = address(this).balance;
        return owed > funded ? owed - funded : 0;
    }

    /// @dev Accepts stray native without accounting for it. Deliberately NOT
    ///      routed into {_deposit}: the accumulator must only ever advance from
    ///      the processor's dividend bucket, and on Arc an inbound ERC-20 USDC
    ///      transfer is a native transfer, so a reverting receive() risks
    ///      bricking a payment path that has nothing to do with dividends.
    receive() external payable {}
}
