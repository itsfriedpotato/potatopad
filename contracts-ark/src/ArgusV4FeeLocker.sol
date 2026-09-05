// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

import {ArgusUnits} from "./libraries/ArgusUnits.sol";
import {ArgusConstants, ArgusErrors} from "./types/ArgusTypes.sol";

/// @notice Uniswap v4's pool identity. FIVE fields, in this order; the `PoolId`
///         is `keccak256(abi.encode(key))`.
///
/// @dev Declared here rather than imported. This repo vendors no v4 library -
///      see the note on {IV4PositionManager} - and `test/utils/ArcV4.sol` is a
///      TEST utility that `src/` may not depend on. The field order is not
///      transcribed from memory: it is `v4-core/src/types/PoolKey.sol` at
///      `46c6834`, and it is proven by execution rather than by reading, since
///      `ArgusV4FeeLocker` decodes a real `getPoolAndPositionInfo` return from
///      the deployed PositionManager and asserts on the currencies it finds
///      there. A wrong field order would put a currency where the fee is and
///      every bind would revert {PairMismatch}.
struct V4PoolKey {
    address currency0;
    address currency1;
    uint24 fee;
    int24 tickSpacing;
    address hooks;
}

/// @notice The four functions this locker calls on Uniswap v4's PositionManager,
///         and nothing else.
///
/// @dev HAND-DECLARED, DELIBERATELY, and each one is proven by a live call
///      rather than by a grep. `V4_DESIGN_CONSTRAINTS.md` C-21 measures that a
///      selector's presence in bytecode proves nothing in either direction:
///      `isValidSignature` `0x1626ba7e` IS present in this PositionManager's
///      runtime code and REVERTS when called (it is the ERC-1271 magic return
///      value), and `balanceOf(address,uint256)` `0x00fdd58e` appears zero times
///      in the PoolManager's bytecode and dispatches fine. So all four below
///      were called against the live deployment at
///      `0x6049c9a0e26405C0985f9E3685C87d0aE917f82B` on Arc mainnet and all four
///      answered; the transcript is in `V4_FEE_LOCKER_REPORT.md` §1.
///
///      `positionInfo` is returned as a bare `uint256` because v4-periphery's
///      `PositionInfo` is a `type ... is uint256` user-defined value type: the
///      ABI encoding is identical and this locker does not read any of its
///      packed fields.
interface IV4PositionManager {
    /// @dev `0x6352211e`. Solmate's ERC-721; reverts on a non-existent id.
    function ownerOf(uint256 tokenId) external view returns (address);

    /// @dev `0x7ba03aad`. The position's pool. This is the ONLY authority on
    ///      which pair, which fee tier and - the load-bearing one here - which
    ///      HOOK the locked position sits behind.
    function getPoolAndPositionInfo(uint256 tokenId)
        external
        view
        returns (V4PoolKey memory poolKey, uint256 info);

    /// @dev `0x1efeed33`.
    function getPositionLiquidity(uint256 tokenId) external view returns (uint128 liquidity);

    /// @dev `0xdd46508f`. v4 has no `collect`. Fee harvest is a DECREASE of zero
    ///      liquidity followed by a TAKE, encoded as an opaque action bytestring.
    ///      Payable on chain; called here with no value.
    function modifyLiquidities(bytes calldata unlockData, uint256 deadline) external payable;
}

