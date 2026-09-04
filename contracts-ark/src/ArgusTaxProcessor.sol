// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

import {IArgusDividendTracker} from "./interfaces/IArgusDividendTracker.sol";
import {IArgusTaxProcessor} from "./interfaces/IArgusTaxProcessor.sol";
import {IArgusTaxToken} from "./interfaces/IArgusTaxToken.sol";
import {IUniswapV3Pool} from "./interfaces/IUniswapV3.sol";
import {ArgusUnits} from "./libraries/ArgusUnits.sol";
import {TickMath} from "./libraries/TickMath.sol";
import {ArgusConstants, ArgusErrors, TaxConfig} from "./types/ArgusTypes.sol";

/// @title ArgusTaxProcessor
/// @notice Splits one launch's tax income four ways and pushes it out. All
///         amounts are native USDC at 18 decimals.
///
/// @dev Two rules shape everything below.
///
///      **Split at receipt, pay at dispatch.** {processTax} and
///      {processBondingCurveTax} only move numbers between buckets; nothing
///      leaves the contract. {dispatch} is permissionless and does the pushing.
///      Because the split already happened, a destination that fails can be
///      parked or retried without touching the other three - which is what makes
///      "dispatch never reverts because one destination failed" implementable at
///      all.
///
///      **Push cheap, pull generous.** Every push forwards
///      {ArgusConstants-PAYOUT_GAS_STIPEND}. A recipient that needs more than that
///      does not lose anything: the amount parks in {claimable} and {claim}
///      pays it out with full gas. Forwarding all gas instead would hand a
///      hostile creator wallet a way to burn 63/64 of the transaction and strand
///      the treasury and the holders behind it.
///
///      EIP-1167 clone target: nothing is `immutable` (an `immutable` lives in
///      the implementation's bytecode, so every clone would silently read the
///      implementation's value). All config is written in {initialize}.
contract ArgusTaxProcessor is IArgusTaxProcessor, ReentrancyGuard {
    using SafeERC20 for IERC20;

    /// @dev Sanity ceiling on the protocol fee. The spec's figure is 500 (5%);
    ///      this only stops a mis-parameterized factory from minting a clone that
    ///      takes everything, which no creator could undo afterwards.
    uint16 internal constant MAX_ARK_FEE_BPS = 1_000;

    uint256 internal constant Q96 = 1 << 96;

    error NotImplemented();
    error OnlySelf();
    error PayoutFailed();
    error NothingToClaim();
    error FeeTooHigh();
    error BurnAmountTooSmall();
    error PoolTooThinToBurn();
    error NothingToBurn();

    event PayoutSent(address indexed to, uint256 amountNative18);
    event ParkedClaimed(address indexed to, uint256 amountNative18);
    event ParkedClaimedTo(address indexed owner, address indexed destination, uint256 amountNative18);
    event DividendPushFailed(uint256 amountNative18);
    event BurnFailed(uint256 amountNative18);
    event Burned(uint256 spentNative18, uint256 tokensBurned);

    /// @dev Slot 0: 20 + 4x2 bytes.
    address public token;
    uint16 public argusFeeBps;
    uint16 public creatorBps;
    uint16 public burnBps;
    uint16 public dividendBps;

    address public dividendTracker;
    bool private _initialized;

    address public creatorWallet;
    address public treasury;

    uint256 public creatorBucket;
    uint256 public burnBucket;
    uint256 public dividendBucket;
    uint256 public treasuryBucket;

    uint256 public totalReceivedNative18;
    uint256 public totalClaimable;

    /// @inheritdoc IArgusTaxProcessor
    mapping(address => uint256) public claimable;

    // ------------------------------------------------------------- lifecycle --

    /// @dev Locks the implementation, the same way {ArgusTaxToken} and
    ///      {ArgusFeeLocker} lock theirs. A clone gets fresh storage and
    ///      initializes normally; the implementation itself can never be
    ///      initialized, so nobody can claim the address every clone points at.
    ///
    ///      This one is not merely tidiness, and the difference is worth naming
    ///      because the argument for leaving it out was that a clone never reads
    ///      the implementation's storage - which is true, and is not the whole
    ///      story. {initialize} writes `token`, and {uniswapV3SwapCallback}
    ///      authorises its caller by asking `token` for its `mainPool`. A
    ///      stranger who initialized the implementation would therefore own that
    ///      pointer, name their own contract as the pool, and be paid an amount
    ///      they also chose out of the implementation's native balance - which on
    ///      Arc IS its USDC balance. Nothing routes money to an implementation
    ///      address on purpose, but a mistyped `cast send` or a swept dust
    ///      transfer is enough, and until this constructor existed that money was
    ///      takeable in full by whoever claimed the address first. Proven both
    ///      ways in `test/unit/ImplementationLock.t.sol`.
    constructor() {
        _initialized = true;
    }

    /// @param token_ the ArgusTaxToken clone this processor serves
    /// @param dividendTracker_ the ArgusDividendTracker clone
    /// @param treasury_ the Argus treasury, which receives the protocol fee
    /// @param argusFeeBps_ protocol fee, skimmed off the top of every inflow
    /// @param cfg the creator's launch config; only the allocation fields and
    ///        `creatorWallet` are read, but the whole struct is taken so the
    ///        factory hands the token and the processor the same source of truth
    function initialize(
        address token_,
        address dividendTracker_,
        address treasury_,
        uint16 argusFeeBps_,
        TaxConfig calldata cfg
    ) external {
        if (_initialized) revert ArgusErrors.AlreadyInitialized();
        if (token_ == address(0) || dividendTracker_ == address(0) || treasury_ == address(0)) {
            revert ArgusErrors.ZeroAddress();
        }
        if (argusFeeBps_ > MAX_ARK_FEE_BPS) revert FeeTooHigh();
        if (uint256(cfg.creatorBps) + cfg.burnBps + cfg.dividendBps != ArgusConstants.BPS) {
            revert ArgusErrors.AllocationMustSumTo10000();
        }
        if (cfg.creatorBps > 0 && cfg.creatorWallet == address(0)) {
            revert ArgusErrors.CreatorWalletRequired();
        }
        _initialized = true;

        token = token_;
        dividendTracker = dividendTracker_;
        treasury = treasury_;
        argusFeeBps = argusFeeBps_;

        creatorWallet = cfg.creatorWallet;
        creatorBps = cfg.creatorBps;
        burnBps = cfg.burnBps;
        dividendBps = cfg.dividendBps;
    }

    // ----------------------------------------------------------------- intake --

    /// @inheritdoc IArgusTaxProcessor
    /// @dev Unauthenticated and NOT `nonReentrant`, both deliberately. That is
    ///      not an oversight - see {_intake}, which explains why a guard here
    ///      would seal the token's tax pot shut.
    function processTax() external payable {
        _intake(msg.sender, msg.value);
    }

    /// @inheritdoc IArgusTaxProcessor
    /// @dev Unauthenticated and NOT `nonReentrant`. See {_intake}.
    function processBondingCurveTax() external payable {
        _intake(msg.sender, msg.value);
    }

    /// @dev Neither entrypoint checks its caller. A stranger's native splits into
    ///      the same buckets and reaches the same destinations, so there is
    ///      nothing to gain by donating - whereas an address check would need the
    ///      Portal's address at clone time and would brick the income stream if
    ///      it were ever wrong.
    ///
    ///      THIS PATH MUST NOT REVERT. The token's `swapBack()` forwards its
    ///      whole balance into {processTax} unconditionally, so a revert here
    ///      seals the tax pot's only exit - permanently, since there is no owner
    ///      function to unstick it. That rules out an auth check, an initialized
    ///      guard, and a reentrancy guard on this path (the last would revert a
    ///      `swapBack()` reached from inside {dispatch}). All that is left is
    ///      arithmetic that cannot overflow at any reachable balance, and no
    ///      external calls at all.
    function _intake(address from, uint256 amountNative18) internal {
        if (amountNative18 == 0) return;

        uint256 fee = (amountNative18 * argusFeeBps) / ArgusConstants.BPS;
        uint256 rest = amountNative18 - fee;

        uint256 creatorCut = (rest * creatorBps) / ArgusConstants.BPS;
        uint256 burnCut = (rest * burnBps) / ArgusConstants.BPS;
        uint256 dividendCut = (rest * dividendBps) / ArgusConstants.BPS;

        // Three truncating divisions lose up to 2 wei between them. It has to
        // land somewhere or the buckets stop summing to what arrived; it goes to
        // the protocol fee rather than to a share bucket, so a creator who set an
        // allocation to zero really does get exactly zero there.
        uint256 dust = rest - creatorCut - burnCut - dividendCut;

        creatorBucket += creatorCut;
        burnBucket += burnCut;
        dividendBucket += dividendCut;
        treasuryBucket += fee + dust;
        totalReceivedNative18 += amountNative18;

        emit TaxReceived(from, amountNative18, fee);
    }

    // --------------------------------------------------------------- dispatch --

    /// @inheritdoc IArgusTaxProcessor
    /// @dev Order is section 7's: creator, dividends, burn, treasury.
    ///
    ///      The creator's slice PARKS into {claimable} rather than pushing; see
    ///      the note on step 1. It cannot fail, so it has no restore - which is
    ///      the one place this function's shape differs from the rule below.
    ///
    ///      Every OTHER bucket is debited by its SNAPSHOT (`-=`, never `= 0`)
    ///      before its push, and restored with `+=` if that push fails. Both
    ///      halves matter for the same reason: {processTax} is deliberately not
    ///      `nonReentrant`, so a credit can land in the middle of this function -
    ///      a contract creatorWallet whose `receive()` calls `processTax` fits
    ///      inside the 30k stipend, because by then all four slots are warm.
    ///      A bare `= 0` on a later step would destroy that credit outright
    ///      instead of deferring it to the next dispatch.
    ///
    ///      NEVER REVERTS: not when a destination fails, and not when there is
    ///      nothing to do. Safe for a keeper to call blind on a loop, which is
    ///      what section 9 has it doing and what "permissionless" has to mean for
    ///      an entry point whose buckets are usually already drained by the
    ///      token's `swapBack()`.
    function dispatch() external nonReentrant {
        uint256 creatorAmt = creatorBucket;
        uint256 dividendAmt = dividendBucket;
        uint256 burnAmt = burnBucket;
        uint256 treasuryAmt = treasuryBucket;

        // A no-op, deliberately, where this used to revert `NothingToDispatch`.
        //
        // Empty is now the EXPECTED state, not an anomaly: the token's
        // `swapBack()` calls this at the end of every swap-back, so the buckets
        // are usually already drained by the time a keeper's own `dispatch()`
        // lands. Section 9 has that keeper calling this on a loop, and the
        // permissionless promise is worth nothing if the common call reverts.
        //
        // The revert's only job was telling a caller it wasted gas - and it does
        // not even do that, because a reverted transaction still burns the gas it
        // used. All it bought was a failed transaction in the caller's history,
        // in their monitoring, and in the token's `DispatchFailed` event, which
        // reads as a processor fault when nothing at all is wrong.
        if (creatorAmt == 0 && dividendAmt == 0 && burnAmt == 0 && treasuryAmt == 0) return;

        // 1. creator - PARKED, NOT PUSHED, and this is the one deliberate
        //    asymmetry in this function. Every other destination here is paid by
        //    a push; the creator's slice is credited to {claimable} and waits for
        //    them to call {claim}.
        //
        //    Not a safety measure - the push worked. It is a product decision
        //    about where a creator learns what they earned. A silent native
        //    transfer arriving from a contract address tells them a number and
        //    nothing else: not which token it came from, not that it was tax
        //    rather than liquidity fees, not how much is still coming. Creators
        //    on the previous behaviour genuinely could not tell the two income
        //    streams apart, and asked. A balance they claim is a balance the site
        //    can put a sentence next to.
        //
        //    THE SWEEP IS UNCHANGED, which is what makes this safe. `swapBack()`
        //    still sells on its own schedule and still lands the proceeds here;
        //    only the last hop waits. A creator who never claims cannot stall the
        //    keeper, the buckets, or anybody else's payout.
        //
        //    The cost, stated plainly because it is permanent: parked money sits
        //    in this contract until claimed, and there is no owner function that
        //    can recover it. A creator who loses their key leaves their fees here
        //    forever. That is the same immutability promise that forbids a
        //    `setCreatorWallet`, and it is not worth breaking for this.
        //
        //    `claim` needs nothing added: it is already permissionless, forwards
        //    all gas, and can only ever pay `account` itself.
        if (creatorAmt != 0) {
            creatorBucket -= creatorAmt;
            claimable[creatorWallet] += creatorAmt;
            totalClaimable += creatorAmt;
            // CreatorFeeAccrued, NOT PayoutParked. Both land the money in the
            // same mapping, but PayoutParked means "a push failed" and monitors
            // treat it as one - so emitting it on the happy path would alert on
            // every healthy dispatch of every claim-based launch, forever.
            emit CreatorFeeAccrued(creatorWallet, creatorAmt, totalClaimable);
        }

        // 2. dividends
        uint256 dividendPaid;
        if (dividendAmt != 0) {
            dividendBucket -= dividendAmt;
            (bool ok,) = dividendTracker.call{value: dividendAmt}(
                abi.encodeWithSelector(IArgusDividendTracker.deposit.selector)
            );
            if (ok) {
                dividendPaid = dividendAmt;
            } else {
                // Retried rather than parked as claimable: the tracker has no
                // way to call {claim}, and a raw native send would land there
                // outside its accounting where no holder could ever earn it.
                dividendBucket += dividendAmt;
                emit DividendPushFailed(dividendAmt);
            }
        }

        // 3. burn
        uint256 burnSpent;
        if (burnAmt != 0) {
            burnBucket -= burnAmt;
            try this.executeBurn(burnAmt, 0) returns (uint256 spent, uint256) {
                burnSpent = spent > burnAmt ? burnAmt : spent;
                burnBucket += burnAmt - burnSpent; // sub-1e12 remainder, see {ArgusUnits}
            } catch {
                burnBucket += burnAmt;
                emit BurnFailed(burnAmt);
            }
        }

        // 4. treasury
        if (treasuryAmt != 0) {
            treasuryBucket -= treasuryAmt;
            _push(treasury, treasuryAmt);
        }

        emit Dispatched(creatorAmt, burnSpent, dividendPaid, treasuryAmt);
    }

    /// @dev Push with a claimable fallback, ported from
    ///      {PotatoFeeLocker._payTreasury}. Never reverts.
    function _push(address to, uint256 amountNative18) internal {
        (bool ok,) = to.call{value: amountNative18, gas: ArgusConstants.PAYOUT_GAS_STIPEND}("");
        if (ok) {
            emit PayoutSent(to, amountNative18);
            return;
        }
        claimable[to] += amountNative18;
        totalClaimable += amountNative18;
        emit PayoutParked(to, amountNative18);
    }

    /// @notice Send YOUR OWN parked payout to an address you nominate. Callable
    ///         only by the account the payout belongs to.
    /// @dev The recovery path for a destination that cannot receive.
    ///      `creatorWallet` and `treasury` are fixed at initialize with no
    ///      setter, which is the immutability promise and stays. But Arc enforces
    ///      a blocklist on native transfers at the node level, so if either is
    ///      ever blocklisted the push fails, the amount parks in {claimable}, and
    ///      {claim} then fails too - permanently unrecoverable, with no owner to
    ///      fix it.
    ///
    ///      A `setCreatorWallet` would fix that and must NOT be added: a settable
    ///      payout destination is exactly the "no owner function can change
    ///      wallets" section 10 forbids, and it would hand whoever holds that
    ///      power the entire fee stream. This is the narrow version - the
    ///      DESTINATION redirects its own already-parked funds and nobody else's.
    ///      Where future money is sent is still unchangeable by anyone. A
    ///      blocklisted address can still SIGN; it just cannot receive.
    function claimTo(address destination) external nonReentrant returns (uint256 amountNative18) {
        if (destination == address(0)) revert ArgusErrors.ZeroAddress();
        // AND NOT THIS CONTRACT, which is a footgun rather than a theoretical
        // one now that every creator has a standing parked balance to redirect.
        //
        // `receive()` here is an empty payable that deliberately accepts stray
        // native without treating it as tax, so `claimTo(processor)` SUCCEEDS.
        // The money never leaves, `claimable` is zeroed and `totalClaimable` is
        // decremented, and the balance lands in the gap {untrackedNative18}
        // reports - held by a contract with no owner, no sweep and no path back.
        // The caller destroys their own fees, permanently, in one call that
        // returns success.
        //
        // Rejected rather than made recoverable: a recovery function is a
        // privileged mover of other people's money, which is the thing this
        // contract's whole shape refuses. Any OTHER destination stays the
        // caller's business, including a wrong one - this is the single case
        // where the contract itself swallows the value.
        if (destination == address(this)) revert ArgusErrors.ZeroAddress();

        amountNative18 = claimable[msg.sender];
        if (amountNative18 == 0) revert NothingToClaim();

        claimable[msg.sender] = 0;
        totalClaimable -= amountNative18;

        (bool ok,) = destination.call{value: amountNative18}("");
        if (!ok) revert PayoutFailed();

        emit ParkedClaimedTo(msg.sender, destination, amountNative18);
    }

    /// @notice Withdraw a parked payout to its owner. Permissionless - the money
    ///         goes to `account` whoever calls - and forwards all gas, so a
    ///         contract wallet that was too expensive for the push still gets
    ///         paid here.
    function claim(address account) external nonReentrant returns (uint256 amountNative18) {
        amountNative18 = claimable[account];
        if (amountNative18 == 0) revert NothingToClaim();

        claimable[account] = 0;
        totalClaimable -= amountNative18;

        (bool ok,) = account.call{value: amountNative18}("");
        if (!ok) revert PayoutFailed();

        emit ParkedClaimed(account, amountNative18);
    }

    // ------------------------------------------------------------------- burn --

    /// @notice Spend the burn bucket buying the token back and sending it to the
    ///         dead address.
    /// @dev External but self-only. It has to be a real external call so
    ///      {dispatch} can `try`/`catch` it: a failed buyback must roll back its
    ///      own partial state and leave the other three buckets alone.
    /// @return spentNative18 what actually left the contract
    /// @return tokensBurned tokens delivered to {ArgusConstants-DEAD}
    ///
    /// @dev Spends AT MOST what the pool can absorb, never the whole bucket on
    ///      demand. Without that clamp this deadlocks, and permanently: realised
    ///      over spot is (1 - fee)/(1 + d) for d = amountIn / the in-range USDC
    ///      reserve, so at the 1% tier the 85% floor trips once d passes ~0.165.
    ///      Past that every burn reverts, {dispatch} restores the bucket in full,
    ///      and the bucket keeps absorbing `burnBps` of every later inflow while
    ///      the reserve does not grow - an absorbing state with no owner lever to
    ///      escape it. It is also induced on demand: `burnBucket` and `slot0` are
    ///      public, so anyone can sell enough token in to drop the reserve under
    ///      `burnBucket / 0.165` and strand the pot for good.
    ///
    ///      The clamp is {ArgusTaxToken-_safeSellCap} mirrored onto the USDC side -
    ///      same 5% impact budget, same derivation, opposite leg of the pair - so
    ///      the two swap paths in this system cannot drift apart. At a 5% budget
    ///      the realised ratio is 0.99/1.05 = 0.943, comfortably inside the floor,
    ///      and the cap scales WITH the reserve: a bucket that outgrows the pool
    ///      is simply spent over several dispatches instead of none.
    function executeBurn(uint256 amountNative18, uint256 minTokensOut)
        external
        returns (uint256 spentNative18, uint256 tokensBurned)
    {
        if (msg.sender != address(this)) revert OnlySelf();

        address pool = IArgusTaxToken(token).mainPool();
        if (pool == address(0)) {
            // Pre-graduation the buyback has to run through the Portal's curve
            // (`buybackAndBurn`), which is milestone 3. Until the pool exists
            // {dispatch} catches this and the burn bucket simply keeps growing -
            // no value is lost and the first post-graduation dispatch spends it.
            revert NotImplemented();
        }

        // Only 1e12 multiples survive the 6-decimal ERC-20 view the pool prices
        // in. Floor and keep the remainder on the books.
        (uint256 spendable,) = ArgusUnits.splitDust(amountNative18);
        if (spendable == 0) revert BurnAmountTooSmall();

        uint256 amountUsdc6 = ArgusUnits.toUsdc6(spendable);
        bool zeroForOne = IUniswapV3Pool(pool).token0() == ArgusUnits.USDC;

        // Clamp to what the pool can absorb, THEN quote the clamped size.
        uint256 expectedOut;
        (amountUsdc6, expectedOut) = _clampAndQuote(pool, amountUsdc6, zeroForOne);

        // Positive amountSpecified means exact input.
        // casting to 'int256' is safe because amountUsdc6 is a 6-decimal view of
        // a native balance: 2**255 of those units exceeds the supply of every
        // asset that has ever existed by ~60 orders of magnitude.
        // forge-lint: disable-next-line(unsafe-typecast)
        int256 exactIn = int256(amountUsdc6);
        uint160 priceLimit = zeroForOne ? TickMath.MIN_SQRT_RATIO + 1 : TickMath.MAX_SQRT_RATIO - 1;

        // The mirror image of the token's `swapBack()`: same direct-pool swap,
        // native in instead of out. Output goes straight to the dead address -
        // the token exempts it, so the buy is not taxed on the way.
        (int256 amount0, int256 amount1) =
            IUniswapV3Pool(pool).swap(ArgusConstants.DEAD, zeroForOne, exactIn, priceLimit, "");

        // Exact-input: the side we pay comes back positive, the side we receive
        // negative. Anything else means the pool is not the pair we think it is.
        int256 paidDelta = zeroForOne ? amount0 : amount1;
        int256 outDelta = zeroForOne ? amount1 : amount0;
        if (paidDelta < 0 || outDelta > 0) revert ArgusErrors.UnexpectedCallback();

        // casting to 'uint256' is safe because outDelta <= 0 was just checked
        // forge-lint: disable-next-line(unsafe-typecast)
        tokensBurned = uint256(-outDelta);
        // BOTH bounds, never one instead of the other. A caller-supplied minimum
        // that REPLACED the spot floor would let `minTokensOut = 0` switch the
        // protocol's own protection off on a permissionless entry point, and 0 is
        // exactly what a lazy integrator passes. The caller can only tighten.
        if (tokensBurned < (expectedOut * ArgusConstants.SLIPPAGE_FLOOR_BPS) / ArgusConstants.BPS) {
            revert ArgusErrors.SlippageFloorBreached();
        }
        if (tokensBurned < minTokensOut) revert ArgusErrors.SlippageFloorBreached();

        // casting to 'uint256' is safe because paidDelta >= 0 was just checked
        // forge-lint: disable-next-line(unsafe-typecast)
        spentNative18 = ArgusUnits.toNative18(uint256(paidDelta));
        emit Burned(spentNative18, tokensBurned);
    }

    /// @notice Burn a caller-chosen slice of the bucket. Permissionless.
    /// @dev The counterpart to {IArgusTaxToken-swapBack}'s sized form, and here
    ///      for the same reason: {_safeSpendCap} reads `liquidity()`, which
    ///      OVERSTATES available depth when the position is concentrated and the
    ///      price sits near a tick boundary, since the liquidity past that
    ///      boundary is not what the cap saw. In that residue the automatic cap
    ///      can still be too large, and this lets any caller walk the bucket down
    ///      in slices they have sized themselves.
    ///
    ///      Unlike {dispatch} this does NOT swallow failures. A caller who names
    ///      a size wants to be told the swap missed the floor, not to have it
    ///      silently become a no-op.
    function burnSlice(uint256 maxNative18, uint256 minTokensOut)
        external
        nonReentrant
        returns (uint256 spentNative18, uint256 tokensBurned)
    {
        uint256 amount = burnBucket;
        if (maxNative18 < amount) amount = maxNative18;
        if (amount == 0) revert NothingToBurn();

        burnBucket -= amount;
        (spentNative18, tokensBurned) = this.executeBurn(amount, minTokensOut);

        // Same carry-forward as {dispatch}: `spentNative18` is the pool's actual
        // paidDelta, so whatever the cap or the 1e12 floor held back returns to
        // the bucket rather than vanishing.
        if (spentNative18 > amount) spentNative18 = amount;
        burnBucket += amount - spentNative18;
    }

    /// @dev Pays the pool the USDC side it is owed. Only the pool can reach this,
    ///      and a Uniswap pool only ever calls back the address that called
    ///      `swap` - so reaching it at all means our own {executeBurn} is on the
    ///      stack.
    ///
    ///      This leans on ONE invariant held by the token: `mainPool` is set once
    ///      and never changes (ArgusErrors.PoolAlreadySet). A token that let its
    ///      pool be reassigned would let the new address call here and drain the
    ///      processor's whole native balance in one call.
    function uniswapV3SwapCallback(int256 amount0Delta, int256 amount1Delta, bytes calldata) external {
        if (msg.sender != IArgusTaxToken(token).mainPool()) revert ArgusErrors.UnexpectedCallback();

        bool zeroIsUsdc = IUniswapV3Pool(msg.sender).token0() == ArgusUnits.USDC;
        int256 owed = zeroIsUsdc ? amount0Delta : amount1Delta;
        if (owed <= 0) revert ArgusErrors.UnexpectedCallback();

        // On Arc this ERC-20 transfer moves the native balance - one asset, two
        // views. No wrapping, no approve, no WETH. See {ArgusUnits}.
        //
        // `transfer`, and therefore a direct `pool.swap` paid from this callback,
        // is the reason the buyback does not go through a router. `0x3600`'s
        // `transferFrom` consults Arc's contract-level blocklist precompile on
        // the SPENDER; its `transfer` does not. An approve+router buyback would
        // put this processor under that check on every single burn, for no gain.
        // casting to 'uint256' is safe because owed > 0 was just checked
        // forge-lint: disable-next-line(unsafe-typecast)
        IERC20(ArgusUnits.USDC).safeTransfer(msg.sender, uint256(owed));
    }

    /// @dev Caps the input at what the pool can absorb and quotes THAT size, off
    ///      a single read of the pool's state.
    ///
    ///      Both halves live in one function because the ORDER is load-bearing
    ///      and separating them invites getting it wrong: quoting the full bucket
    ///      and then swapping a clamped slice would measure a small actual
    ///      against a full-size expected, trip the 85% floor anyway, and leave
    ///      the deadlock exactly where it was. Reading `slot0` once also means
    ///      the cap and the quote can never be derived from different states.
    function _clampAndQuote(address pool, uint256 amountUsdc6, bool zeroForOne)
        internal
        view
        returns (uint256 clampedUsdc6, uint256 expectedOut)
    {
        (uint160 sqrtPriceX96,,,,,,) = IUniswapV3Pool(pool).slot0();
        uint256 cap = _safeSpendCap(sqrtPriceX96, IUniswapV3Pool(pool).liquidity(), zeroForOne);
        if (cap == 0) revert PoolTooThinToBurn();

        clampedUsdc6 = amountUsdc6 > cap ? cap : amountUsdc6;
        expectedOut = _expectedOut(sqrtPriceX96, clampedUsdc6, zeroForOne);
    }

    /// @dev Largest USDC input that keeps this swap's price impact inside
    ///      {ArgusConstants-MAX_PRICE_IMPACT_BPS}. {ArgusTaxToken-_safeSellCap} mirrored onto the
    ///      other leg of the pair: same budget, same derivation, and the result
    ///      lands in the USDC side's own raw 6dp units, so it compares directly
    ///      against `amountUsdc6` with no scaling.
    ///
    ///      Two things this does NOT read, both deliberate and both assumptions
    ///      a future edit could invalidate:
    ///
    ///      - `pool.fee()`. The 5% budget is sized against a fee tier of at most
    ///        1%; the same caveat carries on the token's `swapBack()`, so a
    ///        higher-fee pool would need both call sites revisited, not one.
    ///      - liquidity past the current tick. In-range `L` OVERSTATES depth when
    ///        the position is concentrated and the price sits near a boundary,
    ///        so the cap can still be too large there. {burnSlice} is the escape
    ///        hatch for that residue.
    function _safeSpendCap(uint160 sqrtPriceX96, uint128 poolLiquidity, bool usdcIsToken0)
        internal
        pure
        returns (uint256)
    {
        if (poolLiquidity == 0 || sqrtPriceX96 == 0) return 0;
        uint256 budget = (uint256(poolLiquidity) * ArgusConstants.MAX_PRICE_IMPACT_BPS) / ArgusConstants.BPS;
        // token0 reserve is L/sqrtP, token1 reserve is L*sqrtP.
        return usdcIsToken0 ? Math.mulDiv(budget, Q96, sqrtPriceX96) : Math.mulDiv(budget, sqrtPriceX96, Q96);
    }

    /// @dev Output implied by the pool's CURRENT price, ignoring both the swap
    ///      fee and price impact. Deliberately crude: it is the reference the
    ///      85% floor is measured against, not a quote. A sandwich big enough to
    ///      matter fails the floor; ordinary fee and impact do not.
    function _expectedOut(uint160 sqrtPriceX96, uint256 amountIn, bool zeroForOne)
        internal
        pure
        returns (uint256)
    {
        if (sqrtPriceX96 == 0) return 0;

        // Two staged mulDivs, never sqrtPrice^2 in one step: that product needs
        // up to 320 bits.
        uint256 priceX96 = Math.mulDiv(sqrtPriceX96, sqrtPriceX96, Q96);
        if (priceX96 == 0) return 0;

        return zeroForOne ? Math.mulDiv(amountIn, priceX96, Q96) : Math.mulDiv(amountIn, Q96, priceX96);
    }

    // ------------------------------------------------------------------ views --

    /// @inheritdoc IArgusTaxProcessor
    function buckets()
        external
        view
        returns (uint256 creator, uint256 burn, uint256 dividend, uint256 treasury_)
    {
        return (creatorBucket, burnBucket, dividendBucket, treasuryBucket);
    }

    /// @notice Native the contract holds that no bucket and no parked payout
    ///         accounts for. Only ever non-zero if someone sent value in outside
    ///         {processTax}.
    function untrackedNative18() external view returns (uint256) {
        uint256 tracked = creatorBucket + burnBucket + dividendBucket + treasuryBucket + totalClaimable;
        uint256 bal = address(this).balance;
        return bal > tracked ? bal - tracked : 0;
    }

    /// @dev Accepts stray native WITHOUT treating it as tax. Running it through
    ///      {_intake} would skim a protocol fee off money that was never tax and
    ///      would make an accidental send indistinguishable from revenue; on Arc
    ///      an inbound ERC-20 USDC transfer is a native transfer, so refusing it
    ///      outright is worse than holding it.
    receive() external payable {}
}
