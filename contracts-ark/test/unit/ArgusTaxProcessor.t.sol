// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";

import {ArgusTaxProcessor} from "../../src/ArgusTaxProcessor.sol";
import {IArgusTaxProcessor} from "../../src/interfaces/IArgusTaxProcessor.sol";
import {ArgusUnits} from "../../src/libraries/ArgusUnits.sol";
import {ArgusConstants, ArgusErrors, TaxConfig} from "../../src/types/ArgusTypes.sol";

interface IUniswapV3SwapCallback {
    function uniswapV3SwapCallback(int256 amount0Delta, int256 amount1Delta, bytes calldata data) external;
}

interface IVmDeal {
    function deal(address who, uint256 newBalance) external;
}

// ---------------------------------------------------------------- fixtures --

/// @notice Arc's `0x3600...0000`, modelled honestly: `balanceOf` is a 6-decimal
///         VIEW of the native balance and `transfer` MOVES that native balance.
/// @dev Etched over the real address. Without this the burn swap could only be
///      tested against a token whose balance has nothing to do with the
///      contract's native holdings, and the accounting the swap depends on -
///      native out, pool's balanceOf up - would go unproven.
contract MockArcUsdc {
    IVmDeal internal constant VM = IVmDeal(address(uint160(uint256(keccak256("hevm cheat code")))));
    uint256 internal constant SCALE = 1e12;

    function decimals() external pure returns (uint8) {
        return 6;
    }

    function balanceOf(address account) external view returns (uint256) {
        return account.balance / SCALE;
    }

    function transfer(address to, uint256 amountUsdc6) external returns (bool) {
        uint256 amountNative18 = amountUsdc6 * SCALE;
        require(msg.sender.balance >= amountNative18, "USDC: insufficient");
        VM.deal(msg.sender, msg.sender.balance - amountNative18);
        VM.deal(to, to.balance + amountNative18);
        return true;
    }
}

contract MockTaxToken is ERC20 {
    address public mainPool;

    constructor() ERC20("Mock Argus", "MARK") {
        _mint(msg.sender, 1_000_000_000e18);
    }

    function setMainPool(address pool) external {
        mainPool = pool;
    }
}

/// @dev Enough of a v3 pool to prove the swap path: optimistic output transfer,
///      then the callback, then the balance check that makes the payment real.
contract MockV3Pool {
    address public token0;
    address public token1;
    uint160 public sqrtPriceX96;

    /// @dev Output per unit of input, as a fraction. Set below the quoted price
    ///      to simulate a sandwich.
    uint256 public rateNum;
    uint256 public rateDen = 1;

    bool public reverting;

    uint128 public liquidity;

    /// @dev When set, the fill degrades with size against the virtual reserves
    ///      implied by (L, sqrtP) instead of being linear. A linear mock cannot
    ///      express price impact at all, so it can neither reproduce the burn
    ///      deadlock nor prove that the depth clamp fixes it.
    bool public constantProduct;

    uint256 private constant Q96 = 1 << 96;
    uint256 private constant FEE_BPS = 100; // 1% tier

    function setTokens(address t0, address t1) external {
        token0 = t0;
        token1 = t1;
    }

    function setPrice(uint160 sqrtP) external {
        sqrtPriceX96 = sqrtP;
    }

    function setRate(uint256 num, uint256 den) external {
        rateNum = num;
        rateDen = den;
    }

    function setReverting(bool v) external {
        reverting = v;
    }

    function setLiquidity(uint128 l) external {
        liquidity = l;
    }

    function setConstantProduct(bool v) external {
        constantProduct = v;
    }

    /// @dev token0 reserve is L/sqrtP, token1 reserve is L*sqrtP - the same
    ///      identity the processor's depth cap is derived from.
    function reserves() public view returns (uint256 reserve0, uint256 reserve1) {
        reserve0 = Math.mulDiv(liquidity, Q96, sqrtPriceX96);
        reserve1 = Math.mulDiv(liquidity, sqrtPriceX96, Q96);
    }

    function _amountOut(bool zeroForOne, uint256 amountIn) internal view returns (uint256) {
        if (!constantProduct) return (amountIn * rateNum) / rateDen;

        (uint256 reserve0, uint256 reserve1) = reserves();
        (uint256 reserveIn, uint256 reserveOut) = zeroForOne ? (reserve0, reserve1) : (reserve1, reserve0);

        uint256 inAfterFee = (amountIn * (10_000 - FEE_BPS)) / 10_000;
        return Math.mulDiv(reserveOut, inAfterFee, reserveIn + inAfterFee);
    }

    function slot0() external view returns (uint160, int24, uint16, uint16, uint16, uint8, bool) {
        return (sqrtPriceX96, 0, 0, 0, 0, 0, true);
    }

    function fee() external pure returns (uint24) {
        return 10_000;
    }

    function swap(address recipient, bool zeroForOne, int256 amountSpecified, uint160, bytes calldata data)
        external
        returns (int256 amount0, int256 amount1)
    {
        require(!reverting, "pool: down");
        require(amountSpecified > 0, "pool: exact input only");

        uint256 amountIn = uint256(amountSpecified);
        uint256 amountOut = _amountOut(zeroForOne, amountIn);

        address tokenIn = zeroForOne ? token0 : token1;
        address tokenOut = zeroForOne ? token1 : token0;

        amount0 = zeroForOne ? int256(amountIn) : -int256(amountOut);
        amount1 = zeroForOne ? -int256(amountOut) : int256(amountIn);

        // Real v3 order: pay the recipient first, then ask for payment.
        IERC20(tokenOut).transfer(recipient, amountOut);

        uint256 balanceBefore = IERC20(tokenIn).balanceOf(address(this));
        IUniswapV3SwapCallback(msg.sender).uniswapV3SwapCallback(amount0, amount1, data);
        require(IERC20(tokenIn).balanceOf(address(this)) >= balanceBefore + amountIn, "pool: IIA");
    }
}

/// @dev A destination that cannot be paid. See the note on the tracker's
///      equivalent: in production the cause is Arc's node-level blocklist, which
///      no fork reproduces.
contract RejectingWallet {
    receive() external payable {
        revert("blocked");
    }
}

/// @dev Too expensive for the 30k push, fine for the full-gas pull. Exactly the
///      case the claimable fallback exists for.
contract ExpensiveReceiver {
    uint256 public sink;

    receive() external payable {
        for (uint256 i; i < 300; ++i) {
            sink = sink + i + 1;
        }
    }
}

contract DownTracker {
    function deposit() external payable {
        revert("tracker: down");
    }
}

contract AcceptingTracker {
    uint256 public totalDeposited;

    function deposit() external payable {
        totalDeposited += msg.value;
    }
}

/// @dev The dividend push is the one outbound call in {dispatch} that forwards
///      all gas, because a real deposit costs more than the 30k stipend. That
///      makes it the reentrancy surface worth testing.
contract ReenteringTracker {
    ArgusTaxProcessor public processor;
    bool public tried;
    bool public reentrySucceeded;

    function arm(ArgusTaxProcessor p) external {
        processor = p;
    }

    function deposit() external payable {
        if (tried) return;
        tried = true;
        try processor.dispatch() {
            reentrySucceeded = true;
        } catch {}
    }
}

