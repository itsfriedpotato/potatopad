// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {console2} from "forge-std/console2.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {IUniswapV3Factory, IUniswapV3Pool} from "../../src/interfaces/IUniswapV3.sol";
import {ArgusConstants} from "../../src/types/ArgusTypes.sol";
import {ArgusUnits} from "../../src/libraries/ArgusUnits.sol";
import {TickMath} from "../../src/libraries/TickMath.sol";
import {Arc} from "../utils/Arc.sol";
import {ArcPoolFixture, ISwapRouter02} from "../utils/ArcPoolFixture.sol";
import {
    ArcPrecompiles,
    GasBurningTracker,
    GasGriefingReceiver,
    MockToken,
    NativeRejector,
    RawPoolSwapper,
    ReentrantClaimer,
    RevertingTracker,
    SwapCallbackReentrant
} from "../utils/Fixtures.sol";

/// @notice Proves {ArcPoolFixture} itself, before anything is built on it.
///
/// @dev Deliberately runs against a plain untaxed ERC-20. If one of these goes
///      red while ArgusTaxToken is under construction, the cause is the harness or
///      Arc, never the token - which is the only way this suite is worth having.
///
///      THE ARC-SPECIFIC SURPRISES, in the order they bit:
///
///      1. Nothing worked at all. Arc's USDC view at `0x3600...0000` keeps no
///         balances; it forwards every mutation to a precompile at
///         `0x1800...0000` whose code is the single byte `0xef`. revm cannot
///         execute that, so a plain `transfer` died with `OpcodeNotFound` and
///         ate the entire gas limit. Every swap and every mint died with it.
///         Fixed by etching {ArcNativeUsdcShim}, which needs
///         `vm.allowCheatcodes` or it reverts with "cheatcodes are not enabled".
///
///      2. A SECOND precompile, at `0x1800...0001`, answers
///         `isBlocklisted(address)` - Arc enforces sanctions inside the EVM.
///         `transferFrom` consults it on the SPENDER and on nobody else (one
///         call, one argument: not `from`, not `to`); `transfer` never asks. It
///         arrives as a STATICCALL, so that shim has to be a pure reader.
///         SCOPE: that is the CONTRACT-level list only. Arc's node-level list
///         on NATIVE value transfers sits below the EVM, is not emulated here,
///         and is the one that governs dividend payouts - so flipping this shim
///         proves nothing about a payout. Use {NativeRejector} for those.
///
///      3. `totalSupply()` on `0x3600` is a precompile call too, so it reverts
///         under fork unless shimmed. Do not build anything on it.
///
///      4. `vm.deal` already agrees with the ERC-20 view without any help:
///         `vm.deal(x, 1000e18)` gives `balanceOf(x) == 1000e6`. Only the
///         MUTATING paths need the shim.
///
///      5. Cheatcode writes made inside the shim do NOT unwind with a reverting
///         frame - `vm.deal` is not journaled. So a reverted swap leaves the
///         pool's USDC balance moved while its token balance rolls back. This
///         is the trap most likely to waste someone's afternoon; the fix is
///         {ArcPoolFixture-callAndRollBack} and both halves are proven below.
///
///      6. The UniversalRouter on Arc is the v2 build and locks itself with
///         `TSTORE`, so under this repo's `evm_version = "shanghai"` its
///         `execute` dies at the first opcode with `NotActivated`. Arc's own
///         node handles `TSTORE`/`TLOAD` and `MCOPY` perfectly well - probed
///         directly - so this is a foundry.toml choice, not a chain limit. The
///         two tests that need it skip rather than fail, and light up on their
///         own under `--evm-version cancun`.
///
///      7. `setUp()` AND THE TEST BODY RUN AT DIFFERENT EVM SPECS. `setUp`
///         inherits the forked chain's (Arc: transient storage yes), the test
///         body uses `foundry.toml`'s (shanghai: no). A capability probed in
///         `setUp` and cached therefore answers the wrong question and reads
///         `true` right up until the test body proves otherwise - which is
///         exactly how surprise 6 hid for an hour. {hasTransientStorage} is
///         deliberately uncached for this reason, and anything else that
///         sniffs EVM features has the same trap waiting for it.
contract ArcPoolTest is ArcPoolFixture {
    uint256 internal constant TOTAL_SUPPLY = 1_000_000_000e18;

    /// @dev USDC units per whole token: 100 = $0.0001, a $100k cap on 1B supply.
    ///      Chosen so the 1e12 decimal gap between the two sides is wide enough
    ///      that getting it backwards could not possibly look plausible.
    uint256 internal constant PRICE_USDC6 = 100;

    uint256 internal constant LP_TOKENS = 500_000_000e18;
    /// @dev The exact counter-value of LP_TOKENS at PRICE_USDC6, so a full-range
    ///      mint consumes both sides nearly completely.
    uint256 internal constant LP_USDC6 = 50_000e6;

    uint256 internal constant BUY_USDC6 = 100e6; // $100
    uint256 internal constant SELL_TOKENS = 1_000_000e18; // ~$100 of token

    MockToken internal token;
    address internal pool;
    uint256 internal positionId;

    address internal lp = makeAddr("lp");
    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");

    function setUp() public {
        setUpArcFork();

        token = new MockToken("Argus Harness Token", "ARKH", TOTAL_SUPPLY);
        vm.label(address(token), "ARKH");
        token.transfer(lp, LP_TOKENS);
        fundUsdc6(lp, LP_USDC6);

        pool = createAndInitPool(address(token), 1e18, PRICE_USDC6);
        (positionId,,,) = mintFullRange(address(token), LP_TOKENS, LP_USDC6, lp);
    }

    /*//////////////////////////////////////////////////////////////
                        THE HARNESS'S OWN PLUMBING
    //////////////////////////////////////////////////////////////*/

    /// @dev The bounds are computed by truncating division, which rounds TOWARD
    ///      ZERO. Rounding the other way on the negative side would produce
    ///      -887400, outside MIN_TICK, and `mint` would revert with "T".
    function test_fullRangeTicksSitOnSpacingAndInBounds() public pure {
        assertEq(MIN_FULL_TICK, -887_200, "lower bound moved");
        assertEq(MAX_FULL_TICK, 887_200, "upper bound moved");
        assertEq(MIN_FULL_TICK % Arc.SPACING_1PCT, 0, "lower off-spacing");
        assertEq(MAX_FULL_TICK % Arc.SPACING_1PCT, 0, "upper off-spacing");
        assertGe(MIN_FULL_TICK, TickMath.MIN_TICK, "lower out of range");
        assertLe(MAX_FULL_TICK, TickMath.MAX_TICK, "upper out of range");
    }

    /// @dev Ordering is computed, never assumed, because a Foundry CREATE
    ///      address can land either side of `0x3600...`. This records which side
    ///      it actually landed on for this suite, so a future reader knows the
    ///      other branch is untested here rather than unreachable.
    function test_tokenOrderingIsWhatTheFixtureComputed() public view {
        bool usdc0 = usdcIsToken0(address(token));
        assertEq(IUniswapV3Pool(pool).token0(), usdc0 ? Arc.USDC : address(token), "token0");
        assertEq(IUniswapV3Pool(pool).token1(), usdc0 ? address(token) : Arc.USDC, "token1");
    }

    /// @dev The branch the rest of this suite never takes. `Arc.USDC` is
    ///      `0x3600...`, so about one CREATE address in five sorts below it -
    ///      which makes the inverted ordering a coin flip on any given nonce,
    ///      not an exotic case. If {sqrtPriceX96For} or {usdc6PerToken18} had
    ///      the inversion backwards, a token that happened to deploy low would
    ///      get a pool priced upside down and every test on it would agree with
    ///      itself. Runs the price read-back and a real buy, because only the
    ///      buy can catch an inversion that the arithmetic is self-consistent
    ///      about.
    function test_theInvertedTokenOrderingIsPricedRightToo() public {
        MockToken low = deployMockTokenBelowUsdc("Low Argus Token", "LOWK", TOTAL_SUPPLY);
        assertLt(uint160(address(low)), uint160(Arc.USDC), "did not land below USDC");
        assertFalse(usdcIsToken0(address(low)), "fixture disagrees about ordering");

        address lowPool = createAndInitPool(address(low), 1e18, PRICE_USDC6);
        assertEq(IUniswapV3Pool(lowPool).token0(), address(low), "token0");
        assertEq(IUniswapV3Pool(lowPool).token1(), Arc.USDC, "token1");
        assertEq(usdc6PerToken18(lowPool), PRICE_USDC6, "price inverted on this ordering");

        address lp2 = makeAddr("lp2");
        low.transfer(lp2, LP_TOKENS);
        fundUsdc6(lp2, LP_USDC6);
        mintFullRange(address(low), LP_TOKENS, LP_USDC6, lp2);

        uint256 spot = spotTokensOutFor(lowPool, BUY_USDC6);
        assertApproxEqRel(spot, 1_000_000e18, 1e9, "spot maths drifted on this ordering");

        fundUsdc6(alice, BUY_USDC6);
        uint256 out = buyViaRouter02(address(low), alice, BUY_USDC6, 0);
        assertLe(out, spot * 99 / 100, "output beat the 1% fee");
        assertGe(out, spot * 98 / 100, "output far below spot - price is inverted");

        // And the raw path, whose `zeroForOne` flips with the ordering.
        RawPoolSwapper swapper = new RawPoolSwapper();
        fundUsdc6(address(swapper), BUY_USDC6);
        uint256 raw = buyViaRawPool(lowPool, address(low), swapper, BUY_USDC6, address(swapper));
        assertApproxEqRel(raw, out, 0.01e18, "raw path disagrees on this ordering");
        assertGt(sellViaRawPool(lowPool, address(low), swapper, raw, address(swapper)), 0);
    }

    function test_poolWasCreatedOnTheRealFactoryAndMinted() public view {
        assertEq(
            IUniswapV3Factory(Arc.V3_FACTORY).getPool(address(token), Arc.USDC, Arc.FEE_1PCT),
            pool,
            "factory does not know this pool"
        );
        assertEq(IUniswapV3Pool(pool).fee(), Arc.FEE_1PCT);
        assertEq(IUniswapV3Pool(pool).tickSpacing(), Arc.SPACING_1PCT);

        (uint160 sqrtPriceX96,,,,,, bool unlocked) = IUniswapV3Pool(pool).slot0();
        assertGt(sqrtPriceX96, 0, "not initialised");
        assertTrue(unlocked);

        assertGt(IUniswapV3Pool(pool).liquidity(), 0, "no liquidity in range");
        assertGt(positionId, 0, "no position minted");

        // The mint really moved both sides in, and the pool now holds them.
        assertGt(token.balanceOf(pool), LP_TOKENS * 99 / 100, "token side thin");
        assertGt(IERC20(Arc.USDC).balanceOf(pool), LP_USDC6 * 99 / 100, "usdc side thin");
    }

    /*//////////////////////////////////////////////////////////////
                          THE PRICE IS THE PRICE
    //////////////////////////////////////////////////////////////*/

    /// @dev Reads the price back OUT of `slot0`, which is the only version of
    ///      this check worth running. Asserting `sqrtPriceX96` equals what was
    ///      passed to `initialize` would pass just as happily on an inverted
    ///      price, and every test downstream would then be wrong in the same
    ///      direction - the exact failure {ArgusUnits} warns about.
    function test_priceReadBackOutOfSlot0MatchesIntent() public view {
        assertEq(usdc6PerToken18(pool), PRICE_USDC6, "pool is not at the intended price");
    }

    /// @dev The half of the price check that arithmetic cannot fake: money in,
    ///      tokens out. $100 at $0.0001/token is one million tokens, so an
    ///      inverted price or a stray 1e12 would be off by orders of magnitude,
    ///      not by a rounding unit.
    ///
    ///      Upper bound is exact rather than approximate: v3 takes its fee off
    ///      the INPUT, so output can never exceed 99% of spot on a 1% pool.
    ///      Anything above that would mean the fixture built the wrong tier.
    function test_aBuyReturnsWhatThePriceSays() public {
        // Approximate, at 1e-9. `sqrtPriceX96` is an integer square root, so
        // it sits a hair below the true value and everything derived from it
        // inherits ~1e-20 of relative slack. Demanding exact equality here
        // would be demanding the pool store a price it cannot represent.
        uint256 spot = spotTokensOutFor(pool, BUY_USDC6);
        assertApproxEqRel(spot, 1_000_000e18, 1e9, "spot maths drifted");

        fundUsdc6(alice, BUY_USDC6);
        uint256 out = buyViaRouter02(address(token), alice, BUY_USDC6, 0);

        assertLe(out, spot * 99 / 100, "output beat the 1% fee - wrong fee tier?");
        // The remaining ~0.2% is price impact against a $50k side.
        assertGe(out, spot * 98 / 100, "output far below spot - liquidity or price is wrong");
        assertEq(token.balanceOf(alice), out, "tokens did not reach the buyer");
    }

    function test_aSellReturnsWhatThePriceSays() public {
        uint256 spot = spotUsdcOutFor(pool, SELL_TOKENS);
        assertApproxEqRel(spot, 100e6, 1e9, "spot maths drifted");

        token.transfer(alice, SELL_TOKENS);
        uint256 out = sellViaRouter02(address(token), alice, SELL_TOKENS, 0);

        assertLe(out, spot * 99 / 100, "output beat the 1% fee");
        assertGe(out, spot * 98 / 100, "output far below spot");
        assertEq(IERC20(Arc.USDC).balanceOf(alice), out, "usdc did not reach the seller");
    }

    /*//////////////////////////////////////////////////////////////
                        PATH 1 - SWAPROUTER02
    //////////////////////////////////////////////////////////////*/

    /// @dev Pins the calldata shape empirically. The deployment carries
    ///      `exactInputSingle` at `0x04e45aaf` - the seven-field SwapRouter02
    ///      struct with NO deadline - and does not carry SwapRouter01's
    ///      `0x414bf389`, which is the same struct plus a deadline. Getting
    ///      these two the wrong way round produces a silent misdecode, not an
    ///      error, so it is asserted rather than commented.
    function test_swapRouter02CalldataShape() public {
        assertEq(
            ISwapRouter02.exactInputSingle.selector,
            bytes4(0x04e45aaf),
            "struct shape drifted from SwapRouter02"
        );

        // SwapRouter01's selector is not implemented here; an unknown selector
        // hits no function and no fallback, so it reverts.
        (bool ok,) = Arc.SWAP_ROUTER_02.call(abi.encodeWithSelector(bytes4(0x414bf389)));
        assertFalse(ok, "router answered SwapRouter01's selector - wrong router");
    }

    function test_buyAndSellThroughSwapRouter02() public {
        fundUsdc6(alice, BUY_USDC6);
        uint256 bought = buyViaRouter02(address(token), alice, BUY_USDC6, 0);
        assertGt(bought, 0);
        assertEq(alice.balance, 0, "buyer's usdc was not fully spent");

        uint256 got = sellViaRouter02(address(token), alice, bought, 0);
        assertGt(got, 0);
        assertEq(token.balanceOf(alice), 0, "seller's tokens were not fully spent");
        // A round trip through a 1% pool loses ~2% to fees alone.
        assertLt(got, BUY_USDC6, "round trip was free");
        assertGt(got, BUY_USDC6 * 95 / 100, "round trip lost far more than fees");
    }

    /*//////////////////////////////////////////////////////////////
                       PATH 2 - UNIVERSALROUTER
    //////////////////////////////////////////////////////////////*/

    /// @dev Pre-funds the router and passes `payerIsUser = false`. Routing
    ///      through Permit2 instead would test Permit2, not us, and would need a
    ///      signature scheme in every fixture.
    ///
    ///      Skips, rather than fails, when the run has no transient storage:
    ///      the path is proven and the harness is right, the compiler flag is
    ///      simply too old for the router. Red here would just train people to
    ///      ignore a red suite.
    function test_buyAndSellThroughUniversalRouter() public {
        vm.skip(!hasTransientStorage());

        fundUsdc6(alice, BUY_USDC6);
        uint256 bought = buyViaUniversalRouter(address(token), alice, BUY_USDC6, 0);
        assertGt(bought, 0);
        assertEq(token.balanceOf(alice), bought, "tokens did not reach the buyer");

        uint256 got = sellViaUniversalRouter(address(token), alice, bought, 0);
        assertGt(got, 0);
        assertEq(IERC20(Arc.USDC).balanceOf(alice), got, "usdc did not reach the seller");
    }

    /*//////////////////////////////////////////////////////////////
                        PATH 3 - RAW POOL.SWAP
    //////////////////////////////////////////////////////////////*/

    /// @dev The path that matters most, because it is the one
    ///      `ArgusTaxToken.swapBack()` takes: swap straight against the pool and
    ///      settle the callback out of your own balance.
    function test_buyAndSellThroughRawPoolSwap() public {
        RawPoolSwapper swapper = new RawPoolSwapper();
        vm.label(address(swapper), "RawPoolSwapper");

        fundUsdc6(address(swapper), BUY_USDC6);
        uint256 bought = buyViaRawPool(pool, address(token), swapper, BUY_USDC6, address(swapper));
        assertGt(bought, 0);
        assertEq(token.balanceOf(address(swapper)), bought, "tokens did not reach the swapper");

        uint256 got = sellViaRawPool(pool, address(token), swapper, bought, address(swapper));
        assertGt(got, 0);
        assertEq(IERC20(Arc.USDC).balanceOf(address(swapper)), got, "usdc did not come back");
    }

    /// @dev A pool that was not asked to call back must not be able to.
    ///      `ArgusTaxToken` needs the same guard or anyone can hand it a fake pool
    ///      and drain the tax accumulator through the callback.
    function test_rawSwapperRejectsUnsolicitedCallback() public {
        RawPoolSwapper swapper = new RawPoolSwapper();
        vm.expectRevert(abi.encodeWithSelector(RawPoolSwapper.UnexpectedCallback.selector, address(this)));
        swapper.uniswapV3SwapCallback(1, -1, "");
    }

    /// @dev The three paths are three ways of asking for the same thing, so from
    ///      identical state they must return an identical number. Snapshots make
    ///      "identical state" literal. If this ever diverges, one helper is
    ///      quietly doing something different - a wrong fee tier, a price limit
    ///      that truncated the swap - and every test built on that helper is
    ///      measuring the wrong thing.
    function test_allThreePathsAgreeFromIdenticalState() public {
        uint256 snap = vm.snapshotState();

        fundUsdc6(alice, BUY_USDC6);
        uint256 viaRouter02 = buyViaRouter02(address(token), alice, BUY_USDC6, 0);
        vm.revertToState(snap);

        bool universal = hasTransientStorage();
        uint256 viaUniversal;
        if (universal) {
            fundUsdc6(alice, BUY_USDC6);
            viaUniversal = buyViaUniversalRouter(address(token), alice, BUY_USDC6, 0);
            vm.revertToState(snap);
        }

        RawPoolSwapper swapper = new RawPoolSwapper();
        fundUsdc6(address(swapper), BUY_USDC6);
        uint256 viaRaw = buyViaRawPool(pool, address(token), swapper, BUY_USDC6, address(swapper));

        assertEq(viaRouter02, viaRaw, "SwapRouter02 and raw pool.swap disagree");
        if (universal) {
            assertEq(viaRouter02, viaUniversal, "SwapRouter02 and UniversalRouter disagree");
        }
    }

    /// @dev Doubles as proof that {vm.revertToState} restores balances the shim
    ///      moved - which is the whole basis of {callAndRollBack}. The three
    ///      buys above start from the same snapshot, so if snapshots did not
    ///      capture native balances they would each start from a drained
    ///      account and the equality would not hold.
    function test_snapshotsRestoreShimMovedBalances() public {
        fundUsdc6(alice, 1_000e6);
        uint256 snap = vm.snapshotState();

        vm.prank(alice);
        IERC20(Arc.USDC).transfer(bob, 400e6);
        assertEq(alice.balance, 600e18);

        vm.revertToState(snap);
        assertEq(alice.balance, 1_000e18, "snapshot did not restore the sender");
        assertEq(bob.balance, 0, "snapshot did not restore the recipient");
    }

    /*//////////////////////////////////////////////////////////////
                          THE DECIMAL INVARIANT
    //////////////////////////////////////////////////////////////*/

    /// @dev Holds STRICTLY, not approximately. The pool's USDC balance only ever
    ///      moves through ERC-20 transfers, which are whole 6dp units by
    ///      definition, so no dust can accumulate on the native side. The one
    ///      way to break it is to fund an actor with a non-1e12 multiple, which
    ///      {fundNative18} refuses to do.
    function test_decimalViewsStillAgreeAfterTrading() public {
        fundUsdc6(alice, BUY_USDC6);
        uint256 bought = buyViaRouter02(address(token), alice, BUY_USDC6, 0);
        sellViaRouter02(address(token), alice, bought / 2, 0);

        assertDecimalViewsAgree(pool);
        assertDecimalViewsAgree(alice);
        assertDecimalViewsAgree(Arc.SWAP_ROUTER_02);
        assertDecimalViewsAgree(Arc.UNIVERSAL_ROUTER);
    }

    function test_fundNative18RejectsAnUnrepresentableAmount() public {
        fundNative18(bob, 5 * ArgusUnits.SCALE);
        assertEq(IERC20(Arc.USDC).balanceOf(bob), 5);

        // Through an external call, because `expectRevert` needs the failure to
        // happen one frame down - an internal helper reverting in this frame is
        // reported as "call didn't revert at a lower depth".
        vm.expectRevert("ArcPoolFixture: not a 1e12 multiple");
        this.fundNative18External(bob, 5 * ArgusUnits.SCALE + 1);
    }

    function fundNative18External(address who, uint256 amountNative18) external {
        fundNative18(who, amountNative18);
    }

    /// @dev The whole harness in one number, against REAL liquidity rather than
    ///      a pool this file just built. At {FORK_BLOCK}, ten dollars into the
    ///      live STEVE/USDC pool buys exactly 38102678745599553694314 wei of
    ///      STEVE, by the raw path and by SwapRouter02 alike.
    ///
    ///      Worth pinning as an assertion rather than leaving as an observation:
    ///      it is a single canary for the fork block, the shim's fidelity, the
    ///      router's calldata shape and the two paths agreeing. If the shim ever
    ///      moved a wrong amount, or the block drifted, or the router turned out
    ///      to be something else, this is the line that says so - and it says so
    ///      without depending on anything this suite constructs.
    function test_liveReferencePoolGivesTheSameKnownNumberOnBothPaths() public {
        uint256 usdcIn6 = 10e6;
        uint256 expected = 38_102_678_745_599_553_694_314;
        uint256 snap = vm.snapshotState();

        RawPoolSwapper swapper = new RawPoolSwapper();
        fundUsdc6(address(swapper), usdcIn6);
        uint256 viaRaw = buyViaRawPool(Arc.REF_POOL, Arc.REF_TOKEN, swapper, usdcIn6, address(swapper));
        vm.revertToState(snap);

        fundUsdc6(alice, usdcIn6);
        uint256 viaRouter = buyViaRouter02(Arc.REF_TOKEN, alice, usdcIn6, 0);

        assertEq(viaRaw, expected, "raw pool.swap against live liquidity moved");
        assertEq(viaRouter, expected, "SwapRouter02 against live liquidity moved");
    }

    /// @dev Records the blocklist's exact reach, because the natural assumption
    ///      is wrong in a way that matters. The check is made on the SPENDER -
    ///      the `msg.sender` of `transferFrom` - and on nobody else: not `from`,
    ///      not `to`, and `transfer` does not ask at all. So blocking a holder
    ///      does not stop them moving their own USDC, and in a router swap the
    ///      party checked is the ROUTER, not the trader.
    ///
    ///      Scope, restated because this is where it gets over-trusted: this is
    ///      the CONTRACT-level list only. Arc's node-level list on native value
    ///      transfers is below the EVM, is not emulated here, and is the one
    ///      that governs dividend payouts. Nothing in this test says anything
    ///      about those - use {NativeRejector} for that.
    function test_blocklistIsCheckedOnTheSpenderAndOnlyOnTransferFrom() public {
        fundUsdc6(alice, 1_000e6);
        vm.prank(alice);
        IERC20(Arc.USDC).approve(address(this), type(uint256).max);

        // Blocking the SPENDER (this contract) stops transferFrom.
        blocklistShim.setBlocked(address(this), true);
        vm.expectRevert();
        IERC20(Arc.USDC).transferFrom(alice, bob, 1e6);

        // Blocking the OWNER of the funds does not: `transfer` never asks.
        blocklistShim.setBlocked(alice, true);
        vm.prank(alice);
        IERC20(Arc.USDC).transfer(bob, 1e6);
        assertEq(IERC20(Arc.USDC).balanceOf(bob), 1e6, "transfer consulted the blocklist");

        blocklistShim.setBlocked(address(this), false);
        IERC20(Arc.USDC).transferFrom(alice, bob, 1e6);
        assertEq(IERC20(Arc.USDC).balanceOf(bob), 2e6, "unblocking the spender did not help");
    }

    /// @dev Why {RawPoolSwapper} pays the callback with `transfer`, stated as a
    ///      test so nobody refactors it into an approval. A contract on the
    ///      contract-level blocklist can still settle a swap it initiated
    ///      itself, because that path never calls `transferFrom` and so never
    ///      reaches the check. This is the shape `ArgusTaxToken.swapBack()` and
    ///      the processor's buyback take.
    function test_aBlocklistedContractCanStillPayAPoolDirectly() public {
        RawPoolSwapper swapper = new RawPoolSwapper();
        blocklistShim.setBlocked(address(swapper), true);

        fundUsdc6(address(swapper), BUY_USDC6);
        uint256 out = buyViaRawPool(pool, address(token), swapper, BUY_USDC6, address(swapper));

        assertGt(out, 0, "a blocklisted contract could not settle its own swap");
        assertEq(token.balanceOf(address(swapper)), out);
    }

    /*//////////////////////////////////////////////////////////////
                        THE SHIMS THEMSELVES
    //////////////////////////////////////////////////////////////*/

    /// @dev THE trap in this harness, asserted so that it is a documented fact
    ///      rather than a surprise. A real value transfer unwinds when its frame
    ///      reverts; the shim's does not, because `vm.deal` writes past the
    ///      journal. So a swap that reverts leaves the pool's USDC moved and its
    ///      token balance rolled back - internally inconsistent, and silently
    ///      so. If Foundry ever starts journalling `vm.deal`, this test goes red
    ///      and the hazard notes come out.
    function test_shimBalanceMovesSurviveARevert() public {
        fundUsdc6(address(this), 1_000e6);

        (bool ok,) = address(this).call(abi.encodeCall(this.transferThenRevert, (bob, 250e6)));
        assertFalse(ok, "the helper was supposed to revert");

        assertEq(address(this).balance, 750e18, "vm.deal became journaled - update the docs");
        assertEq(bob.balance, 250e18, "vm.deal became journaled - update the docs");
    }

    /// @dev And the fix. Same reverting call, wrapped, and nothing leaks.
    ///      Every §10 test that expects a swap to fail has to go through here.
    function test_callAndRollBackContainsTheLeak() public {
        fundUsdc6(address(this), 1_000e6);
        uint256 beforeMe = address(this).balance;
        uint256 beforeBob = bob.balance;

        (bool ok,) = callAndRollBack(address(this), abi.encodeCall(this.transferThenRevert, (bob, 250e6)));

        assertFalse(ok, "the helper was supposed to revert");
        assertEq(address(this).balance, beforeMe, "sender leaked through the rollback");
        assertEq(bob.balance, beforeBob, "recipient leaked through the rollback");
    }

    function transferThenRevert(address to, uint256 amountUsdc6) external {
        IERC20(Arc.USDC).transfer(to, amountUsdc6);
        revert("rollback");
    }

    /// @dev An unmodelled precompile call must stop a test, not return a
    ///      plausible zero. `0x1800...0002` onwards are also `0xef` markers we
    ///      have not had to model; if one ever appears on a trace, that is a new
    ///      Arc behaviour to learn, not a caller bug.
    function test_shimRefusesSelectorsItDoesNotModel() public {
        (bool ok, bytes memory ret) = ArcPrecompiles.NATIVE.call(abi.encodeWithSelector(bytes4(0xdeadbeef)));
        assertFalse(ok, "shim invented an answer");
        assertEq(bytes4(ret), bytes4(keccak256("UnmodelledPrecompileCall(bytes4)")), "wrong revert reason");
    }

    /// @dev `totalSupply()` on `0x3600` is a precompile call, so it reverts on a
    ///      bare fork. The shim answers it, but only with whatever a test sets -
    ///      Arc's real supply is not observable this way, and nothing in the tax
    ///      pipeline should ever depend on it.
    ///
    ///      Note the scale: the precompile speaks 18dp and the view divides by
    ///      1e12 on the way out, exactly as it does for a transfer amount.
    function test_usdcTotalSupplyIsShimmedNotReal() public {
        assertEq(IERC20(Arc.USDC).totalSupply(), 0);
        nativeShim.setTotalSupply(123e18);
        assertEq(IERC20(Arc.USDC).totalSupply(), 123e6);
    }

    /// @dev Records which EVM this run used, so a passing suite still says out
    ///      loud whether the UniversalRouter path was actually exercised.
    function test_transientStorageAvailabilityIsKnown() public {
        if (!hasTransientStorage()) {
            console2.log(
                "NOTE: no transient storage - UniversalRouter tests skipped. "
                "Arc's node supports TSTORE; this is foundry.toml's evm_version."
            );
        }
        assertTrue(true);
    }

    /*//////////////////////////////////////////////////////////////
                    THE ADVERSARIAL FIXTURES THEMSELVES

        A mock that does not do what its name says is worse than no
        mock: it turns into a green test that proves nothing. These
        are the ones testable without ArgusTaxToken.
    //////////////////////////////////////////////////////////////*/

    /// @dev Refuses even the 30k stipend, which is the case that matters - a
    ///      payout loop must park this holder, not revert the batch.
    function test_nativeRejectorRefusesEvenAStipend() public {
        NativeRejector rejector = new NativeRejector();
        fundUsdc6(address(this), 10e6);

        (bool ok,) = address(rejector).call{value: 1e12}("");
        assertFalse(ok, "rejector accepted payment");

        (ok,) = address(rejector).call{value: 1e12, gas: ArgusConstants.PAYOUT_GAS_STIPEND}("");
        assertFalse(ok, "rejector accepted a stipend payment");
        assertEq(address(rejector).balance, 0);
    }

    /// @dev The griefer eats the stipend and fails, and - the part that matters
    ///      - the CALLER walks away with gas to spare. If a payout loop forwards
    ///      unbounded gas instead, this contract drains the whole transaction
    ///      and every holder queued behind it goes unpaid.
    function test_gasGriefingReceiverCannotDrainAStipendedCaller() public {
        GasGriefingReceiver griefer = new GasGriefingReceiver();
        fundUsdc6(address(this), 10e6);

        uint256 before = gasleft();
        (bool ok,) = address(griefer).call{value: 1e12, gas: ArgusConstants.PAYOUT_GAS_STIPEND}("");
        uint256 used = before - gasleft();

        assertFalse(ok, "griefer should have run out of gas");
        assertLt(used, ArgusConstants.PAYOUT_GAS_STIPEND + 10_000, "stipend did not bound the burn");
    }

    function test_revertingTrackerAlwaysReverts() public {
        RevertingTracker tracker = new RevertingTracker();
        vm.expectRevert(RevertingTracker.TrackerRefuses.selector);
        tracker.setShare(alice, 1e18);
    }

    /// @dev Proves both halves: uncapped it succeeds while burning a fortune,
    ///      and under a cap it fails without taking the caller down with it.
    ///      A token that forwards unbounded gas to the tracker is a honeypot
    ///      with extra steps.
    function test_gasBurningTrackerIsBoundedByTheCallersCap() public {
        GasBurningTracker tracker = new GasBurningTracker();
        tracker.setGasToBurn(2_000_000);

        uint256 before = gasleft();
        tracker.setShare(alice, 1e18);
        assertGt(before - gasleft(), 2_000_000, "tracker did not burn what it promised");

        (bool ok,) =
            address(tracker).call{gas: 200_000}(abi.encodeCall(GasBurningTracker.setShare, (bob, 1e18)));
        assertFalse(ok, "a 200k cap should not have been enough");
    }

    /// @dev THE §2.2 premise, established on a real pool rather than asserted in
    ///      prose: while `uniswapV3SwapCallback` is running, the pool's lock is
    ///      held, so anything that swaps through that same pool fails. It is why
    ///      `swapBack()` can never live inside `_transfer`.
    ///
    ///      Uses a stand-in for the tax token, so this holds whatever ArgusTaxToken
    ///      ends up doing - the constraint belongs to Uniswap, not to us.
    function test_poolLockIsHeldDuringItsOwnSwapCallback() public {
        SwapCallbackReentrant attacker = new SwapCallbackReentrant();
        SwapBackStub stub = new SwapBackStub();
        stub.configure(pool, usdcIsToken0(address(token)), _limitFor(usdcIsToken0(address(token))));
        attacker.configure(address(stub), true); // swallow: let the outer swap finish

        fundUsdc6(address(attacker), BUY_USDC6);
        bool zeroForOne = usdcIsToken0(address(token));
        attacker.attack(pool, zeroForOne, int256(BUY_USDC6), _limitFor(zeroForOne), address(attacker));

        assertTrue(attacker.reentryAttempted(), "the reentrancy never fired");
        assertTrue(attacker.reentryReverted(), "re-entering the locked pool SUCCEEDED");
        // "LOK" is v3's own require string for the reentrancy lock.
        assertEq(_revertString(attacker.reentryError()), "LOK", "failed for the wrong reason");
    }

    /// @dev And with the revert left to propagate, the whole swap dies. Wrapped,
    ///      because the shim's USDC move would otherwise survive the revert.
    function test_unswallowedReentrancyKillsTheWholeSwap() public {
        SwapCallbackReentrant attacker = new SwapCallbackReentrant();
        SwapBackStub stub = new SwapBackStub();
        bool zeroForOne = usdcIsToken0(address(token));
        stub.configure(pool, zeroForOne, _limitFor(zeroForOne));
        attacker.configure(address(stub), false);

        fundUsdc6(address(attacker), BUY_USDC6);
        (bool ok,) = callAndRollBack(
            address(attacker),
            abi.encodeCall(
                SwapCallbackReentrant.attack,
                (pool, zeroForOne, int256(BUY_USDC6), _limitFor(zeroForOne), address(attacker))
            )
        );
        assertFalse(ok, "the swap survived a reverting callback");
        assertEq(token.balanceOf(address(attacker)), 0, "tokens leaked out of a reverted swap");
    }

    /// @dev Worth knowing before the tracker is written: at a 30k stipend a
    ///      re-entrant claimer cannot re-enter, because it cannot even afford
    ///      the two SSTOREs its own `receive` needs. So the payout FAILS rather
    ///      than silently succeeding - which is another reason a failed send
    ///      must park to pending instead of reverting.
    function test_reentrantClaimerCannotAffordToReenterOnAStipend() public {
        ReentrantClaimer claimer = new ReentrantClaimer();
        claimer.configure(address(new RevertingTracker()), 1);
        fundUsdc6(address(this), 10e6);

        (bool ok,) = address(claimer).call{value: 1e12, gas: ArgusConstants.PAYOUT_GAS_STIPEND}("");
        assertFalse(ok, "the stipend was enough to re-enter");
        assertEq(claimer.reentryAttempts(), 0, "an attempt survived a reverted receive");
    }

    /// @dev Peels the string out of an `Error(string)` revert payload.
    function _revertString(bytes memory err) private pure returns (string memory) {
        if (err.length < 68) return "";
        bytes memory trimmed = new bytes(err.length - 4);
        for (uint256 i = 4; i < err.length; i++) {
            trimmed[i - 4] = err[i];
        }
        return abi.decode(trimmed, (string));
    }

    receive() external payable {}
}

/// @notice Stands in for `ArgusTaxToken.swapBack()`: swaps through the pool.
/// @dev Deliberately not the real token. The point being proven belongs to
///      Uniswap's reentrancy lock, so it must hold for ANY caller.
contract SwapBackStub {
    address public pool;
    bool public zeroForOne;
    uint160 public limit;

    function configure(address pool_, bool zeroForOne_, uint160 limit_) external {
        pool = pool_;
        zeroForOne = zeroForOne_;
        limit = limit_;
    }

    function swapBack() external returns (uint256) {
        IUniswapV3Pool(pool).swap(address(this), zeroForOne, 1e6, limit, "");
        return 0;
    }
}
