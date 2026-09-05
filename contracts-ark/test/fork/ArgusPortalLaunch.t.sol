// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {ArgusDividendTracker} from "../../src/ArgusDividendTracker.sol";
import {ArgusFeeLocker} from "../../src/ArgusFeeLocker.sol";
import {ArgusPortal, LaunchParams, TokenMeta} from "../../src/ArgusPortal.sol";
import {ArgusTaxProcessor} from "../../src/ArgusTaxProcessor.sol";
import {ArgusTaxToken} from "../../src/ArgusTaxToken.sol";
import {
    INonfungiblePositionManager,
    IUniswapV3Factory,
    IUniswapV3Pool
} from "../../src/interfaces/IUniswapV3.sol";
import {ArgusUnits} from "../../src/libraries/ArgusUnits.sol";
import {TickMath} from "../../src/libraries/TickMath.sol";
import {ArgusConstants, TaxConfig} from "../../src/types/ArgusTypes.sol";
import {Arc} from "../utils/Arc.sol";
import {ArcPoolFixture} from "../utils/ArcPoolFixture.sol";

/// @notice The Portal's launch, against the REAL Uniswap v3 on forked Arc.
///
/// @dev WHY THIS FILE EXISTS, given `test/unit/ArgusPortal.t.sol` already covers
///      the same ground on both orderings.
///
///      It covers it against `MockNPM` - a reimplementation of Uniswap's
///      `LiquidityAmounts` and `_modifyPosition` living in the same repo as the
///      contract it is checking. The single-sided launch is the entire premise
///      of this design, and it does not rest on the Portal's arithmetic. It
///      rests on a BRANCH AGREEMENT inside Uniswap that nothing in this
///      codebase controls:
///
///        - `LiquidityAmounts.getLiquidityForAmounts` picks its branch on the
///          SQRT PRICE, with `sqrtP <= sqrtRatioA` going to the amount0-only
///          form;
///        - `UniswapV3Pool._modifyPosition` picks its branch on the TICK, with
///          `tick < tickLower` going to the amount0-only form and
///          `tick >= tickUpper` to the amount1-only form.
///
///      Minting the whole supply with zero quote requires those two to agree at
///      EXACT equality - the pool opened at precisely
///      `getSqrtRatioAtTick(tickStart)`, which is also a position bound. A mock
///      that models the agreement correctly proves the mock. Only the deployed
///      position manager proves the launch.
///
///      So the load-bearing assertion here is that `launch()` RETURNS AT ALL:
///      {ArgusPortal-_mintCurve} reverts `NotSingleSided` on any non-zero quote
///      consumed, and it reads that from what the real position manager
///      reported taking. The balance checks below are the same claim in
///      observable form.
///
///      BOTH ORDERINGS, because `0x3600...0000` sits about 21% up the address
///      space and the two orderings take OPPOSITE branches of the pair above:
///      token0 opens at its position's LOWER bound and is in range immediately,
///      token1 opens at its UPPER bound and is out of range until the first buy
///      crosses back in. One of those working says nothing about the other.
///
///      NO DEV BUY in the mint tests, deliberately. A launch with no dev buy
///      consumes zero quote, so nothing on that path touches
///      {ArcNativeUsdcShim} - which moves balances with an un-journaled
///      `vm.deal`. The dev-buy and swap tests below do use it, and they are
///      written so every call they make is expected to SUCCEED; see the HAZARD
///      note on {ArcPoolFixture} for why a failing one would need
///      {ArcPoolFixture-callAndRollBack}.
contract ArgusPortalLaunchTest is ArcPoolFixture {
    uint256 internal constant SUPPLY = 1_000_000_000e18;
    uint256 internal constant START_FDV = 2_500e6; // $2,500
    uint256 internal constant BOND_FDV = 69_000e6; // $69,000

    ArgusPortal internal portal;

    address internal tokenImpl;
    address internal processorImpl;
    address internal trackerImpl;
    address internal lockerImpl;

    address internal creator;
    address internal treasury;
    address internal buyer;

    function setUp() public {
        setUpArcFork();

        tokenImpl = address(new ArgusTaxToken());
        processorImpl = address(new ArgusTaxProcessor());
        trackerImpl = address(new ArgusDividendTracker());
        lockerImpl = address(new ArgusFeeLocker());

        creator = makeAddr("creator");
        treasury = makeAddr("treasury");
        buyer = makeAddr("buyer");

        portal = new ArgusPortal(
            IUniswapV3Factory(Arc.V3_FACTORY),
            INonfungiblePositionManager(Arc.NPM),
            tokenImpl,
            processorImpl,
            trackerImpl,
            lockerImpl,
            treasury,
            100, // 1% of the tax stream
            5_000, // half the LP fees
            200 // dev buy capped at 2% of supply
        );
    }

    /*//////////////////////////////////////////////////////////////
                                HELPERS
    //////////////////////////////////////////////////////////////*/

    function _cfg() internal view returns (TaxConfig memory) {
        return TaxConfig({
            buyTaxBps: 500,
            sellTaxBps: 500,
            creatorBps: 3_000,
            burnBps: 2_000,
            dividendBps: 5_000,
            creatorWallet: creator,
            taxDuration: 0,
            minimumShareBalance: 0
        });
    }

    function _params() internal view returns (LaunchParams memory) {
        return LaunchParams({
            name: "Argus Fork",
            symbol: "ARKF",
            totalSupply: SUPPLY,
            startFdvUsdc6: START_FDV,
            bondFdvUsdc6: BOND_FDV,
            tax: _cfg()
        });
    }

    function _meta() internal pure returns (TokenMeta memory) {
        return TokenMeta({imageURI: "ipfs://x", website: "", twitter: "", telegram: ""});
    }

    /// @notice A user salt whose launch lands the requested side of `0x3600`.
    ///
    /// @dev Recomputed here rather than probed through {ArgusPortal-predictToken},
    ///      and the reason is cost, not purity: `predictToken` runs the whole
    ///      grind, and every iteration of that grind is a real `getPool` against
    ///      Arc's factory over RPC. A few thousand of those to find the reversed
    ///      ordering would dominate the run.
    ///
    ///      Safe to shortcut because the grind's first candidate is the one it
    ///      returns whenever nothing occupies the predicted address, which on a
    ///      fresh fork is always: no code, and no 1% pool for an address that
    ///      has never existed. So this mirrors `_grindSalt` at `tries == 0` and
    ///      the assertion in {_launch} pins that they agreed.
    function _saltFor(bool wantTokenIsToken0) internal view returns (bytes32) {
        return _nthSaltFor(wantTokenIsToken0, 0);
    }

    /// @dev The `skip`-th such salt, for a test that launches more than once.
    ///      Re-using one salt does not collide loudly: the Portal's grind walks
    ///      past the occupied address to the next candidate, and that one lands
    ///      on whichever side of `0x3600` it happens to fall - so a second launch
    ///      from the same salt would fail the ordering assertion below at random
    ///      rather than deterministically.
    function _nthSaltFor(bool wantTokenIsToken0, uint256 skip) internal view returns (bytes32) {
        uint256 found;
        for (uint256 i; i < 4_000; ++i) {
            bytes32 userSalt = bytes32(i);
            bytes32 tokenSalt = bytes32(uint256(keccak256(abi.encode(creator, userSalt))));
            address predicted = Clones.predictDeterministicAddress(tokenImpl, tokenSalt, address(portal));
            if ((uint160(predicted) < uint160(Arc.USDC)) == wantTokenIsToken0) {
                if (found == skip) return userSalt;
                ++found;
            }
        }
        revert("no salt lands that ordering");
    }

    function _launch(bool tokenIsToken0, uint256 devBuyNative18) internal returns (address token) {
        return _launchNth(tokenIsToken0, devBuyNative18, 0);
    }

    function _launchNth(bool tokenIsToken0, uint256 devBuyNative18, uint256 skip)
        internal
        returns (address token)
    {
        bytes32 salt = _nthSaltFor(tokenIsToken0, skip);
        if (devBuyNative18 != 0) {
            // {ArcPoolFixture-fundNative18} refuses an amount that is not a 1e12
            // multiple, on the ground that an actor holding an unrepresentable
            // balance breaks `balance == balanceOf * 1e12` for that actor. True,
            // and the sub-unit dev buy in {_assertDevBuyBottomEdge} is precisely
            // the case under test - so it is dealt raw, and only there. It never
            // crosses the ERC-20 view: an amount that small is refunded natively
            // without a swap being attempted at all.
            if (ArgusUnits.isRepresentable(devBuyNative18)) fundNative18(creator, devBuyNative18);
            else vm.deal(creator, devBuyNative18);
        }
        vm.prank(creator);
        token = portal.launch{value: devBuyNative18}(_params(), _meta(), salt);
        assertEq(uint160(token) < uint160(Arc.USDC), tokenIsToken0, "launch landed the wrong side of USDC");
    }

    function _launchOf(address token)
        internal
        view
        returns (
            int24 tickStart,
            int24 tickBond,
            bool tokenIsToken0,
            address pool,
            address locker,
            uint256 positionId
        )
    {
        (, tickStart, tickBond, tokenIsToken0,, pool,,, locker, positionId) = portal.launches(token);
    }

    /*//////////////////////////////////////////////////////////////
                    THE SINGLE-SIDED MINT, FOR REAL
    //////////////////////////////////////////////////////////////*/

    function test_Launch_ConsumesZeroQuoteOnRealUniswap_TokenIsToken0() public {
        _assertRealSingleSidedLaunch(true);
    }

    function test_Launch_ConsumesZeroQuoteOnRealUniswap_TokenIsToken1() public {
        _assertRealSingleSidedLaunch(false);
    }

    function _assertRealSingleSidedLaunch(bool tokenIsToken0) internal {
        // The creator is funded with NOTHING. A launch must cost them gas and
        // gas alone, and on Arc "quote" and "gas token" are the same balance -
        // so a zero balance here is the strongest possible form of the claim.
        assertEq(creator.balance, 0, "creator was pre-funded, weakening the test");

        address token = _launch(tokenIsToken0, 0);
        (int24 tickStart,, bool recordedIs0, address pool, address locker, uint256 positionId) =
            _launchOf(token);

        assertEq(recordedIs0, tokenIsToken0, "the Portal recorded the wrong ordering");

        // ZERO QUOTE, through both views onto the one balance.
        assertEq(pool.balance, 0, "the pool holds quote: the launch was not single-sided");
        assertEq(IERC20(Arc.USDC).balanceOf(pool), 0, "the pool holds quote via the ERC-20 view");
        assertEq(creator.balance, 0, "the creator paid quote for their own launch");

        // The supply is in the pool, not with us and not with the creator.
        assertApproxEqRel(IERC20(token).balanceOf(pool), SUPPLY, 1e15, "the pool is not holding the supply");
        assertEq(IERC20(token).balanceOf(address(portal)), 0, "the Portal kept tokens");
        assertEq(IERC20(token).balanceOf(creator), 0, "the creator got tokens without a dev buy");

        // EXACT, not approximate. A price one wei off the tick ratio still
        // reports the right tick, and is exactly what makes the real position
        // manager demand a non-zero quote amount.
        (uint160 sqrtP, int24 tick,,,,,) = IUniswapV3Pool(pool).slot0();
        assertEq(sqrtP, TickMath.getSqrtRatioAtTick(tickStart), "pool is off the tick boundary");
        assertEq(tick, tickStart, "pool did not open at the start tick");
        assertEq(int256(tickStart) % Arc.SPACING_1PCT, int256(0), "start tick is off the spacing");

        _assertPositionIsLockedAndWholeRange(token, pool, locker, positionId, tokenIsToken0, tickStart);

        // Graduated during the launch, before the mint. Without it the token's
        // own pre-graduation pool block would have rejected the curve mint and
        // the launch could not have reached this line at all.
        assertTrue(ArgusTaxToken(payable(token)).graduated(), "token did not graduate at launch");
        assertEq(ArgusTaxToken(payable(token)).mainPool(), pool, "main pool is not the launch pool");
        assertEq(
            ArgusTaxToken(payable(token)).tokenIsToken0(),
            tokenIsToken0,
            "the token disagrees with the Portal about the ordering"
        );
    }

    /// @dev The lock and the range, read back out of the REAL position manager
    ///      rather than out of the Portal's own event.
    function _assertPositionIsLockedAndWholeRange(
        address token,
        address pool,
        address locker,
        uint256 positionId,
        bool tokenIsToken0,
        int24 tickStart
    ) internal view {
        INonfungiblePositionManager npm = INonfungiblePositionManager(Arc.NPM);

        assertTrue(positionId != 0, "no position was minted");
        assertEq(npm.ownerOf(positionId), locker, "the NFT is not held by the locker");
        assertTrue(locker != creator && locker != address(portal), "the NFT is reachable by a party");

        (,, address t0, address t1, uint24 fee, int24 lower, int24 upper, uint128 liq,,,,) =
            npm.positions(positionId);

        assertEq(fee, Arc.FEE_1PCT, "not the 1% tier");
        assertTrue(liq != 0, "the position has no liquidity");
        assertEq(t0, tokenIsToken0 ? token : Arc.USDC, "token0 is not what the ordering says");
        assertEq(t1, tokenIsToken0 ? Arc.USDC : token, "token1 is not what the ordering says");

        // The range runs from the opening price to the far end, on whichever
        // side of it the curve climbs. It deliberately does NOT stop at the bond
        // tick: bonding is a flag, so liquidity has to keep existing above it.
        if (tokenIsToken0) {
            assertEq(lower, tickStart, "token0: the curve must start at the opening tick");
            assertEq(upper, portal.MAX_USABLE_TICK(), "token0: the curve must run to the top");
        } else {
            assertEq(lower, portal.MIN_USABLE_TICK(), "token1: the curve must run to the bottom");
            assertEq(upper, tickStart, "token1: the curve must start at the opening tick");
        }

        // The locker's own view of which leg is quote. Inverted, it would pay
        // the treasury in launched tokens and burn the USDC.
        ArgusFeeLocker l = ArgusFeeLocker(payable(locker));
        assertEq(l.quoteIsToken0(), !tokenIsToken0, "the locker has the fee legs the wrong way round");
        assertEq(l.positionId(), positionId, "the locker did not bind the position");
        assertEq(l.token(), token, "the locker bound the wrong token");
        assertEq(l.pool(), pool, "the locker bound the wrong pool");
    }

    /*//////////////////////////////////////////////////////////////
                      THE POOL IS NOT UPSIDE DOWN
    //////////////////////////////////////////////////////////////*/

    function test_Launch_RealBuyWalksThePriceUp_TokenIsToken0() public {
        _assertBuyWalksTheCurveUp(true);
    }

    function test_Launch_RealBuyWalksThePriceUp_TokenIsToken1() public {
        _assertBuyWalksTheCurveUp(false);
    }

    /// @dev THE ASSERTION THE BRIEF'S ORDERING WARNING IS ACTUALLY ABOUT. Every
    ///      check above is satisfied by a pool priced perfectly upside down: the
    ///      ticks are self-consistent, the mint is single-sided, the lock holds.
    ///      What an inverted pool cannot do is get MORE expensive when somebody
    ///      buys it.
    ///
    ///      So this measures the one quantity that has no ordering in it - USDC
    ///      per whole token, derived from `slot0` through
    ///      {ArcPoolFixture-usdc6PerToken18X18}, which branches on `token0()`
    ///      independently of anything the Portal computed - and requires it to
    ///      RISE. It also requires {ArgusPortal-curveProgressBps} to rise with it,
    ///      which ties the Portal's own ordering-aware progress maths to a real
    ///      dollar price rather than to its own tick convention.
    ///
    ///      Bought through SwapRouter02, the path a real buyer takes, so the
    ///      token's graduated buy tax runs on a genuine swap on the way through.
    function _assertBuyWalksTheCurveUp(bool tokenIsToken0) internal {
        address token = _launch(tokenIsToken0, 0);
        (int24 tickStart,,, address pool,,) = _launchOf(token);

        uint256 priceBefore = usdc6PerToken18X18(pool);
        assertEq(portal.curveProgressBps(token), 0, "a fresh launch is not at zero progress");

        // Roughly 2% of the opening FDV: enough to move the tick well past a
        // rounding step, nowhere near the $69,000 bond milestone.
        fundUsdc6(buyer, 100e6);
        uint256 got = buyViaRouter02(token, buyer, 50e6, 0);
        assertTrue(got != 0, "the buy returned nothing");
        assertTrue(IERC20(token).balanceOf(buyer) != 0, "the buyer received nothing");

        uint256 priceAfter = usdc6PerToken18X18(pool);
        assertGt(priceAfter, priceBefore, "buying made the token CHEAPER: the pool is priced inverted");

        // ...and the tick moved the way this ordering climbs.
        (, int24 tickAfter,,,,,) = IUniswapV3Pool(pool).slot0();
        if (tokenIsToken0) {
            assertGt(tickAfter, tickStart, "token0: a buy must push the tick up");
        } else {
            assertLt(tickAfter, tickStart, "token1: a buy must push the tick down");
        }

        uint256 progress = portal.curveProgressBps(token);
        assertGt(progress, 0, "the curve did not register any progress");
        assertLt(progress, ArgusConstants.BPS, "a $50 buy should not have bonded the launch");
        assertFalse(portal.bondable(token), "a $50 buy should not have reached the bond tick");
    }

    /*//////////////////////////////////////////////////////////////
                       THE DEV BUY, ON A REAL POOL
    //////////////////////////////////////////////////////////////*/

    function test_DevBuy_OnRealUniswap_TokenIsToken0() public {
        _assertRealDevBuy(true);
    }

    function test_DevBuy_OnRealUniswap_TokenIsToken1() public {
        _assertRealDevBuy(false);
    }

    /// @dev The dev buy is the one place the Portal calls `pool.swap()` directly
    ///      and pays from inside `uniswapV3SwapCallback`, so it is the one place
    ///      the delta signs meet a real pool. Reading them the wrong way round
    ///      in the reversed ordering would negate the quote leg instead of the
    ///      token leg and blow up on the cast, or silently refund the wrong
    ///      figure - hence both orderings, and hence the conservation check.
    function _assertRealDevBuy(bool tokenIsToken0) internal {
        uint256 sent = 20e18; // $20, comfortably under the 2%-of-supply cap
        address token = _launch(tokenIsToken0, sent);
        (,,, address pool,,) = _launchOf(token);

        uint256 delivered = IERC20(token).balanceOf(creator);
        assertTrue(delivered != 0, "the dev buy delivered nothing");
        assertLe(delivered, (SUPPLY * 200) / ArgusConstants.BPS, "the dev buy exceeded its cap");

        // Quote conservation: what did not come back is exactly what the pool
        // took, and the Portal kept none of it.
        uint256 spent = sent - creator.balance;
        assertEq(pool.balance, spent, "the pool did not receive what the creator spent");
        assertTrue(ArgusUnits.isRepresentable(spent), "the spend is not a clean 1e12 multiple");
        assertEq(address(portal).balance, 0, "the Portal kept quote");
        assertEq(IERC20(token).balanceOf(address(portal)), 0, "the Portal kept tokens");

        // Both views onto the pool's one balance still agree afterwards.
        assertDecimalViewsAgree(pool);

        // A dev buy may never carry a launch past its own bond milestone.
        assertFalse(portal.bondable(token), "the dev buy bonded the launch in its own transaction");
    }

    /// @notice Stray quote sitting on the Portal is stuck there, and a launch
    ///         running around it neither spends it nor hands it to anyone.
    ///
    /// @dev NO CODE CHANGE BEHIND THIS ONE. Audit finding L-6 was that the
    ///      closing comment in `ArgusPortal.sol` claimed there was "never a
    ///      balance to sweep" and then described, one sentence later, how one
    ///      arrives: on Arc an ERC-20 `transfer` on `0x3600` credits the native
    ///      balance without invoking any code, so no `receive()` is needed and
    ///      none would have helped. The comment is now honest about it, and this
    ///      test is what stops the honest version from drifting back.
    ///
    ///      Two claims, and they are separate. STUCK: nothing sweeps, so the
    ///      balance is exactly what it was afterwards. NOT STEALABLE: the dev buy
    ///      refunds `msg.value` minus what the pool took, sized from the caller's
    ///      own send rather than from `address(this).balance`, so a creator who
    ///      sends $20 gets their own change and not a cent of the stray - and the
    ///      swap callback, the only other path that pays out, is shut whenever a
    ///      launch is not on the stack.
    function test_StrayNativeOnThePortalIsStuckButNotStealable() public {
        uint256 stray = 5_000e18; // $5,000 that nothing here put there
        vm.deal(address(portal), stray);

        uint256 sent = 20e18;
        address token = _launch(true, sent);
        (,,, address pool,,) = _launchOf(token);

        uint256 spent = sent - creator.balance;
        assertGt(spent, 0, "the dev buy did not happen, so this proves nothing");
        assertEq(pool.balance, spent, "the pool received something other than the creator's spend");
        assertLe(creator.balance, sent, "the creator was refunded more than they sent");
        assertEq(address(portal).balance, stray, "the launch moved the stray balance");

        // The other payout path, with no launch on the stack.
        vm.prank(creator);
        vm.expectRevert(ArgusPortal.UnexpectedCallback.selector);
        portal.uniswapV3SwapCallback(int256(1), int256(0), "");
        assertEq(address(portal).balance, stray, "the callback moved the stray balance");
    }

    /*//////////////////////////////////////////////////////////////
                    THE DEV BUY'S BOTTOM EDGE (AUDIT L-5)
    //////////////////////////////////////////////////////////////*/

    function test_DevBuy_TinyAmountsNeverRevertTheLaunch_TokenIsToken0() public {
        _assertDevBuyBottomEdge(true);
    }

    function test_DevBuy_TinyAmountsNeverRevertTheLaunch_TokenIsToken1() public {
        _assertDevBuyBottomEdge(false);
    }

    /// @dev A SWEEP RATHER THAN A POINT, and the reason is that the defect was
    ///      one unit wide. Audit finding L-5: a dev buy of exactly 1e12 wei - one
    ///      unit of the 6dp view - reverted the ENTIRE launch, while 1e11 was
    ///      refunded cleanly, because Uniswap takes its fee off the input before
    ///      swapping and on the 1% tier that leaves a single unit with nothing to
    ///      trade. The pool returned no token, the Portal read a zero token delta
    ///      as a mispriced pool, and a creator who typed one too few zeroes lost
    ///      the launch after paying the gas for the clones, the pool and the mint.
    ///
    ///      Testing 1e12 alone would pass on a fix that stopped one unit short of
    ///      the real boundary, so the top half of the sweep is the discriminating
    ///      part: 2e12 is the smallest input the pool can actually fill, and it
    ///      must BUY rather than be refunded. If a future change widens the dust
    ///      window past what the fee arithmetic justifies, those two go red while
    ///      the bottom two stay green.
    ///
    ///      1e11 is the control on the other side. It was refunded before the fix
    ///      and after it, so a sweep in which everything merely "does not revert"
    ///      is not evidence of anything - which is why each case asserts where
    ///      the money went rather than that the call returned.
    function _assertDevBuyBottomEdge(bool tokenIsToken0) internal {
        _assertDevBuyRefundedWhole(tokenIsToken0, 0, 1e11);
        _assertDevBuyRefundedWhole(tokenIsToken0, 1, 1e12);
        _assertDevBuyFilled(tokenIsToken0, 2, 2e12);
        _assertDevBuyFilled(tokenIsToken0, 3, 3e12);
    }

    /// @dev Too small to buy anything, so it must come back whole and the launch
    ///      must otherwise be an ordinary launch.
    function _assertDevBuyRefundedWhole(bool tokenIsToken0, uint256 skip, uint256 sent) internal {
        // The funding helper SETS the creator's balance to `sent`, so what they
        // hold afterwards is the refund and nothing else.
        address token = _launchNth(tokenIsToken0, sent, skip);
        (,,, address pool,,) = _launchOf(token);

        assertEq(creator.balance, sent, "a dev buy too small to fill was not refunded whole");
        assertEq(IERC20(token).balanceOf(creator), 0, "an unfillable dev buy delivered tokens");
        assertEq(pool.balance, 0, "the pool took quote for a dev buy it could not fill");
        assertEq(address(portal).balance, 0, "the Portal kept the refund");

        // The launch itself is intact: the point of the fix is that the creator
        // still gets a token, not merely that the call returned.
        assertTrue(ArgusTaxToken(payable(token)).graduated(), "the launch did not complete");
        assertApproxEqRel(IERC20(token).balanceOf(pool), SUPPLY, 1e15, "the curve was not seeded");
    }

    /// @dev The smallest inputs that DO fill. These are what stops the dust
    ///      window from being widened into a free "your dev buy silently did
    ///      nothing".
    function _assertDevBuyFilled(bool tokenIsToken0, uint256 skip, uint256 sent) internal {
        address token = _launchNth(tokenIsToken0, sent, skip);
        (,,, address pool,,) = _launchOf(token);

        uint256 spent = sent - creator.balance;
        assertGt(spent, 0, "the smallest fillable dev buy spent nothing");
        assertGt(IERC20(token).balanceOf(creator), 0, "the smallest fillable dev buy delivered nothing");
        assertEq(pool.balance, spent, "the pool did not receive what the creator spent");
        assertEq(address(portal).balance, 0, "the Portal kept quote");
        assertDecimalViewsAgree(pool);
    }
}
