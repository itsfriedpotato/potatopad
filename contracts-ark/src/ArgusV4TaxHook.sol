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
/// @notice The PoolManager's raw storage read, which is how this hook learns the
///         pool's price without an extra dependency.
///
/// @dev 🔴 `extsload` RATHER THAN A `StateView` IMMUTABLE, AND THE REASON IS THE
///      HOOK'S ADDRESS. Every constructor argument enters this contract's
///      creation code, and its creation code decides its CREATE2 address, which
///      must carry the 0x2044 permission mask that is mined off chain. Adding a
///      `stateView` argument would change {ArgusV4HookedPortal-hookInitCodeHash}'s
///      SIGNATURE and therefore what the salt miner has to be told. `extsload`
///      needs nothing the hook does not already hold: `poolManager` is already an
///      immutable here.
///
///      THE SLOT CONSTANT WAS MEASURED, NOT REMEMBERED. `_POOLS_SLOT` is 6 in
///      v4-core's `PoolManager`, and this was checked against Arc mainnet rather
///      than against a memory of the source: on the live JOAN pool
///      (`0x9dda2914…`) `extsload(keccak256(poolId . 6))` decoded to
///      `sqrtPriceX96 170886778678179934567`, `tick -399112`, identical to what
///      `StateView.getSlot0` returned for the same id in the same call batch.
///      `HookedBondTest` re-measures the agreement on every run, because a slot
///      constant that silently moved would make this hook read a zero tick and
///      bond nothing, forever, with no error anywhere.
interface IExtsload {
    /// @dev `0x1e2eaeaf`. Reverts for no input this hook can produce - a slot
    ///      that was never written reads zero rather than failing - which is what
    ///      makes it safe to call from inside `afterSwap`. See the latch there.
    function extsload(bytes32 slot) external view returns (bytes32);
}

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
    ///      is an 11% maximum TOTAL. 🔴 RAISED FROM 900 DELIBERATELY: the
    ///      create screen shows the CREATOR'S OWN CUT, and a ceiling of 900 made
    ///      that number read 9 where the product says 10. The choice was between
    ///      a slider that says 9 and a total that says 11; 10-to-the-creator is
    ///      the one wanted. The pool's 1% is unchanged and is still NOT included
    ///      in this number. A creator who picks
    ///      `taxBps = 0` is charged the 1% LP fee and NO TAX WHATEVER - see §6 of
    ///      the report, which exists because "minimum 1%" reads like "there is
    ///      always at least 1% of tax" and there is not.
    ///
    ///      Enforced in the constructor, so a hook configured above it does not
    ///      exist to be launched against. There is no setter to enforce it in
    ///      twice.
    uint16 public constant MAX_TAX_BPS = 1_000;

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

    /// @notice Where the CREATOR'S tax is delivered, inside the swap frame.
    ///
    /// @dev NOT a mutable recipient and not a registry lookup. A shared hook
    ///      would need `mapping(bytes32 => address)`, a registrar and a rule for
    ///      who that registrar is; Q2.3 measured the lookup costs every trader
    ///      +824 warm and +2,824 cold forever, and Q2.4 measured that an
    ///      unregistered pool naming the shared hook is UNTRADEABLE. An immutable
    ///      recipient has no unregistered state to be in.
    address public immutable splitter;

    /// @notice Where the OPENING tax goes, and it is deliberately NOT the
    ///         splitter.
    ///
    /// @dev 🔴 THE SEPARATION IS THE POINT, AND IT IS A RESTORED DECISION
    ///      RATHER THAN A NEW ONE. Folding the opening tax into the splitter's
    ///      stream cost no immutable and no second transfer, and it was wrong.
    ///      The splitter divides what it holds between four buckets, two of
    ///      which pay out in the launched token, and the dividend bucket pays
    ///      pro rata to whoever holds shares AT THE MOMENT OF THE DEPOSIT.
    ///      `distribute()` is permissionless, so the person who PAID the opening
    ///      tax chooses when it is divided, and a sniper who waits for the window
    ///      to shut, buys the position they wanted anyway, and only THEN cranks
    ///      is the dominant claimant of the dividend they themselves funded.
    ///
    ///      🔴 THE GENERAL RULE, BECAUSE THE DECISION ON ITS OWN CANNOT BE
    ///      CHECKED BY A LATER ROUND AND THE MECHANISM CAN:
    ///
    ///        ROUTING THE OPENING TAX BACK INTO THE LAUNCH IS REFUNDABLE TO THE
    ///        PAYER WHENEVER ANY BUCKET PAYS TOKEN HOLDERS, BECAUSE A SNIPER IS
    ///        A TOKEN HOLDER.
    ///
    ///      That is the whole of it. The size of the refund is the payer's share
    ///      of the holder-paying bucket at the instant of the deposit, and
    ///      `distribute()` being permissionless lets them pick the instant.
    ///
    ///      WHY PONS DOES THIS SAFELY AND WE COULD NOT. Their docs say the snipe
    ///      tax "joins the launch's trading fee and is distributed the same way,
    ///      so the value a sniper gives up flows back to the launch rather than
    ///      out of it". True for them, and safe for them, for a reason that is
    ///      about OUR design and not theirs: PONS HAS NO HOLDER-DIVIDEND BUCKET.
    ///      Their splits are protocol, buyback and creator, none of which a
    ///      sniper can claim against. Ours has {dividendBps}, which pays holders.
    ///      So the citation was sound and the analogy was not, and a future round
    ///      that removes the dividend bucket, or that copies another pad's
    ///      routing, can re-derive whether this applies to them from the rule
    ///      above rather than having to take this comment's word for it.
    ///
    ///      MEASURED, in `AUDIT_TAX_HOOK_ANTISNIPE.md` F-1: 8,989 bps of the tax
    ///      paid came back on an all-dividend `IN_KIND` launch, 2,696 bps at this
    ///      line's default allocation, and `RewardMode.QUOTE` handed back MORE
    ///      quote than the sniped buy had spent, so paying out in cash was not a
    ///      mitigation either.
    ///
    ///      🔴 AND THE TWO CONTROLS, which are what make those numbers a
    ///      measurement rather than a suspicion. They live in
    ///      `test/fork/AuditV4TaxHookAntiSnipe.t.sol` and they are the first
    ///      thing that would go quiet if a later change reopened this:
    ///
    ///        - THE SAME SNIPE WITH THE TAX BURNED RETURNS 0 BPS. Rules out
    ///          "the tax was never taken in the first place".
    ///        - THE SAME LAUNCH CRANKED IMMEDIATELY RETURNS 917 BPS, not 8,989.
    ///          Isolates the mechanism as the payer's freedom to choose the
    ///          block: cranked at once they are diluted by the treasury's own
    ///          in-kind cut, which is ten times their holding.
    ///
    ///      The treasury has no buckets, no claimants and no crank, so THE TAX
    ///      ITSELF cannot flow back to the payer. That is narrower than "the
    ///      payer never sees value again", and the difference was F-6: quote
    ///      donated to the splitter and cranked while the window ran bought at
    ///      the untaxed price, because this contract exempts the splitter's own
    ///      swap. That is closed in
    ///      {ArgusV4HookedSplitter-_net} rather than here, since the splitter is
    ///      cloned and its bytes do not come out of the Portal's EIP-170 budget.
    ///
    ///      Passed through from {ArgusV4HookedPortal-treasury}, which already
    ///      refuses zero, so this is a new argument rather than a new
    ///      configuration surface.
    address public immutable treasury;

    /// @notice Arc's `0x3600` ERC-20 view of USDC - the quote leg.
    /// @dev Passed in rather than hardcoded so the constant lives in one place
    ///      ({ArgusUnits-USDC}) and this contract stays chain-agnostic in shape.
    address public immutable quoteAsset;

    /// @notice The fee tier and spacing this hook's pool must carry.
    uint24 public immutable poolFee;
    int24 public immutable tickSpacing;

    /// @notice The creator's tax, in basis points of the unspecified leg.
    ///         0-900. PERMANENT.
    uint16 public immutable buyTaxBps;

    /// @notice The creator's tax on a SELL, 0-900 bps, separate from the buy.
    ///
    /// @dev 🔴 TWO RATES, AND THE DIRECTION IS READ OFF THE POOL KEY RATHER
    ///      THAN STORED. A swap is a BUY when the currency going IN is the quote
    ///      asset, which this hook already holds as an immutable, so telling the
    ///      two apart costs no extra constructor argument and no storage:
    ///
    ///        isBuy = zeroForOne ? currency0 == quoteAsset
    ///                           : currency1 == quoteAsset
    ///
    ///      Both orientations are covered because `quoteAsset` is compared
    ///      against whichever currency is actually being paid in, rather than
    ///      assuming the token sorts one way. Roughly 40% of live Arc pools sort
    ///      the other way from the rest, so an assumption here would charge the
    ///      sell rate on buys for two pools in five.
    ///
    ///      NEITHER RATE MAY BE RAISED. Both are immutable, for the reason the
    ///      single rate was.
    uint16 public immutable sellTaxBps;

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

    // ------------------------------------------------------- the bond milestone --

    /// @notice The tick at which this launch bonds, in the pool's OWN ordering.
    /// @dev Written once by {bindBond}, from the Portal, in the launch
    ///      transaction. Meaningless until {bondBound}.
    int24 public bondTick;

    /// @notice Whether {bondTick} has been set.
    ///
    /// @dev 🔴 A SEPARATE FLAG, AND NOT AN OPTIMISATION AWAY FROM `bondTick != 0`.
    ///      TICK ZERO IS A LEGAL TICK - it is the price at which one raw unit of
    ///      each currency trades for the other, and a launch can land there. Using
    ///      zero as "unset" would leave exactly those launches unable to bond,
    ///      silently, and the bug would be invisible on every other launch. This
    ///      costs one byte in a slot that has six spare.
    bool public bondBound;

    /// @notice Whether the price has ever reached {bondTick}.
    ///
    /// @dev 🔴 WRITE-ONCE, AND THAT IS THE PRODUCT REQUIREMENT RATHER THAN A
    ///      CONVENIENCE. There is one assignment to this variable in this
    ///      contract, in {afterSwap}, and it writes `true`. No setter, no owner,
    ///      no clear, no upgrade path. A price that falls back below the
    ///      milestone does NOT un-bond the launch: the flag records that the
    ///      price was REACHED, not that it is HELD.
    bool public bonded;

    // ------------------------------------------------------- the snipe window --

    /// @dev How long the opening tax runs. THREE SECONDS, and that number came
    ///      off the chain rather than out of a document: Pons' docs say five,
    ///      their source default is fifteen, and their live factory returns
    ///      three.
    ///
    ///      🔴 ARC DOES NOT PRODUCE A BLOCK EVERY THREE SECONDS AND AN EARLIER
    ///      VERSION OF THIS COMMENT SAID IT DID. Measured over 20,000 real
    ///      blocks ending at 19,594,320: 10,125 seconds, so 0.50625 s per block.
    ///      Two or three blocks share each one-second timestamp. The window is
    ///      therefore about 5.93 BLOCKS, not the "launch block and its immediate
    ///      successor" the old rationale claimed, and anyone retuning
    ///      {SNIPE_WINDOW} off that sentence would have retuned it sixfold wrong.
    ///
    ///      WHAT THE TIERS ACTUALLY BUY, stated in blocks rather than in
    ///      seconds: roughly two blocks at 9,900 bps, then two at 618, then two
    ///      at 19. So the window is a hard wall for about two blocks and a
    ///      formality after that.
    ///
    ///      🔴 THREE SECONDS IS KEPT, KNOWING THAT, AND IT IS A DECISION RATHER
    ///      THAN AN OVERSIGHT. The two blocks the wall covers are the ones a
    ///      sniper actually wants: a bot watching for `Initialize` bids in the
    ///      launch block or the one after it, and by the third it is racing
    ///      ordinary buyers rather than beating them. Widening the window to make
    ///      the later tiers bite would tax early humans who are not bots, which
    ///      costs a launch the buyers it most wants to keep. The client took that
    ///      trade deliberately.
    ///
    ///      WHAT A LATER ROUND NEEDS IN ORDER TO REVISIT IT is above rather than
    ///      in a report: the block time, the sample size and the block it was
    ///      taken at. If Arc's cadence moves, re-derive from those three rather
    ///      than from this paragraph's conclusion.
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
    ///
    ///      IT IS ALSO WHAT KEEPS THE POOL TRADEABLE, WHICH IS STRONGER THAN THE
    ///      CAST ARGUMENT AND WAS MEASURED RATHER THAN ASSUMED. Deleting this
    ///      clamp does not merely overcharge a `taxBps = 900` launch inside the
    ///      window: the hook asks the PoolManager to pay out 10,800 bps of a leg
    ///      that holds 10,000, and the swap reverts `ERC20InsufficientBalance`.
    ///      The mutant is M1 in `tools/audit-antisnipe-mutants.sh`.
    uint256 internal constant MAX_RATE_BPS = 9_900;

    // --------------------------------------------------------------- events --

    event PoolBound(bytes32 indexed poolId, address indexed token, bool quoteIsToken0);


    /// @notice The milestone was reached, on this swap. EMITTED AT MOST ONCE PER
    ///         POOL, EVER - the latch is checked before the emit.
    /// @param tick where the price actually was when it latched, which is at or
    ///        beyond {bondTick} and not necessarily equal to it.
    event Bonded(bytes32 indexed poolId, int24 tick);

    /// @notice Emitted when a swap paid the opening tax on top of the creator's.
    ///
    /// @dev Separate from {TaxTaken} rather than a field on it, because the two
    ///      now report money that went to DIFFERENT ADDRESSES and an indexer that
    ///      summed them would attribute the treasury's opening tax to the
    ///      splitter. `amount` is what reached {treasury}; {TaxTaken}'s is what
    ///      reached {splitter}; they never overlap and they sum to the hook delta.
    event SnipeTaxApplied(uint256 snipeBps, uint256 secondsElapsed, uint256 amount);

    /// @notice One per swap that paid the CREATOR'S tax, reporting what reached
    ///         {splitter} and nothing else.
    ///
    /// @dev A swap inside the opening window on a `taxBps == 0` launch emits no
    ///      `TaxTaken` at all, because the splitter received nothing: the whole
    ///      fee was the opening tax and it went to {treasury}. That is the
    ///      reading an indexer reconciling against
    ///      {ArgusV4HookedLocker-FeesCollected} needs, and the reason the amount
    ///      here is `toSplitter` rather than the hook delta.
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

    /// @dev Both legs were zero. One may be; both may not - a token that taxes
    ///      neither side earns its creator nothing for its whole life and has no
    ///      setter to fix it, so it is refused rather than deployed.
    error ZeroTaxNotAllowed();
    error ZeroAddress();
    error AlreadyBound();
    error NotBound();
    error WrongPool(bytes32 got, bytes32 want);
    error PoolShapeRejected();

    /// @dev {bindBond} was called for a second time. The milestone is fixed in
    ///      the launch transaction and there is no setter afterwards.
    error BondAlreadyBound();
    error QuoteAssetNotInPair();

    // ---------------------------------------------------------- constructor --

    constructor(
        address poolManager_,
        address portal_,
        address splitter_,
        address treasury_,
        address quoteAsset_,
        uint24 poolFee_,
        int24 tickSpacing_,
        uint16 buyTaxBps_,
        uint16 sellTaxBps_
    ) {
        // A ZERO TREASURY IS REFUSED HERE AS WELL AS AT THE PORTAL. The Portal
        // already refuses it, so on the shipped path this is unreachable; it is
        // asserted anyway because a hook deployed by any other route would
        // otherwise `take` the opening tax to address zero, which on an ERC-20
        // is a burn the payer cannot be refunded from and the treasury never
        // receives. Refusing to exist is the same answer the address check gives.
        if (
            poolManager_ == address(0) || portal_ == address(0) || splitter_ == address(0)
                || treasury_ == address(0) || quoteAsset_ == address(0)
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

        // Each leg is capped independently: a 9% buy with a 9% sell is the most
        // this hook will ever charge, and neither can be traded off against the
        // other to exceed it on one side.
        if (buyTaxBps_ > MAX_TAX_BPS || sellTaxBps_ > MAX_TAX_BPS) revert TaxTooHigh();

        // 🔴 ONE LEG MAY BE ZERO. BOTH MAY NOT. A launch with no tax on
        // either side earns its creator nothing for the life of the token and
        // cannot be changed afterwards, so it is refused rather than deployed
        // and regretted. A zero on ONE side stays legal and is a real
        // configuration - a free-to-buy token that charges on the way out is a
        // deliberate shape, not a mistake - so the check is on the SUM.
        if (buyTaxBps_ == 0 && sellTaxBps_ == 0) revert ZeroTaxNotAllowed();

        poolManager = poolManager_;
        portal = portal_;
        splitter = splitter_;
        treasury = treasury_;
        quoteAsset = quoteAsset_;
        poolFee = poolFee_;
        tickSpacing = tickSpacing_;
        buyTaxBps = buyTaxBps_;
        sellTaxBps = sellTaxBps_;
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

    // ------------------------------------------------------------------ bond --

    /// @notice Record the milestone this launch bonds at. One shot, Portal only.
    ///
    /// @dev NOT A CONSTRUCTOR ARGUMENT, AND NOT A `beforeInitialize` ONE EITHER,
    ///      for two different reasons.
    ///
    ///      NOT THE CONSTRUCTOR: every constructor argument enters the creation
    ///      code and therefore the mined CREATE2 address, so the salt miner would
    ///      have to be told a DERIVED `int24` and reproduce
    ///      {ArgusV4Curve-tickForFdv}'s integer arithmetic - `mulDiv`, a floored
    ///      `sqrt`, a shift and an alignment - exactly, off chain, or mine an
    ///      address the launch can never deploy. `HookSaltMinerCrossCheck` exists
    ///      because that class of drift is what actually goes wrong here. This
    ///      way {ArgusV4HookedPortal-hookInitCodeHash} keeps its signature and the
    ///      miner is not touched at all.
    ///
    ///      NOT `beforeInitialize`: that callback's arguments are the
    ///      PoolManager's, not the Portal's, so there is nowhere to put a tick.
    ///      This is a second one-shot bind for the same reason
    ///      {ArgusV4HookedLocker-bindPosition} and
    ///      {ArgusV4HookedSplitter-bindRange} are - the Portal knows something
    ///      after pricing the pool that it could not know before deploying the
    ///      parts.
    ///
    ///      ORDERING IS ENFORCED BY {afterSwap}, NOT HERE. Until this runs,
    ///      `bondBound` is false and the latch is skipped, so a pool that traded
    ///      between `initialize` and this call simply cannot bond in that window.
    ///      Both happen inside {ArgusV4HookedPortal-launch}, so that window does
    ///      not exist on any launch this Portal makes.
    function bindBond(int24 tick) external {
        if (msg.sender != portal) revert NotPortal();
        if (bondBound) revert BondAlreadyBound();
        bondBound = true;
        bondTick = tick;
    }

    // NO EVENT HERE, AND IT IS A CHOICE RATHER THAN AN OMISSION. A `BondBound`
    // log measured 54 bytes, and because the hook's creation code is spliced
    // into `ArgusV4HookedPortal`'s runtime those are 54 bytes of the PORTAL's
    // EIP-170 margin. Nothing needs it: the milestone is a permanent constant
    // readable at `bondTick()` and at word 9 of the Portal's `launches`, and
    // every consumer that would want it - the board, the keeper - already calls
    // `launches` for the hook address in the same batch. {Bonded} is a different
    // case and is kept, because WHEN a launch bonded is an event rather than a
    // constant, and no getter can answer it after the fact.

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
        //
        // BRACED SO THE TWO HASHES DIE HERE. `afterSwap` is at the 0.8.24
        // non-via-IR stack limit and `via_ir` is OFF repo-wide, so the scope is
        // load bearing rather than tidiness: splitting the fee two ways needs
        // the slots these were holding.
        {
            bytes32 want = poolId;
            if (want == bytes32(0)) revert NotBound();
            bytes32 got = keccak256(abi.encode(key));
            if (got != want) revert WrongPool(got, want);
        }

        // 🔴 THE BOND LATCH, AND IT SITS AHEAD OF BOTH EARLY RETURNS ON PURPOSE.
        // Below this, `rate == 0` and `fee == 0` each return early, and a
        // zero-tax launch outside its snipe window takes the first of them on
        // EVERY swap. A latch placed after either would bond only the launches
        // that happened to be charging something on the crossing swap, which is
        // a milestone that depends on the fee schedule rather than on the price.
        //
        // WHY IT IS HERE AT ALL, rather than on a crank: this is the only code
        // in this system that runs on a trade. The Portal has three non-view
        // entry points and none is reachable from a swap; nothing calls the
        // splitter or the locker either, because the tax is a `take` and a
        // transfer rather than a call. So a permissionless `bond()` could only
        // observe the price when somebody chose to look, and a crossing that
        // begins and ends inside one block would be missed by every observer.
        // Here it cannot be missed: the price cannot move without this line
        // running immediately afterwards.
        //
        // THE COST, MEASURED RATHER THAN WAVED AT. `bonded` and `bondBound` pack
        // into the slot already holding `token`, `launchedAt` and
        // `quoteIsToken0`, which `_snipeTaxBps` below already SLOADs on this same
        // call - so the steady state, after bonding, is a warm read and a branch.
        // Before bonding it is that plus one `extsload`, which is a `view` on the
        // canonical PoolManager that cannot revert for an unwritten slot.
        //
        // THE ORIENTATION IS READ FROM THE POOL, NOT ASSUMED. `quoteIsToken0` was
        // learned from the bound key in {beforeInitialize}: when the QUOTE is
        // currency0 the TOKEN is currency1, a higher valuation is a LOWER tick,
        // and the crossing is downward. Roughly two Arc pools in five sort that
        // way, so a hard-coded direction here would bond three-fifths of launches
        // at block one and the other two-fifths never.
        if (bondBound && !bonded) {
            (bool read, int24 nowTick) = _poolTick();
            if (read && (quoteIsToken0 ? nowTick <= bondTick : nowTick >= bondTick)) {
                bonded = true;
                emit Bonded(poolId, nowTick);
            }
        }

        // THE CREATOR'S TAX PLUS THE OPENING ONE, and the early return is on
        // the TOTAL rather than on `taxBps`. Testing `taxBps == 0` here would
        // leave a zero-tax launch with no anti-snipe at all, which is the launch
        // most worth sniping - nothing else is taking a cut of the bot's entry.
        //
        // 🔴 THE SPLITTER IS EXEMPT FROM THE OPENING TAX TOO, AND IT HAS TO BE
        // ONCE THAT TAX STOPS COMING BACK. Its netting swap in `distribute()`
        // is `sender == splitter`, so it was always charged like anyone else -
        // and that was HARMLESS while the fee was `take`n straight back to it,
        // because it measures its output by balance rather than by the delta and
        // the round trip cancelled exactly. Routing the opening share to the
        // treasury breaks that cancellation: a crank inside the window would
        // hand 99% of whatever it was processing to the treasury and deliver a
        // hundredth of it to the buckets. `distribute()` is permissionless, so
        // a stranger could fire one in the launch block and do that on purpose.
        //
        // Measured: without this clause `test_A3` sees the in-window crank
        // deliver 22,172 against the control's 2,217,192, which is the 1% that
        // survived. It is exempt rather than refunded because a refund is the
        // arrangement F-1 was about.
        // 🔴 WHICH LEG THIS SWAP IS, DECIDED BY WHAT IS BEING PAID IN.
        // A buy pays the quote asset in; a sell pays the token in. Reading it
        // off the key rather than from `zeroForOne` alone is what makes this
        // correct in BOTH currency orderings - roughly two Arc pools in five
        // sort the other way, so an assumption here would charge the sell rate
        // on their buys.
        uint256 rate = (
            params.zeroForOne ? key.currency0 == quoteAsset : key.currency1 == quoteAsset
        ) ? buyTaxBps : sellTaxBps;

        uint256 snipeBps;
        if (sender != portal && sender != splitter) {
            snipeBps = _snipeTaxBps();
            // THE CAP IS TAKEN OUT OF THE OPENING TAX, NEVER OUT OF THE
            // CREATOR'S, and it is applied to the SNIPE SHARE BEFORE the two
            // are added rather than to the total afterwards. Both orders give
            // the same numbers - the creator's leg is at most 900 and the
            // ceiling is 9,900, so neither can underflow - and this one holds
            // the identity `rate == creatorLeg + snipeBps` without keeping the
            // creator's leg in a second local. That is not a style choice:
            // `afterSwap` is at the 0.8.24 stack limit, and one more live
            // variable here is a "Stack too deep" that only appears once both
            // legs exist.
            if (rate + snipeBps > MAX_RATE_BPS) snipeBps = MAX_RATE_BPS - rate;
            rate += snipeBps;
        }
        if (rate == 0) return (this.afterSwap.selector, 0);

        (address unspecCurrency, uint256 fee) = _feeOn(key, params, delta, rate);
        if (fee == 0) return (this.afterSwap.selector, 0);

        // 🔴 THE OPENING TAX AND THE CREATOR'S TAX PART COMPANY HERE. See
        // {treasury} for why they must.
        //
        // ROUNDING FAVOURS THE SPLITTER, DELIBERATELY AND IN ONE DIRECTION.
        // The treasury's share is FLOORED and the splitter takes the remainder,
        // so the creator's stream is never a wei short of its exact entitlement
        // and any dust from the division lands with them. Doing it the other way
        // round would let a swap sized to leave a remainder shave the creator's
        // revenue by up to `rate - 1` units, every swap, forever.
        //
        // The division is skipped entirely when the window is shut, which is the
        // overwhelming majority of this hook's life: steady state pays one
        // comparison and is otherwise byte-for-byte the behaviour it had before
        // the opening tax existed.
        // `fee` is REUSED as the splitter's share rather than given a second
        // name, for the stack reason above. After this line it means "what the
        // splitter is owed", and the hook delta is reconstructed from the sum.
        uint256 toTreasury = snipeBps == 0 ? 0 : (fee * snipeBps) / rate;
        fee -= toTreasury;

        // STRAIGHT TO BOTH RECIPIENTS, INSIDE THE SWAP FRAME. There is no
        // custody here between transactions and no sweep to forget to run - the
        // keeper that silently withheld creator fees on the v3 line is the
        // failure this removes.
        //
        // C-19/C-20: this is safe because the fee is settled in an ERC-20 view.
        // An earlier version of this comment added "and the splitter has no
        // `receive()` for the quote leg to land in", which named the wrong
        // contract: {ArgusV4HookedSplitter} HAS one and says it is required,
        // and it is the LOCKERS that deliberately have none. The conclusion was
        // right for the wrong reason. What actually carries it is that
        // `PoolManager.take` moves `0x3600` as an ERC-20 transfer and never as a
        // native send, which C-19 measured, so no recipient's `receive()` is
        // reached either way and neither recipient needs one.
        if (fee != 0) {
            IV4PoolManagerTake(poolManager).take(unspecCurrency, splitter, fee);
            emit TaxTaken(unspecCurrency, fee, params.amountSpecified < 0, params.zeroForOne);
        }
        if (toTreasury != 0) {
            IV4PoolManagerTake(poolManager).take(unspecCurrency, treasury, toTreasury);
            emit SnipeTaxApplied(snipeBps, block.timestamp - launchedAt, toTreasury);
        }

        // A POSITIVE hook delta is the hook saying it is OWED that much.
        // `Hooks.afterSwap` then does `swapDelta = swapDelta - hookDelta`, which
        // reduces the swapper's credit on an exact-input swap and increases
        // their debt on an exact-output one. Both are the intended economics and
        // both are measured.
        //
        // 🔴 THE SUM, NOT THE SPLITTER'S SHARE. The hook has just `take`n twice
        // and the delta it claims must cover BOTH, or the PoolManager's
        // currency-delta accounting closes short by the treasury's share and the
        // whole unlock reverts. `fee + toTreasury` reconstructs the number
        // {_feeOn} returned, which the cap already proved is `< magnitude` and
        // therefore in `int128` range; the split moved money between two
        // recipients and did not change the total.
        return (this.afterSwap.selector, int128(uint128(fee + toTreasury)));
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
    /// @dev Exists so that the ceiling is a number this contract
    ///      publishes rather than a claim in a document. `poolFee` is in
    ///      hundredths of a bip, so 10,000 there is 100 bps.
    function totalFeeBps() external view returns (uint256 onBuy, uint256 onSell) {
        uint256 lp = uint256(poolFee) / 100;
        return (lp + uint256(buyTaxBps), lp + uint256(sellTaxBps));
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
    /// @dev The bound pool's current tick, read straight out of the
    ///      PoolManager's storage.
    ///
    ///      🔴 SLOT 6 AND THE `>> 160` WERE BOTH CHECKED ON CHAIN, on the live
    ///      JOAN pool, against `StateView.getSlot0` for the same pool id in the
    ///      same batch: raw word
    ///      `0x000000002710000000f9e8f80000000000000000000000094387cbcf93b63167`
    ///      gives `sqrtPriceX96 170886778678179934567` in the low 160 bits and
    ///      `tick -399112` in the next 24, and StateView returned exactly those.
    ///      v4 packs `Pool.State.slot0` as
    ///      `lpFee | protocolFee | tick | sqrtPriceX96` from the top down, and
    ///      `_pools` is the sixth storage slot of `PoolManager`.
    ///
    ///      THE SIGN CAST IS THE PART THAT WOULD FAIL SILENTLY. Ticks are `int24`
    ///      and the great majority of real Arc pools sit at LARGE NEGATIVE ticks -
    ///      JOAN is at -399,112 - because an 18-decimal token quoted against a
    ///      6-decimal view is a ratio far below one. Masking to 24 bits and
    ///      casting through `uint24` preserves the two's-complement bits, and
    ///      `int24(uint24(...))` reinterprets rather than clamping. Getting this
    ///      wrong turns -399,112 into 16,378,104 and no launch ever bonds.
    ///      🔴 `try`/`catch`, AND IT IS NOT DEFENSIVE PADDING. This function is
    ///      called from {afterSwap}, which runs INSIDE `PoolManager.swap`, and
    ///      this file's own C-20 note records the rule that governs that frame: a
    ///      revert there does not fail one trade, it makes the pool
    ///      PERMANENTLY UNTRADEABLE. There is no owner, no pause and no upgrade
    ///      to recover it with.
    ///
    ///      `extsload` on the canonical PoolManager will not revert - it reads a
    ///      slot, and an unwritten slot reads zero rather than failing. But "will
    ///      not" is an argument and this is a guarantee: the bond milestone is
    ///      the only thing in this hook that reads ANOTHER contract, so it is the
    ///      only thing that could import someone else's failure into that frame,
    ///      and it is the one piece of this hook whose job is not worth a pool.
    ///
    ///      THE DEGRADED BEHAVIOUR IS THE RIGHT ONE BECAUSE THE LATCH IS
    ///      RETRYABLE. A read that fails means "not bonded on THIS swap", and the
    ///      next swap tries again - the milestone is a condition on the price,
    ///      not an event that is consumed by being missed. So the failure mode
    ///      costs a launch nothing but a delay, and the alternative costs it
    ///      everything.
    function _poolTick() private view returns (bool ok, int24 tick) {
        try IExtsload(poolManager).extsload(keccak256(abi.encodePacked(poolId, uint256(6))))
        returns (bytes32 slot0) {
            // casting to 'int24' is safe: the mask takes exactly the 24 tick bits
            // and the cast reinterprets them as the two's-complement value v4
            // stored.
            // forge-lint: disable-next-line(unsafe-typecast)
            return (true, int24(uint24(uint256(slot0) >> 160)));
        } catch {
            return (false, 0);
        }
    }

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
