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
    V4TokenMeta
} from "./ArgusV4Portal.sol";
import {ArgusV4HookedLocker} from "./ArgusV4HookedLocker.sol";
import {ArgusV4HookedSplitter, SplitterConfig} from "./ArgusV4HookedSplitter.sol";
import {ArgusV4HookFlags, ArgusV4TaxHook} from "./ArgusV4TaxHook.sol";
import {ArgusUnits} from "./libraries/ArgusUnits.sol";
import {TickMath} from "./libraries/TickMath.sol";
import {ArgusConstants, ArgusErrors} from "./types/ArgusTypes.sol";

/// @notice Everything a creator chooses for one HOOKED v4 launch.
///
/// @dev The first four fields are {V4LaunchParams} verbatim. The five after them
///      are this line's whole reason for existing, and every one of them is
///      PERMANENT from the moment {ArgusV4HookedPortal-launch} returns: there is
///      no setter for any of them on any contract this launch deploys.
struct V4HookedLaunchParams {
    string name;
    string symbol;
    uint256 totalSupply;
    /// @dev QUOTE-denominated in the 6-decimal USDC view - $2,500 is `2_500e6`.
    uint256 startFdvUsdc6;
    /// @notice The creator's tax, 0-900 bps, ON TOP OF the pool's 1% LP fee.
    ///
    /// @dev 🔴 `0` IS LEGAL AND MEANS NO TAX AT ALL. See
    ///      {ArgusV4HookedPortal-TOTAL_FEE_FLOOR_BPS}.
    uint16 taxBps;
    /// @notice The slider. These four MUST sum to exactly 10000 and they govern
    ///         BOTH revenue streams and BOTH currencies.
    uint16 creatorBps;
    uint16 burnBps;
    uint16 dividendBps;
    uint16 liquidityBps;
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
///      No dev buy, no bonding/graduation, and `tokenImpl` is a constructor
///      immutable whose honesty this contract cannot verify - all three are
///      `ArgusV4Portal`'s notes verbatim and none of them changes here. What DOES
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
    ///      promises "1% minimum, 10% maximum total". A creator reads "minimum
    ///      1%" as "there is always at least 1% of TAX" and there is not: a total
    ///      of 1% is this constant and `taxBps == 0`, which is NO TAX WHATEVER.
    ///      The two numbers are different things travelling different paths - the
    ///      1% accrues to liquidity providers including third parties, the tax is
    ///      taken by the hook before liquidity accounting and cannot be diluted by
    ///      anyone. §6.1 of the report says it again in the creator's own words.
    uint16 public constant TOTAL_FEE_FLOOR_BPS = 100;

    /// @notice The creator's tax ceiling, 9%, so the TOTAL tops out at 10%.
    uint16 public constant MAX_TAX_BPS = 900;

    int24 public constant MIN_USABLE_TICK = -887_200;
    int24 public constant MAX_USABLE_TICK = 887_200;

    uint256 public constant MAX_SALT_TRIES = 64;

    uint256 private constant Q96 = 1 << 96;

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
    ///      v3 line's protocol fee. A CONSTRUCTOR IMMUTABLE WITH NO SETTER, on
    ///      purpose: the same posture `ArgusV4Portal` takes, and it means the
    ///      protocol's share of every token this Portal ever launches was fixed
    ///      at deploy time by a transaction anyone can read.
    uint16 public immutable treasuryBps;

    // forge-lint: disable-end(screaming-snake-case-immutable)

    // -------------------------------------------------------------- storage --

    /// @notice One launch.
    /// @dev Carries `hook` where `ArgusV4Portal.Launch` carries nothing of the
    ///      kind - it has no pool field at all because its `PoolId` is a pure
    ///      function of the token. Here it is not: the hook is in the key, so the
    ///      hook has to be stored for {poolIdFor} to be answerable at all.
    struct Launch {
        address creator;
        int24 tickStart;
        bool tokenIsToken0;
        address locker;
        address hook;
        address splitter;
        uint16 taxBps;
        uint256 positionId;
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

