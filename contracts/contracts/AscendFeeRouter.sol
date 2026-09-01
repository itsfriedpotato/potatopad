// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @dev up.'s SwapRouter, reduced to the one call this contract makes.
interface IUpSwapRouter {
    struct ExactInputSingleParams {
        address tokenIn;
        address tokenOut;
        int24 tickSpacing;
        address recipient;
        uint256 deadline;
        uint256 amountIn;
        uint256 amountOutMinimum;
        uint160 sqrtPriceLimitX96;
    }

    function exactInputSingle(ExactInputSingleParams calldata params)
        external
        payable
        returns (uint256 amountOut);
}

/// @title HigherFeeRouter
/// @notice Takes higher.fm's fee on the INPUT side of a buy, in ETH, then routes
///         the remainder into up.'s own router and its own pools.
///
///         ## Why this exists
///
///         The pad's main revenue is the pool's 1% swap fee, captured by owning
///         the locked LP. That fee is not ours to set: up.'s `CustomSwapFeeModule`
///         lets its `swapFeeManager` override any individual pool's fee anywhere
///         from 0% to `MAX_FEE` (3%), by a single governance call. Across up.'s
///         live pools 27 carry such an override, 7 of them downward. Nothing about
///         that is hostile, and none has ever been zeroed, but it means the pad's
///         only volume-scaled revenue line sits behind someone else's multisig.
///
///         This moves a second line to a layer we control. The fee is skimmed from
///         `msg.value` BEFORE the swap, so it is denominated in ETH and settled
///         before up.'s contracts are touched at all. No override, module, gauge or
///         fee manager can reach it.
///
///         ## What it deliberately does NOT do
///
///         It is not an AMM and holds no liquidity. Every swap still executes
///         against **up.'s pools through up.'s router**, so a coin launched by the
///         pad keeps exactly one market: routing, aggregator flow, the up.
///         interface, and GeckoTerminal's `up-v3` indexing all continue to see the
///         same pool with the same depth. This contract only decides how much ETH
///         reaches that swap.
///
///         It never takes custody of the purchased token either. `recipient` is
///         passed straight through to up.'s router, so the pool pays the buyer
///         directly and there is no balance here for anyone to sweep.
///
///         ## Why not up.'s own fee hooks
///
///         up.'s router ships `unwrapWETH9WithFee` and `sweepTokenWithFee`, and the
///         SELL path already uses the former. Neither works for a buy:
///         both hard-require `feeBips <= 100`, capping the fee at 1% with no way to
///         configure it, and on a buy `sweepTokenWithFee` would take the fee in the
///         LAUNCHED TOKEN rather than ETH, leaving the treasury holding an illiquid
///         memecoin it would then have to sell into the very pool it is supposed to
///         support.
contract HigherFeeRouter is ReentrancyGuard {
    /// @notice Hard ceiling on the fee, in bps. Enforced in code and NOT settable,
    ///         so the owner key cannot raise the fee arbitrarily, and a buyer can
    ///         verify the worst case by reading the source rather than by trusting
    ///         whoever currently holds the key.
    uint16 public constant MAX_FEE_BPS = 300; // 3%

    uint256 internal constant BPS = 10_000;

    /// @notice up.'s SwapRouter. Immutable: repointing it is the one change that
    ///         could send a buyer's ETH somewhere other than an up. pool.
    IUpSwapRouter public immutable upRouter;

    /// @notice Canonical WETH, the quote asset of every pad pool.
    address public immutable weth;

    /// @notice Receives the fee. Settable so it can move to a different treasury.
    address public feeRecipient;

    /// @notice The fee taken from a buy's ETH input, in bps. Zero disables the fee
    ///         entirely and makes this a pure pass-through.
    uint16 public buyFeeBps;

    address public owner;

    /// @notice Fees that could not be pushed, waiting to be pulled.
    ///
    ///         A push to a recipient that cannot receive ETH must never take a
    ///         buyer's trade down with it, so a failed transfer parks the amount
    ///         here instead of reverting. Mirrors {PotatoFeeLocker._payTreasury},
    ///         which carries the same invariant for the same reason.
    mapping(address => uint256) public claimableFees;

    /// @notice Sum of {claimableFees}. Lets {sweepStuckEth} tell parked fees apart
    ///         from ETH that arrived some other way, so a rescue can never take
    ///         money that is already owed to someone.
    uint256 public totalParkedFees;

    /// @param ethIn    what the buyer attached.
    /// @param ethSpent  what the pool actually absorbed.
    /// @param feePaid   charged on `ethSpent`, not on `ethIn`.
    /// @param refunded  returned to the buyer because the pool could not take it.
    /// @dev `ethIn == ethSpent + feePaid + refunded` always. Reporting only
    ///      `ethIn` would hide a partial fill from every indexer downstream.
    event Bought(
        address indexed token,
        address indexed buyer,
        uint256 ethIn,
        uint256 ethSpent,
        uint256 feePaid,
        uint256 refunded,
        uint256 amountOut
    );
    event FeePaid(address indexed recipient, uint256 amount);
    /// @dev The push failed and the amount was parked. Watch this: it means the
    ///      configured recipient cannot receive ETH.
    event FeePayFailed(address indexed recipient, uint256 amount);
    event FeesClaimed(address indexed recipient, uint256 amount);
    event StuckEthSwept(address indexed to, uint256 amount);
    event BuyFeeSet(uint16 oldBps, uint16 newBps);
    event FeeRecipientSet(address indexed oldRecipient, address indexed newRecipient);
    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);

    error InvalidConfig();
    error FeeTooHigh();
    error OnlyOwner();
    error NothingIn();
    error NothingToClaim();
    error EthTransferFailed();

    modifier onlyOwner() {
        if (msg.sender != owner) revert OnlyOwner();
        _;
    }

    constructor(
        IUpSwapRouter upRouter_,
        address weth_,
        address feeRecipient_,
        uint16 buyFeeBps_,
        address owner_
    ) {
        if (
            address(upRouter_) == address(0) || weth_ == address(0) || feeRecipient_ == address(0)
                || owner_ == address(0)
        ) revert InvalidConfig();
        if (buyFeeBps_ > MAX_FEE_BPS) revert FeeTooHigh();

        upRouter = upRouter_;
        weth = weth_;
        feeRecipient = feeRecipient_;
        buyFeeBps = buyFeeBps_;
        owner = owner_;
        emit OwnershipTransferred(address(0), owner_);
    }

    /// @notice Buys `token` with the attached ETH, minus the fee, through up.
    ///
    /// @param token             the token to buy.
    /// @param tickSpacing       up.'s pool key. 2000 for a pad launch (its 1% tier).
    /// @param amountOutMinimum  slippage bound on what the BUYER receives.
    /// @param deadline          passed through to up.'s router.
    /// @param recipient         who receives the tokens. Usually the buyer.
    ///
    /// @dev `amountOutMinimum` is checked by up.'s router against the swap of the
    ///      POST-fee amount, which is the amount actually traded, so it bounds
    ///      exactly what the buyer ends up holding. Callers must therefore quote
    ///      against `msg.value - fee` and not against `msg.value`; quoting the
    ///      gross figure produces a minimum the swap cannot reach and every buy
    ///      reverts. {previewFee} exists so a caller can compute that split with
    ///      the same arithmetic this function uses.
    function buy(
        address token,
        int24 tickSpacing,
        uint256 amountOutMinimum,
        uint256 deadline,
        address recipient
    ) external payable nonReentrant returns (uint256 amountOut) {
        if (msg.value == 0) revert NothingIn();
        if (recipient == address(0) || token == address(0)) revert InvalidConfig();

        // Everything held on entry that is NOT this buyer's money: parked fees, and
        // anything that arrived some other way. Captured so the refund arithmetic
        // below measures only what came back from THIS swap.
        uint256 preExisting = address(this).balance - msg.value;

        (, uint256 swapIn) = previewFee(msg.value);

        // The SWAP goes first, and the fee is settled afterwards, for two reasons.
        //
        // The buyer's trade must not depend on where our fee lands: paying an
        // arbitrary address before the swap hands that address a hook it could use
        // to move the pool's price inside the buyer's own transaction. Doing it
        // afterwards leaves it nothing to act on.
        //
        // Native ETH is forwarded: up.'s router wraps it internally when
        // `tokenIn` is WETH and it holds the balance, so no approval is involved
        // and this contract never holds WETH.
        amountOut =
            _routeSwap(token, tickSpacing, recipient, deadline, swapIn, amountOutMinimum);

        // A buy larger than the pool's in-range liquidity fills PARTIALLY: up.'s
        // router takes only what the pool can absorb and returns the rest here.
        // That remainder is the BUYER'S money. Left unclaimed it would sit in this
        // contract, unaccounted, and be sweepable to the treasury as though it
        // were revenue, while `Bought` reported the full amount and no indexer
        // could see the difference. Calling up.'s router directly refunds the
        // caller, so failing to do this would make routing through here strictly
        // worse than not using it at all.
        uint256 unspent = address(this).balance - preExisting - (msg.value - swapIn);
        uint256 spent = swapIn - unspent;

        // On a FULL fill the whole input is consumed and the fee is exactly the
        // quoted `previewFee` split, with nothing to send back. Recomputing here
        // would only manufacture a dust refund on every ordinary buy and charge
        // gas for it.
        //
        // On a PARTIAL fill the fee is recomputed on what actually TRADED.
        // Billing the gross there would quietly inflate the rate: 1% of an
        // untraded 5 ETH against a 1 ETH fill is a 5% fee on the real trade.
        uint256 fee;
        uint256 refund;
        if (unspent == 0) {
            fee = msg.value - swapIn;
        } else {
            fee = (spent * buyFeeBps) / BPS;
            refund = msg.value - spent - fee;
        }

        if (refund > 0) {
            (bool refunded,) = msg.sender.call{value: refund}("");
            if (!refunded) revert EthTransferFailed();
        }

        // Settled last, and NEVER able to revert the buy. A recipient that cannot
        // receive ETH parks its fee rather than bricking every trade through this
        // router, which is the same invariant {PotatoFeeLocker} holds for the
        // treasury: fee handling must not be able to stop the trading that
        // generates the fees.
        if (fee > 0) {
            (bool ok,) = feeRecipient.call{value: fee}("");
            if (ok) {
                emit FeePaid(feeRecipient, fee);
            } else {
                claimableFees[feeRecipient] += fee;
                totalParkedFees += fee;
                emit FeePayFailed(feeRecipient, fee);
            }
        }

        emit Bought(token, msg.sender, msg.value, spent, fee, refund, amountOut);
    }

    /// @notice Withdraws fees that were parked because a push failed.
    /// @dev Anyone may call it for THEMSELVES only, so a recipient that has since
    ///      become able to receive ETH can recover without help.
    function claimFees() external nonReentrant returns (uint256 amount) {
        amount = claimableFees[msg.sender];
        if (amount == 0) revert NothingToClaim();

        // Effects before interaction.
        claimableFees[msg.sender] = 0;
        totalParkedFees -= amount;

        (bool ok,) = msg.sender.call{value: amount}("");
        if (!ok) revert EthTransferFailed();
        emit FeesClaimed(msg.sender, amount);
    }

    /// @notice Splits `ethIn` into the fee and the amount offered to the pool.
    ///         Exposed so a caller quotes against the same number the swap uses.
    /// @dev `swapIn` is exact: it is what {buy} hands to up.'s router, and what a
    ///      quote must be taken against. `fee` is an UPPER BOUND. If the pool
    ///      cannot absorb all of `swapIn` the buy fills partially, the fee is
    ///      recomputed on what actually traded, and the difference is refunded.
    function previewFee(uint256 ethIn) public view returns (uint256 fee, uint256 swapIn) {
        fee = (ethIn * buyFeeBps) / BPS;
        swapIn = ethIn - fee;
    }

    // - admin --

    /// @dev Performs the swap. Overridable because the POOL KEY is not portable:
    ///      up. keys pools by tick spacing (2000 for its 1% tier) while Uniswap
    ///      and its faithful forks key by fee (10000 for theirs). The two structs
    ///      are otherwise identical, so a subclass re-shapes this one call rather
    ///      than duplicating the fee accounting around it — which is the part
    ///      worth not copying.
    ///
    ///      `poolKey` is carried as int24 because it holds either value; the
    ///      override narrows it.
    function _routeSwap(
        address token,
        int24 poolKey,
        address recipient,
        uint256 deadline,
        uint256 swapIn,
        uint256 amountOutMinimum
    ) internal virtual returns (uint256) {
        return upRouter.exactInputSingle{value: swapIn}(
            IUpSwapRouter.ExactInputSingleParams({
                tokenIn: weth,
                tokenOut: token,
                tickSpacing: poolKey,
                // Straight to the buyer: the pool pays them directly and this
                // contract never custodies the purchased token.
                recipient: recipient,
                deadline: deadline,
                amountIn: swapIn,
                amountOutMinimum: amountOutMinimum,
                sqrtPriceLimitX96: 0
            })
        );
    }

    /// @notice Update the fee. Bounded by {MAX_FEE_BPS}, which is a constant.
    function setBuyFeeBps(uint16 newBps) external onlyOwner {
        if (newBps > MAX_FEE_BPS) revert FeeTooHigh();
        emit BuyFeeSet(buyFeeBps, newBps);
        buyFeeBps = newBps;
    }

    function setFeeRecipient(address newRecipient) external onlyOwner {
        if (newRecipient == address(0)) revert InvalidConfig();
        emit FeeRecipientSet(feeRecipient, newRecipient);
        feeRecipient = newRecipient;
    }

    /// @notice Hand admin to a new address, or to address(0) to freeze the fee and
    ///         recipient forever at their current values.
    function transferOwnership(address newOwner) external onlyOwner {
        emit OwnershipTransferred(owner, newOwner);
        owner = newOwner;
    }

    /// @notice Recovers ETH that is not owed to anyone.
    /// @dev Strictly bounded to the balance ABOVE {totalParkedFees}, so a rescue can
    ///      never touch a fee somebody is waiting to claim. Exists because
    ///      {receive} can accept a router refund, and ETH with no path out is worse
    ///      than an owner-only path out.
    function sweepStuckEth() external onlyOwner returns (uint256 amount) {
        amount = address(this).balance - totalParkedFees;
        if (amount == 0) revert NothingToClaim();
        (bool ok,) = feeRecipient.call{value: amount}("");
        if (!ok) revert EthTransferFailed();
        emit StuckEthSwept(feeRecipient, amount);
    }

    /// @dev Accepts ETH only from up.'s router, which refunds unspent input. Any
    ///      other sender is rejected so stray ETH cannot accumulate here and be
    ///      mistaken for fees.
    receive() external payable {
        if (msg.sender != address(upRouter)) revert EthTransferFailed();
    }
}
