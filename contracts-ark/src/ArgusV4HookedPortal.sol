// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

import {IV4PositionManager, V4PoolKey} from "./ArgusV4FeeLocker.sol";
import {
    IV4PoolManager,
    IV4PositionManagerPad,
    IV4StateView,
    IArgusV4LaunchToken,
    IPermit2,
    V4SwapParams,
    V4TokenMeta
} from "./ArgusV4Portal.sol";
import {ArgusV4HookedLocker} from "./ArgusV4HookedLocker.sol";
import {ArgusV4HookedSplitter, SplitterConfig} from "./ArgusV4HookedSplitter.sol";
import {ArgusV4HookFlags, ArgusV4TaxHook} from "./ArgusV4TaxHook.sol";
import {ArgusUnits} from "./libraries/ArgusUnits.sol";
import {ArgusV4Curve} from "./libraries/ArgusV4Curve.sol";
import {ArgusV4DevBuy} from "./libraries/ArgusV4DevBuy.sol";
import {TickMath} from "./libraries/TickMath.sol";
import {ArgusConstants, ArgusErrors} from "./types/ArgusTypes.sol";

/// @notice Everything a creator chooses for one HOOKED v4 launch.
///
/// @dev The first four fields are {V4LaunchParams} verbatim, and `bondFdvUsdc6`
///      after them is {LaunchParams} from the v3 line verbatim. The five at the
///      end are this line's whole reason for existing, and every field here is
///      PERMANENT from the moment {ArgusV4HookedPortal-launch} returns: there is
///      no setter for any of them on any contract this launch deploys.
struct V4HookedLaunchParams {
    string name;
    string symbol;
    uint256 totalSupply;
    /// @dev QUOTE-denominated in the 6-decimal USDC view - $2,500 is `2_500e6`.
    uint256 startFdvUsdc6;
    /// @notice The bonding milestone, same denomination. Crossing it makes
    ///         {ArgusV4HookedPortal-bond} latch. IT MOVES NO FUNDS - see the
    ///         note on that function.
    ///
    /// @dev MUST BE STRICTLY GREATER THAN {startFdvUsdc6}, and that is checked
    ///      in two places for two different failures: `InvalidConfig` in
    ///      {ArgusV4HookedPortal-launch} rejects a target at or below the
    ///      opening valuation, and `TickRangeInvalid` in `_openPool` rejects the
    ///      pair that passes THAT check and still snaps onto the same tick,
    ///      which any two valuations less than one spacing (~2%) apart do.
    ///
    ///      🔴 ADDING THIS FIELD CHANGED `launch`'s SELECTOR, and that is the
    ///      loud kind of break rather than the silent kind. The tuple is part of
    ///      the signature, so a caller built against the old shape now hits an
    ///      unknown selector instead of shifting five `uint16`s by one word and
    ///      launching with a tax it did not choose.
    uint256 bondFdvUsdc6;
    /// @notice The creator's tax on a BUY, 0-900 bps, ON TOP OF the pool's 1%
    ///         LP fee.
    ///
    /// @dev 🔴 ONE LEG MAY BE `0`; BOTH MAY NOT. The hook refuses a launch
    ///      with no tax on either side (`ZeroTaxNotAllowed`), because it earns
    ///      its creator nothing and can never be changed. A zero on one side is
    ///      a real configuration and stays legal.
    uint16 buyTaxBps;
    /// @notice The creator's tax on a SELL, 0-900 bps, independent of the buy.
    uint16 sellTaxBps;
    /// @notice The slider. These four MUST sum to exactly 10000 and they govern
    ///         BOTH revenue streams and BOTH currencies.
    uint16 creatorBps;
    uint16 burnBps;
    uint16 dividendBps;
    uint16 liquidityBps;
}

/// @notice The two values this Portal reads off the launch token - one on the
///         IMPLEMENTATION at construction, one on the CLONE during a launch.
///
/// @dev `IArgusV4LaunchToken`, imported from the frozen `ArgusV4Portal`, carries
///      only `initialize`, and that contract is merged with an open deploy PR so
///      it cannot be extended. Declared here rather than imported from
///      {ArgusV4HookedSplitter} so this contract's constructor does not depend on
///      a file that is being reworked beside it.
interface IArgusV4LaunchTokenView {
    /// @dev An immutable on the implementation - every clone reports the same
    ///      value, so it is answerable before any launch exists. F-3.
    function quoteAsset() external view returns (address);

    /// @dev Per-clone storage, written by `initialize`. `address(0)` under
    ///      `RewardMode.NONE`, which is a legal launch. F-1.
    function rewardTracker() external view returns (address);
}

