// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC721Receiver} from "@openzeppelin/contracts/token/ERC721/IERC721Receiver.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

import {INonfungiblePositionManager, IUniswapV3Pool} from "./interfaces/IUniswapV3.sol";
import {ArgusUnits} from "./libraries/ArgusUnits.sol";
import {ArgusConstants, ArgusErrors} from "./types/ArgusTypes.sol";

/// @title ArgusFeeLocker
/// @notice Permanent vault for ONE launch's Uniswap v3 position.
///
/// @dev THE POINT OF THIS CONTRACT IS THE FUNCTIONS IT DOES NOT HAVE.
///
///      The Argus launches single-sided: the whole supply goes into one v3
///      position placed entirely above the starting price, so the pool IS the
///      bonding curve and the creator puts up nothing but gas. The flip side of
///      "the creator funded no liquidity" is "the creator must never be able to
///      take the liquidity out", and that is enforced structurally rather than
///      by policy. The position NFT is minted straight here by the Portal and
///      there is no `withdraw`, no `rescue`, no `sweep`, no `emergency`, no
///      `transferPosition`, no `setOwner`, no owner at all, and no call path
///      that reaches {INonfungiblePositionManager-decreaseLiquidity} or
///      `safeTransferFrom`. The principal cannot leave. Fees can.
///
///      `test/unit/ArgusFeeLocker.t.sol` enumerates this contract's entire
///      external surface out of the compiled artifact and asserts it against a
///      hardcoded list, so ADDING a function to this file fails the test rather
///      than depending on a reviewer noticing. If you are here to add one, that
///      test is where the argument has to be made.
///
///      TWO ABSENCES THAT DO NOT LOOK LIKE SECURITY AND ARE: `isValidSignature`
///      and `fallback()`. Uniswap's position manager inherits `ERC721Permit`,
///      whose `permit` approves a spender on a position against a signature from
///      the position's OWNER - and when that owner is a CONTRACT it resolves the
///      signature by calling `IERC1271(owner).isValidSignature`. That is the ONLY
///      route by which a third party can ever hold an approval on this position,
///      since the locker calls neither `approve` nor `setApprovalForAll` itself.
///      It is unsatisfiable here because the call finds nothing to hit and
///      reverts: no ERC-1271 entry point, and no fallback standing in for one.
///      Both halves are worth naming, because a `fallback()` added for some
///      innocent forwarding purpose would put the whole lock one obliging return
///      value away from being approvable, and it would not look like it had
///      touched the position at all. This is what
///      `test_abiHasNoFallbackAndOnlyTheExpectedFunctionCount` and the
///      forbidden-name list beside it are holding down.
///
///      The same reasoning is why {bindPosition} does NOT check the position's
///      `operator`. Against the real position manager `mint` grants no approval
///      and `_transfer` clears any that existed, so it is always zero on a
///      position this contract could bind, and the check would be unreachable
///      code on a contract whose entire defence is a surface small enough to
///      enumerate.
///
///      NO PRE-GRADUATION PHASE EXISTS IN THIS LINEAGE. The spec describes a
///      curve phase in which the pool does not yet trade and pool transfers are
///      blocked; that is not how the Argus launches. The pool is created, priced
///      and live from block one, so the Portal calls `setMainPool` and then
///      `graduate` on the token BEFORE minting the position here. Consequently
///      this locker starts earning fees on the very first swap and {collect} is
///      meaningful immediately. Do not reintroduce a "not tradeable yet" gate
///      anywhere on this path: there is nothing for it to gate.
///
///      SCALES. The pool pays in raw pool units, which on Arc means the QUOTE
///      side (Arc's native-USDC view at {ArgusUnits-USDC}) arrives at 6 decimals
///      and the launched TOKEN side at 18. Those two numbers must never meet
///      without {ArgusUnits}. Every local here says which one it is.
///
///      ORDERING. `0x3600...0000` sits about 21% up the address space, so
///      roughly one launched token in five sorts BELOW the quote asset and the
///      pair comes out reversed. Nothing here may assume an ordering: it is read
///      once at {bindPosition} from the position itself and cached.
contract ArgusFeeLocker is IERC721Receiver, ReentrancyGuard {
    /// @dev Gas forwarded on each of the two fee pushes in {collect}.
    ///
    ///      DELIBERATELY NOT {ArgusConstants-PAYOUT_GAS_STIPEND}. That constant is
    ///      30k because the dividend tracker pays a BATCH of holders in a loop,
    ///      where a tight stipend is what bounds the batch's total cost and stops
    ///      one griefer eating everybody else's gas. Here there are exactly two
    ///      recipients, both named at launch, so generosity costs nothing per
    ///      call and buys something real: a treasury that is a Safe, a
    ///      multisig, or a splitter gets paid on the spot instead of routinely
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

    /// @notice The ArgusPortal that created this clone. The only address that may
    ///         call {bindPosition}, and it may do so exactly once.
    address public portal;

    INonfungiblePositionManager public positionManager;

    /// @notice Protocol fee destination. Fixed at {initialize} - there is
    ///         deliberately no setter, because a settable destination is a
    ///         permission, and this contract has no permissions.
    address public treasury;

    /// @notice The launch's creator, paid the rest of the quote side. Also fixed
    ///         forever: the split a buyer sees at launch is the split they keep.
    ///         (The Hardhat-side `PotatoFeeLocker` has owner-only `redirectFees`
    ///         and `setTreasuryShare`. Both are deliberately absent here.)
    address public creator;

    /// @notice The treasury's cut of the QUOTE side, in bps. The creator gets
    ///         the remainder. 0..10000.
    uint16 public treasuryBps;

    /// @notice The locked v3 position. Zero until {bindPosition}, and zero is a
    ///         safe sentinel: the Uniswap position manager starts its ids at 1,
    ///         so no real position can ever be id 0.
    uint256 public positionId;

    /// @notice The launched token - the non-quote leg of the pair.
    address public token;

    /// @notice The v3 pool the position sits in. Recorded for indexers; the
    ///         position, not this, is what {collect} acts on.
    address public pool;

    /// @notice True when {ArgusUnits-USDC} is the pair's `token0`, i.e. the
    ///         launched token sorts ABOVE it. Read from the position at bind
    ///         time; see the ordering note on the contract.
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
    event PositionBound(uint256 indexed tokenId, address indexed token, address indexed pool);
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
    error NotPositionManager();
    error WrongPosition();
    error NothingToClaim();
    error NativeTransferFailed();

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
    ///      locked. `ArgusPortal.launches(token).locker` is the only authoritative
    ///      answer to which locker belongs to which launch, and the position it
    ///      guards is the one {positionId} names.
    function initialize(
        INonfungiblePositionManager positionManager_,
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
    ///      `recipient = address(this)`.
    ///
    ///      THE POSITION IS THE AUTHORITY, not the arguments. `quoteIsToken0` is
    ///      derived from `positions(tokenId)`, because the position is what
    ///      {collect} acts on and its `token0`/`token1` are what the collected
    ///      `amount0`/`amount1` mean. Taking the ordering from the `pool`
    ///      argument instead would let a Portal bug that passes a mismatched
    ///      pool invert every payout - the treasury paid in launched tokens and
    ///      the USDC burned - with nothing on chain looking wrong. `token` and
    ///      `pool` are therefore checked AGAINST the position rather than
    ///      trusted.
    function bindPosition(uint256 tokenId, address token_, address pool_) external {
        if (msg.sender != portal) revert ArgusErrors.OnlyPortal();
        if (positionId != 0) revert PositionAlreadyBound();
        if (tokenId == 0 || token_ == address(0) || pool_ == address(0)) revert WrongPosition();

        INonfungiblePositionManager npm = positionManager;

        // The locker must already hold it. Binding a position owned by someone
        // else would advertise a lock that does not exist, and {collect} would
        // revert on the position manager's own authorisation check anyway.
        if (npm.ownerOf(tokenId) != address(this)) revert NotPositionOwner();

        (,, address t0, address t1, uint24 fee,,,,,,,) = npm.positions(tokenId);

        // Exactly {token_, USDC}, in whichever order they sorted.
        bool quoteIs0 = t0 == ArgusUnits.USDC;
        if (quoteIs0) {
            if (t1 != token_) revert PairMismatch();
        } else if (t0 != token_ || t1 != ArgusUnits.USDC) {
            revert PairMismatch();
        }

        // `pool_` is stored for readers, so it has to be the pool this position
        // is actually in. A v3 pool is uniquely identified by (token0, token1,
        // fee), so matching all three is matching the pool.
        if (
            IUniswapV3Pool(pool_).token0() != t0 || IUniswapV3Pool(pool_).token1() != t1
                || IUniswapV3Pool(pool_).fee() != fee
        ) {
            revert PairMismatch();
        }

        positionId = tokenId;
        token = token_;
        pool = pool_;
        quoteIsToken0 = quoteIs0;

        emit PositionBound(tokenId, token_, pool_);
    }

    // ------------------------------------------------------------- collect --

    /// @notice Harvest the position's accrued swap fees and distribute them.
    ///         Permissionless: anyone may crank it, and a caller earns nothing
    ///         for doing so beyond whatever share they already hold.
    ///
    /// @return amount0 raw units of the pair's `token0`
    /// @return amount1 raw units of the pair's `token1`
    ///
    /// @dev Returns POOL-ORDERED raw amounts, not (quote, token). The ordering
    ///      is not fixed on Arc, so a caller that wants the quote side reads
    ///      {quoteIsToken0} and picks. Nothing on chain consumes this return
    ///      today - it is for keepers and indexers - but do not "helpfully"
    ///      reorder it to (quote, token) later: the two legs carry different
    ///      SCALES, 6dp on the quote and 18dp on the launched token, so a reader
    ///      built against a reordered return would be off by a factor of 1e12 on
    ///      whichever pair sorted the other way. Pool order is the one convention
    ///      that needs no note at the call site.
    ///
    ///      A crank with nothing accrued must SUCCEED, not revert: this is
    ///      called speculatively by keepers and folded into other flows, and a
    ///      revert on zero turns "nothing to do" into a failed transaction.
    function collect() external nonReentrant returns (uint256 amount0, uint256 amount1) {
        uint256 tokenId = positionId;
        if (tokenId == 0) revert PositionNotBound();

        (amount0, amount1) = positionManager.collect(
            INonfungiblePositionManager.CollectParams({
                tokenId: tokenId,
                recipient: address(this),
                amount0Max: type(uint128).max,
                amount1Max: type(uint128).max
            })
        );

        // The only place the two scales meet, and they never touch each other:
        // the quote leg is 6dp because it is a raw `0x3600` amount, the token
        // leg is 18dp because it is the launched ERC-20's own.
        uint256 quoteUsdc6 = quoteIsToken0 ? amount0 : amount1;

        emit FeesCollected(msg.sender, amount0, amount1);

        _splitQuote(quoteUsdc6);
        _burnTokenSide();
    }

    /// @dev Splits THIS call's quote proceeds. Never `address(this).balance`.
    ///
    ///      That distinction is the whole reason this is its own function with
    ///      its own comment. {ArgusTaxToken-_swapBack} forwards
    ///      `address(this).balance` on purpose - it holds nothing it owes to
    ///      anyone, so sweeping the lot is how stray native gets rescued. Here
    ///      the opposite is true: the contract's native balance also contains
    ///      every parked {claimableNative18}, because on Arc the quote asset IS
    ///      the native balance. Distributing the raw balance would re-pay other
    ///      people's parked fees to whoever cranks next, and the last claimer
    ///      would find the money gone. Do not "simplify" this to a balance read.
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
    ///      USDC the pool just paid us IS a native credit at 1e12 the size, so
    ///      it goes straight back out as `{value:}`.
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
    ///      so it accrues to every holder rather than to two addresses. This is
    ///      what the stock.fun locker does and it is the settled answer here.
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
    ///      Burns the locker's whole token BALANCE rather than the amount the
    ///      position manager just reported, and the balance is deliberately the
    ///      authority. It retries a burn that failed earlier, and it stays
    ///      correct if a token-level tax skimmed the pool's payout below the
    ///      reported figure. (The Portal exempts this locker from tax, so the
    ///      skim should never happen; this is the belt for that brace.) Nothing
    ///      is taken by doing so, because the locker has no other use for the
    ///      launched token and no way to spend it.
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

    // ------------------------------------------------------------ receiving --

    /// @notice Accept the launch position, and nothing else.
    ///
    /// @dev Uniswap's position manager mints with `_mint`, not `_safeMint`, so
    ///      on the real launch path this hook never actually fires. It is here
    ///      so that a position manager that DOES use `_safeMint` - a fork, or a
    ///      future version - can still mint straight into the locker instead of
    ///      the launch reverting.
    ///
    ///      Written to be correct under both. Before binding, the id cannot be
    ///      known (it does not exist until the mint returns), so the only thing
    ///      that can be checked is that this is a fresh mint: `from` is the zero
    ///      address. That closes the one gap the id check cannot cover - a
    ///      stranger `safeTransferFrom`-ing an unrelated position into an
    ///      unbound locker, where it would be stuck forever with no way out for
    ///      anybody. After binding, only the bound id is accepted.
    function onERC721Received(address, address from, uint256 tokenId, bytes calldata)
        external
        view
        returns (bytes4)
    {
        if (msg.sender != address(positionManager)) revert NotPositionManager();

        uint256 bound = positionId;
        if (bound == 0) {
            if (from != address(0)) revert WrongPosition();
        } else if (tokenId != bound) {
            revert WrongPosition();
        }

        return IERC721Receiver.onERC721Received.selector;
    }

    /// @dev Quote fees arrive here as plain native value, because on Arc the
    ///      USDC the pool pays IS the native balance.
    ///
    ///      Anything ELSE sent here is locked forever, and that is the intended
    ///      behaviour rather than an oversight: {collect} distributes only the
    ///      amounts the position manager just reported, never this contract's
    ///      balance, so a donation is never picked up and there is no sweep to
    ///      pick it up with. A contract whose premise is "nothing leaves except
    ///      fees" does not get a rescue function; that is the one function that
    ///      would make every other guarantee here conditional.
    receive() external payable {}
}