/// @dev Credits the processor from INSIDE a dispatch. Uses the dividend push
///      because that is the one outbound call in {dispatch} forwarding all gas,
///      which makes the reentrancy deterministic rather than gas-marginal. The
///      creator-wallet push reaches the same bug on a 30k budget - dispatch has
///      warmed all four bucket slots by then - but sits close enough to the limit
///      to make a flaky test.
contract ReentrantDepositTracker {
    ArgusTaxProcessor public processor;
    uint256 public feedBack;
    bool public tried;

    function arm(ArgusTaxProcessor p, uint256 amount) external {
        processor = p;
        feedBack = amount;
    }

    function deposit() external payable {
        if (tried) return;
        tried = true;
        processor.processTax{value: feedBack}();
    }
}

contract ClaimReenterer {
    ArgusTaxProcessor public processor;
    bool public tried;
    bool public reentrySucceeded;
    uint256 public sink;

    function arm(ArgusTaxProcessor p) external {
        processor = p;
    }

    receive() external payable {
        if (tried) return;
        tried = true;
        // Deliberately too expensive for the 30k push, so the amount parks and
        // the test reaches the full-gas {claim} - the only path with enough gas
        // left over to attempt a real reentry.
        for (uint256 i; i < 300; ++i) {
            sink = sink + i + 1;
        }
        // Swallowed rather than bubbled, so the outer claim completes and the
        // test can assert on the state it left behind.
        try processor.claim(address(this)) returns (uint256) {
            reentrySucceeded = true;
        } catch {}
    }
}

// ------------------------------------------------------------------- tests --

