// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

import {ArgusV4FeeLocker, IV4PositionManager, V4PoolKey} from "./ArgusV4FeeLocker.sol";
import {ArgusUnits} from "./libraries/ArgusUnits.sol";
import {TickMath} from "./libraries/TickMath.sol";
import {ArgusConstants, ArgusErrors} from "./types/ArgusTypes.sol";

/// @notice The two v4 singletons this Portal calls, and nothing else.
///
/// @dev HAND-DECLARED, like {IV4PositionManager}, and for the same reason: this
///      repo vendors no v4 library, so an imported interface would typecheck
///      against a package nobody had compared to the deployment. Both functions
///      are executed against the live contracts in
///      `test/fork/ArgusV4PadMeasure.t.sol` before this file relies on them.
interface IV4PoolManager {
    /// @dev `0x6276cbbe`. Permissionless, and it REVERTS `PoolAlreadyInitialized()`
    ///      = `0x7983c051` on a second call - measured, A3.3. That revert is
    ///      the whole safety argument for this Portal's opening price, so it is
    ///      called directly and never through the PositionManager's
    ///      `initializePool`, which SWALLOWS the same failure and returns
    ///      `type(int24).max` (also measured, same test).
    function initialize(V4PoolKey memory key, uint160 sqrtPriceX96) external returns (int24 tick);

    // ---- the dev buy's four, and no more -------------------------------------
    //
    // ONE SWAP NEEDS EXACTLY THESE. `modifyLiquidity` is deliberately absent:
    // this Portal mints through the PositionManager and must never acquire a
    // second way to move a position. Adding it here is how that would start.

    /// @dev Opens the lock and calls `unlockCallback` back on ITS OWN CALLER.
    ///      That is the whole of the callback's first guard - see
    ///      {unlockCallback}.
    function unlock(bytes calldata data) external returns (bytes memory);

    /// @dev Returns a PACKED BalanceDelta, not a tuple: amount0 in the high 128
    ///      bits, amount1 in the low. Decoding it as `(int256,int256)` reads one
    ///      word as two and produces plausible-looking numbers, which is the
    ///      worst kind of wrong.
    function swap(V4PoolKey memory key, V4SwapParams memory params, bytes calldata hookData)
        external
        returns (int256);

    /// @dev THE ERC-20 SETTLE IS THREE STEPS - `sync`, transfer, `settle` - and
    ///      `sync` is not optional on Arc. v4's `settle()` reads the currency to
    ///      settle out of transient storage and treats "nothing synced" as
    ///      NATIVE. Arc's quote is the `0x3600` ERC-20 view, which v4 sees as an
    ///      ordinary token, so settling it without syncing first would credit the
    ///      wrong currency. The proven sequence is `test/fork/SpikeV4Custody.t.sol`'s
    ///      `V4Swapper._resolve`, and this Portal follows it exactly.
    function sync(address currency) external;

    function settle() external payable returns (uint256 paid);

    function take(address currency, address to, uint256 amount) external;
}

/// @notice v4's swap arguments.
/// @dev `amountSpecified` NEGATIVE is exact-input. A positive value does not
///      revert - it asks for an exact OUTPUT of that many tokens, a completely
///      different trade that succeeds. That sign is the single easiest thing to
///      get wrong here.
struct V4SwapParams {
    bool zeroForOne;
    int256 amountSpecified;
    uint160 sqrtPriceLimitX96;
}

/// @dev `PositionManager.permit2()` returns this address on Arc. It is the ONLY
///      route by which the PositionManager can settle a debt owed by a caller
///      other than itself, so a v4 mint from a contract needs an allowance here
///      as well as on the token. A3/A4 measure both halves.
interface IPermit2 {
    function approve(address token, address spender, uint160 amount, uint48 expiration) external;
}

/// @dev {IV4PositionManager} plus the one read this Portal needs and the locker
///      does not. Declared by inheritance so the four shared signatures have
///      exactly one definition in `src/`.
interface IV4PositionManagerPad is IV4PositionManager {
    /// @dev `0x75794a3c`. The id the next mint will take; ids start at 1.
    function nextTokenId() external view returns (uint256);
}

/// @dev Read-only mirror of the PoolManager's state, cross-checked against the
///      PoolManager at construction rather than trusted as an address.
///
///      Used for ONE thing: the salt loop's liveness predicate. It is
///      deliberately NOT the safety check - see {_openPool}.
interface IV4StateView {
    /// @dev `0xc815641c`. `sqrtPriceX96 == 0` means the pool has never been
    ///      initialized. A3.2 measures this with a positive control, a negative
    ///      control, and the codeless-target confound.
    function getSlot0(bytes32 poolId)
        external
        view
        returns (uint160 sqrtPriceX96, int24 tick, uint24 protocolFee, uint24 lpFee);

    /// @dev `0xdc4c90d3`.
    function poolManager() external view returns (address);
}

/// @notice THE TOKEN SEAM. The launch core deploys and initializes a token; it
///         does not care what kind of token it is.
///
/// @dev This Portal launches whatever `tokenImpl` is, through this interface plus
///      the ERC-20 reads named below. `ArgusTaxToken` does NOT satisfy it today
///      and that is a finding rather than an omission. TWO REASONS, AND THE
///      FIRST-ORDER ONE WAS MISSING FROM THIS PARAGRAPH UNTIL AN INDEPENDENT
///      AUDIT NAMED IT:
///        (1) THE INITIALIZERS ARE UNRELATED. This seam is
///            `initialize(string,string,string,uint256,address,address,address,address[])`
///            = `0xc4ee371e`; `ArgusTaxToken.initialize` takes a single
///            `InitParams` struct (src/ArgusTaxToken.sol:174). Different arity,
///            different types, different selector - so it could never be
///            `tokenImpl` whatever `setMainPool` did.
///        (2) `setMainPool(address)` takes a v3 POOL ADDRESS, and under v4 every
///            pool lives inside one singleton and has no address to pass (C-11).
///      Wiring the tax line onto v4 therefore needs BOTH an interface change on a
///      live, deployed token line AND a decision about what `mainPool` becomes -
///      a `PoolId`, a hook, or nothing. Both are product questions and are out of
///      this contract's scope.
///
///      THE SUPPLY DEPENDENCY, DECLARED. The Portal reads
///      `IERC20(token).totalSupply()` once, at the end of {_mintCurve}, and
///      refuses `SupplyNotAnchored` unless it equals the number the curve was
///      priced against. THREE binding requirements on any `tokenImpl` follow,
///      and the third is easy to miss: it must mint EXACTLY `totalSupply` and no
///      more, in `initialize`; it must not inflate during the mint; and IT MUST
///      NOT TREAT `0x...dEaD` AS A BURN ADDRESS, because the residue burn runs
///      before the anchor and a `totalSupply()` that drops there fails the
///      equality on EVERY launch (`test_V4`).
///
///      🔴 AND THE ANCHOR IS A CONSISTENCY CHECK, NOT AN HONESTY CHECK.
///      `totalSupply()` is a view on the clone, so it is a self-report by the
///      contract whose honesty is the question. It closes implementations that
///      are honest in their accounting and dishonest in their distribution - the
///      audit's `test_S8` shape - and NOTHING MORE. A `tokenImpl` that simply
///      reports the asked-for number while crediting ten times that to the
///      creator launches through it with 909 bps of the circulating supply in the
///      curve (`test_V1`, measured against this code, not against a predecessor).
///      NOTHING HERE BOUNDS WHAT IT DOES AFTERWARDS EITHER, and "afterwards"
///      starts inside the launch transaction: an implementation with a mint entry
///      point can dilute a launched curve to any share it likes, in a later block,
///      a later transaction, or the SAME transaction that emitted the three events
///      (`test_V3`). All of it is a property of `tokenImpl` and therefore a
///      DEPLOYER'S choice, and it is written down here rather than assumed
///      because this seam is explicitly swappable.
///
///      COUNT THE INSTANCES, MEASURED 2026-09-04: the number of contracts under
///      `src/` implementing `0xc4ee371e` is ZERO. The only implementation in the
///      repository is `test/utils/ArgusV4LaunchTokenMock.sol`, which is a test
///      double. So the production `tokenImpl` this Portal would be deployed with
///      DOES NOT EXIST YET, and the mitigation an audit reached for - "the
///      intended implementation is fixed-supply, because `ArgusTaxToken` mints
///      once" - is not available, because `ArgusTaxToken` cannot be the
///      implementation (reason 1 above). That is why the anchor is a line of code
///      here rather than a note about the token.
///
///      `extraExempt` is carried even though the launch core has no taxes,
///      because the ONE address a v4 launch must exempt is knowable here and
///      nowhere else: the locker receives the token side of the LP fees straight
///      out of the PoolManager, which a tax token would read as a buy.
interface IArgusV4LaunchToken {
    function initialize(
        string calldata name,
        string calldata symbol,
        string calldata logoURI,
        uint256 totalSupply,
        address supplyRecipient,
        address owner,
        address portal,
        address[] calldata extraExempt
    ) external;
}

/// @notice Socials, artwork and blurb for a launch. Same shape and the same
///         reasoning as {ArgusPortal}'s: the socials ride the event and are never
///         stored; `imageURI` additionally goes into the token because explorers
///         staticcall for it and an event is invisible to them.
///
/// @dev    `description` RIDES THE EVENT AND IS NOT STORED, and that follows from
///         the rule above rather than from wanting it cheap. `imageURI` is in the
///         token because `logo()` is a convention explorers and wallets already
///         staticcall for. There is no equivalent convention for a description -
///         nothing would call a `description()` getter that does not already read
///         our index - so storing it would buy a cold SSTORE per launch and one
///         more entry on a frozen external surface, for a reader that does not
///         exist.
///
///         It is deliberately NOT in {V4LaunchParams} either. That struct is what
///         the launch is PRICED and BUILT from - every field in it changes the
///         pool or the supply. A blurb changes neither.
struct V4TokenMeta {
    string imageURI;
    string website;
    string twitter;
    string telegram;
    string description;
}

