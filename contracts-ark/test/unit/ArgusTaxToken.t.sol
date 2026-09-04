// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";

import {ArgusTaxToken, InitParams} from "../../src/ArgusTaxToken.sol";
import {IArgusTaxToken} from "../../src/interfaces/IArgusTaxToken.sol";
import {IUniswapV3Pool} from "../../src/interfaces/IUniswapV3.sol";
import {ArgusUnits} from "../../src/libraries/ArgusUnits.sol";
import {TaxConfig, ArgusConstants, ArgusErrors} from "../../src/types/ArgusTypes.sol";

interface IERC20Min {
    function balanceOf(address) external view returns (uint256);
    function transfer(address, uint256) external returns (bool);
    function transferFrom(address, address, uint256) external returns (bool);
    function approve(address, uint256) external returns (bool);
    function totalSupply() external view returns (uint256);
}

interface IUniswapV3SwapCallback {
    function uniswapV3SwapCallback(int256, int256, bytes calldata) external;
}

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

/// @notice A Uniswap v3 pool faithful in the two ways the token depends on.
///
/// @dev It runs REAL constant-liquidity v3 swap math (Uniswap's own
///      `SqrtPriceMath` formulas) rather than a fixed exchange rate, so the
///      price-impact cap and the 85% slippage floor are exercised against the
///      curve they were derived from, not against a stub that would agree with
///      any derivation.
///
///      Two behaviours matter more than the math:
///
///      1. It re-reads its own balance of the input token after the callback and
///         reverts unless it grew by the FULL input. That is the v3 invariant
///         that makes a fee-on-transfer sell revert, and without it the whole
///         "sells deliver the full amount" test suite would pass even if the
///         token skimmed.
///      2. It holds a reentrancy lock across `swap`, so anything that tries to
///         swap through this pool from inside a transfer hook reverts the same
///         way the real pool would.
///
///      Arc detail: the quote leg is native USDC, so paying it out is a native
///      send of `amount * 1e12` and receiving it is a rise in this contract's
///      own native balance. There is no ERC-20 at 0x3600 in these tests because
///      the token never calls one - it only ever receives.
contract MockV3Pool {
    uint256 private constant Q96 = 1 << 96;

    address public immutable token0;
    address public immutable token1;
    address public immutable argusToken;
    uint24 public constant fee = 10_000; // 1%, Arc's live tier
    int24 public constant tickSpacing = 200;

    uint160 public sqrtPriceX96;
    uint128 public liquidity;

    /// @dev Scales realised output down. The only honest way to test the
    ///      sandwich guard: size alone cannot trip it, because the token caps
    ///      size precisely so it cannot.
    uint16 public haircutBps = 10_000;
    /// @dev Consume only part of `amountSpecified`, i.e. a partial fill.
    uint16 public fillBps = 10_000;

    /// @dev When non-zero, swaps execute against THIS liquidity while
    ///      `liquidity()` keeps reporting the larger `liquidity`. That is exactly
    ///      what a third-party concentrated position on the current tick looks
    ///      like from outside: the in-range figure the token sizes its cap
    ///      against evaporates a few ticks away, mid-swap.
    uint128 public swapLiquidity;

    bool public locked;

    constructor(address argusToken_, bool argusIsToken0, uint160 sqrtPriceX96_, uint128 liquidity_) {
        argusToken = argusToken_;
        token0 = argusIsToken0 ? argusToken_ : ArgusUnits.USDC;
        token1 = argusIsToken0 ? ArgusUnits.USDC : argusToken_;
        sqrtPriceX96 = sqrtPriceX96_;
        liquidity = liquidity_;
    }

    function setSqrtPriceX96(uint160 v) external {
        sqrtPriceX96 = v;
    }

    function setLiquidity(uint128 v) external {
        liquidity = v;
    }

    function setHaircutBps(uint16 v) external {
        haircutBps = v;
    }

    function setFillBps(uint16 v) external {
        fillBps = v;
    }

    function setSwapLiquidity(uint128 v) external {
        swapLiquidity = v;
    }

    function slot0() external view returns (uint160, int24, uint16, uint16, uint16, uint8, bool) {
        return (sqrtPriceX96, 0, 0, 0, 0, 0, !locked);
    }

    function swap(address recipient, bool zeroForOne, int256 amountSpecified, uint160, bytes calldata data)
        external
        returns (int256 amount0, int256 amount1)
    {
        require(!locked, "LOK");
        require(amountSpecified > 0, "exactIn only");
        locked = true;

        uint256 amountIn = (uint256(amountSpecified) * fillBps) / 10_000;
        uint256 amountOut = (_computeOut(amountIn, zeroForOne) * haircutBps) / 10_000;

        (amount0, amount1) =
            zeroForOne ? (int256(amountIn), -int256(amountOut)) : (-int256(amountOut), int256(amountIn));

        address tokenIn = zeroForOne ? token0 : token1;
        address tokenOut = zeroForOne ? token1 : token0;

        // Pay out first, then demand payment in the callback - the real ordering.
        if (tokenOut == argusToken) {
            IERC20Min(argusToken).transfer(recipient, amountOut);
        } else {
            (bool ok,) = payable(recipient).call{value: amountOut * ArgusUnits.SCALE}("");
            require(ok, "payout failed");
        }

        uint256 balanceBefore = _held(tokenIn);
        IUniswapV3SwapCallback(msg.sender).uniswapV3SwapCallback(amount0, amount1, data);
        // The v3 invariant. A token that skims on the way in dies right here.
        require(_held(tokenIn) >= balanceBefore + amountIn, "IIA");

        locked = false;
    }

    /// @dev Uniswap's exact-input math for a single constant-liquidity range.
    function _computeOut(uint256 amountIn, bool zeroForOne) private returns (uint256 amountOut) {
        uint256 netIn = (amountIn * (1e6 - fee)) / 1e6;
        uint128 effective = swapLiquidity == 0 ? liquidity : swapLiquidity;
        uint256 numerator1 = uint256(effective) << 96;
        uint160 sqrtP = sqrtPriceX96;
        uint160 sqrtQ;

        if (zeroForOne) {
            sqrtQ = uint160(Math.mulDiv(numerator1, sqrtP, numerator1 + netIn * sqrtP));
            amountOut = Math.mulDiv(effective, sqrtP - sqrtQ, Q96);
        } else {
            sqrtQ = sqrtP + uint160(Math.mulDiv(netIn, Q96, effective));
            amountOut = Math.mulDiv(numerator1, sqrtQ - sqrtP, sqrtQ) / sqrtP;
        }
        sqrtPriceX96 = sqrtQ;
    }

    function _held(address t) private view returns (uint256) {
        // On Arc a USDC balance IS the native balance, 1e12 apart.
        return
            t == argusToken
                ? IERC20Min(argusToken).balanceOf(address(this))
                : address(this).balance / ArgusUnits.SCALE;
    }

    receive() external payable {}
}

/// @notice SwapRouter02's payment shape: the router never takes custody, it pays
///         the pool with `transferFrom(user, pool)` from inside the callback.
contract MockSwapRouter is IUniswapV3SwapCallback {
    address private _payer;
    address private _pool;
    /// @dev When set, the callback calls `swapBack()` while the pool lock is
    ///      held - the "must revert, not corrupt" case from the checklist.
    address public reenterSwapBackOn;

    function setReenterSwapBackOn(address t) external {
        reenterSwapBackOn = t;
    }

    function sell(address pool, address tokenIn, uint256 amountIn, bool zeroForOne) external {
        _payer = msg.sender;
        _pool = pool;
        IUniswapV3Pool(pool).swap(msg.sender, zeroForOne, int256(amountIn), 0, abi.encode(tokenIn));
        _payer = address(0);
    }

    /// @dev Buying: the input leg is native USDC, paid from this router's balance.
    function buy(address pool, uint256 amountUsdc6, bool zeroForOne) external payable {
        _payer = msg.sender;
        _pool = pool;
        IUniswapV3Pool(pool).swap(msg.sender, zeroForOne, int256(amountUsdc6), 0, abi.encode(address(0)));
        _payer = address(0);
    }

    function uniswapV3SwapCallback(int256 amount0Delta, int256 amount1Delta, bytes calldata data) external {
        require(msg.sender == _pool, "bad pool");
        if (reenterSwapBackOn != address(0)) IArgusTaxToken(reenterSwapBackOn).swapBack();

        uint256 owed = amount0Delta > 0 ? uint256(amount0Delta) : uint256(amount1Delta);
        address tokenIn = abi.decode(data, (address));
        if (tokenIn == address(0)) {
            (bool ok,) = payable(msg.sender).call{value: owed * ArgusUnits.SCALE}("");
            require(ok, "pay failed");
        } else {
            IERC20Min(tokenIn).transferFrom(_payer, msg.sender, owed);
        }
    }

    receive() external payable {}
}

