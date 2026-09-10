// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {VmSafe} from "forge-std/Vm.sol";

import {ArgusV4HookedLocker} from "../src/ArgusV4HookedLocker.sol";
import {ArgusV4HookedPortal} from "../src/ArgusV4HookedPortal.sol";
import {ArgusV4HookedSplitter} from "../src/ArgusV4HookedSplitter.sol";
import {ArgusV4LaunchConfig, RewardMode} from "../src/ArgusV4LaunchConfig.sol";
import {ArgusV4LaunchToken} from "../src/ArgusV4LaunchToken.sol";
import {IV4PoolManager, IV4PositionManagerPad, IV4StateView} from "../src/ArgusV4Portal.sol";
import {ArgusV4RewardTracker} from "../src/ArgusV4RewardTracker.sol";
import {ArgusV4HookFlags, ArgusV4TaxHook} from "../src/ArgusV4TaxHook.sol";
import {ArgusUnits} from "../src/libraries/ArgusUnits.sol";
// 🔴 BOTH LINKED LIBRARIES ARE IMPORTED HERE AND NEITHER IS DECORATION. Each is
// reached from `ArgusV4HookedPortal` by DELEGATECALL and each has its own
// identity guard in {_preflight}. `ArgusV4Curve` appeared ZERO times in this file
// before that guard was written, while the Portal has linked it at three sites
// since `e5ab247`.
import {ArgusV4Curve} from "../src/libraries/ArgusV4Curve.sol";
import {ArgusV4DevBuy} from "../src/libraries/ArgusV4DevBuy.sol";