    /// @notice The permanent fee configuration of one launch, in one event.
    /// @dev Everything an indexer, a front end or a buyer needs to state what a
    ///      token charges and where it goes, emitted once and never amended
    ///      because nothing here can be amended.
    event FeeConfigured(
        address indexed token,
        address indexed hook,
        uint16 lpFeeBps,
        uint16 taxBps,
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
    error InvalidAllocation();

    /// @dev The caller's mined salt did not produce an address carrying exactly
    ///      {ArgusV4HookFlags-REQUIRED}. See H-1.
    error HookSaltInvalid(address produced, uint160 mask);

    /// @dev CREATE2 produced nothing - the address is already occupied.
    error HookDeployFailed();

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
        uint16 treasuryBps_
    ) {
        if (
            address(poolManager_) == address(0) || address(positionManager_) == address(0)
                || address(stateView_) == address(0) || tokenImpl_ == address(0)
                || lockerImpl_ == address(0) || splitterImpl_ == address(0) || quoteAsset_ == address(0)
                || treasury_ == address(0)
        ) revert ArgusErrors.ZeroAddress();
        if (treasuryBps_ > ArgusConstants.BPS) revert InvalidConfig();

        // The address set is ONE deployment, not three plausible addresses. A
        // StateView pointed at a different PoolManager would make the salt loop's
        // predicate answer about the wrong chain-state and would never once look
        // wrong.
        if (stateView_.poolManager() != address(poolManager_)) revert InvalidConfig();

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
    ) external nonReentrant returns (address token) {
        if (p.totalSupply == 0 || p.startFdvUsdc6 == 0) revert InvalidConfig();
        // The bound is `int128`, not `uint128`: v4 carries the amounts a mint
        // moves in a `BalanceDelta`, which is two `int128`s. `ArgusV4Portal`'s
        // note records that the first version of this line was wrong by a factor
        // of two and that a positive control caught it.
        if (p.totalSupply > uint256(uint128(type(int128).max))) revert SupplyTooLarge();

        // ZERO IS LEGAL. See {TOTAL_FEE_FLOOR_BPS}.
        if (p.taxBps > MAX_TAX_BPS) revert TaxTooHigh();
        if (
            uint256(p.creatorBps) + p.burnBps + p.dividendBps + p.liquidityBps != ArgusConstants.BPS
        ) revert InvalidAllocation();

        Built memory b;
        b.supply = p.totalSupply;
        b.logoURI = meta.imageURI;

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
        // 1. SPLITTER, deterministic, salted off the TOKEN salt. See H-2.
        b.splitter = Clones.cloneDeterministic(splitterImpl, _splitterSalt(msg.sender, salt));

        // 2. HOOK, at the caller's mined address, naming the splitter.
        b.hook = _deployHook(b.splitter, p.taxBps, hookSalt);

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
    function _deployHook(address splitter_, uint16 taxBps, bytes32 hookSalt)
        private
        returns (address hook)
    {
        bytes memory initCode = _hookInitCode(splitter_, taxBps);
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
        b.tickStart =
            _alignToSpacing(TickMath.getTickAtSqrtRatio(_sqrtPriceX96FromFdv(b, p.startFdvUsdc6)), spacing);

        if (b.tickStart <= MIN_USABLE_TICK || b.tickStart >= MAX_USABLE_TICK) revert TickRangeInvalid();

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
        b.liquidity = _liquidityForWholeSupply(b.tokenIsToken0, sqrtLower, sqrtUpper, b.supply);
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
            taxBps: p.taxBps,
            positionId: b.positionId
        });
        allTokens.push(b.token);