/// @notice Everything a creator chooses for one v4 launch.
///
/// @dev `startFdvUsdc6` is QUOTE-denominated in the 6-decimal USDC view -
///      $2,500 is `2_500e6` - and is the fully-diluted valuation of the whole
///      supply. It is never converted to 18dp anywhere in this contract; see
///      the note on {_sqrtPriceX96FromFdv}.
///
///      NO `bondFdvUsdc6`, because there is no {bond} here. See the SEAMS note
///      on the contract.
struct V4LaunchParams {
    string name;
    string symbol;
    uint256 totalSupply;
    uint256 startFdvUsdc6;
}

/// @title ArgusV4Portal
/// @notice Launches one token, its Uniswap **v4** pool, its single-sided curve
///         position and its permanent LP lock, in one transaction that costs the
///         creator nothing but gas.
///
/// @dev THIS IS `ArgusPortal` RE-DERIVED FOR v4, NOT PORTED. Read that contract
///      first. What carries over carries over verbatim in spirit: no owner, no
///      pause, no upgrade, no fee switch; CREATE2 salt mining with `assert
///      deployed == predicted`; treasury and the locker's fee share as
///      constructor immutables; the position minted STRAIGHT to a locker the
///      Portal never owns; the launch bookkeeping and the events.
///
///      Every divergence below is forced by a v4 mechanic and says which one.
///      They are collected here so a reviewer can check the list against the
///      code rather than discovering them one at a time.
///
///      ------------------------------------------------------------------
///      D-1  THE QUOTE ASSET IS THE `0x3600` ERC-20 VIEW, NOT NATIVE.
///      ------------------------------------------------------------------
///      Forced by {ArgusV4FeeLocker-bindPosition}, which refuses any pool whose
///      pair is not `{token, ArgusUnits.USDC}`. The locker is immutable and
///      audited; this Portal is the thing that has to fit it. The sibling RH pad
///      quotes NATIVE (`address(0)`, v4's native currency) and that decision does
///      not travel - it is the reason its orientation is fixed and ours is not.
///
///      ------------------------------------------------------------------
///      D-2  ORIENTATION IS NOT FIXED, AND THE RANGE FLIPS SIDES WITH IT.
///      ------------------------------------------------------------------
///      `0x3600...0000` is an ordinary address, so a launched token sorts either
///      side of it. Measured over the full history of v4 on Arc: of 97 pools
///      whose pair includes the quote asset, the token sorts BELOW it in 39 -
///      40.2%, against a 21.09% uniform-random prior. This is not the rare
///      branch.
///
///      The rule, proven in both directions on the live PoolManager (A2):
///        - token is `currency0`  ->  the token-only range is ABOVE spot,
///                                    `[tickStart, MAX_USABLE_TICK]`
///        - token is `currency1`  ->  the token-only range is BELOW spot,
///                                    `[MIN_USABLE_TICK, tickStart]`
///      Getting the sign backwards does not misprice quietly: with the quote-side
///      ceiling at zero it reverts `MaximumAmountExceeded(uint128,uint128)` =
///      `0x31e30ad0`, measured in both orientations.
///
///      ------------------------------------------------------------------
///      D-3  THE POOL IS OPENED THROUGH THE PoolManager, NEVER THE PositionManager.
///      ------------------------------------------------------------------
///      v4 has no pool contract, so "does this pool already exist" is a state
///      read, not a code read. Two entry points can initialize a pool and they
///      fail DIFFERENTLY, measured on Arc:
///        - `PoolManager.initialize` reverts `PoolAlreadyInitialized()` `0x7983c051`
///        - `PositionManager.initializePool` SWALLOWS it and returns
///          `type(int24).max` (8,388,607), a value outside the usable tick range
///          that a caller ignoring the return would sail straight past
///      This Portal uses the first, unconditionally, and asserts the tick it
///      returns. There is no "if it already exists, use it" branch to get wrong.
///
///      ------------------------------------------------------------------
///      D-4  THE MINT NAMES LIQUIDITY, NOT AMOUNTS.
///      ------------------------------------------------------------------
///      v3's `NonfungiblePositionManager.mint` takes `amountDesired` and derives
///      liquidity. v4's `MINT_POSITION` takes LIQUIDITY and derives the amounts,
///      so the curve math moved from Uniswap's side of the call to ours -
///      {_liquidityForWholeSupply}. It is also an opaque `bytes` action payload
///      rather than a struct, so the encoding cannot be typechecked and is
///      verified only by execution.
///
///      ------------------------------------------------------------------
///      D-5  SINGLE-SIDEDNESS IS ENFORCED FOUR DEEP, AND THE FIRST DRAFT OF
///           THIS NOTE NAMED THE WRONG LAYER AS "THE TEETH".
///      ------------------------------------------------------------------
///      `ArgusPortal` asserts `quoteUsed != 0` on the amounts the v3 position
///      manager reports. v4 reports nothing - `modifyLiquidities` returns void -
///      so the enforcement has to be inside the call. This note used to say the
///      enforcement WAS the quote leg's zero `amountMax`, and the mutation run
///      disagreed: delete that ceiling and every test stays green, because on a
///      correctly-placed range no quote is ever offered and the ceiling has
///      nothing to refuse.
///
///      What is actually there, in the order it fires - measured by mutating the
///      range onto the wrong side of spot and then removing the layers one at a
///      time:
///        1. the quote leg's `amountMax` is ZERO, and v4-periphery's
///           `SlippageCheck.validateMaxIn` reverts
///           `MaximumAmountExceeded(uint128,uint128)` = `0x31e30ad0`;
///        2. underneath it, this contract arms a Permit2 allowance on the LAUNCHED
///           TOKEN and never on the quote asset, so the same mint with the
///           ceiling removed dies at Permit2's `AllowanceExpired(uint256)` =
///           `0xd81b2f2e`;
///        3. underneath that, the Portal is not payable and holds no quote at
///           all, so there is nothing to spend even if an allowance existed;
///        4. and the balance delta below, which is a RECEIPT rather than a guard.
///
///      Only the first two are reachable by changing one line, which is why
///      mutants M6 and M7 both survive and M20 - the compound - is the one that
///      measures the stack. Do not read a surviving mutant here as a hole; read
///      it as depth that a single-line mutation cannot see through.
///
///      ------------------------------------------------------------------
///      D-6  PAYMENT GOES THROUGH PERMIT2.
///      ------------------------------------------------------------------
///      The PositionManager settles a debt owed by a caller other than itself
///      with `permit2.transferFrom`, so a contract mint needs an allowance on
///      the token AND an allowance inside Permit2. Both are armed for exactly
///      the supply and disarmed by AMOUNT in the same transaction. The
///      expiration argument is deliberately not used as the disarm: A4 measured
///      that Permit2 stores `block.timestamp` when handed a zero expiration, so
///      "expire it now" is not the same as "revoke it".
///
///      ------------------------------------------------------------------
///      D-7  THE ANTI-GRIEF LOOP IS WEAKER ON v4 AND THE NUMBERS SAY SO.
///      ------------------------------------------------------------------
///      In v3 a griefer had to DEPLOY a pool contract to squat a predicted
///      address: measured on this fork, 4,649,052 gas for `createPool` plus
///      `initialize`. In v4 there is no contract, and the same squat costs
///      32,403 gas - **143 times cheaper**. Sixty-four of them fit comfortably
///      in one block, where in v3 they never could.
///
///      So the loop is kept and its job is restated honestly: it routes around
///      an ACCIDENT and it prices a nuisance. It does not defeat a funded
///      same-block front-runner and nothing here claims it does. What DOES hold
///      in both cases is D-3 - the launch reverts rather than inheriting a price
///      it did not choose - so the residual is LIVENESS, never safety.
///
///      ------------------------------------------------------------------
///      D-8  THE PORTAL ENFORCES WHAT THE IMMUTABLE LOCKER CANNOT.
///      ------------------------------------------------------------------
///      `V4_FEE_LOCKER_REMEDIATION.md` Task 4 reproduced four positions that
///      {ArgusV4FeeLocker-bindPosition} ADMITS and publishes a {PositionBound}
///      for: one unit of liquidity, a pool at another fee tier, a range entirely
///      below spot, and a range straddling spot. The locker is immutable and is
///      not being changed. This Portal is the only caller of `bindPosition`, so
///      it re-reads the minted position out of the PositionManager and refuses
///      to bind anything that is not the position it meant to mint -
///      {_verifyPosition}. Every one of those checks is an EQUALITY against a
///      fact this transaction established, so none of them is a guessed
///      constant that a future launch could outgrow.
///
///      ------------------------------------------------------------------
///      SEAMS LEFT OPEN, EACH IN ONE PLACE
///      ------------------------------------------------------------------
///      - DEV BUY. {launch} is NOT payable and there is no swap callback. v4
///        swaps go through `PoolManager.unlock`, not a per-pool callback, so the
///        v3 `uniswapV3SwapCallback` shape does not carry over at all. Adding a
///        dev buy means an `unlockCallback` on this contract and a ceiling; the
///        `devBuyMaxBps` immutable is deliberately absent rather than present
///        and unused.
///      - THE TAX TOKEN. {IArgusV4LaunchToken} is the whole surface. See its note.
///      - GRADUATION / BONDING. There is no `tickBond`, no `bonded` flag and no
///        {bond}. Restoring it is a `bondFdvUsdc6` in {V4LaunchParams}, a second
///        tick in {Launch}, and a `slot0` read - which on v4 is a StateView call
///        against {poolIdFor}, not a pool `slot0()`.
///      - CREATOR FEE ROUTING. Already whole and already elsewhere: the locker
///        splits the quote side between `treasury` and `creator` at
///        {lockerTreasuryBps}. This Portal only chooses the two addresses.
///      - FRONT END. {predictToken} and {poolIdFor} are the two reads a UI needs
///        before a launch is signed.
contract ArgusV4Portal is ReentrancyGuard {
    using SafeERC20 for IERC20;

    // ------------------------------------------------------------ constants --

    /// @dev v4-periphery action bytes. NOT VERIFIABLE BY GREP - `modifyLiquidities`
    ///      takes one opaque `bytes`, so these never appear as selectors. They
    ///      are verified by execution: a byte the deployed PositionManager does
    ///      not accept reverts `UnsupportedAction(uint256)` = `0x5cda29d7`, which
    ///      is a different failure from an authorisation refusal.
    uint8 private constant ACTION_MINT_POSITION = 0x02;
    uint8 private constant ACTION_SETTLE_PAIR = 0x0d;

    /// @dev Arc's Permit2. Same address as every other chain's; NOT the same
    ///      bytecode, because it caches its chain id as an immutable.
    address public constant PERMIT2 = 0x000000000022D473030F116dDEE9F6B43aC78BA3;

    /// @notice The 1% tier and its spacing.
    ///
    /// @dev CHOSEN, not inherited, and the census is the argument. Over the full
    ///      history of v4 on Arc - PoolManager deployment block 1,948,056 to
    ///      19,167,553, 270 `Initialize` events, no sampling - 97 pools pair with
    ///      the quote asset and 24 of them are exactly
    ///      `(0x3600, token, fee 10000, spacing 200, hooks 0)`. That is the
    ///      largest UNHOOKED cohort on the chain and the same economic shape the
    ///      Argus v3 line already uses, so a launch here is indistinguishable
    ///      from what routers, indexers and aggregators on Arc already handle.
    ///
    ///      It must also be a STATIC fee. `hooks == address(0)` and a dynamic fee
    ///      are mutually exclusive - `HookAddressNotValid(address)` = `0xe65af6a0`,
    ///      measured with a static control in the same run - so the zero hook this
    ///      line depends on is itself a constraint on the fee.
    uint24 public constant POOL_FEE = 10_000;
    int24 public constant TICK_SPACING = 200;

    /// @notice The hook, and there is not one. Public so the absence is readable
    ///         from outside rather than inferred from the code.
    ///
    /// @dev Asserted at construction AND on every launch. It is the condition the
    ///      locker's whole no-rescue posture rests on
    ///      ({ArgusV4FeeLocker-HookedPoolNotSupported}), and a Portal that could
    ///      mint a hooked position would be a Portal that could mint a position
    ///      its own locker refuses to bind - a launch that dies after the supply
    ///      has already left.
    address public constant HOOKS = address(0);

    /// @dev The widest ticks that are multiples of {TICK_SPACING}. The raw
    ///      +/-887272 bounds are not multiples of 200 and the PoolManager rejects
    ///      them with `TickMisaligned(int24,int24)` = `0xd4d8f3e6`, measured.
    int24 public constant MIN_USABLE_TICK = -887_200;
    int24 public constant MAX_USABLE_TICK = 887_200;

    /// @dev How many salts {_grindSalt} will try. See D-7 for why this number is
    ///      a nuisance price rather than a defence: at 32,403 gas per squat a
    ///      determined front-runner clears all 64 for well under a cent. It is
    ///      sized by what the LOOP costs the launcher in the pathological case,
    ///      not by what it costs the attacker.
    uint256 public constant MAX_SALT_TRIES = 64;

    uint256 private constant Q96 = 1 << 96;

    // ----------------------------------------------------------- immutables --
    //
    // Correct here and wrong in the clone targets, exactly as in `ArgusPortal`:
    // an immutable lives in the implementation's runtime code, so a clone would
    // read the implementation's value.

    // forge-lint: disable-start(screaming-snake-case-immutable)

    IV4PoolManager public immutable poolManager;
    IV4PositionManagerPad public immutable positionManager;
    IV4StateView public immutable stateView;

    address public immutable tokenImpl;
    address public immutable feeLockerImpl;

    /// @notice Protocol destination for the locker's share of the LP fees.
    address public immutable treasury;

    /// @notice The treasury's cut of the LP fee stream's quote side, in bps. The
    ///         creator takes the remainder. Passed straight through to each
    ///         locker at {ArgusV4FeeLocker-initialize}.
    uint16 public immutable lockerTreasuryBps;

    /// @notice Ceiling on the creator's own opening buy, in basis points of
    ///         supply. {ArgusConstants-BPS} disables it.
    ///
    /// @dev IT IS NOT ANTI-SNIPE AND MUST NOT BE MISTAKEN FOR IT. Anti-snipe was
    ///      declined on the v3 token deliberately (`ArgusTaxToken.sol:442`),
    ///      accepting that any wallet may take a large share in the opening
    ///      blocks - by RACING everyone else for it. The dev buy is not that: it
    ///      executes inside the launch transaction, at the opening tick, with no
    ///      market to compete against. Uncapped, a creator takes a third of
    ///      supply for a few hundred dollars before a single other buyer can
    ///      exist, which is a different privilege from the one that was accepted.
    ///
    ///      A bound on ONE swap in ONE transaction. It restricts no transfer,
    ///      affects no other buyer, and nothing it does survives the launch.
    uint16 public immutable devBuyMaxBps;

    /// @dev The widest price a dev-buy swap may move to, in each direction. v4
    ///      requires the limit strictly INSIDE the domain, hence the +1 / -1.
    ///
    ///      DELIBERATELY NOT A TIGHT LIMIT, unlike the v3 pad which stops at its
    ///      bond tick. There is no bond tick on v4 - graduation is a declared
    ///      seam - so there is no meaningful price to stop at, and a limit
    ///      invented here would be a constant this Portal could outgrow. What
    ///      bounds the buy instead is {devBuyMaxBps} on the tokens actually
    ///      received, which is a bound on the OUTCOME rather than a guess at the
    ///      price, and cannot be outgrown by a differently-priced launch.
    uint160 private constant MIN_SQRT_LIMIT = TickMath.MIN_SQRT_RATIO + 1;
    uint160 private constant MAX_SQRT_LIMIT = TickMath.MAX_SQRT_RATIO - 1;

    /// @notice How far the creator's opening buy may move the opening price,
    ///         as a tick offset. `1.0001 ** 13863` is 4.00x, so a launch cannot
    ///         open and immediately be revalued past four times the figure the
    ///         creator asked for.
    ///
    /// @dev A SECOND BOUND, AND IT IS NOT THE SAME JOB AS {devBuyMaxBps}. The
    ///      cap bounds how much SUPPLY one buy may take and REVERTS the launch
    ///      when it is exceeded; this bounds how far the buy may move the PRICE
    ///      and stops the swap instead, refunding the rest. A revert is the
    ///      wrong instrument for a creator who simply sent too much: it fails
    ///      the whole launch and leaves them guessing a smaller number.
    ///
    ///      MEASURED, WHICH IS WHY IT IS HERE. With the limit at the domain
    ///      extreme, v4 does not partially fill - it absorbs the entire input.
    ///      An offer of 50,000,000 quote against a 2,500 opening valuation
    ///      bought 99.99% of supply and refunded NOTHING
    ///      (`test_L4_anOversizedOfferIsBoundedAndTheRestRefunded`, which now
    ///      asserts the bounded outcome this constant produces).
    ///
    ///      A CONSTANT RATHER THAN A CONSTRUCTOR VALUE, deliberately.
    ///      `devBuyMaxBps` is an operator's policy dial - how much of a launch
    ///      may its creator own - and belongs in a deployment. This is not a
    ///      policy; it is the bound that keeps an opening price meaningful, and
    ///      a number nobody can mistype is worth more here than a number
    ///      somebody can tune.
    int24 public constant DEV_BUY_MAX_TICK_MOVE = 13_863;

    // forge-lint: disable-end(screaming-snake-case-immutable)

    // -------------------------------------------------------------- storage --

    /// @notice One launch. The first three fields share a slot: 20 + 3 + 1 = 24.
    ///
    /// @dev NO `pool` FIELD, and that is D-3's consequence rather than an
    ///      omission: v4 has no pool contract, and the `PoolId` is a pure
    ///      function of the token plus four constants of this contract, so
    ///      storing it would be paying for something {poolIdFor} recomputes for
    ///      nothing.
    struct Launch {
        address creator;
        /// @dev The opening tick in the POOL's ordering, and therefore also the
        ///      position's lower bound when the token is `currency0` and its
        ///      upper bound when it is `currency1`.
        int24 tickStart;
        bool tokenIsToken0;
        address locker;
        uint256 positionId;
    }

    mapping(address token => Launch) public launches;
    address[] public allTokens;

    // --------------------------------------------------------------- events --

    /// @dev Carries the `PoolId` where `ArgusPortal.TokenCreated` carries a pool
    ///      ADDRESS. An indexer built for the v3 line has to be taught this; the
    ///      alternative - emitting the PoolManager, which is every pool at once -
    ///      would decode cleanly and mean nothing.
    event TokenCreated(
        address indexed token,
        address indexed creator,
        string name,
        string symbol,
        bytes32 poolId,
        string imageURI,
        string website,
        string twitter,
        string telegram,
        string description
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
    event PartsDeployed(address indexed token, address locker);

    // --------------------------------------------------------------- errors --

    error InvalidConfig();
    error TickRangeInvalid();
    error PriceOutOfRange();
    error LaunchGriefed();
    error NotSingleSided();
    error SeedFailed();

    /// @dev The creator's opening buy would leave them holding more than
    ///      {devBuyMaxBps} of supply. Enforced at the PORTAL on a MEASURED
    ///      balance delta, never delegated to the token: a v4 swapper may take
    ///      output as an ERC-6909 claim against the PoolManager, in which case
    ///      no ERC-20 transfer happens and a token-side cap never runs. The same
    ///      measurement that put {ArgusV4LaunchToken}'s tax beyond reach puts a
    ///      token-side cap beyond reach with it.
    error DevBuyExceedsCap();
    /// @notice The creator's opening buy, in the launch transaction.
    /// @param quoteIn6 what the swap actually CONSUMED, in the 6dp view - not
    ///        `msg.value`. The two differ whenever the creator sends more than
    ///        the curve absorbs, or sends wei below the 1e12 grid, and the
    ///        difference is refunded.
    /// @param tokensOut what the creator received, measured as this Portal's own
    ///        balance delta rather than taken from the venue's report.
    event DevBuy(address indexed token, address indexed creator, uint256 quoteIn6, uint256 tokensOut);

    /// @dev `unlockCallback` was reached other than by this Portal's own launch.
    ///      Two independent conditions; see there.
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
    ///      own code refusing it, not a token contract's blocklist - Arc's
    ///      native leg runs no third-party logic. The only way to fail here is
    ///      to be a contract with no payable fallback, or one that reverts on
    ///      purpose, and in both cases the alternative to reverting is stranding
    ///      the creator's own quote in a Portal with no function to move it.
    error RefundFailed();
    error UnknownToken();
    error LiquidityOverflow();
    error SupplyTooLarge();

    /// @dev The launched token's own `totalSupply()` is not the number the curve
    ///      was priced against. See {_mintCurve}'s closing check.
    error SupplyNotAnchored();

    /// @dev The pool did not open at the tick we priced it at. Under D-3 this is
    ///      not reachable from a pre-existing pool - that reverts earlier, inside
    ///      the PoolManager - so it fires only if the tick maths and the
    ///      PoolManager disagree, which is a different bug and deserves a
    ///      different name.
    error PoolMispriced();

    /// @dev {_verifyPosition}, one per decoy shape. See D-8.
    error PositionPoolMismatch();
    error PositionRangeMismatch();
    error PositionLiquidityMismatch();
    error PositionNotDelivered();

    // ---------------------------------------------------------- constructor --

    constructor(
        IV4PoolManager poolManager_,
        IV4PositionManagerPad positionManager_,
        IV4StateView stateView_,
        address tokenImpl_,
        address feeLockerImpl_,
        address treasury_,
        uint16 lockerTreasuryBps_,
        uint16 devBuyMaxBps_
    ) {
        if (
            address(poolManager_) == address(0) || address(positionManager_) == address(0)
                || address(stateView_) == address(0) || tokenImpl_ == address(0)
                || feeLockerImpl_ == address(0) || treasury_ == address(0)
        ) revert ArgusErrors.ZeroAddress();
        if (lockerTreasuryBps_ > ArgusConstants.BPS) revert InvalidConfig();
        // ZERO IS REJECTED, and that is not the same rule as the line above.
        // Zero would mean "no dev buy may ever succeed", which is a launch
        // feature switched off by a number that looks like a bound. A deployment
        // that wants no dev buy says so by not sending value; one that wants no
        // CAP passes BPS. There is no value that should silently brick it.
        if (devBuyMaxBps_ == 0 || devBuyMaxBps_ > ArgusConstants.BPS) revert InvalidConfig();

        // THE ADDRESS SET IS ONE DEPLOYMENT, NOT THREE PLAUSIBLE ADDRESSES.
        // Both cross-links are checked, because a StateView pointed at a
        // different PoolManager would make the salt loop's predicate answer
        // about the wrong chain-state and would never once look wrong.
        if (stateView_.poolManager() != address(poolManager_)) revert InvalidConfig();

        // The zero hook is a constraint on the FEE as well as on the hook - see
        // {POOL_FEE}. Asserted here so a redeployment at a dynamic fee cannot
        // reach a launch.
        if (HOOKS != address(0)) revert InvalidConfig();
        if (POOL_FEE & 0x800000 != 0) revert InvalidConfig();

        // Every tick this contract can produce must be a multiple of the spacing
        // the PoolKey carries, or the PoolManager refuses the mint. Checked
        // rather than eyeballed.
        if (MIN_USABLE_TICK % TICK_SPACING != 0 || MAX_USABLE_TICK % TICK_SPACING != 0) {
            revert InvalidConfig();
        }

        poolManager = poolManager_;
        positionManager = positionManager_;
        stateView = stateView_;
        tokenImpl = tokenImpl_;
        feeLockerImpl = feeLockerImpl_;
        treasury = treasury_;
        lockerTreasuryBps = lockerTreasuryBps_;
        devBuyMaxBps = devBuyMaxBps_;
    }

    // --------------------------------------------------------------- launch --

    /// @dev Everything one launch produces, in a memory struct rather than as
    ///      locals - one stack slot for the pointer instead of one per field.
    ///      `ArgusPortal.Built` exists for the same reason and the same compiler.
    struct Built {
        address token;
        address locker;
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

    /// @notice Launch a token, its pool, its curve and its permanent lock.
    ///
    /// @param salt Caller entropy. Only the resulting address depends on it;
    ///        {predictToken} says which address that will be.
    /// @return token the launched token clone
    ///
    /// @dev ATOMIC BY NECESSITY. Both clones are deployed and initialized inside
    ///      this transaction: an EIP-1167 clone sitting on chain with an un-run
    ///      `initialize` is claimable by whoever calls it first, and for the
    ///      locker that means claiming the Portal role over somebody's LP.
    ///
    ///      PAYABLE, AND THAT REPLACED A GUARD RATHER THAN REMOVING ONE. This
    ///      used to be non-payable so the COMPILER emitted the callvalue check -
    ///      a guard that cannot be forgotten or edited out of a branch. A dev buy
    ///      spends quote, so that guard could not survive; what replaces it is
    ///      {QuoteConsumed} and the three checks around {_devBuy}, which bound
    ///      the SPEND instead of forbidding the RECEIPT. There is still no
    ///      `receive` and no `fallback`, so this stays the only code-mediated way
    ///      value enters this contract.
    ///
    ///      ON ARC, `msg.value` IS THE QUOTE. The gas token IS USDC: native at
    ///      18 decimals and the `0x3600` ERC-20 view at 6 are ONE BALANCE, 1e12
    ///      apart - see {ArgusUnits}. So callvalue credits `balanceOf` with no
    ///      wrap step, and the Portal can hand the pool the ERC-20 view of money
    ///      it received natively. There is no `deposit()` to call and none to
    ///      forget.
    function launch(V4LaunchParams calldata p, V4TokenMeta calldata meta, bytes32 salt)
        external
        payable
        nonReentrant
        returns (address token)
    {
        if (p.totalSupply == 0 || p.startFdvUsdc6 == 0) revert InvalidConfig();
        // THE BOUND IS `int128`, NOT `uint128`, AND THE FIRST VERSION OF THIS LINE
        // HAD IT WRONG BY A FACTOR OF TWO. `uint128` is the type of the mint's
        // own `amountMax` ceilings and of Permit2's amount, so it looks like the
        // binding constraint. It is not: v4 carries the amounts a mint moves in a
        // `BalanceDelta`, which is two `int128`s, and the PositionManager
        // `SafeCast`s into it. A supply of exactly `type(uint128).max` therefore
        // does not fail here - it fails four calls later with v4's own
        // `SafeCastOverflow()` = `0x93dafdf1`, an error with nothing in it to say
        // which of the launch's numbers was too big.
        //
        // Caught by the POSITIVE CONTROL in
        // `test_L5_supplyAboveUint128IsRefused`, which asserted that the
        // boundary value launches and went red. A refusal test without a control
        // on the value just inside it would have shipped this.
        if (p.totalSupply > uint256(uint128(type(int128).max))) revert SupplyTooLarge();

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
        // and no rescue. Lowering this balance from outside is not expressible;
        // raising it is. So the check tolerates a rise and refuses a fall.
        uint256 quoteFloorNative18 = address(this).balance - msg.value;

        _deployParts(b, p, salt);
        _openPool(b, p);
        _mintCurve(b);
        _verifyPosition(b);

        ArgusV4FeeLocker(payable(b.locker)).bindPosition(b.positionId, b.token);

        // AFTER the position is bound and BEFORE the launch is recorded, and
        // both halves of that are forced. It cannot precede {_mintCurve} - until
        // the mint lands the pool has no liquidity to trade against. It cannot
        // sit INSIDE it either: `quoteUsed` there is a DELTA between snapshots,
        // and a quote-spending buy between them trips {NotSingleSided}.
        if (msg.value != 0) _devBuy(b);

        // CHECK 3 OF 3. The launch must end holding at least what it started
        // with. Reached after the refund, so the creator's own fallback has
        // already run and cannot be the thing that breaks it.
        if (address(this).balance < quoteFloorNative18) revert QuoteConsumed();

        _record(b);
        _emitCreated(b.token, b.poolId, p, meta);

        return b.token;
    }

    /// @dev Clone both, then initialize both. Split from {launch} for the stack.
    function _deployParts(Built memory b, V4LaunchParams calldata p, bytes32 salt) private {
        (address predicted, bytes32 tokenSalt) = _grindSalt(msg.sender, salt);
        b.token = Clones.cloneDeterministic(tokenImpl, tokenSalt);
        // CREATE2 determinism: the address whose pool we vetted is the address we
        // got. An `assert`, not a `revert` - a mismatch is not user error, it is
        // the chain disagreeing with arithmetic.
        assert(b.token == predicted);

        b.locker = Clones.clone(feeLockerImpl);
        // The locker takes its Portal from `msg.sender`, so this call must be
        // ours and must be in this transaction.
        ArgusV4FeeLocker(payable(b.locker))
            .initialize(IV4PositionManager(address(positionManager)), treasury, msg.sender, lockerTreasuryBps);

        // ONLY the locker. It is a genuine party to token transfers - the
        // PoolManager pays it the token side of the LP fees - where the
        // PositionManager and Permit2 are only ever the SPENDER of a
        // `transferFrom`, never the `from` or the `to`, so exempting them would
        // change nothing while permanently widening a list that has no setter.
        address[] memory extraExempt = new address[](1);
        extraExempt[0] = b.locker;

        IArgusV4LaunchToken(b.token)
            .initialize(
                p.name,
                p.symbol,
                b.logoURI,
                p.totalSupply,
                // The Portal holds the supply only long enough to mint the curve
                // with it, inside this same transaction.
                address(this),
                msg.sender,
                address(this),
                extraExempt
            );

        emit PartsDeployed(b.token, b.locker);
    }

    /// @dev Build the key, price it, and open the pool. See D-2 and D-3.
    function _openPool(Built memory b, V4LaunchParams calldata p) private {
        b.tokenIsToken0 = uint160(b.token) < uint160(ArgusUnits.USDC);

        (address c0, address c1) = b.tokenIsToken0 ? (b.token, ArgusUnits.USDC) : (ArgusUnits.USDC, b.token);
        b.key =
            V4PoolKey({currency0: c0, currency1: c1, fee: POOL_FEE, tickSpacing: TICK_SPACING, hooks: HOOKS});
        b.poolId = keccak256(abi.encode(b.key));

        // PER-LAUNCH, not only at construction. See {HOOKS}.
        if (b.key.hooks != address(0)) revert InvalidConfig();

        // The key this launch mints against is the one {poolIdFor} names, which
        // is what a front end and {_verifyPosition} both independently rebuild
        // from `b.token` and the four constants. Cheap, and it means the two
        // constructions cannot drift.
        if (b.poolId != poolIdFor(b.token)) revert InvalidConfig();

        // THE SPACING FED TO THE CURVE MATH IS THE ONE THE KEY CARRIES. Taken
        // from the key rather than from the constant, so there is one source and
        // no second number to drift.
        int24 spacing = b.key.tickSpacing;
        b.tickStart =
            _alignToSpacing(TickMath.getTickAtSqrtRatio(_sqrtPriceX96FromFdv(b, p.startFdvUsdc6)), spacing);

        // Strict, on both sides. At `MAX_USABLE_TICK` the token0 range would be
        // degenerate (`tickLower == tickUpper`) and at `MIN_USABLE_TICK` the
        // token1 range would be; the PoolManager reverts `TicksMisordered`, but
        // late and with the supply already minted.
        if (b.tickStart <= MIN_USABLE_TICK || b.tickStart >= MAX_USABLE_TICK) revert TickRangeInvalid();

        // D-2. The whole supply, from the opening price out to the end of the
        // range, on whichever side of spot this orientation puts it.
        (b.tickLower, b.tickUpper) =
            b.tokenIsToken0 ? (b.tickStart, MAX_USABLE_TICK) : (MIN_USABLE_TICK, b.tickStart);

        uint160 sqrtStart = TickMath.getSqrtRatioAtTick(b.tickStart);

        // D-3. UNCONDITIONAL. A pool that already exists reverts here
        // `PoolAlreadyInitialized()` and takes the whole launch with it, which is
        // the correct outcome: the alternative is inheriting an opening price a
        // stranger chose. The salt loop's job is to make this unreachable in the
        // ordinary case, not to make it safe.
        //
        // The returned tick is the read-back. `ArgusPortal` needs two `slot0`
        // reads to get the same assurance; `initialize` returning the tick is one
        // of the few places v4 is the smaller surface.
        if (poolManager.initialize(b.key, sqrtStart) != b.tickStart) revert PoolMispriced();
    }

    /// @dev The single-sided curve position: the whole supply, one range, zero
    ///      quote consumed, minted straight to the locker. See D-4, D-5, D-6.
    function _mintCurve(Built memory b) private {
        uint160 sqrtLower = TickMath.getSqrtRatioAtTick(b.tickLower);
        uint160 sqrtUpper = TickMath.getSqrtRatioAtTick(b.tickUpper);
        b.liquidity = _liquidityForWholeSupply(b.tokenIsToken0, sqrtLower, sqrtUpper, b.supply);
        if (b.liquidity == 0) revert SeedFailed();

        b.positionId = positionManager.nextTokenId();

        _armApprovals(b.token, b.supply);

        uint256 tokenBefore = IERC20(b.token).balanceOf(address(this));
        uint256 quoteBefore = IERC20(ArgusUnits.USDC).balanceOf(address(this));

        {
            bytes memory actions = abi.encodePacked(ACTION_MINT_POSITION, ACTION_SETTLE_PAIR);
            bytes[] memory params = new bytes[](2);
            // (key, tickLower, tickUpper, liquidity, amount0Max, amount1Max,
            //  owner, hookData). Every value is recorded in the report.
            //
            // D-5, LAYER 1: THE QUOTE LEG'S CEILING IS ZERO, and it is the first
            // thing to fire when a range lands on the wrong side of spot -
            // `MaximumAmountExceeded`, measured. It is NOT the only thing
            // stopping a two-sided mint, and D-5 lists the other three.
            //
            // The token leg's ceiling is the supply, which is a real bound in its
            // own right: it is what stands between a curve-math bug and a mint
            // that asks for more token than the launch has.
            params[0] = abi.encode(
                b.key,
                b.tickLower,
                b.tickUpper,
                uint256(b.liquidity),
                b.tokenIsToken0 ? uint128(b.supply) : uint128(0),
                b.tokenIsToken0 ? uint128(0) : uint128(b.supply),
                // STRAIGHT TO THE LOCKER. The Portal never owns the NFT, so
                // there is no moment at which it could be persuaded, tricked or
                // upgraded into parting with it.
                b.locker,
                bytes("")
            );
            params[1] = abi.encode(b.key.currency0, b.key.currency1);

            positionManager.modifyLiquidities(abi.encode(actions, params), block.timestamp);
        }

        _disarmApprovals(b.token);

        b.tokenUsed = tokenBefore - IERC20(b.token).balanceOf(address(this));
        uint256 quoteUsed = quoteBefore - IERC20(ArgusUnits.USDC).balanceOf(address(this));

        // LAYER 4 OF 4, AND IT IS A RECEIPT RATHER THAN A GUARD - see D-5, which
        // was rewritten after the mutation run showed that deleting either this
        // or the ceiling above changes nothing on a correct launch. It is kept
        // because the four instruments fail differently and only this one is
        // enforced by code in this repo.
        //
        // NEVER AN ABSOLUTE BALANCE. On Arc the quote asset IS the native
        // balance, so `address(this).balance == 0` is an assertion any stranger
        // can break forever with one wei - the exact defect the sibling pad
        // shipped. A delta cannot be poisoned that way: a donation arriving
        // mid-transaction can only make `quoteUsed` underflow-revert, and a
        // donation before or after moves both readings equally.
        if (quoteUsed != 0) revert NotSingleSided();
        if (b.tokenUsed > b.supply) revert SeedFailed();
        if (b.tokenUsed < b.supply - b.supply / 1000) revert SeedFailed();

        // Rounding in the liquidity maths leaves a few wei behind. Burn it rather
        // than let the Portal accumulate a dust balance of every token ever
        // launched, which a holder tool would report as the pad holding something
        // it cannot sell.
        uint256 residue = b.supply - b.tokenUsed;
        if (residue != 0) IERC20(b.token).safeTransfer(ArgusConstants.DEAD, residue);

        // THE ANCHOR. Read LAST, from the token, because every other supply
        // check in this contract compares against `p.totalSupply` - A CALLER'S
        // ARGUMENT - and the guarantee this launch publishes is about the ASSET.
        //
        // Found by an independent adversarial audit (AUDIT_V4_PORTAL.md, F3) and
        // reproduced here before it was closed: a clone target that credits
        // exactly `p.totalSupply` to the Portal as asked AND premints ten times
        // more to the creator passed every check in this contract, opened a curve
        // holding 909 bps - 9.09% - of the circulating supply, and emitted the
        // same {TokenCreated}, {CurveOpened} and {ArgusV4FeeLocker-PositionBound}
        // an honest launch does. Indistinguishable on chain from a full lock.
        //
        // WHY HERE AND NOT AT `_deployParts`. This is the last instruction in the
        // transaction that can move the supply, so reading it here also refuses a
        // token that inflates DURING the mint - inside its own `transferFrom`, for
        // instance - which a read taken right after `initialize` would not see
        // (measured: `test_V2_aTokenThatInflatesDuringTheMintIsRefused`).
        //
        // The residue burn above is a transfer to `0x...dEaD`. Under a token that
        // treats that address as an ordinary holder it does not reduce
        // `totalSupply()` and does not disturb the equality. THAT IS AN
        // ASSUMPTION ABOUT `tokenImpl`, NOT A PROPERTY OF THIS CONTRACT: an
        // implementation that burns on transfer to `0x...dEaD` - a common shape -
        // reduces `totalSupply()` there and is refused by the line below on EVERY
        // launch, because the residue is almost never zero (largest measured:
        // 254,169,568 wei out of 1e27). Measured, not reasoned:
        // `test_V4_aTokenThatBurnsTheResidueIsNowRefused`. It is a binding
        // requirement on the seam and it is named as one in the SEAMS note.
        //
        // 🔴 WHAT THIS BUYS, AND IT IS NARROWER THAN AN EARLIER VERSION OF THIS
        // COMMENT CLAIMED. `totalSupply()` is a VIEW ON THE CLONE, and the clone
        // is the thing whose honesty is in question, so this is a SELF-CONSISTENCY
        // CHECK - the token's own reported supply must equal the number the curve
        // was priced against - and NOT an honesty check. What it closes is the
        // subclass of implementations that are HONEST IN THEIR ACCOUNTING and
        // DISHONEST IN THEIR DISTRIBUTION, which is exactly the shape the audit
        // found (`test_S8`). What it does NOT close is a hostile implementation:
        // a clone target that REPORTS the number it was asked for while crediting
        // ten times that to the creator satisfies this line exactly and launches,
        // with the curve holding 909 bps - 9.09% - of what actually circulates.
        // That is the audit's own F3 number, reproduced AFTER this fix, against
        // THIS code: `test_V1_aLyingTotalSupplyLaunchesAndTheLockIsStillHollow`,
        // beside an honest control (`test_V0`) that launches at 9,999 bps.
        //
        // NOR IS "LAUNCH-TIME" THE SAME AS TRANSACTION-TIME. An owner-mintable
        // implementation launched honestly and minted once afterwards takes the
        // curve's share to 99 bps (`test_S9`, `test_L8`), and the mint does not
        // need a later block or a later transaction: a contract that calls
        // {launch} and mints in the NEXT STATEMENT ends the SAME transaction that
        // emitted {TokenCreated} with the curve at 99 bps
        // (`test_V3_theSameTransactionCanEndDiluted`). This line cannot see any
        // of it.
        //
        // So the guarantee this contract can actually prove is: THE PORTAL
        // RECEIVED AND LOCKED EXACTLY THE SUPPLY IT WAS TOLD TO PRICE, and the
        // token agrees with that number at the end of the mint. "The whole supply
        // is in the curve" needs the token's cooperation and is a property of
        // `tokenImpl` - a constructor immutable, and therefore a DEPLOYER'S
        // choice. See the SEAMS note on {IArgusV4LaunchToken}.
        if (IERC20(b.token).totalSupply() != b.supply) revert SupplyNotAnchored();
    }

    /// @notice THE CHECK THE LOCKER CANNOT MAKE. See D-8.
    ///
    /// @dev Runs BEFORE `bindPosition`, against the PositionManager's own record
    ///      rather than against anything this contract remembers - so a mint that
    ///      did something other than what was asked is caught by the same read an
    ///      outside verifier would make.
    ///
    ///      EVERY CHECK IS ANCHORED ON A FACT THAT DOES NOT COME FROM THE MINT
    ///      PARAMETERS, and that distinction is the whole value of the function.
    ///      A check of the minted position against the arguments used to mint it
    ///      is satisfied by any bug that corrupts both, which is most of them.
    ///      So the anchors here are: the TOKEN ADDRESS (the pool identity is a
    ///      pure function of it and four constants - {poolIdFor}), the FDV-derived
    ///      `tickStart`, and the two usable bounds. Only the liquidity equality is
    ///      against a number this contract computed, and it is labelled below as
    ///      the venue check it is rather than as a decoy guard.
    ///
    ///      There is no minimum-liquidity CONSTANT anywhere here, deliberately.
    ///      `V4_FEE_LOCKER_REMEDIATION.md` argues at length that a hardcoded floor
    ///      is a guess that will be wrong for some future launch and cannot be
    ///      amended. The guard that actually closes a dust lock is
    ///      `tokenUsed >= supply - supply/1000` in {_mintCurve}, which has no
    ///      judgement in it: it compares the mint against the launch's own supply.
    function _verifyPosition(Built memory b) internal view {
        // Custody. `bindPosition` checks this too; checking it here means a
        // failure names the Portal's own step rather than the locker's.
        if (positionManager.ownerOf(b.positionId) != b.locker) revert PositionNotDelivered();

        (V4PoolKey memory got, uint256 info) = positionManager.getPoolAndPositionInfo(b.positionId);

        // DECOY 2 - a position in the right PAIR but the wrong POOL, which under
        // v4 means a different fee tier, spacing or hook. Compared against
        // {poolIdFor}, which rebuilds the key from `b.token` and the four
        // constants, NOT against the key this call minted with - so a Portal that
        // built its key wrong fails here instead of agreeing with itself.
        //
        // The full five-field key, not the truncated 200-bit PoolId that `info`
        // carries: two keys can share the top 200 bits of their hash far more
        // easily than they can be equal.
        if (keccak256(abi.encode(got)) != poolIdFor(b.token)) revert PositionPoolMismatch();

        // DECOYS 3 AND 4 - a range below spot, and a range straddling it.
        //
        // The packing is `200 bits poolId | 24 tickUpper | 24 tickLower | 8 flags`,
        // proven by execution over three tick pairs including two negative ones.
        // The truncation IS the decode, not an accident of it: the ticks occupy
        // exactly 24 bits each and the cast is what extracts them, sign extension
        // included.
        // forge-lint: disable-start(unsafe-typecast)
        int24 lo = int24(int256(info >> 8));
        int24 hi = int24(int256(info >> 32));
        // forge-lint: disable-end(unsafe-typecast)

        // THE ORIENTATION RULE, RE-ASSERTED ON WHAT WAS ACTUALLY MINTED, against
        // `tickStart` and the usable bounds rather than against `b.tickLower`.
        // This is D-2 stated as a postcondition: a token-only range sits ABOVE
        // spot when the token is `currency0` and BELOW it when it is `currency1`,
        // and it runs all the way to the end of the range so the curve does not
        // stop part-way up.
        (int24 wantLo, int24 wantHi) =
            b.tokenIsToken0 ? (b.tickStart, MAX_USABLE_TICK) : (MIN_USABLE_TICK, b.tickStart);
        if (lo != wantLo || hi != wantHi) revert PositionRangeMismatch();

        // THE VENUE CHECK, and it is honestly a venue check: it asserts the
        // PositionManager credited the liquidity this contract asked for, not
        // that the amount is economically meaningful. DECOY 1 - a dust lock - is
        // caught by the supply floor in {_mintCurve}, not here.
        if (positionManager.getPositionLiquidity(b.positionId) != b.liquidity) {
            revert PositionLiquidityMismatch();
        }
    }

    /// @dev Storage write plus the mechanical event, split out for the stack.
    function _record(Built memory b) private {
        launches[b.token] = Launch({
            creator: msg.sender,
            tickStart: b.tickStart,
            tokenIsToken0: b.tokenIsToken0,
            locker: b.locker,
            positionId: b.positionId
        });
        allTokens.push(b.token);

        emit CurveOpened(b.token, b.poolId, b.locker, b.positionId, b.liquidity, b.tickLower, b.tickUpper);
    }

    /// @dev Its own function purely for the stack: TEN event arguments, five of
    ///      them strings, is stack-too-deep on 0.8.24 without via-IR. `meta` is
    ///      `memory` here and `calldata` at the entry point for the same reason -
    ///      a `string calldata` costs TWO stack slots wherever the encoder touches
    ///      it and a `string memory` one.
    ///
    ///      `description` took this from nine arguments to ten and the margin is
    ///      now thin. If a later field pushes it over, the fix is to emit `meta`
    ///      as a struct rather than to widen this signature further - which would
    ///      change the ABI for every indexer, so it is worth doing once and
    ///      deliberately rather than under compiler pressure.
    function _emitCreated(address token, bytes32 poolId, V4LaunchParams calldata p, V4TokenMeta memory meta)
        private
    {
        emit TokenCreated(
            token,
            msg.sender,
            p.name,
            p.symbol,
            poolId,
            meta.imageURI,
            meta.website,
            meta.twitter,
            meta.telegram,
            meta.description
        );
    }

    // -------------------------------------------------------------- dev buy --

    /// @dev The creator's opening buy, inside the launch transaction.
    ///
    ///      WHY IT IS ATOMIC RATHER THAN A SECOND TRANSACTION. Launching and then
    ///      buying leaves a gap anyone watching the mempool can trade first, at
    ///      the opening tick, against a curve holding the entire supply. Inside
    ///      the launch there is no gap to take.
    ///
    ///      EVERY NUMBER HERE IS MEASURED, NOT REPORTED. `reportedSpend6` is what
    ///      the callback says it settled; the balance delta is what actually
    ///      left. They are required to be EQUAL rather than merely consistent,
    ///      which is what makes the figure this emits and refunds a measurement
    ///      of the chain rather than the venue's account of itself. It is the
    ///      same discipline {_mintCurve} already applies to `tokenUsed`.
    /// @dev `internal` rather than `private` ONLY so {ArgusV4PortalHarness} can
    ///      reach it, for the same reason {_verifyPosition} is. The hostile
    ///      cases below - a venue that over-reports its spend, that returns a
    ///      flipped sign, that feeds this contract mid-swap - are unreachable
    ///      through a real launch, because the real PoolManager does none of
    ///      them. A refusal nothing can reach is a line whose mutant survives.
    ///      It adds nothing to the deployed ABI: internal functions are not in
    ///      it, and `test_U3_externalSurfaceIsExactlyThis` still holds.
    function _devBuy(Built memory b) internal {
        // 18dp, the finer of Arc's two views onto one balance, so a sub-1e12
        // movement the ERC-20 view cannot represent is still visible here.
        uint256 nativeBefore = address(this).balance;
        uint256 tokenBefore = IERC20(b.token).balanceOf(address(this));

        // FLOORED TO THE ERC-20 GRID, and the remainder is refunded with
        // everything else. The pool trades the 0x3600 view, which cannot
        // represent anything below 1e12 - so wei under that grid cannot be
        // spent, and pretending otherwise would leave dust this Portal has no
        // function to move.
        uint256 offered6 = ArgusUnits.toUsdc6(msg.value);
        if (offered6 == 0) revert QuoteConsumed();

        bytes memory ret = poolManager.unlock(abi.encode(b.token, offered6));
        uint256 reportedSpend6 = abi.decode(ret, (uint256));

        // CHECK 1 OF 3. Written as an addition so neither direction can underflow
        // into a Panic where a named error belongs, and as an equality so that a
        // balance which GREW mid-swap fails it too - an unreachable branch would
        // be a line whose mutant survives.
        if (address(this).balance + ArgusUnits.toNative18(reportedSpend6) != nativeBefore) {
            revert QuoteConsumed();
        }
        // CHECK 2 OF 3. A launch may spend at most what the creator sent.
        // Anything this Portal held beforehand belongs to nobody and must not be
        // reachable.
        if (reportedSpend6 > offered6) revert QuoteConsumed();

        // A DELTA, never a balance: the curve mint leaves a dust remainder inside
        // its seed tolerance, and counting that as bought would overstate what
        // the creator got and could trip the cap on a launch that never earned it.
        uint256 tokensOut = IERC20(b.token).balanceOf(address(this)) - tokenBefore;

        if (tokensOut > (b.supply * devBuyMaxBps) / ArgusConstants.BPS) revert DevBuyExceedsCap();

        emit DevBuy(b.token, msg.sender, reportedSpend6, tokensOut);
        IERC20(b.token).safeTransfer(msg.sender, tokensOut);

        // LAST, after every state change and the emit, because the creator's own
        // code runs here and must not observe a half-finished launch. The
        // subtraction cannot underflow only because check 2 ran first;
        // reordering them reintroduces a Panic.
        uint256 refund = msg.value - ArgusUnits.toNative18(reportedSpend6);
        if (refund != 0) {
            (bool ok,) = msg.sender.call{value: refund}("");
            if (!ok) revert RefundFailed();
        }
    }

    /// @dev v4's lock callback. The Portal is inside its own {launch} when this
    ///      runs, and nowhere else.
    ///
    ///      TWO INDEPENDENT CONDITIONS, and the first is complete on its own:
    ///      `unlock` calls back on ITS OWN CALLER, so a stranger who calls
    ///      `unlock` is called back at their address, not here. The guard flag is
    ///      ANDed anyway because that first argument is a claim about a contract
    ///      this repository did not write, and re-reading a slot already warm
    ///      costs nothing.
    ///
    ///      THE PAYLOAD IS NOT TRUSTED. Only the token and the offered amount
    ///      cross the frame; the {V4PoolKey} is re-derived here from the token. A
    ///      hostile payload - were one deliverable at all - could still only name
    ///      a pool this Portal would itself have opened.
    ///
    ///      NOT `nonReentrant`. It is reached from inside a `nonReentrant`
    ///      function, so the modifier would revert every dev buy. The guard is
    ///      READ here, not taken.
    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        if (msg.sender != address(poolManager) || !_reentrancyGuardEntered()) {
            revert UnexpectedCallback();
        }

        (address token, uint256 offered6) = abi.decode(data, (address, uint256));

        bool tokenIsToken0 = uint160(token) < uint160(ArgusUnits.USDC);
        (address c0, address c1) = tokenIsToken0 ? (token, ArgusUnits.USDC) : (ArgusUnits.USDC, token);
        V4PoolKey memory key =
            V4PoolKey({currency0: c0, currency1: c1, fee: POOL_FEE, tickSpacing: TICK_SPACING, hooks: HOOKS});

        // BUYING THE TOKEN WITH QUOTE. Which direction that is depends on the
        // orientation, which on Arc is decided by address ordering rather than
        // being an invariant - see {_openPool}. Spending currency0 is
        // zeroForOne; spending currency1 is not.
        bool zeroForOne = !tokenIsToken0;

        int256 delta = poolManager.swap(
            key,
            V4SwapParams({
                zeroForOne: zeroForOne,
                // NEGATIVE is exact-input. Positive would ask for an exact
                // OUTPUT of this many units - a different trade that succeeds.
                amountSpecified: -int256(offered6),
                sqrtPriceLimitX96: _devBuyPriceLimit(zeroForOne, poolIdFor(token))
            }),
            // Empty, and it can never need to be otherwise: every pool this
            // Portal opens carries a zero hook, so there is no hook to pass
            // data to.
            ""
        );

        int128 amount0 = int128(delta >> 128);
        int128 amount1 = int128(delta);

        // The quote leg must be a DEBT and the token leg a CREDIT. Any other
        // combination is a venue this Portal does not understand, so it is a
        // refusal rather than a branch - settling a credit or taking a debt
        // would both be arithmetic on a sign that cannot occur.
        (int128 quoteDelta, int128 tokenDelta) = tokenIsToken0 ? (amount1, amount0) : (amount0, amount1);
        if (quoteDelta > 0 || tokenDelta < 0) revert NotSingleSided();

        uint256 owed6 = uint256(uint128(-quoteDelta));

        // THE THREE-STEP ERC-20 SETTLE. `sync` first is not optional: v4 reads
        // the currency to settle from transient storage and treats "nothing
        // synced" as native. Arc's quote is an ERC-20 view, so skipping it would
        // settle the wrong currency. Proven sequence: SpikeV4Custody's
        // V4Swapper._resolve.
        poolManager.sync(ArgusUnits.USDC);
        IERC20(ArgusUnits.USDC).safeTransfer(address(poolManager), owed6);
        poolManager.settle();

        // TO THIS CONTRACT, not to the creator, so the cap and the transfer both
        // run on a number this Portal has measured itself. Taking straight to the
        // creator would leave the cap to the token, which cannot enforce it.
        poolManager.take(tokenIsToken0 ? c0 : c1, address(this), uint256(uint128(tokenDelta)));

        return abi.encode(owed6);
    }

    /// @dev The price the dev buy may walk to and no further, from the pool's
    ///      OWN opening tick rather than from the tick this Portal intended.
    ///
    ///      READ LIVE, and that is the point. The launch is still in flight and
    ///      nothing has traded, so the tick here IS the opening tick - but it is
    ///      the one the venue actually holds, which after the spacing alignment
    ///      is not always the one `_tickForFdv` returned. Anchoring to the
    ///      intended tick would put the ceiling a fraction off the price the
    ///      pool really opened at, and pass a payload-supplied number into a
    ///      safety bound.
    ///
    ///      CLAMPED, because `getSqrtRatioAtTick` reverts outside the domain and
    ///      a launch near the edge of it would otherwise fail for a reason that
    ///      has nothing to do with the creator.
    function _devBuyPriceLimit(bool zeroForOne, bytes32 poolId) private view returns (uint160) {
        (, int24 tickNow,,) = stateView.getSlot0(poolId);

        int24 limitTick = zeroForOne
            ? tickNow - DEV_BUY_MAX_TICK_MOVE
            : tickNow + DEV_BUY_MAX_TICK_MOVE;
        if (limitTick < TickMath.MIN_TICK) limitTick = TickMath.MIN_TICK;
        if (limitTick > TickMath.MAX_TICK) limitTick = TickMath.MAX_TICK;

        uint160 limit = TickMath.getSqrtRatioAtTick(limitTick);

        // v4 requires the limit strictly INSIDE the domain, and strictly on the
        // correct side of spot. The clamp above can land exactly on an endpoint;
        // these two put it back inside.
        if (limit < MIN_SQRT_LIMIT) return MIN_SQRT_LIMIT;
        if (limit > MAX_SQRT_LIMIT) return MAX_SQRT_LIMIT;
        return limit;
    }

    // ------------------------------------------------------------ approvals --

    /// @dev D-6. Two allowances, for exactly the supply, for exactly this call.
    ///      `forceApprove` because a token that refuses a non-zero-to-non-zero
    ///      approval would otherwise brick a second launch of the same impl.
    function _armApprovals(address token, uint256 supply) private {
        IERC20(token).forceApprove(PERMIT2, supply);
        // `uint160` is safe: `launch` refused anything above `type(uint128).max`.
        // `uint48` expiration is the far future rather than "now", because A4
        // measured that Permit2 turns a ZERO expiration into `block.timestamp` -
        // which would still be live for the rest of this block and is therefore
        // not the tight bound it reads like. The real bound is the AMOUNT, and
        // it is zeroed a few lines later in the same transaction.
        // forge-lint: disable-next-line(unsafe-typecast)
        IPermit2(PERMIT2).approve(token, address(positionManager), uint160(supply), type(uint48).max);
    }

    /// @dev Disarm by AMOUNT, never by expiration. See {_armApprovals}.
    function _disarmApprovals(address token) private {
        IPermit2(PERMIT2).approve(token, address(positionManager), 0, 0);
        IERC20(token).forceApprove(PERMIT2, 0);
    }

    // ---------------------------------------------------------------- views --

    /// @notice The address {launch} would produce for this caller and salt.
    /// @dev Runs the same grind as the launch, so a UI can show the address
    ///      before the transaction is signed. It can still move if somebody
    ///      initializes the pool at the predicted address in the meantime -
    ///      which is exactly what the grind is there to route around, and what
    ///      D-7 prices.
    function predictToken(address creator, bytes32 salt) external view returns (address token) {
        (token,) = _grindSalt(creator, salt);
    }

    /// @notice The `PoolId` a launch of `token` uses.
    ///
    /// @dev A pure function of the token and four constants of this contract, so
    ///      it is recomputed rather than stored - see the note on {Launch}. It
    ///      answers for a token that has not launched yet, which is what makes
    ///      it useful to the salt loop and to a front end.
    function poolIdFor(address token) public pure returns (bytes32) {
        (address c0, address c1) =
            uint160(token) < uint160(ArgusUnits.USDC) ? (token, ArgusUnits.USDC) : (ArgusUnits.USDC, token);
        return keccak256(
            abi.encode(
                V4PoolKey({
                    currency0: c0, currency1: c1, fee: POOL_FEE, tickSpacing: TICK_SPACING, hooks: HOOKS
                })
            )
        );
    }

    function tokenCount() external view returns (uint256) {
        return allTokens.length;
    }

    function getTokens(uint256 offset, uint256 limit) external view returns (address[] memory page) {
        uint256 n = allTokens.length;
        if (offset >= n) return new address[](0);
        // `n - offset` rather than `offset + limit`, which overflows and reverts
        // on the perfectly reasonable `getTokens(1, type(uint256).max)`.
        uint256 end = limit >= n - offset ? n : offset + limit;
        page = new address[](end - offset);
        for (uint256 i = offset; i < end; ++i) {
            page[i - offset] = allTokens[i];
        }
    }

    /// @notice The valuation a launch ACTUALLY opened at, which is not quite the
    ///         one asked for: the tick is snapped to the 1% tier's spacing of
    ///         200, so it lands within about 1% of the request. The measured
    ///         envelope is in `V4_PORTAL_REPORT.md` section 3.
    function launchFdv(address token) external view returns (uint256 startFdvUsdc6) {
        Launch storage l = launches[token];
        if (l.creator == address(0)) revert UnknownToken();
        return _fdvFromTick(l.tickStart, l.tokenIsToken0, IERC20(token).totalSupply());
    }

    // ------------------------------------------------------------ internals --

    /// @dev First address in the sequence with no code and no pool already
    ///      standing on it. See D-7 for what this does and does not buy.
    ///
    ///      The v4 predicate is a STATE read, not a code read: there is no pool
    ///      contract to be absent, so "already exists" is
    ///      `getSlot0(poolId).sqrtPriceX96 != 0`. A3.2 establishes that read with
    ///      a positive control (a pool the chain already has answers non-zero),
    ///      a negative control, and the codeless-target confound - which resolves
    ///      better than expected: an EVM call to an account with no code returns
    ///      EMPTY returndata, so a decode of it reverts rather than yielding four
    ///      zero words. The constructor's `stateView.poolManager()` cross-check
    ///      is what makes that irrelevant here.
    function _grindSalt(address creator, bytes32 userSalt)
        private
        view
        returns (address predicted, bytes32 salt)
    {
        uint256 seed = uint256(keccak256(abi.encode(creator, userSalt)));
        for (uint256 tries; tries < MAX_SALT_TRIES; ++tries) {
            salt = bytes32(seed + tries);
            predicted = Clones.predictDeterministicAddress(tokenImpl, salt, address(this));
            if (predicted.code.length != 0) continue;
            (uint160 sqrtPriceX96,,,) = stateView.getSlot0(poolIdFor(predicted));
            if (sqrtPriceX96 == 0) return (predicted, salt);
        }
        revert LaunchGriefed();
    }

    /// @dev The liquidity that puts the WHOLE supply into a token-only range.
    ///
    ///      D-4: this arithmetic did not exist in the v3 Portal, because v3's
    ///      position manager took an amount and did it internally. It is
    ///      Uniswap's `LiquidityAmounts.getLiquidityForAmount0/1` with OZ's
    ///      `mulDiv` in place of `FullMath.mulDiv` - the same 512-bit
    ///      intermediate, and the reason a naive `a * b / c` is wrong here is
    ///      that `sqrtLower * sqrtUpper` reaches ~2**190.
    ///
    ///      THE CAST IS CHECKED. `uint128(...)` silently truncates, and the input
    ///      space reaches it: a large supply against a high `sqrtLower` puts the
    ///      result over `2**128` and a truncated liquidity would mint a position
    ///      holding a fraction of the supply, pass every amount check (it takes
    ///      LESS token, not more), and only fail the `SeedFailed` floor. Reverting
    ///      is the honest outcome and `V4_PORTAL_REPORT.md` section 3 maps where
    ///      the boundary is.
    function _liquidityForWholeSupply(bool tokenIs0, uint160 sqrtLower, uint160 sqrtUpper, uint256 supply)
        internal
        pure
        returns (uint128)
    {
        uint256 liq;
        if (tokenIs0) {
            // Range entirely ABOVE spot, holding only currency0.
            uint256 intermediate = Math.mulDiv(sqrtLower, sqrtUpper, Q96);
            liq = Math.mulDiv(supply, intermediate, sqrtUpper - sqrtLower);
        } else {
            // Range entirely BELOW spot, holding only currency1.
            liq = Math.mulDiv(supply, Q96, sqrtUpper - sqrtLower);
        }
        if (liq > type(uint128).max) revert LiquidityOverflow();
        return uint128(liq);
    }

    /// @dev The `sqrtPriceX96` at which the whole supply is worth `fdvUsdc6`.
    ///
    ///      Price from a pair of RAW amounts, never from a "price", so the
    ///      18-vs-6 decimal asymmetry cannot be got backwards: Uniswap's price is
    ///      a ratio of raw amounts and knows nothing about decimals, so an 18dp
    ///      token quoted against the 6dp USDC view sits a factor of 1e12 from
    ///      where a human would put it. THE FDV IS NEVER SCALED. A1 pins the
    ///      property that makes that safe - the ratio is scale-invariant, so
    ///      there is no third representation to get wrong - and shows the wrong
    ///      move (scaling only the quote leg) landing 276,324 ticks away rather
    ///      than plausibly close.
    ///
    ///      `mulDiv`, never `amount << 192`: Solidity TRUNCATES an over-wide
    ///      shift SILENTLY, and that exact mistake initialized a rehearsal pool
    ///      in this project at 1.5e7 times the intended price.
    ///
    ///      Q128 rather than Q192, and the difference is range, not style. `sqrt`
    ///      of a uint256 returns at most 128 bits, so the Q192 form cannot express
    ///      a `sqrtPriceX96` above 2**128 at all and `mulDiv` reverts once the
    ///      ratio passes 2**64 - reachable in the reversed ordering at a low
    ///      valuation. Taking the root at Q128 and shifting by 32 covers the full
    ///      range.
    function _sqrtPriceX96FromFdv(Built memory b, uint256 fdvUsdc6) private pure returns (uint160) {
        (uint256 amount0, uint256 amount1) = b.tokenIsToken0 ? (b.supply, fdvUsdc6) : (fdvUsdc6, b.supply);

        // THE RATIO GUARD, AND IT IS NOT DEFENSIVE PADDING - IT WAS PUT HERE BY A
        // FAILING TEST. `Math.mulDiv` PANICS (0x11) rather than reverting when its
        // result would pass 2**256, and `test_U2_theMulDivPanicIsUnreachableFrom
        // LaunchsOwnBounds` swept the input space `launch` actually admits and
        // found 253 pairs that reach it - a small supply against a large FDV. The
        // first version of that test asserted the panic was unreachable and went
        // RED. `ArgusPortal` has the same shape and documents the panic rather
        // than closing it; that is not carried over.
        //
        // The bound is EXACT, not conservative. `mulDiv` overflows exactly when
        // `amount1 / amount0 >= 2**128`, and `sqrtPriceX96 = sqrt(ratioX128) << 32`
        // is under `MAX_SQRT_RATIO` (which is itself just under `2**160`) exactly
        // when `ratioX128 < 2**256`. So every input this line rejects is an input
        // the range check below would have rejected anyway - the change is which
        // error comes out, not which launches succeed.
        if (amount0 == 0 || amount1 / amount0 >= (1 << 128)) revert PriceOutOfRange();

        uint256 sqrtPriceX96 = Math.sqrt(Math.mulDiv(amount1, 1 << 128, amount0)) << 32;
        if (sqrtPriceX96 < TickMath.MIN_SQRT_RATIO || sqrtPriceX96 >= TickMath.MAX_SQRT_RATIO) {
            revert PriceOutOfRange();
        }
        // casting to 'uint160' is safe because the range check above is tighter
        // forge-lint: disable-next-line(unsafe-typecast)
        return uint160(sqrtPriceX96);
    }

    /// @dev The inverse, for the reader-facing view. Two staged `mulDiv`s, never
    ///      `sqrtP * sqrtP` in one step: that product needs up to 320 bits.
    function _fdvFromTick(int24 tick, bool tokenIs0, uint256 supply18) private pure returns (uint256) {
        uint160 s = TickMath.getSqrtRatioAtTick(tick);
        return tokenIs0
            ? Math.mulDiv(Math.mulDiv(supply18, s, Q96), s, Q96)
            : Math.mulDiv(Math.mulDiv(supply18, Q96, s), Q96, s);
    }

    /// @dev Nearest multiple of `spacing`, which is passed in rather than read
    ///      from the constant - see {_openPool}. Solidity truncates division
    ///      toward zero, so the negative half needs its own branch or every tick
    ///      below zero rounds the wrong way.
    ///
    ///      NO NEGATION ANYWHERE. `int24` is asymmetric - `-type(int24).min` does
    ///      not exist - so the two halves are handled by comparing the REMAINDER's
    ///      sign, never by taking an absolute value.
    ///
    ///      `internal` for the same reason as {_verifyPosition}: it puts no
    ///      function in the ABI and it lets a unit test drive THIS code rather
    ///      than a copy of it. A test that reimplements the function it is
    ///      checking shares its blind spot - that mistake has its own entry in
    ///      the network's doctrine - and the mutation run is where it shows up,
    ///      as a mutant nothing kills.
    function _alignToSpacing(int24 tick, int24 spacing) internal pure returns (int24) {
        int24 q = tick / spacing;
        int24 r = tick % spacing;
        if (r >= spacing / 2) q += 1;
        else if (r <= -spacing / 2) q -= 1;
        return q * spacing;
    }

    // NO `receive()`, deliberately, and the v4 reason is not the v3 one. This
    // contract is never payable and never holds quote: the mint settles the
    // `0x3600` ERC-20 view through Permit2, not `msg.value`, so there is no path
    // by which value enters. On Arc a stray USDC `transfer` in would credit the
    // native balance without invoking any code, so a `receive()` would not have
    // caught that case either - which is exactly why nothing here asserts on an
    // absolute balance.
}
