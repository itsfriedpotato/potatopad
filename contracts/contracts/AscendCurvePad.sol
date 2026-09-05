// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";

// Imported for the `setPool` CAST only. Launches
// deploy {HigherToken} and {HigherRewardToken}, both of which descend from this,
// so the base type is the right one to call through. The token CREATION bytecode
// lives in {HigherTokenFactory} — see there for why (EIP-170).
import {PotatoToken} from "./PotatoToken.sol";
import {HigherFeeLocker} from "./HigherFeeLocker.sol";
import {HigherTokenFactory} from "./HigherTokenFactory.sol";
import {TickMath} from "./libraries/TickMath.sol";
import {ICLFactory, ICLPool, ISlipstreamPositionManager} from "./interfaces/ISlipstream.sol";
// The locker is venue-agnostic and typed against the Uniswap interface — see the
// constructor for why that is correct rather than merely convenient.
import {INonfungiblePositionManager, IWETH9} from "./interfaces/IUniswapV3.sol";

/// @title HigherCurvePad (single-sided-v3 bonding curve, 100% in up.)
/// @notice {PotatoCurvePad} retargeted from Uniswap V3 to up.'s Slipstream
///         concentrated-liquidity engine on Robinhood Chain. A launchpad whose
///         bonding curve IS a single-sided v3 position holding the whole supply.
///
///         Economically this pad is the same instrument as the Uniswap one: one
///         token, one pool, the entire supply minted into a single range above
///         the opening price, the position handed to a locker that can never
///         return the principal, fees split between the creator and the treasury,
///         a bond milestone that latches when price crosses the ceiling.
///
///         ## One launch type, on purpose
///
///         The Uniswap pad also ships holder-rewards and Give-the-Poor launches.
///         Neither is carried over here, and that is a deliberate narrowing rather
///         than an unfinished port.
///
///         Both of those lines exist to pay holders out of the pool's fee growth,
///         which means reading `ticks()` on every transfer. That read is the one
///         place Slipstream diverges from Uniswap in a way that does NOT announce
///         itself: the two fee-growth words move from indices 2,3 to 3,4, and a
///         wrong index returns liquidity where fee growth belongs and misprices
///         every holder silently, with no revert and no event. Dropping those
///         launch types removes that read from this deployment entirely.
///
///         The saving is not just risk. The pad no longer needs a second token
///         line, a second factory, a tier registry, or the bind-position handshake,
///         so a launch is cheaper and the deployment is smaller.
///
///         ## What actually differs, and why it is not cosmetic
///
///         Slipstream keys pools by TICK SPACING rather than fee, and up.'s
///         factory maps spacing 2000 -> 1%. The Uniswap pad's `TICK_SPACING = 200`
///         is 1% there but **0.3% here**, so copying the constant across would
///         have quietly cut the pad's fee revenue by ~70%. {TICK_SPACING} is 2000
///         below, and the constructor asserts the factory agrees that it means 1%
///         — a mis-wired factory reverts at deploy instead of launching a pad that
///         under-earns forever.
///
///         The coarser grid is a real trade-off, not just a different number. Tick
///         bounds snap to multiples of 2000 instead of 200, so the opening and bond
///         prices land on a grid roughly 22% apart rather than 2% apart. The pad
///         still reports exactly where it landed — {actualStartFdv} and
///         {actualTopFdv} are computed from the SNAPPED ticks, not the targets — so
///         a deployer picks targets knowing the grid will move them. See
///         docs/UP_PORT.md for the arithmetic at the live parameters.
///
///         Pool creation also collapses: Slipstream's `createPool` takes the
///         starting price and initializes in the same call, so the Uniswap
///         "create, read slot0, maybe initialize" sequence is gone. Like Uniswap's,
///         it reverts when the pool already exists, so a launch front-run onto the
///         predicted CREATE2 address still reverts rather than opening a curve at
///         a price this pad did not choose.
///
///         Everything else — `slot0` losing a field, `ticks` gaining two — is
///         decode shape, handled here and in {HigherRewardToken}.
contract HigherCurvePad is ReentrancyGuard {
    using SafeERC20 for IERC20;

    // types

    struct CurveInfo {
        address creator;
        address pool;
        uint256 positionId; // the single-sided position (the curve AND the LP)
        bool bonded; // if bonded or not
    }

    /// @notice Metadata
    struct TokenMeta {
        string imageURI;
        string website;
        string twitter;
        string telegram;
    }


    // -constants --

    uint256 public constant TOTAL_SUPPLY = 1_000_000_000e18;

    /// @notice The BASE (resting) swap fee of the tier this pad launches into, in
    ///         hundredths of a bip. Informational on-chain and asserted against the
    ///         factory at construction — it is NOT part of a Slipstream pool's
    ///         identity the way a Uniswap fee tier is, and it is not what a swap
    ///         necessarily pays: up. resolves the live rate per-swap from a
    ///         replaceable fee module, bounded base <= live <= cap. Nothing here
    ///         depends on the fee being constant; off-chain quoting must go through
    ///         the quoter rather than assume 1%.
    uint24 public constant POOL_FEE = 10_000;

    /// @notice The tick spacing this pad launches into — up.'s 1% tier.
    /// @dev 2000, NOT the 200 that means 1% on Uniswap V3. On up.'s factory 200 is
    ///      the 0.3% tier.
    ///
    ///      The constructor proves this spacing's DEFAULT fee is 1%, which is what
    ///      a pool created here is born with. It does not and cannot prove the fee
    ///      stays 1%: up.'s `swapFeeManager` can override any individual pool
    ///      afterward, bounded by its fee module's own 3% ceiling. Treat 1% as the
    ///      opening rate, not a guarantee, and read `getSwapFee(pool)` for a live
    ///      one. See docs/UP_PORT.md section 7.
    int24 public constant TICK_SPACING = 2000;

    uint256 internal constant BPS = 10_000;

    uint256 public constant MAX_SALT_TRIES = 64;

    //  immutables --

    /// @notice Receives the protocol half of fees (via the locker).
    address public immutable treasury;

    uint256 public immutable targetStartFdv;
    uint256 public immutable targetTopFdv;
    uint256 public immutable actualStartFdv;
    uint256 public immutable actualTopFdv;

    /// @notice Curve tick bounds in the token0 convention (aligned to TICK_SPACING).
    ///         `tickFloor` is the opening price.
    ///         `tickCeil` is the bond price.
    int24 public immutable tickFloor;
    int24 public immutable tickCeil;

    ICLFactory public immutable v3Factory;
    ISlipstreamPositionManager public immutable positionManager;
    IWETH9 public immutable weth;
    HigherFeeLocker public immutable locker;
    /// @notice Deploys launch tokens on this pad's behalf, and the CREATE2 deployer
    ///         every token address derives from. Carries both the plain and the
    ///         reward token bytecode, which this pad cannot hold without exceeding
    ///         the EIP-170 contract size limit. See {HigherTokenFactory}.
    HigherTokenFactory public immutable tokenFactory;


    // - storage --

    mapping(address => CurveInfo) public curves;
    address[] public allTokens;


    /// @notice The pad admin — two powers: block NEW launches by name via {setBanned},
    ///         and reassign a token's FUTURE creator-fee share via the locker's
    ///         {redirectFees}. It cannot touch launched tokens, the locked principal,
    ///         the treasury cut, already-accrued claimable balances, or pools, and holds
    ///         no keys to any token. Renouncing to address(0) freezes both powers forever.
    address public owner;

    /// @notice Normalized name/symbol hashes that {createToken} rejects — the on-chain
    ///         anti-vampire shield for curated "ancient" runners.
    mapping(bytes32 => bool) public banned;

    /// @dev Set only during a dev-buy swap, to authenticate the callback.
    address internal _expectedPoolCallback;

    // - events --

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
    event CurveOpened(address indexed token, address indexed pool, uint256 positionId, uint128 liquidity);
    event DevBuy(address indexed token, address indexed creator, uint256 ethIn, uint256 tokensOut);
    event Bonded(address indexed token, address indexed pool, uint256 positionId);
    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);
    event BannedSet(bytes32 indexed wordHash, bool banned);

    // - errors --

    error InvalidConfig();
    error EthTransferFailed();
    error UnexpectedCallback();
    error NotSingleSided();
    error SeedFailed();
    error TickRangeInvalid();
    error LaunchGriefed();
    error UnknownToken();
    error AlreadyBonded();
    error NotBonded();
    error Banned();
    error OnlyOwner();
    /// @dev The factory does not agree that {TICK_SPACING} is the 1% tier. Only
    ///      reachable at deploy time, and only from a wrong factory address or a
    ///      spacing that was never enabled.
    error WrongFeeTier();

    // - modifiers --

    modifier onlyOwner() {
        if (msg.sender != owner) revert OnlyOwner();
        _;
    }

    // - constructor --

    /// @param startFdvWei_ opening market cap in wei.
    /// @param bondFdvWei_ bond market cap in wei
    constructor(
        address treasury_,
        uint256 startFdvWei_,
        uint256 bondFdvWei_,
        ICLFactory v3Factory_,
        ISlipstreamPositionManager positionManager_,
        IWETH9 weth_,
        address owner_,
        string[] memory initialBannedWords_,
        HigherTokenFactory tokenFactory_
    ) {
        if (
            treasury_ == address(0) || owner_ == address(0) || startFdvWei_ == 0
                || bondFdvWei_ <= startFdvWei_ || address(v3Factory_) == address(0)
                || address(positionManager_) == address(0) || address(weth_) == address(0)
        ) revert InvalidConfig();

        // Prove the spacing means what this pad thinks it means, against the
        // factory we will actually launch into. Slipstream derives a pool's fee
        // from its spacing, and the mapping is deployment-specific: on up.'s
        // factory 2000 -> 1% and 200 -> 0.3%. Without this check, pointing the pad
        // at a factory with a different table (or fat-fingering the spacing) yields
        // a pad that launches into the wrong tier and under-earns silently for its
        // entire life. There is no recovery from that — the constant is immutable
        // and every pool is already keyed by it — so it is worth one SLOAD at
        // deploy to make it unrepresentable.
        if (v3Factory_.tickSpacingToFee(TICK_SPACING) != POOL_FEE) revert WrongFeeTier();

        treasury = treasury_;
        targetStartFdv = startFdvWei_;
        targetTopFdv = bondFdvWei_;
        v3Factory = v3Factory_;
        positionManager = positionManager_;
        weth = weth_;

        int24 floor_ = _alignToSpacing(TickMath.getTickAtSqrtRatio(_sqrtPriceX96FromFdv(startFdvWei_)));
        int24 ceil_ = _alignToSpacing(TickMath.getTickAtSqrtRatio(_sqrtPriceX96FromFdv(bondFdvWei_)));
        if (floor_ >= ceil_) revert TickRangeInvalid();
        tickFloor = floor_;
        tickCeil = ceil_;
        // Computed from the SNAPPED ticks, so these report where the curve really
        // opens and bonds rather than what was asked for. On the 2000 grid the gap
        // between ask and actual is up to ~10% either way, against ~1% on Uniswap's
        // 200 grid — read these back after deploying, not the targets.
        actualStartFdv = _fdvFromSqrtPriceX96(TickMath.getSqrtRatioAtTick(floor_));
        actualTopFdv = _fdvFromSqrtPriceX96(TickMath.getSqrtRatioAtTick(ceil_));

        // The locker is deliberately NOT forked for up. Its only position-manager
        // calls are `positions` and `collect`, and Slipstream leaves both
        // ABI-compatible: `collect` is byte-identical, and `positions` keeps the
        // same 12-field shape with `tickSpacing` occupying the slot Uniswap uses
        // for `fee` — a field the locker skips. Casting through the address is
        // therefore sound, and reusing the audited locker beats forking it to
        // change nothing.
        locker = new HigherFeeLocker(
            INonfungiblePositionManager(address(positionManager_)), weth_, treasury_
        );
        // The factories are deployed EXTERNALLY (the pad's own initcode cannot
        // carry theirs — EIP-3860) and wired here with full verification, so a
        // mis-wired deployment reverts instead of launching broken tokens. The
        // locker's address is deterministic (the pad's first CREATE, nonce 1),
        // which is what lets the script construct the factories before the pad.
        if (
            tokenFactory_.pad() != address(this) || tokenFactory_.locker() != address(locker)
        ) revert InvalidConfig();
        tokenFactory = tokenFactory_;

        owner = owner_;
        emit OwnershipTransferred(address(0), owner_);
        // Seed the on-chain anti-vampire blacklist with the curated names/symbols.
        for (uint256 i; i < initialBannedWords_.length; ++i) {
            banned[_normHash(bytes(initialBannedWords_[i]))] = true;
        }
    }

    // - create curve --

    /// @notice Launches a token and opens its single-sided-v3 bonding curve.
    /// @param salt Fresh random entropy to make ca unique
    function createToken(
        string calldata name,
        string calldata symbol,
        TokenMeta calldata meta,
        bytes32 salt
    ) external payable nonReentrant returns (address token) {
        return _launch(name, symbol, meta, salt);
    }


    /// @dev The whole launch. This pad ships ONE launch type: a plain curve token
    ///      whose fees split between the creator and the treasury. The
    ///      holder-rewards and Give-the-Poor lines were deliberately not carried
    ///      over from the Uniswap pad. See the contract header for why.
    function _launch(
        string calldata name,
        string calldata symbol,
        TokenMeta calldata meta,
        bytes32 salt
    ) internal returns (address token) {
        // Anti-vampire shield: reject blacklisted names/symbols (normalized to match
        // the client's trim().toLowerCase()) before doing any work.
        if (banned[_normHash(bytes(name))] || banned[_normHash(bytes(symbol))]) revert Banned();

        // The token is deployed by a factory (the pad cannot embed creation
        // bytecodes without breaking size limits), so the CREATE2 address
        // derives from the FACTORY — see {_computeTokenAddress}.
        address deployer = address(tokenFactory);
        bytes32 initCodeHash = tokenFactory.initCodeHash(name, symbol);

        uint256 seed = uint256(keccak256(abi.encode(msg.sender, salt)));
        uint256 tries;
        address predicted;
        for (; tries < MAX_SALT_TRIES;) {
            predicted = _computeTokenAddress(deployer, bytes32(seed), initCodeHash);
            if (
                predicted.code.length == 0
                    && v3Factory.getPool(predicted, address(weth), TICK_SPACING) == address(0)
            ) break;
            unchecked {
                ++tries;
                ++seed;
            }
        }
        if (tries == MAX_SALT_TRIES) revert LaunchGriefed();

        token = tokenFactory.deploy(name, symbol, bytes32(seed));
        // CREATE2 determinism: the deployed address is exactly the one we vetted.
        assert(token == predicted);

        bool tokenIs0 = token < address(weth);
        (int24 tickLower, int24 tickUpper, int24 initTick) = _rangeFor(tokenIs0);

        // One call where Uniswap needs two: Slipstream's factory deploys the pool
        // AND initializes it at the given price, so there is no separate
        // `initialize` and no "was it already initialized" branch. It reverts if
        // the pool exists, exactly as Uniswap's `createPool` does, so a front-run
        // onto `predicted` between the vetting loop above and this line still
        // reverts the launch instead of opening the curve at a price we did not
        // choose.
        address pool = v3Factory.createPool(
            token, address(weth), TICK_SPACING, TickMath.getSqrtRatioAtTick(initTick)
        );
        PotatoToken(token).setPool(pool);

        (uint256 positionId, uint128 liquidity) = _mintCurve(token, tokenIs0, tickLower, tickUpper);
        // No reward sink and no creator override: every launch here splits its fees
        // between the creator and the treasury on the locker's default terms.
        locker.register(positionId, token, msg.sender, address(0), 0);


        curves[token] = CurveInfo({creator: msg.sender, pool: pool, positionId: positionId, bonded: false});
        allTokens.push(token);

        emit TokenCreated(
            token, msg.sender, name, symbol, pool, meta.imageURI, meta.website, meta.twitter, meta.telegram
        );
        emit CurveOpened(token, pool, positionId, liquidity);


        if (msg.value > 0) {
            _devBuy(token, pool, tokenIs0, msg.value);
        }
    }

    function _mintCurve(address token, bool tokenIs0, int24 tickLower, int24 tickUpper)
        internal
        returns (uint256 tokenId, uint128 liquidity)
    {
        IERC20(token).forceApprove(address(positionManager), TOTAL_SUPPLY);
        (uint256 amount0Desired, uint256 amount1Desired) =
            tokenIs0 ? (TOTAL_SUPPLY, uint256(0)) : (uint256(0), TOTAL_SUPPLY);

        uint256 used0;
        uint256 used1;
        (tokenId, liquidity, used0, used1) = positionManager.mint(
            ISlipstreamPositionManager.MintParams({
                token0: tokenIs0 ? token : address(weth),
                token1: tokenIs0 ? address(weth) : token,
                // Slipstream keys the pool by SPACING, not fee — see {TICK_SPACING}.
                tickSpacing: TICK_SPACING,
                tickLower: tickLower,
                tickUpper: tickUpper,
                amount0Desired: amount0Desired,
                amount1Desired: amount1Desired,
                amount0Min: 0,
                amount1Min: 0,
                recipient: address(locker),
                deadline: block.timestamp,
                // Zero means "the pool already exists, do not create it". The pad
                // created and priced it above, so letting the NPM create one here
                // would be a second source of truth for the opening price.
                sqrtPriceX96: 0
            })
        );
        IERC20(token).forceApprove(address(positionManager), 0);

        (uint256 tokenUsed, uint256 wethUsed) = tokenIs0 ? (used0, used1) : (used1, used0);
        if (wethUsed != 0) revert NotSingleSided();
        if (liquidity == 0 || tokenUsed < TOTAL_SUPPLY - TOTAL_SUPPLY / 1000) revert SeedFailed();
    }

    // - dev-buy --

    function _devBuy(address token, address pool, bool tokenIs0, uint256 ethIn) internal {
        weth.deposit{value: ethIn}();
        bool zeroForOne = !tokenIs0;
        uint160 sqrtLimit = TickMath.getSqrtRatioAtTick(tokenIs0 ? tickCeil : -tickCeil);

        _expectedPoolCallback = pool;
        (int256 amount0, int256 amount1) =
            ICLPool(pool).swap(address(this), zeroForOne, int256(ethIn), sqrtLimit, abi.encode(token));
        _expectedPoolCallback = address(0);

        uint256 wethSpent = uint256(tokenIs0 ? amount1 : amount0);
        uint256 tokensOut = uint256(-(tokenIs0 ? amount0 : amount1));

        // No cap. {HigherToken} ships without the max-wallet check, so a dev buy
        // is bounded only by the ETH attached and by what the curve will sell at
        // the prices it walks through.
        IERC20(token).safeTransfer(msg.sender, tokensOut);
        emit DevBuy(token, msg.sender, wethSpent, tokensOut);

        uint256 refund = ethIn - wethSpent;
        if (refund > 0) {
            weth.withdraw(refund);
            (bool ok,) = msg.sender.call{value: refund}("");
            if (!ok) revert EthTransferFailed();
        }
    }

    /// @dev Slipstream kept Uniswap V3's callback name, so this signature is
    ///      unchanged and the pool recognises it without a shim.
    function uniswapV3SwapCallback(int256 amount0Delta, int256 amount1Delta, bytes calldata data)
        external
    {
        if (msg.sender != _expectedPoolCallback || _expectedPoolCallback == address(0)) {
            revert UnexpectedCallback();
        }
        address token = abi.decode(data, (address));
        bool tokenIs0 = token < address(weth);
        if (amount0Delta > 0) {
            IERC20(tokenIs0 ? token : address(weth)).safeTransfer(msg.sender, uint256(amount0Delta));
        }
        if (amount1Delta > 0) {
            IERC20(tokenIs0 ? address(weth) : token).safeTransfer(msg.sender, uint256(amount1Delta));
        }
    }

    // - bond --

    /// @notice Latches the bond milestone once the price crosses the bond tick. The LP
    ///         position is ALREADY locked in the locker from launch, so this moves no
    ///         funds or liquidity — it only flips the `bonded` progress flag and emits
    ///         an event (a marker for the UI, not a state migration).
    function bond(address token) external nonReentrant {
        CurveInfo storage c = curves[token];
        if (c.creator == address(0)) revert UnknownToken();
        if (c.bonded) revert AlreadyBonded();
        if (!_priceCrossedBond(token)) revert NotBonded();

        c.bonded = true;
        emit Bonded(token, c.pool, c.positionId);
    }

    // - views --

    /// @dev True once the pool price has crossed the bond tick (~80% sold).
    function _priceCrossedBond(address token) internal view returns (bool) {
        CurveInfo storage c = curves[token];
        (, int24 tick,,,,) = ICLPool(c.pool).slot0();
        // token0: price rises with buys (tick up) it means that it bonded at tickCeil.
        // token1: price is inverted (tick down) -> it means that it bonded bonded at -tickCeil.
        return (token < address(weth)) ? tick >= tickCeil : tick <= -tickCeil;
    }

    /// @notice True when the curve has reached the bond price and can be locked
    function bondable(address token) external view returns (bool) {
        CurveInfo storage c = curves[token];
        if (c.creator == address(0) || c.bonded) return false;
        return _priceCrossedBond(token);
    }

    /// @notice Curve progress toward the bond price.
    function curveProgressBps(address token) external view returns (uint256) {
        CurveInfo storage c = curves[token];
        if (c.creator == address(0)) revert UnknownToken();
        if (c.bonded) return BPS;
        (, int24 tick,,,,) = ICLPool(c.pool).slot0();
        bool tokenIs0 = token < address(weth);
        int24 lo = tokenIs0 ? tickFloor : -tickCeil;
        int24 hi = tokenIs0 ? tickCeil : -tickFloor;
        int24 cur = tick;
        int256 span = int256(hi - lo);
        int256 done = tokenIs0 ? int256(cur - lo) : int256(hi - cur);
        if (done <= 0) return 0;
        if (done >= span) return BPS;
        return uint256((done * int256(BPS)) / span);
    }

    function tokenCount() external view returns (uint256) {
        return allTokens.length;
    }

    function getTokens(uint256 offset, uint256 limit) external view returns (address[] memory page) {
        uint256 n = allTokens.length;
        if (offset >= n) return new address[](0);
        uint256 end = Math.min(offset + limit, n);
        page = new address[](end - offset);
        for (uint256 i = offset; i < end; i++) {
            page[i - offset] = allTokens[i];
        }
    }

    // - admin --

    /// @notice Add/remove a name or symbol from the launch blacklist. Owner-only.
    ///         Normalized (trim + ASCII-lowercase) before hashing, so it matches
    ///         however a creator capitalizes/pads it.
    function setBanned(string calldata word, bool isBanned) external onlyOwner {
        bytes32 h = _normHash(bytes(word));
        banned[h] = isBanned;
        emit BannedSet(h, isBanned);
    }

    /// @notice Hand admin to a new address (e.g. a multisig), or to address(0) to
    ///         renounce and freeze the blacklist + fee-redirect powers forever.
    function transferOwnership(address newOwner) external onlyOwner {
        emit OwnershipTransferred(owner, newOwner);
        owner = newOwner;
    }

    // - internals --

    /// @dev The single-sided curve position.
    function _rangeFor(bool tokenIs0)
        internal
        view
        returns (int24 tickLower, int24 tickUpper, int24 initTick)
    {
        int24 minTick = (TickMath.MIN_TICK / TICK_SPACING) * TICK_SPACING;
        int24 maxTick = (TickMath.MAX_TICK / TICK_SPACING) * TICK_SPACING;
        if (tokenIs0) {
            return (tickFloor, maxTick, tickFloor);
        } else {
            return (minTick, -tickFloor, -tickFloor);
        }
    }

    function _sqrtPriceX96FromFdv(uint256 fdv) internal pure returns (uint160) {
        return uint160(Math.sqrt(Math.mulDiv(fdv, 1 << 192, TOTAL_SUPPLY)));
    }

    function _fdvFromSqrtPriceX96(uint160 sqrtPriceX96) internal pure returns (uint256) {
        uint256 p = uint256(sqrtPriceX96);
        return Math.mulDiv(p * p, TOTAL_SUPPLY, 1 << 192);
    }

    /// @dev The deployer is a factory, NOT the pad — the factory carries the token
    ///      creation bytecode and issues the CREATE2, so the address derives from
    ///      it (the poor-token line has its own factory/deployer).
    function _computeTokenAddress(address deployer, bytes32 salt, bytes32 initCodeHash)
        internal
        pure
        returns (address)
    {
        return address(
            uint160(
                uint256(
                    keccak256(abi.encodePacked(bytes1(0xff), deployer, salt, initCodeHash))
                )
            )
        );
    }

    /// @dev keccak of a name/symbol normalized to match the client's trim().toLowerCase():
    ///      strips surrounding ASCII spaces and lowercases ASCII A-Z. ASCII-only — Unicode
    ///      look-alikes and non-exact variants (e.g. "CASHCAT2") are NOT caught, same
    ///      limitation as the client check.
    function _normHash(bytes memory b) internal pure returns (bytes32) {
        uint256 len = b.length;
        uint256 start = 0;
        while (start < len && b[start] == 0x20) ++start;
        uint256 end = len;
        while (end > start && b[end - 1] == 0x20) --end;
        bytes memory out = new bytes(end - start);
        for (uint256 i = start; i < end; ++i) {
            bytes1 c = b[i];
            if (c >= 0x41 && c <= 0x5A) c = bytes1(uint8(c) + 32); // A-Z -> a-z
            out[i - start] = c;
        }
        return keccak256(out);
    }

    function _alignToSpacing(int24 tick) internal pure returns (int24) {
        int24 spacing = TICK_SPACING;
        int24 q = tick / spacing;
        int24 r = tick % spacing;
        if (r >= spacing / 2) q += 1;
        else if (r <= -spacing / 2) q -= 1;
        return q * spacing;
    }

    receive() external payable {
        if (msg.sender != address(weth)) revert EthTransferFailed();
    }
}
