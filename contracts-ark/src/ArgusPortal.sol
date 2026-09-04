// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

import {ArgusDividendTracker} from "./ArgusDividendTracker.sol";
import {ArgusFeeLocker} from "./ArgusFeeLocker.sol";
import {ArgusTaxProcessor} from "./ArgusTaxProcessor.sol";
import {ArgusTaxToken, InitParams} from "./ArgusTaxToken.sol";
import {INonfungiblePositionManager, IUniswapV3Factory, IUniswapV3Pool} from "./interfaces/IUniswapV3.sol";
import {ArgusUnits} from "./libraries/ArgusUnits.sol";
import {TickMath} from "./libraries/TickMath.sol";
import {ArgusConstants, ArgusErrors, TaxConfig} from "./types/ArgusTypes.sol";

/// @notice Socials and artwork for a launch.
///
/// @dev The three socials are carried in the {ArgusPortal-TokenCreated} event and
///      NOWHERE else: nothing on-chain reads them, no third party probes for
///      them, and the token would be paying to store a string it cannot use.
///
///      `imageURI` IS the exception, and the reason is a reader, not a taste.
///      Explorers, wallets and our own token index discover art by STATICCALLING
///      the token - `logo()`, then `tokenURI()`, then `metadataURI()` - because
///      that is what the other Arc launchpads expose. An event is invisible to
///      all of them, and 34% of tokens on this chain already render as a blank
///      monogram. So it goes into the token too, as {ArgusTaxToken-logo}.
///
///      MEASURED, not estimated, by
///      {ArgusTaxTokenTest-test_logo_gasCostOfStoringTheURI}. Cost of the whole
///      field, against a build with no field at all: 2.8k for an empty URI (the
///      cold slot touch and a zero-write, which a creator who supplies no art
///      still pays), 20.3k at 31 bytes or fewer, 64.7k for a 53-byte
///      `ipfs://Qm...` CIDv0, 87.0k for a 66-byte base32 CIDv1.
///
///      It is a STEP function, not a slope - Solidity packs a string of 31 bytes
///      or fewer into ONE slot with its length, then spends one slot on the
///      length and one per 32 bytes of data - so the short `ipfs://x` fixtures in
///      this repo price the feature at a quarter of what a real IPFS URI costs.
///      Budget for the CIDv1 number.
///
///      Against a real launch that number is noise. `AUDIT-MAINNET.md` records
///      `ArgusPortal.launch()` on Arc at 6.44M to 6.63M gas, so the worst case is
///      about 1.4% of a launch. NOTE THE UNITS BEFORE REDOING THIS ARITHMETIC:
///      the gas token on Arc is USDC, so at the 40 gwei those broadcasts were
///      priced at, 87.0k gas is 87.0e3 * 40e-9 = 0.0035 native, i.e. about a
///      third of a cent. Not ETH.
///
///      And it is a STORAGE cost only. Those calldata bytes and that log data are
///      already paid for today by the emit below; nothing new enters the
///      transaction except the SSTOREs.
///
///      It is emitted AND stored, which is not duplication: the event is the
///      cheap ordered feed our own indexer follows, the getter is the only thing
///      a reader who never heard of us can find. Different readers.
///
///      There is deliberately no `tokenURI()` returning a JSON document. It would
///      have to carry description and socials to be worth more than the bare
///      image URI, which means storing three or four strings instead of one, for
///      data the event already carries to the only indexer that wants it. A
///      `tokenURI()` returning a POINTER to an off-chain JSON doc is worse still:
///      creators hand us an image, not a metadata document, so the field would
///      ship empty. One string, one getter, the one every reader probes first.
struct TokenMeta {
    string imageURI;
    string website;
    string twitter;
    string telegram;
}

/// @notice Everything a creator chooses for one launch.
///
/// @dev `startFdvUsdc6` and `bondFdvUsdc6` are QUOTE-denominated, in the 6-decimal
///      USDC view: $2,500 is `2_500e6`. They are fully-diluted valuations of the
///      whole supply, not per-token prices, because that is the number a creator
///      actually reasons about and it is the one the curve range is derived from.
struct LaunchParams {
    string name;
    string symbol;
    uint256 totalSupply;
    /// @dev Opening valuation. The pool is initialized here, and the entire supply
    ///      sits in one position starting at exactly this price.
    uint256 startFdvUsdc6;
    /// @dev Milestone valuation. Crossing it makes {ArgusPortal-bond} callable. It
    ///      moves no funds - see the note on {ArgusPortal-bond}.
    uint256 bondFdvUsdc6;
    TaxConfig tax;
}

