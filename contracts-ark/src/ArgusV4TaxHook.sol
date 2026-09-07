// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {V4PoolKey} from "./ArgusV4FeeLocker.sol";

/// @notice Uniswap v4's swap arguments. THREE fields, in this order.
///
/// @dev Declared here for the same reason {V4PoolKey} is declared in
///      `ArgusV4FeeLocker.sol`: this repo vendors no v4 library, so an imported
///      interface would typecheck against a package nobody had compared to the
///      deployment at {ArgusV4TaxHook-poolManager}. The field order is proven by
///      EXECUTION rather than by reading - `afterSwap` decodes a real callback
///      from the live PoolManager and branches on `zeroForOne` and on the sign
///      of `amountSpecified`, and a wrong order would put the price limit where
///      the direction is and every fee would land on the wrong leg. Four fork
///      tests read the fee currency directly for exactly that reason.
struct V4SwapParams {
    bool zeroForOne;
    int256 amountSpecified;
    uint160 sqrtPriceLimitX96;
}

/// @notice The ONE function this hook calls on the v4 PoolManager, and nothing
///         else.
///
/// @dev 🔴 THE SHORTNESS OF THIS INTERFACE IS THE SECURITY PROPERTY, NOT AN
///      ACCIDENT OF SCOPE. `V4_DESIGN_CONSTRAINTS.md` C-7 measured that
///      `Hooks.beforeSwap`, `Hooks.afterSwap` and `Hooks.afterModifyLiquidity`
///      each open with `if (msg.sender == address(self)) return (…, ZERO_DELTA)`,
///      so ANY entry point that makes a hook `msg.sender` to the PoolManager on
///      a `swap` is a complete, permanent, public fee exemption - the same hook
///      charged `6681943857628911812001` normally and exactly zero through its
///      own `swapFor`. C-7's violation list is `unlock`, `swap`,
///      `modifyLiquidity` and `donate`. **This hook declares none of the four
///      and there is no interface in this file through which it could reach
///      one.** `take` is on C-7's explicitly-legitimate list ("a fee hook makes
///      those and they are not self-swaps") and is the only PoolManager call
///      this contract will ever make.
///
///      That absence is asserted from the compiled artifact and driven as a real
///      attack, not left to review: see `test/fork/ArgusV4HookedLine.t.sol`,
///      suite `HookedC7ExemptionTest`.
interface IV4PoolManagerTake {
    /// @dev `0x0b0d9c09`. On a non-zero-address currency this issues a plain
    ///      `transfer(address,uint256)`, which per C-19 does NOT invoke the
    ///      recipient's `receive()` for Arc's `0x3600` view. That is why the fee
    ///      may be settled inside the swap frame at all - C-20 measured that a
    ///      NATIVE-denominated fee puts arbitrary recipient code inside
    ///      `PoolManager.swap` and that one rejecting recipient bricks every swap
    ///      in the pool.
    function take(address currency, address to, uint256 amount) external;
}

/// @title ArgusV4HookFlags
/// @notice Uniswap v4's fourteen hook-permission bits, and the exact target this
///         line's hook must carry.
///
/// @dev A LIBRARY RATHER THAN CONSTANTS ON THE HOOK, so there is ONE definition
///      that both {ArgusV4TaxHook}'s constructor and
///      {ArgusV4HookedLocker-bindPosition} read. Those two are the only places
///      that decide whether an address is an acceptable hook, and they are on
///      different contracts deployed at different times - a second copy of
///      `0x2044` is a number that can drift, and the drift would be silent in
///      exactly one direction: a locker that accepted a hook the constructor
///      would have refused.
///
///      Bit positions are v4-core `src/libraries/Hooks.sol`'s. They are NOT
///      transcribed on trust - `HookedFlagPositionTest` mines an address for
///      {REQUIRED} and asserts the PoolManager really calls both callbacks,
///      which is the only thing that distinguishes a correct bit from a hook the
///      PoolManager silently never calls.
library ArgusV4HookFlags {
    /// @dev The low 14 bits, which are the whole of a hook's permissions (C-5).
    uint160 internal constant ALL_MASK = uint160((1 << 14) - 1);

    uint160 internal constant BEFORE_INITIALIZE = 1 << 13;
    uint160 internal constant AFTER_SWAP = 1 << 6;
    uint160 internal constant AFTER_SWAP_RETURNS_DELTA = 1 << 2;

    /// @notice `0x2044`. See {ArgusV4TaxHook} for the argument for each bit that
    ///         is set and for the three that are deliberately clear.
    uint160 internal constant REQUIRED = BEFORE_INITIALIZE | AFTER_SWAP | AFTER_SWAP_RETURNS_DELTA;
}