/// @notice Universal Router's other payment shape: the router takes custody of
///         the input first, then pays the pool out of its OWN balance.
contract MockCustodyRouter is IUniswapV3SwapCallback {
    address private _pool;

    function sell(address pool, address tokenIn, uint256 amountIn, bool zeroForOne) external {
        IERC20Min(tokenIn).transferFrom(msg.sender, address(this), amountIn);
        _pool = pool;
        IUniswapV3Pool(pool).swap(msg.sender, zeroForOne, int256(amountIn), 0, abi.encode(tokenIn));
        _pool = address(0);
    }

    function uniswapV3SwapCallback(int256 amount0Delta, int256 amount1Delta, bytes calldata data) external {
        require(msg.sender == _pool, "bad pool");
        uint256 owed = amount0Delta > 0 ? uint256(amount0Delta) : uint256(amount1Delta);
        IERC20Min(abi.decode(data, (address))).transfer(msg.sender, owed);
    }

    receive() external payable {}
}

contract MockTaxProcessor {
    uint256 public receivedNative18;
    uint256 public dispatchCalls;
    bool public dispatchReverts;

    function setDispatchReverts(bool v) external {
        dispatchReverts = v;
    }

    function processTax() external payable {
        receivedNative18 += msg.value;
    }

    /// @dev The real one pushes to a creator wallet and swaps the burn bucket,
    ///      so it has plenty of ways to fail. `dispatchReverts` stands in for
    ///      all of them.
    function dispatch() external {
        require(!dispatchReverts, "dispatch boom");
        ++dispatchCalls;
    }

    receive() external payable {}
}

contract MockDividendTracker {
    mapping(address => uint256) public shares;
    uint256 public calls;
    uint256 public syncCalls;

    function setShare(address user, uint256 balance) external {
        shares[user] = balance;
        ++calls;
    }

    /// @dev The real tracker's escape hatch out of lazy pool discovery.
    function syncPool() external {
        ++syncCalls;
    }

    receive() external payable {}
}

contract RevertingTracker {
    function setShare(address, uint256) external pure {
        revert("tracker is broken");
    }
}

contract GasBurningTracker {
    uint256 public burned;

    function setShare(address, uint256) external {
        while (true) {
            ++burned;
        }
    }
}

/// @notice Calls `swapBack()` from inside the share hook, which itself runs
///         inside `pool.swap()`.
contract ReenteringTracker {
    address public token;

    function setToken(address t) external {
        token = t;
    }

    function setShare(address, uint256) external {
        IArgusTaxToken(token).swapBack();
    }
}

/// @notice A keeper contract with no `receive`: its bounty cannot be paid.
contract BountyRejecter {
    function go(address token) external {
        IArgusTaxToken(token).swapBack();
    }
}

