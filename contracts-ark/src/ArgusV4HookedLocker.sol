// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

import {IV4PositionManager, V4PoolKey} from "./ArgusV4FeeLocker.sol";
import {ArgusV4HookFlags} from "./ArgusV4TaxHook.sol";
import {ArgusUnits} from "./libraries/ArgusUnits.sol";
import {ArgusErrors} from "./types/ArgusTypes.sol";

/// @notice The one Permit2 function this locker calls.
/// @dev Allowance-transfer half only. `PositionManager.permit2()` returns this
///      address, and POSM settles a debt owed by a caller other than itself
///      through `permit2.transferFrom` - so an add that pays needs an approval
///      HERE as well as on the token itself.
interface IPermit2Approve {
    function approve(address token, address spender, uint160 amount, uint48 expiration) external;
}

/// @title ArgusV4HookedLocker
/// @notice Permanent vault for ONE hooked launch's Uniswap v4 position.
///
/// @dev THIS IS `ArgusV4FeeLocker` WITH ITS ONE REFUSAL INVERTED AND ITS PAYOUT
///      SURFACE REMOVED. Read that contract first; everything it says about why
///      a locker is defined by the functions it does not have applies here
///      verbatim and is not repeated.
///
///      ------------------------------------------------------------------
///      🔴 WHY THIS FILE EXISTS RATHER THAN A FLAG ON THE FROZEN ONE
///      ------------------------------------------------------------------
///      `ArgusV4FeeLocker.bindPosition` reverts `HookedPoolNotSupported` on any
///      position whose pool names a hook, and its own natspec says exactly why
///      that line is there and what has to happen before it moves:
///
///        "This is not 'we do not support hooks yet'; it is 'the argument for
///         having no rescue function has only been made for an unhooked pool',
///         and the check exists so that changing the premise cannot happen
///         without changing this line. **THE DAY A HOOK IS ADDED TO THIS LINE,
///         THE RESCUE QUESTION MUST BE RE-DECIDED FROM SCRATCH.** … A hooked
///         launch therefore needs its own decision about whether a rescue path
///         exists, made with those measurements in front of it. It does not get
///         to reach that decision by editing the check in {bindPosition}."
///
///      That contract is frozen, audited, and its deploy PR is open. It is not
///      edited. The decision is re-made here, in a new contract, with the three
///      measurements it names in front of it - and §7 of
///      `ARGUS_V4_HOOKED_LINE_REPORT.md` is where it is argued at length. The
///      answer is:
///
///      **STILL NO RESCUE.** Not because the hooked risk is smaller - it is
///      strictly larger - but because a rescue path and a rug path are THE SAME
///      FUNCTION. `SPIKE_HOOK_CARDINALITY.md` Q1.4 states it plainly and this
///      contract does not get to wish it away: *"The same launch with a locker
///      that had any authorised relocation path would be fixable — and would, by
///      exactly the same function, be rug-able. The permanence and the lock are
///      the same property."* A single-sided launch puts the WHOLE supply in one
///      position the creator never funded; the only thing standing between that
///      and a rug is that nothing can move it. Adding a `decrease` gated on
///      "the hook is broken" needs an on-chain definition of broken, and
///      `AUDIT_HOOK_PERMANENCE.md` measured that there is not one: a hook that
///      reverts in ONE direction leaves the pool buyable and unsellable, and a
///      size-gated one looks healthy to a probe trade, so "is this pool broken?"
///      is not answerable by one test swap.
///
///      What bounds the risk instead is CARDINALITY, and it is bounded before
///      this contract is reached: the hook is deployed once per launch, so a
///      defect costs one token rather than every token the line ever launched.
///      That is the whole of the mitigation and it is stated as such rather than
///      dressed up.
///
///      ------------------------------------------------------------------
///      🔴 THE ONE CHECK THAT KEEPS THE HARVEST ALIVE
///      ------------------------------------------------------------------
///      {bindPosition} asserts the bound pool's hook carries EXACTLY
///      {ArgusV4HookFlags-REQUIRED} - `0x2044` - in its low 14 bits.
///
///      That single line is the most valuable guard in this file and it is worth
///      being explicit about what it buys. `AUDIT_HOOK_PERMANENCE.md` route 20
///      measured that a hook holding `AFTER_REMOVE_LIQUIDITY_RETURNS_DELTA` and
///      taking as little as ONE BASIS POINT does not skim the fee stream - it
///      makes {collect} REVERT `SafeCastOverflow()` = `0x93dafdf1`, because
///      v4-periphery's `_decrease` hands `callerDelta - feesAccrued` to
///      `SlippageCheck.validateMinOut` and `SafeCast.toUint128` of a negative
///      reverts. C-13 measured that the fee harvest is the LAST capability that
///      survives a pool whose hook has broken, and it survives only because a
///      SWAP-ONLY hook is not on the `modifyLiquidity` path at all.
///
///      So: the mask assertion is what guarantees this locker is never bound
///      behind a hook that sits on its own collect path. C-5 is why an address
///      mask is a sufficient proof - permissions ARE the address, exactly, all
///      fourteen bits - and C-21 is why it is read from the DEPLOYED address
///      rather than from any `getHookPermissions()` the hook might claim: Hook B
///      on Arc implements all ten `IHooks` entry points while its address
///      permits six.
///
///      ------------------------------------------------------------------
///      WHAT WAS REMOVED, AND WHY THE SURFACE GOT SMALLER RATHER THAN BIGGER
///      ------------------------------------------------------------------
///      The frozen locker splits the quote leg between two named addresses,
///      pushes with a stipend, parks failures in `claimableNative18`, exposes a
///      `claim()`, and burns the token leg. NONE of that is here. This line has a
///      four-bucket allocation that governs BOTH revenue streams, and it lives in
///      one place - {ArgusV4HookedSplitter} - so this contract's whole job is
///      harvest-and-forward. Five behaviours and two entry points became one
///      private `_forward`.
///
///      Measured off the compiled artifacts rather than recalled, in THIS run
///      rather than quoted from the last one: `ArgusV4FeeLocker` has THIRTEEN
///      external functions and no `receive()`; this has THIRTEEN and no
///      `receive()`. It drops `claim`, `claimableNative18`, `creator`,
///      `treasury` and `treasuryBps`, and adds `hook`, `splitter`, `quoteAsset`,
///      `poolId` and {addLiquidity}.
///
///      🔴 {addLiquidity} IS NEW IN THE VALUE-MODEL REWORK AND IT IS THE ONLY
///      FUNCTION EVER ADDED TO THIS CONTRACT. The VALUE-MOVING surface therefore
///      goes from `collect` alone to `collect` and an ADD-ONLY entry point that
///      the splitter is the only caller of. That is still smaller than the
///      hookless locker's `collect` + `claim`, and the direction is the point:
///      the one thing that can be done to the position is INCREASE it. Its own
///      natspec argues why that preserves the property that matters and states
///      plainly what it does not.
///
///      (C-18's "15 functions, 1 receive" is the **v3** `ArgusFeeLocker`, and
///      re-measured this run it is 15 - but it does not describe either v4
///      contract. It is easy to quote at the wrong one.)
///
///      ------------------------------------------------------------------
///      NO `receive()`, NO `onERC721Received`, NO `isValidSignature`, NO
///      `fallback()`
///      ------------------------------------------------------------------
///      All four absences are inherited from the frozen locker together with
///      their measurements - C-15 (v4's POSM mints with `_mint`, not
///      `_safeMint`), C-19 (a `0x3600` credit does not invoke `receive()`), and
///      C-14 plus `AUDIT_HOOK_PERMANENCE.md` §B3 (three ERC-1271-gated routes,
///      including `permitForAll`, all unsatisfiable for one reason: the call
///      finds nothing to hit and reverts). `test/unit/ArgusV4HookedLocker.t.sol`
///      enumerates this contract's entire external surface out of the compiled
///      artifact and asserts it against a hardcoded list, so ADDING a function
///      here fails a test rather than depending on a reviewer noticing.
contract ArgusV4HookedLocker is ReentrancyGuard {
    // ------------------------------------------------------------ constants --

    /// @dev v4-periphery action bytes. NOT VERIFIABLE BY GREP - `modifyLiquidities`
    ///      takes one opaque `bytes`, so these never appear as a selector
    ///      anywhere. Verified the only way available: by executing them against
    ///      the real PositionManager and asserting that real fees arrived and the
    ///      principal did not move. A byte the deployed PositionManager does not
    ///      accept reverts `UnsupportedAction(uint256)` = `0x5cda29d7`, which is a
    ///      different failure from an authorisation refusal.
    uint8 private constant ACTION_INCREASE_LIQUIDITY = 0x00;
    uint8 private constant ACTION_DECREASE_LIQUIDITY = 0x01;
    uint8 private constant ACTION_TAKE_PAIR = 0x11;

    /// @dev `CLOSE_CURRENCY`. Settles a debt or takes a credit, whichever the
    ///      open delta turns out to be - and the add needs both, because
    ///      `INCREASE_LIQUIDITY` nets the principal it owes against any fee the
    ///      position has accrued. VERIFIED BY EXECUTION, like the other three:
    ///      `SETTLE_PAIR` was tried first and reverted `DeltaNotNegative` =
    ///      `0x3351b260` on a leg whose accrued fee exceeded its share of the
    ///      principal, on a real position on Arc. `SPIKE_V4_ADD_ONLY` records
    ///      the transcript.
    uint8 private constant ACTION_CLOSE_CURRENCY = 0x12;

    /// @dev The canonical Permit2. `PositionManager._pay` settles a debt owed by
    ///      a caller other than itself through `permit2.transferFrom`, so a
    ///      POSM-custody contract that PAYS needs an approval here as well as on
    ///      the token. {ArgusV4HookedPortal-_armApprovals} does the same thing
    ///      for the mint; this is that pattern, for the add.
    address internal constant PERMIT2 = 0x000000000022D473030F116dDEE9F6B43aC78BA3;

    // -------------------------------------------------------------- storage --
    //
    // Nothing is `immutable`: this is an EIP-1167 clone target, and an immutable
    // lives in the IMPLEMENTATION's runtime code so every clone would read the
    // implementation's value. `ArgusTaxToken`'s header records that mistake.

    /// @notice The Portal that deployed this locker.
    address public portal;

    IV4PositionManager public positionManager;

    /// @notice The hook this locker's pool is REQUIRED to name.
    address public hook;

    /// @notice Where every harvested fee is forwarded, unsplit.
    address public splitter;

    /// @notice Arc's `0x3600` ERC-20 view of USDC.
    address public quoteAsset;

    /// @notice The guarded position. Zero until bound; written once.
    uint256 public positionId;

    /// @notice The launched token, read out of the position's own `PoolKey`.
    address public token;

    /// @notice Whether the quote asset sorted as `currency0`.
    bool public quoteIsToken0;

    bool private _initialized;

    // --------------------------------------------------------------- events --

    event Initialized(address indexed portal, address indexed hook, address indexed splitter);
    event PositionBound(uint256 indexed tokenId, address indexed token, bytes32 indexed poolId);
    event FeesCollected(address indexed caller, uint256 amount0, uint256 amount1);
    /// @notice A principal add. `liquidityBefore`/`liquidityAfter` are read off
    ///         the PositionManager either side of the call, so "it only ever
    ///         increases" is a measurement rather than a claim about an action
    ///         byte.
    event PrincipalAdded(
        uint128 liquidityBefore, uint128 liquidityAfter, uint256 pulledQuote6, uint256 pulledToken18
    );
    event PrincipalAddFailed(uint256 pulledQuote6, uint256 pulledToken18);

    event Forwarded(address indexed currency, uint256 amount);
    event ForwardFailed(address indexed currency, uint256 amount);

    // --------------------------------------------------------------- errors --

    error PositionAlreadyBound();
    error PositionNotBound();
    error NotPositionOwner();
    error PairMismatch();
    error WrongPosition();
    error PositionHasNoLiquidity();
    error NotSplitter();
    error NothingToAdd();
    error PullFailed();
    error TransferOrApproveFailed();

    /// @dev 🔴 THE ADD-ONLY ASSERTION. Unreachable by construction - the action
    ///      byte is a constant in this contract's bytecode and `tokenId` is this
    ///      contract's own storage - and it is here for the case where that
    ///      reasoning is wrong about a PositionManager nobody re-read. `ML6`
    ///      mutates {addLiquidity}'s action byte to `DECREASE_LIQUIDITY` and this
    ///      is the line that catches it.
    error LiquidityDecreased(uint128 before, uint128 afterwards);

    /// @dev The bound pool names a hook other than this launch's.
    error WrongHook(address got, address want);

    /// @dev 🔴 The launch's hook carries permission bits this locker's whole
    ///      harvest posture forbids. See the contract note - a liquidity-permissioned
    ///      hook does not skim the fee stream, it bricks it.
    error HookPermissionsRejected(uint160 mask);

    // ----------------------------------------------------------- constructor --

    /// @dev Locks the implementation, for the reason the frozen locker's
    ///      `AUDIT_HOOK_PERMANENCE.md` §B3 records: an un-initialized clone left
    ///      on chain is claimable by anyone, and whoever claims it chooses the
    ///      `positionManager`. The Portal clones and initializes in one
    ///      transaction.
    constructor() {
        _initialized = true;
    }

    // ----------------------------------------------------------- initialize --

    function initialize(
        IV4PositionManager positionManager_,
        address hook_,
        address splitter_,
        address quoteAsset_
    ) external {
        if (_initialized) revert ArgusErrors.AlreadyInitialized();
        _initialized = true;

        if (
            address(positionManager_) == address(0) || hook_ == address(0) || splitter_ == address(0)
                || quoteAsset_ == address(0)
        ) revert ArgusErrors.ZeroAddress();

        portal = msg.sender;
        positionManager = positionManager_;
        hook = hook_;
        splitter = splitter_;
        quoteAsset = quoteAsset_;

        emit Initialized(msg.sender, hook_, splitter_);
    }

    // --------------------------------------------------------- bindPosition --

    /// @notice Record which position this locker guards. One-shot, Portal only.
    ///
    /// @dev THE POSITION IS THE AUTHORITY, not the arguments - everything stored
    ///      here is read out of the PositionManager's own
    ///      `getPoolAndPositionInfo`, and `token_` is a CROSS-CHECK against it
    ///      rather than an input that is trusted. That is the frozen locker's
    ///      discipline and the reason is unchanged: taking the ordering from an
    ///      argument would let a Portal bug that passes a mismatched token invert
    ///      every payout, with nothing on chain looking wrong.
    function bindPosition(uint256 tokenId, address token_) external {
        if (msg.sender != portal) revert ArgusErrors.OnlyPortal();
        if (positionId != 0) revert PositionAlreadyBound();
        if (tokenId == 0 || token_ == address(0)) revert WrongPosition();

        // 🔴 FIRST, AND BEFORE THE POSITION IS EVEN READ: THE CHECK THAT KEEPS
        // {collect} ALIVE. It is a property of the CONFIGURED hook's address and
        // of nothing else, so it needs no position and is ordered first - which
        // is also what makes it reachable by a test that does not have to
        // manufacture custody of an NFT to get to it. Read off the DEPLOYED
        // address, which C-5 makes authoritative and C-21 makes the only thing
        // that is. See the contract note for what a liquidity bit would do.
        address want = hook;
        uint160 mask = uint160(want) & ArgusV4HookFlags.ALL_MASK;
        if (mask != ArgusV4HookFlags.REQUIRED) revert HookPermissionsRejected(mask);

        IV4PositionManager posm = positionManager;

        if (posm.ownerOf(tokenId) != address(this)) revert NotPositionOwner();

        (V4PoolKey memory key,) = posm.getPoolAndPositionInfo(tokenId);

        // THE INVERSION. The frozen locker refuses any hook; this one refuses
        // any hook but its own launch's.
        if (key.hooks != want) revert WrongHook(key.hooks, want);

        // Exactly {token_, quote}, in whichever order they sorted.
        address quote = quoteAsset;
        bool quoteIs0 = key.currency0 == quote;
        if (quoteIs0) {
            if (key.currency1 != token_) revert PairMismatch();
        } else if (key.currency0 != token_ || key.currency1 != quote) {
            revert PairMismatch();
        }

        // An empty position is a lock over nothing, and it is publishable: the
        // event below is what an indexer or a buyer reads as "the LP is locked".
        if (posm.getPositionLiquidity(tokenId) == 0) revert PositionHasNoLiquidity();

        positionId = tokenId;
        token = token_;
        quoteIsToken0 = quoteIs0;

        emit PositionBound(tokenId, token_, keccak256(abi.encode(key)));
    }

    // -------------------------------------------------------------- collect --

    /// @notice Harvest the position's accrued 1% LP fees and forward both legs
    ///         to the splitter. Permissionless.
    ///
    /// @return amount0 raw units of the pool's `currency0`
    /// @return amount1 raw units of the pool's `currency1`
    ///
    /// @dev V4 HAS NO `collect`. The harvest is a `DECREASE_LIQUIDITY` of ZERO
    ///      liquidity followed by `TAKE_PAIR`. THAT LITERAL ZERO IS A CONSTANT IN
    ///      BYTECODE and there is no caller-supplied path to it: {collect} takes
    ///      no arguments, and `AUDIT_HOOK_PERMANENCE.md` §B4 measured that
    ///      Solidity ignores trailing calldata on a zero-argument function -
    ///      `collect()` called with `1`, `5e15`, `1e18` and `type(uint256).max`
    ///      appended all succeeded with the position's liquidity UNCHANGED, and
    ///      the control with the liquidity as a real parameter empties it.
    ///
    ///      THE MINIMUMS ARE ZERO AND THAT IS CORRECT HERE, NOT LAX. The
    ///      PositionManager checks slippage on `liquidityDelta - feesAccrued`,
    ///      the PRINCIPAL returned, which for a zero-liquidity decrease is
    ///      exactly zero; a non-zero minimum would revert every harvest.
    ///
    ///      AMOUNTS ARE MEASURED, NOT REPORTED. `modifyLiquidities` returns
    ///      nothing, and C-2 measured that v4 does not verify what a recipient
    ///      RECEIVED - a currency may short-change the taker and nothing reverts
    ///      - so a delta is an instruction and only a balance is a receipt.
    ///
    ///      A CRANK WITH NOTHING ACCRUED MUST SUCCEED, not revert; it is called
    ///      speculatively. It does - the PositionManager's `_take` returns early
    ///      on a zero amount.
    ///
    ///      🔴 THE HOOK IS NOT ON THIS PATH, AND {bindPosition} IS WHAT
    ///      GUARANTEES IT. C-13: a swap-only hook is not called on
    ///      `modifyLiquidity`, so this harvest still works on a pool whose hook
    ///      has broken - Q1.5 measured `49999` USDC units collected from a pool
    ///      that could no longer be traded in either direction. It is the last
    ///      thing that survives, and the mask check is why it cannot be taken
    ///      away.
    ///
    ///      FEES CAN ARRIVE WITHOUT A SWAP. `PoolManager.donate` credits fee
    ///      growth to in-range liquidity from a stranger with no hook involved -
    ///      and on THIS line it is not only a stranger: the splitter's own
    ///      liquidity bucket donates here by design. Nothing below assumes a swap
    ///      happened; the harvest reads whatever the position has accrued.
    function collect() external nonReentrant returns (uint256 amount0, uint256 amount1) {
        uint256 tokenId = positionId;
        if (tokenId == 0) revert PositionNotBound();

        address quote = quoteAsset;
        address token_ = token;
        bool quoteIs0 = quoteIsToken0;
        (address currency0, address currency1) = quoteIs0 ? (quote, token_) : (token_, quote);

        uint256 quoteBefore6 = IERC20(quote).balanceOf(address(this));
        uint256 tokenBefore18 = IERC20(token_).balanceOf(address(this));

        _harvest(tokenId, currency0, currency1);

        uint256 quoteUsdc6 = IERC20(quote).balanceOf(address(this)) - quoteBefore6;
        uint256 tokenFees18 = IERC20(token_).balanceOf(address(this)) - tokenBefore18;

        (amount0, amount1) = quoteIs0 ? (quoteUsdc6, tokenFees18) : (tokenFees18, quoteUsdc6);

        emit FeesCollected(msg.sender, amount0, amount1);

        _forward();
    }

    /// @dev Send everything this locker holds to the splitter.
    ///
    /// @dev 🔴 THE WHOLE BALANCE, NOT THE AMOUNT JUST MEASURED, AND THE BALANCE
    ///      IS DELIBERATELY THE AUTHORITY. That is the frozen locker's
    ///      `_burnTokenSide` reasoning applied to both legs: it retries a
    ///      forward that failed earlier, and it stays correct if anything
    ///      skimmed the payout below the measured figure. Nothing is taken by
    ///      doing so, because this contract has no other use for either asset
    ///      and no way to spend it - there is no withdraw and never will be.
    ///
    ///      The one visible consequence, stated as the frozen locker states its
    ///      own: a third party can inflate {Forwarded} by donating either asset
    ///      to this address, since a donation is indistinguishable from a fee.
    ///      They are giving their own money away to do it, so it is a curiosity
    ///      for an indexer rather than an attack - but read {Forwarded} as "what
    ///      was forwarded", never as "what the position earned". {FeesCollected}
    ///      is the number that means the latter.
    ///
    ///      NON-REVERTING, like every payout on this line. A splitter that could
    ///      refuse a transfer must not be able to brick the only harvest path a
    ///      permanently locked position has.
    ///
    ///      THE QUOTE LEG GOES AS AN ERC-20 TRANSFER, NOT AS A NATIVE PUSH. Both
    ///      move the same money on Arc, and the ERC-20 route is chosen because it
    ///      cannot run the recipient's code at all: there is no stipend to size
    ///      and no `receive()` to fail. That the splitter nevertheless HAS a
    ///      `receive()` is for a different payer and is documented there.
    function _forward() private {
        address to = splitter;

        uint256 quoteUsdc6 = IERC20(quoteAsset).balanceOf(address(this));
        if (quoteUsdc6 != 0) {
            if (_transfer(quoteAsset, to, quoteUsdc6)) emit Forwarded(quoteAsset, quoteUsdc6);
            else emit ForwardFailed(quoteAsset, quoteUsdc6);
        }

        uint256 tokenAmount18 = IERC20(token).balanceOf(address(this));
        if (tokenAmount18 != 0) {
            if (_transfer(token, to, tokenAmount18)) emit Forwarded(token, tokenAmount18);
            else emit ForwardFailed(token, tokenAmount18);
        }
    }

    /// @dev The harvest itself, split out of {collect} so {addLiquidity} can run
    ///      it FIRST without re-entering the guard. See {collect} for every word
    ///      of why a zero-liquidity decrease is what a v4 fee collection is.
    function _harvest(uint256 tokenId, address currency0, address currency1) private {
        bytes memory actions = abi.encodePacked(ACTION_DECREASE_LIQUIDITY, ACTION_TAKE_PAIR);
        bytes[] memory params = new bytes[](2);
        // (tokenId, liquidity, amount0Min, amount1Min, hookData). The zero
        // liquidity is the whole point; see {collect}.
        params[0] = abi.encode(tokenId, uint256(0), uint128(0), uint128(0), bytes(""));
        // (currency0, currency1, recipient).
        params[1] = abi.encode(currency0, currency1, address(this));

        positionManager.modifyLiquidities(abi.encode(actions, params), block.timestamp);
    }

    // --------------------------------------------------------- addLiquidity --

    /// @notice Add PRINCIPAL to the locked position. Callable only by this
    ///         launch's splitter.
    ///
    /// @param quote6   quote units the splitter is offering, pulled from it here
    /// @param token18  token units the splitter is offering, pulled from it here
    /// @param liquidity the liquidity to mint, sized by the splitter at spot
    ///
    /// @return added            liquidity actually added, MEASURED either side
    /// @return residueQuote6    quote pulled but not consumed, already sent back
    /// @return residueToken18   token pulled but not consumed, already sent back
    ///
    /// @dev ------------------------------------------------------------------
    ///      🔴 WHY THIS FUNCTION EXISTS ON THE CONTRACT WHOSE POINT IS THE
    ///      FUNCTIONS IT DOES NOT HAVE
    ///      ------------------------------------------------------------------
    ///      The liquidity bucket used to be paid by `PoolManager.donate`, which
    ///      credits FEE GROWTH. On this line the in-range liquidity is the
    ///      permanently locked curve position, so the locker harvested the
    ///      donation back on the next `collect()` and a `(1 - t) * L` fraction of
    ///      it was split again - a convergent series whose fixed point is an
    ///      effective treasury cut of `t / (1 - (1-t)L)`, reaching 100% at a 100%
    ///      liquidity allocation. That was measured, disclosed, and referred to
    ///      the client, who ruled: **add the liquidity bucket's share as
    ///      PRINCIPAL, through an add-only entry point on the locker.**
    ///
    ///      The premise of the ruling was that the locker's safety property is
    ///      that liquidity cannot be REMOVED, not that it cannot be ADDED. That
    ///      premise was tested rather than accepted, and it holds - but only
    ///      because of four things that are true HERE and would not be true of a
    ///      general-purpose liquidity function:
    ///
    ///        1. `tokenId` is this contract's own `positionId`. It is not an
    ///           argument, so no caller can point this at another position.
    ///        2. The action bytes are CONSTANTS in this contract's bytecode.
    ///           `INCREASE_LIQUIDITY` is `0x00` and `DECREASE_LIQUIDITY` is
    ///           `0x01`; there is no caller-supplied path from one to the other.
    ///        3. `liquidity` is a `uint256` that POSM casts with `toInt256`, so a
    ///           value large enough to wrap into a NEGATIVE delta reverts instead.
    ///           MEASURED, not reasoned: `type(uint256).max` reverts
    ///           `SafeCastOverflow()` = `0x93dafdf1` against the real Arc
    ///           PositionManager and the position's liquidity is unchanged.
    ///        4. The position's liquidity is read either side and a decrease
    ///           REVERTS. That is the assertion (3) is supposed to make
    ///           unreachable, kept because this contract has no second chance.
    ///
    ///      🔴 WHAT IT DOES NOT PRESERVE, STATED PLAINLY. The pre-existing
    ///      property was "nothing this contract can do changes the position".
    ///      That is now "nothing this contract can do REDUCES the position". The
    ///      difference is real and it is not free: a splitter that added dust
    ///      forever would grow an unrecoverable position, and value added here
    ///      can never be taken out by anyone, including its owner - which is the
    ///      same sentence the locked curve has always carried, now applying to
    ///      the liquidity bucket's share as well. The report says so where a
    ///      creator will read it, not only here.
    ///
    ///      ONLY THE SPLITTER, AND THE SPLITTER IS THIS LAUNCH'S. It is written
    ///      once at {initialize} by the Portal and has no setter, so "callable
    ///      only by that launch's splitter" is a property of deployment rather
    ///      than of a role that could be rotated onto somebody.
    ///
    ///      THE HARVEST RUNS FIRST, AND THAT IS AN ACCOUNTING DECISION RATHER
    ///      THAN AN OPTIMISATION. `INCREASE_LIQUIDITY` nets the principal it owes
    ///      against whatever fee the position has accrued, and `CLOSE_CURRENCY`
    ///      hands the difference back - so without the harvest, LP FEES WOULD
    ///      COME BACK LOOKING EXACTLY LIKE UNUSED PRINCIPAL and would be
    ///      reclassified from revenue into liquidity principal, silently. Running
    ///      {_harvest} and forwarding it BEFORE the pull makes the two amounts
    ///      separable: everything forwarded in step 1 is revenue, everything
    ///      forwarded at the end is residue.
    ///
    ///      NON-REVERTING ON THE ADD ITSELF, like every payout on this line. A
    ///      pool state that refuses an add must not be able to brick the
    ///      splitter's whole distribution; the pulled amounts come straight back
    ///      and the splitter parks them.
    function addLiquidity(uint256 quote6, uint256 token18, uint256 liquidity)
        external
        nonReentrant
        returns (uint128 added, uint256 residueQuote6, uint256 residueToken18)
    {
        if (msg.sender != splitter) revert NotSplitter();
        if (positionId == 0) revert PositionNotBound();
        if (liquidity == 0 || (quote6 == 0 && token18 == 0)) revert NothingToAdd();

        (address currency0, address currency1) =
            quoteIsToken0 ? (quoteAsset, token) : (token, quoteAsset);

        // STEP 1 - HARVEST AND FORWARD, so what comes back at the end is
        // unambiguously unused principal. See the note above.
        _harvest(positionId, currency0, currency1);
        _forward();

        // STEP 2 - PULL. A pull rather than a push, so that a revert anywhere
        // below leaves the splitter's money where it was. The splitter grants
        // the allowance immediately before this call and revokes it immediately
        // after, so there is no standing spend authority on either contract.
        if (quote6 != 0 && !_pull(quoteAsset, quote6)) revert PullFailed();
        if (token18 != 0 && !_pull(token, token18)) revert PullFailed();

        added = _increase(currency0, currency1, liquidity, quote6, token18);

        residueQuote6 = IERC20(quoteAsset).balanceOf(address(this));
        residueToken18 = IERC20(token).balanceOf(address(this));

        // STEP 3 - EVERYTHING LEFT GOES BACK. The same `_forward` the harvest
        // uses, so a residue can never sit here between transactions.
        _forward();
    }

    /// @dev The add itself. Its own function ONLY for the 0.8.24 stack limit -
    ///      `via_ir` is off repo-wide and turning it on would move the compiled
    ///      bytecode of ten frozen contracts whose deploy PR is open.
    function _increase(
        address currency0,
        address currency1,
        uint256 liquidity,
        uint256 quote6,
        uint256 token18
    ) private returns (uint128 added) {
        uint256 tokenId = positionId;
        uint128 liqBefore = positionManager.getPositionLiquidity(tokenId);

        _arm(currency0, currency1);
        {
            bytes memory actions = abi.encodePacked(
                ACTION_INCREASE_LIQUIDITY, ACTION_CLOSE_CURRENCY, ACTION_CLOSE_CURRENCY
            );
            bytes[] memory params = new bytes[](3);
            // (tokenId, liquidity, amount0Max, amount1Max, hookData). The maxima
            // are wide because POSM pulls through Permit2 against a balance this
            // contract holds, so an add that wanted more than was pulled fails on
            // the transfer rather than on this bound.
            params[0] =
                abi.encode(tokenId, liquidity, type(uint128).max, type(uint128).max, bytes(""));
            params[1] = abi.encode(currency0);
            params[2] = abi.encode(currency1);

            try positionManager.modifyLiquidities(abi.encode(actions, params), block.timestamp) {}
            catch {
                emit PrincipalAddFailed(quote6, token18);
            }
        }
        _disarm(currency0, currency1);

        uint128 liqAfter = positionManager.getPositionLiquidity(tokenId);
        // 🔴 THE ADD-ONLY ASSERTION. See (4) in {addLiquidity}'s note.
        if (liqAfter < liqBefore) revert LiquidityDecreased(liqBefore, liqAfter);
        added = liqAfter - liqBefore;
        if (added != 0) emit PrincipalAdded(liqBefore, liqAfter, quote6, token18);
    }

    /// @dev Transient Permit2 arming, the Portal's `_armApprovals` pattern.
    ///      `type(uint160).max`/`type(uint48).max` rather than an exact amount
    ///      because the exact amount is not known until POSM has computed it -
    ///      and the approval is revoked in the same call, so its width bounds
    ///      nothing that its lifetime does not already bound.
    function _arm(address currency0, address currency1) private {
        _approve(currency0, PERMIT2, type(uint256).max);
        _approve(currency1, PERMIT2, type(uint256).max);
        IPermit2Approve(PERMIT2).approve(
            currency0, address(positionManager), type(uint160).max, type(uint48).max
        );
        IPermit2Approve(PERMIT2).approve(
            currency1, address(positionManager), type(uint160).max, type(uint48).max
        );
    }

    function _disarm(address currency0, address currency1) private {
        IPermit2Approve(PERMIT2).approve(currency0, address(positionManager), 0, 0);
        IPermit2Approve(PERMIT2).approve(currency1, address(positionManager), 0, 0);
        _approve(currency0, PERMIT2, 0);
        _approve(currency1, PERMIT2, 0);
    }

    function _pull(address asset, uint256 amount) private returns (bool) {
        (bool ok, bytes memory ret) = asset.call(
            abi.encodeWithSelector(IERC20.transferFrom.selector, splitter, address(this), amount)
        );
        return ok && (ret.length == 0 || abi.decode(ret, (bool)));
    }

    function _approve(address asset, address spender, uint256 amount) private {
        (bool ok, bytes memory ret) =
            asset.call(abi.encodeWithSelector(IERC20.approve.selector, spender, amount));
        if (!ok || (ret.length != 0 && !abi.decode(ret, (bool)))) revert TransferOrApproveFailed();
    }

    // ---------------------------------------------------------------- views --

    /// @notice The `PoolId` of the pool this locker's position sits in.
    /// @dev Recomputed rather than stored, from the position's own key, so it
    ///      cannot drift from what {bindPosition} verified.
    function poolId() external view returns (bytes32) {
        uint256 tokenId = positionId;
        if (tokenId == 0) revert PositionNotBound();
        (V4PoolKey memory key,) = positionManager.getPoolAndPositionInfo(tokenId);
        return keccak256(abi.encode(key));
    }

    // ------------------------------------------------------------- internal --

    /// @dev A token that returns nothing is still a valid ERC-20; one that
    ///      returns `false` is a failure that did not revert.
    function _transfer(address asset, address to, uint256 amount) private returns (bool) {
        (bool ok, bytes memory ret) =
            asset.call(abi.encodeWithSelector(IERC20.transfer.selector, to, amount));
        return ok && (ret.length == 0 || abi.decode(ret, (bool)));
    }
}