/// @title ArgusPortal
/// @notice Launches one Argus tax token, its pool, its curve position and its
///         permanent LP lock, in a single transaction that costs the creator
///         nothing but gas.
///
/// @dev THE SHAPE OF A LAUNCH, and why it is this shape.
///
///      **Single-sided, no seed.** The whole supply is minted as ONE Uniswap v3
///      position placed entirely above the opening price, so it consumes zero
///      quote asset. Buyers walk the price up through that range: the pool IS the
///      bonding curve. `NotSingleSided` is the assertion that no quote was
///      consumed, and it is checked against what the position manager actually
///      took rather than what we asked it to take. Ported from
///      `PotatoCurvePad._mintCurve`, which is live.
///
///      **Bonding is a flag, not a migration.** There is no separate curve
///      contract and no phase in which the pool does not exist. The pool is
///      created, priced and tradeable from block one; {bond} only latches a
///      progress marker once the price crosses the bond tick.
///
///      **THE PRE-GRADUATION POOL BLOCK DOES NOT APPLY TO THIS LINEAGE.**
///      {ArgusTaxToken} carries a `graduated` gate that turns the tax on and, before
///      it flips, rejects every transfer touching `mainPool`. The spec that gate
///      came from assumes a curve phase in which no market exists yet. The Argus has
///      no such phase, so the Portal calls `setMainPool` and then `graduate`
///      DURING the launch, before the position is minted. If you are here to
///      "restore" a pre-graduation window, there is nothing for it to gate: the
///      only transfer it could block is the Portal's own curve mint.
///
///      **The LP is never held by the creator or by us.** The position NFT is
///      minted directly to an {ArgusFeeLocker} clone, which has no withdraw, no
///      rescue and no sweep. The Portal never owns it, so the Portal cannot be
///      compelled to give it up.
///
///      **This contract has no owner.** No pause, no ban list, no fee switch, no
///      upgrade. `treasury` and the two fee shares are constructor immutables:
///      changing them means deploying a new Portal, which leaves every launched
///      token untouched. That is a deliberately smaller surface than
///      `PotatoCurvePad`, which keeps an admin for its anti-vampire name list.
contract ArgusPortal is ReentrancyGuard {
    using SafeERC20 for IERC20;

    // ------------------------------------------------------------ constants --

    uint256 private constant Q96 = 1 << 96;

    /// @dev Arc's 1% tier and its spacing, both verified on-chain (see README).
    uint24 public constant POOL_FEE = 10_000;
    int24 public constant TICK_SPACING = 200;

    /// @dev Uniswap's fee denominator: a tier is parts per million, so
    ///      {POOL_FEE} of 10000 is 1%. Named here because {_devBuy} has to
    ///      reproduce the pool's own "take the fee off the input first" step to
    ///      know whether a buy can buy anything at all.
    uint256 private constant FEE_DENOM = 1e6;

    /// @dev The widest ticks that are multiples of {TICK_SPACING}. The raw
    ///      +/-887272 bounds are NOT multiples of 200 and the position manager
    ///      rejects them outright.
    int24 public constant MIN_USABLE_TICK = -887_200;
    int24 public constant MAX_USABLE_TICK = 887_200;

    /// @dev How many salts {_grindSalt} will try before giving up. A launch only
    ///      needs one address with no pool already sitting on it; the loop exists
    ///      so a griefer who pre-creates a pool at the predicted address costs the
    ///      creator a retry rather than the launch.
    uint256 public constant MAX_SALT_TRIES = 64;

    /// @dev Sanity ceiling on the protocol's cut of the tax stream. The processor
    ///      enforces its own; this one stops a mis-parameterized Portal from ever
    ///      minting such a clone in the first place.
    uint16 private constant MAX_ARK_FEE_BPS = 1_000;

    // ----------------------------------------------------------- immutables --
    //
    // Immutables are correct HERE and wrong in the clone targets. The Portal is
    // deployed once and its code is its own; a clone delegatecalls into an
    // implementation, so an immutable there would give every launch the same
    // value. That is why {ArgusTaxToken}, {ArgusTaxProcessor}, {ArgusDividendTracker}
    // and {ArgusFeeLocker} keep all config in storage and this contract does not.

    // SCREAMING_SNAKE_CASE is what forge-lint wants for an immutable and it is
    // not what these are called, deliberately. They are the Portal's PUBLIC API -
    // `portal.treasury()`, `portal.positionManager()` - read by the frontend, the
    // indexer and anyone verifying the deployment, and every comparable contract
    // in this monorepo and in Uniswap itself names them this way. A constant that
    // nobody outside reads would take the other convention.
    // forge-lint: disable-start(screaming-snake-case-immutable)

    IUniswapV3Factory public immutable v3Factory;
    INonfungiblePositionManager public immutable positionManager;

    address public immutable tokenImpl;
    address public immutable processorImpl;
    address public immutable trackerImpl;
    address public immutable feeLockerImpl;

    /// @notice Protocol destination for both revenue streams: the tax fee (via
    ///         {ArgusTaxProcessor}) and a share of LP fees (via {ArgusFeeLocker}).
    address public immutable treasury;

    /// @notice Protocol cut of the TAX stream, skimmed off the top of every
    ///         inflow by the processor.
    uint16 public immutable argusFeeBps;

    /// @notice Protocol cut of the LP FEE stream's quote side. The creator takes
    ///         the remainder. Two separate numbers because they are two separate
    ///         revenue streams with different economics, and collapsing them into
    ///         one would silently retune whichever was not being thought about.
    uint16 public immutable lockerTreasuryBps;

    /// @notice Largest share of supply one {launch}'s dev buy may take, in bps.
    ///         `10000` disables the cap.
    /// @dev NOT anti-snipe, and deliberately not on the token. See the long note
    ///      in {_devBuy}: this bounds a single swap inside the launch transaction
    ///      and restricts nobody afterwards. `PotatoCurvePad` uses 2% for the same
    ///      job (`MAX_WALLET = TOTAL_SUPPLY / 50`).
    uint16 public immutable devBuyMaxBps;

    // forge-lint: disable-end(screaming-snake-case-immutable)

    // -------------------------------------------------------------- storage --

    /// @notice One launch. Ordered so the first five fields share a slot:
    ///         20 + 3 + 3 + 1 + 1 = 28 bytes.
    struct Launch {
        address creator;
        /// @dev Opening tick, in the pool's ACTUAL ordering. Also the position's
        ///      lower bound when the token is token0, and its upper bound when it
        ///      is token1.
        int24 tickStart;
        /// @dev Bond milestone, same convention. Strictly above `tickStart` when
        ///      the token is token0 and strictly below it when it is token1,
        ///      because the price runs the other way in a reversed pair.
        int24 tickBond;
        bool tokenIsToken0;
        bool bonded;
        address pool;
        address processor;
        /// @dev Zero when `dividendBps == 0`. See {_deployClones}.
        address tracker;
        address locker;
        uint256 positionId;
    }

    mapping(address token => Launch) public launches;
    address[] public allTokens;

    /// @dev Set immediately before the dev-buy `pool.swap()` and cleared
    ///      immediately after, exactly as {PotatoCurvePad} and {ArgusTaxToken} do
    ///      it. Outside that window every callback is rejected, so nobody can use
    ///      the callback to make this contract pay out a balance it holds.
    address private _expectedPoolCallback;

    // --------------------------------------------------------------- events --

    /// @dev The socials ride on the event and are never stored. Same shape as
    ///      `PotatoCurvePad.TokenCreated`, deliberately: the existing indexer
    ///      decodes it unchanged.
    event TokenCreated(
        address indexed token,
        address indexed creator,
        string name,
        string symbol,
        address pool,
        string imageURI,
        string website,
        string twitter,
        string telegram
    );
    event CurveOpened(
        address indexed token,
        address indexed pool,
        address locker,
        uint256 positionId,
        uint128 liquidity,
        int24 tickLower,
        int24 tickUpper
    );
    event PartsDeployed(address indexed token, address processor, address tracker, address locker);
    event DevBuy(address indexed token, address indexed creator, uint256 spentNative18, uint256 tokensOut);
    event Bonded(address indexed token, address indexed pool, uint256 positionId);

    // --------------------------------------------------------------- errors --

    error InvalidConfig();
    error TickRangeInvalid();
    error PriceOutOfRange();
    /// @dev The pool did not come out priced where we priced it. Either someone
    ///      created and initialized it first, or the tick maths drifted.
    error PoolMispriced();
    error LaunchGriefed();
    error NotSingleSided();
    error SeedFailed();
    error DevBuyFailed();
    error DevBuyExceedsCap();
    error RefundFailed();
    error UnexpectedCallback();
    error UnknownToken();
    error AlreadyBonded();
    error NotBonded();

    // ---------------------------------------------------------- constructor --

    constructor(
        IUniswapV3Factory v3Factory_,
        INonfungiblePositionManager positionManager_,
        address tokenImpl_,
        address processorImpl_,
        address trackerImpl_,
        address feeLockerImpl_,
        address treasury_,
        uint16 argusFeeBps_,
        uint16 lockerTreasuryBps_,
        uint16 devBuyMaxBps_
    ) {
        if (
            address(v3Factory_) == address(0) || address(positionManager_) == address(0)
                || tokenImpl_ == address(0) || processorImpl_ == address(0) || trackerImpl_ == address(0)
                || feeLockerImpl_ == address(0) || treasury_ == address(0)
        ) revert ArgusErrors.ZeroAddress();
        if (
            argusFeeBps_ > MAX_ARK_FEE_BPS || lockerTreasuryBps_ > ArgusConstants.BPS || devBuyMaxBps_ == 0
                || devBuyMaxBps_ > ArgusConstants.BPS
        ) revert InvalidConfig();

        // Checked rather than assumed: every tick in this contract is snapped to
        // 200, and a factory whose 1% tier used a different spacing would make
        // every position bound silently invalid.
        if (v3Factory_.feeAmountTickSpacing(POOL_FEE) != TICK_SPACING) revert InvalidConfig();

        v3Factory = v3Factory_;
        positionManager = positionManager_;
        tokenImpl = tokenImpl_;
        processorImpl = processorImpl_;
        trackerImpl = trackerImpl_;
        feeLockerImpl = feeLockerImpl_;
        treasury = treasury_;
        argusFeeBps = argusFeeBps_;
        lockerTreasuryBps = lockerTreasuryBps_;
        devBuyMaxBps = devBuyMaxBps_;
    }

    // --------------------------------------------------------------- launch --

    /// @dev Everything one launch produces, in a memory struct rather than as
    ///      locals. Not tidiness: a memory struct costs ONE stack slot for its
    ///      pointer while the same fields as locals cost one each, and `launch`
    ///      is stack-too-deep on 0.8.24 without via-IR otherwise. `DeployArgus`
    ///      hit the same wall at fifteen locals.
    struct Built {
        address token;
        address processor;
        address tracker;
        address locker;
        address pool;
        uint256 supply;
        uint256 positionId;
        uint128 liquidity;
        int24 tickStart;
        int24 tickBond;
        int24 tickLower;
        int24 tickUpper;
        bool tokenIsToken0;
        /// @dev `TokenMeta.imageURI`, staged here on its way to the token's
        ///      `initialize`. It rides the struct rather than the argument list
        ///      for the same stack reason as everything else in this file: `Built`
        ///      is already one memory pointer, so carrying a fifth string down two
        ///      call frames costs no extra slots. See {_emitCreated}.
        string logoURI;
    }

    /// @notice Launch a token: clones, pool, curve position, permanent lock, and
    ///         an optional dev buy paid for with whatever quote the caller sent.
    ///
    /// @param salt Caller entropy. Only the resulting address depends on it, and
    ///        {predictToken} tells you which address that will be.
    /// @return token the launched {ArgusTaxToken} clone
    ///
    /// @dev ATOMIC BY NECESSITY, not by preference. Every clone here is deployed
    ///      and initialized inside this one transaction, because an EIP-1167
    ///      clone sitting on chain with an un-run `initialize` is claimable by
    ///      anybody who calls it first - they would own the token, the tax
    ///      stream, or the locker. The three tax contracts additionally have to
    ///      be cloned BEFORE any of them is initialized: each needs the others'
    ///      addresses, so there is no ordering in which they can be created one
    ///      at a time.
    function launch(LaunchParams calldata p, TokenMeta calldata meta, bytes32 salt)
        external
        payable
        nonReentrant
        returns (address token)
    {
        if (p.totalSupply == 0 || p.startFdvUsdc6 == 0 || p.bondFdvUsdc6 <= p.startFdvUsdc6) {
            revert InvalidConfig();
        }

        // REQUIRED ON EVERY LAUNCH, not only when the creator takes a tax share.
        // Audit finding L-7, 2026-09-03.
        //
        // The token already rejects a zero wallet when `creatorBps > 0`, which
        // covers the TAX stream. It does not cover the other one: the locker
        // pays the creator the quote side of every LP fee collection whatever
        // the tax allocation says, so a launch with no creator wallet still has
        // a payee - and until this check that payee was `msg.sender`, silently.
        //
        // The hazard is not hypothetical, it is just invisible from an EOA. A
        // launch routed through ANY helper contract - a batcher, a factory, a
        // multisig module - made that contract the permanent recipient of the
        // whole LP fee stream, with no setter anywhere to correct it. The
        // creator would see their own wallet named on the token page and be
        // wrong about where their money goes.
        //
        // Required rather than defaulted, because a fallback to `msg.sender` is
        // the same trap with an extra branch: it fires exactly when somebody
        // left the field blank, which is exactly when nobody checked.
        if (p.tax.creatorWallet == address(0)) revert ArgusErrors.CreatorWalletRequired();

        Built memory b;
        b.supply = p.totalSupply;
        b.logoURI = meta.imageURI;
        _deployClones(b, p, salt);
        _openPool(b, p);
        _mintCurve(b);

        _record(b);
        _emitCreated(b.token, b.pool, p, meta);

        if (msg.value != 0) _devBuy(b);

        return b.token;
    }

    /// @dev Storage write plus the mechanical event, split out for the stack. See
    ///      the note on {_emitCreated}.
    function _record(Built memory b) private {
        launches[b.token] = Launch({
            creator: msg.sender,
            tickStart: b.tickStart,
            tickBond: b.tickBond,
            tokenIsToken0: b.tokenIsToken0,
            bonded: false,
            pool: b.pool,
            processor: b.processor,
            tracker: b.tracker,
            locker: b.locker,
            positionId: b.positionId
        });
        allTokens.push(b.token);

        emit CurveOpened(b.token, b.pool, b.locker, b.positionId, b.liquidity, b.tickLower, b.tickUpper);
    }

    /// @dev Its own function purely for the stack. Nine event arguments, four of
    ///      them strings, on top of everything `launch` is already holding is
    ///      stack-too-deep on 0.8.24 without via-IR - and via-IR would change the
    ///      bytecode of every contract in this repo to work around one `emit`.
    ///
    ///      `meta` is `memory` here and `calldata` at the entry point, which is
    ///      the fix rather than an oversight: a `string calldata` occupies TWO
    ///      stack slots (offset and length) wherever the ABI encoder touches it,
    ///      a `string memory` one. Four strings, so `calldata` costs four extra
    ///      slots inside the encoder - which is exactly what does not fit. The
    ///      copy costs a few hundred gas on a function that has just deployed
    ///      four contracts.
    function _emitCreated(address token, address pool, LaunchParams calldata p, TokenMeta memory meta)
        private
    {
        emit TokenCreated(
            token,
            msg.sender,
            p.name,
            p.symbol,
            pool,
            meta.imageURI,
            meta.website,
            meta.twitter,
            meta.telegram
        );
    }

    /// @dev Clone all four, then initialize all four. The split is the point: see
    ///      the note on {launch}.
    function _deployClones(Built memory b, LaunchParams calldata p, bytes32 salt) private {
        (address predicted, bytes32 tokenSalt) = _grindSalt(msg.sender, salt);
        b.token = Clones.cloneDeterministic(tokenImpl, tokenSalt);
        // CREATE2 determinism: the address we vetted for a pre-existing pool is
        // exactly the address we got. An `assert` rather than a `revert` because
        // a mismatch is not a user error, it is the chain disagreeing with
        // arithmetic.
        assert(b.token == predicted);

        b.processor = Clones.clone(processorImpl);
        // Skipped entirely when nothing would ever be sent to it. That is a whole
        // contract deployment saved on every launch that does not pay dividends,
        // and {ArgusTaxToken} explicitly permits a zero tracker in that case.
        b.tracker = p.tax.dividendBps > 0 ? Clones.clone(trackerImpl) : address(0);
        b.locker = Clones.clone(feeLockerImpl);

        if (b.tracker != address(0)) {
            ArgusDividendTracker(payable(b.tracker)).initialize(b.token, b.processor, p.tax.minimumShareBalance);
        }

        // THE ONE ASYMMETRY IN THIS FUNCTION, and it is a wart worth naming. The
        // token accepts `address(0)` for "no tracker"; the processor's
        // `initialize` rejects a zero tracker unconditionally, so a dividend-free
        // launch has to hand it a sentinel. DEAD is unreachable here rather than
        // merely unlikely: `dividendBps == 0` makes `dividendCut` zero on every
        // intake, so `dividendBucket` is permanently zero and the only branch that
        // ever calls this address is guarded by `dividendAmt != 0`. If the
        // processor ever relaxes its check to "required only when dividendBps > 0",
        // delete this and pass the zero address on both sides.
        ArgusTaxProcessor(payable(b.processor))
            .initialize(
                b.token, b.tracker == address(0) ? ArgusConstants.DEAD : b.tracker, treasury, argusFeeBps, p.tax
            );

        // The locker takes its Portal from `msg.sender`, so this call must be
        // ours and must be in this transaction. The CREATOR, though, comes from
        // the config and not from `msg.sender` - see the note in {launch}. The
        // wallet that signs a launch and the wallet that should be paid for it
        // are the same address only by convention, and the locker has no setter
        // to correct a launch that assumed they were.
        ArgusFeeLocker(payable(b.locker))
            .initialize(positionManager, treasury, p.tax.creatorWallet, lockerTreasuryBps);

        _initToken(b, p);

        emit PartsDeployed(b.token, b.processor, b.tracker, b.locker);
    }

    /// @dev Split from {_deployClones} for the stack, not for meaning. See the
    ///      note on {_emitCreated}.
    function _initToken(Built memory b, LaunchParams calldata p) private {
        // ONLY the locker. It is a genuine party to token transfers - the pool
        // pays it the token side of the LP fees, which is a transfer OUT of the
        // pool and would otherwise be taxed as a buy. The position manager is
        // deliberately NOT here: it is only ever the SPENDER of a transferFrom,
        // never the `from` or the `to`, so exempting it would change nothing
        // while permanently widening a list that has no setter.
        address[] memory extraExempt = new address[](1);
        extraExempt[0] = b.locker;

        ArgusTaxToken(payable(b.token))
            .initialize(
                InitParams({
                    name: p.name,
                    symbol: p.symbol,
                    // Also emitted, one call later, by {_emitCreated}. Both, on
                    // purpose: see the note on {TokenMeta}.
                    logoURI: b.logoURI,
                    totalSupply: p.totalSupply,
                    // The Portal holds the supply only long enough to mint the
                    // curve position with it, inside this same transaction.
                    supplyRecipient: address(this),
                    // The launcher, not `creatorWallet`. Two creator-chosen
                    // addresses with two different jobs: this one may reduce or
                    // renounce the tax, `creatorWallet` receives its proceeds.
                    owner: msg.sender,
                    portal: address(this),
                    taxProcessor: b.processor,
                    dividendTracker: b.tracker,
                    extraExempt: extraExempt,
                    config: p.tax
                })
            );
    }

    /// @dev Create the pool, price it, and hand it to the token.
    function _openPool(Built memory b, LaunchParams calldata p) private {
        b.tokenIsToken0 = uint160(b.token) < uint160(ArgusUnits.USDC);

        b.tickStart = _tickForFdv(b.tokenIsToken0, p.totalSupply, p.startFdvUsdc6);
        b.tickBond = _tickForFdv(b.tokenIsToken0, p.totalSupply, p.bondFdvUsdc6);

        // Ordering-aware, and this is the check the task's "test both orderings"
        // warning is about. In a normal pair the price rises with buys and the
        // bond tick sits ABOVE the start; in a reversed pair the same rise in
        // dollar terms is a FALL in pool terms and the bond tick sits below.
        // Getting it backwards makes `bond()` satisfiable at block one.
        //
        // Equality is rejected on both sides for two independent reasons: the
        // position range would be degenerate (the position manager reverts), and
        // a bond milestone that is already met is not a milestone. It is
        // reachable from legal input - the FDVs are checked strictly ordered
        // above, but two valuations less than one tick spacing apart (200 ticks
        // is ~2%) round to the same tick.
        bool ordered = b.tokenIsToken0 ? b.tickBond > b.tickStart : b.tickBond < b.tickStart;
        if (!ordered) revert TickRangeInvalid();
        if (b.tickStart <= MIN_USABLE_TICK || b.tickStart >= MAX_USABLE_TICK) revert TickRangeInvalid();
        if (b.tickBond < MIN_USABLE_TICK || b.tickBond > MAX_USABLE_TICK) revert TickRangeInvalid();

        // The whole supply, from the opening price to the top of the range. The
        // curve does not stop at the bond tick: `bond()` is a milestone, so
        // liquidity has to keep existing above it or the pool would simply run
        // out of tokens at the moment a launch succeeds.
        (b.tickLower, b.tickUpper) =
            b.tokenIsToken0 ? (b.tickStart, MAX_USABLE_TICK) : (MIN_USABLE_TICK, b.tickStart);

        uint160 sqrtStart = TickMath.getSqrtRatioAtTick(b.tickStart);

        address pool = v3Factory.getPool(b.token, ArgusUnits.USDC, POOL_FEE);
        if (pool == address(0)) pool = v3Factory.createPool(b.token, ArgusUnits.USDC, POOL_FEE);
        (uint160 existing,,,,,,) = IUniswapV3Pool(pool).slot0();
        if (existing == 0) IUniswapV3Pool(pool).initialize(sqrtStart);
        b.pool = pool;

        // Read the price back out of slot0 rather than trusting the write, and
        // check BOTH fields. The price catches the case this project has already
        // shipped once - `amount << 192` truncating silently and initializing a
        // pool at 1.5e7 times the intended price - and it catches a griefer who
        // created and priced this pool between {_grindSalt} and here.
        //
        // The TICK is the one that protects single-sidedness, and it is not
        // implied by the price being "close". A price one wei off the exact tick
        // ratio still reports the right tick, but the position manager then
        // computes a non-zero quote requirement from the gap, and the launch dies
        // at `NotSingleSided` several calls later with nothing pointing at the
        // real cause. Initializing at exactly `getSqrtRatioAtTick(tickStart)` is
        // what makes the quote side exactly zero, so assert exactly that.
        (uint160 got, int24 gotTick,,,,,) = IUniswapV3Pool(pool).slot0();
        if (got != sqrtStart || gotTick != b.tickStart) revert PoolMispriced();

        ArgusTaxToken(payable(b.token)).setMainPool(pool);

        // Graduate NOW, before the position exists. See the contract note: this
        // lineage has no pre-graduation phase, so the `graduated` gate would
        // otherwise block the Portal's own curve mint and nothing else. It also
        // has to happen before the mint for a second reason - `graduated` is what
        // turns the token-level tax on, and a token that graduated later would
        // trade untaxed for however long that took.
        ArgusTaxToken(payable(b.token)).graduate();
    }

    /// @dev The single-sided curve position: the whole supply, one range, zero
    ///      quote consumed. Ported from `PotatoCurvePad._mintCurve`.
    function _mintCurve(Built memory b) private {
        uint256 supply = b.supply;
        IERC20(b.token).forceApprove(address(positionManager), supply);

        (uint256 desired0, uint256 desired1) = b.tokenIsToken0 ? (supply, uint256(0)) : (uint256(0), supply);

        uint256 used0;
        uint256 used1;
        (b.positionId, b.liquidity, used0, used1) = positionManager.mint(
            INonfungiblePositionManager.MintParams({
                token0: b.tokenIsToken0 ? b.token : ArgusUnits.USDC,
                token1: b.tokenIsToken0 ? ArgusUnits.USDC : b.token,
                fee: POOL_FEE,
                tickLower: b.tickLower,
                tickUpper: b.tickUpper,
                amount0Desired: desired0,
                amount1Desired: desired1,
                amount0Min: 0,
                amount1Min: 0,
                // Straight to the locker. The Portal never owns the NFT, so
                // there is no moment at which it could be persuaded, tricked
                // or upgraded into parting with it.
                recipient: b.locker,
                deadline: block.timestamp
            })
        );
        IERC20(b.token).forceApprove(address(positionManager), 0);

        (uint256 tokenUsed, uint256 quoteUsed) = b.tokenIsToken0 ? (used0, used1) : (used1, used0);

        // THE assertion of the whole design. A launch that consumed quote is not
        // a single-sided launch: it means the pool was priced off its tick
        // boundary, or the range was placed the wrong side of the price, and the
        // creator just silently paid for liquidity they were promised they would
        // not.
        if (quoteUsed != 0) revert NotSingleSided();
        if (b.liquidity == 0 || tokenUsed < supply - supply / 1000) revert SeedFailed();

        // Rounding in the liquidity maths leaves a few wei behind. Burn it rather
        // than let the Portal accumulate a dust balance of every token ever
        // launched - a holder tool reading the Portal's balance would report the
        // pad as a holder of something it cannot sell and does not want.
        uint256 residue = supply - tokenUsed;
        if (residue != 0) IERC20(b.token).safeTransfer(ArgusConstants.DEAD, residue);

        ArgusFeeLocker(payable(b.locker)).bindPosition(b.positionId, b.token, b.pool);
    }

    // ------------------------------------------------------------- dev buy --

    /// @dev The creator's optional opening buy, paid for with the quote they sent
    ///      with {launch}. Modelled on `PotatoCurvePad._devBuy`: a direct
    ///      `pool.swap` behind the `_expectedPoolCallback` guard, with the unspent
    ///      remainder refunded.
    ///
    ///      Two Arc-specific departures from that reference. There is no wrap
    ///      step, because the native asset IS the quote asset - `weth.deposit()`
    ///      and `weth.withdraw()` have no counterpart here and the router's
    ///      `WETH9()` is a stub that reverts. And the amount has to be floored to
    ///      a 1e12 multiple before it crosses into the pool, because the pool
    ///      prices in the 6-decimal ERC-20 view and cannot represent anything
    ///      finer; the sub-1e12 remainder is refunded with the rest rather than
    ///      being rounded away.
    ///
    ///      THE DEV BUY IS NOT TAXED, and that follows from the reference's shape
    ///      rather than from a separate decision: the pool pays this contract,
    ///      the Portal is tax-exempt, and the onward hop to the creator is exempt
    ///      for the same reason. Taking custody is what lets the cap be enforced
    ///      before the tokens land and the remainder be refunded exactly.
    function _devBuy(Built memory b) private {
        uint256 sentNative18 = msg.value;
        (uint256 spendableNative18,) = ArgusUnits.splitDust(sentNative18);
        uint256 amountUsdc6 = ArgusUnits.toUsdc6(spendableNative18);

        // A DEV BUY THIS SMALL IS DUST, NOT A BUY, AND IT USED TO REVERT THE
        // WHOLE LAUNCH. Uniswap takes its fee off the input BEFORE swapping -
        // `amountRemainingLessFee = mulDiv(amountIn, 1e6 - fee, 1e6)` in
        // `SwapMath.computeSwapStep` - so on the 1% tier an input of exactly one
        // 6dp unit floors to zero there: the pool moves no price, returns no
        // token, and keeps the unit as fee. `tokenDelta` then comes back zero,
        // the sanity check below reads that as "this is not the pool we think it
        // is" and reverts, and the creator loses a launch they have already paid
        // the gas to reach - at a rounding boundary exactly one unit wide, since
        // 1e11 wei was already refunded cleanly and 1e12 was not. Audit finding
        // L-5, 2026-09-03.
        //
        // Folded into the dust path rather than rejected with an error of its
        // own, because it IS the dust path: the sub-1e12 remainder and this are
        // both amounts that cannot buy anything, and both are now refunded whole
        // below. The condition is the pool's own arithmetic rather than a chosen
        // minimum, so it stays exact if the tier ever changes rather than
        // becoming a stale magic number.
        if (Math.mulDiv(amountUsdc6, FEE_DENOM - POOL_FEE, FEE_DENOM) == 0) amountUsdc6 = 0;

        if (amountUsdc6 != 0) {
            // Bounded by the bond tick, so a dev buy can never carry a launch
            // past its own milestone in the transaction that created it.
            uint160 limit = TickMath.getSqrtRatioAtTick(b.tickBond);

            _expectedPoolCallback = b.pool;
            // casting to 'int256' is safe because amountUsdc6 is the 6-decimal
            // view of a native balance the caller actually holds: 2**255 of those
            // units is ~60 orders of magnitude past the supply of any asset.
            // forge-lint: disable-next-line(unsafe-typecast)
            int256 exactIn = int256(amountUsdc6);
            (int256 amount0, int256 amount1) =
                IUniswapV3Pool(b.pool).swap(address(this), !b.tokenIsToken0, exactIn, limit, "");
            _expectedPoolCallback = address(0);

            // The quote leg is the one we pay, so it comes back positive; the
            // token leg comes back negative. Checking the signs BEFORE negating
            // is what stops a nonsensical delta becoming a balance-sized uint.
            // A zero fill fails here too, on purpose: the pool opens at
            // `tickStart`, strictly the near side of `tickBond`, so a swap that
            // moved nothing means the pool is not the one we think it is.
            int256 quoteDelta = b.tokenIsToken0 ? amount1 : amount0;
            int256 tokenDelta = b.tokenIsToken0 ? amount0 : amount1;
            if (quoteDelta <= 0 || tokenDelta >= 0) revert DevBuyFailed();

            // forge-lint: disable-next-line(unsafe-typecast)
            uint256 spentUsdc6 = uint256(quoteDelta);
            // forge-lint: disable-next-line(unsafe-typecast)
            uint256 tokensOut = uint256(-tokenDelta);

            // THE CAP LIVES HERE BECAUSE THE TOKEN NO LONGER HAS ONE. The design
            // this was written against said "capped by the token's anti-snipe
            // maxWallet"; anti-snipe was subsequently declined at the user's
            // decision and REMOVED from {ArgusTaxToken} (commit "rename liquidate
            // to swapBack, and decline anti-snipe"), so there is nothing to read.
            //
            // The cap is kept anyway, and the distinction matters. Declining
            // anti-snipe accepted that ANY wallet may take a large share in the
            // opening blocks - it has to race everyone else to do it. The dev buy
            // is not that: it executes inside the launch transaction, at the
            // opening tick, with no market to compete against. Uncapped, a
            // creator takes ~30% of supply for a few hundred dollars before a
            // single other buyer can exist, which is a different privilege from
            // the one that was accepted.
            //
            // It is a bound on ONE swap in ONE transaction, not a transfer
            // restriction: no other buyer is affected, and nothing here survives
            // the launch. Set {devBuyMaxBps} to {ArgusConstants-BPS} at deployment
            // to remove it entirely.
            if (tokensOut > (b.supply * devBuyMaxBps) / ArgusConstants.BPS) revert DevBuyExceedsCap();

            IERC20(b.token).safeTransfer(msg.sender, tokensOut);
            emit DevBuy(b.token, msg.sender, ArgusUnits.toNative18(spentUsdc6), tokensOut);

            sentNative18 -= ArgusUnits.toNative18(spentUsdc6);
        }

        // Whatever the pool did not take, including everything that could never
        // have been spent: the sub-1e12 remainder, and an amount the fee alone
        // would have consumed. Both leave `sentNative18` at the full `msg.value`
        // and come back whole. A creator who cannot receive their own refund
        // gets a reverted launch rather than a silent donation.
        if (sentNative18 != 0) {
            (bool ok,) = msg.sender.call{value: sentNative18}("");
            if (!ok) revert RefundFailed();
        }
    }

    /// @dev Pays the pool the quote side of the dev buy it is mid-way through.
    ///
    ///      An ERC-20 `transfer` on `0x3600`, not a native send: a Uniswap v3 pool
    ///      has no payable function, so `.call{value:}` to one reverts. On Arc the
    ///      transfer moves the same balance either way - one asset, two views -
    ///      and `transfer` is additionally the leg that does NOT consult the
    ///      chain's contract-level blocklist, which `transferFrom` does (on the
    ///      spender). Same reasoning as {ArgusTaxProcessor-uniswapV3SwapCallback}.
    function uniswapV3SwapCallback(int256 amount0Delta, int256 amount1Delta, bytes calldata) external {
        if (msg.sender != _expectedPoolCallback || _expectedPoolCallback == address(0)) {
            revert UnexpectedCallback();
        }
        // This contract only ever BUYS, so exactly one delta is positive and it
        // is always the quote leg.
        int256 owed = amount0Delta > 0 ? amount0Delta : amount1Delta;
        if (owed <= 0) revert UnexpectedCallback();
        // casting to 'uint256' is safe because owed > 0 was just checked
        // forge-lint: disable-next-line(unsafe-typecast)
        IERC20(ArgusUnits.USDC).safeTransfer(msg.sender, uint256(owed));
    }

    // ----------------------------------------------------------------- bond --

    /// @notice Latch the bond milestone once the price has crossed the bond tick.
    ///
    /// @dev MOVES NOTHING. There is no migration here and no second pool: the LP
    ///      has been locked in the locker since the launch transaction, and the
    ///      pool has been tradeable since the same block. This flips a progress
    ///      flag and emits an event, which is all "bonded" has ever meant in this
    ///      lineage. Permissionless, because a milestone nobody can record is not
    ///      a milestone.
    function bond(address token) external nonReentrant {
        Launch storage l = launches[token];
        if (l.creator == address(0)) revert UnknownToken();
        if (l.bonded) revert AlreadyBonded();
        if (!_crossedBond(l)) revert NotBonded();

        l.bonded = true;
        emit Bonded(token, l.pool, l.positionId);
    }

    // ---------------------------------------------------------------- views --

    /// @notice The address {launch} would produce for this caller and salt.
    /// @dev Runs the same grind as the launch, so a UI can show the contract
    ///      address before the transaction is signed. It can still move if
    ///      somebody creates a pool at the predicted address in the meantime,
    ///      which is exactly what the grind is there to route around.
    function predictToken(address creator, bytes32 salt) external view returns (address token) {
        (token,) = _grindSalt(creator, salt);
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

    /// @notice True when the price has crossed the bond tick and {bond} would
    ///         succeed.
    function bondable(address token) external view returns (bool) {
        Launch storage l = launches[token];
        if (l.creator == address(0) || l.bonded) return false;
        return _crossedBond(l);
    }

    /// @notice Progress from the opening price toward the bond price, in bps.
    function curveProgressBps(address token) external view returns (uint256) {
        Launch storage l = launches[token];
        if (l.creator == address(0)) revert UnknownToken();
        if (l.bonded) return ArgusConstants.BPS;

        (, int24 tick,,,,,) = IUniswapV3Pool(l.pool).slot0();
        // Put the two ends in ascending tick order first, then measure. In a
        // reversed pair the journey runs downhill and `done` counts the other
        // way; the span is positive in both cases.
        (int24 lo, int24 hi) = l.tokenIsToken0 ? (l.tickStart, l.tickBond) : (l.tickBond, l.tickStart);
        int256 span = int256(hi) - int256(lo);
        int256 done = l.tokenIsToken0 ? int256(tick) - int256(lo) : int256(hi) - int256(tick);

        if (done <= 0) return 0;
        if (done >= span) return ArgusConstants.BPS;
        // casting to 'uint256' is safe because 0 < done < span
        // forge-lint: disable-next-line(unsafe-typecast)
        return uint256((done * int256(uint256(ArgusConstants.BPS))) / span);
    }

    /// @notice The valuations the launch ACTUALLY opened and bonds at, which are
    ///         not quite the ones asked for: both ticks are snapped to the 1%
    ///         tier's spacing of 200, so each lands within ~1% of the request.
    /// @dev Derived from the stored ticks rather than stored themselves - two
    ///      fewer SSTOREs per launch for a number only a reader ever wants.
    function launchFdv(address token) external view returns (uint256 startFdvUsdc6, uint256 bondFdvUsdc6) {
        Launch storage l = launches[token];
        if (l.creator == address(0)) revert UnknownToken();
        uint256 supply = IERC20(token).totalSupply();
        return (
            _fdvFromTick(l.tickStart, l.tokenIsToken0, supply),
            _fdvFromTick(l.tickBond, l.tokenIsToken0, supply)
        );
    }

    // ------------------------------------------------------------ internals --

    function _crossedBond(Launch storage l) private view returns (bool) {
        (, int24 tick,,,,,) = IUniswapV3Pool(l.pool).slot0();
        // token0: buys push the tick UP, so bonding is at or above `tickBond`.
        // token1: the price is inverted, so the same buys push it DOWN.
        return l.tokenIsToken0 ? tick >= l.tickBond : tick <= l.tickBond;
    }

    /// @dev First address in the sequence with no code and no pool already
    ///      standing on it.
    ///
    ///      The pool check is the reason this exists. A v3 pool can be created
    ///      for an address that holds no code yet, so anyone who can predict the
    ///      next launch address can create and price that pool first and hand the
    ///      launch a rigged opening price. This makes them guess again, sixty-four
    ///      times over. It is a LIVENESS measure only - the safety net is the
    ///      slot0 read-back in {_openPool}, which refuses to launch onto a pool
    ///      that is not priced where we priced it, and that check is what must
    ///      never be removed.
    function _grindSalt(address creator, bytes32 userSalt)
        private
        view
        returns (address predicted, bytes32 salt)
    {
        uint256 seed = uint256(keccak256(abi.encode(creator, userSalt)));
        for (uint256 tries; tries < MAX_SALT_TRIES; ++tries) {
            salt = bytes32(seed + tries);
            predicted = Clones.predictDeterministicAddress(tokenImpl, salt, address(this));
            if (
                predicted.code.length == 0
                    && v3Factory.getPool(predicted, ArgusUnits.USDC, POOL_FEE) == address(0)
            ) return (predicted, salt);
        }
        revert LaunchGriefed();
    }

    /// @dev The tick whose price is `fdvUsdc6` for the whole of `supply18`,
    ///      snapped to {TICK_SPACING}.
    function _tickForFdv(bool tokenIs0, uint256 supply18, uint256 fdvUsdc6) private pure returns (int24) {
        return
            _alignToSpacing(TickMath.getTickAtSqrtRatio(_sqrtPriceX96FromFdv(tokenIs0, supply18, fdvUsdc6)));
    }

    /// @dev Price from a pair of RAW amounts, never from a "price", so the
    ///      18-vs-6 decimal asymmetry cannot be got backwards. Uniswap's price is
    ///      a ratio of raw amounts and knows nothing about decimals, so an 18dp
    ///      token quoted against the 6dp USDC view sits a factor of 1e12 from
    ///      where a human would put it. The ordering is read from the addresses
    ///      because `0x3600...0000` sits about 21% up the address space and
    ///      roughly one launched token in five sorts below it.
    ///
    ///      `mulDiv`, never `amount << 192`: Solidity TRUNCATES an over-wide shift
    ///      SILENTLY, and that exact mistake initialized a rehearsal pool in this
    ///      project at 1.5e7 times the intended price.
    ///
    ///      Q128 rather than the Q192 form in `DeployArgus._sqrtPriceX96For`, and
    ///      the difference is range, not style. `sqrt` of a uint256 returns at
    ///      most 128 bits, so the Q192 form cannot express a `sqrtPriceX96` above
    ///      2**128 at all, and `mulDiv` REVERTS (an OZ panic, not our error) once
    ///      the ratio passes 2**64 - reachable in the reversed ordering at a low
    ///      valuation, e.g. a 1e27 supply under about $54. Taking the square root
    ///      at Q128 and shifting the result by 32 covers the full v3 range.
    ///
    ///      The precision given up is irrelevant HERE and would not be in
    ///      `DeployArgus`. That script initializes a pool AT the price it derives.
    ///      This one only uses the price to pick a tick, and then initializes at
    ///      `getSqrtRatioAtTick` of that tick exactly.
    ///
    ///      The size of the error, stated so it can be checked rather than
    ///      trusted: `Math.sqrt` truncates, so the result is at most one ulp
    ///      below `sqrt(price) * 2**64` and the relative error in PRICE is under
    ///      `2**-63 / sqrt(price)`. One tick is 1e-4 in relative price, so the
    ///      error stays under a tick while `sqrt(price) * 2**64 > 2e4`. At a 1e27
    ///      supply and a $2,500 FDV that margin is about six orders of magnitude
    ///      in the token0 ordering and twenty-two in the reversed one.
    ///
    ///      It is NOT a universal bound, and the honest version matters more than
    ///      the flattering one: at an extreme supply-to-FDV ratio - 1e36 wei of
    ///      supply at a $1 FDV, token0-ordered - it approaches a full tick. Even
    ///      there the only consequence is landing on a NEIGHBOURING multiple of
    ///      200, because the snap to spacing absorbs it everywhere except exactly
    ///      at a rounding boundary. Single-sidedness is untouched either way: the
    ///      pool is initialized at `getSqrtRatioAtTick(tickStart)` exactly,
    ///      whichever tick that turns out to be, and exactness on the tick - not
    ///      accuracy of the tick - is what makes the quote side zero.
    function _sqrtPriceX96FromFdv(bool tokenIs0, uint256 supply18, uint256 fdvUsdc6)
        private
        pure
        returns (uint160)
    {
        // The whole supply is worth the whole FDV, so the pool's raw ratio is
        // simply one against the other, assigned by ordering.
        (uint256 amount0, uint256 amount1) = tokenIs0 ? (supply18, fdvUsdc6) : (fdvUsdc6, supply18);

        uint256 sqrtPriceX96 = Math.sqrt(Math.mulDiv(amount1, 1 << 128, amount0)) << 32;
        if (sqrtPriceX96 < TickMath.MIN_SQRT_RATIO || sqrtPriceX96 >= TickMath.MAX_SQRT_RATIO) {
            revert PriceOutOfRange();
        }
        // casting to 'uint160' is safe because the range check above is tighter
        // forge-lint: disable-next-line(unsafe-typecast)
        return uint160(sqrtPriceX96);
    }

    /// @dev The inverse of {_sqrtPriceX96FromFdv}, for the reader-facing views.
    ///      Two staged `mulDiv`s, never `sqrtP * sqrtP` in one step: that product
    ///      needs up to 320 bits.
    function _fdvFromTick(int24 tick, bool tokenIs0, uint256 supply18) private pure returns (uint256) {
        uint160 s = TickMath.getSqrtRatioAtTick(tick);
        return tokenIs0
            // supply is amount0, so fdv = supply * (sqrtP/2^96)^2
            ? Math.mulDiv(Math.mulDiv(supply18, s, Q96), s, Q96)
            // supply is amount1, so fdv = supply / (sqrtP/2^96)^2
            : Math.mulDiv(Math.mulDiv(supply18, Q96, s), Q96, s);
    }

    /// @dev Nearest multiple of {TICK_SPACING}. Solidity truncates division
    ///      toward zero, so the negative half needs its own branch or every tick
    ///      below zero rounds the wrong way.
    function _alignToSpacing(int24 tick) private pure returns (int24) {
        int24 spacing = TICK_SPACING;
        int24 q = tick / spacing;
        int24 r = tick % spacing;
        if (r >= spacing / 2) q += 1;
        else if (r <= -spacing / 2) q -= 1;
        return q * spacing;
    }

    // NO `receive()`, deliberately, and NO SWEEP - which means stray quote that
    // reaches this contract is stuck here forever. Said plainly because the
    // version of this note that stood until audit finding L-6 claimed there was
    // "never a balance to sweep" and then, one sentence later, described exactly
    // how one arrives.
    //
    // Through CODE the quote path is closed: it enters as `msg.value` on
    // {launch} and leaves in the same transaction as either a dev buy or a
    // refund, and nothing else here is payable, so a `receive()` would add a
    // door rather than close one. What that does not cover is balance arriving
    // without any code running - an ERC-20 `transfer` on `0x3600`, which on Arc
    // credits the native balance directly, plus the usual `selfdestruct` and
    // block-reward routes. A `receive()` would not have seen any of those
    // either; the difference is only that they are now admitted.
    //
    // Stuck, not stealable, and the two were checked separately.
    // `_expectedPoolCallback` is non-zero only around the one swap on the pool
    // this contract created in the same call, `owed` on an exact-input swap is
    // bounded by the amount the caller themselves sent, and the refund pays
    // `sentNative18`, which is `msg.value` minus what the pool took. No path
    // sizes a payment off `address(this).balance`.
    //
    // A permissionless sweep to the treasury was considered and declined. It
    // would be reachable by reentering from inside the refund's
    // `msg.sender.call` in {_devBuy}, where the balance still holds the caller's
    // own pending refund, so it would need the reentrancy guard merely to be
    // safe - a new function, a new failure mode, and a standing argument about
    // who may call it, to recover an amount that only appears by mistake. The
    // absence of privileged functions is this contract's whole security
    // argument, and it is worth more than the dust.
}