/// @title DeployArgusV4Hooked
/// @notice The one-time infrastructure deploy for the Argus v4 **HOOKED** line:
///         the reward-config registry, three clone implementations, the launch
///         token implementation and the {ArgusV4HookedPortal} that mints from
///         them.
///
/// @dev THIS FILE EXISTS BECAUSE NOTHING ANYWHERE CONSTRUCTS THE HOOKED LINE.
///      Measured on this branch before it was written: `new ArgusV4HookedPortal`
///      has ZERO occurrences outside `test/`, and `new ArgusV4TaxHook` has zero
///      occurrences ANYWHERE INCLUDING `test/` - which is not the same finding
///      and is the first thing this header has to correct.
///
///      ------------------------------------------------------------------
///      🔴 CORRECTION TO THE BRIEF: THIS SCRIPT DOES NOT DEPLOY A HOOK, AND NO
///         SCRIPT CAN. THE HOOK IS PER-LAUNCH AND THE PORTAL DEPLOYS IT.
///      ------------------------------------------------------------------
///      The build brief for this file asked it to "mine and deploy the hook" as
///      a sixth infrastructure contract. That is not the architecture, and the
///      grep that motivated it answers a different question than the one it was
///      used for: `new ArgusV4TaxHook` is absent because the hook is NEVER
///      constructed by a `new` expression. It is raw CREATE2, from
///      `type(ArgusV4TaxHook).creationCode`, inside
///      `ArgusV4HookedPortal._deployHook` (`:783`), once per launch, against a
///      salt the LAUNCHER mines - and its init code depends on that launch's own
///      splitter clone address and that launch's `taxBps`, neither of which
///      exists at infrastructure-deploy time.
///
///      `ArgusV4TaxHook`'s own header states the reason and it is a bound on
///      blast radius rather than an implementation detail: "this hook is
///      deployed ONCE PER LAUNCH, at a CREATE2 address mined for this launch's
///      configuration, so a defect in it costs ONE token rather than every token
///      the line ever launched."
///
///      So there is no hook address for this script to produce, and a script
///      that produced one would be producing an orphan. WHAT THIS SCRIPT DOES
///      INSTEAD, and it is the part that actually protects the mining:
///
///        1. IT PINS THE HOOK'S PROVENANCE TO THE PORTAL THAT JUST LANDED.
///           {_assertHookProvenance} asks the DEPLOYED Portal for
///           `hookInitCodeHash(splitter, taxBps, taxBps)` and compares it against the
///           same hash rebuilt from THIS repository's compiled
///           `type(ArgusV4TaxHook).creationCode`. That single equality is what
///           says the Portal now on chain will CREATE2 this repository's hook
///           and not some other build of it. See {_assertHookProvenance} for
///           what it does and does not prove.
///        2. IT PROVES THE PORTAL'S OWN MINING PREDICATE BOTH WAYS, live,
///           against the deployed contract: a mined salt is accepted and an
///           unmined one is refused. A predicate that only ever says yes is not
///           a predicate.
///        3. IT SHIPS THE MINER ITSELF, {mineHookSalt}, so the operator, the
///           front end and the rehearsal test all use ONE implementation that
///           asks the Portal for the init-code hash rather than rebuilding it.
///
///      Everything the brief asked for about the hook is therefore delivered -
///      the exact 14-bit target, the mining against the actual compiled creation
///      code, the three readers agreeing, the loud failure - but in the two
///      places it can be true: here for the Portal's half, and in
///      `test/fork/DeployArgusV4HookedScript.t.sol` for the launch's half, where
///      a real hook is really CREATE2'd and really bound.
///
///      ------------------------------------------------------------------
///      TEN ARGUMENTS, AND SEVEN OF THEM ARE SILENT WHEN MISWIRED
///      ------------------------------------------------------------------
///      `ArgusV4HookedPortal`'s constructor takes ten arguments where the
///      hookless `ArgusV4Portal` takes eight. The two extras are `splitterImpl_`
///      and `quoteAsset_`, and `lockerTreasuryBps` was renamed `treasuryBps`.
///      The constructor defends five of the ten and no more. MEASURED against
///      the constructor body, argument by argument:
///
///        poolManager_      LOUD.   `stateView_.poolManager()` must equal it.
///        stateView_        LOUD.   Same check, from the other side.
///        quoteAsset_       LOUD.   Pinned: `!= ArgusUnits.USDC` reverts.
///        tokenImpl_        HALF.   Must have code AND must self-report the same
///                                  `quoteAsset()`. A DIFFERENT contract with a
///                                  `quoteAsset()` returning `0x3600` passes.
///        positionManager_  SILENT. Non-zero and nothing else. It is not checked
///                                  against the PoolManager, unlike the
///                                  StateView. Every launch's LP position is
///                                  minted and held here.
///        lockerImpl_       SILENT. Code, and nothing else.
///        splitterImpl_     SILENT. Code, and nothing else.
///        treasury_         SILENT. Non-zero, and nothing else.
///        treasuryBps_      SILENT INSIDE `[1, 3000]`.
///        devBuyMaxBps_     HALF.   ZERO IS REFUSED, loudly and by name in the
///                                  constructor's own comment, because a ceiling
///                                  of zero is a feature switch wearing a bound.
///                                  Anything in `[1, 10000]` is silent.
///
///      🔴 AND THE WORST SINGLE TYPO IS A PAIR SWAP THE COMPILER CANNOT SEE.
///      `tokenImpl_`, `lockerImpl_`, `splitterImpl_`, `quoteAsset_` and
///      `treasury_` are five bare `address` arguments in a row, so every
///      permutation of them typechecks. Most permutations happen to be loud -
///      swapping `tokenImpl_` with either clone impl trips the `quoteAsset()`
///      cross-check, because `ArgusV4HookedLocker` and `ArgusV4HookedSplitter`
///      both HAVE a `quoteAsset()` getter and it answers `address(0)` on an
///      uninitialized implementation. EXACTLY ONE PERMUTATION IS SILENT:
///      swapping `lockerImpl_` with `splitterImpl_`. Both have code, neither is
///      read again, and the Portal deploys, launches and verifies its own
///      position while cloning a splitter where a locker belongs. That is
///      `test_C6` and it is why {_postflight} reads all six addresses back.
///
///      🔴 THE DEV BUY ADDED A SECOND SUCH PAIR, AND IT IS NOT AN ADDRESS ONE.
///      `treasuryBps_` and `devBuyMaxBps_` are two adjacent `uint16`s, so
///      transposing them typechecks exactly as the address run does. It is worse
///      than the address swap in one respect and better in another: worse,
///      because both values are plausible small numbers rather than addresses a
///      human eye can tell apart in a diff; better, because most transpositions
///      land outside `treasuryBps`'s `[1, 3000]` and revert. The survivors are
///      the ones to fear - a reviewed `(1000, 2000)` transposed to `(2000, 1000)`
///      is inside both bounds, doubles the protocol's cut of every token this
///      Portal ever launches, halves the dev-buy ceiling, and has no setter. The
///      defence is not the compiler and not the constructor: it is
///      {INTENDED_TREASURY_BPS} and {INTENDED_DEV_BUY_MAX_BPS}, checked
///      separately in {_preflight} and read back separately in
///      {_assertPortalArguments}. A transposition fails BOTH checks by name.
///
///      ------------------------------------------------------------------
///      WHAT THE ASSERTIONS GUARANTEE - THE SAME PRECISE STATEMENT AS v1
///      ------------------------------------------------------------------
///      `forge script` simulates the WHOLE script against forked live state and
///      only then broadcasts the transactions it recorded. A `require` in
///      {_preflight} or {_postflight} that fails aborts the run with NOTHING
///      broadcast. That is the protection: the assertions gate the broadcast,
///      not each individual transaction.
///
///      IT IS NOT PER-TRANSACTION ATOMICITY AND THIS FILE DOES NOT CLAIM IT.
///      Six `new` expressions are six transactions. `--skip-simulation` and
///      `--resume` both route around the gate; `DEPLOY_V4.md` forbids them and
///      says why.
///
///      ------------------------------------------------------------------
///      EVERY ASSERTION READS BACK OFF THE DEPLOYED CONTRACT
///      ------------------------------------------------------------------
///      Comparing the local variables this script just passed to the
///      constructors would prove that the script's own arithmetic is
///      self-consistent and nothing else. `require(p.tokenImpl() == d.tokenImpl)`
///      is a question asked of the chain; `require(d.tokenImpl == d.tokenImpl)`
///      is decoration. Every one of the assertions in {_postflight} is of the
///      first kind, and each is shown to fire by a negative control in
///      `test/fork/DeployArgusV4HookedScript.t.sol` and shown to be LOAD-BEARING
///      by a mutant in `tools/v4-hooked-deploy/mutants.json` that deletes it and
///      watches a bad deploy pass.
///
///      ------------------------------------------------------------------
///      HOW TO RUN IT
///      ------------------------------------------------------------------
///      Rehearse first. The fork test drives THIS script's own functions - not a
///      copy of them - against real Arc state, then mines a hook salt, launches
///      a token through the Portal it built, and reads the hook, the splitter,
///      the locker and the pool back:
///
///        forge test --match-path 'test/fork/DeployArgusV4HookedScript.t.sol' -vv
///
///      Then broadcast:
///
///        forge script script/DeployArgusV4Hooked.s.sol --rpc-url $ARC_RPC_URL \
///          --broadcast --private-key $ARK_DEPLOYER_KEY
///
///      NOTHING HERE MOVES USDC OR ANY TOKEN. Six `new` expressions and the
///      external view calls the Portal's constructor and this script's own
///      assertions make.
contract DeployArgusV4Hooked is Script {
    /*//////////////////////////////////////////////////////////////
                       THE CHAIN AND THE v4 STACK
    //////////////////////////////////////////////////////////////*/

    /// @dev Arc mainnet. Hardcoded for the same reason `DeployArgusV4` hardcodes
    ///      it: this script publishes permanent public contracts, so pointing it
    ///      at the wrong chain by typo is not an acceptable failure mode. A fork
    ///      reports the forked chain's id, so a rehearsal satisfies it for free.
    uint256 internal constant ARC_CHAIN_ID = 5042;

    /// @dev The Uniswap v4 PoolManager singleton on Arc. 24,009 bytes.
    ///
    ///      🔴 A SECOND CONTRACT ON THIS CHAIN CARRIES THIS RUNTIME'S EXACT SIZE
    ///      (`0x5C72fBE6...`). The two are the same compiled contract deployed
    ///      twice; `DeployArgusV4`'s header records the full resolution. What
    ///      tells them apart is that the live StateView and the live
    ///      PositionManager both NAME this one, which is what {_preflight}
    ///      checks and what makes these four addresses one deployment rather
    ///      than four plausible addresses that happen to have code.
    address internal constant POOL_MANAGER = 0x8366a39CC670B4001A1121B8F6A443A643e40951;

    /// @dev 23,877 bytes. `name()` = "Uniswap v4 Positions NFT".
    ///
    ///      🔴 THE HOOKED PORTAL'S CONSTRUCTOR DOES NOT CHECK THIS ONE AT ALL
    ///      beyond non-zero - it cross-checks the StateView and not the
    ///      PositionManager - and it is the contract that will hold every
    ///      launch's LP position and pay every LP fee this line ever earns. So
    ///      the cross-check below is not redundant with anything on chain.
    address internal constant POSITION_MANAGER = 0x6049c9a0e26405C0985f9E3685C87d0aE917f82B;

    /// @dev 3,531 bytes. Read-only view onto the PoolManager's `extsload`. The
    ///      Portal's own constructor re-checks `stateView.poolManager()`.
    address internal constant STATE_VIEW = 0xF3334192D15450CdD385c8B70e03f9A6bD9E673b;

    /// @dev Arc's ERC-20 view onto the native USDC balance, at 6 decimals.
    ///
    ///      UNLIKE THE HOOKLESS LINE, THE PORTAL PINS THIS ITSELF: its
    ///      constructor reverts unless `quoteAsset_ == ArgusUnits.USDC`. So this
    ///      constant is not the last line of defence here. It is still passed
    ///      from one place to BOTH the token implementation and the Portal, for
    ///      the reason the hookless script gives: one constant, two
    ///      constructors, and no second source to drift from.
    address internal constant QUOTE_ASSET = ArgusUnits.USDC;

    /// @dev What {QUOTE_ASSET} must answer to `decimals()`. It is the assumption
    ///      every "on the intended deployment" statement in the hooked line's
    ///      audit and remediation rests on, and none of them could read it from
    ///      this repository before a deploy artifact for this line existed.
    uint8 internal constant QUOTE_DECIMALS = 6;

    /*//////////////////////////////////////////////////////////////
                          THE HOOK'S 14-BIT TARGET
    //////////////////////////////////////////////////////////////*/

    /// @notice `0x2044` - BEFORE_INITIALIZE | AFTER_SWAP |
    ///         AFTER_SWAP_RETURNS_DELTA, and NOTHING ELSE.
    ///
    /// @dev WRITTEN AS A LITERAL HERE, ON PURPOSE, AND CHECKED AGAINST THE
    ///      LIBRARY IN {_preflight}. It is the same discipline as
    ///      {INTENDED_TREASURY_BPS}: a constant reviewed as source, compared
    ///      against the value the code will actually use, so that the two have to
    ///      be edited together. `require(x == x)` would prove nothing;
    ///      `require(0x2044 == ArgusV4HookFlags.REQUIRED)` proves that the number
    ///      three contracts turn on is the number a human reviewed.
    ///
    ///      🔴 IT IS AN EXACT 14-BIT EQUALITY AND NOT A SUBSET TEST, because
    ///      Uniswap's `Hooks.validateHookPermissions` compares all fourteen flags
    ///      with `!=`. An address carrying 0x2044 PLUS one more bit is not a
    ///      superset that happens to work; it is a different hook the PoolManager
    ///      calls differently.
    uint160 internal constant HOOK_FLAGS_REQUIRED = 0x2044;

    /// @dev The three readers of {ArgusV4HookFlags-REQUIRED} and where each one
    ///      is proved to agree. Recorded here because they are deployed at
    ///      different times and no single instrument sees all three:
    ///
    ///        `ArgusV4TaxHook:239`        (`REQUIRED_FLAGS`, and `:380` in its
    ///                                    own constructor) - tied to this
    ///                                    repository by {_assertHookProvenance},
    ///                                    and EXECUTED in `test_H1`/`test_H2`.
    ///        `ArgusV4HookedLocker:310`   (`bindPosition`) - tied to this
    ///                                    repository by the runtime-code identity
    ///                                    check on `lockerImpl`, and EXECUTED
    ///                                    both ways in `test_H4`/`test_H5`.
    ///        `ArgusV4HookedPortal:796`   (`_deployHook`) and `:1026`
    ///                                    (`predictHook`) - probed live on the
    ///                                    deployed Portal by
    ///                                    {_assertHookPredicate}.
    ///
    ///      A probe value for the provenance and predicate checks. Any legal tax
    ///      works; 500 is used because it is the value the hooked line's own
    ///      fork suites launch at, so a disagreement here and a disagreement
    ///      there are the same disagreement.
    uint16 internal constant HOOK_PROBE_TAX_BPS = 500;

    /*//////////////////////////////////////////////////////////////
                     THE COMPILATION THIS DEPLOY PINS
    //////////////////////////////////////////////////////////////*/
    //
    // 🔴 WHY THESE ARE HERE AND NOT ONLY IN `foundry.toml`.
    //
    // The hook address a launch produces is a function of the hook's INIT CODE,
    // and a `PoolKey` marries a pool to its hook forever - a different hook is a
    // different `PoolId` with no liquidity in it, and `AUDIT_HOOK_PERMANENCE.md`
    // drove twenty-one relocation routes and found none that works. Mining is
    // cheap, so re-mining is not the hazard. THE HAZARD IS SILENT DIVERGENCE
    // LATER: someone recompiles this repository months from now to verify the
    // source, gets different creation code because the optimizer runs or the EVM
    // version moved, derives a different address, and concludes the deployment
    // is not what it says it is - or worse, concludes the opposite.
    //
    // On Arc that is not a remote scenario. `DEPLOYED.md` records that source
    // verification is IMPOSSIBLE on this chain today: arc-scan verifies through
    // Sourcify, and Sourcify lists Arc testnet (5042002) and not mainnet (5042).
    // So the only provenance this deployment will ever have is what this script
    // writes down.
    //
    // These three are asserted against the compiler's own metadata by
    // `test_F2`, which reads `out/ArgusV4TaxHook.sol/ArgusV4TaxHook.json` - the
    // artifact, not this file - so they cannot drift from the build silently.

    string internal constant SOLC_VERSION = "0.8.24";
    string internal constant EVM_VERSION = "cancun";
    uint256 internal constant OPTIMIZER_RUNS = 200;

    /// @dev The hook's build artifact. THE SAME PATH `test_F2` AND `test_F3`
    ///      READ, and it is in `foundry.toml`'s `fs_permissions` already because
    ///      of them. Read by {_refuseLinkedLibraryOverride}, which is also where
    ///      the "is this the right file" problem is handled.
    string internal constant HOOK_ARTIFACT = "out/ArgusV4TaxHook.sol/ArgusV4TaxHook.json";

    /// @dev What solc's canonical metadata carries when NO library map was
    ///      supplied to the compilation.
    ///
    ///      🔴 A BYTE MATCH, AND IT IS SOUND ONLY BECAUSE THE JSON IS CANONICAL.
    ///      solc emits metadata with sorted keys and no whitespace - that is the
    ///      form whose hash goes into the CBOR trailer - so `"libraries":{}`
    ///      appears exactly when the map is empty and cannot appear spelled any
    ///      other way. Verified against this tree's own artifacts: present in
    ///      `ArgusV4TaxHook`, `ArgusV4HookedPortal` and `ArgusV4Curve` on a clean
    ///      build.
    string internal constant EMPTY_LIBRARY_MAP = "\"libraries\":{}";

    /*//////////////////////////////////////////////////////////////
                                 BOUNDS
    //////////////////////////////////////////////////////////////*/

    /// @dev Floor on the deployer's balance, in native 18dp wei. Arc's native
    ///      asset IS USDC, so 1e18 wei reads as $1.
    ///
    ///      3e18, the same figure as `DeployArgusV4` and `DeployArgusInfra`. The
    ///      failure being guarded is asymmetric: preflight passes, five
    ///      contracts deploy, the Portal runs out of gas money, and the operator
    ///      holds five orphans and no pad. The hooked Portal's runtime is 21,757
    ///      bytes against the hookless Portal's, so this set is LARGER than the
    ///      one that cost 0.4132 USDC on the v3 line - the margin is wide, not
    ///      tight, but it is not as wide as it was.
    uint256 internal constant MIN_DEPLOYER_BALANCE = 3e18;

    /// @dev The ceiling `ArgusV4HookedPortal`'s constructor enforces, restated
    ///      here so the truncation guard in {_checkBps} bounds the value BEFORE
    ///      the `uint16` cast rather than after it.
    uint256 internal constant TREASURY_BPS_CEILING = 3_000;

    /// @dev The ceiling `ArgusV4HookedPortal`'s constructor enforces on the OTHER
    ///      `uint16`, restated for the same reason and NOT the same number. It is
    ///      `ArgusConstants.BPS`, the whole supply, because a Portal that wants no
    ///      cap says so by passing 10000 rather than by passing 0.
    ///
    ///      🔴 REUSING {TREASURY_BPS_CEILING} HERE WOULD REFUSE A LEGAL DEPLOY.
    ///      The two ceilings differ by more than 3x and the values they bound sit
    ///      next to each other in the constructor; the temptation to share one
    ///      constant is exactly the shape of the transposition hazard on the
    ///      contract header.
    uint256 internal constant DEV_BUY_MAX_BPS_CEILING = 10_000;

    /*//////////////////////////////////////////////////////////////
              🔴 THE ONE NUMBER `DEPLOY_V4.md` §2.1 REQUIRES
    //////////////////////////////////////////////////////////////*/

    /// @notice The protocol's share of both revenue streams, 10%.
    ///
    /// @dev 🔴 THIS IS THE ASSERTION `DEPLOY_V4.md` §2.1 MAKES A HARD
    ///      REQUIREMENT ON THIS SCRIPT, AND IT IS AN EXACT VALUE RATHER THAN A
    ///      RANGE. Quoting the requirement: "THE DEPLOY SCRIPT MUST ASSERT THE
    ///      EXACT INTENDED VALUE OF `treasuryBps` BEFORE IT BROADCASTS, AGAINST
    ///      A NUMBER WRITTEN DOWN SEPARATELY FROM THE ONE IT PASSES. Not a
    ///      range, not a bound, not a sanity check - the exact number."
    ///
    ///      WHY THE CONSTRUCTOR'S BOUND IS NOT ENOUGH, AND WHY IT GOT WORSE. The
    ///      constructor bounds `treasuryBps` to `[1, 3000]`. That bound was
    ///      `[1, 1000]` and was WIDENED on this very branch, because 10% is the
    ///      floor the client stated and 30% is a live possibility, so the old
    ///      ceiling forbade a deploy this line intends to make. Widening it cost
    ///      real typo coverage and the remediation says so: `[1, 1000]` would
    ///      have stopped a deploy that meant 1000 and typed 3000; `[1, 3000]`
    ///      will not, and 3000 is exactly the shape a fat finger produces from
    ///      1000 - one keystroke, three times the protocol's intended share of
    ///      every token this Portal ever launches, permanently, with no setter.
    ///
    ///      A RANGE CHECK CANNOT DISTINGUISH AN INTENDED 3000 FROM A MISTYPED
    ///      ONE. Only a script that was told which number was meant can. THE
    ///      SCRIPT IS NOW THE TYPO DEFENCE AND THE CONTRACT IS NOT.
    ///
    ///      It also catches the one failure the range check positively welcomes:
    ///      `ARGUS_V4_HOOKED_TREASURY_BPS=65536` truncates to `0` in a `uint16`,
    ///      and `0`... is refused by the constructor. `65537` truncates to `1`,
    ///      which the constructor ACCEPTS - a Portal paying its treasury one
    ///      basis point, forever, with every bound satisfied. {_checkBps} refuses
    ///      it before the cast; this refuses it after.
    ///
    ///      🔴 CHANGING THIS NUMBER IS A SOURCE CHANGE THAT HAS TO BE REVIEWED
    ///      AS ONE. That is the entire mechanism. If a 30% line is wanted, edit
    ///      this constant in a commit somebody reads, and re-run the rehearsal.
    uint16 internal constant INTENDED_TREASURY_BPS = 1_000;

    /// @notice The Portal's pointer admin, as reviewed: the client's SafeL2,
    ///         2-of-3.
    ///
    /// @dev 🔴 THE SAME MECHANISM AS {INTENDED_TREASURY_BPS} AND FOR A STRONGER
    ///      REASON. `admin` is `immutable` on the Portal with no transfer and no
    ///      renounce, so this address holds the line's only privileged role for
    ///      the life of the contract. The Portal's constructor checks it is
    ///      non-zero and nothing else - it cannot know which address was meant,
    ///      and eleven of its arguments are addresses.
    ///
    ///      CHANGING IT IS A SOURCE CHANGE THAT HAS TO BE REVIEWED AS ONE.
    ///
    ///      ⚠️ WHAT THIS CONSTANT IS NOT. It is a value handed to this script,
    ///      not a measurement this repository has made. Nothing here has read
    ///      chain 5042 to confirm the address is a SafeL2, that it is 2-of-3, or
    ///      who its owners are. {_preflight} P10d asserts only that it CARRIES
    ///      CODE at deploy time, which distinguishes a contract from an EOA and
    ///      says nothing about which contract. The threshold and the owner set
    ///      are a deploy-day check for a human, and `DEPLOY_V4.md` is where that
    ///      belongs.
    address internal constant INTENDED_ADMIN = 0xf5A088fd51f93f798AD3f11e13B737DeD990eeEB;

    /// @notice The pointer timelock the Portal deploys with. Twelve hours.
    ///
    /// @dev NOT A CONSTRUCTOR ARGUMENT - the Portal writes it itself from its own
    ///      `INITIAL_TIMELOCK_DELAY`. Restated here so the postflight compares
    ///      the deployed value against a number in a file somebody reviewed
    ///      rather than against the contract's own copy of it, which would be an
    ///      assertion that cannot fail.
    uint32 internal constant INTENDED_TIMELOCK_DELAY = 12 hours;

    /// @notice The most of its own supply a creator may buy inside `launch()`.
    ///         10000 bps: the supply cap is DELIBERATELY DISABLED on this line.
    ///
    /// @dev 🔴 THIS IS NOW A REVIEWED NUMBER, AND IT WAS REVIEWED BY BEING
    ///      REFUSED. The previous value was 2000, which nobody had chosen for
    ///      this line - it was carried across from §3's worked `.env` for the
    ///      HOOKLESS line, and a value inherited from a sibling product is not a
    ///      decision about this one. This comment said so, the postflight said so
    ///      out loud on every run, and the answer that came back was to remove
    ///      the cap rather than to confirm it. That is the review this machinery
    ///      existed to force, and it worked.
    ///
    ///      WHAT 10000 MEANS, MECHANICALLY. The guard is
    ///      `tokensOut > (supply * devBuyMaxBps) / BPS`, so at 10000 the test is
    ///      `tokensOut > supply`, which no swap can satisfy: the pool cannot pay
    ///      out more of a token than exists. The branch is not loosened, it is
    ///      UNREACHABLE. `DeployArgusInfra.s.sol:221` names this idiom in its own
    ///      refusal message - "use 10000 to disable the cap" - so this is the
    ///      house spelling for uncapped rather than an invention, and
    ///      `test_B13b` already asserted that 10000 survives {_checkBps}, under
    ///      the message "uncapped rejected".
    ///
    ///      🔴 AND THE CREATOR IS STILL NOT UNBOUNDED, WHICH IS THE PART TO
    ///      READ BEFORE CONCLUDING THIS IS PERMISSIVE. `DEV_BUY_MAX_TICK_MOVE`
    ///      still bounds the opening buy to 4.00x of price travel, and it is the
    ///      better-behaved of the two instruments: it STOPS THE SWAP AND REFUNDS
    ///      THE REST, where this cap REVERTED THE WHOLE LAUNCH. So the effect on
    ///      a creator who sends too much is a partial fill and their money back,
    ///      instead of a failed launch. The two were never substitutes, and
    ///      removing one does not remove the other.
    ///
    ///      The double-entry survives. `ARGUS_V4_HOOKED_DEV_BUY_MAX_BPS` must
    ///      still equal this line or {_preflight} refuses by name, so a `.env`
    ///      left at the old 2000 is caught before gas is spent - and 2000 is now
    ///      in `test_B13a`'s rejected list precisely because it is the stale
    ///      value an operator is most likely to still be carrying.
    uint16 internal constant INTENDED_DEV_BUY_MAX_BPS = 10_000;

    /*//////////////////////////////////////////////////////////////
                                 CONFIG
    //////////////////////////////////////////////////////////////*/

    /// @dev The only three values a human chooses. All are frozen into the Portal
    ///      at construction with no setter, on the Portal or anywhere else.
    ///
    ///      🔴 THE TWO `uint16`s ARE DECLARED IN THE CONSTRUCTOR'S ORDER AND
    ///      MUST STAY THAT WAY. They are transposable by the compiler's lights;
    ///      see the note on the contract header.
    struct Config {
        address treasury;
        uint16 treasuryBps;
        uint16 devBuyMaxBps;
        /// @dev The Portal's pointer admin. Read from env like the others AND
        ///      pinned to {INTENDED_ADMIN} in the preflight, for the reason P10
        ///      gives about `treasuryBps`: this value is permanent, it has no
        ///      setter and no transfer, and a range check cannot tell an
        ///      intended address from a mistyped one.
        address admin;
    }

    /// @dev SIX addresses, where the hookless line has five. `splitterImpl` is
    ///      the new one, and it is one of the two that are completely silent when
    ///      wrong.
    struct Deployed {
        ArgusV4LaunchConfig launchConfig;
        address trackerImpl;
        address tokenImpl;
        address lockerImpl;
        address splitterImpl;
        ArgusV4HookedPortal portal;
    }

    function run() external {
        Config memory c = _readConfig();
        _preflight(c);

        vm.startBroadcast();
        Deployed memory d = _deploy(c);
        vm.stopBroadcast();

        _postflight(d, c);
        _report(d);
    }

    /*//////////////////////////////////////////////////////////////
                                  CONFIG
    //////////////////////////////////////////////////////////////*/

    /// @dev `ARGUS_V4_HOOKED_`-prefixed, sharing no name with `DeployArgus`
    ///      (`ARK_*`), `DeployArgusInfra` (`ARK_PORTAL_*`) or `DeployArgusV4`
    ///      (`ARGUS_V4_*`). forge auto-loads `.env`, and an operator who has
    ///      configured the HOOKLESS v4 pad would otherwise have that
    ///      configuration silently supplied to a DIFFERENT Portal's
    ///      forever-immutables. The two lines are meant to be deployed from the
    ///      same machine, so this is a collision waiting rather than a
    ///      hypothetical one.
    ///
    ///      `vm.envAddress` / `vm.envUint` bare, never `vm.envOr`: a missing
    ///      variable must revert and name itself, because every value here is
    ///      permanent.
    function _readConfig() internal view returns (Config memory c) {
        c.treasury = vm.envAddress("ARGUS_V4_HOOKED_TREASURY");
        c.treasuryBps = _checkBps(
            "ARGUS_V4_HOOKED_TREASURY_BPS", vm.envUint("ARGUS_V4_HOOKED_TREASURY_BPS"), TREASURY_BPS_CEILING
        );
        // 🔴 ITS OWN NAME AND ITS OWN CEILING, NOT THE ONE ABOVE. The hookless
        // line reads `ARGUS_V4_DEV_BUY_MAX_BPS`; this reads
        // `ARGUS_V4_HOOKED_DEV_BUY_MAX_BPS`, for the reason the whole prefix
        // exists - the two lines are meant to be deployed from one machine with
        // one `.env`, and a ceiling chosen for the other product would otherwise
        // be supplied silently to a permanent immutable here.
        //
        // ZERO IS NOT BOUNDED HERE, and that is deliberate rather than an
        // omission: `_checkBps` has no floor, the constructor's rejection of zero
        // happens MID-BROADCAST after five contracts are already on chain, and
        // the thing that catches it before any of that is the exact-value check
        // in `_preflight` against {INTENDED_DEV_BUY_MAX_BPS}.
        c.devBuyMaxBps = _checkBps(
            "ARGUS_V4_HOOKED_DEV_BUY_MAX_BPS",
            vm.envUint("ARGUS_V4_HOOKED_DEV_BUY_MAX_BPS"),
            DEV_BUY_MAX_BPS_CEILING
        );
        // READ FROM ENV EVEN THOUGH THE PREFLIGHT PINS IT TO A CONSTANT, and
        // that is the same shape as `treasuryBps`. A constant alone would mean
        // the operator never states the admin and the deploy silently supplies
        // it; an env var alone would mean a typo becomes permanent. Both, and
        // they have to agree.
        c.admin = vm.envAddress("ARGUS_V4_HOOKED_ADMIN");
    }

    /// @dev Bound the value, THEN narrow it. The order is the whole point.
    ///
    ///      `vm.envUint` returns a uint256 and the constructor takes uint16, so
    ///      an unchecked cast truncates modulo 65536 in silence. `65537` casts to
    ///      `1`, which is INSIDE the constructor's `[1, 3000]` and deploys a
    ///      Portal whose treasury takes one basis point forever. Checking the
    ///      semantic bound before the cast IS the truncation guard, and the
    ///      exact-value check in {_preflight} is the second one.
    ///
    ///      Split out so a test can reach it WITHOUT `vm.setEnv`. Process
    ///      environment is shared by every suite forge runs concurrently, so an
    ///      env-driven test of this rule passes alone and fails at random in the
    ///      full suite. On the v3 line, it did.
    function _checkBps(string memory key, uint256 raw, uint256 max) internal pure returns (uint16) {
        require(raw <= max, string.concat(key, " is above its maximum of ", vm.toString(max)));
        // casting to 'uint16' is safe because `raw <= max` was just checked and
        // every `max` this is called with is at most 10000. That require IS the
        // truncation guard; deleting
        // it makes this cast unsound.
        // forge-lint: disable-next-line(unsafe-typecast)
        return uint16(raw);
    }

    /*//////////////////////////////////////////////////////////////
                               PREFLIGHT
    //////////////////////////////////////////////////////////////*/

    /// @dev Everything checkable without spending gas, checked before spending
    ///      any. Runs BEFORE `vm.startBroadcast`, so a failure here costs
    ///      nothing at all - not even a simulation of the deploys.
    function _preflight(Config memory c) internal view {
        // -- P0. 🔴 THE BUILD ITSELF, AND IT IS FIRST BECAUSE IT IS THE ONE
        //    DEFECT A COMPLETELY GREEN RUN STILL CARRIES. Everything from P1
        //    down asks a question about the chain or about the operator's
        //    numbers. This one asks whether the compiler that produced the code
        //    below was handed a `--libraries` map, which nothing on chain and
        //    nothing in this process's own EVM state can answer.
        //
        //    🔴 IT CHANGES THE FIRST-FAILURE MESSAGE FOR A `--libraries` BUILD.
        //    A run carrying the flag used to fail at P13 naming the library, or
        //    not at all. It now fails here naming the flag, which is the actual
        //    defect: the address may be perfectly good and the hook still moved.
        _refuseLinkedLibraryOverride();

        // -- P1. The chain.
        require(block.chainid == ARC_CHAIN_ID, "wrong chain: expected Arc 5042");

        // -- P2 to P5. Code at every pinned address.
        require(POOL_MANAGER.code.length > 0, "no v4 PoolManager at the pinned address");
        require(POSITION_MANAGER.code.length > 0, "no v4 PositionManager at the pinned address");
        require(STATE_VIEW.code.length > 0, "no v4 StateView at the pinned address");
        require(QUOTE_ASSET.code.length > 0, "no quote asset at the pinned address");

        // -- P6. THE CROSS-LINK the Portal's constructor also makes. Free here;
        //    five orphans there.
        require(
            IV4StateView(STATE_VIEW).poolManager() == POOL_MANAGER,
            "StateView names a different PoolManager: wrong venue?"
        );

        // -- P7. THE CROSS-LINK NOTHING ON CHAIN MAKES. The hooked Portal
        //    cross-checks the StateView and NOT the PositionManager, and the
        //    PositionManager is where every launch's LP position lives.
        require(
            _poolManagerOf(POSITION_MANAGER) == POOL_MANAGER,
            "PositionManager names a different PoolManager: wrong venue?"
        );

        // -- P8. The Portal rejects a zero treasury too, as an unnamed
        //    `ZeroAddress` after five contracts are already deployed - and eight
        //    of its ten arguments are addresses, so the bare error does not say
        //    which one.
        require(c.treasury != address(0), "ARGUS_V4_HOOKED_TREASURY is the zero address");

        // -- P9.
        require(msg.sender.balance >= MIN_DEPLOYER_BALANCE, "deployer underfunded for gas");

        // -- P10. 🔴 `DEPLOY_V4.md` §2.1. THE EXACT VALUE, NOT THE RANGE.
        //    Refuses; does not warn. A preflight that is expected to be red is
        //    not a control.
        require(
            c.treasuryBps == INTENDED_TREASURY_BPS,
            "treasuryBps is not the value this deploy was reviewed for"
        );

        // -- P10b. THE SAME RULE FOR THE OTHER `uint16`, AND IT IS A SEPARATE
        //    `require` ON PURPOSE. A transposition of the two values fails this
        //    one and P10 by different names, which is the only way the operator
        //    learns it was a swap rather than one wrong number. It also refuses
        //    the zero the constructor would otherwise refuse mid-broadcast, five
        //    contracts too late.
        require(
            c.devBuyMaxBps == INTENDED_DEV_BUY_MAX_BPS,
            "devBuyMaxBps is not the value this deploy was reviewed for"
        );

        // -- P10c. THE ADMIN, AND THE CONSTRUCTOR CHECKS ONLY THAT IT IS
        //    NON-ZERO. It is `immutable` on the Portal with no transfer and no
        //    renounce, so a wrong address here is not a bad transaction, it is a
        //    Portal whose three pointers are either frozen forever or in
        //    somebody else's hands. Exact value, like P10 and P10b.
        require(
            c.admin == INTENDED_ADMIN, "ARGUS_V4_HOOKED_ADMIN is not the Safe this deploy was reviewed for"
        );

        // -- P10d. AND IT MUST BE A CONTRACT. The reviewed admin is a 2-of-3
        //    SafeL2; an EOA at this address would be a single key holding the
        //    only privileged role on the line. The Portal's constructor cannot
        //    make this check - it cannot know a multisig was intended - and this
        //    script can, because it was reviewed. Same division as F-2's
        //    range-in-the-constructor / exact-value-in-the-script.
        require(INTENDED_ADMIN.code.length > 0, "the admin Safe has no code at the pinned address");

        // -- P11. The 14-bit target a human reviewed, against the one three
        //    contracts will actually turn on.
        require(
            HOOK_FLAGS_REQUIRED == ArgusV4HookFlags.REQUIRED,
            "the hook permission set is not the reviewed 0x2044"
        );

        // -- P12. NOT REDUNDANT BESIDE THE ADDRESS PIN. The quote asset's
        //    decimals are what `startFdvUsdc6` and `ArgusUnits.SCALE` both assume,
        //    and a payout asset that cannot answer `decimals()` at all reverts
        //    `PayoutAssetUnreadable` inside every QUOTE-mode launch.
        require(_decimalsOf(QUOTE_ASSET) == QUOTE_DECIMALS, "quote asset does not report 6 decimals");

        // -- P13. 🔴 THE LINKED LIBRARY, AND IT IS HERE RATHER THAN IN THE
        //    POSTFLIGHT ON PURPOSE. The library address is baked into the
        //    Portal's runtime by the linker, so by the time a postflight could
        //    read anything back the Portal exists and is wired to it forever.
        //    This is the last moment at which a wrong `--libraries` costs
        //    nothing. See {_assertDevBuyLibrary} for what it does and does not
        //    prove.
        _assertDevBuyLibrary(address(ArgusV4DevBuy));

        // -- P13b. 🔴 THE SECOND LINKED LIBRARY, AND IT WAS UNGUARDED FOR THE
        //    ENTIRE LIFE OF P13. `_assertDevBuyLibrary` landed in `9d7a746`;
        //    `ArgusV4Curve` was split out of the Portal later, in `e5ab247`, and
        //    nothing added a matching check. Measured on this file before this
        //    line: the string "Curve" occurred ZERO times in the whole script
        //    while `ArgusV4HookedPortal`'s artifact carried three link
        //    references to it.
        //
        //    IT IS A SEPARATE `require` LIST AND NOT A SHARED HELPER. The four
        //    negative controls in `test/unit/DeployHookedDevBuyLibrary.t.sol`
        //    arm `vm.expectRevert` on the EXACT bytes of P13's three messages,
        //    so folding the two guards into one parameterised function would
        //    either change those bytes or make the message stop naming which
        //    library failed. Duplication is the cheaper of the two.
        _assertCurveLibrary(address(ArgusV4Curve));
    }

    /// @notice Refuse the whole run if this build was handed a `--libraries`
    ///         map, whatever addresses it named.
    ///
    /// @dev ------------------------------------------------------------------
    ///      🔴 WHY A FLAG THAT NAMES THE RIGHT ADDRESSES IS STILL FATAL
    ///      ------------------------------------------------------------------
    ///      `--libraries` does not only choose a link target. solc records the
    ///      map it was given in `settings.libraries`, the metadata JSON hashes
    ///      the settings, and the CBOR trailer at the tail of every contract's
    ///      creation code hashes that JSON. So passing the flag moves
    ///      `type(ArgusV4TaxHook).creationCode` - for a contract that neither
    ///      imports nor uses either library.
    ///
    ///      MEASURED AND RECORDED IN `DEPLOY_V4.md` §2.1.2, when the hook
    ///      compiled to 4,899 bytes: 4,899 with the flag and 4,899 without it,
    ///      THE SAME LENGTH TO THE BYTE, and the bytes differ entirely inside
    ///      the trailer. The hook is 6,078 bytes on this tree today, which is
    ///      the point rather than a correction to it: the length carries no
    ///      signal either way. The hook's address is
    ///      a function of that creation code, so a Portal built this way
    ///      CREATE2s hooks at addresses nobody can mine for from the committed
    ///      tree, and the byte count printed beside the hash says nothing.
    ///
    ///      🔴 AND {_assertHookProvenance} STRUCTURALLY CANNOT SEE IT. It
    ///      compares the deployed Portal's `hookInitCodeHash` against
    ///      `type(ArgusV4TaxHook).creationCode` as compiled IN THIS SAME
    ///      PROCESS. Both sides move together under the flag, so the equality
    ///      holds and the run is green. That check answers "did this Portal get
    ///      this compilation's hook"; it cannot answer "is this compilation the
    ///      one the repository produces".
    ///
    ///      ------------------------------------------------------------------
    ///      REFUSE RATHER THAN REPORT, AND THE THIRD REASON IS THIS FILE'S OWN
    ///      ------------------------------------------------------------------
    ///        1. A refusal here costs nothing. `_preflight` runs before
    ///           `vm.startBroadcast`, so not even a simulated deploy happens.
    ///        2. The failure is unrecoverable and silent. There is no setter,
    ///           the length is identical, and the operator's only instrument is
    ///           an eye check against a hash in `DEPLOYED.md` that does not yet
    ///           exist on a first deploy.
    ///        3. {_reportPaste} already settled report-versus-withhold on this
    ///           script, in its own words: "the warning is at the top of a long
    ///           run and the addresses are what the eye goes to. So the copyable
    ///           form is WITHHELD rather than annotated." A warning printed
    ///           beside six addresses is the shape that was rejected there.
    ///
    ///      ------------------------------------------------------------------
    ///      TWO CHECKS, AND (a) IS WHAT MAKES (b) WORTH ANYTHING
    ///      ------------------------------------------------------------------
    ///      The only witness to the flag is the compiler's own metadata, which
    ///      lives on disk and not in this process. Reading a file introduces the
    ///      failure the file could be the WRONG file: this repository's Makefile
    ///      builds mutant runs into `out-mutants` and `out-census-prove`, and a
    ///      run under `--out out-mutants` would otherwise read a stale clean
    ///      artifact out of `out/` and pass. So:
    ///
    ///        (a) the artifact's `bytecode.object` must equal
    ///            `type(ArgusV4TaxHook).creationCode` as compiled in this
    ///            process. That is the trailer comparison itself, so the wrong
    ///            out directory and a stale build both fail here, by name.
    ///        (b) the artifact's `rawMetadata` must contain `"libraries":{}`.
    ///
    ///      Enumerated over the cases: flag plus default out dir fails (b); flag
    ///      plus custom out dir fails (a), because the in-process creation code
    ///      carries the moved trailer and the stale artifact does not; clean
    ///      build plus custom out dir passes both, correctly.
    ///
    ///      `rawMetadata` rather than `vm.parseJson(".metadata.settings...")`
    ///      ON PURPOSE: it is the exact string the trailer hashes, so the match
    ///      is against the preimage rather than against a re-encoding of it.
    ///      solc emits canonical JSON - sorted keys, no whitespace - which is
    ///      what makes a bare substring a sound test rather than a guess.
    ///
    ///      ------------------------------------------------------------------
    ///      🔴 WHAT THIS DOES NOT CATCH, STATED PLAINLY
    ///      ------------------------------------------------------------------
    ///      A `foundry.toml` `[profile.*] libraries = [...]` entry produces the
    ///      same metadata and is caught identically - the check is on the
    ///      recorded map, not on how it arrived. What it does NOT see is a build
    ///      whose sources were edited after being committed: the metadata would
    ///      be clean and the code would still not be the repository's.
    ///      `tools/v4-hooked-deploy/verify-hook-provenance.mjs` is what speaks to
    ///      that, and it is an off-chain instrument because it needs `git`.
    function _refuseLinkedLibraryOverride() internal view {
        string memory json = vm.readFile(HOOK_ARTIFACT);

        // (a) IS THIS FILE DESCRIBING THIS COMPILATION? Same decode shape as
        // `test_F3`, which already asserts these two are equal on a clean build,
        // so a red here is a wrong `--out` or a stale `out/` rather than a new
        // claim about foundry.
        bytes memory fromArtifact = abi.decode(vm.parseJson(json, ".bytecode.object"), (bytes));
        require(
            keccak256(fromArtifact) == keccak256(type(ArgusV4TaxHook).creationCode),
            "the hook artifact on disk is not this compilation: stale out/, or a non-default --out"
        );

        // (b) DID THAT COMPILATION RECORD A LIBRARY MAP?
        string memory metadata = abi.decode(vm.parseJson(json, ".rawMetadata"), (string));
        require(
            vm.contains(metadata, EMPTY_LIBRARY_MAP),
            "this build carries a --libraries map: it moves the hook creation code, see DEPLOY_V4.md 2.1.2"
        );
    }

    /*//////////////////////////////////////////////////////////////
                                 DEPLOY
    //////////////////////////////////////////////////////////////*/

    /// @dev SIX CONTRACTS, AND THE ORDER IS FORCED RATHER THAN CHOSEN.
    ///
    ///        1. `ArgusV4LaunchConfig` - no constructor arguments. Must exist
    ///           before the token implementation, which takes it.
    ///        2. `ArgusV4RewardTracker` implementation - no constructor
    ///           arguments; its constructor only locks itself. Must exist before
    ///           the token implementation, which takes it.
    ///        3. `ArgusV4LaunchToken` implementation - four immutables, none of
    ///           which has a setter anywhere. Must exist before the Portal, which
    ///           takes it as `tokenImpl` AND reads `quoteAsset()` off it inside
    ///           its own constructor.
    ///        4. `ArgusV4HookedLocker` implementation - independent.
    ///        5. `ArgusV4HookedSplitter` implementation - independent. NEW ON
    ///           THIS LINE; the hookless script does not know it exists.
    ///        6. `ArgusV4HookedPortal` - takes 3, 4 and 5.
    ///
    ///      All six are deployed fresh rather than read from env, and that is a
    ///      choice against a reuse path rather than an omission. A half-supplied
    ///      "reuse four, deploy two" env surface is a straightforward way to wire
    ///      a Portal to an implementation nobody looked at - and on this line,
    ///      `lockerImpl` and `splitterImpl` are both completely silent.
    ///
    ///      🔴 ONE CONSTANT, TWO CONSTRUCTORS, TWICE OVER. `POOL_MANAGER` goes to
    ///      the token implementation and to the Portal; `QUOTE_ASSET` goes to the
    ///      token implementation and to the Portal. Neither pair has a second
    ///      source to drift from HERE - which is exactly why {_postflight}
    ///      asserts both agreements anyway. An assertion that cannot fail today
    ///      is still the thing that fails the day someone makes either side
    ///      env-driven.
    function _deploy(Config memory c) internal returns (Deployed memory d) {
        d.launchConfig = new ArgusV4LaunchConfig();
        d.trackerImpl = address(new ArgusV4RewardTracker());
        d.tokenImpl =
            address(new ArgusV4LaunchToken(d.trackerImpl, POOL_MANAGER, QUOTE_ASSET, d.launchConfig));
        d.lockerImpl = address(new ArgusV4HookedLocker());
        d.splitterImpl = address(new ArgusV4HookedSplitter());
        d.portal = _deployPortal(d, c);
    }

    /// @dev The Portal, split out because it is the one deploy that makes
    ///      external calls of its own (`stateView.poolManager()` and
    ///      `tokenImpl.quoteAsset()`) and the one whose failure leaves five
    ///      orphans behind.
    ///
    ///      🔴 THE TEN ARGUMENTS ARE IN THE CONSTRUCTOR'S DECLARED ORDER AND
    ///      NOTHING BELOW MAY BE REORDERED FOR TIDINESS. Five of them are bare
    ///      `address`, consecutive, so every permutation compiles; the last two
    ///      are bare `uint16`, adjacent, and so is theirs.
    function _deployPortal(Deployed memory d, Config memory c) internal returns (ArgusV4HookedPortal) {
        return new ArgusV4HookedPortal(
            IV4PoolManager(POOL_MANAGER),
            IV4PositionManagerPad(POSITION_MANAGER),
            IV4StateView(STATE_VIEW),
            d.tokenImpl,
            d.lockerImpl,
            d.splitterImpl,
            QUOTE_ASSET,
            c.treasury,
            c.treasuryBps,
            c.devBuyMaxBps,
            c.admin
        );
    }

    /*//////////////////////////////////////////////////////////////
                               POSTFLIGHT
    //////////////////////////////////////////////////////////////*/

    /// @notice Every one of the ten constructor arguments, plus the four token
    ///         immutables and the four implementations' identities, READ BACK OFF
    ///         THE DEPLOYED CONTRACTS.
    ///
    /// @dev Takes `Deployed` as a parameter rather than reading fields off
    ///      `this`, so a test can hand it a DELIBERATELY MISWIRED set and watch
    ///      each `require` fire by its own message. Every negative control in
    ///      `test/fork/DeployArgusV4HookedScript.t.sol` is a call to this
    ///      function with one field replaced, and each arms `vm.expectRevert` on
    ///      the EXACT message of the assertion it is aimed at - so a defeat
    ///      caught earlier by a different check fails the test rather than
    ///      passing it.
    ///
    ///      🔴 SPLIT INTO FOUR FUNCTIONS BECAUSE 0.8.24 RUNS OUT OF STACK, NOT
    ///      FOR TIDINESS. Each is independently callable, which is also what lets
    ///      a mutant delete one assertion and leave the rest running.
    function _postflight(Deployed memory d, Config memory c) internal view {
        _assertPortalArguments(d, c);
        _assertTokenImplementation(d);
        _assertImplementations(d);
        _assertOwnRegistry(d, c);
        _assertHookProvenance(d);
        _assertHookPredicate(d);
    }

    /// @dev THE TEN. One `require` per constructor argument, each comparing what
    ///      the Portal SAYS against what this script intended - never against
    ///      what this script passed.
    function _assertPortalArguments(Deployed memory d, Config memory c) internal view {
        ArgusV4HookedPortal p = d.portal;

        // 1.
        require(
            address(p.poolManager()) == POOL_MANAGER, "portal.poolManager() is not the pinned PoolManager"
        );
        // 2. 🔴 SILENT WHEN WRONG. The constructor checks non-zero and nothing
        //    else, and this is the contract that mints and holds every launch's
        //    LP position.
        require(
            address(p.positionManager()) == POSITION_MANAGER,
            "portal.positionManager() is not the pinned PositionManager"
        );
        // 3.
        require(address(p.stateView()) == STATE_VIEW, "portal.stateView() is not the pinned StateView");
        // 4.
        require(p.tokenImpl() == d.tokenImpl, "portal.tokenImpl() is not the token this script deployed");
        // 5. 🔴 SILENT WHEN WRONG, and half of the one permutation the compiler
        //    cannot see - see the contract header.
        require(p.lockerImpl() == d.lockerImpl, "portal.lockerImpl() is not the locker this script deployed");
        // 6. 🔴 SILENT WHEN WRONG, and the other half. A Portal that clones a
        //    splitter where a locker belongs launches, verifies its own position
        //    and locks the entire supply somewhere nobody can reach it.
        require(
            p.splitterImpl() == d.splitterImpl, "portal.splitterImpl() is not the splitter this script deployed"
        );
        // 7. The Portal pins this itself. Asserted anyway: the pin lives in the
        //    contract and this assertion is what survives the pin being relaxed.
        require(p.quoteAsset() == QUOTE_ASSET, "portal.quoteAsset() is not the pinned quote asset");
        // 8. 🔴 SILENT WHEN WRONG. Every protocol fee this line ever earns.
        require(p.treasury() == c.treasury, "portal.treasury() is not ARGUS_V4_HOOKED_TREASURY");
        // 9. Two assertions, and they fail differently. The first catches a
        //    Portal that did not take the value it was handed; the second catches
        //    a run whose CONFIG was wrong in a way the preflight would have had
        //    to be bypassed to reach. `DEPLOY_V4.md` §2.1 asks for the reviewed
        //    number to be asserted before the broadcast; this asserts it landed.
        require(p.treasuryBps() == c.treasuryBps, "portal.treasuryBps() is not the configured split");
        require(
            p.treasuryBps() == INTENDED_TREASURY_BPS,
            "portal.treasuryBps() is not the value this deploy was reviewed for"
        );
        // 10. 🔴 SILENT INSIDE `[1, 10000]`, AND THE ONE THE HOOKLESS SCRIPT
        //    DOES NOT READ BACK AT ALL. Two assertions for the same two reasons
        //    as the pair above, and the pair-swap defence: a Portal built from a
        //    transposed `(treasuryBps, devBuyMaxBps)` fails one of these four
        //    `require`s by a message naming which value moved, where the
        //    constructor's bounds check would have accepted it.
        require(
            p.devBuyMaxBps() == c.devBuyMaxBps, "portal.devBuyMaxBps() is not the configured dev-buy ceiling"
        );
        require(
            p.devBuyMaxBps() == INTENDED_DEV_BUY_MAX_BPS,
            "portal.devBuyMaxBps() is not the value this deploy was reviewed for"
        );
        // 11. 🔴 THE ONLY PRIVILEGED ROLE ON THIS LINE, AND IT IS `immutable`
        //    WITH NO TRANSFER AND NO RENOUNCE. Two assertions for the same two
        //    reasons as the pairs above: the first catches a Portal that did not
        //    take the value it was handed, the second catches a config that was
        //    wrong in a way the preflight would have had to be bypassed to reach.
        require(p.admin() == c.admin, "portal.admin() is not ARGUS_V4_HOOKED_ADMIN");
        require(
            p.admin() == INTENDED_ADMIN, "portal.admin() is not the Safe this deploy was reviewed for"
        );
        // 12. NOT A CONSTRUCTOR ARGUMENT - the Portal sets it itself - so this is
        //    the only place the deployed delay is ever compared against the
        //    reviewed one. It is a RATCHET, so this is also the lowest it will
        //    ever be: read it here and every later reading is >= this one.
        require(
            p.timelockDelay() == INTENDED_TIMELOCK_DELAY,
            "portal.timelockDelay() is not the 12 hours this deploy was reviewed for"
        );
    }

    /// @dev The launch token implementation's four permanent immutables. There
    ///      is no setter for any of them - eight setter spellings were probed
    ///      against a live launched token on the hookless line and none is
    ///      reachable.
    function _assertTokenImplementation(Deployed memory d) internal view {
        ArgusV4HookedPortal p = d.portal;
        ArgusV4LaunchToken t = ArgusV4LaunchToken(d.tokenImpl);

        // 🔴 THE HIGHEST-VALUE ASSERTION IN THE LIST, AND IT IS ONE `eq`.
        //
        // The tracker excludes EXACTLY ONE venue, and `venue_` is the launch
        // token's own `poolManager` immutable. If the token names one venue and
        // the Portal pools on another, every pool holding on the venue the Portal
        // ACTUALLY uses sits in the reward denominator as an ordinary
        // shareholder, permanently, diluting every real holder, with no setter to
        // fix it. On this chain that is not a hypothetical typo: a second
        // contract carries the PoolManager's exact runtime size.
        require(
            t.poolManager() == address(p.poolManager()),
            "token.poolManager() != portal.poolManager(): the token would exclude the wrong venue"
        );
        // `address(0)` is the only value the token's own constructor refuses, so
        // this is the whole of its venue validation.
        require(t.poolManager().code.length > 0, "token.poolManager() has no code");

        // The Portal's constructor already cross-checks this one. Asserted here
        // against the PINNED CONSTANT rather than against the Portal, so the two
        // checks fail differently: the constructor catches the two sides
        // disagreeing, this catches them agreeing on the wrong asset.
        require(t.quoteAsset() == QUOTE_ASSET, "token.quoteAsset() is not the pinned quote asset");
        require(
            t.quoteAsset() == p.quoteAsset(), "token.quoteAsset() and portal.quoteAsset() disagree"
        );

        require(t.trackerImpl() == d.trackerImpl, "token.trackerImpl() is not the tracker this script deployed");
        require(
            address(t.launchConfig()) == address(d.launchConfig),
            "token.launchConfig() is not the registry this script deployed"
        );
    }

    /// @dev THE FOUR CLONE TARGETS, EACH CHECKED THREE WAYS.
    ///
    ///      A LENGTH CHECK ALONE IS WEAKER THAN IT LOOKS, and the hooked Portal's
    ///      own constructor comment says why: "an EIP-1167 proxy pointing at an
    ///      empty address still has 45 bytes of its own, so `extcodesize` on the
    ///      CLONE passes; DELEGATECALL to an address with no code SUCCEEDS and
    ///      returns empty". The Portal now refuses a codeless implementation, so
    ///      the length check here is the cheap half. The other two are not cheap:
    ///
    ///      (a) IDENTITY, by `extcodehash` against the LOCALLY COMPILED runtime.
    ///          This refuses an impostor that HAS code, HAS a matching
    ///          `initialize` selector, and behaves differently - the case a
    ///          length check welcomes. `type(X).runtimeCode` is legal for all
    ///          four only because none of them has an immutable, and none of them
    ///          has one deliberately: they are clone targets. If a future edit
    ///          adds one, this line stops compiling, which is the right way to
    ///          find out.
    ///
    ///      (b) BEHAVIOUR, by a raw staticcall whose RETURNDATA LENGTH is
    ///          checked. A codeless target answers a staticcall with `ok == true`
    ///          and ZERO bytes, which is exactly how a dead clone gets installed
    ///          and never noticed. Run against the IMPLEMENTATION rather than a
    ///          clone, so this function stays `view` and deploys nothing.
    function _assertImplementations(Deployed memory d) internal view {
        require(d.trackerImpl.code.length > 0, "trackerImpl has no code: a clone of it would be DEAD");
        require(
            d.trackerImpl.codehash == keccak256(type(ArgusV4RewardTracker).runtimeCode),
            "trackerImpl is not this repository's ArgusV4RewardTracker"
        );
        require(
            _answersWith32Bytes(d.trackerImpl, "payoutAsset()"),
            "trackerImpl does not answer payoutAsset(): a clone of it would be DEAD"
        );

        require(address(d.launchConfig).code.length > 0, "launchConfig has no code");
        require(
            address(d.launchConfig).codehash == keccak256(type(ArgusV4LaunchConfig).runtimeCode),
            "launchConfig is not this repository's ArgusV4LaunchConfig"
        );
        // 64 bytes: `configFor` returns `(RewardMode, uint96)`, two words. A
        // registry with code that cannot answer this is a pad on which every
        // launch reverts.
        require(
            _configForAnswers(address(d.launchConfig)), "launchConfig does not answer configFor(address)"
        );

        require(d.lockerImpl.code.length > 0, "lockerImpl has no code: a clone of it would be DEAD");
        require(
            d.lockerImpl.codehash == keccak256(type(ArgusV4HookedLocker).runtimeCode),
            "lockerImpl is not this repository's ArgusV4HookedLocker"
        );
        require(
            _answersWith32Bytes(d.lockerImpl, "portal()"),
            "lockerImpl does not answer portal(): a clone of it would be DEAD"
        );

        require(d.splitterImpl.code.length > 0, "splitterImpl has no code: a clone of it would be DEAD");
        require(
            d.splitterImpl.codehash == keccak256(type(ArgusV4HookedSplitter).runtimeCode),
            "splitterImpl is not this repository's ArgusV4HookedSplitter"
        );
        require(
            _answersWith32Bytes(d.splitterImpl, "portal()"),
            "splitterImpl does not answer portal(): a clone of it would be DEAD"
        );

        _assertDistinct(d);
    }

    /// @notice The SEVENTH address this deploy commits to permanently. One of
    ///         TWO that are not constructor arguments; {_assertCurveLibrary}
    ///         has the eighth.
    ///
    /// @dev 🔴 THIS SENTENCE USED TO READ "the only one that is not a
    ///      constructor argument" AND IT WAS FALSE FROM `e5ab247` ONWARDS. The
    ///      Portal links `ArgusV4Curve` at three sites as well. The same stale
    ///      claim sat in `DEPLOY_V4.md` §2.1.2 and was corrected with this one.
    ///
    /// @dev ------------------------------------------------------------------
    ///      🔴 WHY THIS EXISTS: THE DEPLOY WAS BLIND TO IT, AND IT IS MEASURED.
    ///      ------------------------------------------------------------------
    ///      `ArgusV4HookedPortal.launch` reaches the opening buy through
    ///      `ArgusV4DevBuy`, which is an EXTERNAL library, so the call is a
    ///      DELEGATECALL and the code at that address runs with the PORTAL's
    ///      storage, the Portal's balance, the Portal's `msg.sender` and the
    ///      Portal's reentrancy slot. The address is not a constructor argument
    ///      and no getter returns it: the linker writes it into the Portal's
    ///      runtime as a `PUSH20` at each call site, where it is as permanent as
    ///      any immutable and considerably harder to read back.
    ///
    ///      `_assertPortalArguments` makes twelve requires about ten constructor
    ///      arguments and said NOTHING about this one. Measured before this
    ///      function existed: the full 73-test deploy rehearsal ran GREEN under
    ///      `--libraries src/libraries/ArgusV4DevBuy.sol:ArgusV4DevBuy:0x00000000000000000000000000000000DeaDBeef`.
    ///      The control that the flag was not simply ignored: the same decoy
    ///      turned 27 of the 30 dev-buy tests red. So the deploy script could
    ///      have accepted a Portal wired to arbitrary code on its most dangerous
    ///      path, and nothing in the tree would have said so.
    ///
    ///      ------------------------------------------------------------------
    ///      WHY `code.length > 0` IS NOT THE CHECK
    ///      ------------------------------------------------------------------
    ///      A wrong-but-real contract passes a length check, and the failure it
    ///      lets through is not "the dev buy does nothing". It is "an address
    ///      chosen by whoever supplied the flag executes inside the Portal". So
    ///      the check is IDENTITY, by the same `extcodehash`-against-locally-
    ///      compiled-code shape `_assertImplementations` uses for the four clone
    ///      targets, with one wrinkle that shape does not have:
    ///
    ///      🔴 A PUBLIC LIBRARY REWRITES ITS OWN FIRST 21 BYTES AT DEPLOY TIME.
    ///      The runtime begins `PUSH20 <the library's own address>` followed by
    ///      an `ADDRESS EQ` guard, which is what makes a plain CALL to a library
    ///      revert while a DELEGATECALL passes. The compiler leaves those twenty
    ///      bytes ZERO in `type(ArgusV4DevBuy).runtimeCode`, so a bare
    ///      `keccak256` of it can never equal the deployed `codehash`. This
    ///      splices the candidate's OWN address into the placeholder before
    ///      hashing, which is strictly stronger than skipping the prologue: it
    ///      also requires the deployed guard to name the address it is deployed
    ///      at, so a library relocated by a raw code copy fails here.
    ///
    ///      ------------------------------------------------------------------
    ///      🔴 WHAT THIS DOES NOT CATCH, STATED PLAINLY
    ///      ------------------------------------------------------------------
    ///      It checks the address THIS SCRIPT is linked against. It does not
    ///      disassemble the deployed Portal and read the `PUSH20` back out, and
    ///      nothing here could: the two are equal because `forge` resolves every
    ///      link reference in one build from one `--libraries` map, and the
    ///      Portal was created from creation code embedded in this very script.
    ///      That is a property of the linker, not something asserted below. A
    ///      `forge` that linked two artifacts differently in one run would defeat
    ///      this, and so would a Portal deployed by some other program.
    ///
    ///      It also says nothing about whether the library's SOURCE is correct -
    ///      only that the code at the linked address is the code this tree
    ///      compiles. `tools/v4-portal/mutate-hooked-devbuy.mjs` is what speaks
    ///      to the source.
    function _assertDevBuyLibrary(address lib) internal view {
        // A codeless address is the case a DELEGATECALL welcomes: it SUCCEEDS
        // and returns empty, so the opening buy would take the creator's money
        // and quietly do nothing with it.
        require(lib.code.length > 0, "the ArgusV4DevBuy library address has no code");

        bytes memory want = type(ArgusV4DevBuy).runtimeCode;
        // The shape assertion, not decoration: if this ever stops holding, the
        // splice below is writing into the wrong bytes and the comparison after
        // it would be meaningless rather than false.
        require(
            want.length > 21 && uint8(want[0]) == 0x73,
            "ArgusV4DevBuy is not a public library: its runtime does not begin PUSH20"
        );

        bytes20 self = bytes20(lib);
        for (uint256 i; i < 20; ++i) {
            want[1 + i] = self[i];
        }

        require(
            lib.codehash == keccak256(want),
            "the address linked as ArgusV4DevBuy does not hold this repository's ArgusV4DevBuy"
        );
    }

    /// @notice The EIGHTH address this deploy commits to permanently, and the
    ///         second of the two that are not constructor arguments.
    ///
    /// @dev ------------------------------------------------------------------
    ///      🔴 WHY THIS EXISTS: THE GUARD ABOVE WAS WRITTEN BEFORE THIS LIBRARY
    ///      EXISTED, AND NOTHING NOTICED WHEN IT ARRIVED.
    ///      ------------------------------------------------------------------
    ///      Commit order, which is the whole story: `9d7a746` added
    ///      {_assertDevBuyLibrary}; `e5ab247` later split `ArgusV4Curve` out of
    ///      `ArgusV4HookedPortal` for EIP-170 and linked it at three sites. No
    ///      compiler error, no test, and no line in this script named it. The
    ///      measurement: `ArgusV4HookedPortal`'s artifact carries
    ///      `bytecode.linkReferences` for `src/libraries/ArgusV4Curve.sol` at
    ///      three offsets and `src/libraries/ArgusV4DevBuy.sol` at two, and the
    ///      string "Curve" occurred ZERO times in this file.
    ///
    ///      ------------------------------------------------------------------
    ///      🔴 WHAT AN ATTACKER-CHOSEN CURVE LIBRARY GETS, AND IT IS NOT SMALL
    ///      ------------------------------------------------------------------
    ///      The three sites are `ArgusV4HookedPortal:1399` and `:1409`
    ///      (`tickForFdv`, the opening tick and the bond tick), `:1459`
    ///      (`liquidityForWholeSupply`) and `:1916` (`alignToSpacing`). Together
    ///      they compute EVERY POOL'S OPENING PRICE and the liquidity minted
    ///      against the whole supply. A DELEGATECALL runs them with the Portal's
    ///      storage and the Portal's balance, exactly as the dev-buy library
    ///      does, so this is not a narrower target than P13's - it is a wider
    ///      one. A library that returns a tick one spacing off opens every
    ///      launch mispriced, permanently, and the Portal's own postflight would
    ///      have nothing to say about it.
    ///
    ///      ------------------------------------------------------------------
    ///      THE SAME MECHANISM AS P13, AND VERIFIED TO APPLY
    ///      ------------------------------------------------------------------
    ///      `ArgusV4Curve` is a `public` library, so the compiler emits the
    ///      `PUSH20 <own address> ADDRESS EQ` prologue with the twenty address
    ///      bytes left ZERO, and the linker fills them at deploy time. Read off
    ///      this tree's artifact, `ArgusV4Curve`'s deployed bytecode begins
    ///      `73` + twenty `00` + `3014`, byte for byte the shape
    ///      {_assertDevBuyLibrary} splices into. So the splice-then-hash
    ///      comparison transfers unchanged, and it is stronger than skipping the
    ///      prologue for the same reason it is there: the deployed guard must
    ///      name the address it is deployed at, so a raw code copy relocated
    ///      elsewhere fails.
    ///
    ///      ------------------------------------------------------------------
    ///      🔴 WHY THIS IS A COPY OF THE FUNCTION ABOVE RATHER THAN A SHARED ONE
    ///      ------------------------------------------------------------------
    ///      `test/unit/DeployHookedDevBuyLibrary.t.sol` arms `vm.expectRevert`
    ///      on the EXACT byte strings of P13's three messages - `test_L2`,
    ///      `test_L3`, `test_L4` and `test_L7`. A shared helper taking a name
    ///      would have to build its message with `string.concat`, which changes
    ///      those bytes and breaks four negative controls in a file this item
    ///      does not own. It would also cost the property that makes them worth
    ///      having: each message names WHICH library failed, in a run where two
    ///      addresses are in play.
    ///
    ///      ------------------------------------------------------------------
    ///      🔴 WHAT THIS DOES NOT CATCH, STATED PLAINLY
    ///      ------------------------------------------------------------------
    ///      Identical to P13's list and it is worth repeating rather than
    ///      cross-referencing. It checks the address THIS SCRIPT is linked
    ///      against, not the `PUSH20` bytes in the deployed Portal's runtime;
    ///      the two are equal because `forge` resolves every link reference in
    ///      one build from one map, which is a property of the linker rather
    ///      than something asserted here. It says nothing about whether the
    ///      library's SOURCE is correct. And it cannot see a `--libraries` map
    ///      at all, even one naming this exact address - that is P0's job, and
    ///      P0 exists because a correct address here is not enough.
    function _assertCurveLibrary(address lib) internal view {
        // A codeless address is the case a DELEGATECALL welcomes: it SUCCEEDS
        // and returns EMPTY, which ABI-decodes as a zero tick and zero
        // liquidity rather than as a failure. Every launch would open at the
        // spacing-aligned tick nearest zero.
        require(lib.code.length > 0, "the ArgusV4Curve library address has no code");

        bytes memory want = type(ArgusV4Curve).runtimeCode;
        // The shape assertion, not decoration: if this ever stops holding, the
        // splice below is writing into the wrong bytes and the comparison after
        // it would be meaningless rather than false.
        require(
            want.length > 21 && uint8(want[0]) == 0x73,
            "ArgusV4Curve is not a public library: its runtime does not begin PUSH20"
        );

        bytes20 self = bytes20(lib);
        for (uint256 i; i < 20; ++i) {
            want[1 + i] = self[i];
        }

        require(
            lib.codehash == keccak256(want),
            "the address linked as ArgusV4Curve does not hold this repository's ArgusV4Curve"
        );
    }

    /// @dev SIX DISTINCT ADDRESSES, ALL FIFTEEN PAIRS.
    ///
    ///      Two of them being the same contract is a wiring error every check
    ///      above passes, and on this line the pair that matters is
    ///      `lockerImpl == splitterImpl`. The hookless script checked four
    ///      selected pairs; this checks all of them, because "which pairs are
    ///      worth checking" is exactly the judgement that was wrong the last time
    ///      an assertion list was hand-selected on this line.
    function _assertDistinct(Deployed memory d) internal pure {
        address[6] memory a = [
            address(d.launchConfig),
            d.trackerImpl,
            d.tokenImpl,
            d.lockerImpl,
            d.splitterImpl,
            address(d.portal)
        ];
        for (uint256 i; i < 6; ++i) {
            for (uint256 j = i + 1; j < 6; ++j) {
                require(
                    a[i] != a[j],
                    string.concat(
                        "two of the six deployed addresses collide: slot ",
                        vm.toString(i),
                        " and slot ",
                        vm.toString(j)
                    )
                );
            }
        }
    }

    /*//////////////////////////////////////////////////////////////
       🔴 THE REGISTRY DECISION - WRITTEN DOWN BECAUSE NOTHING RECORDED IT
    //////////////////////////////////////////////////////////////*/

    /// @notice THE HOOKED LINE GETS ITS OWN `ArgusV4LaunchConfig`. It does not
    ///         reuse the hookless line's.
    ///
    /// @dev 🔴 THIS IS A DEPLOY DECISION THAT DECIDES A PRODUCT BEHAVIOUR, AND
    ///      NO FILE ON ANY BRANCH RECORDED IT BEFORE THIS ONE. It was settled
    ///      here, and the consequence of settling it the other way is measured in
    ///      `test_R2` rather than argued.
    ///
    ///      WHAT MAKES IT MATTER. This Portal refuses a launch whenever the token
    ///      and the slider disagree about whether the launch pays holders -
    ///      BOTH directions, F-1 and F-11, at `:692` and `:736`:
    ///
    ///        `dividendBps != 0` with no tracker  -> InvalidConfig
    ///        `dividendBps == 0` WITH a tracker   -> InvalidConfig
    ///
    ///      and whether a tracker is cloned is decided by ONE thing: what
    ///      `ArgusV4LaunchConfig.configFor(msg.sender)` says. The registry
    ///      PERSISTS by design - its own header says "a creator who launches
    ///      twice and changes nothing gets the same reward mode both times."
    ///
    ///      SO THE TWO CHOICES PRODUCE DIFFERENT DAY-ONE PRODUCTS:
    ///
    ///        SHARED registry. Every creator who ever called `setConfig(QUOTE)`
    ///        or `setConfig(IN_KIND)` anywhere on the hookless line arrives here
    ///        ALREADY CARRYING IT. Their first hooked launch at `dividendBps ==
    ///        0` - the natural default, and the default this line's own fixtures
    ///        use - REVERTS, with a bare `InvalidConfig()` that names nothing.
    ///        That is F-11 path A firing on an entire pre-existing population on
    ///        day one, on a Portal with no way to say why.
    ///
    ///        OWN registry, which is what this script deploys. Day-one population
    ///        ZERO. Every creator reads `RewardMode.NONE`, so `dividendBps == 0`
    ///        launches work by default and `dividendBps != 0` reverts until the
    ///        creator makes the one `setConfig` transaction `DEPLOY_V4.md` §8.1
    ///        already requires of them. The failure moves from "an existing user
    ///        is broken by a state they cannot see" to "a new user has not done
    ///        step one yet", which is the failure the runbook is written for.
    ///
    ///      HOW IT IS ENFORCED, AND WHAT THIS FUNCTION CAN AND CANNOT ADD.
    ///      The enforcement is STRUCTURAL and it is in {_deploy}: `new
    ///      ArgusV4LaunchConfig()`, with NO environment variable and no reuse
    ///      path anywhere in this file. A registry cannot be handed to this
    ///      script.
    ///
    ///      🔴 AND POPULATION-ZERO IS NOT VERIFIABLE ON CHAIN. `ArgusV4LaunchConfig`
    ///      has no enumeration - `configOf` is a bare mapping - so nothing can
    ///      ask it how many creators it carries. This function therefore does NOT
    ///      claim the registry is empty. It samples the two addresses a reused
    ///      registry would most likely already carry, which is a smoke check and
    ///      is labelled as one; the guarantee is the absent env surface, and this
    ///      is what would notice if somebody added one.
    ///
    ///      THE TWO SAMPLED ARE THE DEPLOYER AND THE TREASURY, and the second one
    ///      used to be `address(this)`. That was wrong twice over. `forge script`
    ///      REFUSES to run a script that reads its own address - "script contracts
    ///      are ephemeral and their addresses should not be relied upon" - so the
    ///      whole postflight reverted the first time this was pointed at live Arc,
    ///      after every contract had already constructed. The fork tests did not
    ///      catch it because they drive this as a CONTRACT INSIDE A TEST, where
    ///      `address(this)` is an ordinary address and the guard does not apply.
    ///      And forge is right on the substance: a one-shot ephemeral address is
    ///      the LEAST likely address for a handed-over registry to carry, so the
    ///      old sample was a slot that could never fire. The treasury is an
    ///      address that plausibly appears in a registry somebody else populated.
    function _assertOwnRegistry(Deployed memory d, Config memory c) internal view {
        address[2] memory sample = [msg.sender, c.treasury];
        for (uint256 i; i < sample.length; ++i) {
            (RewardMode mode, uint96 minShare) = d.launchConfig.configFor(sample[i]);
            require(
                mode == RewardMode.NONE && minShare == 0,
                "the launch registry already carries a reward config: is it the hookless line's?"
            );
        }
    }

    /*//////////////////////////////////////////////////////////////
                    🔴 THE HOOK: PROVENANCE AND PREDICATE
    //////////////////////////////////////////////////////////////*/

    /// @notice Prove the Portal now on chain will CREATE2 THIS REPOSITORY'S hook.
    ///
    /// @dev THE PORTAL CARRIES A COPY OF THE HOOK'S CREATION CODE. ~~IN ITS OWN
    ///      RUNTIME.~~ AS OF 2026-09-08 IT IS IN THE RUNTIME OF A STORE CONTRACT
    ///      THE PORTAL'S CONSTRUCTOR DEPLOYS, and `_hookInitCode` EXTCODECOPYs it
    ///      back. WHAT THIS FUNCTION PROVES IS UNCHANGED AND SO IS ITS CODE:
    ///      `_hookInitCode` still returns `creationCode ++ abi.encode(...NINE
    ///      arguments...)`, the bytes were still frozen at the PORTAL'S compile
    ///      time - the store's address and length are `immutable`, and no
    ///      function on the Portal can move either - and this function still
    ///      rebuilds the same hash from the creation code the compiler gave THIS
    ///      script and requires the two to be equal.
    ///
    ///      🔴 IT IS ALSO NOW THE DEPLOY-TIME PROOF THAT THE STORE IS INTACT,
    ///      WITHOUT HAVING BEEN CHANGED TO BE. The Portal's constructor already
    ///      refuses to exist unless the store round-trips to
    ///      `type(ArgusV4TaxHook).creationCode` - see {HookStoreMalformed} and
    ///      {HookStoreUnreadable} - so a Portal that answers this equality has
    ///      passed both. That is two independent bodies of code agreeing about
    ///      the same bytes at two different times, which is what the extraction
    ///      had to buy to be free.
    ///
    ///      🔴 WHAT IT PROVES: the deployed Portal's embedded hook creation code
    ///      is byte-identical to `type(ArgusV4TaxHook).creationCode` as compiled
    ///      in this run. Creation code carries the CBOR metadata trailer, which
    ///      hashes the compiler version, the optimizer settings and every source
    ///      in the compilation unit - so this equality also proves the two were
    ///      compiled the same way. That is the divergence `DEPLOYED.md` has to
    ///      protect against, since Arc cannot verify source at all.
    ///
    ///      🔴 WHAT IT DOES NOT PROVE, STATED PLAINLY: it does not prove the hook
    ///      source is correct, and it does not pin a hook ADDRESS. There is no
    ///      hook address to pin - see the contract header. It says only that the
    ///      hook this Portal will build is the hook in this tree.
    ///
    ///      It also incidentally re-derives `poolManager`, `quoteAsset`,
    ///      `POOL_FEE` and `TICK_SPACING` off the Portal, because all four are
    ///      inside the preimage. It is not relied on for those - each has its own
    ///      assertion above - but a disagreement here is a real disagreement.
    function _assertHookProvenance(Deployed memory d) internal view {
        ArgusV4HookedPortal p = d.portal;
        address splitter = p.predictSplitter(msg.sender, bytes32(0));

        bytes32 fromPortal = p.hookInitCodeHash(splitter, HOOK_PROBE_TAX_BPS, HOOK_PROBE_TAX_BPS);
        bytes32 local = keccak256(
            abi.encodePacked(
                type(ArgusV4TaxHook).creationCode,
                abi.encode(
                    address(p.poolManager()),
                    address(p),
                    splitter,
                    p.treasury(),
                    p.quoteAsset(),
                    p.POOL_FEE(),
                    p.TICK_SPACING(),
                    // NINE, not eight: the buy and sell legs are separate
                    // immutables and both enter the hook's creation code.
                    HOOK_PROBE_TAX_BPS,
                    HOOK_PROBE_TAX_BPS
                )
            )
        );
        require(
            fromPortal == local,
            "the Portal's hook creation code is not this repository's ArgusV4TaxHook"
        );
    }

    /// @notice Prove the deployed Portal's 14-bit predicate answers BOTH ways.
    ///
    /// @dev A predicate that only ever says yes is not a predicate, and the
    ///      hooked line has already shipped a refusal with `n = 0` and written
    ///      that down (`HookSaltInvalid`, F-6). So this mines one salt the Portal
    ///      ACCEPTS and finds one it REFUSES, and requires both answers off the
    ///      deployed contract at `ArgusV4HookedPortal:1026`.
    ///
    ///      The mined address is additionally required to carry EXACTLY
    ///      {HOOK_FLAGS_REQUIRED} in its low fourteen bits, computed here, so a
    ///      Portal whose `valid` said `true` for the wrong mask would be caught
    ///      by a reader that is not the Portal.
    function _assertHookPredicate(Deployed memory d) internal view {
        ArgusV4HookedPortal p = d.portal;

        (bytes32 goodSalt, address mined,) = mineHookSalt(p, msg.sender, bytes32(0), HOOK_PROBE_TAX_BPS);
        (address fromPortal, uint160 mask, bool valid) =
            p.predictHook(msg.sender, bytes32(0), goodSalt, HOOK_PROBE_TAX_BPS, HOOK_PROBE_TAX_BPS);

        require(fromPortal == mined, "the miner and the Portal disagree on the hook address");
        require(valid, "the Portal refuses an address this script mined for it");
        require(mask == HOOK_FLAGS_REQUIRED, "the mined mask is not the reviewed 0x2044");

        // THE NEGATIVE HALF. Walk until a salt the Portal refuses is found; on a
        // 1-in-16,384 target the first one almost always is, and a run in which
        // every one of the first eight is accepted is a broken predicate rather
        // than luck.
        bool sawRefusal;
        for (uint256 i = 1; i <= 8; ++i) {
            (,, bool v) = p.predictHook(msg.sender, bytes32(0), bytes32(i), HOOK_PROBE_TAX_BPS, HOOK_PROBE_TAX_BPS);
            if (!v) {
                sawRefusal = true;
                break;
            }
        }
        require(sawRefusal, "the Portal's hook predicate accepted eight unmined salts: it cannot refuse");
    }

    /*//////////////////////////////////////////////////////////////
                              THE MINER
    //////////////////////////////////////////////////////////////*/

    /// @notice Mine a `hookSalt` for a launch by `creator` with token salt
    ///         `tokenSalt` and tax `taxBps`, against the ACTUAL compiled creation
    ///         code of the hook the given Portal will deploy.
    ///
    /// @dev 🔴 THE INIT-CODE HASH IS ASKED OF THE PORTAL, NEVER REBUILT. That is
    ///      the whole discipline and `ArgusV4HookedPortal` states it: "A miner
    ///      that rebuilt this init code itself would be mining against its own
    ///      copy of the hook's constructor arguments, and would produce a salt
    ///      this Portal rejects for a reason no error message could explain."
    ///      There is no cached hash and no hardcoded salt anywhere in this file.
    ///
    ///      THE SEARCH IS OVER THE CREATE2 PREIMAGE AND NOT OVER `predictHook`,
    ///      for speed: the mean is 16,384 tries and 16,384 external calls do not
    ///      finish inside one call's gas. That makes the loop a reimplementation
    ///      of the thing under test, which on its own would be worthless - so it
    ///      is bracketed on both sides. BEFORE the loop, the salt formula is
    ///      probed against `hookCreate2Salt` on the deployed Portal. AFTER it,
    ///      every caller hands the winner back to
    ///      {ArgusV4HookedPortal-predictHook} and requires agreement.
    ///      {_assertHookPredicate} does it here; the rehearsal test does it again
    ///      and then LAUNCHES against the answer.
    ///
    ///      THE FREE-MEMORY POINTER IS RESET EVERY ITERATION. Solidity memory
    ///      only ever grows and each try allocates two hashing buffers, so a
    ///      25,000-try search allocates megabytes; the hooked line's measurement
    ///      suite ran out of memory partway through its eighth sample before this
    ///      was added. Nothing persists across iterations but the counter.
    ///
    ///      MEASURED ON THIS LINE: mean 16,384 tries, observed 2,795 to 41,508
    ///      over n = 8, and about 8 ms of keccak. The bound below is 2,000,000,
    ///      which is a 122x margin on the mean and still terminates.
    function mineHookSalt(ArgusV4HookedPortal p, address creator, bytes32 tokenSalt, uint16 taxBps)
        public
        view
        returns (bytes32 hookSalt, address predicted, uint256 tries)
    {
        bytes32 initHash = p.hookInitCodeHash(p.predictSplitter(creator, tokenSalt), taxBps, taxBps);

        // 🔴 THE SALT FORMULA IS CHECKED AGAINST THE PORTAL BEFORE THE LOOP, NOT
        // AFTER IT. The loop below computes `hookCreate2Salt` locally because
        // 16,384 external calls do not finish inside one call's gas - but a
        // locally computed formula that has drifted from the Portal's would
        // search a space the Portal does not use and fail after every one of
        // those 16,384 tries with an error about mining rather than about drift.
        // One probe, before any work, and the failure names the real cause.
        require(
            p.hookCreate2Salt(creator, bytes32(uint256(1))) == keccak256(abi.encode(creator, bytes32(uint256(1)))),
            "this miner and the Portal disagree on hookCreate2Salt"
        );

        uint256 fmp;
        assembly ("memory-safe") {
            fmp := mload(0x40)
        }
        for (uint256 i = 1; i < 2_000_000; ++i) {
            bytes32 hs = bytes32(i);
            bytes32 c2 = keccak256(abi.encode(creator, hs));
            address cand =
                address(uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), address(p), c2, initHash)))));
            if ((uint160(cand) & ArgusV4HookFlags.ALL_MASK) == HOOK_FLAGS_REQUIRED) {
                return (hs, cand, i);
            }
            assembly {
                mstore(0x40, fmp)
            }
        }
        revert("no hook salt found in 2,000,000 tries");
    }

    /*//////////////////////////////////////////////////////////////
                            LOW-LEVEL READS
    //////////////////////////////////////////////////////////////*/

    /// @dev A raw staticcall, checked for RETURNDATA LENGTH rather than only for
    ///      success. A call to a codeless address succeeds and returns nothing; a
    ///      high-level Solidity call would have caught it only because of the
    ///      `extcodesize` check the compiler inserts, which is precisely what
    ///      `Clones.clone` routes around, because the clone HAS code and the
    ///      delegatecall target does not.
    ///
    ///      The selector is DERIVED FROM THE SIGNATURE STRING rather than pasted,
    ///      so a typo cannot silently turn this into a check that never passes -
    ///      and it would fail closed rather than open, which is the only reason
    ///      that is survivable.
    function _answersWith32Bytes(address target, string memory signature) internal view returns (bool) {
        (bool ok, bytes memory ret) = target.staticcall(abi.encodeWithSignature(signature));
        return ok && ret.length == 32;
    }

    /// @dev `configFor(address)` returns `(RewardMode, uint96)` - two words.
    ///      Probed with an address that is certainly not a configured creator, so
    ///      the answer is the registry's zero value and the question is only
    ///      whether it can answer at all.
    function _configForAnswers(address registry) internal view returns (bool) {
        (bool ok, bytes memory ret) =
            registry.staticcall(abi.encodeWithSignature("configFor(address)", address(0xdead)));
        return ok && ret.length == 64;
    }

    /// @dev `decimals()` through a raw call, because the answer matters even when
    ///      the asset cannot give one, and `type(uint8).max` is a value no
    ///      legitimate asset returns.
    function _decimalsOf(address asset) internal view returns (uint256) {
        (bool ok, bytes memory ret) = asset.staticcall(abi.encodeWithSignature("decimals()"));
        if (!ok || ret.length != 32) return type(uint8).max;
        return abi.decode(ret, (uint256));
    }

    /// @dev `poolManager()` on the PositionManager. Hand-declared as a raw call
    ///      rather than through an interface, because this repository vendors no
    ///      v4 library and `IV4PositionManagerPad` does not declare it.
    function _poolManagerOf(address who) internal view returns (address) {
        (bool ok, bytes memory ret) = who.staticcall(abi.encodeWithSignature("poolManager()"));
        if (!ok || ret.length != 32) return address(0);
        return abi.decode(ret, (address));
    }

    /*//////////////////////////////////////////////////////////////
                                 REPORT
    //////////////////////////////////////////////////////////////*/

    /// @dev Did THIS run broadcast? Asked of forge rather than inferred.
    ///
    ///      Without it the banner says "infrastructure deployed" and prints six
    ///      paste-ready addresses on a run that deployed nothing - `forge script`
    ///      without `--broadcast` executes the whole script against forked live
    ///      state, so every contract is real inside the simulation and `_report`
    ///      cannot tell from chain state alone. There is NO chain-state
    ///      discriminator for this: a dry run and a broadcast produce identical
    ///      EVM state inside the simulation.
    ///
    ///      `ScriptResume` counts as broadcast because `--resume` DOES land
    ///      transactions. It is forbidden by the runbook for a different reason -
    ///      it skips the simulation, which is where every assertion lives.
    function _thisRunBroadcast() internal view returns (bool) {
        return vm.isContext(VmSafe.ForgeContext.ScriptBroadcast)
            || vm.isContext(VmSafe.ForgeContext.ScriptResume);
    }

    function _report(Deployed memory d) internal view {
        ArgusV4HookedPortal p = d.portal;
        bool landed = _thisRunBroadcast();

        console2.log("");
        if (landed) {
            console2.log("=== Argus v4 HOOKED line: infrastructure DEPLOYED (broadcast) ===");
        } else {
            console2.log("=== Argus v4 HOOKED line: SIMULATED - NOTHING WAS DEPLOYED ===");
            console2.log("");
            console2.log("This run did not broadcast. Every address below is a SIMULATION of what");
            console2.log("WOULD be deployed; none of them exists on chain, and they will not be the");
            console2.log("addresses a later broadcast produces - a CREATE address follows the");
            console2.log("deployer's nonce, which moves. DO NOT RECORD ANYTHING FROM THIS RUN.");
        }
        console2.log("chain             ", block.chainid);
        console2.log("block             ", block.number);
        console2.log("deployer          ", msg.sender);

        _reportAddresses(d);
        _reportImmutables(d);
        _reportLinkedLibraries();
        _reportHookProvenance(p, landed);
        _reportPaste(d, landed);
        _reportByHand();
    }

    /// @dev 🔴 A SEPARATE BLOCK FROM {_reportImmutables} ON PURPOSE, AND THE
    ///      LABEL SAYS WHY. That function's contract with its reader is that
    ///      every line under it was READ BACK off a deployed contract. These two
    ///      addresses were not and could not be: no getter returns them, and
    ///      what this script holds is the value its own linker used. Printing
    ///      them under that heading would quietly widen a promise the rest of
    ///      the block keeps exactly.
    ///
    ///      They are printed anyway because they belong in `DEPLOYED.md` beside
    ///      the six. Two contracts this deploy is permanently bound to, deployed
    ///      by the same `forge` run, that appear in no address list anywhere
    ///      else in this file.
    function _reportLinkedLibraries() internal view {
        console2.log("");
        console2.log("-- the TWO LINKED LIBRARIES, from this build's linker (NOT read back) --");
        console2.log("ArgusV4DevBuy         ", address(ArgusV4DevBuy));
        console2.log("ArgusV4Curve          ", address(ArgusV4Curve));
        console2.log("Both are reached by DELEGATECALL from the Portal - 2 sites and 3 sites -");
        console2.log("so each runs with the Portal's storage and balance. The identity of the");
        console2.log("code at both was checked against this repository in preflight, P13 and");
        console2.log("P13b, before any gas was spent. Record both.");
    }

    function _reportAddresses(Deployed memory d) internal view {
        console2.log("");
        console2.log("-- the six addresses --");
        console2.log("ArgusV4LaunchConfig   ", address(d.launchConfig));
        console2.log("ArgusV4RewardTracker  ", d.trackerImpl);
        console2.log("ArgusV4LaunchToken    ", d.tokenImpl);
        console2.log("ArgusV4HookedLocker   ", d.lockerImpl);
        console2.log("ArgusV4HookedSplitter ", d.splitterImpl);
        console2.log("ArgusV4HookedPortal   ", address(d.portal));
        console2.log("");
        console2.log("-- runtime extcodehash, for DEPLOYED.md --");
        console2.logBytes32(address(d.launchConfig).codehash);
        console2.logBytes32(d.trackerImpl.codehash);
        console2.logBytes32(d.tokenImpl.codehash);
        console2.logBytes32(d.lockerImpl.codehash);
        console2.logBytes32(d.splitterImpl.codehash);
        console2.logBytes32(address(d.portal).codehash);
    }

    /// @dev Read back off the deployed contracts rather than echoed from the
    ///      inputs, so the output is evidence of what landed rather than a
    ///      restatement of what was asked for. That is also why `Config` is not a
    ///      parameter here: there is nothing in it this function should trust.
    function _reportImmutables(Deployed memory d) internal view {
        ArgusV4HookedPortal p = d.portal;
        ArgusV4LaunchToken t = ArgusV4LaunchToken(d.tokenImpl);

        console2.log("");
        console2.log("-- the token implementation's FOUR PERMANENT immutables, read back --");
        console2.log("trackerImpl       ", t.trackerImpl());
        console2.log("poolManager       ", t.poolManager());
        console2.log("quoteAsset        ", t.quoteAsset());
        console2.log("launchConfig      ", address(t.launchConfig()));
        console2.log("");
        console2.log("-- the Portal's TEN PERMANENT immutables, read back --");
        console2.log("1 poolManager     ", address(p.poolManager()));
        console2.log("2 positionManager ", address(p.positionManager()));
        console2.log("3 stateView       ", address(p.stateView()));
        console2.log("4 tokenImpl       ", p.tokenImpl());
        console2.log("5 lockerImpl      ", p.lockerImpl());
        console2.log("6 splitterImpl    ", p.splitterImpl());
        console2.log("7 quoteAsset      ", p.quoteAsset());
        console2.log("8 treasury        ", p.treasury());
        console2.log("9 treasuryBps     ", uint256(p.treasuryBps()));
        console2.log("10 devBuyMaxBps   ", uint256(p.devBuyMaxBps()));
        console2.log("");
        console2.log("-- the registry decision, recorded --");
        console2.log("This line has its OWN ArgusV4LaunchConfig, deployed above. It is NOT the");
        console2.log("hookless line's. Day-one reward population is zero: every creator reads");
        console2.log("RewardMode.NONE, so a launch with dividendBps = 0 works and a launch with");
        console2.log("dividendBps != 0 reverts InvalidConfig until that creator calls setConfig.");
        console2.log("Sharing the hookless registry would instead have made every creator who");
        console2.log("EVER set a reward mode there unable to launch here at dividendBps = 0.");
        console2.log("");
        console2.log("EVERY LINE ABOVE IS IMMUTABLE AND HAS NO SETTER. The Portal has no owner,");
        console2.log("no pause and no upgrade path. Correcting ANY of them means deploying a new");
        console2.log("set, and every token launched by this one keeps pointing at this one.");
    }

    /// @dev 🔴 PROVENANCE IS AN OUTPUT OF THE DEPLOY, NOT A NOTE BESIDE IT.
    ///
    ///      A pool's `PoolKey` names its hook forever. A recompilation months
    ///      from now with a different compiler version or a different optimizer
    ///      setting produces different creation code, therefore different hook
    ///      addresses for the same inputs, therefore a verifier who concludes the
    ///      wrong thing about a live deployment. Arc cannot verify source at all
    ///      (`DEPLOYED.md`), so these five lines are the whole record.
    ///
    ///      `tools/v4-hooked-deploy/verify-hook-provenance.mjs` re-derives the
    ///      hash below from the recorded settings and the committed source, and
    ///      `test_F2` asserts the settings against the compiler's own metadata.
    function _reportHookProvenance(ArgusV4HookedPortal p, bool landed) internal pure {
        console2.log("");
        console2.log("-- HOOK PROVENANCE: copy ALL FIVE lines into DEPLOYED.md --");
        console2.log("hook creation code keccak256 (no constructor args):");
        console2.logBytes32(keccak256(type(ArgusV4TaxHook).creationCode));
        console2.log(string.concat("solc              ", SOLC_VERSION));
        console2.log(string.concat("evm_version       ", EVM_VERSION));
        console2.log(string.concat("optimizer         true, runs=", vm.toString(OPTIMIZER_RUNS)));
        console2.log(string.concat("bound to Portal   ", vm.toString(address(p))));
        console2.log("");
        console2.log("The Portal above carries that creation code in its own runtime and cannot");
        console2.log("be made to carry another. Every hook it ever CREATE2s is built from those");
        console2.log("bytes plus seven constructor arguments, so the hash is the hook line's");
        console2.log("identity for as long as this Portal exists.");
        if (!landed) {
            console2.log("");
            console2.log("THIS RUN DEPLOYED NOTHING, so the Portal address above is a simulation.");
            console2.log("The creation-code hash is real - it is a property of this tree, not of");
            console2.log("the chain - but do not record it against an address that does not exist.");
        }
    }

    /// @dev 🔴 THE PASTE BLOCK IS PRINTED ONLY BY A RUN THAT BROADCAST.
    ///
    ///      It is the one thing here whose output a human copies into a config
    ///      file, and on a simulation those addresses do not exist. Printing them
    ///      behind a warning is not enough: the warning is at the top of a long
    ///      run and the addresses are what the eye goes to. So the copyable form
    ///      is WITHHELD rather than annotated.
    ///
    ///      Not `console2.log(string, address)`: that inserts a space around the
    ///      separator, so the line cannot be pasted.
    function _reportPaste(Deployed memory d, bool landed) internal pure {
        console2.log("");
        if (landed) {
            console2.log("-- paste into .env --");
            console2.log(string.concat("ARGUS_V4_HOOKED_PORTAL=", vm.toString(address(d.portal))));
            console2.log(string.concat("ARGUS_V4_HOOKED_LAUNCH_CONFIG=", vm.toString(address(d.launchConfig))));
            console2.log(string.concat("ARGUS_V4_HOOKED_TOKEN_IMPL=", vm.toString(d.tokenImpl)));
            console2.log(string.concat("ARGUS_V4_HOOKED_TRACKER_IMPL=", vm.toString(d.trackerImpl)));
            console2.log(string.concat("ARGUS_V4_HOOKED_LOCKER_IMPL=", vm.toString(d.lockerImpl)));
            console2.log(string.concat("ARGUS_V4_HOOKED_SPLITTER_IMPL=", vm.toString(d.splitterImpl)));
        } else {
            console2.log("-- NOTHING TO PASTE: this run broadcast no transactions --");
            console2.log("The .env block is printed only by a run that actually deployed.");
        }
    }

    /// @dev The honest measure of what this script did NOT do. Every line here is
    ///      something a human still has to get right by hand, and the list is
    ///      reproduced in `ARGUS_V4_HOOKED_DEPLOY_SCRIPT.md` §8 with the reason
    ///      each one cannot be automated.
    function _reportByHand() internal pure {
        console2.log("");
        console2.log("-- WHAT THIS SCRIPT HAS NOT PROVED, AND YOU MUST --");
        console2.log("1. THE TREASURY ADDRESS IS THE ONE YOU MEANT. Read it again. It is");
        console2.log("   immutable, it takes 10% of every stream, and nothing on chain checks it.");
        console2.log("2. THE REHEARSAL LAUNCH. Nothing above has launched a token through this");
        console2.log("   Portal, mined a hook, or bound a locker. Run the fork suite.");
        console2.log("3. THE FRONT END MINES THE HOOK SALT AND THERE IS NO DEFAULT. A launch");
        console2.log("   with an unmined hookSalt REVERTS - it does not open an untaxed pool -");
        console2.log("   but a front end that cannot mine cannot launch at all.");
        console2.log("4. THE REWARD CONFIG IS WRITTEN BEFORE THE LAUNCH, AND YOUR FRONT END MUST");
        console2.log("   POINT AT THE REGISTRY ABOVE. This line has its own; a creator configured");
        console2.log("   on the hookless line's registry is NOT configured here. A creator at");
        console2.log("   RewardMode.NONE launching with dividendBps != 0 reverts InvalidConfig,");
        console2.log("   and the Portal cannot say why.");
        console2.log("5. THE TREASURY CAN RECEIVE, AND IS NOT ON ARC'S NODE-LEVEL BLOCKLIST.");
        console2.log("   Every payout on this line is a native call. No fork test covers that.");
        console2.log("6. RECORD THE HOOK PROVENANCE BLOCK. Arc cannot verify source. If it is");
        console2.log("   not written down now it cannot be recovered later.");
        console2.log("7. THE DEV-BUY SUPPLY CAP IS DISABLED ON THIS LINE, DELIBERATELY. At");
        console2.log("   10000 bps the check is `tokensOut > supply`, which no swap can meet, so");
        console2.log("   a creator may take as much of their own supply inside launch() as the");
        console2.log("   price bound allows. This was chosen, not inherited - the previous 2000");
        console2.log("   came from the HOOKLESS line's worked .env and was removed on purpose.");
        console2.log("   It is immutable: restoring a cap means deploying a new set.");
        console2.log("   WHAT STILL BOUNDS IT: DEV_BUY_MAX_TICK_MOVE, 4.00x of price travel.");
        console2.log("   That one stops the swap and refunds the rest rather than reverting, so");
        console2.log("   a creator who sends too much is partially filled and repaid.");
    }
}
