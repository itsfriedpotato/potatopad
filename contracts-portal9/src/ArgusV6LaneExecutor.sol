// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {IERC721} from "@openzeppelin/contracts/token/ERC721/IERC721.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "v4-core/interfaces/callback/IUnlockCallback.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {PoolId} from "v4-core/types/PoolId.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {BalanceDelta} from "v4-core/types/BalanceDelta.sol";
import {SwapParams} from "v4-core/types/PoolOperation.sol";
import {TickMath} from "v4-core/libraries/TickMath.sol";
import {FullMath} from "v4-core/libraries/FullMath.sol";
import {StateLibrary} from "v4-core/libraries/StateLibrary.sol";
import {IPositionManager} from "v4-periphery/src/interfaces/IPositionManager.sol";
import {LiquidityAmounts} from "v4-periphery/src/libraries/LiquidityAmounts.sol";
import {IArgusV6LaneExecutor} from "./interfaces/IArgusV6LaneExecutor.sol";
import {IArgusV6Portal} from "./interfaces/IArgusV6Portal.sol";
import {IArgusV6Token} from "./interfaces/IArgusV6Token.sol";
import {IArgusV6TaxHook} from "./interfaces/IArgusV6TaxHook.sol";
import {IArgusV6Escrow} from "./interfaces/IArgusV6Escrow.sol";
import {IArgusV6Locker} from "./interfaces/IArgusV6Locker.sol";
import {IArgusLockVault} from "./interfaces/IArgusLockVault.sol";
import {ArgusV6Fees} from "./libraries/ArgusV6Fees.sol";
import {Lane, CrankGroup, SkipReason, LaunchRecord} from "./types/ArgusV6Types.sol";

/// @dev v2.24: the one escrow getter the LIQUIDITY refund needs (`ArgusV6Escrow.drawn`, public storage).
interface IArgusV6EscrowDrawn {
    function drawn(Lane lane) external view returns (uint256);
}