contract ArgusTaxProcessorTest is Test {
    ArgusTaxProcessor internal implementation;
    ArgusTaxProcessor internal processor;

    MockTaxToken internal token;
    MockV3Pool internal pool;
    AcceptingTracker internal tracker;

    address internal creator = address(0xC0FFEE);
    address internal treasury = address(0x7EA);

    uint16 internal constant FEE_BPS = 500; // 5%

    /// @dev 1 USDC (1e6 units) buys 1000 tokens (1000e18 units), so the pool
    ///      price in v3 terms is 1e15 token-units per usdc-unit.
    uint256 internal constant TOKENS_PER_USDC6 = 1e15;

    /// @dev Liquidity high enough that a 5% depth budget dwarfs any amount these
    ///      tests burn, so the clamp is a no-op wherever it is not the subject.
    uint128 internal constant DEEP_LIQUIDITY = 1e20;

    function setUp() public {
        vm.etch(ArgusUnits.USDC, address(new MockArcUsdc()).code);

        implementation = new ArgusTaxProcessor();
        token = new MockTaxToken();
        pool = new MockV3Pool();
        tracker = new AcceptingTracker();

        processor = _deploy(address(tracker), creator, treasury, FEE_BPS, 5000, 3000, 2000);
    }

    function _config(address creatorWallet_, uint16 creatorBps, uint16 burnBps, uint16 dividendBps)
        internal
        pure
        returns (TaxConfig memory cfg)
    {
        cfg = TaxConfig({
            buyTaxBps: 500,
            sellTaxBps: 500,
            creatorBps: creatorBps,
            burnBps: burnBps,
            dividendBps: dividendBps,
            creatorWallet: creatorWallet_,
            taxDuration: 0,
            minimumShareBalance: 0
        });
    }

    /// @dev A bare clone. Kept separate from {_deploy} so a test can put
    ///      `vm.expectRevert` immediately before `initialize` - putting it before
    ///      the clone's CREATE instead makes the deployment itself the expected
    ///      revert and the test passes for the wrong reason.
    function _clone() internal returns (ArgusTaxProcessor) {
        return ArgusTaxProcessor(payable(Clones.clone(address(implementation))));
    }

    function _deploy(
        address tracker_,
        address creatorWallet_,
        address treasury_,
        uint16 feeBps,
        uint16 creatorBps,
        uint16 burnBps,
        uint16 dividendBps
    ) internal returns (ArgusTaxProcessor p) {
        p = _clone();
        p.initialize(
            address(token),
            tracker_,
            treasury_,
            feeBps,
            _config(creatorWallet_, creatorBps, burnBps, dividendBps)
        );
    }

    function _pay(uint256 amountNative18) internal {
        vm.deal(address(this), address(this).balance + amountNative18);
        processor.processTax{value: amountNative18}();
    }

    /// @dev Wires the pool up so a swap actually executes: token ordering, a
    ///      quoted price, a fill rate, and inventory to pay out.
    function _graduate(bool usdcIsToken0, uint256 fillNum, uint256 fillDen) internal {
        if (usdcIsToken0) {
            pool.setTokens(ArgusUnits.USDC, address(token));
            pool.setPrice(uint160(Math.sqrt(TOKENS_PER_USDC6 << 192)));
        } else {
            pool.setTokens(address(token), ArgusUnits.USDC);
            // Price is token1/token0, so the inverse when USDC is token1.
            pool.setPrice(uint160(Math.sqrt((1 << 192) / TOKENS_PER_USDC6)));
        }
        pool.setRate((TOKENS_PER_USDC6 * fillNum) / fillDen, 1);
        // Deep enough that the depth cap never binds, so every pre-existing test
        // keeps measuring what it was written to measure. {_graduateThin} is the
        // case where the cap is the point.
        pool.setLiquidity(DEEP_LIQUIDITY);
        token.transfer(address(pool), 500_000_000e18);
        token.setMainPool(address(pool));
    }

    /// @dev A pool shallow enough that the burn bucket is a large fraction of its
    ///      USDC reserve - the configuration in which the unclamped buyback
    ///      deadlocks. Constant-product, so the fill genuinely degrades with size.
    function _graduateThin(uint128 poolLiquidity) internal {
        _graduate(true, 1, 1);
        pool.setLiquidity(poolLiquidity);
        pool.setConstantProduct(true);
    }

    /// @dev The pool's USDC-side virtual reserve, in raw 6dp units.
    function _usdcReserve6() internal view returns (uint256 reserve0) {
        (reserve0,) = pool.reserves();
    }

    /// @dev The depth budget for a given reserve, read from the SHARED constant
    ///      rather than a literal. A hardcoded 500 here would turn a deliberate
    ///      change to the constant into a false alarm, while staying silent on
    ///      the failure that actually matters - this contract no longer tracking
    ///      it, which is what re-introducing a local copy would do.
    function _budget6(uint256 reserve6) internal pure returns (uint256) {
        return (reserve6 * ArgusConstants.MAX_PRICE_IMPACT_BPS) / ArgusConstants.BPS;
    }

    /// Money that has REACHED the creator, whether or not they have claimed it.
    ///
    /// `dispatch()` parks the creator's slice in `claimable` instead of pushing
    /// it, so `creator.balance` alone no longer answers "was the creator paid".
    /// Split arithmetic is what most of these tests are actually asserting, and
    /// that arithmetic is identical either way - so those assertions read this
    /// and stay honest about the amount without caring which side of the claim
    /// it sits on. Tests that are specifically about the PARKING or the CLAIM
    /// assert on `claimable` and `balance` separately, on purpose.
    function _creatorHolding() internal view returns (uint256) {
        return creator.balance + processor.claimable(creator);
    }

    /// The four buckets ONLY, with parked money excluded.
    ///
    /// `_tracked()` counts `totalClaimable` too, which is what makes it the
    /// right measure of "the processor owes nothing". It is the WRONG measure of
    /// "dispatch did its work", now that a successful dispatch deliberately
    /// leaves the creator's slice parked. Tests asserting the second thing use
    /// this.
    function _bucketsSum() internal view returns (uint256) {
        (uint256 c, uint256 b, uint256 d, uint256 t) = processor.buckets();
        return c + b + d + t;
    }

    /// {_creatorHolding} against a processor other than the shared `processor`.
    /// Several tests deploy their own; reading the shared one there reports zero
    /// forever and passes an assertion that proves nothing.
    function _creatorHoldingOf(ArgusTaxProcessor p) internal view returns (uint256) {
        return creator.balance + p.claimable(creator);
    }

    function _tracked() internal view returns (uint256) {
        return _trackedOf(processor);
    }

    function _trackedOf(ArgusTaxProcessor p) internal view returns (uint256) {
        (uint256 c, uint256 b, uint256 d, uint256 t) = p.buckets();
        return c + b + d + t + p.totalClaimable();
    }

    // ------------------------------------------------------------ lifecycle --

    function test_Initialize_StoresConfig() public view {
        assertEq(processor.token(), address(token));
        assertEq(processor.dividendTracker(), address(tracker));
        assertEq(processor.creatorWallet(), creator);
        assertEq(processor.treasury(), treasury);
        assertEq(processor.argusFeeBps(), FEE_BPS);
        assertEq(processor.creatorBps(), 5000);
        assertEq(processor.burnBps(), 3000);
        assertEq(processor.dividendBps(), 2000);
    }

    function test_Initialize_RevertsOnReuse() public {
        vm.expectRevert(ArgusErrors.AlreadyInitialized.selector);
        processor.initialize(
            address(token), address(tracker), treasury, FEE_BPS, _config(creator, 5000, 3000, 2000)
        );
    }

    function test_Initialize_RevertsWhenAllocationDoesNotSum() public {
        ArgusTaxProcessor p = _clone();
        vm.expectRevert(ArgusErrors.AllocationMustSumTo10000.selector);
        p.initialize(address(token), address(tracker), treasury, FEE_BPS, _config(creator, 5000, 3000, 1999));
    }

    function test_Initialize_RevertsWithoutACreatorWallet() public {
        ArgusTaxProcessor p = _clone();
        vm.expectRevert(ArgusErrors.CreatorWalletRequired.selector);
        p.initialize(
            address(token), address(tracker), treasury, FEE_BPS, _config(address(0), 5000, 3000, 2000)
        );
    }

    function test_Initialize_AllowsZeroCreatorWalletWhenCreatorBpsIsZero() public {
        ArgusTaxProcessor p = _deploy(address(tracker), address(0), treasury, FEE_BPS, 0, 5000, 5000);
        assertEq(p.creatorWallet(), address(0));
    }

    function test_Initialize_RejectsAnAbsurdProtocolFee() public {
        ArgusTaxProcessor p = _clone();
        vm.expectRevert(ArgusTaxProcessor.FeeTooHigh.selector);
        p.initialize(address(token), address(tracker), treasury, 1001, _config(creator, 5000, 3000, 2000));
    }

    function test_Initialize_RevertsOnZeroAddress() public {
        ArgusTaxProcessor p = _clone();
        vm.expectRevert(ArgusErrors.ZeroAddress.selector);
        p.initialize(
            address(token), address(tracker), address(0), FEE_BPS, _config(creator, 5000, 3000, 2000)
        );
    }

    // --------------------------------------------------------------- intake --

    function test_Intake_SkimsTheFeeOffTheTopThenSplits() public {
        _pay(1_000 ether);

        // 5% fee = 50; the remaining 950 splits 50/30/20.
        (uint256 c, uint256 b, uint256 d, uint256 t) = processor.buckets();
        assertEq(t, 50 ether, "treasury");
        assertEq(c, 475 ether, "creator");
        assertEq(b, 285 ether, "burn");
        assertEq(d, 190 ether, "dividend");
        assertEq(processor.totalReceivedNative18(), 1_000 ether);
    }

    function test_Intake_BondingCurveEntryPointSplitsIdentically() public {
        vm.deal(address(this), 1_000 ether);
        processor.processBondingCurveTax{value: 1_000 ether}();

        (uint256 c, uint256 b, uint256 d, uint256 t) = processor.buckets();
        assertEq(c, 475 ether);
        assertEq(b, 285 ether);
        assertEq(d, 190 ether);
        assertEq(t, 50 ether);
    }

    function test_Intake_ZeroValueIsANoOp() public {
        processor.processTax{value: 0}();
        assertEq(processor.totalReceivedNative18(), 0);
        assertEq(_tracked(), 0);
    }

    function test_Intake_ZeroBpsBucketStaysExactlyZero() public {
        // Rounding dust must not leak into an allocation the creator set to 0.
        ArgusTaxProcessor p = _deploy(address(tracker), creator, treasury, FEE_BPS, 10000, 0, 0);
        vm.deal(address(this), 7);
        p.processTax{value: 7}();

        (uint256 c, uint256 b, uint256 d,) = p.buckets();
        assertEq(b, 0);
        assertEq(d, 0);
        assertGt(c, 0);
    }

    /// @notice The token's `swapBack()` forwards its entire balance into
    ///         {processTax} unconditionally, so this path is the tax pot's ONLY
    ///         exit. A revert here seals it permanently - there is no owner
    ///         function to unstick it.
    /// @dev Fuzzed to uint128 (3.4e20 USDC, orders of magnitude past any real
    ///      balance) against the most extreme legal config: the maximum protocol
    ///      fee and an allocation entirely in one bucket, which is where the
    ///      truncation remainder is largest.
    function testFuzz_ProcessTax_CannotRevertAtAnyAmountOrConfig(uint128 amount, bool extreme) public {
        ArgusTaxProcessor p = extreme
            ? _deploy(address(tracker), creator, treasury, 1000, 10000, 0, 0)
            : _deploy(address(tracker), creator, treasury, FEE_BPS, 5000, 3000, 2000);

        vm.deal(address(this), amount);
        p.processTax{value: amount}();

        assertEq(p.totalReceivedNative18(), amount);
        assertEq(address(p).balance, amount);
    }

    /// @dev The same guarantee for a clone the factory never initialized: every
    ///      rate reads 0, so everything lands in the treasury bucket. Still no
    ///      revert - an `initialized` guard on this path would be the seal.
    function test_ProcessTax_DoesNotRevertOnAnUninitializedClone() public {
        ArgusTaxProcessor bare = _clone();
        vm.deal(address(this), 1 ether);
        bare.processTax{value: 1 ether}();
        assertEq(bare.totalReceivedNative18(), 1 ether);
    }

    function testFuzz_Intake_BucketsAlwaysSumToWhatArrived(uint96[6] calldata amounts) public {
        uint256 total;
        for (uint256 i; i < 6; ++i) {
            _pay(uint256(amounts[i]));
            total += uint256(amounts[i]);
        }
        assertEq(processor.totalReceivedNative18(), total);
        assertEq(_tracked(), total, "buckets lost or invented value");
        assertEq(address(processor).balance, total);
    }

    // ------------------------------------------------------------- dispatch --

    /// @notice Empty buckets are a no-op, not a revert. The token's `swapBack()`
    ///         dispatches at the end of every swap-back, so by the time a keeper
    ///         calls `dispatch()` on its own loop the buckets are usually already
    ///         drained - and a permissionless entry point whose commonest call
    ///         reverts is not safe to call blind.
    function test_Dispatch_OnEmptyBucketsIsANoOpNotARevert() public {
        processor.dispatch(); // must not revert
        assertEq(_tracked(), 0);
        assertEq(address(processor).balance, 0);
    }

    /// @dev The scenario that made this matter: something drains the buckets,
    ///      then a keeper dispatches blind.
    function test_Dispatch_ImmediatelyAfterADrainIsSafe() public {
        _graduate(true, 1, 1);
        _pay(1_000 ether);

        processor.dispatch(); // drains everything
        assertEq(_bucketsSum(), 0, "premise: first dispatch drained the buckets");

        // The keeper's next poll. Used to revert; must not.
        processor.dispatch();
        vm.prank(address(0xDEADBEEF));
        processor.dispatch();

        assertEq(_creatorHolding(), 475 ether, "a no-op must not pay twice");
        assertEq(treasury.balance, 50 ether);
    }

    /// @dev An empty call emits nothing, so an indexer does not record dispatches
    ///      that moved no money.
    ///
    ///      The positive control is not decoration. `assertEq(logs.length, 0)` is
    ///      an ABSENCE assertion, and absence assertions pass for free when the
    ///      instrument is broken - a recorder that was never armed, or a call
    ///      that never ran, reads exactly like a call that correctly emitted
    ///      nothing. Three separate bugs on this project today had that shape, so
    ///      prove the recorder can see an event before trusting it not to.
    function test_Dispatch_EmptyCallEmitsNoEvent() public {
        _graduate(true, 1, 1);
        _pay(1_000 ether);

        // Control: a dispatch that DOES move money must be visible to the
        // recorder. If this ever reads 0 the assertion below means nothing.
        vm.recordLogs();
        processor.dispatch();
        assertGt(vm.getRecordedLogs().length, 0, "recorder is blind; the null reading below is vacuous");
        assertEq(_bucketsSum(), 0, "control must leave the buckets empty");

        // The real assertion, now that the instrument is known to work.
        vm.recordLogs();
        processor.dispatch();
        assertEq(vm.getRecordedLogs().length, 0, "empty dispatch emitted an event");
    }

    function test_Dispatch_PaysEveryDestination() public {
        _graduate(true, 1, 1);
        _pay(1_000 ether);

        processor.dispatch();

        // Parked, not pushed - that IS the creator payout now, and the test says
        // so explicitly rather than hiding it behind the holding helper. Every
        // other destination is still paid by a push in this same call.
        assertEq(processor.claimable(creator), 475 ether, "the creator's slice parks");
        assertEq(creator.balance, 0, "and is deliberately NOT pushed");
        assertEq(treasury.balance, 50 ether);
        assertEq(tracker.totalDeposited(), 190 ether);
        assertEq(token.balanceOf(ArgusConstants.DEAD), 285 ether * TOKENS_PER_USDC6 / 1e12);

        // The processor still holds exactly the parked amount and not a wei
        // more: `_tracked()` counts `totalClaimable`, so the contract's balance
        // and its accounting agree while the creator has not claimed yet.
        assertEq(_tracked(), 475 ether);
        assertEq(address(processor).balance, 475 ether);

        // And claiming empties it, which is the other half of the invariant the
        // old `assertEq(_tracked(), 0)` was protecting.
        assertEq(processor.claim(creator), 475 ether);
        assertEq(creator.balance, 475 ether);
        assertEq(_tracked(), 0);
        assertEq(address(processor).balance, 0);
    }

    function test_Dispatch_IsPermissionless() public {
        _pay(1_000 ether);
        vm.prank(address(0xDEADBEEF));
        processor.dispatch();
        assertEq(_creatorHolding(), 475 ether);
    }

    /// @dev RENAMED IN SPIRIT: there is no longer a creator push that can fail,
    ///      so a creator wallet that rejects native is no longer a failure case
    ///      at dispatch time at all - it accrues exactly like any other. The
    ///      rejection only surfaces later, at {claim}, which
    ///      {test_Claim_RevertsWhenTheRecipientStillCannotBePaid} covers.
    ///
    ///      That is a real improvement worth pinning: under the old push, a
    ///      creator whose wallet could not receive generated a PayoutParked
    ///      soft-failure on every single dispatch. Now their income is simply
    ///      normal until they come to collect it.
    function test_Dispatch_CreatorFailureParksAndTheRestStillGoOut() public {
        RejectingWallet blocked = new RejectingWallet();
        ArgusTaxProcessor p = _deploy(address(tracker), address(blocked), treasury, FEE_BPS, 5000, 3000, 2000);

        vm.deal(address(this), 1_000 ether);
        p.processTax{value: 1_000 ether}();

        // The HAPPY-PATH event, not the failure one - even though this wallet
        // genuinely cannot receive. Nothing was attempted, so nothing failed.
        vm.expectEmit(true, false, false, true, address(p));
        emit IArgusTaxProcessor.CreatorFeeAccrued(address(blocked), 475 ether, 475 ether);
        p.dispatch();

        assertEq(p.claimable(address(blocked)), 475 ether);
        assertEq(p.totalClaimable(), 475 ether);
        // The other three were untouched by the failure.
        assertEq(treasury.balance, 50 ether);
        assertEq(tracker.totalDeposited(), 190 ether);
        assertEq(p.burnBucket(), 285 ether); // pre-graduation, retained
    }

    function test_Dispatch_EveryDestinationFailingStillDoesNotRevert() public {
        RejectingWallet blockedCreator = new RejectingWallet();
        RejectingWallet blockedTreasury = new RejectingWallet();
        DownTracker deadTracker = new DownTracker();

        ArgusTaxProcessor p = _deploy(
            address(deadTracker), address(blockedCreator), address(blockedTreasury), FEE_BPS, 5000, 3000, 2000
        );

        vm.deal(address(this), 1_000 ether);
        p.processTax{value: 1_000 ether}();

        p.dispatch(); // must not revert

        assertEq(p.claimable(address(blockedCreator)), 475 ether);
        assertEq(p.claimable(address(blockedTreasury)), 50 ether);
        assertEq(p.dividendBucket(), 190 ether, "dividends retried, not parked");
        assertEq(p.burnBucket(), 285 ether, "burn retried, not parked");

        // Nothing left, nothing lost.
        assertEq(address(p).balance, 1_000 ether);
        assertEq(
            p.creatorBucket() + p.burnBucket() + p.dividendBucket() + p.treasuryBucket() + p.totalClaimable(),
            1_000 ether
        );
    }

    function test_Dispatch_RetriesTheDividendPushOnTheNextCall() public {
        DownTracker deadTracker = new DownTracker();
        ArgusTaxProcessor p = _deploy(address(deadTracker), creator, treasury, FEE_BPS, 5000, 3000, 2000);

        vm.deal(address(this), 1_000 ether);
        p.processTax{value: 1_000 ether}();
        p.dispatch();
        assertEq(p.dividendBucket(), 190 ether);

        // Swap in a tracker that works, exactly as a redeploy would.
        AcceptingTracker good = new AcceptingTracker();
        vm.etch(address(deadTracker), address(good).code);

        p.dispatch();
        assertEq(p.dividendBucket(), 0);
        assertEq(address(deadTracker).balance, 190 ether);
    }

    function test_Dispatch_ReentrancyFromTheDividendPushIsBlocked() public {
        ReenteringTracker hostile = new ReenteringTracker();
        ArgusTaxProcessor p = _deploy(address(hostile), creator, treasury, FEE_BPS, 5000, 3000, 2000);
        hostile.arm(p);

        vm.deal(address(this), 1_000 ether);
        p.processTax{value: 1_000 ether}();

        p.dispatch();

        assertTrue(hostile.tried(), "the reentrant dispatch was never attempted");
        assertFalse(hostile.reentrySucceeded());
        // The nested dispatch never ran, so nothing was paid twice. Read off `p`,
        // not the shared `processor`: this test deploys its own, and the shared
        // one would report zero here whether the guard held or not.
        assertEq(_creatorHoldingOf(p), 475 ether);
        assertEq(treasury.balance, 50 ether);
        assertEq(address(hostile).balance, 190 ether);
        // Burn (285, retained because the pool has not graduated) PLUS the
        // creator's parked 475. Both are money the processor is holding rather
        // than money it failed to move: the burn is waiting on graduation, the
        // creator's slice is waiting on them.
        assertEq(address(p).balance, 285 ether + 475 ether);
    }

    /// @notice A credit that lands mid-dispatch must be DEFERRED to the next
    ///         dispatch, never destroyed.
    /// @dev {processTax} is deliberately not `nonReentrant` (a guard there would
    ///      seal the token's tax pot), so a credit can arrive after dispatch has
    ///      snapshotted the buckets. Zeroing a bucket with `= 0` after that point
    ///      silently deletes whatever arrived in it; debiting the snapshot leaves
    ///      it for next time.
    function test_Dispatch_CreditArrivingMidDispatchIsDeferredNotDestroyed() public {
        ReentrantDepositTracker hostile = new ReentrantDepositTracker();
        ArgusTaxProcessor p = _deploy(address(hostile), creator, treasury, FEE_BPS, 5000, 3000, 2000);
        hostile.arm(p, 100 ether);

        vm.deal(address(this), 1_000 ether);
        p.processTax{value: 1_000 ether}();

        p.dispatch();

        // The 100 that came back in split 5% fee / 50-30-20 exactly as any other
        // inflow: 5 treasury, 47.5 creator, 28.5 burn, 19 dividend.
        assertEq(p.creatorBucket(), 47.5 ether, "creator credit destroyed");
        assertEq(p.dividendBucket(), 19 ether, "dividend credit destroyed");
        assertEq(p.treasuryBucket(), 5 ether, "treasury credit destroyed");
        // Burn is retained pre-graduation, so it carries the snapshot too.
        assertEq(p.burnBucket(), 285 ether + 28.5 ether, "burn credit destroyed");

        assertEq(p.totalReceivedNative18(), 1_100 ether);
        assertEq(_trackedOf(p), address(p).balance, "value destroyed mid-dispatch");
    }

    // ---------------------------------------------------------------- claim --

    /// @dev The push forwards 30k and the pull forwards everything, so a wallet
    ///      too expensive for one still gets paid by the other.
    function test_Claim_ParkedThenClaimedByAnExpensiveWallet() public {
        ExpensiveReceiver wallet = new ExpensiveReceiver();
        ArgusTaxProcessor p = _deploy(address(tracker), address(wallet), treasury, FEE_BPS, 5000, 3000, 2000);

        vm.deal(address(this), 1_000 ether);
        p.processTax{value: 1_000 ether}();
        p.dispatch();

        assertEq(p.claimable(address(wallet)), 475 ether);

        // Permissionless: a stranger pays the gas, the wallet gets the money.
        vm.prank(address(0xBEEF));
        assertEq(p.claim(address(wallet)), 475 ether);

        assertEq(address(wallet).balance, 475 ether);
        assertEq(p.claimable(address(wallet)), 0);
        assertEq(p.totalClaimable(), 0);
    }

    // ------------------------------------------------- claim-based creator --
    //
    // The creator's slice parks instead of pushing. These cover what that
    // change introduces and nothing else already asserts: that waiting is free,
    // that waiting cannot hurt anybody else, and that the wait ends correctly.

    /// @notice A creator who never claims must not stall a single other payout.
    ///
    /// @dev The failure this rules out is the one that would matter in
    ///      production: parked money is money the contract still holds, so if
    ///      holding it interfered with the buckets, one absent creator would
    ///      stop the treasury, the dividends and the burn for everybody. It does
    ///      not, and this is the proof rather than the claim.
    function test_ParkedCreator_DoesNotStallAnyOtherDestination() public {
        _graduate(true, 1, 1);
        _pay(1_000 ether);
        processor.dispatch();

        assertEq(processor.claimable(creator), 475 ether, "premise: the creator's slice is parked");
        assertEq(creator.balance, 0, "premise: and unclaimed");

        // Everything else went out in that same dispatch, with the creator's
        // money still sitting in the contract.
        assertEq(treasury.balance, 50 ether);
        assertEq(tracker.totalDeposited(), 190 ether);

        // And a second cycle behaves identically - the parked balance is not a
        // blockage that builds up.
        _pay(1_000 ether);
        processor.dispatch();
        assertEq(treasury.balance, 100 ether, "the treasury stalled behind an unclaimed creator");
        assertEq(tracker.totalDeposited(), 380 ether, "dividends stalled behind an unclaimed creator");
    }

    /// @notice A month of sweeps accrues into ONE claimable balance.
    ///
    /// @dev This is the behaviour the claim card is sold on - "you have $X
    ///      waiting" across however many sweeps happened while nobody was
    ///      looking. If each dispatch overwrote rather than added, a creator
    ///      would silently receive only the last sweep and the rest would be
    ///      unreachable. `+=` is easy to write as `=` and the difference is
    ///      invisible until somebody is owed a month.
    function test_ParkedCreator_AccruesAcrossManyDispatches() public {
        _graduate(true, 1, 1);
        for (uint256 i; i < 5; ++i) {
            _pay(1_000 ether);
            processor.dispatch();
        }

        assertEq(processor.claimable(creator), 5 * 475 ether, "sweeps did not accumulate");
        assertEq(processor.totalClaimable(), 5 * 475 ether);

        // One transaction collects the lot.
        assertEq(processor.claim(creator), 5 * 475 ether);
        assertEq(creator.balance, 5 * 475 ether);
        assertEq(processor.claimable(creator), 0);
        assertEq(_tracked(), 0, "the processor still owes something after a full claim");
    }

    /// @notice Claiming twice takes the money once.
    function test_ParkedCreator_CannotClaimTheSameBalanceTwice() public {
        _graduate(true, 1, 1);
        _pay(1_000 ether);
        processor.dispatch();

        processor.claim(creator);
        assertEq(creator.balance, 475 ether);

        vm.expectRevert(ArgusTaxProcessor.NothingToClaim.selector);
        processor.claim(creator);
        assertEq(creator.balance, 475 ether, "a second claim moved money");
    }

    /// @notice Anyone may push the creator's claim through, and it can only ever
    ///         land on the creator.
    ///
    /// @dev Permissionless matters here: it lets the site, a keeper, or a
    ///      friendly bot deliver a creator's fees without holding their key, and
    ///      the destination is the mapping key rather than the caller, so a
    ///      stranger calling it is doing the creator a favour and cannot do
    ///      anything else.
    function test_ParkedCreator_ClaimIsPermissionlessButPaysOnlyTheOwner() public {
        _graduate(true, 1, 1);
        _pay(1_000 ether);
        processor.dispatch();

        address stranger = address(0xBEEF01);
        uint256 strangerBefore = stranger.balance;

        vm.prank(stranger);
        processor.claim(creator);

        assertEq(creator.balance, 475 ether, "the creator was not paid");
        assertEq(stranger.balance, strangerBefore, "the caller took the money");
    }

    /// @notice A creator cannot redirect their parked fees INTO the processor.
    ///
    /// @dev Found by audit, and it is a real destruction path rather than a
    ///      theoretical one. `receive()` is an empty payable that accepts stray
    ///      native on purpose, so the transfer SUCCEEDS: `claimable` is zeroed,
    ///      `totalClaimable` is decremented, and the value lands in the gap
    ///      {untrackedNative18} reports - inside a contract with no owner, no
    ///      sweep, and no way back. The call returns success while permanently
    ///      destroying the caller's own money.
    ///
    ///      It only became reachable-in-practice when the creator's slice
    ///      started parking: before that, `claimable` was an
    ///      almost-never-populated failure path.
    function test_ClaimTo_CannotSendParkedFundsIntoTheProcessorItself() public {
        _graduate(true, 1, 1);
        _pay(1_000 ether);
        processor.dispatch();
        assertEq(processor.claimable(creator), 475 ether, "premise: the creator has a parked balance");

        vm.prank(creator);
        vm.expectRevert(ArgusErrors.ZeroAddress.selector);
        processor.claimTo(address(processor));

        // Nothing moved and nothing was forgotten.
        assertEq(processor.claimable(creator), 475 ether, "the parked balance was consumed");
        assertEq(processor.totalClaimable(), 475 ether, "the books drifted");
        assertEq(processor.untrackedNative18(), 0, "value fell out of the accounting");

        // And the legitimate redirect still works.
        address nominee = address(0xA11CE);
        vm.prank(creator);
        assertEq(processor.claimTo(nominee), 475 ether);
        assertEq(nominee.balance, 475 ether);
        assertEq(processor.untrackedNative18(), 0);
    }

    function test_Claim_RevertsWhenNothingIsParked() public {
        vm.expectRevert(ArgusTaxProcessor.NothingToClaim.selector);
        processor.claim(creator);
    }

    function test_Claim_RevertsWhenTheRecipientStillCannotBePaid() public {
        RejectingWallet blocked = new RejectingWallet();
        ArgusTaxProcessor p = _deploy(address(tracker), address(blocked), treasury, FEE_BPS, 5000, 3000, 2000);

        vm.deal(address(this), 1_000 ether);
        p.processTax{value: 1_000 ether}();
        p.dispatch();

        vm.expectRevert(ArgusTaxProcessor.PayoutFailed.selector);
        p.claim(address(blocked));
        // Still owed: the failed pull rolled back rather than consuming it.
        assertEq(p.claimable(address(blocked)), 475 ether);
    }

    /// @dev {claim} forwards ALL gas, which is the one place in this contract a
    ///      recipient has room to re-enter.
    function test_Claim_ReentrancyIsBlocked() public {
        ClaimReenterer attacker = new ClaimReenterer();
        ArgusTaxProcessor p = _deploy(address(tracker), address(attacker), treasury, FEE_BPS, 5000, 3000, 2000);
        attacker.arm(p);

        vm.deal(address(this), 1_000 ether);
        p.processTax{value: 1_000 ether}();
        p.dispatch(); // the 30k push is too little for the reenterer: parks

        assertEq(p.claimable(address(attacker)), 475 ether);

        assertEq(p.claim(address(attacker)), 475 ether);

        assertTrue(attacker.tried(), "the reentrant call was never attempted");
        assertFalse(attacker.reentrySucceeded());
        // Paid exactly once: the balance was zeroed before the send, so even
        // without the guard there would have been nothing to take a second time.
        assertEq(address(attacker).balance, 475 ether);
        assertEq(p.claimable(address(attacker)), 0);
        assertEq(p.totalClaimable(), 0);
    }

    // ------------------------------------------------ blocklist recovery --

    /// @notice Audit item 5. `creatorWallet` is fixed forever with no setter,
    ///         which is correct - but a blocklisted one makes the push park and
    ///         the parked claim revert, and the money is then gone for good.
    /// @dev The fix must NOT be a `setCreatorWallet`: that is the owner power
    ///      over the fee stream section 10 forbids. Only the destination itself
    ///      can move its own already-parked funds.
    function test_ClaimTo_RescuesAParkedPayoutForABlocklistedDestination() public {
        RejectingWallet blocked = new RejectingWallet();
        ArgusTaxProcessor p = _deploy(address(tracker), address(blocked), treasury, FEE_BPS, 5000, 3000, 2000);

        vm.deal(address(this), 1_000 ether);
        p.processTax{value: 1_000 ether}();
        p.dispatch();

        // Parked, and the ordinary pull cannot land it either.
        assertEq(p.claimable(address(blocked)), 475 ether);
        vm.expectRevert(ArgusTaxProcessor.PayoutFailed.selector);
        p.claim(address(blocked));

        // The destination signs for itself and nominates a reachable address.
        vm.prank(address(blocked));
        assertEq(p.claimTo(creator), 475 ether);

        assertEq(_creatorHolding(), 475 ether);
        assertEq(p.claimable(address(blocked)), 0);
        assertEq(p.totalClaimable(), 0);
    }

    /// @dev The immutability promise survives: this moves value already parked,
    ///      never where the next dispatch sends money.
    function test_ClaimTo_DoesNotChangeWhereFutureTaxIsSent() public {
        RejectingWallet blocked = new RejectingWallet();
        ArgusTaxProcessor p = _deploy(address(tracker), address(blocked), treasury, FEE_BPS, 5000, 3000, 2000);

        vm.deal(address(this), 2_000 ether);
        p.processTax{value: 1_000 ether}();
        p.dispatch();
        vm.prank(address(blocked));
        p.claimTo(creator);

        // Next round still targets the original wallet and still parks there.
        p.processTax{value: 1_000 ether}();
        p.dispatch();

        assertEq(p.creatorWallet(), address(blocked), "the wallet moved");
        assertEq(p.claimable(address(blocked)), 475 ether, "future tax was redirected");
        assertEq(_creatorHolding(), 475 ether, "nominee received future tax");
    }

    function test_ClaimTo_CannotTouchAnotherAccountsParkedFunds() public {
        RejectingWallet blockedCreator = new RejectingWallet();
        RejectingWallet blockedTreasury = new RejectingWallet();
        ArgusTaxProcessor p = _deploy(
            address(tracker), address(blockedCreator), address(blockedTreasury), FEE_BPS, 5000, 3000, 2000
        );

        vm.deal(address(this), 1_000 ether);
        p.processTax{value: 1_000 ether}();
        p.dispatch();

        vm.prank(address(blockedCreator));
        p.claimTo(creator);

        // The treasury's parked cut is untouched.
        assertEq(p.claimable(address(blockedTreasury)), 50 ether);
        assertEq(_creatorHolding(), 475 ether);
    }

    function test_ClaimTo_RevertsWithNothingParked() public {
        vm.prank(creator);
        vm.expectRevert(ArgusTaxProcessor.NothingToClaim.selector);
        processor.claimTo(treasury);
    }

    function test_ClaimTo_RevertsOnTheZeroDestination() public {
        RejectingWallet blocked = new RejectingWallet();
        ArgusTaxProcessor p = _deploy(address(tracker), address(blocked), treasury, FEE_BPS, 5000, 3000, 2000);
        vm.deal(address(this), 1_000 ether);
        p.processTax{value: 1_000 ether}();
        p.dispatch();

        vm.prank(address(blocked));
        vm.expectRevert(ArgusErrors.ZeroAddress.selector);
        p.claimTo(address(0));
    }

    // ----------------------------------------------------------------- burn --

    function test_Burn_BuysAndSendsStraightToDead() public {
        _graduate(true, 1, 1);
        _pay(1_000 ether);

        uint256 expectedTokens = (285 ether / 1e12) * TOKENS_PER_USDC6;

        processor.dispatch();

        assertEq(token.balanceOf(ArgusConstants.DEAD), expectedTokens);
        assertEq(processor.burnBucket(), 0);
        assertEq(address(pool).balance, 285 ether, "the pool was paid in native");
    }

    function test_Burn_WorksWithUsdcAsToken1() public {
        _graduate(false, 1, 1);
        _pay(1_000 ether);

        processor.dispatch();

        assertEq(token.balanceOf(ArgusConstants.DEAD), (285 ether / 1e12) * TOKENS_PER_USDC6);
        assertEq(processor.burnBucket(), 0);
    }

    function test_Burn_PreGraduationIsRetainedNotReverted() public {
        _pay(1_000 ether);

        processor.dispatch(); // no pool yet

        assertEq(processor.burnBucket(), 285 ether);
        assertEq(_creatorHolding(), 475 ether, "the other buckets still went out");

        // And it is spent by the first dispatch after graduation.
        _graduate(true, 1, 1);
        processor.dispatch();
        assertEq(processor.burnBucket(), 0);
        assertGt(token.balanceOf(ArgusConstants.DEAD), 0);
    }

    function test_Burn_ExecuteBurnIsSelfOnly() public {
        vm.expectRevert(ArgusTaxProcessor.OnlySelf.selector);
        processor.executeBurn(1 ether, 0);
    }

    function test_Burn_PortalPathIsAnExplicitStub() public {
        vm.prank(address(processor));
        vm.expectRevert(ArgusTaxProcessor.NotImplemented.selector);
        processor.executeBurn(1 ether, 0);
    }

    /// @dev A sandwich that halves the fill must not drain the burn pot; the bot
    ///      retries later.
    function test_Burn_SlippageFloorRejectsASandwichedFill() public {
        _graduate(true, 1, 2); // 50% of the quoted price
        _pay(1_000 ether);

        processor.dispatch();

        assertEq(token.balanceOf(ArgusConstants.DEAD), 0);
        assertEq(processor.burnBucket(), 285 ether, "burn pot retained for a retry");
        assertEq(_creatorHolding(), 475 ether, "and the rest still dispatched");
    }

    function test_Burn_AcceptsAFillJustInsideTheFloor() public {
        _graduate(true, 90, 100); // 90% > the 85% floor
        _pay(1_000 ether);

        processor.dispatch();
        assertGt(token.balanceOf(ArgusConstants.DEAD), 0);
        assertEq(processor.burnBucket(), 0);
    }

    /// @dev The 6-decimal ERC-20 view cannot represent anything below 1e12, so
    ///      the remainder has to stay on the books rather than be assumed away.
    function test_Burn_RetainsTheSub1e12Remainder() public {
        _graduate(true, 1, 1);

        // Sized so the burn bucket lands at 3e12 + 7 wei.
        ArgusTaxProcessor p = _deploy(address(tracker), creator, treasury, 0, 0, 10000, 0);
        vm.deal(address(this), 3e12 + 7);
        p.processTax{value: 3e12 + 7}();
        assertEq(p.burnBucket(), 3e12 + 7);

        p.dispatch();

        assertEq(p.burnBucket(), 7, "dust retained, not spent and not lost");
        assertEq(token.balanceOf(ArgusConstants.DEAD), 3 * TOKENS_PER_USDC6);
        assertEq(address(p).balance, 7);
    }

    function test_Burn_AmountTooSmallToSwapIsRetained() public {
        _graduate(true, 1, 1);

        ArgusTaxProcessor p = _deploy(address(tracker), creator, treasury, 0, 0, 10000, 0);
        vm.deal(address(this), 999);
        p.processTax{value: 999}();

        p.dispatch();
        assertEq(p.burnBucket(), 999);
    }

    function test_Burn_APoolThatRevertsDoesNotTakeDispatchDown() public {
        _graduate(true, 1, 1);
        pool.setReverting(true);
        _pay(1_000 ether);

        processor.dispatch();

        assertEq(processor.burnBucket(), 285 ether);
        assertEq(_creatorHolding(), 475 ether);
        assertEq(treasury.balance, 50 ether);
    }

    // ------------------------------------------------- burn: the depth clamp --

    /// @notice The deadlock regression. A burn bucket larger than the pool can
    ///         absorb must be spent in slices, not refused forever.
    /// @dev Configuration: L = 1e16 at this price gives a USDC-side virtual
    ///      reserve of ~316 USDC, against a 285 USDC bucket. Unclamped that is
    ///      d = 0.90, so realised/spot = 0.99/1.89 = 0.52 - far under the 85%
    ///      floor. Every burn would revert, dispatch would restore the bucket in
    ///      full, and the bucket would keep absorbing burnBps of every later
    ///      inflow with no way out and no owner lever. The clamp holds d at 5%
    ///      (0.99/1.0495 = 0.943) so the swap lands and the pot drains over
    ///      several dispatches.
    function test_Burn_ThinPoolIsSpentInSlicesInsteadOfDeadlocking() public {
        _graduateThin(1e16);
        _pay(1_000 ether);

        uint256 reserve6 = _usdcReserve6();
        assertGt(285 ether / 1e12, reserve6 / 6, "fixture must be past the deadlock threshold");

        uint256 bucketBefore = processor.burnBucket();
        processor.dispatch();

        assertGt(token.balanceOf(ArgusConstants.DEAD), 0, "the burn did not happen at all");
        assertLt(processor.burnBucket(), bucketBefore, "no progress: this is the deadlock");

        // Spent the depth budget, not the whole bucket.
        uint256 spent = bucketBefore - processor.burnBucket();
        assertApproxEqRel(spent, _budget6(reserve6) * 1e12, 1e15, "not the shared impact budget");
    }

    /// @dev Absorbing states are about the LIMIT, so one successful burn is not
    ///      the property. Every dispatch must keep reducing the bucket.
    function test_Burn_ThinPoolKeepsMakingProgressEveryDispatch() public {
        _graduateThin(1e16);
        _pay(1_000 ether);

        uint256 previous = type(uint256).max;
        for (uint256 i; i < 5; ++i) {
            uint256 before = processor.burnBucket();
            assertLt(before, previous, "bucket stopped shrinking");
            previous = before;
            processor.dispatch();
        }
        assertLt(processor.burnBucket(), 285 ether);
    }

    /// @notice The drift detector. Both token orderings must cap at the shared
    ///         budget applied to the reserve of the token GOING IN - which for
    ///         this contract is always USDC, and for the token's `_safeSellCap`
    ///         is always the ark token.
    /// @dev The rule is one rule: `d = x / the virtual reserve of the input
    ///      token`. Keying the branch on the wrong leg is the mistake this pins,
    ///      and it is invisible in one ordering because the two branches only
    ///      disagree when the pair is sorted the other way round. Reading the
    ///      budget from {ArgusConstants} rather than a literal is what makes this
    ///      fail if anyone re-introduces a local copy of the constant.
    function test_Burn_CapKeysOffTheInputTokenReserveInBothOrderings() public {
        // USDC as token0: its virtual reserve is L/sqrtP.
        _graduateThin(1e16);
        _pay(1_000 ether);
        (uint256 reserve0,) = pool.reserves();

        uint256 before = processor.burnBucket();
        processor.dispatch();
        uint256 spentWhenToken0 = before - processor.burnBucket();
        assertApproxEqRel(spentWhenToken0, _budget6(reserve0) * 1e12, 1e15, "token0 branch");

        // Same pool depth, opposite ordering: USDC as token1, reserve L*sqrtP.
        setUp();
        _graduate(false, 1, 1);
        pool.setLiquidity(1e16);
        pool.setConstantProduct(true);
        _pay(1_000 ether);
        (, uint256 reserve1) = pool.reserves();

        before = processor.burnBucket();
        processor.dispatch();
        uint256 spentWhenToken1 = before - processor.burnBucket();
        assertApproxEqRel(spentWhenToken1, _budget6(reserve1) * 1e12, 1e15, "token1 branch");

        // Both landed on the budget for their own side, so neither branch is
        // reading the ark token's reserve by mistake.
        assertGt(spentWhenToken0, 0);
        assertGt(spentWhenToken1, 0);
    }

    function test_Burn_ClampIsANoOpOnADeepPool() public {
        _graduate(true, 1, 1);
        _pay(1_000 ether);

        processor.dispatch();
        // Deep pool: the whole bucket clears in one dispatch, exactly as before.
        assertEq(processor.burnBucket(), 0);
    }

    function test_Burn_RevertsWhenThePoolHasNoLiquidity() public {
        _graduate(true, 1, 1);
        pool.setLiquidity(0);
        _pay(1_000 ether);

        processor.dispatch(); // must not revert
        assertEq(processor.burnBucket(), 285 ether, "retained for a retry");
        assertEq(_creatorHolding(), 475 ether, "and the rest still dispatched");

        vm.expectRevert(ArgusTaxProcessor.PoolTooThinToBurn.selector);
        processor.burnSlice(1 ether, 0);
    }

    // ---------------------------------------------------------- burn: slice --

    function test_BurnSlice_LetsACallerWalkTheBucketDown() public {
        _graduateThin(1e16);
        _pay(1_000 ether);

        uint256 before = processor.burnBucket();
        vm.prank(address(0xDEADBEEF)); // permissionless
        (uint256 spent, uint256 burned) = processor.burnSlice(5 ether, 0);

        assertEq(spent, 5 ether);
        assertGt(burned, 0);
        assertEq(processor.burnBucket(), before - 5 ether);
        assertEq(token.balanceOf(ArgusConstants.DEAD), burned);
    }

    function test_BurnSlice_IsCappedByBothTheBucketAndPoolDepth() public {
        _graduateThin(1e16);
        _pay(1_000 ether);

        (uint256 spent,) = processor.burnSlice(type(uint256).max, 0);

        // Asked for everything, got the depth budget.
        assertApproxEqRel(spent, _budget6(_usdcReserve6()) * 1e12, 1e15);
        assertGt(processor.burnBucket(), 0);
    }

    /// @notice Audit item 4. A caller-supplied bound must TIGHTEN the guard, not
    ///         replace it.
    function test_BurnSlice_CallerBoundIsEnforcedOnTopOfTheSpotFloor() public {
        _graduate(true, 1, 1);
        _pay(1_000 ether);

        uint256 wouldGet = (10 ether / 1e12) * TOKENS_PER_USDC6;

        // A bound above what the swap returns rejects it, even though the spot
        // floor alone would have passed.
        vm.expectRevert(ArgusErrors.SlippageFloorBreached.selector);
        processor.burnSlice(10 ether, wouldGet + 1);

        // At exactly what it returns, it lands.
        (, uint256 burned) = processor.burnSlice(10 ether, wouldGet);
        assertEq(burned, wouldGet);
    }

    /// @dev The half that matters on a permissionless entry point: `0` is what a
    ///      lazy integrator passes, and it must not switch the protocol's own
    ///      floor off.
    function test_BurnSlice_ZeroBoundDoesNotDisableTheSpotFloor() public {
        _graduate(true, 1, 2); // sandwiched to 50% of the quoted price
        _pay(1_000 ether);

        vm.expectRevert(ArgusErrors.SlippageFloorBreached.selector);
        processor.burnSlice(10 ether, 0);

        assertEq(processor.burnBucket(), 285 ether, "nothing should have moved");
    }

    /// @dev And the subtler half: a satisfiable-but-low caller bound must not
    ///      loosen the floor either. `0` is the obvious way to weaken a guard;
    ///      `1` is the one that looks deliberate.
    function test_BurnSlice_ALowCallerBoundStillCannotLoosenTheFloor() public {
        _graduate(true, 1, 2); // sandwiched
        _pay(1_000 ether);

        vm.expectRevert(ArgusErrors.SlippageFloorBreached.selector);
        processor.burnSlice(10 ether, 1);
    }

    /// @dev `dispatch` has no caller to supply a bound, so it must keep getting
    ///      the spot floor by itself.
    function test_Dispatch_StillGetsTheSpotFloorWithNoCallerBound() public {
        _graduate(true, 1, 2);
        _pay(1_000 ether);

        processor.dispatch(); // swallows the failure, retains the bucket
        assertEq(token.balanceOf(ArgusConstants.DEAD), 0);
        assertEq(processor.burnBucket(), 285 ether);
    }

    function test_BurnSlice_RevertsWhenThereIsNothingToBurn() public {
        _graduate(true, 1, 1);
        vm.expectRevert(ArgusTaxProcessor.NothingToBurn.selector);
        processor.burnSlice(1 ether, 0);
    }

    /// @dev Unlike {dispatch}, a caller-sized burn surfaces its failure.
    function test_BurnSlice_BubblesASlippageFailureInsteadOfSwallowingIt() public {
        _graduate(true, 1, 2); // 50% fill, deep pool so the clamp does not bind
        _pay(1_000 ether);

        vm.expectRevert(ArgusErrors.SlippageFloorBreached.selector);
        processor.burnSlice(10 ether, 0);

        // And nothing moved.
        assertEq(processor.burnBucket(), 285 ether);
    }

    function test_BurnSlice_LeavesTheBooksBalanced() public {
        _graduateThin(1e16);
        _pay(1_000 ether);

        processor.burnSlice(1 ether, 0);
        assertEq(_tracked(), address(processor).balance, "burnSlice unbalanced the books");
    }

    // -------------------------------------------------------------- callback --

    function test_Callback_RejectsAStranger() public {
        _graduate(true, 1, 1);
        vm.expectRevert(ArgusErrors.UnexpectedCallback.selector);
        processor.uniswapV3SwapCallback(int256(1e6), -int256(1e18), "");
    }

    function test_Callback_RejectsADeltaThatWouldPayNothing() public {
        _graduate(true, 1, 1);
        vm.prank(address(pool));
        vm.expectRevert(ArgusErrors.UnexpectedCallback.selector);
        processor.uniswapV3SwapCallback(-int256(1e6), int256(1e18), "");
    }

    // ----------------------------------------------------------------- fuzz --

    /// @notice Value is neither created nor destroyed: what the contract holds is
    ///         always exactly what its buckets and parked payouts claim.
    function testFuzz_Conservation(uint96[6] calldata amounts, bool graduated) public {
        RejectingWallet blocked = new RejectingWallet();
        ArgusTaxProcessor p = _deploy(address(tracker), address(blocked), treasury, FEE_BPS, 5000, 3000, 2000);

        if (graduated) _graduate(true, 1, 1);

        uint256 received;
        uint256 dispatched;

        for (uint256 i; i < 6; ++i) {
            uint256 amount = uint256(amounts[i]);
            if (amount != 0) {
                vm.deal(address(this), address(this).balance + amount);
                p.processTax{value: amount}();
                received += amount;
            }

            (uint256 c, uint256 b, uint256 d, uint256 t) = p.buckets();
            if (c + b + d + t != 0) p.dispatch();

            uint256 tracked = p.creatorBucket() + p.burnBucket() + p.dividendBucket() + p.treasuryBucket()
                + p.totalClaimable();
            assertEq(address(p).balance, tracked, "balance drifted from the books");
        }

        assertEq(p.totalReceivedNative18(), received);

        // Everything that left is accounted for at its destination; the creator
        // is blocklisted, so its share is parked rather than sent.
        dispatched = treasury.balance + tracker.totalDeposited() + address(pool).balance;
        assertEq(received, address(p).balance + dispatched, "value created or destroyed");
    }

    receive() external payable {}
}