/// @title ArgusV4FeeLocker
/// @notice Permanent vault for ONE launch's Uniswap **v4** position, held as an
///         ERC-721 minted by the v4 PositionManager straight to this contract.
///
/// @dev THE POINT OF THIS CONTRACT IS THE FUNCTIONS IT DOES NOT HAVE.
///
///      The Argus launches single-sided: the whole supply goes into one position
///      placed entirely above the starting price, so the pool IS the bonding
///      curve and the creator puts up nothing but gas. The flip side of "the
///      creator funded no liquidity" is "the creator must never be able to take
///      the liquidity out", and that is enforced structurally rather than by
///      policy. There is no `withdraw`, no `rescue`, no `sweep`, no `emergency`,
///      no `transferPosition`, no `setOwner`, no owner at all, and no call path
///      that reaches `DECREASE_LIQUIDITY` with a non-zero liquidity, `BURN_POSITION`,
///      `approve`, `setApprovalForAll` or `safeTransferFrom`. The principal
///      cannot leave. Fees can.
///
///      `test/unit/ArgusV4FeeLocker.t.sol` enumerates this contract's entire
///      external surface out of the compiled artifact and asserts it against a
///      hardcoded list, so ADDING a function to this file fails the test rather
///      than depending on a reviewer noticing. If you are here to add one, that
///      test is where the argument has to be made.
///
///      ---------------------------------------------------------------------
///      THE POSTURE IS CONDITIONAL. READ THIS BEFORE ADDING A HOOK.
///      ---------------------------------------------------------------------
///
///      This line launches with `hooks = address(0)`, and {bindPosition} REFUSES
///      any position whose pool names a hook. That refusal is not tidiness; it
///      is the condition under which "no rescue" is a safe design, and it is
///      enforced in code so that a later change cannot inherit the posture
///      without inheriting the condition.
///
///      No hook means no hook defect, so the permanence measured in
///      `AUDIT_HOOK_PERMANENCE.md` does not arise: there is no address whose
///      code can make this pool stop working. **THE DAY A HOOK IS ADDED TO THIS
///      LINE, THE RESCUE QUESTION MUST BE RE-DECIDED FROM SCRATCH**, because a
///      broken hook is not merely a dead pool. That audit measured, on the real
///      PositionManager:
///
///        - a hook that reverts in ONE direction leaves the pool buyable and
///          UNSELLABLE - a honeypot, not a dead market - and a size-gated one
///          looks healthy to a probe trade, so "is this pool broken?" is not
///          answerable by one test swap;
///        - a hook holding `AFTER_REMOVE_LIQUIDITY_RETURNS_DELTA` and taking as
///          little as 1 bps does not skim the fee stream, it makes the harvest
///          REVERT `SafeCastOverflow()`, because `_decrease` hands
///          `callerDelta - feesAccrued` to `SlippageCheck.validateMinOut` and
///          `SafeCast.toUint128` of a negative reverts. The last surviving
///          capability is bricked, not taxed;
///        - and the pool's identity contains the hook, so a corrected hook is a
///          DIFFERENT `PoolId` with no liquidity in it, and twenty-one routes to
///          the principal all refuse.
///
///      A hooked launch therefore needs its own decision about whether a rescue
///      path exists, made with those measurements in front of it. It does not
///      get to reach that decision by editing the check in {bindPosition}.
///
///      ---------------------------------------------------------------------
///      WHY THIS IS NOT `ArgusFeeLocker` WITH A DIFFERENT ADDRESS IN IT
///      ---------------------------------------------------------------------
///
///      `ArgusFeeLocker` is a **v3** locker. Its two outward calls are v3's
///      `positions(uint256)` and `collect((uint256,address,uint128,uint128))`,
///      and `AUDIT_HOOK_PERMANENCE.md` §B2 measured that NEITHER selector exists
///      on the deployed v4 PositionManager - a real clone of it, initialized
///      with the v4 PositionManager, cannot bind a v4 position at all. So this
///      is a new contract that inherits that one's discipline and none of its
///      calls.
///
///      TWO ABSENCES THAT DO NOT LOOK LIKE SECURITY AND ARE: `isValidSignature`
///      and `fallback()`. v4's PositionManager inherits `ERC721Permit_v4`, and
///      there are THREE entry points on it that resolve a CONTRACT owner's
///      signature through `IERC1271(owner).isValidSignature` - `permit`, the
///      Permit2-forwarding `permit` overload, and **`permitForAll`, which grants
///      a blanket operator over EVERY position the owner holds rather than one
///      token, and whose `owner` is a free argument**. Against an owner that
///      answers ERC-1271, sixty-five bytes of zeros is enough to plant an
///      approval. All three are unsatisfiable here for one reason: the call
///      finds nothing to hit and reverts. Both halves of that are load-bearing -
///      no ERC-1271 entry point, and no fallback standing in for one - because a
///      `fallback()` added for some innocent forwarding purpose would put the
///      whole lock one obliging return value away from being approvable, and it
///      would not look like it had touched the position at all.
///
///      AND NOTE WHAT THE PORTAL ACTUALLY DEPLOYS. An EIP-1167 minimal proxy
///      DOES have a fallback - that is the entire mechanism - so "this contract
///      has no fallback" is true of the implementation and FALSE of the clone.
///      The clone survives for a different reason: it `delegatecall`s
///      `isValidSignature` into an implementation that has neither that function
///      nor a fallback of its own, the inner call reverts, and the proxy
///      propagates. Both shapes are measured in
///      `test/fork/ArgusV4FeeLockerFork.t.sol`, with the attack shown WORKING
///      against an obliging owner in the same run.
///
///      NO `onERC721Received`, AND THAT IS A MEASUREMENT RATHER THAN AN
///      OVERSIGHT. v4's PositionManager mints with `_mint`, not `_safeMint`
///      (`V4_DESIGN_CONSTRAINTS.md` C-15), so custody of a v4 position forces
///      nothing onto this surface. The v3 locker carries one for a position
///      manager that might use `_safeMint`; on v4 that hook is dead code, and
///      dead code on a contract whose entire defence is a surface small enough
///      to enumerate is not free. Its absence also means a stranger cannot
///      `safeTransferFrom` an unrelated position in here - it reverts on the
///      receiver check - which is strictly better than accepting one and
///      stranding it.
///
///      NO `receive()`, FOR A REASON THAT IS SPECIFIC TO ARC AND WAS MEASURED.
///      Fees are taken and paid in the `0x3600` ERC-20 view of USDC, never
///      native. `PoolManager.take` on a non-zero-address currency issues a plain
///      `transfer(address,uint256)`, and C-19 measured that a `0x3600` credit
///      does NOT invoke the recipient's `receive()`: the PoolManager itself has
///      neither `receive()` nor `fallback()`, yet 39 real `0x3600` `Transfer`
///      logs land on it in successful transactions and it holds 22,730 USDC. So
///      the harvest path needs no payable entry point, and having one would only
///      accept value that {collect} - which distributes the amounts THIS call
///      moved, never a balance - would never pick up again. A contract whose
///      premise is "nothing leaves except fees" should not be able to accept
///      something it cannot pay out.
///
///      NO POOL ADDRESS, BECAUSE THERE IS NO POOL CONTRACT. Under v4 every pool
///      is a `PoolId` inside one singleton, so a stored `pool` address would
///      have to be the PoolManager - which is every pool at once - and would say
///      nothing (C-11). The `PoolId` is emitted in {PositionBound} instead,
///      which is what an indexer reads, and it costs no storage and no getter.
///
///      SCALES. The pool pays in raw pool units, which on Arc means the QUOTE
///      side (Arc's native-USDC view at {ArgusUnits-USDC}) arrives at 6 decimals
///      and the launched TOKEN side at 18. Those two numbers must never meet
///      without {ArgusUnits}. Every local here says which one it is.
///
///      ORDERING. `0x3600...0000` sits about 21% up the address space, so
///      roughly one launched token in five sorts BELOW the quote asset and the
///      pair comes out reversed. Nothing here may assume an ordering: it is read
///      once at {bindPosition} from the position's own `PoolKey` and cached.
contract ArgusV4FeeLocker is ReentrancyGuard {
    /// @dev v4-periphery action bytes, from `src/libraries/Actions.sol` at
    ///      `dce236d`. NOT VERIFIABLE BY GREP - `modifyLiquidities` takes one
    ///      opaque `bytes`, so the action bytes never appear as a selector
    ///      anywhere. They are verified the only way available: by executing
    ///      them against the real PositionManager and asserting that real fees
    ///      arrived and the principal did not move. A byte the deployed
    ///      PositionManager does not accept reverts `UnsupportedAction(uint256)`
    ///      = `0x5cda29d7`, which is a different failure from an authorisation
    ///      refusal, so a mis-transcribed byte cannot pass as a permission
    ///      problem.
    ///
    ///      Of the twenty-eight bytes that library defines, the deployed
    ///      PositionManager's `_handleAction` accepts fifteen. These are the
    ///      only two this contract will ever encode.
    uint8 private constant ACTION_DECREASE_LIQUIDITY = 0x01;
    uint8 private constant ACTION_TAKE_PAIR = 0x11;

    /// @dev Gas forwarded on each of the two fee pushes in {collect}.
    ///
    ///      DELIBERATELY NOT {ArgusConstants-PAYOUT_GAS_STIPEND}. That constant
    ///      is 30k because the dividend tracker pays a BATCH of holders in a
    ///      loop, where a tight stipend is what bounds the batch's total cost
    ///      and stops one griefer eating everybody else's gas. Here there are
    ///      exactly two recipients, both named at launch, so generosity costs
    ///      nothing per call and buys something real: a treasury that is a Safe,
    ///      a multisig, or a splitter gets paid on the spot instead of routinely
    ///      parking to {claimableNative18} and needing a second transaction.
    ///
    ///      A cap of some kind is still required. Without one, a recipient whose
    ///      `receive()` burns everything forwarded consumes 63/64 of the
    ///      remaining gas, and the 1/64 left over may not be enough to finish
    ///      {collect} - so an uncapped push lets a hostile recipient dictate an
    ///      absurd gas limit on a permissionless crank.
    uint256 private constant PUSH_GAS_STIPEND = 100_000;

    // ------------------------------------------------------------- storage --
    //
    // All of it. This is an EIP-1167 clone target, so nothing may be
    // `immutable`: an immutable lives in the IMPLEMENTATION's runtime code and
    // every clone would silently read the implementation's value - the same
    // treasury, the same creator, the same split, on every launch. That mistake
    // compiles and deploys and looks fine.

    /// @notice The ArgusPortal that created this clone. The only address that
    ///         may call {bindPosition}, and it may do so exactly once.
    address public portal;

    /// @notice Uniswap v4's PositionManager. Fixed at {initialize}.
    IV4PositionManager public positionManager;

    /// @notice Protocol fee destination. Fixed at {initialize} - there is
    ///         deliberately no setter, because a settable destination is a
    ///         permission, and this contract has no permissions.
    address public treasury;

    /// @notice The launch's creator, paid the rest of the quote side. Also fixed
    ///         forever: the split a buyer sees at launch is the split they keep.
    address public creator;

    /// @notice The treasury's cut of the QUOTE side, in bps. The creator gets
    ///         the remainder. 0..10000.
    uint16 public treasuryBps;

    /// @notice The locked v4 position's ERC-721 id. Zero until {bindPosition},
    ///         and zero is a safe sentinel: v4's PositionManager sets
    ///         `nextTokenId = 1` in its declaration and never issues 0.
    uint256 public positionId;

    /// @notice The launched token - the non-quote leg of the pair.
    address public token;

    /// @notice True when {ArgusUnits-USDC} is the pool's `currency0`, i.e. the
    ///         launched token sorts ABOVE it. Read from the position's own
    ///         `PoolKey` at bind time; see the ordering note on the contract.
    bool public quoteIsToken0;

    bool private _initialized;

    /// @notice Quote owed to an address whose push failed, in native 18dp.
    ///
    ///         MANDATORY ON ARC, not defensive. The chain enforces a blocklist
    ///         at runtime and below the EVM, so a native send to a blocklisted
    ///         address REVERTS inside the transaction. A recipient can also
    ///         become unpayable between the swap that earned the fee and the
    ///         crank that pays it. If either could revert {collect}, one bad
    ///         destination would freeze the other party's fees forever, on a
    ///         contract with no admin able to fix it.
    mapping(address account => uint256 amountNative18) public claimableNative18;

    // -------------------------------------------------------------- events --

    event Initialized(
        address indexed portal, address indexed treasury, address indexed creator, uint16 treasuryBps
    );

    /// @dev Carries the `PoolId` because v4 has no pool address to store. This
    ///      event is the only place the pool identity is published, and it is
    ///      deliberately not a getter - see the contract note.
    event PositionBound(uint256 indexed tokenId, address indexed token, bytes32 indexed poolId);

    event FeesCollected(address indexed caller, uint256 amount0, uint256 amount1);
    event QuotePaid(address indexed to, uint256 amountNative18);
    event QuotePayFailed(address indexed to, uint256 amountNative18);
    event QuoteClaimed(address indexed to, uint256 amountNative18);
    event TokenFeesBurned(uint256 amountTokens18);
    event TokenBurnFailed(uint256 amountTokens18);

    // -------------------------------------------------------------- errors --

    error InvalidTreasuryShare();
    error PositionAlreadyBound();
    error PositionNotBound();
    error NotPositionOwner();
    error PairMismatch();
    error WrongPosition();
    error NothingToClaim();
    error NativeTransferFailed();

    /// @dev Raised by {bindPosition} when the position's pool names a hook. See
    ///      the CONDITIONAL POSTURE note on the contract: this is the check that
    ///      keeps "no rescue" honest.
    error HookedPoolNotSupported(address hooks);

    /// @dev A position with no liquidity is a lock over nothing. Binding one
    ///      would publish a {PositionBound} that an indexer, a verifier or a
    ///      buyer would read as a locked launch.
    error PositionHasNoLiquidity();

    /// @dev Locks the implementation. A clone gets fresh storage and initializes
    ///      normally; the implementation itself can never be initialized, so
    ///      nobody can claim the address every clone points at.
    constructor() {
        _initialized = true;
    }

    // ------------------------------------------------------ initialization --

    /// @notice One-shot setup. `msg.sender` becomes the Portal.
    ///
    /// @dev CONSTRAINT ON THE CALLER: clone and initialize in the SAME
    ///      transaction. `portal` is taken from `msg.sender` rather than passed,
    ///      which is the safe direction (nobody can nominate themselves the
    ///      Portal of somebody else's locker) but it means an un-initialized
    ///      clone left sitting on chain is claimable by anyone. `_initialized`
    ///      guards a second call, not the first.
    ///
    ///      CONSEQUENCE FOR ANYONE VERIFYING A LOCK FROM OUTSIDE: a stranger can
    ///      clone this implementation and initialize it with themselves as
    ///      `portal` and a position manager of their choosing, producing an
    ///      address with this contract's exact codehash whose "lock" secures
    ///      nothing. The codehash is therefore NOT proof that a launch's LP is
    ///      locked. The Portal's own record of which locker belongs to which
    ///      launch is the only authoritative answer, and the position it guards
    ///      is the one {positionId} names.
    ///
    ///      NO PERMIT2 ALLOWANCES ARE ARMED HERE, AND NONE ARE NEEDED. C-16
    ///      measured a holder with a Permit2 allowance of exactly `0` collecting
    ///      49,999 units of real fees from a position minted for it by a
    ///      separate armed party: Permit2 is consulted when the PositionManager
    ///      settles a debt owed by a caller other than itself, i.e. on the MINT.
    ///      Collecting only TAKES. Arming allowances on this contract "so it can
    ///      collect" would be standing spend authority granted for nothing.
    function initialize(
        IV4PositionManager positionManager_,
        address treasury_,
        address creator_,
        uint16 treasuryBps_
    ) external {
        if (_initialized) revert ArgusErrors.AlreadyInitialized();
        _initialized = true;

        // Both destinations are required non-zero even when their share is
        // currently zero. A `.call{value:}` to address(0) SUCCEEDS and destroys
        // the funds, so a zero address here is not an inert default - it is a
        // silent burn of somebody's fee stream, and there is no setter to fix it
        // afterwards.
        if (address(positionManager_) == address(0) || treasury_ == address(0) || creator_ == address(0)) {
            revert ArgusErrors.ZeroAddress();
        }
        if (treasuryBps_ > ArgusConstants.BPS) revert InvalidTreasuryShare();

        portal = msg.sender;
        positionManager = positionManager_;
        treasury = treasury_;
        creator = creator_;
        treasuryBps = treasuryBps_;

        emit Initialized(msg.sender, treasury_, creator_, treasuryBps_);
    }

    /// @notice Record which position this locker guards. One-shot, Portal only.
    ///
    /// @dev Called immediately after the Portal mints the position with
    ///      `owner = address(this)`.
    ///
    ///      THE POSITION IS THE AUTHORITY, not the arguments. Everything this
    ///      function stores is read out of the PositionManager's own
    ///      `getPoolAndPositionInfo`, and `token_` is a CROSS-CHECK against it
    ///      rather than an input that is trusted. Taking the ordering from an
    ///      argument instead would let a Portal bug that passes a mismatched
    ///      token invert every payout - the treasury paid in launched tokens and
    ///      the USDC burned - with nothing on chain looking wrong.
    ///
    ///      There is no `pool_` argument, because v4 has no pool contract to
    ///      pass. The pair, the fee tier, the tick spacing and the hook are all
    ///      fields of the position's `PoolKey`, and the `PoolId` is derived from
    ///      it here rather than supplied.
    ///
    /// @param tokenId the v4 position NFT this locker will guard, forever
    /// @param token_  the launched token the Portal believes this position is
    ///                for; checked against the pool, never trusted
    function bindPosition(uint256 tokenId, address token_) external {
        if (msg.sender != portal) revert ArgusErrors.OnlyPortal();
        if (positionId != 0) revert PositionAlreadyBound();
        if (tokenId == 0 || token_ == address(0)) revert WrongPosition();

        IV4PositionManager posm = positionManager;

        // The locker must already hold it. Binding a position owned by someone
        // else would advertise a lock that does not exist, and {collect} would
        // revert on the PositionManager's own `onlyIfApproved` check anyway.
        if (posm.ownerOf(tokenId) != address(this)) revert NotPositionOwner();

        (V4PoolKey memory key,) = posm.getPoolAndPositionInfo(tokenId);

        // THE CONDITION THE WHOLE NO-RESCUE POSTURE RESTS ON. See the contract
        // note. This is not "we do not support hooks yet"; it is "the argument
        // for having no rescue function has only been made for an unhooked
        // pool", and the check exists so that changing the premise cannot
        // happen without changing this line.
        if (key.hooks != address(0)) revert HookedPoolNotSupported(key.hooks);

        // Exactly {token_, USDC}, in whichever order they sorted.
        bool quoteIs0 = key.currency0 == ArgusUnits.USDC;
        if (quoteIs0) {
            if (key.currency1 != token_) revert PairMismatch();
        } else if (key.currency0 != token_ || key.currency1 != ArgusUnits.USDC) {
            revert PairMismatch();
        }

        // An empty position is a lock over nothing, and it is publishable: the
        // event below is what an indexer or a buyer reads as "the LP is locked".
        // Cheap to check once, impossible to correct afterwards.
        if (posm.getPositionLiquidity(tokenId) == 0) revert PositionHasNoLiquidity();

        positionId = tokenId;
        token = token_;
        quoteIsToken0 = quoteIs0;

        // `keccak256(abi.encode(key))` is v4's `PoolId` - see
        // `v4-core/src/types/PoolId.sol`, which hashes the five-word struct in
        // place. Derived here rather than accepted as an argument.
        emit PositionBound(tokenId, token_, keccak256(abi.encode(key)));
    }

    // ------------------------------------------------------------- collect --

    /// @notice Harvest the position's accrued swap fees and distribute them.
    ///         Permissionless: anyone may crank it, and a caller earns nothing
    ///         for doing so beyond whatever share they already hold.
    ///
    /// @return amount0 raw units of the pool's `currency0`
    /// @return amount1 raw units of the pool's `currency1`
    ///
    /// @dev V4 HAS NO `collect`. The harvest is a `DECREASE_LIQUIDITY` of ZERO
    ///      liquidity - which settles the position's fee growth without touching
    ///      principal - followed by `TAKE_PAIR`, which moves both positive
    ///      deltas out to this contract. That literal zero is a constant in
    ///      bytecode and there is no caller-supplied path to it: {collect} takes
    ///      no arguments, and Solidity ignores trailing calldata on a
    ///      zero-argument function, so appending a word does not reach it.
    ///
    ///      THE MINIMUMS ARE ZERO AND THAT IS CORRECT HERE, NOT LAX. The
    ///      PositionManager checks slippage on `liquidityDelta - feesAccrued`,
    ///      the PRINCIPAL returned, which for a zero-liquidity decrease is
    ///      exactly zero. A non-zero minimum would revert every harvest. (On a
    ///      pool with a liquidity-taking hook that same quantity goes NEGATIVE
    ///      and `SafeCast.toUint128` reverts the harvest outright - which is one
    ///      of the reasons {bindPosition} refuses a hooked pool.)
    ///
    ///      AMOUNTS ARE MEASURED, NOT REPORTED. `modifyLiquidities` returns
    ///      nothing, so the two figures below are balance deltas taken across
    ///      the call. That is the stronger instrument anyway: C-2 measured that
    ///      v4 does not verify what a recipient RECEIVED - a currency may
    ///      short-change the taker on the way out and nothing reverts - so a
    ///      delta is an instruction, and only a balance is a receipt.
    ///
    ///      A DELTA, NEVER A BALANCE. This contract's own USDC holding also
    ///      contains every parked {claimableNative18}, because on Arc the quote
    ///      asset IS the native balance. Distributing what it HOLDS would re-pay
    ///      other people's parked fees to whoever cranks next, and the last
    ///      claimer would find the money gone. Do not "simplify" this to a
    ///      balance read.
    ///
    ///      Returns POOL-ORDERED raw amounts, not (quote, token). The ordering
    ///      is not fixed on Arc, so a caller that wants the quote side reads
    ///      {quoteIsToken0} and picks. Do not "helpfully" reorder it later: the
    ///      two legs carry different SCALES, 6dp on the quote and 18dp on the
    ///      launched token, so a reader built against a reordered return would
    ///      be off by a factor of 1e12 on whichever pair sorted the other way.
    ///
    ///      A crank with nothing accrued must SUCCEED, not revert: this is
    ///      called speculatively by keepers and folded into other flows, and a
    ///      revert on zero turns "nothing to do" into a failed transaction. It
    ///      does succeed - the PositionManager's own `_take` returns early on a
    ///      zero amount rather than calling the PoolManager.
    ///
    ///      FEES CAN ARRIVE WITHOUT A SWAP. `PoolManager.donate` credits fee
    ///      growth to in-range liquidity, from a stranger, with no hook involved
    ///      - `AUDIT_HOOK_PERMANENCE.md` §R1 measured a third harvest returning
    ///      `5e18` on a pool whose trading was dead. Nothing here assumes a swap
    ///      happened; the harvest reads whatever the position has accrued.
    function collect() external nonReentrant returns (uint256 amount0, uint256 amount1) {
        uint256 tokenId = positionId;
        if (tokenId == 0) revert PositionNotBound();

        bool quoteIs0 = quoteIsToken0;
        address token_ = token;
        (address currency0, address currency1) =
            quoteIs0 ? (ArgusUnits.USDC, token_) : (token_, ArgusUnits.USDC);

        uint256 quoteBefore6 = IERC20(ArgusUnits.USDC).balanceOf(address(this));
        uint256 tokenBefore18 = IERC20(token_).balanceOf(address(this));

        bytes memory actions = abi.encodePacked(ACTION_DECREASE_LIQUIDITY, ACTION_TAKE_PAIR);
        bytes[] memory params = new bytes[](2);
        // (tokenId, liquidity, amount0Min, amount1Min, hookData). The zero
        // liquidity is the whole point; see the note above.
        params[0] = abi.encode(tokenId, uint256(0), uint128(0), uint128(0), bytes(""));
        // (currency0, currency1, recipient).
        params[1] = abi.encode(currency0, currency1, address(this));

        positionManager.modifyLiquidities(abi.encode(actions, params), block.timestamp);

        uint256 quoteUsdc6 = IERC20(ArgusUnits.USDC).balanceOf(address(this)) - quoteBefore6;
        uint256 tokenFees18 = IERC20(token_).balanceOf(address(this)) - tokenBefore18;

        (amount0, amount1) = quoteIs0 ? (quoteUsdc6, tokenFees18) : (tokenFees18, quoteUsdc6);

        emit FeesCollected(msg.sender, amount0, amount1);

        _splitQuote(quoteUsdc6);
        _burnTokenSide();
    }

    /// @dev Splits THIS call's quote proceeds. Never `address(this).balance`;
    ///      see the note on {collect}.
    ///
    ///      The split is computed in 6dp and only then scaled up, so both halves
    ///      are exact 1e12 multiples that sum to the input with nothing lost to
    ///      rounding. Doing it the other way round leaves sub-1e12 residue that
    ///      is unrepresentable in the ERC-20 view and unaccounted for here.
    function _splitQuote(uint256 quoteUsdc6) private {
        if (quoteUsdc6 == 0) return;

        uint256 treasuryUsdc6 = (quoteUsdc6 * treasuryBps) / ArgusConstants.BPS;
        // Remainder, not a second multiplication: rounding can only ever go to
        // the creator, and the two halves are guaranteed to sum to the whole.
        uint256 creatorUsdc6 = quoteUsdc6 - treasuryUsdc6;

        _push(treasury, ArgusUnits.toNative18(treasuryUsdc6));
        _push(creator, ArgusUnits.toNative18(creatorUsdc6));
    }

    /// @dev Push, or park. Never reverts - see {claimableNative18} for why that
    ///      is a hard requirement on Arc rather than politeness.
    ///
    ///      No unwrap step anywhere in here: Arc has no wrapped native, and the
    ///      USDC the PoolManager just paid us IS a native credit at 1e12 the
    ///      size, so it goes straight back out as `{value:}`.
    function _push(address to, uint256 amountNative18) private {
        if (amountNative18 == 0) return;

        (bool ok,) = to.call{value: amountNative18, gas: PUSH_GAS_STIPEND}("");
        if (ok) {
            emit QuotePaid(to, amountNative18);
        } else {
            claimableNative18[to] += amountNative18;
            emit QuotePayFailed(to, amountNative18);
        }
    }

    /// @dev Burns the launched-token side of the fees.
    ///
    ///      WHY BURN. Fees arrive in both assets, and the token side has no
    ///      honest recipient. Paying it to the treasury or the creator would
    ///      hand them a stream of tokens whose only use is selling back into the
    ///      pool the fee came from - a perpetual, protocol-run sell pressure on
    ///      every launch, which is exactly what the single-sided design is
    ///      trying not to be. Burning makes the token side deflationary instead,
    ///      so it accrues to every holder rather than to two addresses.
    ///
    ///      Burned to {ArgusConstants-DEAD} rather than address(0) because OZ's
    ///      ERC20 reverts on transfers to the zero address.
    ///
    ///      Non-reverting, like the quote pushes, and for the same reason: a
    ///      token whose transfer can fail must not be able to brick the only
    ///      path the quote fees have out. If the burn fails the tokens simply
    ///      stay here, which - given there is no withdraw and never will be - is
    ///      a burn by a slower route.
    ///
    ///      Burns the locker's whole token BALANCE rather than the amount just
    ///      measured, and the balance is deliberately the authority. It retries
    ///      a burn that failed earlier, and it stays correct if a token-level
    ///      tax skimmed the payout below the measured figure. Nothing is taken
    ///      by doing so, because the locker has no other use for the launched
    ///      token and no way to spend it.
    ///
    ///      The one visible consequence: a third party can inflate
    ///      {TokenFeesBurned} by donating tokens here, since a donation is
    ///      indistinguishable from a fee and gets burned with the rest. They are
    ///      burning their own tokens to do it, so it is a curiosity for an
    ///      indexer rather than an attack - but read the event as "what was
    ///      burned", never as "what the position earned".
    function _burnTokenSide() private {
        address token_ = token;
        uint256 burnTokens18 = IERC20(token_).balanceOf(address(this));
        if (burnTokens18 == 0) return;

        (bool ok, bytes memory ret) =
            token_.call(abi.encodeWithSelector(IERC20.transfer.selector, ArgusConstants.DEAD, burnTokens18));
        // A token that returns nothing is still a valid ERC-20; one that returns
        // `false` is a failure that did not revert. Both have to be handled or a
        // "successful" burn moves nothing.
        if (ok && (ret.length == 0 || abi.decode(ret, (bool)))) {
            emit TokenFeesBurned(burnTokens18);
        } else {
            emit TokenBurnFailed(burnTokens18);
        }
    }

    // --------------------------------------------------------------- claim --

    /// @notice Withdraw the caller's parked quote balance.
    ///
    /// @dev Pull-only and self-service: it pays `msg.sender` and nobody else, so
    ///      it cannot be used to force funds at an address that refused them.
    ///      Zeroed before the send, and `nonReentrant` shares its guard with
    ///      {collect}, so a hostile `receive()` can neither double-claim nor
    ///      re-enter the harvest mid-distribution.
    ///
    ///      Forwards all remaining gas, unlike the pushes in {collect}: the
    ///      caller chose to make this call and is paying for it, so there is
    ///      nobody to grief but themselves.
    function claim() external nonReentrant returns (uint256 amountNative18) {
        amountNative18 = claimableNative18[msg.sender];
        if (amountNative18 == 0) revert NothingToClaim();
        claimableNative18[msg.sender] = 0;

        (bool ok,) = msg.sender.call{value: amountNative18}("");
        if (!ok) revert NativeTransferFailed();

        emit QuoteClaimed(msg.sender, amountNative18);
    }
}