        emit CurveOpened(b.token, b.poolId, b.locker, b.positionId, b.liquidity, b.tickLower, b.tickUpper);
        emit FeeConfigured(
            b.token,
            b.hook,
            TOTAL_FEE_FLOOR_BPS,
            p.taxBps,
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
    function hookInitCodeHash(address splitter_, uint16 taxBps) public view returns (bytes32) {
        return keccak256(_hookInitCode(splitter_, taxBps));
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
    function predictHook(address creator, bytes32 salt, bytes32 hookSalt, uint16 taxBps)
        external
        view
        returns (address hook, uint160 mask, bool valid)
    {
        bytes32 h = hookInitCodeHash(predictSplitter(creator, salt), taxBps);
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
    /// @dev {TOTAL_FEE_FLOOR_BPS} plus the tax. Published so "10% maximum" is a
    ///      number the chain answers rather than a claim in a document.
    function totalFeeBpsOf(address token) external view returns (uint256) {
        return uint256(TOTAL_FEE_FLOOR_BPS) + launches[token].taxBps;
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

    function _hookInitCode(address splitter_, uint16 taxBps) private view returns (bytes memory) {
        return abi.encodePacked(
            type(ArgusV4TaxHook).creationCode,
            abi.encode(
                address(poolManager), address(this), splitter_, quoteAsset, POOL_FEE, TICK_SPACING, taxBps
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

    /// @dev See H-3 for why the second predicate is kept although it can no
    ///      longer fail.
    function _grindSalt(address creator, bytes32 userSalt, address hook)
        private
        view
        returns (address predicted, bytes32 salt)
    {
        uint256 seed = uint256(keccak256(abi.encode(creator, userSalt)));
        for (uint256 tries; tries < MAX_SALT_TRIES; ++tries) {
            salt = bytes32(seed + tries);
            predicted = Clones.predictDeterministicAddress(tokenImpl, salt, address(this));
            if (predicted.code.length != 0) continue;
            (uint160 sqrtPriceX96,,,) = stateView.getSlot0(poolIdFor(predicted, hook));
            if (sqrtPriceX96 == 0) return (predicted, salt);
        }
        revert LaunchGriefed();
    }

    // ---------------------------------------------------------- curve maths --
    //
    // 🔴 COPIED VERBATIM FROM `ArgusV4Portal`, WHICH IS FROZEN. See H-4: these
    // are `internal`/`private` there, extracting them would mean editing an
    // audited contract with an open deploy PR, and the duplication is held
    // honest by `HookedMathParityTest` driving both bodies over the same inputs
    // rather than by anyone promising not to let them drift.

    function _liquidityForWholeSupply(bool tokenIs0, uint160 sqrtLower, uint160 sqrtUpper, uint256 supply)
        internal
        pure
        returns (uint128)
    {
        uint256 liq;
        if (tokenIs0) {
            uint256 intermediate = Math.mulDiv(sqrtLower, sqrtUpper, Q96);
            liq = Math.mulDiv(supply, intermediate, sqrtUpper - sqrtLower);
        } else {
            liq = Math.mulDiv(supply, Q96, sqrtUpper - sqrtLower);
        }
        if (liq > type(uint128).max) revert LiquidityOverflow();
        return uint128(liq);
    }

    function _sqrtPriceX96FromFdv(Built memory b, uint256 fdvUsdc6) private pure returns (uint160) {
        (uint256 amount0, uint256 amount1) = b.tokenIsToken0 ? (b.supply, fdvUsdc6) : (fdvUsdc6, b.supply);

        if (amount0 == 0 || amount1 / amount0 >= (1 << 128)) revert PriceOutOfRange();

        uint256 sqrtPriceX96 = Math.sqrt(Math.mulDiv(amount1, 1 << 128, amount0)) << 32;
        if (sqrtPriceX96 < TickMath.MIN_SQRT_RATIO || sqrtPriceX96 >= TickMath.MAX_SQRT_RATIO) {
            revert PriceOutOfRange();
        }
        // forge-lint: disable-next-line(unsafe-typecast)
        return uint160(sqrtPriceX96);
    }

    function _alignToSpacing(int24 tick, int24 spacing) internal pure returns (int24) {
        int24 q = tick / spacing;
        int24 r = tick % spacing;
        if (r >= spacing / 2) q += 1;
        else if (r <= -spacing / 2) q -= 1;
        return q * spacing;
    }

    // NO `receive()`, deliberately, for `ArgusV4Portal`'s reason verbatim: this
    // contract is never payable and never holds quote.
}