/// @title ArgusV4TaxHook
/// @notice ONE launch's permanent, renounced, non-dilutable tax, taken by the
///         pool instead of by the token.
///
/// @dev ------------------------------------------------------------------
///      WHAT THIS CONTRACT IS FOR, IN ONE PARAGRAPH
///      ------------------------------------------------------------------
///      The pool charges a standard 1% LP fee, which accrues to whoever provides
///      liquidity and is EXPECTED to be shared with any third party who adds
///      some. On top of that the creator may charge 0-9% of TAX, and the tax is
///      the thing this contract exists for: it is taken as a hook delta inside
///      `PoolManager.swap`, BEFORE any liquidity accounting, so a stranger who
///      LPs into the pool earns a share of the 1% and exactly none of the tax.
///      That non-dilution is the whole reason this line exists rather than a
///      second fee tier, and it is proven rather than asserted -
///      `HookedNonDilutionTest` puts real third-party liquidity in a launched
///      pool and measures BOTH halves: the LP fee they DO earn and the tax they
///      do NOT.
///
///      ------------------------------------------------------------------
///      🔴 THIS CONTRACT CAN NEVER BE FIXED. READ THIS BEFORE CHANGING A LINE.
///      ------------------------------------------------------------------
///      A pool's `PoolKey` contains its hook address, so a corrected hook is a
///      DIFFERENT `PoolId` with no liquidity in it. `SPIKE_HOOK_CARDINALITY.md`
///      Q1 measured the same position slot full under hook A and empty under
///      hook B, drove five routes to relocate the principal and got five
///      reverts; `AUDIT_HOOK_PERMANENCE.md` drove twenty-one and found no sixth.
///      A broken hook leaves the pool untradeable in both directions with the
///      principal stuck.
///
///      So there is no migration, no upgrade, no proxy and no governance here,
///      and none of those is an omission. What bounds the damage instead is
///      CARDINALITY: this hook is deployed ONCE PER LAUNCH, at a CREATE2 address
///      mined for this launch's configuration, so a defect in it costs ONE
///      token rather than every token the line ever launched. That decision, and
///      what it costs, is argued in §2 of `ARGUS_V4_HOOKED_LINE_REPORT.md`
///      BEFORE any implementation is described.
///
///      ------------------------------------------------------------------
///      RENOUNCED, AND IT IS STRUCTURAL RATHER THAN A PROMISE
///      ------------------------------------------------------------------
///      There is no owner, no `reduceTaxes`, no expiry, no pause, and not one
///      setter. {taxBps} is `immutable`, which means it lives in THIS contract's
///      own runtime code and cannot be written by anybody at any price.
///
///      🔴 AND `immutable` IS CORRECT HERE FOR EXACTLY THE REASON IT IS WRONG IN
///      `ArgusTaxToken`. That contract's header says "Nothing here is
///      `immutable`" because it is an EIP-1167 clone target: an immutable lives
///      in the IMPLEMENTATION's code, so every clone would silently read the
///      implementation's tax rate. THIS contract is not a clone. It is deployed
///      by CREATE2, once, per launch, with this launch's rate compiled into its
///      init code - which is also what makes the rate visible in the mined
///      address, since a different rate is a different init code hash and
///      therefore a different address. The per-launch deployment IS what makes
///      the renunciation structural.
///
///      The one piece of storage is written exactly once, by {beforeInitialize},
///      inside the launch transaction, by the Portal, and there is no path that
///      writes it a second time. See {poolId}.
///
///      ------------------------------------------------------------------
///      THE PERMISSION SET IS `0x2044` AND EVERY BIT IS ARGUED
///      ------------------------------------------------------------------
///      C-5: a hook's permissions ARE its address, as an EXACT 14-bit target -
///      `Hooks.validateHookPermissions` compares all fourteen flags with `!=` on
///      each, so permitted bits must be SET and unpermitted bits CLEAR. Hook B
///      on Arc implements all ten `IHooks` entry points while its address
///      permits six; its ABI tells you nothing. So the address is the whole
///      declaration and each bit has to earn its place:
///
///        bit 13  BEFORE_INITIALIZE        - one-shot pool bind. EARNED: C-8
///                measured that ANYONE may create a pool naming any hook. Without
///                this bit a stranger opens `(THEIR_TOKEN, USDC, fee, spacing,
///                thisHook)` and this hook taxes their token into OUR splitter,
///                which would then burn a stranger's token as if it were the
///                launch's. The bind closes that for good.
///        bit  6  AFTER_SWAP               - take the tax.
///        bit  2  AFTER_SWAP_RETURNS_DELTA - ...as a REAL delta, applied inside
///                `swap()` before settlement, which is what makes it
///                unavoidable: C-6 measured that taking the output as an
///                ERC-6909 claim yields the same split TO THE WEI, because
///                `Hooks.afterSwap` does `swapDelta = swapDelta - hookDelta` and
///                how you redeem is a choice made afterwards on an
///                already-reduced number.
///
///      🔴 AND EVERY OTHER BIT IS CLEAR ON PURPOSE, WHICH IS A DECISION AND NOT A
///      DEFAULT. Three matter enough to name:
///
///        - NO `BEFORE_SWAP` / `BEFORE_SWAP_RETURNS_DELTA`. `SPIKE_HOOK_CARDINALITY.md`
///          Q3 measured that adding them does not remove the two-currency split,
///          it INVERTS it, and that a single fee currency needs BOTH pairs plus a
///          per-direction branch - and moves the buy's fee onto the INPUT, which
///          changes the pool's state and not just the accounting (the same sell
///          fetched 264,908 instead of 265,662 because the earlier skim moved
///          less quote through the price). This line takes the two-currency
///          split instead, and §5 of the report says what that costs.
///        - NO liquidity permissions of any kind. This is the single most
///          load-bearing absence in the file. `AUDIT_HOOK_PERMANENCE.md` route 20
///          measured that a hook holding `AFTER_REMOVE_LIQUIDITY_RETURNS_DELTA`
///          and taking as little as ONE BASIS POINT does not skim the fee stream
///          - it makes the locker's `collect()` REVERT `SafeCastOverflow()`,
///          because `_decrease` hands `callerDelta - feesAccrued` to
///          `SlippageCheck.validateMinOut` and `SafeCast.toUint128` of a negative
///          reverts. The fee harvest is the LAST capability that survives a
///          broken pool (C-13), and a liquidity bit would take it away. This is
///          why {ArgusV4HookedLocker-bindPosition} re-asserts the mask on chain
///          rather than trusting the deploy path.
///        - NO donate permissions. C-9 measured `donate` carries no hook-delta
///          accounting at any address with any permission set, so the bits would
///          buy nothing and cost a callback.
///
///      ------------------------------------------------------------------
///      THE FEE LANDS IN TWO CURRENCIES AND THAT IS NOT A BUG
///      ------------------------------------------------------------------
///      C-10, re-driven in Q3.1 with the amounts measured: with `afterSwap`
///      alone the delta lands on the UNSPECIFIED leg, so the TRADE DIRECTION
///      chooses the fee currency. On an exact-INPUT swap the unspecified leg is
///      the OUTPUT; on an exact-OUTPUT swap it is the INPUT. Four combinations,
///      all four measured in `HookedFeeCurrencyTest` rather than reasoned:
///
///        exact-in  BUY  (quote -> token) : fee in TOKEN
///        exact-in  SELL (token -> quote) : fee in QUOTE
///        exact-out BUY  (quote -> token) : fee in QUOTE
///        exact-out SELL (token -> quote) : fee in TOKEN
///
///      The prior spikes REFUSED exact-output (`ExactOutputNotModelled()`) and
///      left it as open question 7.1 #3. It is answered here by execution
///      because a hook that guessed would be a hook whose exact-output behaviour
///      was never measured - and it cannot be corrected afterwards.
///
///      ------------------------------------------------------------------
///      WHY A FAILING `take` IS ALLOWED TO BRICK THE POOL
///      ------------------------------------------------------------------
///      The obvious defensive move is to wrap the {take} in a low-level call and
///      return a zero delta when it fails, so a failed transfer can never brick
///      the pool. THIS FILE DELIBERATELY DOES NOT DO THAT, and the reason is the
///      product requirement rather than taste: a tax that can be SKIPPED under
///      any caller-influenced condition is not a non-dilutable tax. A swallowed
///      failure would hand a caller who can arrange one - gas-shaping around the
///      63/64 rule is the cheap route - a free untaxed swap, which is precisely
///      the property this line exists to remove. So the failure propagates, the
///      swap reverts, and the accepted cost is stated plainly in §9 of the
///      report rather than engineered away in a direction that breaks the
///      premise.
contract ArgusV4TaxHook {
    // ------------------------------------------------------------ constants --

    /// @notice The EXACT 14-bit target this hook's address must carry: `0x2044`.
    ///
    /// @dev Public so the shape is readable from outside rather than inferred,
    ///      and sourced from {ArgusV4HookFlags} so the locker reads the same
    ///      number rather than a copy of it. The same set Pons v2 ships on
    ///      Robinhood Chain, which the build brief records as a proven shape;
    ///      both live Arc hooks decode to supersets of the swap-fee half of it.
    uint160 public constant REQUIRED_FLAGS = ArgusV4HookFlags.REQUIRED;

    /// @notice Hard ceiling on the tax, 9%.
    ///
    /// @dev THE POOL'S OWN 1% IS NOT INCLUDED IN THIS NUMBER AND THE DIFFERENCE
    ///      MATTERS TO A CREATOR. 900 here plus the pool's 10,000-ppm (1%) LP fee
    ///      is the 10% maximum TOTAL the product promises. A creator who picks
    ///      `taxBps = 0` is charged the 1% LP fee and NO TAX WHATEVER - see §6 of
    ///      the report, which exists because "minimum 1%" reads like "there is
    ///      always at least 1% of tax" and there is not.
    ///
    ///      Enforced in the constructor, so a hook configured above it does not
    ///      exist to be launched against. There is no setter to enforce it in
    ///      twice.
    uint16 public constant MAX_TAX_BPS = 900;

    uint16 internal constant BPS = 10_000;

    // ----------------------------------------------------------- immutables --
    //
    // PER-LAUNCH, and correct as immutables precisely because this contract is
    // CREATE2-deployed per launch rather than cloned. See the contract note.

    // forge-lint: disable-start(screaming-snake-case-immutable)

    /// @notice The v4 PoolManager singleton. The only address allowed to call
    ///         either callback.
    address public immutable poolManager;

    /// @notice The Portal that may open this hook's one pool.
    ///
    /// @dev The `sender` argument of {beforeInitialize} is whoever called
    ///      `PoolManager.initialize`, and requiring it to be the Portal is what
    ///      stops a front-runner from consuming this hook's one-shot bind on a
    ///      pool of their own between the CREATE2 and the launch's own
    ///      `initialize`. Both calls are in the same transaction on the happy
    ///      path, so the window does not exist there; this closes it for a hook
    ///      deployed by any other route.
    address public immutable portal;

    /// @notice Where every unit of tax this hook takes is delivered, inside the
    ///         swap frame.
    ///
    /// @dev NOT a mutable recipient and not a registry lookup. A shared hook
    ///      would need `mapping(bytes32 => address)`, a registrar and a rule for
    ///      who that registrar is; Q2.3 measured the lookup costs every trader
    ///      +824 warm and +2,824 cold forever, and Q2.4 measured that an
    ///      unregistered pool naming the shared hook is UNTRADEABLE. An immutable
    ///      recipient has no unregistered state to be in.
    address public immutable splitter;

    /// @notice Arc's `0x3600` ERC-20 view of USDC - the quote leg.
    /// @dev Passed in rather than hardcoded so the constant lives in one place
    ///      ({ArgusUnits-USDC}) and this contract stays chain-agnostic in shape.
    address public immutable quoteAsset;

    /// @notice The fee tier and spacing this hook's pool must carry.
    uint24 public immutable poolFee;
    int24 public immutable tickSpacing;

    /// @notice The creator's tax, in basis points of the unspecified leg.
    ///         0-900. PERMANENT.
    uint16 public immutable taxBps;

    // forge-lint: disable-end(screaming-snake-case-immutable)

    // -------------------------------------------------------------- storage --

    /// @notice The one pool this hook serves. Zero until bound; written once.
    ///
    /// @dev THE ONLY WRITABLE STATE IN THIS CONTRACT, and it is one-shot. Every
    ///      {afterSwap} compares against it, which is what makes C-8's
    ///      "anyone may create a pool naming any hook" a refusal here rather
    ///      than a stream of a stranger's token into this launch's splitter.
    bytes32 public poolId;

    /// @notice The launched token, learned from the bound pool's own `PoolKey`.
    /// @dev Read from the key rather than taken as a constructor argument, which
    ///      is what breaks the circular dependency between the token address and
    ///      this hook's init code hash. See §4.2 of the report.
    address public token;

    /// @notice When the pool was opened, and therefore when the anti-snipe
    ///         window started. Zero until bound; written once.
    ///
    /// @dev SET IN {beforeInitialize}, WHICH IS INSIDE THE LAUNCH TRANSACTION.
    ///      That is the property, not an implementation detail: the window's
    ///      terms are fixed at the moment the pool exists, so nothing can retune
    ///      an in-flight launch, and a launch cannot be opened with its window
    ///      already spent.
    ///
    ///      `uint40` because it packs into the same slot as {token} and
    ///      {quoteIsToken0} - 20 + 1 + 5 bytes - so the window costs no
    ///      additional SLOAD on the swap path. It overflows in the year 36812.
    uint40 public launchedAt;

    /// @notice Whether the quote asset sorted as `currency0` in the bound pool.
    /// @dev `0x3600...0000` is an ordinary address, so a launched token sorts
    ///      either side of it - measured at 40.2% below over the full history of
    ///      v4 on Arc. Nothing here may assume an ordering.
    bool public quoteIsToken0;

    // ------------------------------------------------------- the snipe window --

    /// @dev How long the opening tax runs. THREE SECONDS, and that number came
    ///      off the chain rather than out of a document: Pons' docs say five,
    ///      their source default is fifteen, and their live factory returns
    ///      three. Arc produces a block roughly every three seconds, so this is
    ///      the launch block and its immediate successor - long enough to price
    ///      a bot that is already waiting, short enough that a person clicking
    ///      buy does not pay it.
    uint256 internal constant SNIPE_WINDOW = 3;

    /// @dev What the opening tax starts at, in bps. 99%, leaving 1% so the fee
    ///      is never the whole leg - see {_snipeTaxBps} on why that bound is
    ///      arithmetic rather than generosity.
    uint256 internal constant SNIPE_START_BPS = 9_900;

    /// @dev FOURTEEN RIGHT-SHIFTS SPREAD EVENLY ACROSS THE WINDOW, not an
    ///      exponential. Fourteen because `2**14 > 9900`, so the schedule always
    ///      reaches zero strictly inside the window rather than being clipped by
    ///      the window check. At three seconds that is 9900, 618, 19, then off.
    uint256 internal constant SNIPE_SHIFTS = 14;

    /// @dev The most the hook may ever take, combining the creator's permanent
    ///      tax with the opening one.
    ///
    ///      🔴 THIS IS AN ARITHMETIC BOUND BEFORE IT IS A POLICY ONE.
    ///      {_feeOn} computes `magnitude * rate / BPS`, and the argument that
    ///      its `int128` cast cannot truncate is `rate < BPS`, so `fee <
    ///      magnitude` strictly. `taxBps` alone is at most 900 and could never
    ///      threaten that; `taxBps + 9900` can. Capping here keeps the original
    ///      proof intact rather than replacing it with a wider one.
    uint256 internal constant MAX_RATE_BPS = 9_900;

    // --------------------------------------------------------------- events --

    event PoolBound(bytes32 indexed poolId, address indexed token, bool quoteIsToken0);

    /// @notice Emitted when a swap paid the opening tax on top of the creator's.
    /// @dev Separate from {TaxTaken} rather than a field on it, so the existing
    ///      event's shape - and everything reading it - is undisturbed.
    event SnipeTaxApplied(uint256 snipeBps, uint256 secondsElapsed);

    /// @notice One per taxed swap.
    ///
    /// @dev 🔴 THE EVENT IS THE ACCOUNTING AND THAT IS A DELIBERATE GAS DECISION.
    ///      Two running totals in storage would let the splitter attribute its
    ///      balance between the tax stream and the LP-fee stream on chain, and
    ///      would cost two warm SSTOREs - about 5,800 gas - on EVERY SWAP OF THIS
    ///      TOKEN FOREVER, roughly +8% on the 74,204-gas warm swap Q2.3 measured.
    ///      Nothing in the contracts needs the attribution: the split is
    ///      identical for both streams by the client's own specification, so the
    ///      splitter never has to tell them apart. It is reporting, so it is an
    ///      event, and an indexer reconciles it against
    ///      {ArgusV4HookedLocker-FeesCollected}.
    event TaxTaken(address indexed currency, uint256 amount, bool exactInput, bool zeroForOne);

    // --------------------------------------------------------------- errors --

    error NotPoolManager();
    error NotPortal();
    error HookAddressNotValid(address self);
    error TaxTooHigh();
    error ZeroAddress();
    error AlreadyBound();
    error NotBound();
    error WrongPool(bytes32 got, bytes32 want);
    error PoolShapeRejected();
    error QuoteAssetNotInPair();

    // ---------------------------------------------------------- constructor --

    constructor(
        address poolManager_,
        address portal_,
        address splitter_,
        address quoteAsset_,
        uint24 poolFee_,
        int24 tickSpacing_,
        uint16 taxBps_
    ) {
        if (
            poolManager_ == address(0) || portal_ == address(0) || splitter_ == address(0)
                || quoteAsset_ == address(0)
        ) revert ZeroAddress();

        // 🔴 THE ADDRESS IS THE AUTHORITY, ASSERTED BY THE HOOK ITSELF. C-5: a
        // hook whose address does not carry EXACTLY these fourteen bits is a
        // hook the PoolManager will silently never call - and the failure lands
        // at `initialize`, not at deploy, which is late and expensive. Refusing
        // to exist is the only safe response, and it turns a mis-mined salt into
        // a reverted launch rather than a pool with no tax.
        if ((uint160(address(this)) & ArgusV4HookFlags.ALL_MASK) != ArgusV4HookFlags.REQUIRED) {
            revert HookAddressNotValid(address(this));
        }

        // Zero is legal and means NO TAX. See {MAX_TAX_BPS}.
        if (taxBps_ > MAX_TAX_BPS) revert TaxTooHigh();

        poolManager = poolManager_;
        portal = portal_;
        splitter = splitter_;
        quoteAsset = quoteAsset_;
        poolFee = poolFee_;
        tickSpacing = tickSpacing_;
        taxBps = taxBps_;
    }

    // -------------------------------------------------------- beforeInitialize --

    /// @notice Bind this hook to the ONE pool it will ever serve. One-shot,
    ///         Portal-only.
    ///
    /// @dev Called by the PoolManager from inside `initialize`, before the pool
    ///      exists. Returning anything other than this selector makes the
    ///      PoolManager revert `InvalidHookResponse`, so the return is load
    ///      bearing rather than decorative.
    ///
    ///      EVERY CHECK HERE IS AGAINST THE KEY THE POOL IS ACTUALLY BEING
    ///      OPENED WITH, not against anything the Portal told us separately. A
    ///      Portal bug that built its key wrong fails here instead of agreeing
    ///      with itself - the same discipline
    ///      {ArgusV4Portal-_verifyPosition} uses and for the same reason.
    function beforeInitialize(address sender, V4PoolKey calldata key, uint160)
        external
        returns (bytes4)
    {
        if (msg.sender != poolManager) revert NotPoolManager();
        if (sender != portal) revert NotPortal();
        if (poolId != bytes32(0)) revert AlreadyBound();

        // The key must name THIS hook. A pool naming a different hook cannot
        // reach this function at all, so this is belt-and-braces against a
        // PoolManager that dispatched wrongly - cheap, once, forever.
        if (key.hooks != address(this)) revert PoolShapeRejected();
        if (key.fee != poolFee || key.tickSpacing != tickSpacing) revert PoolShapeRejected();

        // Exactly one leg is the quote asset. Both-or-neither is refused rather
        // than resolved, because a pool of the quote asset against itself is not
        // a thing this hook has a defined fee currency for.
        bool quoteIs0 = key.currency0 == quoteAsset;
        bool quoteIs1 = key.currency1 == quoteAsset;
        if (quoteIs0 == quoteIs1) revert QuoteAssetNotInPair();

        address token_ = quoteIs0 ? key.currency1 : key.currency0;
        if (token_ == address(0)) revert ZeroAddress();

        // `keccak256(abi.encode(key))` is v4's `PoolId` - `v4-core`'s
        // `PoolId.sol` hashes the five-word struct in place. Derived here from
        // the key the PoolManager handed us, never accepted as an argument.
        bytes32 id = keccak256(abi.encode(key));

        poolId = id;
        token = token_;
        quoteIsToken0 = quoteIs0;
        // The window starts when the pool does, in this same transaction.
        launchedAt = uint40(block.timestamp);

        emit PoolBound(id, token_, quoteIs0);

        return this.beforeInitialize.selector;
    }

    // -------------------------------------------------------------- afterSwap --

    /// @notice Take this launch's tax out of the swap, as a hook delta.
    ///
    /// @dev THE MAPPING FROM `delta` TO "THE UNSPECIFIED LEG" IS v4's, NOT OURS,
    ///      and it is transcribed from `Hooks.afterSwap`:
    ///
    ///        hookDelta = (params.amountSpecified < 0 == params.zeroForOne)
    ///            ? toBalanceDelta(specified, unspecified)
    ///            : toBalanceDelta(unspecified, specified);
    ///
    ///      so `specifiedIsCurrency0` is exactly that comparison, and the
    ///      unspecified leg is the other one. `amountSpecified < 0` is an EXACT
    ///      INPUT (the caller is naming what they give); `> 0` is an EXACT
    ///      OUTPUT. Both are driven, both directions, in `HookedFeeCurrencyTest`.
    ///
    ///      ROUNDING IS DOWN, AND DOWN IS THE TRADER'S FAVOUR. `(magnitude *
    ///      taxBps) / BPS` truncates, so the pool keeps at most `BPS - 1` wei of
    ///      the smallest unit more than the nominal rate would take. A fee of
    ///      zero - reached by a zero rate, or by a swap too small for one unit
    ///      of the fee - returns a ZERO DELTA and takes nothing, rather than
    ///      reverting: refusing dust swaps would be a griefing surface on a
    ///      contract with no way to change its mind.
    ///
    ///      THE CAST CANNOT TRUNCATE, and it is worth saying why rather than
    ///      asserting it in gas. `unspecAmount` is an `int128` that v4 itself
    ///      produced, so `magnitude <= uint128(type(int128).max)`; `taxBps` is at
    ///      most 900 of 10,000, so `fee < magnitude` strictly whenever
    ///      `magnitude > 0`. `int128(uint128(fee))` is therefore always in range,
    ///      and `HookedFeeCalcTest` fuzzes it against the boundary rather than
    ///      taking this paragraph's word for it.
    function afterSwap(
        address sender,
        V4PoolKey calldata key,
        V4SwapParams calldata params,
        int256 delta,
        bytes calldata /* hookData */
    ) external returns (bytes4, int128) {
        if (msg.sender != poolManager) revert NotPoolManager();

        // 🔴 C-8's CLOSURE, AND IT IS ON THE HOT PATH BECAUSE IT HAS TO BE.
        // Anyone may create a pool naming this hook. Without this line such a
        // pool would be served: a stranger's token taxed into this launch's
        // splitter, which would burn it, pay it to this launch's creator, and
        // deposit it into this launch's reward tracker - every one of those a
        // silent accounting poisoning rather than a loud failure. One warm
        // SLOAD and one comparison is the price of the whole class.
        bytes32 want = poolId;
        if (want == bytes32(0)) revert NotBound();
        bytes32 got = keccak256(abi.encode(key));
        if (got != want) revert WrongPool(got, want);

        // THE CREATOR'S TAX PLUS THE OPENING ONE, and the early return is on
        // the TOTAL rather than on `taxBps`. Testing `taxBps == 0` here would
        // leave a zero-tax launch with no anti-snipe at all, which is the launch
        // most worth sniping - nothing else is taking a cut of the bot's entry.
        uint256 rate = taxBps;
        uint256 snipeBps;
        if (sender != portal) {
            snipeBps = _snipeTaxBps();
            rate += snipeBps;
            if (rate > MAX_RATE_BPS) rate = MAX_RATE_BPS;
        }
        if (rate == 0) return (this.afterSwap.selector, 0);

        (address unspecCurrency, uint256 fee) = _feeOn(key, params, delta, rate);
        if (fee == 0) return (this.afterSwap.selector, 0);

        // STRAIGHT TO THE SPLITTER, INSIDE THE SWAP FRAME. There is no custody
        // here between transactions and no sweep to forget to run - the keeper
        // that silently withheld creator fees on the v3 line is the failure this
        // removes. C-19/C-20: this is safe only because the fee is settled in an
        // ERC-20 view, and the splitter has no `receive()` for the quote leg to
        // land in.
        IV4PoolManagerTake(poolManager).take(unspecCurrency, splitter, fee);

        emit TaxTaken(unspecCurrency, fee, params.amountSpecified < 0, params.zeroForOne);
        if (snipeBps != 0) emit SnipeTaxApplied(snipeBps, block.timestamp - launchedAt);

        // A POSITIVE hook delta is the hook saying it is OWED that much.
        // `Hooks.afterSwap` then does `swapDelta = swapDelta - hookDelta`, which
        // reduces the swapper's credit on an exact-input swap and increases
        // their debt on an exact-output one. Both are the intended economics and
        // both are measured.
        return (this.afterSwap.selector, int128(uint128(fee)));
    }

    // ---------------------------------------------------------------- views --

    /// @notice The 14 permission bits this hook's address actually carries.
    /// @dev A view rather than a constant so an outside verifier - and
    ///      {ArgusV4HookedLocker-bindPosition} - can read the DEPLOYED address's
    ///      mask rather than the value this contract claims it wanted. They are
    ///      equal here because the constructor refuses otherwise; the point is
    ///      that the reader does not have to take that on trust.
    function hookFlags() external view returns (uint160) {
        return uint160(address(this)) & ArgusV4HookFlags.ALL_MASK;
    }

    /// @notice The opening tax a swap would pay right now, in bps, on top of
    ///         everything {totalFeeBps} reports. Zero once the window closes.
    ///
    /// @dev EXPOSED FOR THE FRONT END, which has to be able to say "wait N
    ///      seconds" rather than let someone buy into 99% and find out
    ///      afterwards. It answers for an ordinary trader; the Portal's own
    ///      opening buy is exempt and pays none of it.
    function currentSnipeTaxBps() external view returns (uint256) {
        return _snipeTaxBps();
    }

    /// @notice The total fee a trader pays, in bps, INCLUDING the pool's own LP
    ///         fee.
    /// @dev Exists so that "10% maximum total" is a number this contract
    ///      publishes rather than a claim in a document. `poolFee` is in
    ///      hundredths of a bip, so 10,000 there is 100 bps.
    function totalFeeBps() external view returns (uint256) {
        return uint256(poolFee) / 100 + uint256(taxBps);
    }

    // ------------------------------------------------------------- internal --

    /// @notice Which currency this swap's tax lands in, and how much.
    ///
    /// @dev SPLIT OUT PURELY FOR THE STACK - `afterSwap` is at the 0.8.24
    ///      non-via-IR limit with the pool-id check in it, and `via_ir` is OFF
    ///      repo-wide (`foundry.toml`), which is not this branch's to change:
    ///      turning it on would alter the compiled bytecode of every contract in
    ///      `src/`, including the five frozen ones whose deploy PR is open.
    ///      `internal` rather than `private` so a harness can drive the
    ///      arithmetic directly instead of reimplementing it - a test that
    ///      recomputes the function it is testing measures nothing.
    ///
    ///      Returns `(currency, 0)` for a zero fee; the caller treats that as
    ///      "take nothing" rather than reverting. See {afterSwap}.
    /// @dev The opening tax right now, in bps. Zero before the pool is bound and
    ///      zero once the window has passed, which is the overwhelming majority
    ///      of this hook's life.
    ///
    ///      INTEGER SHIFTS, NOT AN EXPONENTIAL. `start >> (elapsed * 14 /
    ///      window)` is the shape Pons' live factory runs, and it is chosen for
    ///      what it cannot do: there is no fixed-point arithmetic to round the
    ///      wrong way, no unbounded loop, and the schedule reaches exactly zero
    ///      rather than approaching it.
    function _snipeTaxBps() private view returns (uint256) {
        uint256 startedAt = launchedAt;
        if (startedAt == 0) return 0;
        uint256 elapsed = block.timestamp - startedAt;
        if (elapsed >= SNIPE_WINDOW) return 0;
        return SNIPE_START_BPS >> ((elapsed * SNIPE_SHIFTS) / SNIPE_WINDOW);
    }

    function _feeOn(V4PoolKey calldata key, V4SwapParams calldata params, int256 delta, uint256 rate)
        internal
        pure
        returns (address unspecCurrency, uint256 fee)
    {
        bool specifiedIsCurrency0 = (params.amountSpecified < 0) == params.zeroForOne;
        unspecCurrency = specifiedIsCurrency0 ? key.currency1 : key.currency0;
        int128 unspecAmount = specifiedIsCurrency0 ? _amount1(delta) : _amount0(delta);

        uint256 magnitude =
            unspecAmount >= 0 ? uint256(uint128(unspecAmount)) : uint256(uint128(-unspecAmount));
        fee = (magnitude * rate) / BPS;
    }

    /// @dev Unpack v4's `BalanceDelta`: two `int128` packed into one `int256`.
    ///      Semantics copied and then verified by execution - every amount these
    ///      decode reconciles against a real balance movement to the wei in
    ///      `HookedFeeCurrencyTest`.
    function _amount0(int256 delta) private pure returns (int128 a0) {
        assembly ("memory-safe") {
            a0 := sar(128, delta)
        }
    }

    function _amount1(int256 delta) private pure returns (int128 a1) {
        assembly ("memory-safe") {
            a1 := signextend(15, delta)
        }
    }
}