/// @title ArgusV6LaneExecutor - permissionless lane cranks with the buyback bucket (PRD §6.14, DEC-1 option C)
/// @notice R-EX-0: one singleton, two groups per launch. BUY = the burn and lock lanes in ONE swap, the tokens split
///         pro rata to the quote each lane put in (burn share to 0x…dEaD, lock share to the lock vault). LIQUIDITY =
///         swap `1 − the position's quote share` of the budget, then grow the SAME position through the locker
///         (R-EX-4). Shared anchor per launch and one bucket level per group (v2.14, P4b F-1), in two slots.
///         R-EX-1: everything is authenticated from the Portal's launch record. R-EX-2: one-sided guard, the anchor,
///         the price bound, the size `min(full, est, bucketQ)`, the skips DUST → RATE → ROOM → BUCKET (each free and
///         emitted) and the quote-metered bucket. R-EX-3: draw before the own unlock; buy only, never sell.
///         Every parameter is DECIDED (v2.17 §6.14: P4 reproduced the fork results in R10-R10c; DEC-1, E1a, E1b, E1i).
/// @dev BUY DIRECTION. `up(t) = quoteIsToken0 ? −t : t`, `sqrtUp = quoteIsToken0 ? 2^192 / sqrtP : sqrtP`, so in "up"
///      units the quote that moves the price from `U` to `U'` over own liquidity `L` is `L·(U' − U)/2^96` for both
///      orderings, and the own position's virtual quote depth at `U` is `L·U/2^96`. Every conversion into "up" rounds
///      down and `toPool` rounds against the crank (up when quote = token0), so every bound is a little tighter.
///      BUCKET UNITS. 1e-6 tick (`BUCKET_UNIT`). Charge and allowance use the SAME chord between two whole-tick
///      sqrt prices, measured from tick 0, so they are exact inverses: `charge(bucketQuote(a)) ≤ a` (R-EX-2 B1).
contract ArgusV6LaneExecutor is IArgusV6LaneExecutor, IUnlockCallback, ReentrancyGuardTransient {
    using SafeERC20 for IERC20;
    using StateLibrary for IPoolManager;

    address public constant DEAD = 0x000000000000000000000000000000000000dEaD;
    /// @notice Bucket fixed point: 1e-6 tick (R-EX-2 B1).
    uint256 public constant BUCKET_UNIT = 1e6;
    /// @notice PLACEHOLDER (R-LV-1 q1): the gas the vault's deposit may use. Fixed with Redbullish's interface.
    uint256 public constant LOCK_VAULT_GAS = 300_000;
    /// @dev Gas kept back after the vault call so the crank can always finish (events and the pending write).
    uint256 internal constant LOCK_VAULT_RESERVE = 40_000;
    uint256 internal constant BPS = 10_000;
    uint256 internal constant Q96 = 1 << 96;
    uint256 internal constant Q192 = 1 << 192;
    bytes32 internal constant EXPECTING_CALLBACK_SLOT = keccak256("argus.v6.laneExecutor.expectingCallback");

    // forge-lint: disable-start(screaming-snake-case-immutable)
    IPoolManager public immutable poolManager;
    IPositionManager public immutable positionManager;
    /// @notice The lock vault singleton (R-LV-1, §10 step 3.4: deployed before the executor).
    address public immutable lockVault;
    address public immutable deployer;
    /// @notice `getSqrtPriceAtTick(MAX_MOVE) − 1`: `1.0001^(MAX_MOVE/2)` in Q96, rounded down (R-EX-2 price bound).
    uint256 public immutable moveFactorX96;
    // forge-lint: disable-end(screaming-snake-case-immutable)

    address public portal;

    /// @dev Slot 1 (R-EX-0).
    struct LaunchState {
        uint160 anchorSqrtUp;
        uint32 anchorBlock;
        uint32 lastCrankBuy;
        uint32 lastCrankLiquidity;
    }

    /// @dev Slot 2 (R-EX-0, v2.14 P4b F-1): one level per group, sharing `bucketBlock`. `cap == 0` means "never
    ///      cranked": each level is then full at its `cap_g`. A level is at most `cap_g` ≤ CAP ≤ 1,053.5 ticks
    ///      (θ/2 at 10%/10%, `MAX_FEE_BPS`) = 1.0535e9 units < 2^32. `lockPending` (P4a): the lock share a failed
    ///      vault call left here (R-LV-1 q1); 2^96 > 1e27 supply.
    struct Bucket {
        uint32 levelBuy;
        uint32 levelLiq;
        uint32 bucketBlock;
        uint64 cap;
        uint96 lockPending;
    }

    /// @dev One BUY crank's quote and token legs.
    struct BuyLegs {
        uint256 drawBurn;
        uint256 drawLock;
        uint256 spent;
        uint256 got;
        uint256 quoteBurn;
        uint256 quoteLock;
        uint256 tokensBurn;
        uint256 tokensLock;
    }

    mapping(address token => LaunchState) internal _state;
    mapping(address token => Bucket) internal _bucket;

    /// @dev One crank's authenticated launch and its live reads.
    struct Ctx {
        address token;
        address quote;
        address escrow;
        address locker;
        address hook;
        PoolKey key;
        bytes32 poolId;
        bool q0; // quote is currency0
        uint256 positionId;
        uint160 sqrtLower; // the locker's stored range (pool orientation, R-LCK-2)
        uint160 sqrtUpper;
        uint256 lo; // the range in "up" units
        uint256 hi;
        uint256 minCrankRaw;
        // The call's start (v2.13 Q-2, v2.14 Q-B1): `crank(token)` takes both groups' `cap_g` from the budget shares
        // read before its first group runs. Filled lazily by the first group that reaches the BUCKET figures.
        bool started;
        uint256 cap; // CAP (1e-6 tick units)
        uint256 capBuy; // cap_g = CAP × share_g at the start (v2.14, P4b F-1)
        uint256 capLiquidity;
        uint256 budgetBurn;
        uint256 budgetLock;
        uint256 budgetLiquidity;
        uint160 sqrtPool;
        uint256 spotUp;
        uint128 liquidity; // the own position's L
        int24 refTick; // hook.effectiveRefTick(), pool orientation
    }

    /// @dev One group's evaluation (R-EX-2).
    struct Plan {
        uint256 budget; // the group budget
        uint256 swapBudget; // BUY: the budget; LIQUIDITY: its swap share (R-EX-4)
        uint256 anchorUp;
        uint256 boundUp;
        uint160 limitPool;
        uint256 full;
        uint256 est;
        uint256 yRef;
        uint256 levelBuy; // both levels refilled to this block (v2.14, P4b F-1)
        uint256 levelLiquidity;
        uint256 level; // the group's own level = its allowance; its charge comes off it
        uint256 bucketQ;
        uint256 fairQ; // the quote for `cap_g` ticks at `Y_ref` (v2.13 Q-1, v2.14 F-1)
        uint256 size;
    }

    /// @param deployer_ the only address that may call `setPortal` (v2.13, Q-D1). Explicit, because deploys go through
    ///        the CREATE2 deployer, so `msg.sender` at construction is that contract and could never call it.
    constructor(IPoolManager poolManager_, IPositionManager positionManager_, address lockVault_, address deployer_) {
        if (
            address(poolManager_) == address(0) || address(positionManager_) == address(0) || lockVault_ == address(0)
                || deployer_ == address(0)
        ) revert ZeroAddress();
        poolManager = poolManager_;
        positionManager = positionManager_;
        lockVault = lockVault_;
        deployer = deployer_;
        moveFactorX96 = uint256(TickMath.getSqrtPriceAtTick(ArgusV6Fees.MAX_MOVE)) - 1;
    }

    /// @notice §10 step 2: the Portal is deployed after the executor, so it is wired once, by the deployer.
    function setPortal(address portal_) external {
        if (msg.sender != deployer) revert NotDeployer();
        if (portal != address(0)) revert PortalAlreadySet();
        if (portal_ == address(0)) revert ZeroAddress();
        portal = portal_;
        emit PortalSet(portal_);
    }

    // ================================================================ entry points (R-EX-0: no amount argument)
    /// @inheritdoc IArgusV6LaneExecutor
    function crankBuy(address token) external nonReentrant {
        Ctx memory c = _auth(token);
        _read(c);
        _run(c, CrankGroup.BUY);
    }

    /// @inheritdoc IArgusV6LaneExecutor
    function crankLiquidity(address token) external nonReentrant {
        Ctx memory c = _auth(token);
        _read(c);
        _run(c, CrankGroup.LIQUIDITY);
    }

    /// @inheritdoc IArgusV6LaneExecutor
    function crank(address token) external nonReentrant {
        Ctx memory c = _auth(token);
        _read(c);
        if (_run(c, CrankGroup.BUY)) _read(c); // fresh live reads; the start figures (`c.started`) are kept
        _run(c, CrankGroup.LIQUIDITY);
    }

    /// @inheritdoc IArgusV6LaneExecutor
    function retryLock(address token) external nonReentrant {
        _lock(token, 0, 0);
    }

    // ================================================================ R-EX-1: authenticate everything
    function _auth(address token) internal view returns (Ctx memory c) {
        address p = portal;
        if (p == address(0)) revert PortalNotSet();
        LaunchRecord memory r = IArgusV6Portal(p).launches(token);
        if (r.hook == address(0) || r.escrow == address(0) || r.locker == address(0)) revert NotALaunch(token);
        IArgusV6Token t = IArgusV6Token(token);
        if (t.hook() != r.hook || t.escrow() != r.escrow || t.locker() != r.locker || t.vault() != lockVault) {
            revert BindingMismatch(token);
        }
        (PoolKey memory key,) = positionManager.getPoolAndPositionInfo(r.positionId);
        bytes32 id = keccak256(abi.encode(key));
        if (address(key.hooks) != r.hook || id != r.poolId || IArgusV6TaxHook(r.hook).poolId() != id) {
            revert PoolMismatch(token);
        }
        address c0 = Currency.unwrap(key.currency0);
        address c1 = Currency.unwrap(key.currency1);
        if (!((c0 == r.quote && c1 == token) || (c0 == token && c1 == r.quote))) revert PoolMismatch(token);
        if (
            IERC721(address(positionManager)).ownerOf(r.positionId) != r.locker
                || IArgusV6Locker(r.locker).positionId() != r.positionId
        ) revert PositionMismatch(token);
        IArgusV6Escrow e = IArgusV6Escrow(r.escrow);
        if (address(e.token()) != token || e.quote() != r.quote || e.laneExecutor() != address(this)) {
            revert EscrowMismatch(token);
        }

        c.token = token;
        c.quote = r.quote;
        c.escrow = r.escrow;
        c.locker = r.locker;
        c.hook = r.hook;
        c.key = key;
        c.poolId = id;
        c.q0 = c0 == r.quote;
        c.positionId = r.positionId;
        c.sqrtLower = IArgusV6Locker(r.locker).sqrtPriceLowerX96();
        c.sqrtUpper = IArgusV6Locker(r.locker).sqrtPriceUpperX96();
        (c.lo, c.hi) = c.q0 ? (Q192 / c.sqrtUpper, Q192 / c.sqrtLower) : (uint256(c.sqrtLower), uint256(c.sqrtUpper));
        c.minCrankRaw = e.minCrankRaw();
    }

    /// @dev The live reads; repeated for the second group of `crank` after the first one executed.
    function _read(Ctx memory c) internal view {
        IArgusV6Escrow e = IArgusV6Escrow(c.escrow);
        c.budgetBurn = e.laneBudget(Lane.BURN);
        c.budgetLock = e.laneBudget(Lane.LOCK);
        c.budgetLiquidity = e.laneBudget(Lane.LIQUIDITY);
        (c.sqrtPool,,,) = poolManager.getSlot0(PoolId.wrap(c.poolId));
        c.spotUp = _toUp(c.sqrtPool, c.q0);
        c.liquidity = positionManager.getPositionLiquidity(c.positionId);
        c.refTick = IArgusV6TaxHook(c.hook).effectiveRefTick();
    }

    // ================================================================ R-EX-2: evaluate, then execute or skip
    /// @return executed whether the group ran (a skip emits `CrankSkipped` and changes no state).
    function _run(Ctx memory c, CrankGroup g) internal returns (bool executed) {
        (Plan memory p, bool skip, SkipReason why) = _evaluate(c, g);
        if (skip) {
            emit CrankSkipped(c.token, g, why);
            return false;
        }
        if (g == CrankGroup.BUY) _executeBuy(c, p);
        else _executeLiquidity(c, p);
        return true;
    }

    function _evaluate(Ctx memory c, CrankGroup g) internal view returns (Plan memory p, bool skip, SkipReason why) {
        bool buy = g == CrankGroup.BUY;
        p.budget = buy ? c.budgetBurn + c.budgetLock : c.budgetLiquidity;

        // 1. DUST: the GROUP budget under the floor (never the computed size, v2.5).
        if (p.budget < c.minCrankRaw || p.budget == 0) return (p, true, SkipReason.DUST);

        // 2. RATE: one executed crank per group per launch per K blocks.
        LaunchState memory s = _state[c.token];
        if (block.number - (buy ? s.lastCrankBuy : s.lastCrankLiquidity) < ArgusV6Fees.K) {
            return (p, true, SkipReason.RATE);
        }

        // Anchor = min_up(spot, sqrtAt(eff)), stored by the first EXECUTED crank of the block; the bound.
        p.anchorUp = s.anchorBlock == block.number ? s.anchorSqrtUp : Math.min(c.spotUp, _sqrtAtUp(c.refTick, c.q0));
        uint256 base = Math.min(p.anchorUp, c.spotUp);
        p.boundUp = FullMath.mulDiv(base, moveFactorX96, Q96);
        p.limitPool = _toPoolLimit(p.boundUp, c.q0);

        // The bucket figures (checked in step 4; computed here because the LIQUIDITY swap share needs `bucketQ`).
        _bucketPlan(c, p, buy, base);

        // 3. ROOM.
        p.swapBudget = buy ? p.budget : _swapShare(c, p.budget, _plannedUp(c, p.budget, p.boundUp, p.bucketQ));
        p.full = Math.min(p.swapBudget, _quoteToMove(c, c.spotUp, FullMath.mulDiv(c.spotUp, moveFactorX96, Q96)));
        p.est = p.boundUp > c.spotUp ? _quoteToMove(c, c.spotUp, p.boundUp) : 0;
        if (
            p.boundUp <= c.spotUp || (c.q0 ? p.limitPool >= c.sqrtPool : p.limitPool <= c.sqrtPool) || p.full == 0
                || Math.min(p.full, p.est) * BPS < uint256(ArgusV6Fees.MIN_FILL_BPS) * p.full
        ) return (p, true, SkipReason.ROOM);

        // 4. BUCKET, against the group's fair share (v2.13, P4a Q-1): skip when bucketQ < MIN_FILL × min(full, fairQ).
        //    `bucketQ == 0` also skips: a group whose `cap_g` is 0 (sub-floor at the call's start) has nothing to run,
        //    and a zero-size swap would revert in the PoolManager (a no-op never reverts).
        if (p.bucketQ == 0 || p.bucketQ * BPS < uint256(ArgusV6Fees.MIN_FILL_BPS) * Math.min(p.full, p.fairQ)) {
            return (p, true, SkipReason.BUCKET);
        }

        p.size = Math.min(Math.min(p.full, p.est), p.bucketQ);
    }

    /// @dev The bucket figures of one group's plan (R-EX-2, v2.14 P4b F-1: one level per group). `cap_g = CAP × share_g`
    ///      from the call's START budgets (Q-B1), so in `crank(token)` both groups use the same `cap_g`. The group's
    ///      allowance is its own level, refilled to this block and cut to `cap_g`; its charge comes off that level
    ///      only, so one group can never spend the other's. `fairQ` is the quote for `cap_g` ticks at `Y_ref`, with
    ///      the same interpolation as `bucketQ` (v2.13, P4a Q-1).
    function _bucketPlan(Ctx memory c, Plan memory p, bool buy, uint256 base) internal view {
        Bucket memory b = _bucket[c.token];
        if (!c.started) {
            c.started = true;
            c.cap = b.cap != 0 ? b.cap : _capOf(c.hook);
            (c.capBuy, c.capLiquidity) =
                _groupCaps(c.cap, c.budgetBurn + c.budgetLock, c.budgetLiquidity, c.minCrankRaw);
        }
        (p.levelBuy, p.levelLiquidity) = _levelsNow(b, c.capBuy, c.capLiquidity);
        p.level = buy ? p.levelBuy : p.levelLiquidity;
        p.yRef = FullMath.mulDiv(c.liquidity, base, Q96);
        p.bucketQ = _bucketQuote(p.yRef, p.level);
        p.fairQ = _bucketQuote(p.yRef, buy ? c.capBuy : c.capLiquidity);
    }

    // ================================================================ BUY: burn + lock in one swap (R-EX-0)
    function _executeBuy(Ctx memory c, Plan memory p) internal {
        BuyLegs memory l;
        l.drawBurn = FullMath.mulDiv(p.size, c.budgetBurn, c.budgetBurn + c.budgetLock);
        l.drawLock = p.size - l.drawBurn;
        // R-EX-3: draw from the escrow BEFORE opening the executor's own unlock.
        if (l.drawBurn != 0) IArgusV6Escrow(c.escrow).drawBudget(l.drawBurn, Lane.BURN);
        if (l.drawLock != 0) IArgusV6Escrow(c.escrow).drawBudget(l.drawLock, Lane.LOCK);

        // With no lock share the tokens go straight to 0x…dEaD.
        (l.spent, l.got) = _swap(c, p.size, p.limitPool, l.drawLock == 0 ? DEAD : address(this));
        // Unspent quote back, pro rata to the lanes drawn, through `refundBudget` (B8, R-ESC-7).
        uint256 refundBurn = FullMath.mulDiv(p.size - l.spent, l.drawBurn, p.size);
        _refund(c, Lane.BURN, refundBurn, Lane.LOCK, p.size - l.spent - refundBurn);
        l.quoteBurn = l.drawBurn - refundBurn;
        l.quoteLock = l.spent - l.quoteBurn;
        // Tokens split pro rata to the quote each lane put in.
        l.tokensLock = l.spent == 0 ? 0 : FullMath.mulDiv(l.got, l.quoteLock, l.spent);
        l.tokensBurn = l.got - l.tokensLock;

        _commit(c, p, CrankGroup.BUY, l.spent);
        if (l.drawBurn != 0) {
            if (l.drawLock != 0 && l.tokensBurn != 0) IERC20(c.token).safeTransfer(DEAD, l.tokensBurn);
            emit Burned(c.token, l.quoteBurn, l.tokensBurn);
        }
        if (l.drawLock != 0) _lock(c.token, l.quoteLock, l.tokensLock);
    }

    /// @dev R-LV-1 q1: the vault call can never revert the crank. On any failure the lock share stays here
    ///      (`lockPending`) for `retryLock(token)` or the next executed BUY crank; the burn share has already executed.
    ///      `retryLock` calls this with `quoteSpent = tokens = 0`: it offers the pending share alone.
    ///      PLACEHOLDER deposit shape: option B (`approve` + `deposit`, the vault pulls), so no token moves unless the
    ///      vault's own call succeeds.
    function _lock(address token, uint256 quoteSpent, uint256 tokens) internal {
        Bucket storage b = _bucket[token];
        uint256 amount = tokens + b.lockPending;
        if (amount == 0) return;
        // The caller controls the gas; starving the vault call on purpose is refused, not deferred.
        if (gasleft() < (LOCK_VAULT_GAS * 64) / 63 + LOCK_VAULT_RESERVE) revert InsufficientGasForVault();
        IERC20 t = IERC20(token);
        uint256 before = t.balanceOf(address(this));
        t.forceApprove(lockVault, amount);
        bool ok;
        try IArgusLockVault(lockVault).deposit{gas: LOCK_VAULT_GAS}(token, amount, "") {
            ok = true;
        } catch {}
        t.forceApprove(lockVault, 0);
        uint256 locked = before - t.balanceOf(address(this));
        if (locked > amount) locked = amount;
        // casting is safe: `amount - locked <= amount <= supply (1e27) < 2^96`.
        // forge-lint: disable-next-line(unsafe-typecast)
        b.lockPending = uint96(amount - locked);
        if (locked != 0) emit Locked(token, quoteSpent, locked, lockVault);
        if (!ok || locked < amount) emit LockDeferred(token, quoteSpent, tokens, amount - locked);
    }

    // ================================================================ LIQUIDITY: swap share + add (R-EX-4)
    function _executeLiquidity(Ctx memory c, Plan memory p) internal {
        uint256 x = p.size;
        // Quote to add as LP: the same proportion as the plan's share, so a partial swap share draws less.
        uint256 draw = x;
        if (p.budget > p.swapBudget) draw += FullMath.mulDiv(x, p.budget - p.swapBudget, p.swapBudget);
        if (draw > p.budget) draw = p.budget;
        IArgusV6Escrow(c.escrow).drawBudget(draw, Lane.LIQUIDITY); // R-EX-3: before the own unlock

        (uint256 spent, uint256 got) = _swap(c, x, p.limitPool, address(this));
        _commit(c, p, CrankGroup.LIQUIDITY, spent);

        (uint256 quoteAdded, uint256 tokensAdded, uint128 added, uint256 quoteBack) = _addLiquidity(c, draw - spent);
        _refundLiquidity(c, draw, quoteBack);
        emit LiquidityAdded(c.token, spent, got, quoteAdded, tokensAdded, added);
    }

    /// @dev R-ESC-7, v2.24 (IA1-001 layer 2): ALL the quote the add returned (the unpaired quote, plus any credit the
    ///      locker took from the position) goes back to the LIQUIDITY lane through `refundBudget`, so the executor
    ///      keeps none. `refundBudget` refuses more than `drawn[LIQUIDITY]`; that can only bind when a credit exceeds
    ///      everything the lane ever drew (a refund up to this crank's own `draw` always fits), and then the part above
    ///      `drawn` is paid to the escrow as plain income (R-ESC-9, as any donation) instead of reverting the crank.
    function _refundLiquidity(Ctx memory c, uint256 draw, uint256 amount) internal {
        if (amount > draw) {
            uint256 d = IArgusV6EscrowDrawn(c.escrow).drawn(Lane.LIQUIDITY);
            if (amount > d) {
                IERC20(c.quote).safeTransfer(c.escrow, amount - d);
                amount = d;
            }
        }
        _refund(c, Lane.LIQUIDITY, amount, Lane.LIQUIDITY, 0);
    }

    /// @dev Both legs to the locker, then `increaseLiquidity` on the SAME position (R-LCK-1: the locker grants no
    ///      approvals and returns the residue). The launch tokens held here (minus a pending lock share) are the
    ///      tokens just bought plus any earlier residue: they are never sold (R-EX-3).
    ///      `quoteBack` is all the quote that came back from the locker (the unpaired quote and any credit, v2.24), which
    ///      the caller refunds; `quoteHave` itself when there was nothing to add.
    function _addLiquidity(Ctx memory c, uint256 quoteHave)
        internal
        returns (uint256 quoteAdded, uint256 tokensAdded, uint128 added, uint256 quoteBack)
    {
        IERC20 q = IERC20(c.quote);
        IERC20 t = IERC20(c.token);
        uint256 tokensHave = t.balanceOf(address(this)) - _bucket[c.token].lockPending;
        uint128 liq = _liquidityFor(c, quoteHave, tokensHave);
        if (liq == 0) return (0, 0, 0, quoteHave);
        if (quoteHave != 0) q.safeTransfer(c.locker, quoteHave);
        if (tokensHave != 0) t.safeTransfer(c.locker, tokensHave);
        uint256 qBefore = q.balanceOf(address(this));
        uint256 used0;
        uint256 used1;
        (added, used0, used1) = IArgusV6Locker(c.locker).increaseLiquidity(liq);
        quoteBack = q.balanceOf(address(this)) - qBefore;
        // v2.24 (IA3-002): the principal the locker measured, never net of a credit (`LiquidityAdded`, R-EX-5).
        (quoteAdded, tokensAdded) = c.q0 ? (used0, used1) : (used1, used0);
        quoteAdded = Math.min(quoteAdded, quoteHave);
        tokensAdded = Math.min(tokensAdded, tokensHave);
    }

    /// @dev The liquidity both legs afford at the post-swap price over the locker's stored range, with one wei of
    ///      margin per leg against the PositionManager's round-up (its max-in check).
    function _liquidityFor(Ctx memory c, uint256 quoteHave, uint256 tokensHave) internal view returns (uint128) {
        (uint160 sqrtNow,,,) = poolManager.getSlot0(PoolId.wrap(c.poolId));
        uint256 qIn = quoteHave > 1 ? quoteHave - 1 : 0;
        uint256 tIn = tokensHave > 1 ? tokensHave - 1 : 0;
        (uint256 a0, uint256 a1) = c.q0 ? (qIn, tIn) : (tIn, qIn);
        return LiquidityAmounts.getLiquidityForAmounts(sqrtNow, c.sqrtLower, c.sqrtUpper, a0, a1);
    }

    // ================================================================ shared execution pieces
    /// @dev Writes slot 1 and slot 2: the anchor (first executed crank of the block), the group's rate stamp and the
    ///      bucket, charged for the quote ACTUALLY swapped (R-EX-2). Emits `Cranked` (R-EX-5).
    function _commit(Ctx memory c, Plan memory p, CrankGroup g, uint256 spent) internal {
        uint256 charge = _bucketCharge(p.yRef, spent);
        uint256 levelAfter = p.level - charge; // charge <= own level by construction (spent <= bucketQ)
        LaunchState storage s = _state[c.token];
        // casting is safe: block numbers fit 32 bits for ~68 years of 0.5 s blocks; `anchorUp` is a sqrt price in
        // "up" units, below 2^160 for every valid pool price.
        // forge-lint: disable-start(unsafe-typecast)
        if (s.anchorBlock != block.number) {
            s.anchorSqrtUp = uint160(p.anchorUp);
            s.anchorBlock = uint32(block.number);
        }
        if (g == CrankGroup.BUY) s.lastCrankBuy = uint32(block.number);
        else s.lastCrankLiquidity = uint32(block.number);
        Bucket storage b = _bucket[c.token];
        // Both levels are written: the charged group's after its charge, the other refilled to this block (and cut
        // to its `cap_g`), because they share `bucketBlock`. Each is <= its `cap_g` <= CAP < 2^32 (struct note).
        (uint256 lvBuy, uint256 lvLiq) =
            g == CrankGroup.BUY ? (levelAfter, p.levelLiquidity) : (p.levelBuy, levelAfter);
        b.levelBuy = uint32(lvBuy);
        b.levelLiq = uint32(lvLiq);
        b.bucketBlock = uint32(block.number);
        if (b.cap == 0) b.cap = uint64(c.cap);
        // forge-lint: disable-end(unsafe-typecast)
        emit Cranked(c.token, g, c.refTick, _tickUp(p.anchorUp), charge, levelAfter);
    }

    /// @dev R-ESC-7: unspent quote goes back through `refundBudget` (which pulls it), never a plain transfer.
    function _refund(Ctx memory c, Lane laneA, uint256 amountA, Lane laneB, uint256 amountB) internal {
        if (amountA + amountB == 0) return;
        IERC20(c.quote).forceApprove(c.escrow, amountA + amountB);
        if (amountA != 0) IArgusV6Escrow(c.escrow).refundBudget(laneA, amountA);
        if (amountB != 0) IArgusV6Escrow(c.escrow).refundBudget(laneB, amountB);
    }

    /// @dev Exact-input BUY inside the executor's own unlock, stopped at `limit`. The tokens out go to `to`.
    function _swap(Ctx memory c, uint256 amountIn, uint160 limit, address to)
        internal
        returns (uint256 spent, uint256 got)
    {
        bytes32 slot = EXPECTING_CALLBACK_SLOT;
        assembly ("memory-safe") {
            tstore(slot, 1)
        }
        (spent, got) =
            abi.decode(poolManager.unlock(abi.encode(c.key, c.q0, amountIn, limit, c.quote, to)), (uint256, uint256));
    }

    /// @notice v4 unlock callback: PoolManager only, and only while `_swap` expects it.
    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        if (msg.sender != address(poolManager)) revert NotPoolManager();
        bool expecting;
        bytes32 slot = EXPECTING_CALLBACK_SLOT;
        assembly ("memory-safe") {
            expecting := tload(slot)
            tstore(slot, 0)
        }
        if (!expecting) revert UnexpectedCallback();
        (PoolKey memory key, bool q0, uint256 amountIn, uint160 limit, address quote, address to) =
            abi.decode(data, (PoolKey, bool, uint256, uint160, address, address));
        // casting is safe: `amountIn` is at most a lane budget, far below 2^255.
        // forge-lint: disable-next-line(unsafe-typecast)
        BalanceDelta d = poolManager.swap(key, SwapParams(q0, -int256(amountIn), limit), "");
        (int128 dq, int128 dt) = q0 ? (d.amount0(), d.amount1()) : (d.amount1(), d.amount0());
        // casting is safe: an exact-input buy owes quote (dq <= 0) and receives tokens (dt >= 0).
        // forge-lint: disable-start(unsafe-typecast)
        uint256 spent = uint256(uint128(-dq));
        uint256 got = uint256(uint128(dt));
        // forge-lint: disable-end(unsafe-typecast)
        if (spent != 0) {
            poolManager.sync(Currency.wrap(quote));
            IERC20(quote).safeTransfer(address(poolManager), spent);
            poolManager.settle();
        }
        if (got != 0) poolManager.take(q0 ? key.currency1 : key.currency0, to, got);
        return abi.encode(spent, got);
    }

    // ================================================================ price math in the buy direction
    function _toUp(uint160 sqrtPool, bool q0) internal pure returns (uint256) {
        return q0 ? Q192 / sqrtPool : sqrtPool;
    }

    /// @dev `sqrtAt(eff)` at the tick edge LOWER in the buy direction (v2.5): quote = token1 → `sqrtAt(eff)`;
    ///      quote = token0 → pool tick `T = −eff` and `2^192 / sqrtAt(T + 1)`. `effPool` is the hook's pool tick.
    function _sqrtAtUp(int24 effPool, bool q0) internal pure returns (uint256) {
        if (!q0) return TickMath.getSqrtPriceAtTick(effPool);
        int24 t = effPool < TickMath.MAX_TICK ? effPool + 1 : TickMath.MAX_TICK;
        return Q192 / TickMath.getSqrtPriceAtTick(t);
    }

    /// @dev `toPool(bound)`: down for quote = token1, up for quote = token0, kept strictly inside v4's limits.
    function _toPoolLimit(uint256 boundUp, bool q0) internal pure returns (uint160) {
        if (!q0) {
            // casting is safe: clamped below MAX_SQRT_PRICE first.
            // forge-lint: disable-next-line(unsafe-typecast)
            return boundUp >= TickMath.MAX_SQRT_PRICE ? TickMath.MAX_SQRT_PRICE - 1 : uint160(boundUp);
        }
        uint256 x = boundUp == 0 ? type(uint256).max : Math.ceilDiv(Q192, boundUp);
        // casting is safe: clamped below MAX_SQRT_PRICE first.
        // forge-lint: disable-next-line(unsafe-typecast)
        if (x >= TickMath.MAX_SQRT_PRICE) return TickMath.MAX_SQRT_PRICE - 1;
        // forge-lint: disable-next-line(unsafe-typecast)
        return x <= TickMath.MIN_SQRT_PRICE ? TickMath.MIN_SQRT_PRICE + 1 : uint160(x);
    }

    /// @dev The quote that moves the price from `fromUp` to `toUp` over the own position only (its stored range),
    ///      never pool `liquidity()`: `L·(U' − U)/2^96`, rounded down.
    function _quoteToMove(Ctx memory c, uint256 fromUp, uint256 toUp) internal pure returns (uint256) {
        uint256 a = Math.max(fromUp, c.lo);
        uint256 b = Math.min(toUp, c.hi);
        return b <= a ? 0 : FullMath.mulDiv(c.liquidity, b - a, Q96);
    }

    /// @dev R-EX-0 / R-EX-4: the swap share = `1 − the position's quote share at the price `u``, by value. v2.13
    ///      (P4a Q-4): `u` is the price the swap is planned to reach (`_plannedUp`), not the pre-swap price.
    ///      Per unit L at `u` in [lo, hi]: quote `u − lo`; tokens worth `u·(hi − u)/hi` in quote.
    function _swapShare(Ctx memory c, uint256 budget, uint256 u) internal pure returns (uint256) {
        if (u <= c.lo) return budget;
        if (u >= c.hi) return 0;
        uint256 vq = u - c.lo;
        uint256 vt = FullMath.mulDiv(u, c.hi - u, c.hi);
        return FullMath.mulDiv(budget, vt, vq + vt);
    }

    /// @dev v2.13 (P4a Q-4): the price the LIQUIDITY swap is planned to reach. It is the `u` where the quote that moves
    ///      spot to `u` over the own position equals `_swapShare(budget, u)` (the first is increasing in `u`, the
    ///      second decreasing, so there is one crossing), and at most the bound and the price `bucketQ` reaches.
    ///      Bisection on [spot, cap]; the result is the upper end of the final bracket, so the planned swap reaches
    ///      at most `u`. The token residue carry (R-EX-4) is the backstop for what this does not pair.
    function _plannedUp(Ctx memory c, uint256 budget, uint256 boundUp, uint256 bucketQ)
        internal
        pure
        returns (uint256 hiU)
    {
        uint256 loU = c.spotUp;
        hiU = Math.min(boundUp, c.hi);
        if (c.liquidity != 0) hiU = Math.min(hiU, Math.max(loU, c.lo) + FullMath.mulDiv(bucketQ, Q96, c.liquidity));
        if (hiU <= loU || _quoteToMove(c, loU, hiU) <= _swapShare(c, budget, hiU)) return Math.max(hiU, loU);
        // A 2^-32 relative bracket: ~25 rounds at MAX_MOVE 100 (the bracket starts at most 0.5% of spot wide).
        uint256 tol = (loU >> 32) + 1;
        while (hiU - loU > tol) {
            uint256 mid = loU + (hiU - loU) / 2;
            if (_quoteToMove(c, c.spotUp, mid) < _swapShare(c, budget, mid)) loU = mid;
            else hiU = mid;
        }
    }

    function _tickUp(uint256 sqrtUp) internal pure returns (int24) {
        if (sqrtUp < TickMath.MIN_SQRT_PRICE) sqrtUp = TickMath.MIN_SQRT_PRICE;
        if (sqrtUp >= TickMath.MAX_SQRT_PRICE) sqrtUp = TickMath.MAX_SQRT_PRICE - 1;
        // casting is safe: clamped into TickMath's domain.
        // forge-lint: disable-next-line(unsafe-typecast)
        return TickMath.getTickAtSqrtPrice(uint160(sqrtUp));
    }

    // ================================================================ the buyback bucket (R-EX-2, E1i)
    /// @dev CAP = θ/2 in 1e-6 tick units, from the hook's immutable taxes.
    function _capOf(address hook) internal view returns (uint256) {
        (uint16 b, uint16 s) = IArgusV6TaxHook(hook).totalFeeBps();
        return (_theta(b, s) * BUCKET_UNIT) / 2;
    }

    /// @dev v2.14 (P4b F-1): `cap_g = CAP × share_g`, rounded down, with a group under `minCrankRaw` counting 0 (so the
    ///      other gets all of CAP). Each is rounded down on its own, so Σ cap_g ≤ CAP (I-12).
    function _groupCaps(uint256 cap, uint256 budgetBuy, uint256 budgetLiquidity, uint256 floor_)
        internal
        pure
        returns (uint256 capBuy, uint256 capLiquidity)
    {
        if (budgetBuy < floor_) budgetBuy = 0;
        if (budgetLiquidity < floor_) budgetLiquidity = 0;
        uint256 total = budgetBuy + budgetLiquidity;
        if (total == 0) return (0, 0);
        capBuy = FullMath.mulDiv(cap, budgetBuy, total);
        capLiquidity = FullMath.mulDiv(cap, budgetLiquidity, total);
    }

    /// @dev Each level refills at `cap_g · (b − bucketBlock) / BUCKET_WINDOW`, rounded down, and never exceeds `cap_g`:
    ///      a level above a new, smaller `cap_g` is cut to it, never raised. Full at `cap_g` when never cranked.
    function _levelsNow(Bucket memory b, uint256 capBuy, uint256 capLiquidity)
        internal
        view
        returns (uint256 levelBuy, uint256 levelLiquidity)
    {
        if (b.cap == 0) return (capBuy, capLiquidity);
        uint256 blocks = block.number - b.bucketBlock;
        levelBuy = Math.min(capBuy, b.levelBuy + (capBuy * blocks) / ArgusV6Fees.BUCKET_WINDOW);
        levelLiquidity = Math.min(capLiquidity, b.levelLiq + (capLiquidity * blocks) / ArgusV6Fees.BUCKET_WINDOW);
    }

    /// @dev θ = ln(1 / ((1 − b)(1 − s))) / ln(1.0001), rounded down: the floor tick of the price 1e8 / ((1e4−b)(1e4−s)).
    function _theta(uint16 b, uint16 s) internal pure returns (uint256) {
        uint256 p = (BPS - b) * (BPS - s);
        uint256 sqrtRatio = Math.sqrt(FullMath.mulDiv(BPS * BPS, Q192, p));
        // casting is safe: the ratio is at most 1e8 / 1 (taxes <= 9,999 bps), far inside TickMath's domain, and the
        // tick is >= 0 because the ratio is >= 1.
        // forge-lint: disable-next-line(unsafe-typecast)
        return uint256(int256(TickMath.getTickAtSqrtPrice(uint160(sqrtRatio))));
    }

    /// @dev The chord-interpolated sqrt price at `a` (1e-6 ticks, from tick 0), rounded down.
    function _sqrtAtUnits(uint256 a) internal pure returns (uint256) {
        uint256 t = a / BUCKET_UNIT;
        if (t >= uint256(int256(TickMath.MAX_TICK))) revert TickOutOfRange();
        // casting is safe: t < MAX_TICK.
        // forge-lint: disable-next-line(unsafe-typecast)
        uint256 s0 = TickMath.getSqrtPriceAtTick(int24(int256(t)));
        // forge-lint: disable-next-line(unsafe-typecast)
        uint256 s1 = TickMath.getSqrtPriceAtTick(int24(int256(t + 1)));
        return s0 + ((s1 - s0) * (a % BUCKET_UNIT)) / BUCKET_UNIT;
    }

    /// @dev bucketQ = Y_ref × (sqrtAt(allowance) / 2^96 − 1), rounded down.
    function _bucketQuote(uint256 yRef, uint256 allowance) internal pure returns (uint256) {
        return FullMath.mulDiv(yRef, _sqrtAtUnits(allowance) - Q96, Q96);
    }

    /// @dev charge = tickOf(2^96 × (Y_ref + q) / Y_ref), the ratio rounded up and the fraction rounded up.
    function _bucketCharge(uint256 yRef, uint256 q) internal pure returns (uint256) {
        if (q == 0) return 0;
        if (yRef == 0) revert TickOutOfRange();
        uint256 r = Q96 + FullMath.mulDivRoundingUp(Q96, q, yRef);
        if (r >= TickMath.MAX_SQRT_PRICE) revert TickOutOfRange();
        // casting is safe: r < MAX_SQRT_PRICE, and r >= 2^96 so the tick is >= 0.
        // forge-lint: disable-next-line(unsafe-typecast)
        int24 t = TickMath.getTickAtSqrtPrice(uint160(r));
        uint256 s0 = TickMath.getSqrtPriceAtTick(t);
        uint256 s1 = TickMath.getSqrtPriceAtTick(t + 1);
        // forge-lint: disable-next-line(unsafe-typecast)
        return uint256(int256(t)) * BUCKET_UNIT + FullMath.mulDivRoundingUp(r - s0, BUCKET_UNIT, s1 - s0);
    }

    // ================================================================ views
    /// @inheritdoc IArgusV6LaneExecutor
    function launchState(address token) external view returns (uint160, uint32, uint32, uint32) {
        LaunchState memory s = _state[token];
        return (s.anchorSqrtUp, s.anchorBlock, s.lastCrankBuy, s.lastCrankLiquidity);
    }

    /// @inheritdoc IArgusV6LaneExecutor
    function bucketState(address token) external view returns (uint32, uint32, uint32, uint64, uint96) {
        Bucket memory b = _bucket[token];
        return (b.levelBuy, b.levelLiq, b.bucketBlock, b.cap, b.lockPending);
    }

    /// @inheritdoc IArgusV6LaneExecutor
    function bucketLevelsNow(address token)
        external
        view
        returns (uint256 levelBuy, uint256 levelLiq, uint256 capBuy, uint256 capLiq)
    {
        Bucket memory b = _bucket[token];
        IArgusV6Token t = IArgusV6Token(token);
        IArgusV6Escrow e = IArgusV6Escrow(t.escrow());
        (capBuy, capLiq) = _groupCaps(
            b.cap != 0 ? b.cap : _capOf(t.hook()),
            e.laneBudget(Lane.BURN) + e.laneBudget(Lane.LOCK),
            e.laneBudget(Lane.LIQUIDITY),
            e.minCrankRaw()
        );
        (levelBuy, levelLiq) = _levelsNow(b, capBuy, capLiq);
    }

    /// @inheritdoc IArgusV6LaneExecutor
    function theta(uint16 buyTaxBps, uint16 sellTaxBps) external pure returns (uint256) {
        return _theta(buyTaxBps, sellTaxBps);
    }

    /// @inheritdoc IArgusV6LaneExecutor
    function bucketQuote(uint256 yRef, uint256 allowance) external pure returns (uint256) {
        return _bucketQuote(yRef, allowance);
    }

    /// @inheritdoc IArgusV6LaneExecutor
    function bucketCharge(uint256 yRef, uint256 q) external pure returns (uint256) {
        return _bucketCharge(yRef, q);
    }
}