/// @notice A keeper that tries to swapBack again from inside its bounty
///         payout, i.e. the reentrancy the guard exists for.
contract ReenteringKeeper {
    IArgusTaxToken public token;
    bool public reentrySucceeded;
    bytes public reentryError;
    bool private _tried;

    function go(address t) external {
        token = IArgusTaxToken(t);
        token.swapBack();
    }

    receive() external payable {
        if (_tried) return;
        _tried = true;
        (bool ok, bytes memory err) =
            address(token).call(abi.encodeWithSelector(IArgusTaxToken.swapBack.selector));
        reentrySucceeded = ok;
        reentryError = err;
    }
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

contract ArgusTaxTokenTest is Test {
    uint256 internal constant SUPPLY = 1_000_000_000e18;

    /// @dev A REAL CIDv1, 66 bytes, not `ipfs://x`. Length is the whole cost
    ///      story for a stored string - under 32 bytes Solidity packs length and
    ///      data into one slot and the price is a third of the truth. The gas
    ///      test below measures every band; the default fixture uses the
    ///      expensive, realistic one so nothing else here is measured cheap.
    string internal constant LOGO_URI = "ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi";
    /// @dev The pool holds 800M tokens against $80k of native USDC, i.e. a
    ///      $0.0001 token - a plausible post-graduation Argus pool.
    uint256 internal constant POOL_TOKENS = 800_000_000e18;
    uint256 internal constant POOL_USDC6 = 80_000e6;

    address internal constant PORTAL = address(0xF0);
    address internal constant CREATOR = address(0xC0);
    address internal constant ALICE = address(0xA11CE);
    address internal constant BOB = address(0xB0B);
    address internal constant KEEPER = address(0x4EEBE2);

    ArgusTaxToken internal impl;
    ArgusTaxToken internal token;
    MockV3Pool internal pool;
    MockTaxProcessor internal processor;
    MockDividendTracker internal tracker;

    bool internal argusIsToken0 = true;

    function setUp() public {
        impl = new ArgusTaxToken();
        _launch(500, 500, 0);
    }

    // - harness --

    function _defaultConfig(uint16 buyBps, uint16 sellBps, uint32 duration)
        internal
        pure
        returns (TaxConfig memory cfg)
    {
        cfg = TaxConfig({
            buyTaxBps: buyBps,
            sellTaxBps: sellBps,
            creatorBps: 4_000,
            burnBps: 3_000,
            dividendBps: 3_000,
            creatorWallet: CREATOR,
            taxDuration: duration,
            minimumShareBalance: 0
        });
    }

    function _launch(uint16 buyBps, uint16 sellBps, uint32 duration) internal {
        processor = new MockTaxProcessor();
        tracker = new MockDividendTracker();
        token = ArgusTaxToken(payable(Clones.clone(address(impl))));
        pool = new MockV3Pool(
            address(token),
            argusIsToken0,
            _sqrtPriceX96(argusIsToken0),
            uint128(Math.sqrt(POOL_TOKENS * POOL_USDC6))
        );
        vm.deal(address(pool), 1_000_000e18);

        token.initialize(_params(buyBps, sellBps, duration, address(tracker)));

        vm.startPrank(PORTAL);
        token.setMainPool(address(pool));
        token.graduate();
        token.transfer(address(pool), POOL_TOKENS);
        token.transfer(ALICE, 100_000_000e18);
        token.transfer(BOB, 50_000_000e18);
        vm.stopPrank();
    }

    function _params(uint16 buyBps, uint16 sellBps, uint32 duration, address tracker_)
        internal
        view
        returns (InitParams memory)
    {
        return InitParams({
            name: "Argus Tax Token",
            symbol: "ARKT",
            logoURI: LOGO_URI,
            totalSupply: SUPPLY,
            supplyRecipient: PORTAL,
            owner: CREATOR,
            portal: PORTAL,
            taxProcessor: address(processor),
            dividendTracker: tracker_,
            extraExempt: new address[](0),
            config: _defaultConfig(buyBps, sellBps, duration)
        });
    }

    /// @dev sqrt(token1/token0) * 2^96, from the pool's intended reserves.
    function _sqrtPriceX96(bool argusIsZero) internal pure returns (uint160) {
        (uint256 amount1, uint256 amount0) = argusIsZero ? (POOL_USDC6, POOL_TOKENS) : (POOL_TOKENS, POOL_USDC6);
        return uint160(Math.sqrt(Math.mulDiv(amount1, 1 << 192, amount0)));
    }

    /// @dev Move tokens into the tax accumulator without minting: a wallet ->
    ///      token transfer takes the exempt branch, so the supply invariant
    ///      stays true (which `deal` would quietly break).
    function _fundAccumulator(uint256 amount) internal {
        vm.prank(ALICE);
        token.transfer(address(token), amount);
    }

    function _sellDirection() internal view returns (bool zeroForOne) {
        return argusIsToken0;
    }

    /// @dev Several tests call `swapBack()` directly, which pays this contract
    ///      the keeper bounty.
    receive() external payable {}

    // -----------------------------------------------------------------------
    // §11 transfer matrix
    // -----------------------------------------------------------------------

    /// @dev The `super`-resolution proof. `HigherToken` in this codebase compiled,
    ///      deployed, and taxed NOTHING because `super._update` bound to the wrong
    ///      base. Asserting "the call succeeded" would have passed there too, so
    ///      this asserts all three balance movements explicitly.
    function test_buy_skimsAndActuallyMovesTokens() public {
        uint256 amount = 1_000_000e18;
        uint256 expectedTax = (amount * 500) / 10_000;

        uint256 poolBefore = token.balanceOf(address(pool));
        uint256 aliceBefore = token.balanceOf(ALICE);
        uint256 potBefore = token.accumulatedTax();

        vm.prank(address(pool));
        token.transfer(ALICE, amount);

        assertEq(token.accumulatedTax() - potBefore, expectedTax, "tax did not reach the token");
        assertEq(token.balanceOf(ALICE) - aliceBefore, amount - expectedTax, "buyer got the wrong net");
        assertEq(poolBefore - token.balanceOf(address(pool)), amount, "pool debited the wrong amount");
    }

    /// @dev The opposite rate is pinned at 10% throughout, never 0: a launch
    ///      with both rates at zero is rejected on purpose (it is a plain Argus
    ///      token, not this launch mode). It never fires here - these cases only
    ///      buy.
    function test_buy_taxMatrix() public {
        uint16[3] memory rates = [uint16(0), 500, 1_000];
        for (uint256 i; i < rates.length; ++i) {
            _launch(rates[i], 1_000, 0);
            uint256 amount = 1_000_000e18;
            uint256 expectedTax = (amount * rates[i]) / 10_000;

            vm.prank(address(pool));
            token.transfer(ALICE, amount);

            assertEq(token.accumulatedTax(), expectedTax, "buy tax");
            assertEq(token.balanceOf(ALICE), 100_000_000e18 + amount - expectedTax, "buyer net");
        }
    }

    /// @dev Buy tax pinned at 10% for the same reason as the buy matrix; these
    ///      cases only sell, so it never fires.
    function test_sell_taxMatrix() public {
        uint16[3] memory rates = [uint16(0), 500, 1_000];
        for (uint256 i; i < rates.length; ++i) {
            _launch(1_000, rates[i], 0);
            uint256 amount = 1_000_000e18;
            uint256 expectedSurcharge = (amount * rates[i]) / 10_000;

            uint256 aliceBefore = token.balanceOf(ALICE);
            uint256 poolBefore = token.balanceOf(address(pool));

            vm.prank(ALICE);
            token.transfer(address(pool), amount);

            // The invariant the whole design exists to protect.
            assertEq(token.balanceOf(address(pool)) - poolBefore, amount, "pool must receive FULL amount");
            assertEq(token.accumulatedTax(), expectedSurcharge, "surcharge");
            assertEq(
                aliceBefore - token.balanceOf(ALICE),
                amount + expectedSurcharge,
                "seller pays amount + surcharge"
            );
        }
    }

    function test_walletToWallet_isNeverTaxed() public {
        uint16[3] memory rates = [uint16(0), 500, 1_000];
        for (uint256 i; i < rates.length; ++i) {
            _launch(rates[i], rates[i] == 0 ? uint16(1_000) : rates[i], 0);
            vm.prank(ALICE);
            token.transfer(BOB, 1_000e18);
            assertEq(token.accumulatedTax(), 0, "wallet-to-wallet must not be taxed");
        }
    }

    function test_exemptLeg_isNeverTaxed() public {
        _launch(1_000, 1_000, 0);

        // Exempt sender into the pool: this is the graduation LP mint's shape.
        uint256 poolBefore = token.balanceOf(address(pool));
        vm.prank(PORTAL);
        token.transfer(address(pool), 1_000e18);
        assertEq(token.balanceOf(address(pool)) - poolBefore, 1_000e18);
        assertEq(token.accumulatedTax(), 0, "exempt sender was taxed");

        // Exempt recipient.
        vm.prank(ALICE);
        token.transfer(address(processor), 1_000e18);
        assertEq(token.balanceOf(address(processor)), 1_000e18);
        assertEq(token.accumulatedTax(), 0, "exempt recipient was taxed");
    }

    function test_preGraduation_poolTransfersBlocked_walletTransfersAllowed() public {
        processor = new MockTaxProcessor();
        tracker = new MockDividendTracker();
        token = ArgusTaxToken(payable(Clones.clone(address(impl))));
        pool = new MockV3Pool(address(token), true, _sqrtPriceX96(true), 1e18);
        token.initialize(_params(500, 500, 0, address(tracker)));

        vm.prank(PORTAL);
        token.setMainPool(address(pool));

        // The Portal may still seed the pool - graduation needs exactly that.
        vm.prank(PORTAL);
        token.transfer(address(pool), 1_000e18);
        vm.prank(PORTAL);
        token.transfer(ALICE, 1_000e18);

        // Nobody else may open a market early, in either direction.
        vm.prank(ALICE);
        vm.expectRevert(ArgusErrors.PreGraduationPoolTransfer.selector);
        token.transfer(address(pool), 1e18);

        vm.prank(address(pool));
        vm.expectRevert(ArgusErrors.PreGraduationPoolTransfer.selector);
        token.transfer(ALICE, 1e18);

        // Wallet to wallet is fine.
        vm.prank(ALICE);
        token.transfer(BOB, 1e18);
        assertEq(token.balanceOf(BOB), 1e18);
    }

    function test_taxExpiry_zeroesBothRatesForever() public {
        _launch(1_000, 1_000, 7 days);

        (uint16 buyBps, uint16 sellBps) = token.currentTaxes();
        assertEq(buyBps, 1_000);
        assertEq(sellBps, 1_000);

        vm.warp(block.timestamp + 7 days);
        (buyBps, sellBps) = token.currentTaxes();
        assertEq(buyBps, 0, "buy tax survived expiry");
        assertEq(sellBps, 0, "sell tax survived expiry");

        vm.prank(address(pool));
        token.transfer(ALICE, 1_000e18);
        vm.prank(ALICE);
        token.transfer(address(pool), 1_000e18);
        assertEq(token.accumulatedTax(), 0, "expired tax still collected");

        // And it stays expired.
        vm.warp(block.timestamp + 3650 days);
        (buyBps, sellBps) = token.currentTaxes();
        assertEq(buyBps + sellBps, 0);
    }

    // -----------------------------------------------------------------------
    // The max-sell hole: structural, accepted, and deliberately not "fixed"
    // -----------------------------------------------------------------------

    /// @dev Selling 100% of a balance pays zero sell tax and that is intended.
    ///      The pool must receive exactly A, so the total debit is A + A·t; when
    ///      A == B that exceeds B for any t > 0, leaving only two options -
    ///      clamp the surcharge to zero, or revert. Reverting on max-sell is the
    ///      exact signature honeypot scanners flag, so the clamp is the design.
    function test_maxSellThroughSwapRouter_paysZeroSellTax() public {
        _launch(0, 1_000, 0);
        MockSwapRouter router = new MockSwapRouter();

        uint256 balance = token.balanceOf(ALICE);
        uint256 potBefore = token.accumulatedTax();
        uint256 poolBefore = token.balanceOf(address(pool));

        vm.prank(ALICE);
        token.approve(address(router), balance);
        vm.prank(ALICE);
        router.sell(address(pool), address(token), balance, _sellDirection());

        uint256 surcharge = token.accumulatedTax() - potBefore;
        assertEq(surcharge, 0, "max-sell must pay zero sell tax");
        assertEq(token.balanceOf(ALICE), 0, "seller should be emptied exactly");
        assertEq(token.balanceOf(address(pool)) - poolBefore, balance, "pool short-changed");
    }

    /// @dev READ THIS BEFORE TRUSTING THE SELL TAX TO COLLECT.
    ///
    ///      The surcharge clamps to zero for ANY payer whose balance equals the
    ///      amount being sold, and a router that takes custody of the input
    ///      before paying the pool is exactly that: it holds `amount`, the pool
    ///      must receive `amount`, so nothing remains to surcharge. This is not
    ///      an exotic path or a contrived mock. Universal Router pays from its
    ///      own balance whenever `payerIsUser` is false, which is its STANDARD
    ///      mode for multi-hop routes and for router-funded input - a large share
    ///      of real aggregator flow.
    ///
    ///      So the sell tax is best understood as collecting on direct
    ///      SwapRouter-style sells and leaking on custody-routed ones. It is the
    ///      general case of the max-sell hole, not a second bug: same cause (v3
    ///      demands the pool receive the full amount), same rejected fix
    ///      (reverting, which is the honeypot signature). Do not "repair" this
    ///      test - it is the honest record of how leaky the sell tax is.
    function test_custodyRouterSell_alsoPaysZeroSellTax() public {
        _launch(0, 1_000, 0);
        MockCustodyRouter router = new MockCustodyRouter();

        uint256 amount = 1_000_000e18;
        uint256 potBefore = token.accumulatedTax();

        vm.prank(ALICE);
        token.approve(address(router), amount);
        vm.prank(ALICE);
        router.sell(address(pool), address(token), amount, _sellDirection());

        assertEq(token.accumulatedTax() - potBefore, 0, "custody router is surcharge-free");
    }

    function test_partialSell_stillPaysFullSurcharge() public {
        _launch(0, 1_000, 0);
        MockSwapRouter router = new MockSwapRouter();

        uint256 balance = token.balanceOf(ALICE);
        // Exactly what the Argus UI caps a sell at: balance / (1 + tax).
        uint256 amount = (balance * 10_000) / 11_000;

        vm.prank(ALICE);
        token.approve(address(router), amount);
        vm.prank(ALICE);
        router.sell(address(pool), address(token), amount, _sellDirection());

        assertEq(token.accumulatedTax(), (amount * 1_000) / 10_000, "full surcharge expected");
    }

    /// AUDIT FINDING M-1, PINNED AS BEHAVIOUR RATHER THAN FIXED.
    ///
    /// A sell debits the seller MORE than the amount `transferFrom` was given,
    /// while spending allowance for that amount only. The surcharge is a second
    /// `_update` that OZ's `_spendAllowance` has already run past.
    ///
    /// This is a real ERC-20 conformance gap and it is deliberate. Charging the
    /// allowance for the surcharge as well would make an exact-allowance sell
    /// REVERT, which is the honeypot signature the surcharge design exists to
    /// avoid - the gap would move rather than close, and a token that reverts a
    /// normal-approval sell is unsellable in the eyes of every scanner whatever
    /// the spec says. So it is documented, in the contract header and at the
    /// call site, and this test is the third copy of that documentation: the
    /// one that goes red if the behaviour ever changes by accident.
    ///
    /// THE DIRECTION IS THE PART INTEGRATORS GET WRONG. An ordinary
    /// fee-on-transfer token debits `value` and delivers LESS. This one delivers
    /// exactly `value` - the pool re-reads its balance and reverts if short by a
    /// wei - and debits MORE. Both halves are asserted below, because asserting
    /// only the debit would pass for a token that also short-changed the pool.
    function test_m1_sellDebitsMoreThanTheApprovedAmount() public {
        _launch(0, 500, 0); // 5% sell tax
        MockSwapRouter router = new MockSwapRouter();

        uint256 before = token.balanceOf(ALICE);
        uint256 amount = 1_000_000e18;
        uint256 poolBefore = token.balanceOf(address(pool));

        // Approved for EXACTLY the amount, which is what every router does.
        vm.prank(ALICE);
        token.approve(address(router), amount);
        vm.prank(ALICE);
        router.sell(address(pool), address(token), amount, _sellDirection());

        uint256 debited = before - token.balanceOf(ALICE);
        uint256 surcharge = (amount * 500) / 10_000;

        assertEq(debited, amount + surcharge, "the seller was not debited value*(1+t)");
        assertGt(debited, amount, "M-1 is gone: the debit no longer exceeds the approval");
        // The other half. A token that skimmed the pool's leg instead would
        // satisfy the assertion above and be a honeypot.
        assertEq(token.balanceOf(address(pool)) - poolBefore, amount, "the pool was short-changed");
        assertEq(token.allowance(ALICE, address(router)), 0, "allowance spent for value only");
    }

    // -----------------------------------------------------------------------
    // initialize / config validation
    // -----------------------------------------------------------------------

    function test_initialize_rejectsBuyTaxAboveCap() public {
        InitParams memory p = _params(1_001, 0, 0, address(tracker));
        ArgusTaxToken t = ArgusTaxToken(payable(Clones.clone(address(impl))));
        vm.expectRevert(ArgusErrors.TaxTooHigh.selector);
        t.initialize(p);
    }

    function test_initialize_rejectsSellTaxAboveCap() public {
        InitParams memory p = _params(0, 1_001, 0, address(tracker));
        ArgusTaxToken t = ArgusTaxToken(payable(Clones.clone(address(impl))));
        vm.expectRevert(ArgusErrors.TaxTooHigh.selector);
        t.initialize(p);
    }

    function test_initialize_rejectsZeroTax() public {
        InitParams memory p = _params(0, 0, 0, address(tracker));
        ArgusTaxToken t = ArgusTaxToken(payable(Clones.clone(address(impl))));
        vm.expectRevert(ArgusErrors.ZeroTaxNotAllowed.selector);
        t.initialize(p);
    }

    function test_initialize_rejectsAllocationThatDoesNotSumTo10000() public {
        InitParams memory p = _params(500, 500, 0, address(tracker));
        p.config.creatorBps = 4_001;
        ArgusTaxToken t = ArgusTaxToken(payable(Clones.clone(address(impl))));
        vm.expectRevert(ArgusErrors.AllocationMustSumTo10000.selector);
        t.initialize(p);
    }

    function test_initialize_rejectsZeroCreatorWalletWhenCreatorPaid() public {
        InitParams memory p = _params(500, 500, 0, address(tracker));
        p.config.creatorWallet = address(0);
        ArgusTaxToken t = ArgusTaxToken(payable(Clones.clone(address(impl))));
        vm.expectRevert(ArgusErrors.CreatorWalletRequired.selector);
        t.initialize(p);
    }

    function test_initialize_allowsZeroCreatorWalletWhenCreatorUnpaid() public {
        InitParams memory p = _params(500, 500, 0, address(tracker));
        p.config.creatorBps = 0;
        p.config.burnBps = 5_000;
        p.config.dividendBps = 5_000;
        p.config.creatorWallet = address(0);
        ArgusTaxToken t = ArgusTaxToken(payable(Clones.clone(address(impl))));
        t.initialize(p);
        assertEq(t.totalSupply(), SUPPLY);
    }

    function test_initialize_rejectsMissingTrackerWhenDividendsArePaid() public {
        InitParams memory p = _params(500, 500, 0, address(0));
        ArgusTaxToken t = ArgusTaxToken(payable(Clones.clone(address(impl))));
        vm.expectRevert(ArgusErrors.ZeroAddress.selector);
        t.initialize(p);
    }

    function test_initialize_isOneShot() public {
        vm.expectRevert(ArgusErrors.AlreadyInitialized.selector);
        token.initialize(_params(500, 500, 0, address(tracker)));
    }

    /// @dev A clone target nobody can seize: the implementation is born
    ///      initialized.
    function test_implementationCannotBeInitialized() public {
        vm.expectRevert(ArgusErrors.AlreadyInitialized.selector);
        impl.initialize(_params(500, 500, 0, address(tracker)));
    }

    /// @dev The clone trap this contract is written against: an `immutable` would
    ///      make every clone read the implementation's value. Two clones with
    ///      different configs must disagree.
    function test_clonesDoNotShareConfiguration() public {
        ArgusTaxToken a = ArgusTaxToken(payable(Clones.clone(address(impl))));
        ArgusTaxToken b = ArgusTaxToken(payable(Clones.clone(address(impl))));

        InitParams memory pa = _params(100, 200, 0, address(tracker));
        pa.name = "Alpha";
        pa.symbol = "AAA";
        InitParams memory pb = _params(900, 800, 0, address(tracker));
        pb.name = "Beta";
        pb.symbol = "BBB";
        pb.totalSupply = SUPPLY / 2;

        a.initialize(pa);
        b.initialize(pb);

        (uint16 aBuy, uint16 aSell) = a.currentTaxes();
        (uint16 bBuy, uint16 bSell) = b.currentTaxes();
        assertEq(aBuy, 100);
        assertEq(aSell, 200);
        assertEq(bBuy, 900);
        assertEq(bSell, 800);
        assertEq(a.name(), "Alpha");
        assertEq(b.name(), "Beta");
        assertEq(a.symbol(), "AAA");
        assertEq(b.symbol(), "BBB");
        assertEq(a.totalSupply(), SUPPLY);
        assertEq(b.totalSupply(), SUPPLY / 2);
        assertTrue(a.minSwapBackTokens() != b.minSwapBackTokens());
    }

    /// @dev The dust guard is the only supply-denominated quantity left. It is
    ///      supply-RELATIVE on purpose, so a token launched with a small supply
    ///      gets a proportionally small floor rather than one calibrated to 1B.
    function test_minSwapBackTokens_isSupplyRelative() public view {
        assertEq(token.minSwapBackTokens(), SUPPLY / 1e9);
    }

    // -----------------------------------------------------------------------
    // logo() - on-chain artwork discovery
    // -----------------------------------------------------------------------

    /// @dev THE POINT OF THE WHOLE FEATURE, and the one assertion that must never
    ///      be "fixed" to match the code. `0xfb7f21eb` is the selector explorers,
    ///      wallets and `tools/arc-tokens.mjs` staticcall FIRST when they want art
    ///      for an Arc token. Rename the getter and every Argus token silently
    ///      renders as a blank monogram; nothing reverts, nothing logs, the art
    ///      just never appears. Independently checkable: `cast sig 'logo()'`.
    ///      The last third is the one that matters: a RAW staticcall of the four
    ///      literal bytes, decoded as an indexer would, against real deployed
    ///      bytecode. The two `.selector` assertions are compile-time algebra and
    ///      would both survive a getter that never made it into the runtime.
    function test_logo_selectorIsTheOneIndexersProbe() public view {
        assertEq(ArgusTaxToken.logo.selector, bytes4(0xfb7f21eb));
        assertEq(ArgusTaxToken.logo.selector, bytes4(keccak256("logo()")));

        (bool ok, bytes memory ret) = address(token).staticcall(hex"fb7f21eb");
        assertTrue(ok, "0xfb7f21eb is not answered by the deployed token");
        assertEq(abi.decode(ret, (string)), LOGO_URI);
    }

    function test_logo_roundTripsThroughInitialize() public view {
        assertEq(token.logo(), LOGO_URI);
    }

    /// @dev Art is optional. A creator who supplies none gets an empty string,
    ///      not a revert - a probing indexer must be able to ask and be told
    ///      "none", which is a different answer from a failed staticcall.
    function test_logo_emptyIsAllowedAndReturnsEmpty() public {
        ArgusTaxToken t = ArgusTaxToken(payable(Clones.clone(address(impl))));
        InitParams memory p = _params(500, 500, 0, address(tracker));
        p.logoURI = "";
        t.initialize(p);

        assertEq(t.logo(), "");
        assertEq(bytes(t.logo()).length, 0);
    }

    /// @dev No setter, by any of the names one would plausibly be given. This
    ///      probe is only meaningful because {ArgusTaxToken} has a `receive()` but
    ///      NO `fallback()`: a call carrying four bytes of calldata cannot reach
    ///      `receive()`, so an unimplemented selector genuinely reverts rather
    ///      than being silently swallowed into a passing test.
    function test_logo_hasNoSetter() public {
        string[6] memory sigs = [
            "setLogo(string)",
            "setLogoURI(string)",
            "updateLogo(string)",
            "setImageURI(string)",
            "setTokenURI(string)",
            "setMetadataURI(string)"
        ];

        for (uint256 i; i < sigs.length; ++i) {
            (bool ok,) = address(token).call(abi.encodeWithSignature(sigs[i], "ipfs://rug"));
            assertFalse(ok, sigs[i]);
        }

        // Belt and braces: even the owner and the Portal, the only two privileged
        // callers this token has, cannot move it.
        assertEq(token.logo(), LOGO_URI);
        vm.prank(CREATOR);
        (bool a,) = address(token).call(abi.encodeWithSignature("setLogo(string)", "ipfs://rug"));
        vm.prank(PORTAL);
        (bool b,) = address(token).call(abi.encodeWithSignature("setLogo(string)", "ipfs://rug"));
        assertFalse(a);
        assertFalse(b);
        assertEq(token.logo(), LOGO_URI);
    }

    /// @dev The only write path is `initialize`, and it is one-shot. Re-entering
    ///      it reverts AND leaves the original value in place - the revert alone
    ///      would not prove the second value never landed, because `_logoURI` is
    ///      written before most of the function's own reverts.
    function test_logo_cannotBeChangedAfterInitialize() public {
        InitParams memory p = _params(500, 500, 0, address(tracker));
        p.logoURI = "ipfs://replacement";

        vm.expectRevert(ArgusErrors.AlreadyInitialized.selector);
        token.initialize(p);

        assertEq(token.logo(), LOGO_URI);
    }

    /// @dev The clone trap again, applied to the new string. Two clones off one
    ///      implementation must not share artwork.
    function test_logo_clonesDoNotShareIt() public {
        ArgusTaxToken a = ArgusTaxToken(payable(Clones.clone(address(impl))));
        ArgusTaxToken b = ArgusTaxToken(payable(Clones.clone(address(impl))));

        InitParams memory pa = _params(500, 500, 0, address(tracker));
        pa.logoURI = "ipfs://alpha";
        InitParams memory pb = _params(500, 500, 0, address(tracker));
        pb.logoURI = "ipfs://beta";

        a.initialize(pa);
        b.initialize(pb);

        assertEq(a.logo(), "ipfs://alpha");
        assertEq(b.logo(), "ipfs://beta");
        // And the implementation itself, which is born initialized with nothing.
        assertEq(impl.logo(), "");
    }

    /// @dev PRICING THE CLAIM the code used to make: that the token "never pays to
    ///      store a string it cannot use". It does pay, and this is the bill.
    ///
    ///      Measured as a delta between two otherwise identical clone
    ///      initializations, because that isolates the SSTOREs. Measuring through
    ///      a Portal launch would not: two launches land at different addresses
    ///      off a different salt grind, with different pool costs.
    ///
    ///      The deltas below are against an EMPTY URI, which is not free: storing
    ///      `""` costs about 2.8k for the cold slot touch and the zero-write, and
    ///      a creator who supplies no art still pays it. Add 2.8k to each delta
    ///      for the cost of the field against a build that does not have it, which
    ///      is the number {ArgusPortal-TokenMeta} quotes.
    ///
    ///      Length is the whole story, and it is a STEP function, not a slope.
    ///      Solidity packs a string of 31 bytes or fewer into a single slot with
    ///      its length; past that it spends one slot on the length and one per 32
    ///      bytes of data. So `ipfs://x` prices the feature at a third of the
    ///      truth, and the URIs we will actually get are the long ones: a CIDv0
    ///      `ipfs://Qm...` is 53 bytes, a base32 CIDv1 is 66.
    ///
    ///      The bounds below are deliberately loose. This test exists to catch the
    ///      feature quietly becoming an order of magnitude more expensive, not to
    ///      pin a compiler's exact output.
    function test_logo_gasCostOfStoringTheURI() public {
        uint256 empty = _initGas("");
        uint256 short = _initGas("ipfs://x");
        uint256 cidV0 = _initGas("ipfs://QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG");
        uint256 cidV1 = _initGas(LOGO_URI);

        emit log_named_uint("logo gas: empty          ", empty);
        emit log_named_uint("logo gas: 8b   (+delta)  ", short - empty);
        emit log_named_uint("logo gas: 53b CIDv0 (+d) ", cidV0 - empty);
        emit log_named_uint("logo gas: 66b CIDv1 (+d) ", cidV1 - empty);

        // One 20k SSTORE for the packed short string, three for the CIDv0
        // (length + two data words), four for the CIDv1.
        assertGt(short - empty, 15_000);
        assertLt(short - empty, 40_000);
        assertGt(cidV0 - empty, 45_000);
        assertLt(cidV0 - empty, 85_000);
        assertGt(cidV1 - empty, 65_000);
        assertLt(cidV1 - empty, 110_000);

        // The headline. `AUDIT-MAINNET.md` records a real `ArgusPortal.launch()`
        // on Arc at 6.44M to 6.63M gas, so hold the worst case under 2% of the
        // cheaper end of that. NOT the 11M figure in the same document: that one
        // is the whole 15-transaction `DeployArgus` infrastructure sequence, paid
        // once, not per launch.
        assertLt(cidV1 - empty, 6_440_000 / 50);
    }

    /// @dev Gas consumed by one clone's `initialize` with the given artwork.
    function _initGas(string memory logoURI) private returns (uint256) {
        ArgusTaxToken t = ArgusTaxToken(payable(Clones.clone(address(impl))));
        InitParams memory p = _params(500, 500, 0, address(tracker));
        p.logoURI = logoURI;

        uint256 before = gasleft();
        t.initialize(p);
        return before - gasleft();
    }

    // -----------------------------------------------------------------------
    // Portal wiring
    // -----------------------------------------------------------------------

    function test_setMainPool_onlyPortal() public {
        ArgusTaxToken t = ArgusTaxToken(payable(Clones.clone(address(impl))));
        t.initialize(_params(500, 500, 0, address(tracker)));
        MockV3Pool p = new MockV3Pool(address(t), true, _sqrtPriceX96(true), 1e18);

        vm.expectRevert(ArgusErrors.OnlyPortal.selector);
        t.setMainPool(address(p));
    }

    function test_setMainPool_isOneShot() public {
        MockV3Pool p2 = new MockV3Pool(address(token), true, _sqrtPriceX96(true), 1e18);
        vm.prank(PORTAL);
        vm.expectRevert(ArgusErrors.PoolAlreadySet.selector);
        token.setMainPool(address(p2));
    }

    /// @dev A pool against anything but Arc's native-USDC view would mis-scale
    ///      every proceeds figure by 1e12, silently.
    function test_setMainPool_rejectsNonUsdcPair() public {
        ArgusTaxToken t = ArgusTaxToken(payable(Clones.clone(address(impl))));
        t.initialize(_params(500, 500, 0, address(tracker)));
        MockV3Pool wrong = new MockV3Pool(address(this), true, _sqrtPriceX96(true), 1e18);

        vm.prank(PORTAL);
        vm.expectRevert(ArgusErrors.ZeroAddress.selector);
        t.setMainPool(address(wrong));
    }

    function test_graduate_requiresPoolAndPortal() public {
        ArgusTaxToken t = ArgusTaxToken(payable(Clones.clone(address(impl))));
        t.initialize(_params(500, 500, 0, address(tracker)));

        vm.prank(PORTAL);
        vm.expectRevert(ArgusErrors.PoolNotSet.selector);
        t.graduate();

        vm.expectRevert(ArgusErrors.OnlyPortal.selector);
        t.graduate();
    }

    // -----------------------------------------------------------------------
    // Owner surface: exactly two functions, both harmless
    // -----------------------------------------------------------------------

    function test_reduceTaxes_isDownOnly() public {
        vm.prank(CREATOR);
        token.reduceTaxes(400, 300);
        (uint16 buyBps, uint16 sellBps) = token.currentTaxes();
        assertEq(buyBps, 400);
        assertEq(sellBps, 300);

        vm.prank(CREATOR);
        vm.expectRevert(ArgusErrors.TaxesNotDownOnly.selector);
        token.reduceTaxes(401, 300);

        vm.prank(CREATOR);
        vm.expectRevert(ArgusErrors.TaxesNotDownOnly.selector);
        token.reduceTaxes(400, 301);
    }

    function test_reduceTaxes_mayGoToZero() public {
        vm.prank(CREATOR);
        token.reduceTaxes(0, 0);
        (uint16 buyBps, uint16 sellBps) = token.currentTaxes();
        assertEq(buyBps + sellBps, 0);

        vm.prank(address(pool));
        token.transfer(ALICE, 1_000e18);
        assertEq(token.accumulatedTax(), 0);
    }

    function test_reduceTaxes_onlyOwner() public {
        vm.prank(ALICE);
        vm.expectRevert(ArgusErrors.OnlyOwner.selector);
        token.reduceTaxes(0, 0);
    }

    function test_renounce_leavesNoPrivilegedFunction() public {
        vm.prank(CREATOR);
        token.renounce();
        assertEq(token.owner(), address(0));

        vm.prank(CREATOR);
        vm.expectRevert(ArgusErrors.OnlyOwner.selector);
        token.reduceTaxes(0, 0);

        vm.prank(CREATOR);
        vm.expectRevert(ArgusErrors.OnlyOwner.selector);
        token.renounce();
    }

    /// @dev §10: no owner function can raise taxes, change wallets, pause,
    ///      blacklist, or mint. Asserted by absence - none of these selectors
    ///      exist, so the call falls through to a fallback the contract does not
    ///      have.
    function test_noPauseBlacklistMintOrWalletChangeExists() public {
        string[10] memory signatures = [
            "mint(address,uint256)",
            "pause()",
            "unpause()",
            "setBlacklist(address,bool)",
            "blacklist(address)",
            "setCreatorWallet(address)",
            "setTaxProcessor(address)",
            "setDividendTracker(address)",
            "setTaxes(uint16,uint16)",
            "transferOwnership(address)"
        ];
        for (uint256 i; i < signatures.length; ++i) {
            (bool ok,) = address(token).call(abi.encodeWithSignature(signatures[i], address(1), 1));
            assertFalse(ok, signatures[i]);
        }
    }

    // -----------------------------------------------------------------------
    // The tracker must never be able to brick a trade
    // -----------------------------------------------------------------------

    function test_revertingTracker_buysAndSellsStillSucceed() public {
        RevertingTracker bad = new RevertingTracker();
        processor = new MockTaxProcessor();
        token = ArgusTaxToken(payable(Clones.clone(address(impl))));
        pool = new MockV3Pool(
            address(token), true, _sqrtPriceX96(true), uint128(Math.sqrt(POOL_TOKENS * POOL_USDC6))
        );
        vm.deal(address(pool), 1_000_000e18);
        token.initialize(_params(500, 500, 0, address(bad)));

        vm.startPrank(PORTAL);
        token.setMainPool(address(pool));
        token.graduate();
        token.transfer(address(pool), POOL_TOKENS);
        token.transfer(ALICE, 100_000_000e18);
        vm.stopPrank();

        vm.expectEmit(true, false, false, false, address(token));
        emit ArgusTaxToken.ShareSyncFailed(ALICE);
        vm.prank(address(pool));
        token.transfer(ALICE, 1_000_000e18);
        assertEq(token.accumulatedTax(), 50_000e18, "buy still taxed");

        vm.prank(ALICE);
        token.transfer(address(pool), 1_000_000e18);
        assertEq(token.accumulatedTax(), 100_000e18, "sell still taxed");

        // And through a real swap, where the hook runs inside the pool lock.
        MockSwapRouter router = new MockSwapRouter();
        vm.prank(ALICE);
        token.approve(address(router), 1_000_000e18);
        vm.prank(ALICE);
        router.sell(address(pool), address(token), 1_000_000e18, true);
    }

    function test_gasBurningTracker_cannotGriefTrades() public {
        GasBurningTracker bad = new GasBurningTracker();
        processor = new MockTaxProcessor();
        token = ArgusTaxToken(payable(Clones.clone(address(impl))));
        pool = new MockV3Pool(
            address(token), true, _sqrtPriceX96(true), uint128(Math.sqrt(POOL_TOKENS * POOL_USDC6))
        );
        vm.deal(address(pool), 1_000_000e18);
        token.initialize(_params(500, 500, 0, address(bad)));

        vm.startPrank(PORTAL);
        token.setMainPool(address(pool));
        token.graduate();
        token.transfer(address(pool), POOL_TOKENS);
        token.transfer(ALICE, 100_000_000e18);
        vm.stopPrank();

        uint256 gasBefore = gasleft();
        vm.prank(address(pool));
        token.transfer(ALICE, 1_000_000e18);
        uint256 spent = gasBefore - gasleft();

        assertEq(token.accumulatedTax(), 50_000e18, "trade must still settle");
        // One capped leg (the buyer; the pool leg is skipped) plus the transfer.
        assertLt(spent, 400_000, "gas cap did not hold");
    }

    /// @dev A tracker that tries to swapBack mid-swap. `swapBack()` reaches
    ///      `pool.swap()` while the pool's own lock is held, reverts, and the
    ///      try/catch swallows it - the trade completes either way.
    function test_trackerReenteringSwapBack_cannotBreakTheTrade() public {
        ReenteringTracker bad = new ReenteringTracker();
        processor = new MockTaxProcessor();
        token = ArgusTaxToken(payable(Clones.clone(address(impl))));
        bad.setToken(address(token));
        pool = new MockV3Pool(
            address(token), true, _sqrtPriceX96(true), uint128(Math.sqrt(POOL_TOKENS * POOL_USDC6))
        );
        vm.deal(address(pool), 1_000_000e18);
        token.initialize(_params(500, 500, 0, address(bad)));

        vm.startPrank(PORTAL);
        token.setMainPool(address(pool));
        token.graduate();
        token.transfer(address(pool), POOL_TOKENS);
        token.transfer(ALICE, 100_000_000e18);
        token.transfer(address(token), 10_000_000e18); // pot well over threshold
        vm.stopPrank();

        MockSwapRouter router = new MockSwapRouter();
        vm.prank(ALICE);
        token.approve(address(router), 1_000_000e18);
        vm.prank(ALICE);
        router.sell(address(pool), address(token), 1_000_000e18, true);

        assertEq(token.balanceOf(ALICE), 100_000_000e18 - 1_050_000e18, "sell did not settle");
    }

    /// @dev §10: "swapBack() reverts cleanly mid-pool-lock - must revert, not
    ///      corrupt." Here nothing swallows it, so the whole transaction unwinds.
    function test_swapBackFromInsideSwapCallback_reverts() public {
        _fundAccumulator(10_000_000e18);
        MockSwapRouter router = new MockSwapRouter();
        router.setReenterSwapBackOn(address(token));

        vm.prank(ALICE);
        token.approve(address(router), 1_000_000e18);
        vm.prank(ALICE);
        vm.expectRevert(bytes("LOK"));
        router.sell(address(pool), address(token), 1_000_000e18, _sellDirection());
    }

    /// @dev The tracker discovers `mainPool` lazily and that discovery is its
    ///      most expensive path. The token retires it by pushing `syncPool()` the
    ///      moment it knows the pool, and again at graduation because the tracker
    ///      may not have been initialized at launch.
    function test_syncPool_isPushedToTheTrackerAtLaunch() public view {
        assertEq(tracker.syncCalls(), 2, "syncPool not pushed at setMainPool and graduate");
    }

    /// @dev `syncPool` is an optimisation the tracker offers, not part of the
    ///      interface the token is written against. A tracker without it must not
    ///      be able to fail a launch.
    function test_trackerWithoutSyncPool_cannotFailTheLaunch() public {
        RevertingTracker noSync = new RevertingTracker();
        processor = new MockTaxProcessor();
        ArgusTaxToken t = ArgusTaxToken(payable(Clones.clone(address(impl))));
        MockV3Pool p = new MockV3Pool(address(t), true, _sqrtPriceX96(true), 1e18);
        t.initialize(_params(500, 500, 0, address(noSync)));

        vm.startPrank(PORTAL);
        t.setMainPool(address(p));
        t.graduate();
        vm.stopPrank();

        assertEq(t.mainPool(), address(p));
        assertTrue(t.graduated());
    }

    /// @dev The processor's buyback names DEAD as the pool's swap recipient, so
    ///      the burned tokens arrive `from == mainPool` - a BUY on this side. DEAD
    ///      must stay exempt or the buy tax skims the burn.
    function test_buybackToDeadArrivesUntaxed() public {
        _launch(1_000, 1_000, 0);
        uint256 amount = 1_000_000e18;
        uint256 potBefore = token.accumulatedTax();

        vm.prank(address(pool));
        token.transfer(ArgusConstants.DEAD, amount);

        assertEq(token.balanceOf(ArgusConstants.DEAD), amount, "burn was skimmed");
        assertEq(token.accumulatedTax(), potBefore, "buyback paid buy tax");
    }

    function test_tracker_seesPostTransferBalances() public {
        vm.prank(ALICE);
        token.transfer(BOB, 1_000e18);
        assertEq(tracker.shares(ALICE), token.balanceOf(ALICE));
        assertEq(tracker.shares(BOB), token.balanceOf(BOB));
        // Pools earn nothing, so they are never pushed to the tracker.
        assertEq(tracker.shares(address(pool)), 0);
    }

    // -----------------------------------------------------------------------
    // Swap-back
    // -----------------------------------------------------------------------

    function test_swapBack_belowThresholdReverts() public {
        _fundAccumulator(token.swapBackThreshold() - 1);
        vm.expectRevert(ArgusErrors.BelowSwapBackThreshold.selector);
        token.swapBack();
    }

    function test_swapBack_beforeGraduationReverts() public {
        ArgusTaxToken t = ArgusTaxToken(payable(Clones.clone(address(impl))));
        t.initialize(_params(500, 500, 0, address(tracker)));
        vm.expectRevert(ArgusErrors.PoolNotSet.selector);
        t.swapBack();
    }

    function test_swapBack_paysBountyAndForwardsTheRest() public {
        uint256 potTokens = 5_000_000e18;
        _fundAccumulator(potTokens);

        uint256 keeperBefore = KEEPER.balance;
        vm.prank(KEEPER);
        uint256 proceeds = token.swapBack();

        assertGt(proceeds, 0, "no proceeds");
        assertEq(token.accumulatedTax(), 0, "pot not drained");
        assertEq(token.balanceOf(address(token)), 0);

        uint256 bounty = (proceeds * ArgusConstants.SWAPBACK_BOUNTY_BPS) / 10_000;
        assertEq(KEEPER.balance - keeperBefore, bounty, "bounty");
        assertEq(processor.receivedNative18(), proceeds - bounty, "processor share");
        assertEq(address(token).balance, 0, "token should hold no native afterwards");
    }

    /// @dev Proceeds are a clean 1e12 multiple in native terms because Arc pays
    ///      USDC at 6dp and mirrors it onto the native balance. Nothing here
    ///      unwraps anything - there is no WETH on Arc to unwrap.
    function test_swapBack_proceedsAreExactlyOneE12Multiples() public {
        _fundAccumulator(5_000_000e18);
        uint256 proceeds = token.swapBack();
        assertTrue(ArgusUnits.isRepresentable(proceeds), "proceeds are not a 1e12 multiple");
    }

    function test_swapBack_worksWhenTheTokenIsToken1() public {
        argusIsToken0 = false;
        _launch(500, 500, 0);
        assertFalse(token.tokenIsToken0());

        _fundAccumulator(5_000_000e18);
        uint256 proceeds = token.swapBack();
        assertGt(proceeds, 0);
        assertEq(token.accumulatedTax(), 0);
        assertGt(processor.receivedNative18(), 0);
    }

    function test_swapBack_fillFloorRejectsABadFill() public {
        _fundAccumulator(5_000_000e18);
        pool.setHaircutBps(8_400); // just under the 85% floor
        vm.expectRevert(ArgusErrors.SlippageFloorBreached.selector);
        token.swapBack();
    }

    /// @dev The haircut stacks on top of the pool's own 1% fee and ~0.6% price
    ///      impact, so 90% at the pool is ~88% of spot at the token - comfortably
    ///      over the floor, where 84% is not. That gap is the guard's real
    ///      working range.
    function test_swapBack_fillFloorAcceptsANormalFill() public {
        _fundAccumulator(5_000_000e18);
        pool.setHaircutBps(9_000);
        uint256 proceeds = token.swapBack();
        assertGt(proceeds, 0);
    }

    function test_swapBack_rejectsAPartialFill() public {
        _fundAccumulator(5_000_000e18);
        pool.setFillBps(5_000);
        vm.expectRevert(ArgusErrors.SlippageFloorBreached.selector);
        token.swapBack();
    }

    /// @dev The deadlock fix. With the pool thinned to a hundredth, the whole pot
    ///      would blow far past the slippage floor in one sell; the cap turns it
    ///      into slices instead of a permanent stall, and each slice still clears
    ///      the floor.
    function test_swapBack_capsSizeAgainstPoolLiquidityAndStillDrains() public {
        uint128 thinLiquidity = uint128(Math.sqrt(POOL_TOKENS * POOL_USDC6) / 100);
        pool.setLiquidity(thinLiquidity);

        uint256 potTokens = 20_000_000e18;
        _fundAccumulator(potTokens);

        uint256 firstSlice;
        {
            uint256 before = token.accumulatedTax();
            token.swapBack();
            firstSlice = before - token.accumulatedTax();
        }
        assertGt(firstSlice, 0, "nothing sold");
        assertLt(firstSlice, potTokens, "cap did not bind");

        // And it fully drains: repeated calls chew all the way down to the
        // residual below the threshold, without any of them tripping their own
        // slippage guard. "It got halfway" would not be the claim the cap is
        // there to make.
        for (uint256 i; i < 400 && token.accumulatedTax() >= token.swapBackThreshold(); ++i) {
            token.swapBack();
        }
        assertLt(token.accumulatedTax(), token.swapBackThreshold(), "pot could not drain to the residual");
    }

    /// @dev A keeper that cannot be paid forfeits its bounty. It must not be
    ///      able to revert the only route the tax pot has out.
    function test_swapBack_unpayableBountyIsForwardedNotReverted() public {
        _fundAccumulator(5_000_000e18);
        BountyRejecter rejecter = new BountyRejecter();

        rejecter.go(address(token));

        assertEq(token.accumulatedTax(), 0, "swap-back should still have run");
        assertEq(address(rejecter).balance, 0, "rejecter cannot have been paid");
        assertEq(address(token).balance, 0, "forfeited bounty was stranded");
        assertGt(processor.receivedNative18(), 0, "processor got nothing");
    }

    /// @dev The bounty payout is the one place `swapBack` hands control to an
    ///      arbitrary caller. Thin the pool so the pot only partly drains, which
    ///      leaves the reentrant call otherwise eligible - the guard is then the
    ///      only thing stopping it.
    /// @dev The case the automatic cap cannot see. The pool advertises full
    ///      in-range liquidity, so the cap sizes a 40M-token slice, but the book
    ///      is 50x thinner past the tick - the no-arg call trips its own floor and
    ///      would keep tripping it forever. A caller who can see that picks a
    ///      slice that clears.
    function test_swapBack_sizedCallEscapesAConcentratedPosition() public {
        uint128 reported = uint128(Math.sqrt(POOL_TOKENS * POOL_USDC6));
        pool.setSwapLiquidity(reported / 50);
        _fundAccumulator(45_000_000e18);

        vm.expectRevert(ArgusErrors.SlippageFloorBreached.selector);
        token.swapBack();

        uint256 potBefore = token.accumulatedTax();
        uint256 proceeds = token.swapBack(1_000_000e18, 0);

        assertGt(proceeds, 0, "sized call returned nothing");
        assertEq(potBefore - token.accumulatedTax(), 1_000_000e18, "wrong slice sold");
        assertGt(processor.receivedNative18(), 0, "processor got nothing");
    }

    /// @dev The trigger is a pure function of price with no memory. There used
    ///      to be a §6 controller here that ratcheted a stored threshold 1% per
    ///      swap-back, which meant the trigger depended on trade history and
    ///      could be walked around by anyone willing to pay gas. Returning to the
    ///      same price must now return the same threshold, whatever happened in
    ///      between.
    function test_trigger_hasNoHysteresis() public {
        uint160 startPrice = pool.sqrtPriceX96();
        uint256 before = token.swapBackThreshold();

        _fundAccumulator(5_000_000e18);
        token.swapBack();
        pool.setSqrtPriceX96(uint160(uint256(startPrice) / 3));
        _fundAccumulator(5_000_000e18);
        token.swapBack();

        pool.setSqrtPriceX96(startPrice);
        assertEq(token.swapBackThreshold(), before, "trigger carries state across swap-backs");
    }

    function test_swapBack_sizedCallStillRequiresTheThreshold() public {
        _fundAccumulator(token.swapBackThreshold() - 1);
        vm.expectRevert(ArgusErrors.BelowSwapBackThreshold.selector);
        token.swapBack(1_000e18, 0);
    }

    function test_swapBack_zeroSizeReverts() public {
        _fundAccumulator(5_000_000e18);
        vm.expectRevert(ArgusErrors.NothingToSwapBack.selector);
        token.swapBack(0, 0);
    }

    function test_swapBack_isNonReentrant() public {
        pool.setLiquidity(uint128(Math.sqrt(POOL_TOKENS * POOL_USDC6) / 200));
        _fundAccumulator(50_000_000e18);

        ReenteringKeeper keeper = new ReenteringKeeper();
        keeper.go(address(token));

        assertFalse(keeper.reentrySucceeded(), "reentrant swapBack got through");
        assertEq(
            bytes4(keeper.reentryError()),
            ReentrancyGuard.ReentrancyGuardReentrantCall.selector,
            "reverted for the wrong reason"
        );
        assertGt(token.accumulatedTax(), token.swapBackThreshold(), "pot fully drained");
    }

    function test_swapCallback_rejectsUnexpectedCaller() public {
        vm.expectRevert(ArgusErrors.UnexpectedCallback.selector);
        token.uniswapV3SwapCallback(1e18, -1e6, "");

        vm.prank(address(pool));
        vm.expectRevert(ArgusErrors.UnexpectedCallback.selector);
        token.uniswapV3SwapCallback(1e18, -1e6, "");
    }

    /// @dev Anything native that lands here by another route leaves with the next
    ///      swap-back. There is no sweep function, so this is the only exit.
    function test_swapBack_forwardsStrandedNative() public {
        vm.deal(address(token), 7e18);
        _fundAccumulator(5_000_000e18);

        uint256 proceeds = token.swapBack();
        uint256 bounty = (proceeds * ArgusConstants.SWAPBACK_BOUNTY_BPS) / 10_000;
        assertEq(processor.receivedNative18(), proceeds + 7e18 - bounty, "stranded native stuck");
        assertEq(address(token).balance, 0);
    }

    // -----------------------------------------------------------------------
    // JIT dividend capture, and the caller's own floor
    // -----------------------------------------------------------------------

    /// @dev Between a swap-back and whoever calls `dispatch()` next, the pending
    ///      dividend deposit is an unowned prize: buy just before the dispatch,
    ///      take a pro-rata share of a deposit you contributed nothing to, sell
    ///      straight after. The float that needs is proportional to the
    ///      undispatched pot, so it grows the longer nobody calls it.
    ///      Dispatching here caps the prize at one swap-back of accrual.
    function test_swapBack_dispatchesImmediatelyToCapTheJitPrize() public {
        _fundAccumulator(5_000_000e18);
        assertEq(processor.dispatchCalls(), 0);

        token.swapBack();

        assertEq(processor.dispatchCalls(), 1, "dispatch was not called");
        assertGt(processor.receivedNative18(), 0, "proceeds never arrived");
    }

    /// @dev The try/catch is mandatory, not defensive. `dispatch` pushes to a
    ///      creator wallet and swaps the burn bucket; if any of that reverting
    ///      could revert the swap-back, a griefer could seal the tax pot's only
    ///      exit by making one destination fail.
    function test_swapBack_survivesARevertingDispatch() public {
        _fundAccumulator(5_000_000e18);
        processor.setDispatchReverts(true);

        vm.expectEmit(false, false, false, false, address(token));
        emit ArgusTaxToken.DispatchFailed();
        uint256 proceeds = token.swapBack();

        assertGt(proceeds, 0, "swap-back must still succeed");
        assertEq(token.accumulatedTax(), 0, "pot must still have drained");
        assertGt(processor.receivedNative18(), 0, "proceeds must still have moved");
        assertEq(processor.dispatchCalls(), 0, "dispatch should have failed, not run");
    }

    function test_swapBack_minOutRevertsWhenProceedsFallShort() public {
        // 5M tokens at the fixture's $0.0001 is about $500 of value.
        _fundAccumulator(5_000_000e18);

        vm.expectRevert(ArgusErrors.SlippageFloorBreached.selector);
        token.swapBack(type(uint256).max, 1_000e18);

        uint256 proceeds = token.swapBack(type(uint256).max, 100e18);
        assertGt(proceeds, 100e18, "a floor the fill clears must pass");
    }

    /// @dev `minOut` only ever tightens. A caller cannot pass 0 to slip past the
    ///      automatic fill floor, which is what makes it safe to expose at all.
    function test_swapBack_minOutCannotLoosenTheFillFloor() public {
        _fundAccumulator(5_000_000e18);
        pool.setHaircutBps(8_400); // under the fill floor

        vm.expectRevert(ArgusErrors.SlippageFloorBreached.selector);
        token.swapBack(type(uint256).max, 0);
    }

    // -----------------------------------------------------------------------
    // Quote-value trigger
    // -----------------------------------------------------------------------

    /// @dev The trigger is $10 of quote value. Asserted against the pool's
    ///      RESERVES rather than by re-running the contract's sqrtP arithmetic,
    ///      so this is an independent check and not the formula agreeing with
    ///      itself: the fixture pool holds 800M tokens against $80k, so a token
    ///      is worth $0.0001 and $10 is 100,000 tokens.
    function test_trigger_firesAtTenDollarsOfValue() public view {
        uint256 expected = (ArgusConstants.MIN_SWAPBACK_VALUE_USDC6 * POOL_TOKENS) / POOL_USDC6;
        assertEq(expected, 100_000e18, "fixture arithmetic drifted");
        assertApproxEqRel(token.swapBackThreshold(), expected, 1e15, "trigger is not $10");
    }

    /// @dev The whole point of the redesign: the DOLLAR value of the trigger does
    ///      not move with price, so the token amount must move inversely with it.
    ///      Under the old supply-denominated rule this number was constant and
    ///      its dollar value was what moved - $1 at a $2.5k FDV, $20,000 at $50M.
    function test_trigger_tokenAmountScalesInverselyWithPrice() public {
        // Both moves are set from the SAME saved spot, not chained off the
        // already-mutated price - sqrtP is squared to get price, so chaining
        // compounds in a way that is easy to reason about wrongly.
        uint160 spot = pool.sqrtPriceX96();
        uint256 atSpot = token.swapBackThreshold();

        // sqrtP x2 -> price x4 -> $10 buys a quarter of the tokens.
        pool.setSqrtPriceX96(uint160(uint256(spot) * 2));
        assertApproxEqRel(token.swapBackThreshold(), atSpot / 4, 1e15, "did not scale with price");

        // sqrtP /2 -> price /4 -> $10 buys four times the tokens.
        pool.setSqrtPriceX96(uint160(uint256(spot) / 2));
        assertApproxEqRel(token.swapBackThreshold(), atSpot * 4, 1e15, "did not scale downward");
    }

    function test_trigger_blocksBelowAndAllowsAtTheThreshold() public {
        uint256 threshold = token.swapBackThreshold();

        _fundAccumulator(threshold - 1);
        vm.expectRevert(ArgusErrors.BelowSwapBackThreshold.selector);
        token.swapBack();

        _fundAccumulator(1);
        assertEq(token.accumulatedTax(), threshold, "harness did not land on the threshold");
        assertGt(token.swapBack(), 0, "exactly-at-threshold must be allowed");
    }

    /// @dev A pool manipulated to an absurd price could otherwise satisfy a $10
    ///      valuation with dust. The floor binds instead.
    function test_trigger_dustGuardFloorsAnAbsurdValuation() public {
        // Price high enough that $10 is worth far less than one token.
        pool.setSqrtPriceX96(uint160(uint256(pool.sqrtPriceX96()) * 1e6));
        assertEq(token.swapBackThreshold(), token.minSwapBackTokens(), "floor did not bind");

        _fundAccumulator(token.minSwapBackTokens() - 1);
        vm.expectRevert(ArgusErrors.BelowSwapBackThreshold.selector);
        token.swapBack();
    }

    /// @dev A batch reader sweeping every Argus token must not blow up on one that
    ///      has not graduated, so this sentinels rather than reverting.
    function test_trigger_returnsSentinelBeforeAPoolIsSet() public {
        ArgusTaxToken t = ArgusTaxToken(payable(Clones.clone(address(impl))));
        t.initialize(_params(500, 500, 0, address(tracker)));
        assertEq(t.swapBackThreshold(), type(uint256).max, "should sentinel, not revert");
    }

    /// @dev The controller is gone, so no event reports it and no storage holds
    ///      it. Asserted by absence: none of these selectors exist.
    function test_trigger_hasNoControllerSurfaceLeft() public {
        // Pre-removal names on purpose: these are what the deleted controller
        // exposed, and the assertion is that none of them came back.
        string[3] memory gone = ["liqRefOutPerToken()", "liquidationCeiling()", "liquidationFloor()"];
        for (uint256 i; i < gone.length; ++i) {
            (bool ok,) = address(token).call(abi.encodeWithSignature(gone[i]));
            assertFalse(ok, gone[i]);
        }
    }

    // -----------------------------------------------------------------------
    // Invariant
    // -----------------------------------------------------------------------

    /// @dev §10: `sum(balances) == totalSupply` across mixed buy, sell and
    ///      surcharge paths. A skim that credits the wrong side, or a surcharge
    ///      that debits twice, shows up here and nowhere else.
    function testFuzz_balancesAlwaysSumToTotalSupply(uint96[8] calldata raw, uint8 modes) public {
        _launch(700, 900, 0);

        for (uint256 i; i < raw.length; ++i) {
            uint256 mode = (uint256(modes) >> (i % 8)) & 1;
            if (i % 4 == 0) {
                uint256 amount = bound(uint256(raw[i]), 0, token.balanceOf(address(pool)));
                vm.prank(address(pool));
                token.transfer(ALICE, amount);
            } else if (i % 4 == 1) {
                uint256 amount = bound(uint256(raw[i]), 0, token.balanceOf(ALICE));
                vm.prank(ALICE);
                token.transfer(address(pool), amount);
            } else if (i % 4 == 2) {
                address from = mode == 0 ? ALICE : BOB;
                address to = mode == 0 ? BOB : ALICE;
                uint256 amount = bound(uint256(raw[i]), 0, token.balanceOf(from));
                vm.prank(from);
                token.transfer(to, amount);
            } else {
                uint256 amount = bound(uint256(raw[i]), 0, token.balanceOf(BOB));
                vm.prank(BOB);
                token.transfer(address(pool), amount);
            }
        }

        address[7] memory holders =
            [ALICE, BOB, PORTAL, address(pool), address(token), address(processor), ArgusConstants.DEAD];
        uint256 sum;
        for (uint256 i; i < holders.length; ++i) {
            sum += token.balanceOf(holders[i]);
        }
        assertEq(sum, token.totalSupply(), "supply leaked");
    }
}