/// @title ArgusV4HookedPortal
/// @notice Launches one token, its HOOKED Uniswap v4 pool, its single-sided
///         curve position, its permanent LP lock, its per-launch tax hook and
///         its fee splitter, in one transaction that costs the creator nothing
///         but gas.
///
/// @dev THIS IS `ArgusV4Portal` RE-DERIVED FOR A HOOKED POOL, NOT PORTED. Read
///      that contract first. Everything it establishes - CREATE2 salt mining with
///      `assert deployed == predicted`; the position minted STRAIGHT to a locker
///      the Portal never owns; the four-layer single-sidedness argument; the
///      supply anchor and exactly what it does and does not prove; no owner, no
///      pause, no upgrade, no fee switch - carries over verbatim in spirit and is
///      not repeated here.
///
///      🔴 IT IS A SEPARATE CONTRACT BECAUSE IT HAD TO BE, NOT BECAUSE IT WAS
///      TIDIER. `ArgusV4Portal.HOOKS` is `address(0)`, a `public constant`
///      asserted in the constructor AND again on every launch, and its
///      {poolIdFor} is a PURE function of the token plus four constants with
///      `hooks: HOOKS` baked into the hash. A hooked pool cannot be reached from
///      it by any argument. It is also frozen, audited, and its deploy PR is
///      open. §3.1 of `ARGUS_V4_HOOKED_LINE_REPORT.md` is the composition survey:
///      what was reused unchanged, what could not be, and why for each.
///
///      ------------------------------------------------------------------
///      H-1  THE HOOK IS PER LAUNCH, AND THE ADDRESS IS MINED OFF CHAIN
///      ------------------------------------------------------------------
///      C-5: a hook's permissions ARE its address as an exact 14-bit target, so
///      the address must be MINED. Mining is a geometric search with p = 2**-14 -
///      mean 16,384 tries, and `SPIKE_HOOK_CARDINALITY.md` Q2.1 measured a spread
///      of 2,795 to 41,508 over n = 8. THAT SEARCH CANNOT HAPPEN ON CHAIN: at
///      roughly a keccak per try the mean alone is over a million gas and the
///      TAIL IS UNBOUNDED, so a launch would revert for a reason no caller could
///      predict or price.
///
///      So the caller mines and this contract VERIFIES, which is the same
///      division of labour as {predictToken}. A mis-mined salt is a reverted
///      launch, never a pool with no tax: the hook's own constructor refuses to
///      exist at a wrong address, and {_deployHook} re-asserts the mask after the
///      fact. The front end's job is in §4.2 of the report.
///
///      🔴 AND THE SALT IS DERIVED FROM `msg.sender`, WHICH IS AN
///      ANTI-FRONT-RUNNING MEASURE AND NOT A CONVENIENCE. A raw caller salt is
///      visible in the mempool, and CREATE2 to an occupied address fails: an
///      observer could deploy the identical hook at the identical address first
///      and every retry would fail identically. Mixing in the creator moves the
///      attacker's hook somewhere else. Same defence `ArgusV4Portal._grindSalt`
///      already applies to the token address, for the same reason.
///
///      ------------------------------------------------------------------
///      H-2  THE DEPLOY ORDER IS FORCED, AND EVERY EDGE IS A REAL DEPENDENCY
///      ------------------------------------------------------------------
///      Five contracts, one transaction, and the order is not a preference:
///
///        1. SPLITTER, at a DETERMINISTIC clone address. It has to exist first
///           because the hook takes it as a constructor argument, and it has to
///           be deterministic because that argument is inside the init code the
///           caller mined against. `Clones.cloneDeterministic` makes the address
///           a pure function of `(impl, salt, this)`.
///           🔴 ITS SALT IS DERIVED FROM THE TOKEN SALT, NOT THE HOOK SALT, AND
///           THAT IS LOAD-BEARING: deriving it from `hookSalt` would make the
///           splitter address move every time the miner tried a new hook salt,
///           which moves the hook's init code, which moves the address it is
///           mining for. That is a fixed point, not a search, and it would be
///           unminable.
///        2. HOOK, CREATE2 at the mined address, naming the splitter.
///        3. LOCKER, a clone, naming the hook and the splitter.
///        4. TOKEN, a clone at a ground salt, exempting all three.
///        5. SPLITTER.initialize, which reads the token's reward tracker - and
///           can only do so AFTER `ArgusV4LaunchToken.initialize` has cloned it.
///
///      Only then is the pool opened, and {ArgusV4TaxHook-beforeInitialize}
///      binds it to the hook in the same call.
///
///      ------------------------------------------------------------------
///      H-3  THE SALT GRIND'S SECOND CHECK IS NOW UNREACHABLE, AND IT STAYS
///      ------------------------------------------------------------------
///      `ArgusV4Portal._grindSalt` loops until it finds a token address that is
///      both uncontested and whose POOL does not already exist. On this line the
///      pool half cannot fail: the `PoolId` contains the hook, the hook was
///      CREATE2'd seconds earlier at an address nothing else can occupy, so no
///      pool naming it can pre-exist. The check is kept anyway. It costs one
///      `getSlot0` per try, it is the check that would catch the reasoning above
///      being wrong about a deployment nobody re-read, and a launch that
///      inherited an opening price a stranger chose is the failure it exists to
///      prevent.
///
///      ------------------------------------------------------------------
///      H-4  THE CURVE MATHEMATICS IS COPIED, AND THE COPY IS TESTED AGAINST THE
///      ORIGINAL
///      ------------------------------------------------------------------
///      `_liquidityForWholeSupply`, `_sqrtPriceX96FromFdv` and `_alignToSpacing`
///      are `internal`/`private` on `ArgusV4Portal`, so they cannot be called
///      from here, and extracting them into a library would mean EDITING a
///      frozen, audited contract whose deploy PR is open. They are therefore
///      duplicated verbatim, comments included, and duplication is a drift
///      hazard rather than a free choice.
///
///      What makes it safe is that the drift is MEASURED rather than promised:
///      `HookedMathParityTest` drives `ArgusV4PortalHarness` - which exposes the
///      FROZEN Portal's own internals - and this contract's copies over the same
///      inputs, including a fuzz, and asserts they agree. A test that
///      reimplemented the arithmetic instead would share its blind spot; this one
///      compares two independently-compiled bodies of code.
///
///      ------------------------------------------------------------------
///      SEAMS LEFT OPEN, AND THEY ARE THE FROZEN PORTAL'S
///      ------------------------------------------------------------------
///      `tokenImpl` is a constructor immutable whose honesty this contract
///      cannot verify - `ArgusV4Portal`'s note verbatim, and it does not change
///      here.
///
///      TWO OF THE FROZEN PORTAL'S SEAMS ARE NOW CLOSED AND THIS PARAGRAPH USED
///      TO DENY BOTH. The dev buy arrived with {ArgusV4DevBuy}, and the BOND
///      MILESTONE arrived with `bondFdvUsdc6`, which this Portal turns into a
///      tick at launch and hands to the hook through
///      {ArgusV4TaxHook-bindBond}. The LATCH is the hook's, not this contract's,
///      and there is no crank: {ArgusV4TaxHook-afterSwap} records the crossing on
///      the swap that causes it. It is a SIGNAL, not a graduation - nothing
///      moves, re-ranges or re-mints, because the position is permanently locked
///      and the pool is already the venue. Graduation, in the sense of migrating
///      liquidity somewhere else, remains open and on this line has nowhere to
///      go. What DOES
///      change is that this line's `tokenImpl` additionally has to be a token
///      whose `transfer` cannot revert, because {ArgusV4TaxHook-afterSwap} settles
///      the token leg inside `PoolManager.swap` and a reverting transfer there
///      would brick the pool. `ArgusV4LaunchToken` satisfies it - its `_update`
///      is `super._update` plus a gas-capped try/catch - and §9 of the report
///      records it as a binding requirement on the seam rather than a property of
///      this contract.
contract ArgusV4HookedPortal is ReentrancyGuard {
    using SafeERC20 for IERC20;

    // ------------------------------------------------------------ constants --

    uint8 private constant ACTION_MINT_POSITION = 0x02;
    uint8 private constant ACTION_SETTLE_PAIR = 0x0d;

    address public constant PERMIT2 = 0x000000000022D473030F116dDEE9F6B43aC78BA3;

    /// @notice The 1% tier and its spacing. The pool's OWN fee, which is genuine
    ///         LP compensation and is EXPECTED to be shared with any third party
    ///         who adds liquidity.
    ///
    /// @dev SAME TIER AS THE HOOKLESS LINE, AND THE SAMENESS IS THE POINT: a
    ///      launch here is economically indistinguishable to a router or an
    ///      aggregator from what the Argus v3 and hookless v4 lines already do,
    ///      and the tax rides on top rather than inside it. `ArgusV4Portal`'s
    ///      census - 270 `Initialize` events over the full history of v4 on Arc,
    ///      no sampling - found 24 pools at exactly this shape, the largest
    ///      unhooked cohort on the chain.
    ///
    ///      🔴 AND IT MUST BE A STATIC FEE. `hooks != address(0)` MAKES a dynamic
    ///      fee legal here where the hookless line cannot have one - but this
    ///      line does not take it, and {ArgusV4TaxHook}'s note argues why: a
    ///      dynamic rate needs the `BEFORE_SWAP` bit, the bit is in an address
    ///      that can never change, and the settled specification is one permanent
    ///      rate with no expiry. §8 of the report states what that forecloses.
    uint24 public constant POOL_FEE = 10_000;
    int24 public constant TICK_SPACING = 200;

    /// @notice The pool's own LP fee expressed in bps: 100, i.e. 1%.
    ///
    /// @dev 🔴 PUBLIC, AND IT EXISTS TO STOP ONE SPECIFIC MISREADING. The product
    ///      promises "1% minimum". The creator's own cut tops out at 10% and
    ///      the pool's 1% sits on top of it, so a trader pays at most 11%.
    ///      A creator reads "minimum
    ///      1%" as "there is always at least 1% of TAX" and there is not: a total
    ///      of 1% is this constant and `taxBps == 0`, which is NO TAX WHATEVER.
    ///      The two numbers are different things travelling different paths - the
    ///      1% accrues to liquidity providers including third parties, the tax is
    ///      taken by the hook before liquidity accounting and cannot be diluted by
    ///      anyone. §6.1 of the report says it again in the creator's own words.
    uint16 public constant TOTAL_FEE_FLOOR_BPS = 100;

    /// @notice The creator's tax ceiling, 9%, so the TOTAL tops out at 10%.
    uint16 public constant MAX_TAX_BPS = 1_000;

    /// @notice How many ABI words this Portal's {launches} getter returns.
    ///
    /// @dev 🔴 THIS EXISTS BECAUSE TWO HOOKED PORTALS ARE LIVE AT ONCE AND
    ///      NOTHING ELSE TELLS THEM APART. The keeper's discriminator is
    ///      "`splitterImpl()` answers and `lockerTreasuryBps()` reverts", which
    ///      separates HOOKED from HOOKLESS and nothing more - both hooked
    ///      Portals pass it, and `tools/keeper/lib/lines.mjs` holds one word
    ///      count per kind. Measured on chain rather than argued: the live
    ///      `0x7A17Ab01…`, which has `JOAN` on it, answers `launches()` in 288
    ///      bytes - NINE words - and REVERTS on this selector. This Portal
    ///      answers ten. So a reader asks this first and learns the shape before
    ///      it decodes anything:
    ///
    ///        answers  -> use this number
    ///        reverts  -> the nine-word hooked Portal
    ///
    ///      A CONSTANT GETTER RATHER THAN A VERSION NUMBER, deliberately. A
    ///      `VERSION()` would need a table mapping versions to widths, kept
    ///      somewhere else, that can rot; this IS the fact the reader needs, and
    ///      `HookedBondTest` asserts it against the compiled ABI so it cannot
    ///      drift from the struct it describes.
    uint8 public constant LAUNCH_STRUCT_WORDS = 10;

    int24 public constant MIN_USABLE_TICK = -887_200;
    int24 public constant MAX_USABLE_TICK = 887_200;

    uint256 private constant Q96 = 1 << 96;

    /// @dev v4 wants the swap's price limit strictly INSIDE the domain, hence
    ///      the +1 / -1.
    uint160 private constant MIN_SQRT_LIMIT = TickMath.MIN_SQRT_RATIO + 1;
    uint160 private constant MAX_SQRT_LIMIT = TickMath.MAX_SQRT_RATIO - 1;

    /// @notice How far the creator's opening buy may move the opening price, as
    ///         a tick offset. `1.0001 ** 13863` is 4.00x.
    ///
    /// @dev THE SAME NUMBER AND THE SAME ARGUMENT AS {ArgusV4Portal}, and it is
    ///      there because a measurement contradicted an assumption. With the
    ///      limit at the domain extreme v4 does not partially fill - it absorbs
    ///      the entire input. An offer of 50,000,000 quote against a 2,500
    ///      opening valuation bought 99.99% of supply and refunded NOTHING.
    ///
    ///      IT IS NOT THE SAME JOB AS {devBuyMaxBps}. The cap bounds how much
    ///      SUPPLY one buy may take and REVERTS the launch when it is exceeded;
    ///      this bounds how far the buy may move the PRICE and stops the swap
    ///      instead, refunding the rest. A revert is the wrong instrument for a
    ///      creator who simply sent too much.
    ///
    ///      🔴 READ OFF THE LIBRARY, NOT WRITTEN DOWN AGAIN, AND THAT IS A FIX
    ///      RATHER THAN A TIDY-UP. This Portal does not enforce this bound - it
    ///      does not even mention it outside this line. `ArgusV4DevBuy`
    ///      `_priceLimit` does, under DELEGATECALL, from a constant of its own.
    ///      While the two were separate literals this one was DECORATIVE:
    ///      measured, raising it here to 20,000 left `HookedDevBuyPriceCeilingTest`
    ///      green, and raising the library's copy instead turned it red. A
    ///      published ceiling that is not the enforced ceiling is worse than no
    ///      getter at all, because `DEPLOY_V4.md` tells an operator to read it.
    ///
    ///      A constant initialised from another constant is resolved by the
    ///      compiler, so this is the same byte for byte as the literal it
    ///      replaces - measured at +0 runtime bytes, which MATTERED because this
    ///      contract was close to the EIP-170 ceiling. ~~450 bytes of margin.~~
    ///      RE-MEASURED 2026-09-09 on `arc-chain` `90c1273`, after the hook-code
    ///      extraction: **17,594 runtime, 6,982 of margin**. The 450 described an
    ///      earlier build; immediately BEFORE the extraction, on `daaa586`, it is
    ///      24,324 with 252 of margin. THE +0 FINDING STANDS - it is simply no
    ///      longer the thing standing between this contract and the ceiling.
    int24 public constant DEV_BUY_MAX_TICK_MOVE = ArgusV4DevBuy.DEV_BUY_MAX_TICK_MOVE;

    /// @dev Domain separator for the splitter's deterministic salt, so a
    ///      creator's splitter salt can never collide with their token salt.
    bytes32 private constant SPLITTER_SALT_DOMAIN = "ARGUS_V4_HOOKED_SPLITTER";

    // ----------------------------------------------------------- immutables --

    // forge-lint: disable-start(screaming-snake-case-immutable)

    IV4PoolManager public immutable poolManager;
    IV4PositionManagerPad public immutable positionManager;
    IV4StateView public immutable stateView;

    address public immutable tokenImpl;
    address public immutable lockerImpl;
    address public immutable splitterImpl;

    /// @notice Arc's `0x3600` ERC-20 view of USDC - the quote leg for every
    ///         launch this Portal does.
    address public immutable quoteAsset;

    /// @notice Protocol destination for its share of BOTH revenue streams.
    address public immutable treasury;

    /// @notice The treasury's cut, taken off the top of both streams and both
    ///         currencies before the creator's allocation is applied.
    ///
    /// @dev 1000 = 10%, matching the hookless line's `lockerTreasuryBps` and the
    ///      v3 line's protocol fee. Bounded to `[1, 3000]` at construction - see
    ///      the F-2 block there for why the ceiling is 3000 and not the 1000 this
    ///      line ships at. A CONSTRUCTOR IMMUTABLE WITH NO SETTER, on
    ///      purpose: the same posture `ArgusV4Portal` takes, and it means the
    ///      protocol's share of every token this Portal ever launches was fixed
    ///      at deploy time by a transaction anyone can read.
    uint16 public immutable treasuryBps;

    /// @notice The largest share of supply a creator may buy inside their own
    ///         launch transaction, in bps. PERMANENT, no setter. 10000 is
    ///         uncapped; zero is refused at construction.
    uint16 public immutable devBuyMaxBps;

    /// @dev The contract whose RUNTIME is `0x00 || type(ArgusV4TaxHook).creationCode`,
    ///      deployed by this Portal's own constructor and by nothing else.
    ///
    ///      🔴 `private`, AND THAT IS NOT STYLE. A `public` getter here is a new
    ///      external selector, and `HookedPortalSurfacePin` pins the hooked
    ///      Portal's surface at exactly 32 entries. Two public getters made it 34
    ///      and the pin went red - which is the pin doing its job. Measured cost
    ///      of obeying it: 124 runtime bytes, which is 1.8% of the 6,762 this
    ///      extraction frees. Nothing off chain needs to read either value: the
    ///      only thing a caller wants is {hookInitCodeHash}, which is public,
    ///      answers the same question, and does not depend on how the bytes are
    ///      stored.
    address private immutable hookStore;

    /// @dev `type(ArgusV4TaxHook).creationCode.length`, frozen at the Portal's
    ///      compile time. The store's runtime is one byte longer - see the STOP
    ///      prefix in {_deployHookStore}.
    uint256 private immutable hookCodeLength;

    // forge-lint: disable-end(screaming-snake-case-immutable)

    // -------------------------------------------------------------- storage --

    /// @notice One launch.
    /// @dev Carries `hook` where `ArgusV4Portal.Launch` carries nothing of the
    ///      kind - it has no pool field at all because its `PoolId` is a pure
    ///      function of the token. Here it is not: the hook is in the key, so the
    ///      hook has to be stored for {poolIdFor} to be answerable at all.
    ///
    ///      ------------------------------------------------------------------
    ///      🔴 THE BOND FIELDS ARE APPENDED, AND THE ORDER IS THE WHOLE POINT
    ///      ------------------------------------------------------------------
    ///      `launches(address)` returns one ABI word per field, and its readers
    ///      decode BY POSITION: `tools/keeper/lib/lines.mjs` holds a frozen
    ///      `launchWords`/`lockerWord` table, and `ark-web/lib/portals.ts` hands
    ///      viem a hand-written output list. This getter therefore went from
    ///      NINE words to ELEVEN, and where the two new ones go decides whether
    ///      a reader that has not been updated is WRONG or merely INCOMPLETE.
    ///
    ///      APPENDED, a stale nine-output decoder reads words 0..8 - every one
    ///      of them still the field it has always been - and ignores the tail.
    ///      It cannot see the milestone, which is true and visible. Measured, not
    ///      assumed: viem 2.56.0, a nine-output ABI against a ten-word return,
    ///      decodes all nine correctly and does not throw.
    ///
    ///      🔴 THERE IS NO `bonded` FIELD HERE AND THAT IS NOT AN OMISSION. The
    ///      flag lives on {ArgusV4TaxHook}, because the hook is the only contract
    ///      in this system that runs on a trade and therefore the only one that
    ///      can latch a crossing that begins and ends inside one block. Word 4 of
    ///      this struct is the hook, so every reader that wants the flag already
    ///      holds the address to ask - `ark-web/lib/board.ts` decodes it for
    ///      `poolIdFor` and the keeper's line table has it at `hookWord: 4` - and
    ///      `hook.bonded()` joins a multicall they already make. Mirroring it
    ///      here would have cost 270 bytes of EIP-170 margin to save a round trip
    ///      nobody was making.
    ///
    ///      MIRRORING THE v3 LINE, which puts `tickBond` third and `bonded`
    ///      fifth, would have inserted into the middle: `lockerWord = 3` would
    ///      read `tokenIsToken0` AS AN ADDRESS, and a keeper would then send
    ///      `collect()` to `0x00..01`. Nothing reverts, nothing logs, and the
    ///      number on the screen is simply wrong. So the v3 shape is
    ///      deliberately NOT followed here, and this is the one place in this
    ///      contract where that lineage is broken on purpose.
    ///
    ///      IT COSTS ONE STORAGE SLOT AND THAT IS THE PRICE OF THE ABOVE.
    ///      `positionId` closes slot 4, so `tickBond` (3 bytes) and `bonded`
    ///      (1 byte) open slot 5 with 28 bytes spare. Placed between
    ///      `sellTaxBps` and `positionId` they would have packed into slot 3's
    ///      spare 8 bytes for free - and moved `positionId` from word 8 to word
    ///      10. About 20k gas, once, on a transaction that already deploys five
    ///      contracts, initializes a pool and mints a v4 position.
    ///
    ///      The keeper is the one reader already defended against this: its
    ///      `readLaunch` refuses on `words !== LAUNCH_WORDS[kind]` rather than
    ///      indexing into a shape it does not recognise, so a keeper that has
    ///      not been updated fails LOUDLY on a bonded-line pad either way.
    struct Launch {
        address creator;
        int24 tickStart;
        bool tokenIsToken0;
        address locker;
        address hook;
        address splitter;
        uint16 buyTaxBps;
        uint16 sellTaxBps;
        uint256 positionId;
        /// @dev The bond milestone as a TICK, in the pool's ACTUAL ordering:
        ///      strictly above `tickStart` when the token is currency0 and
        ///      strictly below it when it is currency1, because a rise in
        ///      dollars is a fall in pool terms in a reversed pair.
        int24 tickBond;

    }

    mapping(address token => Launch) public launches;
    address[] public allTokens;

    // --------------------------------------------------------------- events --

    event TokenCreated(
        address indexed token,
        address indexed creator,
        string name,
        string symbol,
        bytes32 poolId,
        string imageURI,
        string website,
        string twitter,
        string telegram
    );
    event CurveOpened(
        address indexed token,
        bytes32 indexed poolId,
        address locker,
        uint256 positionId,
        uint128 liquidity,
        int24 tickLower,
        int24 tickUpper
    );
    event PartsDeployed(address indexed token, address locker, address hook, address splitter);

    /// @notice The creator's opening buy, in the launch transaction.
    /// @param quoteIn6 what the swap actually CONSUMED, in the 6dp view - not
    ///        `msg.value`. The two differ whenever the creator sends more than
    ///        the curve absorbs at the ceiling, or sends wei below the 1e12
    ///        grid, and the difference is refunded.
    /// @param tokensOut what the creator received, measured as this Portal's own
    ///        balance delta rather than read off the venue's report.
    event DevBuy(address indexed token, address indexed creator, uint256 quoteIn6, uint256 tokensOut);

    /// @notice The permanent fee configuration of one launch, in one event.
    /// @dev Everything an indexer, a front end or a buyer needs to state what a
    ///      token charges and where it goes, emitted once and never amended
    ///      because nothing here can be amended.
    event FeeConfigured(
        address indexed token,
        address indexed hook,
        uint16 lpFeeBps,
        uint16 buyTaxBps,
        uint16 sellTaxBps,
        uint16 treasuryBps,
        uint16 creatorBps,
        uint16 burnBps,
        uint16 dividendBps,
        uint16 liquidityBps
    );

    // --------------------------------------------------------------- errors --

    error InvalidConfig();
    error TickRangeInvalid();
    error PriceOutOfRange();
    error LaunchGriefed();
    error NotSingleSided();
    error SeedFailed();
    error LiquidityOverflow();
    error SupplyTooLarge();
    error SupplyNotAnchored();
    error PoolMispriced();
    error PositionPoolMismatch();
    error PositionRangeMismatch();
    error PositionLiquidityMismatch();
    error PositionNotDelivered();
    error TaxTooHigh();

    /// @dev Both legs were zero. One may be; both may not - a token that taxes
    ///      neither side earns its creator nothing for its whole life and has no
    ///      setter to fix it, so it is refused rather than deployed.
    error ZeroTaxNotAllowed();
    error InvalidAllocation();

    /// @dev The opening buy took more supply than {devBuyMaxBps} allows.
    error DevBuyExceedsCap();

    /// @dev {unlockCallback} was reached other than from inside a launch of this
    ///      Portal's own making.
    error UnexpectedCallback();

    /// @dev A launch consumed quote that was not the creator's, or the venue's
    ///      account of what it spent disagrees with what actually left. Both are
    ///      this error because both mean the same thing: the Portal can no
    ///      longer vouch for the number it is about to refund and emit.
    error QuoteConsumed();

    /// @dev The creator's refund could not be delivered.
    ///
    ///      FATAL, and on Arc that is not the close call it is elsewhere. The
    ///      refund is a NATIVE `call{value:}`, so a failure is the recipient's
    ///      own code refusing it, not a token contract's blocklist. The only way
    ///      to fail here is to be a contract with no payable fallback, or one
    ///      that reverts on purpose, and in both cases the alternative to
    ///      reverting is stranding the creator's own quote in a Portal with no
    ///      function to move it.
    error RefundFailed();

    /// @dev The caller's mined salt did not produce an address carrying exactly
    ///      {ArgusV4HookFlags-REQUIRED}. See H-1.
    error HookSaltInvalid(address produced, uint160 mask);

    /// @dev CREATE2 produced nothing - the address is already occupied.
    error HookDeployFailed();

    /// @dev The hook-code store could not be created at all - `CREATE` returned
    ///      the zero address, or the hook's creation code is longer than the
    ///      `PUSH2` in {_deployHookStore} can name.
    ///
    ///      CONSTRUCTOR-ONLY. There is no runtime path to it and there is not
    ///      meant to be: the store is deployed once, by this Portal, in the
    ///      transaction that creates this Portal.
    error HookStoreDeployFailed();

    /// @dev The bytes written into the store are not `0x00 || creationCode`.
    ///
    ///      CONSTRUCTOR-ONLY, AND THAT IS THE WHOLE POINT OF IT. A store that is
    ///      truncated, over-long, or carries the wrong prefix byte is
    ///      indistinguishable from a correct one at every later moment: a launch
    ///      would CREATE2 a hook from the wrong init code, land at an address the
    ///      creator did not mine, and revert with a bare {HookDeployFailed} - or,
    ///      worse, not revert at all. This turns that into a failed DEPLOY.
    error HookStoreMalformed();

    /// @dev The store reads back as something other than the hook's creation
    ///      code, through the exact function {_hookInitCode} uses.
    ///
    ///      CONSTRUCTOR-ONLY, and it is a SECOND guard rather than a duplicate of
    ///      {HookStoreMalformed}. That one asks whether the right bytes were
    ///      WRITTEN; this one asks whether the production READER returns them -
    ///      the offset, the length and the copy. A defect in either half produces
    ///      the same silent wrong hook, and neither guard can see the other's
    ///      failure.
    error HookStoreUnreadable();

    /// @notice The launch allocates a dividend and its token has no reward
    ///         tracker to pay it to. F-1.
    ///
    /// @dev 🔴 ITS OWN SELECTOR BECAUSE THE FIX IS THE OPPOSITE OF
    ///      {RewardTrackerWithoutDividend}'s, AND BOTH USED TO BE
    ///      {InvalidConfig}. Four bytes shared with ELEVEN other conditions told
    ///      a front end nothing, and the two dividend guards are not merely two
    ///      conditions - they are the two HALVES of one biconditional, so a
    ///      caller who reads the wrong one moves the slider in the wrong
    ///      direction and pays a second failed launch to find out. Measured on
    ///      this fork by `test_V3`, a refused launch burns MOST OF A LAUNCH,
    ///      about 72% of what a successful one costs (`test_MEASURE_2`) - the
    ///      two readings taken so far are 1,748,791 against 2,452,831 and
    ///      1,830,129 against 2,535,053, and the absolute moves with everything
    ///      upstream of the guard while the RATIO does not. Guessing is
    ///      expensive. Fork gas, not live gas, and `test_V3` asserts the band
    ///      rather than the digit for exactly that reason.
    ///
    ///      WHAT THE CALLER DID: allocated `dividendBps != 0` while
    ///      {ArgusV4LaunchConfig-configFor} holds `RewardMode.NONE` for them, so
    ///      {ArgusV4LaunchToken} cloned no tracker and the dividend bucket would
    ///      reach nobody.
    ///
    ///      THE TWO REMEDIES, EITHER OF WHICH WORKS: send
    ///      `ArgusV4LaunchConfig.setConfig(RewardMode.QUOTE | IN_KIND)` and
    ///      relaunch, or move the dividend allocation to 0 and give the basis
    ///      points to another bucket.
    error DividendWithoutRewardTracker();

    /// @notice The launch's token cloned a reward tracker and the launch
    ///         allocates it nothing. F-11.
    ///
    /// @dev THE MIRROR OF {DividendWithoutRewardTracker}, and the reason both
    ///      are named: this one is reached by a creator who has a stored reward
    ///      mode and simply moved the dividend slider to zero, which is a
    ///      perfectly reasonable thing to want and is refused here.
    ///
    ///      WHAT THE CALLER DID: allocated `dividendBps == 0` while
    ///      {ArgusV4LaunchConfig-configFor} holds `QUOTE` or `IN_KIND` for them,
    ///      so {ArgusV4LaunchToken} cloned a tracker this launch's splitter will
    ///      never fund - and the clone is not free (see the surcharge measured
    ///      at the guard).
    ///
    ///      THE TWO REMEDIES, EITHER OF WHICH WORKS: send
    ///      `ArgusV4LaunchConfig.setConfig(RewardMode.NONE)` and relaunch with
    ///      no dividend, or leave the config alone and allocate the tracker at
    ///      least ONE basis point - `test_F11c` proves 1 launches. The second is
    ///      the remedy for a project that intends to fund its tracker from
    ///      OUTSIDE the trade tax; see the guard's own note.
    error RewardTrackerWithoutDividend();

    // ---------------------------------------------------------- constructor --

    constructor(
        IV4PoolManager poolManager_,
        IV4PositionManagerPad positionManager_,
        IV4StateView stateView_,
        address tokenImpl_,
        address lockerImpl_,
        address splitterImpl_,
        address quoteAsset_,
        address treasury_,
        uint16 treasuryBps_,
        uint16 devBuyMaxBps_
    ) {
        if (
            address(poolManager_) == address(0) || address(positionManager_) == address(0)
                || address(stateView_) == address(0) || tokenImpl_ == address(0)
                || lockerImpl_ == address(0) || splitterImpl_ == address(0) || quoteAsset_ == address(0)
                || treasury_ == address(0)
        ) revert ArgusErrors.ZeroAddress();

        // 🔴 F-5. THE THREE CLONE IMPLEMENTATIONS MUST HAVE CODE, AND NON-ZERO IS
        // NOT THE SAME QUESTION. OpenZeppelin says so in the file this contract
        // imports: "This function does not check if `implementation` has code. A
        // clone that points to an address without code cannot be initialized.
        // Initialization calls may appear to be successful when, in reality, they
        // have no effect and leave the clone uninitialized."
        //
        // An EIP-1167 proxy pointing at an empty address still has 45 bytes of its
        // own, so `extcodesize` on the CLONE passes; DELEGATECALL to an address
        // with no code SUCCEEDS and returns empty; and `initialize` and
        // `bindPosition` both return nothing, so there is no return value whose
        // absence anything could notice.
        //
        // MEASURED, before this line existed: a Portal with a codeless
        // `lockerImpl` launched GREEN - supply anchored, position delivered,
        // locker owning the NFT - and the entire locked supply, with the LP fee
        // stream that is half this line's revenue, was permanently unreachable by
        // anyone. The same for `splitterImpl` and every tax it would ever take.
        // `tokenImpl` reverted only BY ACCIDENT, because `_mintCurve` happens to
        // read `balanceOf` back and empty returndata cannot be decoded - an
        // accident, not a check, and it is checked here now.
        //
        // `ArgusV4LaunchToken`'s own constructor already requires its
        // `launchConfig` to have code rather than merely to be non-zero. This
        // codebase knew the fix.
        if (
            tokenImpl_.code.length == 0 || lockerImpl_.code.length == 0
                || splitterImpl_.code.length == 0
        ) revert InvalidConfig();
        // 🔴 F-2. THE BOUND IS `[1, 3000]`, NOT `[0, 10000]`, AND BOTH ENDS OF
        // THE OLD RANGE WERE MEASURED TO BE LEGAL AND PERMANENT.
        //
        // `0` deploys a Portal whose treasury is paid nothing by every token it
        // ever launches; `10000` deploys one whose creators are paid nothing and
        // whose four-way slider is arithmetically dead while {FeeConfigured} goes
        // on advertising it. There is no setter for either, here or on the
        // splitter, so neither is a bad transaction - each is a bad LINE.
        //
        // This repository had already written the warning down, in
        // `.env.example`, about the v3 line's `ARK_PORTAL_LOCKER_TREASURY_BPS`:
        // "You would get a Portal whose treasury takes nothing, forever, with no
        // setter and no error at any point." It was never applied here.
        //
        // 🔴 THE CEILING WAS 1000 AND IS NOW 3000, BECAUSE 1000 FORBADE WHAT THE
        // LINE IS PLANNING. The first remediation read the specification's flat
        // 10/90 as a maximum. It is a FLOOR: the client has stated 10% is the
        // least the protocol takes and 30% is a live possibility. A bound that
        // refuses a value the operator intends to deploy is not a safety
        // property, it is a defect that surfaces as a reverted deploy.
        //
        // AND WIDENING COSTS ALMOST NOTHING HERE, BECAUSE OF WHAT THIS FIELD IS.
        // `treasuryBps` is a constructor immutable with no setter: Portal #1
        // charges its deployed value for the life of every token it launches, so
        // a 30% line is a SECOND PORTAL whichever number sits here. All the
        // ceiling decides is whether that second Portal is a redeploy of
        // already-audited code or a source change plus a fresh audit. `0` stays
        // illegal for the same reason it always was - a protocol share of nothing
        // is never what was meant, and it costs one redeploy to correct before
        // anything is permanent.
        //
        // 🔴 WHAT IT DOES COST, STATED RATHER THAN BURIED: A WIDER GUARD CATCHES
        // FEWER TYPOS. `[1, 1000]` would have stopped a deploy that meant 1000
        // and typed 3000; `[1, 3000]` will not, and 3000 is exactly the shape a
        // fat finger produces. THE MITIGATION IS NOT A TIGHTER BOUND - it is the
        // deploy script asserting the EXACT intended value rather than the range,
        // which `DEPLOY_V4.md` now requires of it. A range check cannot
        // distinguish an intended 3000 from a mistyped one; only a script that
        // was told which number was meant can.
        if (treasuryBps_ == 0 || treasuryBps_ > 3_000) revert InvalidConfig();

        // ZERO IS REJECTED, and that is a different rule from the line above.
        // Zero would mean "no dev buy may ever succeed", which is a launch
        // feature switched off by a number that looks like a bound. A deployment
        // that wants no dev buy says so by not sending value; one that wants no
        // CAP passes BPS. There is no value that should silently brick it.
        if (devBuyMaxBps_ == 0 || devBuyMaxBps_ > ArgusConstants.BPS) revert InvalidConfig();

        // The address set is ONE deployment, not three plausible addresses. A
        // StateView pointed at a different PoolManager would make the salt loop's
        // predicate answer about the wrong chain-state and would never once look
        // wrong.
        if (stateView_.poolManager() != address(poolManager_)) revert InvalidConfig();

        // 🔴 F-3. THE QUOTE ASSET IS PINNED TO THE CONSTANT THE FROZEN PORTAL
        // USES, BECAUSE A MISWIRING HERE IS PERFECTLY SILENT.
        //
        // `ArgusV4Portal` writes `ArgusUnits.USDC` directly at all five of its
        // sites and takes no quote-asset argument at all. This contract turned
        // that constant into a deploy-time immutable checked only for non-zero,
        // and the audit measured what that buys: a Portal constructed against an
        // 18-decimal ERC-20 DEPLOYS, LAUNCHES, and passes every post-condition
        // this contract makes of itself - `NotSingleSided`, `SeedFailed`,
        // `SupplyNotAnchored` and all four checks in {_verifyPosition}.
        //
        // 🔴 AND THE OBVIOUS TELL IS NOT THERE. The audit's own first hypothesis
        // was that the pool would open 1e12 off, and its own control refuted it:
        // {_sqrtPriceX96FromFdv} is a function of `supply` and `startFdvUsdc6`
        // ONLY - the quote's decimals never enter it - so the miswired Portal
        // opens at EXACTLY THE SAME TICK. There is no on-chain quantity that
        // differs. The only witness anywhere is which address sits in the
        // `PoolKey`, and nothing reads it back to complain.
        //
        // WHAT THE PIN COSTS IN FLEXIBILITY: this Portal can now quote ONLY
        // against Arc's `0x3600` ERC-20 view of the native balance. That is not a
        // capability being given up, because the line could not have used
        // anything else: `startFdvUsdc6` is 6-decimal by name and by arithmetic,
        // {ArgusUnits-SCALE} exists solely because the quote asset IS the gas
        // token at two decimal scales, and the splitter pays creators and the
        // treasury by moving a NATIVE balance that only `0x3600` mirrors. A
        // different quote asset does not produce a different line; it produces a
        // broken one. A genuine non-USDC line is a different Portal, and the
        // parameter is kept only so this refusal is visible in the ABI and can be
        // shown to fire.
        if (quoteAsset_ != ArgusUnits.USDC) revert InvalidConfig();

        // AND THE SECOND MISWIRING THE PIN CANNOT SEE: a `tokenImpl` compiled
        // against a DIFFERENT quote. `ArgusV4LaunchToken.quoteAsset` is an
        // immutable on the IMPLEMENTATION, so every clone reads this same value,
        // and it is readable here. Both sides must name the same asset.
        if (IArgusV4LaunchTokenView(tokenImpl_).quoteAsset() != quoteAsset_) revert InvalidConfig();

        // A DYNAMIC FEE IS REFUSED AT CONSTRUCTION EVEN THOUGH A HOOKED POOL MAY
        // LEGALLY CARRY ONE. This is the line where the hookless Portal asserts
        // the opposite constraint for the opposite reason, and keeping it means a
        // redeployment at `0x800000` cannot reach a launch.
        if (POOL_FEE & 0x800000 != 0) revert InvalidConfig();
        if (MIN_USABLE_TICK % TICK_SPACING != 0 || MAX_USABLE_TICK % TICK_SPACING != 0) {
            revert InvalidConfig();
        }
        // The published floor must be the pool's real fee. `POOL_FEE` is in
        // hundredths of a bip; checked rather than eyeballed, so the two numbers
        // cannot drift.
        if (POOL_FEE / 100 != TOTAL_FEE_FLOOR_BPS) revert InvalidConfig();

        poolManager = poolManager_;
        positionManager = positionManager_;
        stateView = stateView_;
        tokenImpl = tokenImpl_;
        lockerImpl = lockerImpl_;
        splitterImpl = splitterImpl_;
        quoteAsset = quoteAsset_;
        treasury = treasury_;
        treasuryBps = treasuryBps_;
        devBuyMaxBps = devBuyMaxBps_;

        // 🔴 THE HOOK'S CREATION CODE LEAVES THIS CONTRACT'S RUNTIME HERE.
        //
        // `type(ArgusV4TaxHook).creationCode` is referenced in this CONSTRUCTOR
        // and nowhere else, so the 6,078-byte literal lives in the Portal's INIT
        // code and never in its runtime. What the runtime keeps is one address
        // and one length.
        //
        // NOTHING ABOUT THE PRODUCED HOOK MOVES. {_hookInitCode} still returns
        // `creationCode ++ abi.encode(the same nine arguments in the same order)`,
        // so `hookInitCodeHash`, `predictHook` and the CREATE2 in {_deployHook}
        // all answer exactly what they answered before. That is asserted by
        // equality in `test/PortalHookBlobIdentity.t.sol` rather than argued.
        //
        // 🔴 AND THE THREE LINES BELOW ARE WHY THIS CANNOT GO WRONG QUIETLY. A
        // store that is truncated, over-long, or mis-prefixed reads back as
        // plausible bytes; a launch built on it CREATE2s a hook nobody mined and
        // fails - or does not fail - at the first launch, months later, for a
        // creator. Both halves are checked HERE, in the transaction that creates
        // the Portal, and a Portal that cannot prove them does not come into
        // existence.
        bytes memory hookCode = type(ArgusV4TaxHook).creationCode;
        address store_ = _deployHookStore(hookCode);

        // (1) THE BYTES THAT WERE WRITTEN. Whole-content equality, so the prefix
        //     byte, the length and every byte between them are all covered by one
        //     comparison rather than by three assertions that could each be right
        //     about the wrong thing.
        if (keccak256(store_.code) != keccak256(abi.encodePacked(bytes1(0x00), hookCode))) {
            revert HookStoreMalformed();
        }

        // (2) THE BYTES THE PRODUCTION READER RETURNS, through the same private
        //     function {_hookInitCode} calls - same offset, same length, same
        //     EXTCODECOPY. This is the round trip, and it is the assertion an
        //     auditor can check by equality: what this Portal will splice at
        //     launch time IS `type(ArgusV4TaxHook).creationCode`.
        if (keccak256(_readHookCode(store_, hookCode.length)) != keccak256(hookCode)) {
            revert HookStoreUnreadable();
        }

        hookStore = store_;
        hookCodeLength = hookCode.length;
    }

    /// @dev Deploy the store: a contract whose runtime is `0x00 || hookCode`.
    ///
    ///      THE LEADING `STOP` IS LOAD-BEARING. Without it, a CALL to the store
    ///      would begin executing the hook's CONSTRUCTOR in the store's own
    ///      context. With it the store halts immediately and returns nothing, so
    ///      the only useful thing anyone can do with the address is EXTCODECOPY
    ///      it - which is what this Portal does, from offset 1.
    ///
    ///      THE INIT CODE IS TEN BYTES AND EVERY ONE IS ACCOUNTED FOR:
    ///
    ///        61 LLLL   PUSH2 <runtime length>     [len]
    ///        80        DUP1                       [len, len]
    ///        60 0A     PUSH1 10                   [len, len, 10]
    ///        3D        RETURNDATASIZE -> 0        [len, len, 10, 0]
    ///        39        CODECOPY(dest=0, ofs=10, len)   -> memory[0..len]
    ///        3D        RETURNDATASIZE -> 0        [len, 0]
    ///        F3        RETURN(ofs=0, len)
    ///
    ///      `RETURNDATASIZE` rather than `PUSH1 0` for the two zeroes: no call has
    ///      been made, so it is zero by definition, and it is one byte and two gas
    ///      cheaper. Offset 10 is where this stub ends and the payload begins.
    ///
    ///      🔴 THE `PUSH2` BOUND IS CHECKED RATHER THAN ASSUMED. A creation code
    ///      above 65,535 bytes would have its length silently truncated by the
    ///      `uint16` cast and the store would return a fraction of it. It is
    ///      worth one comparison to make that impossible rather than merely
    ///      implausible.
    ///
    ///      🔴 AND THE BINDING LIMIT IS EIP-170 ON THE **STORE**, NOT EIP-170 ON
    ///      THE HOOK. An earlier version of this paragraph said the truncation
    ///      "cannot happen with a hook that has to fit EIP-170 itself" (audit
    ///      F-6). EIP-170 caps the hook's RUNTIME - 5,175 bytes today - while
    ///      what this store must HOLD is the hook's CREATION code, 6,078, which
    ///      is larger and is not the quantity EIP-170 bounds. The bound that
    ///      actually binds is EIP-170 on the store itself, **24,576**, and this
    ///      constructor never checks it: a store above that fails inside `create`,
    ///      which returns zero and surfaces as {HookStoreDeployFailed} - the same
    ///      error, from the line below, for a different reason. Both bounds are
    ///      far away, and by how much is asserted rather than described in
    ///      `PortalHookStoreGuards.test_S3`: 6,079 against 24,576 is a factor of
    ///      4.04, and the assertion is written as a ratio so it moves when the
    ///      margin does.
    ///
    ///      NO OTHER DEPLOYER EXISTS. There is no `ArgusV4HookStore.sol` for
    ///      someone to deploy separately and mis-wire; the only address this
    ///      Portal will ever read is the one its own constructor created, and the
    ///      constructor proved its contents before recording it.
    function _deployHookStore(bytes memory hookCode) private returns (address store) {
        uint256 runtimeLen = hookCode.length + 1;
        if (runtimeLen > 0xFFFF) revert HookStoreDeployFailed();

        // casting to `uint16` is safe because the check above refuses anything
        // above 0xFFFF, which is the only reason that check exists.
        // forge-lint: disable-next-line(unsafe-typecast)
        bytes2 lenBE = bytes2(uint16(runtimeLen));

        bytes memory initCode = abi.encodePacked(hex"61", lenBE, hex"80600A3D393DF3", hex"00", hookCode);

        assembly ("memory-safe") {
            store := create(0, add(initCode, 0x20), mload(initCode))
        }
        if (store == address(0)) revert HookStoreDeployFailed();
    }

    /// @dev Copy the hook's creation code out of the store.
    ///
    ///      TAKES ITS INPUTS AS ARGUMENTS RATHER THAN READING THE IMMUTABLES, for
    ///      one reason: Solidity forbids reading an immutable during construction,
    ///      and the constructor's round-trip check has to run through THIS
    ///      function and not a copy of it. A second copy that happened to agree
    ///      would prove nothing about the one that ships.
    ///
    ///      Offset 1 skips the STOP prefix. `new bytes(n)` zero-fills, so a store
    ///      shorter than `n` yields zero padding rather than dirty memory - which
    ///      the constructor turns into {HookStoreUnreadable} and which no launch
    ///      can ever meet.
    function _readHookCode(address store, uint256 n) private view returns (bytes memory code) {
        code = new bytes(n);
        assembly ("memory-safe") {
            extcodecopy(store, add(code, 0x20), 1, n)
        }
    }

    // --------------------------------------------------------------- launch --

    struct Built {
        address token;
        address locker;
        address hook;
        address splitter;
        V4PoolKey key;
        bytes32 poolId;
        uint256 supply;
        uint256 positionId;
        uint128 liquidity;
        int24 tickStart;
        int24 tickBond;
        int24 tickLower;
        int24 tickUpper;
        bool tokenIsToken0;
        uint256 tokenUsed;
        string logoURI;
    }

    /// @notice Launch a hooked token, its pool, its curve, its permanent lock and
    ///         its permanent tax.
    ///
    /// @param salt     caller entropy for the TOKEN address. {predictToken} says
    ///                 which address it produces.
    /// @param hookSalt caller entropy for the HOOK address, MINED OFF CHAIN so
    ///                 that `keccak256(abi.encode(msg.sender, hookSalt))` used as
    ///                 a CREATE2 salt lands on the exact 14-bit target.
    ///                 {predictSplitter} and {hookInitCodeHash} are the two reads
    ///                 a miner needs. See H-1.
    function launch(
        V4HookedLaunchParams calldata p,
        V4TokenMeta calldata meta,
        bytes32 salt,
        bytes32 hookSalt
    ) external payable nonReentrant returns (address token) {
        // `bondFdvUsdc6 <= startFdvUsdc6` is the v3 line's check verbatim
        // (`ArgusPortal.sol:386`): a milestone at or below the opening price is
        // met at block one and is not a milestone. It is NOT sufficient on its
        // own - see the tick ordering assertion in `_openPool`, which catches
        // the pair this admits and the tick grid then collapses.
        if (p.totalSupply == 0 || p.startFdvUsdc6 == 0 || p.bondFdvUsdc6 <= p.startFdvUsdc6) {
            revert InvalidConfig();
        }
        // The bound is `int128`, not `uint128`: v4 carries the amounts a mint
        // moves in a `BalanceDelta`, which is two `int128`s. `ArgusV4Portal`'s
        // note records that the first version of this line was wrong by a factor
        // of two and that a positive control caught it.
        if (p.totalSupply > uint256(uint128(type(int128).max))) revert SupplyTooLarge();

        // ZERO IS LEGAL. See {TOTAL_FEE_FLOOR_BPS}.
        if (p.buyTaxBps > MAX_TAX_BPS || p.sellTaxBps > MAX_TAX_BPS) revert TaxTooHigh();
        // Refused here as well as in the hook, so the launch dies before any
        // clone is deployed rather than inside a CREATE2 whose revert data is
        // a bare `HookDeployFailed()`.
        if (p.buyTaxBps == 0 && p.sellTaxBps == 0) revert ZeroTaxNotAllowed();
        if (
            uint256(p.creatorBps) + p.burnBps + p.dividendBps + p.liquidityBps != ArgusConstants.BPS
        ) revert InvalidAllocation();

        Built memory b;
        b.supply = p.totalSupply;
        b.logoURI = meta.imageURI;

        // THE FLOOR, taken before anything is spent and excluding the creator's
        // own money. `balance - msg.value` is what this Portal held BEFORE the
        // launch: callvalue is credited before the first opcode runs, so this
        // cannot underflow, and a stranger who force-fed the address earlier
        // appears on both sides of the comparison at the end and cancels.
        //
        // A FLOOR, NEVER AN EQUALITY. The v3 line learned this the hard way: an
        // `assert(balance == 0)` was made permanently false by a one-wei
        // SELFDESTRUCT, bricking an immutable pad with no receive, no withdraw
        // and no rescue.
        uint256 quoteFloorNative18 = address(this).balance - msg.value;

        _deployParts(b, p, salt, hookSalt);
        _openPool(b, p);
        _mintCurve(b);
        _verifyPosition(b);

        ArgusV4HookedLocker(b.locker).bindPosition(b.positionId, b.token);

        // 🔴 AND THE SPLITTER LEARNS THE RANGE IT WILL SIZE THE LIQUIDITY BUCKET
        // AGAINST. A second one-shot call rather than a field on
        // {SplitterConfig}, because the splitter is initialized in
        // `_deployParts` - BEFORE `_openPool` computes a tick at all. The order
        // is forced: the token must be told to exempt the splitter, and the token
        // has to exist before the pool can be priced. {bindPosition} above is a
        // second one-shot call for exactly the same reason.
        //
        // The ticks passed are the ones `_mintCurve` actually minted against and
        // `_verifyPosition` has just re-read off the PositionManager, so this is
        // not a third independent copy of the range.
        ArgusV4HookedSplitter(payable(b.splitter)).bindRange(b.tickLower, b.tickUpper);

        // 🔴 AND THE HOOK LEARNS THE MILESTONE IT WILL LATCH. Third one-shot bind
        // of the launch and the last, for the same reason as the other two: the
        // hook is deployed in `_deployParts`, BEFORE `_openPool` has a tick to
        // give it. Before this call `bondBound` is false and the hook's latch is
        // inert, so the only window in which a swap could cross unrecorded is
        // inside this transaction, between `initialize` and here - and this
        // transaction is the only thing that can trade in it.
        ArgusV4TaxHook(b.hook).bindBond(b.tickBond);

        // AFTER `bindRange`, NOT MERELY AFTER `bindPosition`, AND THE
        // DIFFERENCE IS THE HOOK. On the frozen Portal the dev buy sits
        // immediately after the position is bound, because nothing downstream of
        // the swap exists. Here the pool carries a hook, so the opening buy
        // fires {ArgusV4TaxHook-afterSwap}, which takes the creator's tax and
        // sends it STRAIGHT TO THE SPLITTER inside the swap frame. Running the
        // buy before `bindRange` would land a real fee in a splitter that has
        // not yet been told the range it sizes its liquidity bucket against.
        //
        // It still cannot precede {_mintCurve} - until the mint lands the pool
        // has no liquidity to trade against - and it must precede {_record},
        // which is what publishes the launch.
        if (msg.value != 0) ArgusV4DevBuy.devBuy(b.token, b.hook, b.supply, poolManager, devBuyMaxBps);

        // CHECK 3 OF 3. The launch must end holding at least what it started
        // with. Reached after the refund, so the creator's own fallback has
        // already run and cannot be the thing that breaks it.
        if (address(this).balance < quoteFloorNative18) revert QuoteConsumed();

        _record(b, p);
        _emitCreated(b, p, meta);

        return b.token;
    }

    /// @dev Five contracts in the order H-2 forces.
    function _deployParts(
        Built memory b,
        V4HookedLaunchParams calldata p,
        bytes32 salt,
        bytes32 hookSalt
    ) private {
        // 🔴 F-4, THE OTHER HALF. A REPEATED SALT NOW SAYS SO IN THIS CONTRACT'S
        // OWN WORDS. Measured before this line existed: a second launch on the
        // same `(creator, salt)` reverted with OpenZeppelin's
        // `Errors.FailedDeployment` - a bare library error, from inside
        // `cloneDeterministic`, on a contract that declares eighteen named errors
        // and whose {LaunchGriefed} was reachable by nobody. The address is
        // deterministic and readable, so the condition is checked where it can be
        // named, before anything is deployed.
        if (predictSplitter(msg.sender, salt).code.length != 0) revert LaunchGriefed();

        // 1. SPLITTER, deterministic, salted off the TOKEN salt. See H-2.
        b.splitter = Clones.cloneDeterministic(splitterImpl, _splitterSalt(msg.sender, salt));

        // 2. HOOK, at the caller's mined address, naming the splitter.
        b.hook = _deployHook(b.splitter, p.buyTaxBps, p.sellTaxBps, hookSalt);

        // 3. LOCKER.
        b.locker = Clones.clone(lockerImpl);
        ArgusV4HookedLocker(b.locker)
            .initialize(IV4PositionManager(address(positionManager)), b.hook, b.splitter, quoteAsset);

        // 4. TOKEN.
        (address predicted, bytes32 tokenSalt) = _grindSalt(msg.sender, salt, b.hook);
        b.token = Clones.cloneDeterministic(tokenImpl, tokenSalt);
        assert(b.token == predicted);

        // ALL THREE, and each is a genuine party to token transfers rather than
        // a spender. The locker is handed the token side of every LP-fee
        // harvest; the SPLITTER is handed the token side of every tax take,
        // straight out of the PoolManager, inside the swap; the HOOK is exempted
        // because it is named in the pool and an exemption that costs nothing is
        // cheaper than discovering later that it needed one. None of them may be
        // a reward shareholder - they hold value they are about to pay out or
        // burn.
        address[] memory extraExempt = new address[](3);
        extraExempt[0] = b.locker;
        extraExempt[1] = b.splitter;
        extraExempt[2] = b.hook;

        IArgusV4LaunchToken(b.token)
            .initialize(
                p.name,
                p.symbol,
                b.logoURI,
                p.totalSupply,
                address(this),
                msg.sender,
                address(this),
                extraExempt
            );

        // 🔴 F-1. AND THE LAUNCH IS REFUSED IF IT SELLS A DIVIDEND NOTHING CAN
        // PAY. THE TRAP WAS INHERITED FROM THE FROZEN LINE AND THIS CONTRACT IS
        // ALLOWED TO CLOSE IT.
        //
        // `ArgusV4LaunchToken` reads the reward mode with
        // `try launchConfig.configFor(owner_)`, and this Portal calls that same
        // frozen eight-argument seam with `owner_ = msg.sender`. A creator who has
        // not made a PRIOR transaction to `ArgusV4LaunchConfig` therefore launches
        // under `RewardMode.NONE` with no tracker - silently, exactly as
        // `DEPLOY_V4.md` section 8.1 documents for the hookless line.
        //
        // On THIS line that is larger, because this Portal also sells the creator
        // a `dividendBps`. Without this check a launch at
        // `[creator 40%, burn 20%, dividend 30%, liquidity 10%]` succeeds, the
        // dividend bucket reaches nobody, and {FeeConfigured} - the permanent,
        // never-amended fee configuration every indexer and front end reads -
        // advertises "30% to holders" forever.
        //
        // The information is in THIS transaction: the token was initialized one
        // call ago and its tracker was cloned inside that call. The frozen Portal
        // could not see it because it holds no reference to the registry; neither
        // does this one, and it does not need one - it asks the token.
        //
        // 🔴 IT REVERTS RATHER THAN FOLDING, AND THAT IS THE POINT. The splitter
        // folds this state into liquidity and discloses `NO_REWARD_TRACKER`, which
        // is honest accounting of a launch that should not have happened. Nothing
        // permanent has been created yet - the revert unwinds the clone, the hook,
        // the locker and the token - and the creator's remedy is the one
        // transaction to `ArgusV4LaunchConfig` they were always meant to make.
        //
        // SCOPE, STATED: this refuses "no tracker at all". It does NOT refuse a
        // tracker whose `payoutAsset` is neither pool currency, which the splitter
        // also folds; that state is unreachable through this Portal, because the
        // token wires its own tracker to the quote or to itself, and reading it
        // here would be a second external call to close nothing.
        //
        // 🔴 AND IT REVERTS UNDER ITS OWN SELECTOR. This used to be
        // {InvalidConfig}, which is the same four bytes the MIRROR guard below
        // returned and the same four bytes ELEVEN unrelated conditions return.
        // The two dividend guards need OPPOSITE fixes; a caller who cannot tell
        // them apart guesses, and a wrong guess costs most of a launch again -
        // about 72% of a successful one, measured by `test_V3`. See
        // {DividendWithoutRewardTracker} for the two remedies and for why that
        // is a ratio rather than a digit.
        if (
            p.dividendBps != 0
                && IArgusV4LaunchTokenView(b.token).rewardTracker() == address(0)
        ) revert DividendWithoutRewardTracker();

        // 🔴 F-11. AND THE MIRROR, WHICH THE FIRST REMEDIATION LEFT OPEN. A
        // LAUNCH THAT CLONES A TRACKER ITS OWN SPLITTER WILL NEVER FUND IS ALSO
        // REFUSED.
        //
        // The check above refuses `dividendBps != 0` against no tracker. The
        // reverse sailed through: `dividendBps == 0` against a token that DID
        // clone one. The two are not symmetric decorations - each is a launch
        // whose token and whose splitter disagree about whether this launch pays
        // holders, and only one of them was being caught.
        //
        // 🔴 WHAT THIS GUARD DOES AND DOES NOT CLAIM, STATED NARROWLY BECAUSE AN
        // EARLIER DRAFT OF THIS COMMENT OVERSTATED IT. It said the refused
        // launch clones a tracker "it has just guaranteed will never be funded".
        // THAT IS FALSE, and it was measured false on this fork.
        // {ArgusV4RewardTracker-deposit} and {ArgusV4RewardTracker-syncDeposit}
        // are both `external` with NO ACCESS CONTROL - anyone may fund any
        // tracker - and `DEPLOY_V4.md` section 8.2 names exactly those two calls
        // as THE funding model for this line. Measured by `test_V2`, which is
        // COMMITTED: a third party deposits 500 USDC into this shape's tracker
        // and a holder claims 449.999999 of it - their whole 90% share -
        // verified against the holder's balance rather than against the
        // tracker's own view.
        //
        // SO THE TRUE PREMISE IS NARROWER: `dividendBps == 0` means THE SPLITTER
        // will never fund it. The launch would then emit {FeeConfigured} - the
        // permanent, never-amended fee configuration every indexer and front end
        // reads - carrying a reward tracker beside a zero dividend, advertising a
        // holder-reward stream that this launch's own revenue path does not feed.
        // That is a CREATOR-FACING MISREPRESENTATION, not an impossibility, and
        // it is what earns the bytes.
        //
        // 🔴 AND IT IS A TRADE, SO IT IS NAMED AS ONE. A project that intends to
        // pay holders out of OFF-CHAIN revenue rather than out of the trade tax
        // is a coherent product and this guard refuses its natural shape. The
        // remedy costs almost nothing and is the second one named on
        // {RewardTrackerWithoutDividend}: allocate the tracker ONE basis point.
        // `test_F11c` proves 1 launches against the same tracker, and the
        // externally-funded model survives intact behind it.
        //
        // MEASURED REACHABLE THROUGH `launch()` AND NOTHING ELSE, before this
        // line existed. There is ONE reachability condition -
        // `configOf[creator].mode != NONE` at launch time, which is the only
        // thing {ArgusV4LaunchToken-_wireRewards}, the sole writer of
        // `rewardTracker`, reads - and TWO POPULATIONS reach it, which is the
        // distinction a front end needs:
        //
        //   A. THE STALE CONFIG. `ArgusV4LaunchConfig` PERSISTS by design - its
        //      own header says so: "a creator who launches twice and changes
        //      nothing gets the same reward mode both times." So a creator who
        //      launched once at `QUOTE` or `IN_KIND` and launches again at
        //      `dividendBps == 0`, touching nothing in between, lands here.
        //   B. NO PRIOR LAUNCH AT ALL. `dividendBps` never reaches the token -
        //      the frozen eight-argument seam has no slot for it, so
        //      {ArgusV4LaunchToken-_wireRewards} clones off the registry mode
        //      ALONE. `setConfig(QUOTE)` or `setConfig(IN_KIND)` then a FIRST
        //      launch at `dividendBps == 0` reaches it too, both measured. The
        //      affected population is therefore NOT "repeat launchers".
        //
        // AND THE STATE IS NOT INERT, WHICH IS THE OTHER HALF OF WHAT EARNS THE
        // BYTES. A cloned tracker puts two gas-capped `setShare` calls into
        // {ArgusV4LaunchToken-_update}, so EVERY TRANSFER OF THE TOKEN PAYS FOR A
        // REWARD STREAM ITS OWN SPLITTER WILL NEVER FUND. Measured on this fork
        // by `AuditHookedPortalStrandedCostTest`, which is COMMITTED and can be
        // re-run - the probe that produced the previous figure was deleted and
        // exists in no commit, which is why that figure survived being wrong:
        //
        //   STANDALONE TRANSFER, the only shape a real transaction has
        //   (`test_V1a`, `vm.cool` before the meter):
        //       A SURCHARGE BETWEEN 29,519 AND 37,919 GAS, putting the transfer
        //       at 3.75x to 4.6x what the same token costs with no tracker,
        //       paid by every holder of the token forever. Two readings, on two
        //       toolchains: 37,703 / 8,184 under forge 1.5.1-stable (commit
        //       `b0a9dd9`), and 51,703 / 13,784 on the machine that first wrote
        //       this table, whose version is not recorded and is the reason the
        //       one below insists on naming it.
        //
        //   REPEAT TRANSFER, same two parties, inside ONE transaction
        //   (`test_V1b`, no cool - EVERY SLOT ALREADY DIRTY at 100 gas per
        //   `SSTORE`, a shape no standalone transaction is ever in):
        //       13,703 / 4,184, a 9,519-gas surcharge. This pair reproduces
        //       EXACTLY on both toolchains.
        //
        // 🔴 WHY THE COOLED FIGURE IS A BAND AND THE DIRTY ONE IS NOT, BECAUSE
        // A DIGIT CARVED IN HERE CAN NEVER BE CORRECTED. Every reading taken
        // WITHOUT `vm.cool` reproduces to the gas across both toolchains tried -
        // 9,519 above, and 35,419 from the non-fork
        // `RemediateFindings.test_F3a`, a third fixture again. Every reading
        // taken THROUGH `vm.cool` is 8,400 lower on this one, in both fixtures
        // and at every holder count and both pins. So the disagreement is the
        // cheatcode's, not the phenomenon's: `measure/stale-config-cost` at
        // commit `19190da`, an entirely different rig with no Portal in the
        // loop, records 37,919 and prints 29,519 when re-run under forge
        // 1.5.1-stable, which is the same pair of numbers `test_V1a` gives. TWO
        // INDEPENDENT FIXTURES AGREE TO THE GAS ON WHICHEVER TOOLCHAIN MEASURES
        // THEM, which is what makes the surcharge a property of
        // {ArgusV4LaunchToken-_update} - and is also why only the band is
        // stated, and why ANY FIGURE ADDED HERE LATER MUST NAME THE FORGE
        // VERSION THAT PRODUCED IT.
        //
        // 🔴 THE SECOND PAIR IS WHAT THIS COMMENT USED TO QUOTE, as
        // "13,702 against 4,184 - a 9,518-gas surcharge, 3.3x". It is reproduced
        // above to the gas, so the retracted figure is explained rather than
        // merely disputed: it was measured in the dirty-slot shape. It hid
        // because that table was INTERNALLY CONSISTENT - a correct measurement
        // of the wrong transaction shape, whose ratio (3.27x) sits in the same
        // neighbourhood as the true one (3.75x to 4.61x) even though the
        // absolutes collapse to a third. Nothing about a single column says
        // which shape produced it, which is why the fix is a committed
        // instrument that meters BOTH and not a better number. The real
        // surcharge is between THREE AND FOUR TIMES LARGER than the one this
        // guard used to argue from.
        //
        // ⚠️ FORK GAS, NOT LIVE GAS. `ArcNativeUsdcShim` is value-honest against
        // the real `0x3600` and diverges 2.67x on gas. The worst case for one
        // `setShare` leg - a recipient's first touch - reads 38,458 under forge
        // 1.5.1-stable and 41,258 on the machine above, so it is a THIRD of
        // {ArgusV4LaunchToken-SHARE_SYNC_GAS}'s 120,000 budget either way and
        // the cap is nowhere near binding.
        //
        // There is no setter for `rewardTracker` and no upgrade path on either
        // contract, so it is permanent from the moment {launch} returns.
        //
        // IT REVERTS RATHER THAN FOLDING, for the same reason the check above
        // does: nothing permanent exists yet, and the creator's remedy is one
        // transaction - either `setConfig(RewardMode.NONE)`, or one basis point
        // of dividend. See {RewardTrackerWithoutDividend}, which is its own
        // selector precisely so a front end can name which of the two to offer.
        if (
            p.dividendBps == 0
                && IArgusV4LaunchTokenView(b.token).rewardTracker() != address(0)
        ) revert RewardTrackerWithoutDividend();

        // 5. SPLITTER.initialize, LAST, because it reads the token's reward
        //    tracker and that tracker is cloned inside the call above.
        b.tokenIsToken0 = uint160(b.token) < uint160(quoteAsset);
        _initSplitter(b, p);

        emit PartsDeployed(b.token, b.locker, b.hook, b.splitter);
    }

    /// @dev Its own function purely for the stack: five deployments and a
    ///      thirteen-field configuration do not fit in one frame on 0.8.24
    ///      without via-IR, which is not this branch's to turn on. See
    ///      {SplitterConfig}.
    function _initSplitter(Built memory b, V4HookedLaunchParams calldata p) private {
        ArgusV4HookedSplitter(payable(b.splitter))
            .initialize(
            SplitterConfig({
                token: b.token,
                hook: b.hook,
                locker: b.locker,
                poolManager: address(poolManager),
                stateView: address(stateView),
                quoteAsset: quoteAsset,
                treasury: treasury,
                creator: msg.sender,
                poolFee: POOL_FEE,
                tickSpacing: TICK_SPACING,
                quoteIsToken0: !b.tokenIsToken0,
                treasuryBps: treasuryBps,
                allocation: [p.creatorBps, p.burnBps, p.dividendBps, p.liquidityBps]
            })
        );
    }

    /// @dev CREATE2 the hook and prove the address carries the permission set.
    ///
    ///      TWO INDEPENDENT REFUSALS, deliberately. The hook's own constructor
    ///      checks its address and refuses to exist at a wrong one - so a bad
    ///      salt reverts inside the CREATE2 and `deployed` comes back zero. This
    ///      function then re-reads the mask off the DEPLOYED address anyway. They
    ///      fail differently: the constructor catches a wrong address, and the
    ///      check below would catch a hook implementation whose constructor no
    ///      longer performs it. On a line where the address IS the permission
    ///      set, the cheap redundancy is worth its gas once per launch.
    function _deployHook(address splitter_, uint16 buyTaxBps, uint16 sellTaxBps, bytes32 hookSalt)
        private
        returns (address hook)
    {
        bytes memory initCode = _hookInitCode(splitter_, buyTaxBps, sellTaxBps);
        bytes32 create2Salt = _hookCreate2Salt(msg.sender, hookSalt);

        assembly ("memory-safe") {
            hook := create2(0, add(initCode, 0x20), mload(initCode), create2Salt)
        }
        if (hook == address(0)) revert HookDeployFailed();

        uint160 mask = uint160(hook) & ArgusV4HookFlags.ALL_MASK;
        if (mask != ArgusV4HookFlags.REQUIRED) revert HookSaltInvalid(hook, mask);
    }

    /// @dev Build the key, price it, and open the pool.
    function _openPool(Built memory b, V4HookedLaunchParams calldata p) private {
        (address c0, address c1) = b.tokenIsToken0 ? (b.token, quoteAsset) : (quoteAsset, b.token);
        b.key = V4PoolKey({
            currency0: c0, currency1: c1, fee: POOL_FEE, tickSpacing: TICK_SPACING, hooks: b.hook
        });
        b.poolId = keccak256(abi.encode(b.key));

        // The key this launch mints against is the one {poolIdFor} names, which
        // is what a front end and {_verifyPosition} both independently rebuild.
        if (b.poolId != poolIdFor(b.token, b.hook)) revert InvalidConfig();

        int24 spacing = b.key.tickSpacing;
        b.tickStart = ArgusV4Curve.tickForFdv(b.tokenIsToken0, b.supply, p.startFdvUsdc6, spacing);
        // 🔴 THE START IS FULLY JUDGED BEFORE THE MILESTONE IS EVEN DERIVED, and
        // the order is load-bearing rather than stylistic. A launch priced at
        // the top of the usable range has NO legal milestone - anything above it
        // is outside v4's representable price domain - so deriving the bond tick
        // first would answer "your opening price is impossible" with
        // `PriceOutOfRange` raised on the BOND leg. Same refusal, wrong subject.
        // `AuditHookedPortalInputRefusalTest` pins which error each input gets.
        if (b.tickStart <= MIN_USABLE_TICK || b.tickStart >= MAX_USABLE_TICK) revert TickRangeInvalid();

        b.tickBond = ArgusV4Curve.tickForFdv(b.tokenIsToken0, b.supply, p.bondFdvUsdc6, spacing);

        // 🔴 ORDERING-AWARE, AND GETTING IT BACKWARDS MAKES {bond} SATISFIABLE
        // AT BLOCK ONE. `ArgusPortal` says it first and it is as true here: in a
        // normal pair buys push the tick UP and the milestone sits ABOVE the
        // start; in a reversed pair the same rise in dollars is a FALL in pool
        // terms and it sits below. Roughly two Arc pools in five sort the second
        // way, so this is a live branch rather than an edge case.
        //
        // AND IT IS REACHABLE FROM INPUT `launch` HAS ALREADY ACCEPTED. The FDVs
        // were checked strictly ordered above, but {ArgusV4Curve-tickForFdv}
        // snaps to `spacing`, and 200 ticks is about 2% - so two valuations
        // closer together than that land on the SAME tick and arrive here equal.
        // Equality is refused rather than tolerated: a milestone already met is
        // not a milestone.
        bool ordered = b.tokenIsToken0 ? b.tickBond > b.tickStart : b.tickBond < b.tickStart;
        if (!ordered) revert TickRangeInvalid();

        // NON-STRICT ON THE BOND TICK WHERE `tickStart` IS STRICT, and the
        // asymmetry is `ArgusPortal`'s, kept deliberately. `tickStart` is a
        // POSITION BOUND - the range runs from it to the usable extreme, and a
        // start ON the extreme is a degenerate range the position manager
        // refuses. `tickBond` bounds nothing: it is only ever compared against
        // slot0's tick, and a milestone sitting exactly on the last usable tick
        // is still a reachable milestone.
        if (b.tickBond < MIN_USABLE_TICK || b.tickBond > MAX_USABLE_TICK) revert TickRangeInvalid();

        // THE CURVE DOES NOT STOP AT THE BOND TICK. `bond` is a flag, so
        // liquidity has to keep existing above the milestone or the pool would
        // run out of tokens at the exact moment a launch succeeded.
        (b.tickLower, b.tickUpper) =
            b.tokenIsToken0 ? (b.tickStart, MAX_USABLE_TICK) : (MIN_USABLE_TICK, b.tickStart);

        uint160 sqrtStart = TickMath.getSqrtRatioAtTick(b.tickStart);

        // 🔴 THIS CALL IS ALSO WHERE THE HOOK BINDS. `PoolManager.initialize`
        // invokes {ArgusV4TaxHook-beforeInitialize}, which asserts `sender` is
        // this Portal and records the `PoolId` one-shot. So a hook deployed by
        // any other route cannot be bound by anyone else, and this Portal cannot
        // open a second pool on the same hook - the second `initialize` reverts
        // `AlreadyBound()` from inside the hook.
        if (poolManager.initialize(b.key, sqrtStart) != b.tickStart) revert PoolMispriced();
    }

    /// @dev The single-sided curve: the whole supply, one range, zero quote
    ///      consumed, minted straight to the locker.
    function _mintCurve(Built memory b) private {
        uint160 sqrtLower = TickMath.getSqrtRatioAtTick(b.tickLower);
        uint160 sqrtUpper = TickMath.getSqrtRatioAtTick(b.tickUpper);
        b.liquidity =
            ArgusV4Curve.liquidityForWholeSupply(b.tokenIsToken0, sqrtLower, sqrtUpper, b.supply);
        if (b.liquidity == 0) revert SeedFailed();

        b.positionId = positionManager.nextTokenId();

        _armApprovals(b.token, b.supply);

        uint256 tokenBefore = IERC20(b.token).balanceOf(address(this));
        uint256 quoteBefore = IERC20(quoteAsset).balanceOf(address(this));

        {
            bytes memory actions = abi.encodePacked(ACTION_MINT_POSITION, ACTION_SETTLE_PAIR);
            bytes[] memory params = new bytes[](2);
            params[0] = abi.encode(
                b.key,
                b.tickLower,
                b.tickUpper,
                uint256(b.liquidity),
                b.tokenIsToken0 ? uint128(b.supply) : uint128(0),
                b.tokenIsToken0 ? uint128(0) : uint128(b.supply),
                // STRAIGHT TO THE LOCKER. The Portal never owns the NFT.
                b.locker,
                // 🔴 EMPTY HOOK DATA, AND IT REACHES THE HOOK ONLY IF THE HOOK
                // HAS A LIQUIDITY PERMISSION - WHICH IT DOES NOT (C-13). The mint
                // therefore does not call the hook at all; `HookedMintPathTest`
                // asserts the hook's `afterSwap` counter is still zero after a
                // launch, which is what distinguishes "not called" from "called
                // and did nothing".
                bytes("")
            );
            params[1] = abi.encode(b.key.currency0, b.key.currency1);

            positionManager.modifyLiquidities(abi.encode(actions, params), block.timestamp);
        }

        _disarmApprovals(b.token);

        b.tokenUsed = tokenBefore - IERC20(b.token).balanceOf(address(this));
        uint256 quoteUsed = quoteBefore - IERC20(quoteAsset).balanceOf(address(this));

        // NEVER AN ABSOLUTE BALANCE - on Arc the quote asset IS the native
        // balance, so `address(this).balance == 0` is an assertion any stranger
        // can break forever with one wei.
        if (quoteUsed != 0) revert NotSingleSided();
        if (b.tokenUsed > b.supply) revert SeedFailed();
        if (b.tokenUsed < b.supply - b.supply / 1000) revert SeedFailed();

        uint256 residue = b.supply - b.tokenUsed;
        if (residue != 0) IERC20(b.token).safeTransfer(ArgusConstants.DEAD, residue);

        // THE ANCHOR, and it is a SELF-CONSISTENCY check rather than an honesty
        // check - `ArgusV4Portal`'s note on this line maps exactly what it does
        // and does not close, and every word of it applies here unchanged.
        if (IERC20(b.token).totalSupply() != b.supply) revert SupplyNotAnchored();
    }

    /// @notice THE CHECK THE LOCKER CANNOT MAKE.
    ///
    /// @dev Every check is anchored on a fact that does NOT come from the mint
    ///      parameters - the token address, the deployed hook address, the
    ///      FDV-derived `tickStart` and the two usable bounds - because a check
    ///      of the minted position against the arguments used to mint it is
    ///      satisfied by any bug that corrupts both.
    function _verifyPosition(Built memory b) internal view {
        if (positionManager.ownerOf(b.positionId) != b.locker) revert PositionNotDelivered();

        (V4PoolKey memory got, uint256 info) = positionManager.getPoolAndPositionInfo(b.positionId);

        // The full five-field key, not the truncated 200-bit PoolId `info`
        // carries - and on this line the fifth field is the hook, so this is
        // also the check that the position really landed behind THIS launch's
        // hook rather than behind none or behind another.
        if (keccak256(abi.encode(got)) != poolIdFor(b.token, b.hook)) revert PositionPoolMismatch();

        // Packing is `200 bits poolId | 24 tickUpper | 24 tickLower | 8 flags`.
        // forge-lint: disable-start(unsafe-typecast)
        int24 lo = int24(int256(info >> 8));
        int24 hi = int24(int256(info >> 32));
        // forge-lint: disable-end(unsafe-typecast)

        (int24 wantLo, int24 wantHi) =
            b.tokenIsToken0 ? (b.tickStart, MAX_USABLE_TICK) : (MIN_USABLE_TICK, b.tickStart);
        if (lo != wantLo || hi != wantHi) revert PositionRangeMismatch();

        if (positionManager.getPositionLiquidity(b.positionId) != b.liquidity) {
            revert PositionLiquidityMismatch();
        }
    }

    function _record(Built memory b, V4HookedLaunchParams calldata p) private {
        launches[b.token] = Launch({
            creator: msg.sender,
            tickStart: b.tickStart,
            tokenIsToken0: b.tokenIsToken0,
            locker: b.locker,
            hook: b.hook,
            splitter: b.splitter,
            buyTaxBps: p.buyTaxBps,
            sellTaxBps: p.sellTaxBps,
            positionId: b.positionId,
            tickBond: b.tickBond
        });
        allTokens.push(b.token);

        emit CurveOpened(b.token, b.poolId, b.locker, b.positionId, b.liquidity, b.tickLower, b.tickUpper);
        emit FeeConfigured(
            b.token,
            b.hook,
            TOTAL_FEE_FLOOR_BPS,
            p.buyTaxBps,
            p.sellTaxBps,
            treasuryBps,
            p.creatorBps,
            p.burnBps,
            p.dividendBps,
            p.liquidityBps
        );
    }

    function _emitCreated(Built memory b, V4HookedLaunchParams calldata p, V4TokenMeta memory meta)
        private
    {
        emit TokenCreated(
            b.token,
            msg.sender,
            p.name,
            p.symbol,
            b.poolId,
            meta.imageURI,
            meta.website,
            meta.twitter,
            meta.telegram
        );
    }

    // -------------------------------------------------- the creator's buy --

    /// @dev The opening buy, executed inside the launch that opened the pool.
    ///
    ///      ON ARC, `msg.value` IS THE QUOTE. The gas token IS USDC: native at
    ///      18 decimals and the ERC-20 view at 6 are ONE BALANCE, 1e12 apart, so
    ///      callvalue credits `balanceOf` with no wrap step and there is no
    ///      `deposit()` to forget.
    ///
    ///      NOTHING THE VENUE SAYS IS TAKEN ON TRUST. The Portal snapshots its
    ///      own balances, unlocks, and then reconciles the swap against the
    ///      chain: the quote it actually lost must equal what the callback said
    ///      it spent, and the tokens handed over are counted from a balance
    ///      delta rather than read off a delta struct.

    /// @dev v4's lock callback. This Portal is inside its own {launch} when this
    ///      runs, and nowhere else.
    ///
    ///      TWO INDEPENDENT CONDITIONS, and the first is complete on its own:
    ///      `unlock` calls back on ITS OWN CALLER, so a stranger who calls
    ///      `unlock` is called back at their address, not here. The guard flag is
    ///      ANDed anyway because that first argument is a claim about a contract
    ///      this repository did not write, and re-reading a slot already warm
    ///      costs nothing.
    ///
    ///      THE HOOK CROSSES THE FRAME, AND THE FROZEN PORTAL'S VERSION OF THIS
    ///      COMMENT DOES NOT CARRY OVER UNCHANGED. There, the whole `PoolKey` is
    ///      re-derived from the token because every field is a constant of the
    ///      contract. Here the hook address is MINED PER LAUNCH, so it cannot be
    ///      derived from anything and has to be carried. What is still derived
    ///      rather than trusted is everything else: the currency ORDERING, the
    ///      fee and the tick spacing all come from this contract's own
    ///      constants, so a payload cannot name a pool of a different shape.
    ///      And the payload is not reachable to begin with - it is built by
    ///      {_devBuy} in the same call frame and arrives only through a
    ///      `PoolManager.unlock` this contract itself made, behind both guards
    ///      above.
    ///
    ///      NOT `nonReentrant`. It is reached from inside a `nonReentrant`
    ///      function, so the modifier would revert every dev buy. The guard is
    ///      READ here, not taken.
    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        if (msg.sender != address(poolManager) || !_reentrancyGuardEntered()) {
            revert UnexpectedCallback();
        }
        return ArgusV4DevBuy.unlockBody(data, poolManager, stateView, quoteAsset);
    }

    /// @dev The price the opening buy may walk to and no further, from the
    ///      pool's OWN opening tick rather than from the tick this Portal
    ///      intended.
    ///
    ///      READ LIVE, and that is the point. The launch is still in flight and
    ///      nothing has traded, so the tick here IS the opening tick - but it is
    ///      the one the venue actually holds, which after the spacing alignment
    ///      is not always the one the FDV maths returned.
    ///
    ///      CLAMPED, because `getSqrtRatioAtTick` reverts outside the domain and
    ///      a launch near the edge of it would otherwise fail for a reason that
    ///      has nothing to do with the creator.

    // ------------------------------------------------------------ approvals --

    function _armApprovals(address token, uint256 supply) private {
        IERC20(token).forceApprove(PERMIT2, supply);
        // forge-lint: disable-next-line(unsafe-typecast)
        IPermit2(PERMIT2).approve(token, address(positionManager), uint160(supply), type(uint48).max);
    }

    function _disarmApprovals(address token) private {
        IPermit2(PERMIT2).approve(token, address(positionManager), 0, 0);
        IERC20(token).forceApprove(PERMIT2, 0);
    }

    // ---------------------------------------------- the three miner-facing views --

    /// @notice The exact init code hash a caller must mine `hookSalt` against.
    ///
    /// @dev THE THREE READS A FRONT END NEEDS, AND THEY ARE VIEWS SO THE MINER
    ///      NEVER RECONSTRUCTS THEM. A miner that rebuilt this init code itself
    ///      would be mining against its own copy of the hook's constructor
    ///      arguments, and would produce a salt this Portal rejects for a reason
    ///      no error message could explain. Ask the contract instead:
    ///
    ///        splitter = predictSplitter(creator, salt)
    ///        hash     = hookInitCodeHash(splitter, taxBps)
    ///        find `hookSalt` such that CREATE2(this, hookCreate2Salt(creator,
    ///          hookSalt), hash) has low 14 bits == 0x2044
    ///
    ///      Mean 16,384 tries; Q2.1 measured 2,795-41,508 over n = 8, and the
    ///      mining itself is 8ms of keccak.
    function hookInitCodeHash(address splitter_, uint16 buyTaxBps, uint16 sellTaxBps)
        public
        view
        returns (bytes32)
    {
        return keccak256(_hookInitCode(splitter_, buyTaxBps, sellTaxBps));
    }

    /// @notice The CREATE2 salt this Portal will actually use.
    /// @dev `msg.sender` is mixed in here rather than at the miner. See H-1.
    function hookCreate2Salt(address creator, bytes32 hookSalt) public pure returns (bytes32) {
        return _hookCreate2Salt(creator, hookSalt);
    }

    /// @notice The splitter address a launch by `creator` with token salt `salt`
    ///         will produce. Independent of `hookSalt` - see H-2.
    function predictSplitter(address creator, bytes32 salt) public view returns (address) {
        return Clones.predictDeterministicAddress(splitterImpl, _splitterSalt(creator, salt), address(this));
    }

    /// @notice The hook address a launch will produce for these four inputs.
    /// @dev The whole miner-facing chain in one call, so a front end can verify
    ///      a candidate salt against THIS contract rather than against its own
    ///      reconstruction of the CREATE2 preimage.
    function predictHook(
        address creator,
        bytes32 salt,
        bytes32 hookSalt,
        uint16 buyTaxBps,
        uint16 sellTaxBps
    )
        external
        view
        returns (address hook, uint160 mask, bool valid)
    {
        bytes32 h = hookInitCodeHash(predictSplitter(creator, salt), buyTaxBps, sellTaxBps);
        hook = _create2Address(h, _hookCreate2Salt(creator, hookSalt));
        mask = uint160(hook) & ArgusV4HookFlags.ALL_MASK;
        valid = mask == ArgusV4HookFlags.REQUIRED;
    }

    // ---------------------------------------------------------------- views --

    /// @notice The address {launch} would produce for this caller, salt and hook.
    /// @dev The grind's pool predicate depends on the hook, so unlike
    ///      `ArgusV4Portal.predictToken` this one needs it. A front end calls
    ///      {predictHook} first.
    function predictToken(address creator, bytes32 salt, address hook)
        external
        view
        returns (address token)
    {
        (token,) = _grindSalt(creator, salt, hook);
    }

    /// @notice The `PoolId` a launch of `token` behind `hook` uses.
    /// @dev NOT a pure function of the token, which is the one place this diverges
    ///      from `ArgusV4Portal.poolIdFor`: the hook is the key's fifth field, so
    ///      it has to be an argument. That is also why {Launch} stores the hook
    ///      where the hookless line stores no pool identity at all.
    function poolIdFor(address token, address hook) public view returns (bytes32) {
        (address c0, address c1) = uint160(token) < uint160(quoteAsset)
            ? (token, quoteAsset)
            : (quoteAsset, token);
        return keccak256(
            abi.encode(
                V4PoolKey({
                    currency0: c0, currency1: c1, fee: POOL_FEE, tickSpacing: TICK_SPACING, hooks: hook
                })
            )
        );
    }

    /// @notice The total a trader pays on a launched token, in bps.
    /// @dev {TOTAL_FEE_FLOOR_BPS} plus the tax. Published so the ceiling is a
    ///      number the chain answers rather than a claim in a document.
    function totalFeeBpsOf(address token) external view returns (uint256 onBuy, uint256 onSell) {
        Launch storage l = launches[token];
        return (
            uint256(TOTAL_FEE_FLOOR_BPS) + l.buyTaxBps,
            uint256(TOTAL_FEE_FLOOR_BPS) + l.sellTaxBps
        );
    }

    function tokenCount() external view returns (uint256) {
        return allTokens.length;
    }

    function getTokens(uint256 offset, uint256 limit) external view returns (address[] memory page) {
        uint256 n = allTokens.length;
        if (offset >= n) return new address[](0);
        uint256 end = offset + limit;
        if (end > n) end = n;
        page = new address[](end - offset);
        for (uint256 i; i < page.length; ++i) {
            page[i] = allTokens[offset + i];
        }
    }

    // ------------------------------------------------------------- internal --

    /// @dev 🔴 `internal virtual` FOR ONE REASON: SO {HookSaltInvalid} CAN BE
    ///      SHOWN TO FIRE. F-6. With the shipped hook that refusal has n = 0 -
    ///      the hook's own constructor asserts its address first, so a wrong salt
    ///      reverts inside the CREATE2 and the caller sees {HookDeployFailed}.
    ///      The mask re-read below it is kept deliberately, to catch a hook whose
    ///      constructor no longer performs its own check, and a refusal nothing
    ///      can reach is a claim about behaviour rather than behaviour. Overriding
    ///      this one function with the init code of a hook that does NOT check
    ///      itself is the only way to reach it, and `HookedPortalUncheckedHook`
    ///      in the test tree does exactly that.
    ///
    ///      COSTS NOTHING IN PRODUCTION: nothing overrides it here, so the call is
    ///      still resolved at compile time. Measured at +0 runtime bytes.
    ///
    ///      🔴 THE BLOB IS NO LONGER A LITERAL IN THIS FUNCTION AND THE OVERRIDE
    ///      IS UNAFFECTED. This used to read `type(ArgusV4TaxHook).creationCode`
    ///      inline, which put 6,078 bytes into the Portal's runtime and into the
    ///      runtime of every contract that inherits it. It now EXTCODECOPYs the
    ///      same bytes out of the store the constructor built and proved. The
    ///      signature, the mutability and the `virtual` are untouched, so the four
    ///      `internal pure override`s in `test/utils/ArgusV4HookedPortalHarness.sol`
    ///      - including the one that exists solely so {HookSaltInvalid} can be
    ///      shown to fire - still compile and still mean the same thing. That is
    ///      asserted, not assumed: `AuditHookedPortalMiningTest` still reaches
    ///      {HookSaltInvalid} through {ArgusV4HookedPortalUncheckedHookHarness}.
    ///
    ///      THE RETURNED BYTES ARE BYTE-IDENTICAL to what the literal produced.
    ///      Proven twice over: once in the constructor, by round-tripping the
    ///      store through {_readHookCode} against `type(ArgusV4TaxHook)
    ///      .creationCode` before either immutable is written, and once in
    ///      `test/PortalHookBlobIdentity.t.sol`, which rebuilds the preimage from
    ///      the compiler's own copy and requires {hookInitCodeHash} to equal it.
    ///      NO HOOK ADDRESS MOVES.
    ///
    ///      COST: one EXTCODECOPY and one memory allocation per call, i.e. once
    ///      per launch. Measured in `EXTRACTION_REPORT.md` §5.
    function _hookInitCode(address splitter_, uint16 buyTaxBps, uint16 sellTaxBps)
        internal
        view
        virtual
        returns (bytes memory)
    {
        return abi.encodePacked(
            _readHookCode(hookStore, hookCodeLength),
            abi.encode(
                address(poolManager),
                address(this),
                splitter_,
                treasury,
                quoteAsset,
                POOL_FEE,
                TICK_SPACING,
                buyTaxBps,
                sellTaxBps
            )
        );
    }

    function _hookCreate2Salt(address creator, bytes32 hookSalt) private pure returns (bytes32) {
        return keccak256(abi.encode(creator, hookSalt));
    }

    function _splitterSalt(address creator, bytes32 salt) private pure returns (bytes32) {
        return keccak256(abi.encode(creator, salt, SPLITTER_SALT_DOMAIN));
    }

    function _create2Address(bytes32 initCodeHash, bytes32 salt) private view returns (address) {
        // forge-lint: disable-next-line(unsafe-typecast)
        return address(uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), address(this), salt, initCodeHash)))));
    }

    /// @dev 🔴 F-4. THERE IS NO LOOP HERE ANY MORE, AND THERE NEVER WAS ONE IN
    ///      EFFECT. It iterated up to `MAX_SALT_TRIES = 64` and reverted
    ///      {LaunchGriefed} on exhaustion, and on the launch path it could not
    ///      reach `tries == 1`: the only way candidate 0 is occupied is a previous
    ///      launch on the same `(creator, salt)`, and that launch cloned the
    ///      SPLITTER at `_splitterSalt(creator, salt)` first, in the same atomic
    ///      transaction, so the repeat dies at step 1 of {_deployParts} long
    ///      before the grind is reached. Candidates 1..63 are therefore addresses
    ///      only a keccak collision could occupy, and {LaunchGriefed} named a
    ///      condition no caller could ever see.
    ///
    ///      🔴 AND THE LOOP WAS NOT MERELY INERT, IT MADE THE VIEW LIE. Measured:
    ///      after a launch, {predictToken} on the same salt skipped to candidate 1
    ///      and returned an address, while no launch could ever produce it. A
    ///      front end asking "what will my token's address be?" was answered with
    ///      an address, for a launch that would revert. It now refuses, with the
    ///      contract's own named error, and the view and {launch} agree again.
    ///
    ///      Both predicates are KEPT as refusals. H-3 records why the second is
    ///      worth having although it cannot fail as shipped; what changed is that
    ///      neither is a `continue` any more.
    function _grindSalt(address creator, bytes32 userSalt, address hook)
        private
        view
        returns (address predicted, bytes32 salt)
    {
        salt = keccak256(abi.encode(creator, userSalt));
        predicted = Clones.predictDeterministicAddress(tokenImpl, salt, address(this));
        if (predicted.code.length != 0) revert LaunchGriefed();
        (uint160 sqrtPriceX96,,,) = stateView.getSlot0(poolIdFor(predicted, hook));
        if (sqrtPriceX96 != 0) revert LaunchGriefed();
    }

    // ---------------------------------------------------------- curve maths --
    //
    // 🔴 COPIED VERBATIM FROM `ArgusV4Portal`, WHICH IS FROZEN. See H-4: these
    // are `internal`/`private` there, extracting them would mean editing an
    // audited contract with an open deploy PR, and the duplication is held
    // honest by `HookedMathParityTest` driving both bodies over the same inputs
    // rather than by anyone promising not to let them drift.
    /// Moved to {ArgusV4Curve-sqrtPriceX96FromFdv} for EIP-170. See that
    /// library's header.

    /// @dev A FORWARDER, NOT A BODY, and the difference is what keeps
    ///      `HookedMathParityTest` honest. The arithmetic moved to
    ///      {ArgusV4Curve-alignToSpacing} together with the tick derivation that
    ///      was its only production caller, so the launch path no longer reaches
    ///      this function at all - and an `internal` nothing calls is stripped
    ///      from the deployed runtime by the optimiser. Had the body been left
    ///      here, the parity fuzz would have gone on comparing the frozen
    ///      Portal against code that is not in this Portal, which is a green
    ///      test about nothing.
    ///
    ///      Kept rather than deleted because `ArgusV4HookedPortalCurveHarness`
    ///      exposes it, and through it the parity fuzz now measures the library
    ///      the launch actually delegatecalls. Costs the Portal zero bytes: it
    ///      is `internal`, no production path calls it, and the only build in
    ///      which it survives is the harness that does.
    function _alignToSpacing(int24 tick, int24 spacing) internal pure returns (int24) {
        return ArgusV4Curve.alignToSpacing(tick, spacing);
    }

    // NO `receive()`, deliberately, for `ArgusV4Portal`'s reason verbatim: this
    // contract is never payable and never holds quote.
}
