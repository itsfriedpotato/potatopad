// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/*
 * PotatoLPRouter — one-transaction, fee-taking Uniswap v3 liquidity for PotatoPad.
 *
 * Uniswap's NonfungiblePositionManager (NPM) can't pay an external treasury, and
 * an EOA tx has a single entry point, so a disclosed platform fee can't ride
 * inside a mint/collect without a thin router in front of it. This is that
 * router. It is IMMUTABLE and NON-OWNING: it never holds the position NFT beyond
 * the length of one call, keeps no token balances between calls, and `treasury`
 * and `feeBps` are set once at deploy and can never change. `feeBps` is hard-
 * capped at 10% in the constructor.
 *
 * It extends the reference PondLPRouter (adds only) to PotatoPad's LP money path:
 *
 *   ADD (copied from Pond, fee on the ETH/token side, position minted to the user)
 *     - addTwoSided / addSingleSided
 *     - increaseTwoSided / increaseSingleSided
 *   ADD MANY (PotatoPad strategy shapes: N positions in one tx, fee skimmed once)
 *     - addTwoSidedMany / addSingleSidedMany
 *   CLAIM (collect accrued fees, fee off the WETH proceeds — EARNED fees only)
 *     - collectFees
 *
 * There is deliberately NO remove/close path here: withdrawing principal is
 * fee-free and needs no router, so the frontend routes decreaseLiquidity +
 * collect(recipient = user) straight to the NPM. Principal is never taxed.
 *
 * FEE SIDE. The fee is always taken on the ETH/WETH side so the treasury accrues
 * the pair's ETH asset, never a memecoin. On the ADD paths the fee is skimmed
 * from native ETH and paid to the treasury as native ETH (Pond's behaviour,
 * copied verbatim). On the CLAIM path the earned fees arrive as WETH (the NPM
 * sends the pool's WETH to this router); the fee is forwarded to the treasury AS
 * WETH and only the user's remainder is unwrapped to native ETH. The non-WETH
 * token is always forwarded whole (never fee'd) to the user.
 *
 * collectFees requires the caller to have approved this router as an operator on
 * the NFT first — NPM.setApprovalForAll(router, true) or NPM.approve(router,
 * tokenId) — and only the NFT owner may call for their own tokenId.
 *
 * WETH-paired positions only: collectFees reverts (NotWethPair) if neither side
 * of the position is WETH. It does not support fee-on-transfer tokens (neither
 * does a v3 mint).
 */

interface INonfungiblePositionManager {
    struct MintParams {
        address token0;
        address token1;
        uint24 fee;
        int24 tickLower;
        int24 tickUpper;
        uint256 amount0Desired;
        uint256 amount1Desired;
        uint256 amount0Min;
        uint256 amount1Min;
        address recipient;
        uint256 deadline;
    }

    function mint(MintParams calldata params)
        external
        payable
        returns (uint256 tokenId, uint128 liquidity, uint256 amount0, uint256 amount1);

    struct IncreaseLiquidityParams {
        uint256 tokenId;
        uint256 amount0Desired;
        uint256 amount1Desired;
        uint256 amount0Min;
        uint256 amount1Min;
        uint256 deadline;
    }

    function increaseLiquidity(IncreaseLiquidityParams calldata params)
        external
        payable
        returns (uint128 liquidity, uint256 amount0, uint256 amount1);

    struct CollectParams {
        uint256 tokenId;
        address recipient;
        uint128 amount0Max;
        uint128 amount1Max;
    }

    function collect(CollectParams calldata params)
        external
        payable
        returns (uint256 amount0, uint256 amount1);

    function positions(uint256 tokenId)
        external
        view
        returns (
            uint96 nonce,
            address operator,
            address token0,
            address token1,
            uint24 fee,
            int24 tickLower,
            int24 tickUpper,
            uint128 liquidity,
            uint256 feeGrowthInside0LastX128,
            uint256 feeGrowthInside1LastX128,
            uint128 tokensOwed0,
            uint128 tokensOwed1
        );

    function ownerOf(uint256 tokenId) external view returns (address owner);

    function refundETH() external payable;
}

interface IERC20 {
    function transfer(address to, uint256 value) external returns (bool);
    function transferFrom(address from, address to, uint256 value) external returns (bool);
    function approve(address spender, uint256 value) external returns (bool);
}

interface IWETH9 {
    function withdraw(uint256 amount) external;
}

contract PotatoLPRouter {
    INonfungiblePositionManager public immutable npm;
    address public immutable weth;
    address public immutable treasury;
    uint16 public immutable feeBps; // e.g. 100 = 1%

    /// Cap on positions minted per multi-add tx (bounds gas and calldata).
    uint256 public constant MAX_POSITIONS = 20;

    uint256 private _locked = 1;

    /// One sub-position for a multi-add. `amountEth`/`amountToken` are the WETH-
    /// side and token-side amounts DESIRED for this position; the *Min fields are
    /// the caller's slippage floors for those sides. For single-sided-many,
    /// `amountEth`/`amountEthMin` are ignored.
    struct MintPos {
        int24 tickLower;
        int24 tickUpper;
        uint256 amountEth;
        uint256 amountToken;
        uint256 amountEthMin;
        uint256 amountTokenMin;
    }

    event LiquidityAdded(
        address indexed user,
        address indexed token,
        uint256 indexed tokenId,
        bool singleSided,
        uint256 ethFee,
        uint256 tokenFee
    );

    event LiquidityIncreased(
        address indexed user,
        address indexed token,
        uint256 indexed tokenId,
        bool singleSided,
        uint256 ethFee,
        uint256 tokenFee
    );

    event LiquidityAddedMany(
        address indexed user,
        address indexed token,
        uint256 count,
        uint256 ethFee,
        uint256 tokenFee
    );

    event FeesCollected(
        address indexed user,
        address indexed token,
        uint256 indexed tokenId,
        uint256 wethOut,
        uint256 wethFee,
        uint256 tokenOut
    );

    error FeeTooHigh();
    error NoEth();
    error ZeroAmount();
    error Reentrant();
    error EthTransferFailed();
    error TransferFailed();
    error BadPositionCount();
    error AmountMismatch();
    error NotOwner();
    error NotWethPair();

    modifier nonReentrant() {
        if (_locked != 1) revert Reentrant();
        _locked = 2;
        _;
        _locked = 1;
    }

    constructor(address _npm, address _weth, address _treasury, uint16 _feeBps) {
        if (_feeBps > 1000) revert FeeTooHigh(); // hard cap 10%, disclosed value is lower
        npm = INonfungiblePositionManager(_npm);
        weth = _weth;
        treasury = _treasury;
        feeBps = _feeBps;
    }

    /// NPM.refundETH and IWETH9.withdraw both pay native ETH back to this contract.
    receive() external payable {}

    /* ────────────────────────────── ADD (single) ─────────────────────────────
     * Copied verbatim from PondLPRouter. Fee skimmed off the ETH side (two-sided)
     * or the token side (single-sided) BEFORE the NPM call, position minted to the
     * user, refundETH + dust refunds. */

    /**
     * Two-sided add. The user sends ETH as msg.value and must have approved
     * `token` to this router. The ETH fee is skimmed to the treasury; the rest is
     * paired with the token in a position minted to the user. Unused ETH and token
     * are refunded. `amountEthMin`/`amountTokenMin` are the caller's slippage
     * floors for the ETH side and token side; this maps them onto the pool's
     * token0/token1 ordering internally.
     */
    function addTwoSided(
        address token,
        uint24 fee,
        int24 tickLower,
        int24 tickUpper,
        uint256 tokenAmount,
        uint256 amountEthMin,
        uint256 amountTokenMin,
        uint256 deadline
    ) external payable nonReentrant returns (uint256 tokenId) {
        if (msg.value == 0) revert NoEth();
        if (tokenAmount == 0) revert ZeroAmount();

        uint256 ethFee = (msg.value * feeBps) / 10000;
        uint256 lpEth = msg.value - ethFee;

        _pull(token, msg.sender, tokenAmount);
        _approve(token, address(npm), tokenAmount);

        bool wethIsToken0 = weth < token;
        INonfungiblePositionManager.MintParams memory p = INonfungiblePositionManager.MintParams({
            token0: wethIsToken0 ? weth : token,
            token1: wethIsToken0 ? token : weth,
            fee: fee,
            tickLower: tickLower,
            tickUpper: tickUpper,
            amount0Desired: wethIsToken0 ? lpEth : tokenAmount,
            amount1Desired: wethIsToken0 ? tokenAmount : lpEth,
            amount0Min: wethIsToken0 ? amountEthMin : amountTokenMin,
            amount1Min: wethIsToken0 ? amountTokenMin : amountEthMin,
            recipient: msg.sender,
            deadline: deadline
        });

        uint256 usedToken;
        {
            (uint256 tid,, uint256 a0, uint256 a1) = npm.mint{value: lpEth}(p);
            tokenId = tid;
            usedToken = wethIsToken0 ? a1 : a0;
        }

        // Reclaim unused ETH that the position manager wrapped but didn't use.
        npm.refundETH();

        // Fee to treasury first, then hand every remaining wei of ETH (the refund)
        // back to the user — the router keeps nothing.
        if (ethFee != 0) _sendEth(treasury, ethFee);
        uint256 ethBack = address(this).balance;
        if (ethBack != 0) _sendEth(msg.sender, ethBack);

        uint256 tokenBack = tokenAmount - usedToken;
        if (tokenBack != 0) _push(token, msg.sender, tokenBack);

        emit LiquidityAdded(msg.sender, token, tokenId, false, ethFee, 0);
    }

    /**
     * Single-sided add — token only, no ETH. The user must have approved `token`
     * to this router. The fee is skimmed from the token to the treasury; the rest
     * is minted into a one-sided range position owned by the user.
     * `tickLower`/`tickUpper` must sit entirely on one side of the current price
     * (the caller builds the band). Unused token is refunded.
     */
    function addSingleSided(
        address token,
        uint24 fee,
        int24 tickLower,
        int24 tickUpper,
        uint256 tokenAmount,
        uint256 amountTokenMin,
        uint256 deadline
    ) external nonReentrant returns (uint256 tokenId) {
        if (tokenAmount == 0) revert ZeroAmount();

        _pull(token, msg.sender, tokenAmount);

        uint256 tokenFee = (tokenAmount * feeBps) / 10000;
        uint256 lpToken = tokenAmount - tokenFee;
        if (tokenFee != 0) _push(token, treasury, tokenFee);

        _approve(token, address(npm), lpToken);

        bool wethIsToken0 = weth < token;
        INonfungiblePositionManager.MintParams memory p = INonfungiblePositionManager.MintParams({
            token0: wethIsToken0 ? weth : token,
            token1: wethIsToken0 ? token : weth,
            fee: fee,
            tickLower: tickLower,
            tickUpper: tickUpper,
            amount0Desired: wethIsToken0 ? 0 : lpToken,
            amount1Desired: wethIsToken0 ? lpToken : 0,
            amount0Min: wethIsToken0 ? 0 : amountTokenMin,
            amount1Min: wethIsToken0 ? amountTokenMin : 0,
            recipient: msg.sender,
            deadline: deadline
        });

        uint256 usedToken;
        {
            (uint256 tid,, uint256 a0, uint256 a1) = npm.mint(p);
            tokenId = tid;
            usedToken = wethIsToken0 ? a1 : a0;
        }

        uint256 tokenBack = lpToken - usedToken;
        if (tokenBack != 0) _push(token, msg.sender, tokenBack);

        emit LiquidityAdded(msg.sender, token, tokenId, true, 0, tokenFee);
    }

    /**
     * Add MORE liquidity to an existing two-sided position (same fee flow as a
     * fresh add). Anyone may increase a position, so the router adds to the
     * caller's own tokenId; the position stays owned by them.
     */
    function increaseTwoSided(
        uint256 tokenId,
        address token,
        uint256 tokenAmount,
        uint256 amountEthMin,
        uint256 amountTokenMin,
        uint256 deadline
    ) external payable nonReentrant returns (uint128 liquidity) {
        if (msg.value == 0) revert NoEth();
        if (tokenAmount == 0) revert ZeroAmount();

        uint256 ethFee = (msg.value * feeBps) / 10000;
        uint256 lpEth = msg.value - ethFee;

        _pull(token, msg.sender, tokenAmount);
        _approve(token, address(npm), tokenAmount);

        bool wethIsToken0 = weth < token;
        uint256 usedToken;
        {
            (uint128 liq, uint256 a0, uint256 a1) = npm.increaseLiquidity{value: lpEth}(
                INonfungiblePositionManager.IncreaseLiquidityParams({
                    tokenId: tokenId,
                    amount0Desired: wethIsToken0 ? lpEth : tokenAmount,
                    amount1Desired: wethIsToken0 ? tokenAmount : lpEth,
                    amount0Min: wethIsToken0 ? amountEthMin : amountTokenMin,
                    amount1Min: wethIsToken0 ? amountTokenMin : amountEthMin,
                    deadline: deadline
                })
            );
            liquidity = liq;
            usedToken = wethIsToken0 ? a1 : a0;
        }

        npm.refundETH();
        if (ethFee != 0) _sendEth(treasury, ethFee);
        uint256 ethBack = address(this).balance;
        if (ethBack != 0) _sendEth(msg.sender, ethBack);
        uint256 tokenBack = tokenAmount - usedToken;
        if (tokenBack != 0) _push(token, msg.sender, tokenBack);

        emit LiquidityIncreased(msg.sender, token, tokenId, false, ethFee, 0);
    }

    /**
     * Add MORE token to an existing single-sided position. Token-only, fee in the
     * token, same as a fresh single-sided add.
     */
    function increaseSingleSided(
        uint256 tokenId,
        address token,
        uint256 tokenAmount,
        uint256 amountTokenMin,
        uint256 deadline
    ) external nonReentrant returns (uint128 liquidity) {
        if (tokenAmount == 0) revert ZeroAmount();

        _pull(token, msg.sender, tokenAmount);

        uint256 tokenFee = (tokenAmount * feeBps) / 10000;
        uint256 lpToken = tokenAmount - tokenFee;
        if (tokenFee != 0) _push(token, treasury, tokenFee);

        _approve(token, address(npm), lpToken);

        bool wethIsToken0 = weth < token;
        uint256 usedToken;
        {
            (uint128 liq, uint256 a0, uint256 a1) = npm.increaseLiquidity(
                INonfungiblePositionManager.IncreaseLiquidityParams({
                    tokenId: tokenId,
                    amount0Desired: wethIsToken0 ? 0 : lpToken,
                    amount1Desired: wethIsToken0 ? lpToken : 0,
                    amount0Min: wethIsToken0 ? 0 : amountTokenMin,
                    amount1Min: wethIsToken0 ? amountTokenMin : 0,
                    deadline: deadline
                })
            );
            liquidity = liq;
            usedToken = wethIsToken0 ? a1 : a0;
        }

        uint256 tokenBack = lpToken - usedToken;
        if (tokenBack != 0) _push(token, msg.sender, tokenBack);

        emit LiquidityIncreased(msg.sender, token, tokenId, true, 0, tokenFee);
    }

    /* ─────────────────────────────── ADD (many) ──────────────────────────────
     * PotatoPad's terminal mints N positions in one tx for its Spot/Curve/Bid-Ask/
     * Optimize strategy shapes. The fee is skimmed ONCE off the total funded
     * amount, then each position is minted to the user with its own band + split. */

    /**
     * Two-sided multi-add. `positions[i].amountEth`/`amountToken` are the per-
     * position deposit amounts. The caller funds msg.value = fee + Σ amountEth (it
     * pre-nets the fee from the total), and approves Σ amountToken of `token`. The
     * fee is skimmed from the ETH side to the treasury; positions mint to the user;
     * unused ETH and token are refunded. Reverts AmountMismatch if the per-position
     * ETH plus the fee would exceed msg.value, which guarantees the mints can never
     * consume the fee.
     */
    function addTwoSidedMany(
        address token,
        uint24 fee,
        MintPos[] calldata positions,
        uint256 deadline
    ) external payable nonReentrant returns (uint256[] memory tokenIds) {
        uint256 n = positions.length;
        if (n == 0 || n > MAX_POSITIONS) revert BadPositionCount();
        if (msg.value == 0) revert NoEth();

        uint256 ethFee = (msg.value * feeBps) / 10000;

        uint256 sumEth;
        uint256 sumToken;
        for (uint256 i; i < n; ++i) {
            sumEth += positions[i].amountEth;
            sumToken += positions[i].amountToken;
        }
        // A multi-add may be all-ETH: when the whole range sits on the WETH side of
        // spot, every bin is WETH-only and no memecoin is needed. Reject only the
        // truly-empty call, and pull/approve the token only when some is required.
        if (sumEth == 0 && sumToken == 0) revert ZeroAmount();
        // The LP ETH plus the fee can never exceed what the caller funded.
        if (sumEth + ethFee > msg.value) revert AmountMismatch();

        if (sumToken != 0) {
            _pull(token, msg.sender, sumToken);
            _approve(token, address(npm), sumToken);
        }

        bool wethIsToken0 = weth < token;
        tokenIds = new uint256[](n);
        uint256 usedToken;
        for (uint256 i; i < n; ++i) {
            MintPos calldata q = positions[i];
            (uint256 tid,, uint256 a0, uint256 a1) = npm.mint{value: q.amountEth}(
                INonfungiblePositionManager.MintParams({
                    token0: wethIsToken0 ? weth : token,
                    token1: wethIsToken0 ? token : weth,
                    fee: fee,
                    tickLower: q.tickLower,
                    tickUpper: q.tickUpper,
                    amount0Desired: wethIsToken0 ? q.amountEth : q.amountToken,
                    amount1Desired: wethIsToken0 ? q.amountToken : q.amountEth,
                    amount0Min: wethIsToken0 ? q.amountEthMin : q.amountTokenMin,
                    amount1Min: wethIsToken0 ? q.amountTokenMin : q.amountEthMin,
                    recipient: msg.sender,
                    deadline: deadline
                })
            );
            tokenIds[i] = tid;
            usedToken += wethIsToken0 ? a1 : a0;
        }

        // Reclaim unused wrapped ETH from every mint at once.
        npm.refundETH();
        if (ethFee != 0) _sendEth(treasury, ethFee);
        uint256 ethBack = address(this).balance;
        if (ethBack != 0) _sendEth(msg.sender, ethBack);
        uint256 tokenBack = sumToken - usedToken;
        if (tokenBack != 0) _push(token, msg.sender, tokenBack);

        emit LiquidityAddedMany(msg.sender, token, n, ethFee, 0);
    }

    /**
     * Single-sided multi-add — token only, no ETH. `tokenAmount` is the GROSS token
     * pulled; the fee is skimmed from it to the treasury, and the net funds the N
     * positions (Σ positions[i].amountToken must be ≤ tokenAmount − fee). Positions
     * mint to the user; unused token is refunded.
     */
    function addSingleSidedMany(
        address token,
        uint24 fee,
        uint256 tokenAmount,
        MintPos[] calldata positions,
        uint256 deadline
    ) external nonReentrant returns (uint256[] memory tokenIds) {
        uint256 n = positions.length;
        if (n == 0 || n > MAX_POSITIONS) revert BadPositionCount();
        if (tokenAmount == 0) revert ZeroAmount();

        _pull(token, msg.sender, tokenAmount);

        uint256 tokenFee = (tokenAmount * feeBps) / 10000;
        uint256 lpToken = tokenAmount - tokenFee;
        if (tokenFee != 0) _push(token, treasury, tokenFee);

        uint256 sumToken;
        for (uint256 i; i < n; ++i) sumToken += positions[i].amountToken;
        if (sumToken == 0) revert ZeroAmount();
        if (sumToken > lpToken) revert AmountMismatch();

        _approve(token, address(npm), lpToken);

        bool wethIsToken0 = weth < token;
        tokenIds = new uint256[](n);
        uint256 usedToken;
        for (uint256 i; i < n; ++i) {
            MintPos calldata q = positions[i];
            (uint256 tid,, uint256 a0, uint256 a1) = npm.mint(
                INonfungiblePositionManager.MintParams({
                    token0: wethIsToken0 ? weth : token,
                    token1: wethIsToken0 ? token : weth,
                    fee: fee,
                    tickLower: q.tickLower,
                    tickUpper: q.tickUpper,
                    amount0Desired: wethIsToken0 ? 0 : q.amountToken,
                    amount1Desired: wethIsToken0 ? q.amountToken : 0,
                    amount0Min: wethIsToken0 ? 0 : q.amountTokenMin,
                    amount1Min: wethIsToken0 ? q.amountTokenMin : 0,
                    recipient: msg.sender,
                    deadline: deadline
                })
            );
            tokenIds[i] = tid;
            usedToken += wethIsToken0 ? a1 : a0;
        }

        uint256 tokenBack = lpToken - usedToken;
        if (tokenBack != 0) _push(token, msg.sender, tokenBack);

        emit LiquidityAddedMany(msg.sender, token, n, 0, tokenFee);
    }

    /* ──────────────────────────────── CLAIM ──────────────────────────────────
     * The ONLY fee-taking path that touches an existing position, and it fees
     * EARNED swap fees only — never principal. Removing/closing a position is
     * fee-free and needs no router: the frontend routes decreaseLiquidity +
     * collect(recipient=user) straight to the NPM.
     *
     * Requires the owner to have approved this router as an operator on the NFT
     * (NPM.setApprovalForAll(router,true) or NPM.approve(router,tokenId)). The NFT
     * never leaves the owner, and only the owner may call for their tokenId. */

    /**
     * Collect a position's accrued swap fees to the owner, less the fee. feeBps is
     * skimmed off the WETH proceeds to the treasury as WETH; the user's WETH
     * remainder is unwrapped to native ETH and the full non-WETH token is
     * forwarded. No principal is ever touched (collect only sweeps tokensOwed,
     * which for a position that was never decreased is purely earned fees).
     */
    function collectFees(uint256 tokenId)
        external
        nonReentrant
        returns (uint256 ethToUser, uint256 tokenToUser)
    {
        (ethToUser, tokenToUser) = _collectOne(tokenId);
    }

    /**
     * Claim SEVERAL positions' fees in one transaction, each one fee'd exactly as
     * collectFees does.
     *
     * This exists so "Collect all" is a fee-taking path too. Without a batch
     * entrypoint the frontend had to send batched claims straight to
     * NPM.multicall, which skips this router entirely and so skipped the fee on
     * every batched claim — the single biggest hole in the fee model.
     *
     * Returns the ETH total only. A token total would sum unrelated ERC20s once
     * the batch spans pools; per-position detail is in the FeesCollected events.
     *
     * Every id must be owned by the caller AND WETH-paired: a non-WETH position
     * reverts NotWethPair and takes the whole batch with it. That is deliberate —
     * silently skipping ids in a fee-taking contract is worse than failing loudly,
     * so the frontend filters to routable positions before building the array.
     */
    function collectFeesMany(uint256[] calldata tokenIds)
        external
        nonReentrant
        returns (uint256 ethToUser)
    {
        uint256 n = tokenIds.length;
        if (n == 0 || n > MAX_POSITIONS) revert BadPositionCount();
        for (uint256 i; i < n; ++i) {
            (uint256 eth,) = _collectOne(tokenIds[i]);
            ethToUser += eth;
        }
    }

    /**
     * collectFees' body, shared with collectFeesMany. Private and NOT guarded:
     * both external entrypoints already hold nonReentrant, and re-entering the
     * modifier from inside would revert.
     */
    function _collectOne(uint256 tokenId)
        private
        returns (uint256 ethToUser, uint256 tokenToUser)
    {
        if (npm.ownerOf(tokenId) != msg.sender) revert NotOwner();

        (address token, bool wethIsToken0) = _positionWethSide(tokenId);

        (uint256 c0, uint256 c1) = npm.collect(
            INonfungiblePositionManager.CollectParams({
                tokenId: tokenId,
                recipient: address(this),
                amount0Max: type(uint128).max,
                amount1Max: type(uint128).max
            })
        );

        uint256 wethOut = wethIsToken0 ? c0 : c1;
        uint256 tokenOut = wethIsToken0 ? c1 : c0;
        uint256 wethFee;
        (ethToUser, tokenToUser, wethFee) = _settle(token, wethOut, tokenOut);

        emit FeesCollected(msg.sender, token, tokenId, wethOut, wethFee, tokenOut);
    }

    /* ────────────────────────────────  internals ─────────────────────────────── */

    /**
     * Read a position's tokens and return (the non-WETH token, whether WETH is
     * token0). Reverts NotWethPair if neither side is WETH — this router's fee
     * model requires a WETH side, so non-WETH positions must go straight to the
     * NPM. The 12-value `positions` return is destructured in a scoped block to
     * keep the stack shallow.
     */
    function _positionWethSide(uint256 tokenId) private view returns (address token, bool wethIsToken0) {
        address token0;
        address token1;
        {
            (, , token0, token1, , , , , , , ,) = npm.positions(tokenId);
        }
        if (token0 == weth) return (token1, true);
        if (token1 == weth) return (token0, false);
        revert NotWethPair();
    }

    /**
     * Distribute WETH proceeds: fee (WETH) to the treasury, the owner's remainder
     * unwrapped to native ETH, and the full non-WETH token to the owner. Uses the
     * exact `wethOut`/`tokenOut` amounts (never a balance sweep), so a stray
     * donation can't skew the split. Returns (ethToUser, tokenToUser, wethFee).
     */
    function _settle(address token, uint256 wethOut, uint256 tokenOut)
        private
        returns (uint256 ethToUser, uint256 tokenToUser, uint256 wethFee)
    {
        wethFee = (wethOut * feeBps) / 10000;
        if (wethFee != 0) _push(weth, treasury, wethFee); // fee to treasury AS WETH

        ethToUser = wethOut - wethFee;
        if (ethToUser != 0) {
            IWETH9(weth).withdraw(ethToUser); // unwrap only the user's portion
            _sendEth(msg.sender, ethToUser);
        }

        tokenToUser = tokenOut;
        if (tokenToUser != 0) _push(token, msg.sender, tokenToUser);
    }

    /* ── low-level helpers (tolerant of non-standard ERC20 return values) ──── */

    function _pull(address token, address from, uint256 amount) private {
        _call(token, abi.encodeWithSelector(IERC20.transferFrom.selector, from, address(this), amount));
    }

    function _push(address token, address to, uint256 amount) private {
        _call(token, abi.encodeWithSelector(IERC20.transfer.selector, to, amount));
    }

    function _approve(address token, address spender, uint256 amount) private {
        _call(token, abi.encodeWithSelector(IERC20.approve.selector, spender, amount));
    }

    function _call(address token, bytes memory data) private {
        (bool ok, bytes memory ret) = token.call(data);
        if (!ok || (ret.length != 0 && !abi.decode(ret, (bool)))) revert TransferFailed();
    }

    function _sendEth(address to, uint256 amount) private {
        (bool ok,) = to.call{value: amount}("");
        if (!ok) revert EthTransferFailed();
    }
}
