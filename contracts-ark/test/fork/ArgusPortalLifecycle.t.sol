// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";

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
import {ArgusConstants, TaxConfig} from "../../src/types/ArgusTypes.sol";
import {Arc} from "../utils/Arc.sol";
import {ArcPoolFixture} from "../utils/ArcPoolFixture.sol";

/// @notice The ERC-721 half of the real position manager, which
///         {INonfungiblePositionManager} deliberately does not carry.
///
/// @dev Declared HERE rather than added to the src interface, and that is the
///      point: these are the functions the Argus's own contracts must never call.
///      Putting `approve` or `transferFrom` on the interface the Portal and the
///      locker compile against would make writing the escape hatch a one-line
///      accident. The test needs them to prove they are unreachable, so the
///      test is where they live.
///
///      `permit` comes from Uniswap's `ERC721Permit`, which is why this cannot
///      be tested anywhere but a fork - see {ArgusPortalLifecycleTest-_probeEscape}.
interface INpmErc721 {
    function approve(address to, uint256 tokenId) external;

    function setApprovalForAll(address operator, bool approved) external;

    function transferFrom(address from, address to, uint256 tokenId) external;

    function getApproved(uint256 tokenId) external view returns (address);

    function isApprovedForAll(address owner, address operator) external view returns (bool);

    function burn(uint256 tokenId) external payable;

    function permit(address spender, uint256 tokenId, uint256 deadline, uint8 v, bytes32 r, bytes32 s)
        external
        payable;
}

/// @notice Milestone 3 end to end: one {ArgusPortal} launch carried from the
///         transaction that creates it all the way through trading, taxation,
///         distribution, LP-fee harvest and bonding, against the REAL Uniswap v3
///         and the REAL Arc USDC.
///
/// @dev WHAT THIS FILE OWNS, AND WHAT IT DELIBERATELY DOES NOT.
///
///      `test/unit/ArgusPortal.t.sol` already pins the Portal's arithmetic against
///      a mock position manager, and `test/fork/ArgusPortalLaunch.t.sol` already
///      pins the SHAPE of a launch against the real one: single-sidedness, the
///      range bounds, the graduate-at-launch ordering, `quoteIsToken0`, and the
///      dev buy, on both orderings. None of that is repeated here beyond the two
///      cheap invariants every step of this file leans on (the creator paid
///      nothing, the NFT is the locker's). Two files asserting the same launch
///      shape is two files to update.
///
///      What only this file covers is what happens AFTER the launch returns,
///      with every contract wired to every other by the Portal rather than by a
///      test harness:
///
///        - a launch costs the creator zero quote while they are HOLDING quote
///        - the position NFT cannot be moved out of the locker by anybody,
///          including the Portal, through any call the real position manager
///          offers - `permit` and its ERC-1271 hook included
///        - the token is tradeable in the same block it was created, both ways,
///          through SwapRouter02
///        - tax accrues on those real swaps, `swapBack()` converts it against
///          the launch's own pool, `dispatch()` splits it, and a holder who
///          never traded is paid out of it
///        - the locked position earns real v3 fees, `collect()` splits the quote
///          leg by the launch's bps and burns the token leg
///        - `bond()` is refused until a real swap crosses the bond tick, is
///          allowed after, and moves nothing either way
///
///      BOTH ORDERINGS, THE WHOLE WAY THROUGH. `0x3600...0000` sits about 21% up
///      the address space, so roughly one launched token in five sorts below the
///      quote asset. Every price, delta and fee leg in this system branches on
///      that, and a one-sided bug prices the pool upside down while looking
///      perfectly healthy. {_saltFor} grinds the launch onto the side the test
///      asks for, exactly as `ArgusLifecycle.t.sol` grinds its clone.
///
///      THE RANGE CONSTRAINT THIS FILE HAS TO RESPECT. The curve is ONE position
///      that starts AT the opening price - `[tickStart, MAX]` when the token is
///      token0, `[MIN, tickStart]` when it is token1. Sell more than the buys
///      brought in and the tick returns to `tickStart`, the position falls out
///      of range, `pool.liquidity()` reads zero, and `swapBack()` then fails with
///      `NothingToSwapBack` and `executeBurn` with `PoolTooThinToBurn` - neither
///      of which is a fact about the code under test. Every sell below is a
///      fraction of what was bought, and it must stay that way.
///
///      ON `vm.expectRevert` HERE. {ArcPoolFixture} warns that a reverted frame
///      does NOT undo a USDC move, because the shim moves balances with an
///      un-journaled `vm.deal`, and routes failing swaps through
///      {ArcPoolFixture-callAndRollBack}. That hazard does not reach this file:
///      every call expected to fail here is refused by an authorisation check or
///      a tick comparison BEFORE any USDC is touched, so there is nothing
///      un-journaled to roll back and a snapshot would only add noise.
contract ArgusPortalLifecycleTest is ArcPoolFixture {
    // ------------------------------------------------------------ the launch --

    uint256 internal constant SUPPLY = 1_000_000_000e18;
    uint256 internal constant START_FDV = 2_500e6; // $2,500
    uint256 internal constant BOND_FDV = 69_000e6; // $69,000

    uint16 internal constant ARK_FEE_BPS = 100; // 1% of the tax stream
    /// @dev Deliberately NOT 5,000. An even split makes a treasury/creator swap
    ///      in {ArgusFeeLocker-_splitQuote} invisible; 30/70 makes it fail.
    uint16 internal constant LOCKER_TREASURY_BPS = 3_000;
    uint16 internal constant DEV_BUY_MAX_BPS = 200;

    // ------------------------------------------------------------- the flows --

    /// @dev What the creator is HOLDING when they launch, so the zero-cost claim
    ///      is made against a wallet with something in it rather than against an
    ///      empty one where any charge would have reverted for lack of funds.
    ///
    ///      Be honest about its reach. With `value: 0` and no allowance standing,
    ///      there is no path by which the Portal COULD take this balance, so the
    ///      assertion is a regression guard - it would catch a launch fee, a
    ///      required seed, or a pull added later - and not a proof of
    ///      single-sidedness. What proves that is the launch returning at all:
    ///      {ArgusPortal-_mintCurve} reverts `NotSingleSided` on any non-zero quote
    ///      the REAL position manager reports having taken. The observable form of
    ///      it is the pool holding zero quote afterwards, asserted below.
    uint256 internal constant CREATOR_FUNDING = 1_000e6;

    /// @dev ~16% of the opening FDV. Big enough that the 5% buy tax is worth far
    ///      more than the $10 swap-back trigger (about $23 at the post-buy
    ///      price), small enough to leave the bond milestone 25x away.
    uint256 internal constant OPENING_BUY_USDC6 = 400e6;

    /// @dev Bonding needs the FDV to reach 27.6x the opening one, which on a
    ///      single-sided curve costs `startFdv * (sqrt(27.6) - 1)` ~= $10,600
    ///      plus the 1% pool fee. $20,000 clears it with room for the price
    ///      already having moved.
    uint256 internal constant BOND_BUY_USDC6 = 20_000e6;

    ArgusPortal internal portal;

    address internal tokenImpl;
    address internal processorImpl;
    address internal trackerImpl;
    address internal lockerImpl;

    /// @dev The launcher. Owns the token's two owner functions, and that is the
    ///      whole of what it gets: it is paid by neither revenue stream. It used
    ///      to receive the LOCKER's share of the LP fees, because the Portal
    ///      handed the locker its own `msg.sender`, and audit finding L-7 moved
    ///      that to the configured wallet below.
    address internal creator;
    /// @dev Receives the creator's share of BOTH streams - the tax stream, and
    ///      since L-7 the quote side of every LP fee collection. A different
    ///      address from {creator} on purpose: the Portal treats "who signed it"
    ///      and "who is paid by it" as two roles, and collapsing them here would
    ///      let a payout landing on the wrong one pass unnoticed. That is not a
    ///      hypothetical tidiness argument - it is precisely the arrangement in
    ///      which L-7 was invisible.
    address internal creatorWallet;
    address internal treasury;

    address internal alice;
    address internal carol;
    address internal whale;
    address internal keeper;
    address internal anyone;
    address internal attacker;

    /// @notice One launch, as this file needs to see it.
    struct Launched {
        address token;
        address pool;
        address processor;
        address tracker;
        address locker;
        uint256 positionId;
        uint128 liquidity;
        int24 tickStart;
        int24 tickBond;
        bool tokenIsToken0;
    }

    /// @notice Everything {bond} is forbidden to touch.
    /// @dev A bond is a flag flip and an event. Nothing else in this system is
    ///      allowed to move when it happens - there is no migration, no second
    ///      pool and no LP transfer in this lineage - so the honest assertion is
    ///      a full before/after of every balance a migration would have to
    ///      disturb, not a check that the flag flipped.
    struct Ledger {
        uint256 poolQuoteUsdc6;
        uint256 poolTokens18;
        uint256 lockerNative18;
        uint256 lockerTokens18;
        uint256 portalNative18;
        /// @dev The LAUNCHER. Kept even though nothing pays it any more, because
        ///      "a bond does not pay the launcher" is still a claim worth making.
        uint256 creatorNative18;
        /// @dev The PAYEE, and the one that would actually move if a bond ever
        ///      grew a payout. Added with audit finding L-7: before it, the
        ///      launcher WAS the LP fee recipient, so `creatorNative18` alone
        ///      covered the stream. It no longer does, and a ledger that calls
        ///      itself exhaustive has to follow the money rather than the name.
        uint256 creatorWalletNative18;
        uint256 treasuryNative18;
        uint256 totalSupply18;
        uint256 accumulatedTax18;
        uint128 poolLiquidity;
        address positionOwner;
    }

    function setUp() public {
        setUpArcFork();

        tokenImpl = address(new ArgusTaxToken());
        processorImpl = address(new ArgusTaxProcessor());
        trackerImpl = address(new ArgusDividendTracker());
        lockerImpl = address(new ArgusFeeLocker());

        creator = makeAddr("creator");
        creatorWallet = makeAddr("creatorWallet");
        treasury = makeAddr("treasury");

        alice = makeAddr("alice");
        carol = makeAddr("carol");
        whale = makeAddr("whale");
        keeper = makeAddr("keeper");
        anyone = makeAddr("anyone");
        attacker = makeAddr("attacker");

        portal = new ArgusPortal(
            IUniswapV3Factory(Arc.V3_FACTORY),
            INonfungiblePositionManager(Arc.NPM),
            tokenImpl,
            processorImpl,
            trackerImpl,
            lockerImpl,
            treasury,
            ARK_FEE_BPS,
            LOCKER_TREASURY_BPS,
            DEV_BUY_MAX_BPS
        );
        vm.label(address(portal), "ArgusPortal");
    }

    /*//////////////////////////////////////////////////////////////
                          THE WHOLE FLOW, ONCE PER ORDERING
    //////////////////////////////////////////////////////////////*/

    /// @dev The token sorts BELOW `0x3600...0000`, so it is token0: the pool
    ///      opens at its position's LOWER bound and a buy pushes the tick UP.
    function test_lifecycle_tokenIsToken0() public {
        _runLifecycle(true);
    }

    /// @dev The reversed pair, which is not exotic - roughly one launch in five.
    ///      The pool opens at the position's UPPER bound, a buy pushes the tick
    ///      DOWN, and every delta in the system comes back on the other leg.
    function test_lifecycle_tokenIsToken1() public {
        _runLifecycle(false);
    }

    function _runLifecycle(bool tokenIsToken0) internal {
        Launched memory l = _launchForFree(tokenIsToken0);
        _tradeBothWaysImmediately(l);
        _accrueSwapBackDispatchAndPayAHolder(l);
        _harvestLockerFees(l);
        _bondOnlyOnceTheTickIsCrossed(l);
    }

    /*//////////////////////////////////////////////////////////////
                    1 - A LAUNCH COSTS THE CREATOR NOTHING
    //////////////////////////////////////////////////////////////*/

    function test_launchCostsTheCreatorZeroQuote_tokenIsToken0() public {
        _launchForFree(true);
    }

    function test_launchCostsTheCreatorZeroQuote_tokenIsToken1() public {
        _launchForFree(false);
    }

    /// @dev THE HEADLINE PROPERTY OF THE SINGLE-SIDED DESIGN. The whole supply
    ///      goes into one position placed entirely above the opening price, so
    ///      the position manager can take nothing but tokens and the creator
    ///      funds no liquidity.
    ///
    ///      "Unchanged except for gas" is literally "unchanged" here: `forge
    ///      test` does not debit the caller for gas, and on Arc the gas token and
    ///      the quote asset are the same balance, so there is no separate quote
    ///      ledger for a charge to hide in. Both views onto that one balance are
    ///      checked, because a 1e12 slip would move one and not the other.
    function _launchForFree(bool tokenIsToken0) internal returns (Launched memory l) {
        fundUsdc6(creator, CREATOR_FUNDING);
        uint256 nativeBefore = creator.balance;
        uint256 usdcBefore = IERC20(Arc.USDC).balanceOf(creator);
        assertGt(nativeBefore, 0, "the creator must be HOLDING quote for this to be worth asserting");

        bytes32 salt = _saltFor(tokenIsToken0);
        vm.prank(creator);
        // `value: 0` - no dev buy. The dev buy is the only path by which a
        // launch may cost the creator anything, and it is covered on both
        // orderings in ArgusPortalLaunch.t.sol.
        address token = portal.launch{value: 0}(_params(), _meta(), salt);

        l = _read(token);
        assertEq(l.tokenIsToken0, tokenIsToken0, "the salt grind landed the wrong side of USDC");

        assertEq(creator.balance, nativeBefore, "the creator paid quote to launch");
        assertEq(
            IERC20(Arc.USDC).balanceOf(creator), usdcBefore, "the creator paid quote via the ERC-20 view"
        );
        assertEq(IERC20(token).balanceOf(creator), 0, "the creator received tokens without a dev buy");

        // Nothing was consumed on the other side either: the pool holds the
        // supply and not one unit of quote.
        assertEq(
            IERC20(Arc.USDC).balanceOf(l.pool), 0, "the pool holds quote: the launch was not single-sided"
        );
        assertEq(l.pool.balance, 0, "the pool holds quote natively");
        assertApproxEqRel(IERC20(token).balanceOf(l.pool), SUPPLY, 1e15, "the pool is not holding the supply");
        assertEq(address(portal).balance, 0, "the Portal kept quote");
        assertEq(IERC20(token).balanceOf(address(portal)), 0, "the Portal kept tokens");

        // The two invariants every later step leans on. The full launch shape is
        // ArgusPortalLaunch.t.sol's job, not this file's.
        assertEq(
            INonfungiblePositionManager(Arc.NPM).ownerOf(l.positionId),
            l.locker,
            "the position is not held by the locker"
        );
        assertTrue(ArgusTaxToken(payable(token)).graduated(), "the token did not graduate during the launch");
    }

    /*//////////////////////////////////////////////////////////////
                      2 - THE LP CANNOT LEAVE THE LOCKER
    //////////////////////////////////////////////////////////////*/

    function test_thePositionCannotBeMovedOutOfTheLocker_tokenIsToken0() public {
        _assertNothingMovesThePosition(_launchForFree(true));
    }

    function test_thePositionCannotBeMovedOutOfTheLocker_tokenIsToken1() public {
        _assertNothingMovesThePosition(_launchForFree(false));
    }

    /// @dev Three callers, because "nobody" has to include the parties who might
    ///      plausibly believe they are entitled to it: a stranger, the creator
    ///      who launched it, and the Portal that minted it.
    function _assertNothingMovesThePosition(Launched memory l) internal {
        _probeEscape(l, attacker);
        _probeEscape(l, creator);
        _probeEscape(l, address(portal));

        // And the one door on the locker itself that points at a position: it is
        // one-shot, so the position cannot be re-pointed at a pool or a token
        // that would send the fees somewhere else.
        vm.expectRevert(ArgusFeeLocker.PositionAlreadyBound.selector);
        vm.prank(address(portal));
        ArgusFeeLocker(payable(l.locker)).bindPosition(l.positionId, l.token, l.pool);

        _assertPositionStillLocked(l, address(portal), "rebind");
    }

    /// @dev Every route the real position manager offers for parting an owner
    ///      from a position, run as `caller`.
    ///
    ///      WRITTEN AS INVARIANTS, NOT AS REVERTS, and the difference is not
    ///      stylistic. `setApprovalForAll` from the attacker SUCCEEDS - it writes
    ///      `_operatorApprovals[attacker][attacker]`, which is inert because
    ///      `transferFrom` consults `isApprovedForAll(locker, msg.sender)`. A
    ///      suite that asserted "every approval path reverts" would fail on that
    ///      probe and send its reader hunting a bug in a contract that is fine.
    ///      What matters after each probe is the same four facts: the locker
    ///      still owns it, nobody holds an approval on it, nobody is an operator
    ///      for the locker, and the liquidity is untouched.
    ///
    ///      THE PERMIT PROBE IS THE ONE THAT CANNOT BE WRITTEN ANYWHERE BUT HERE.
    ///      Uniswap's position manager inherits `ERC721Permit`, whose `permit`
    ///      approves a spender against a signature from the owner - and when the
    ///      owner is a CONTRACT it resolves that signature by calling
    ///      `IERC1271(owner).isValidSignature`. That is the only route by which a
    ///      third party could ever hold an approval on this position, since the
    ///      locker never calls `approve` or `setApprovalForAll` itself. It dies
    ///      because the locker has no ERC-1271 entry point and no `fallback()`
    ///      standing in for one, so the call finds nothing to hit. The revert
    ///      that comes back is therefore EMPTY, bubbled from a call to a missing
    ///      function - hence a bare `expectRevert` rather than a reason string. A
    ///      `fallback()` added to the locker for some innocent forwarding purpose
    ///      would put the whole lock one obliging return value away from being
    ///      approvable, and this is the probe that would notice.
    function _probeEscape(Launched memory l, address caller) internal {
        INpmErc721 npm = INpmErc721(Arc.NPM);
        INonfungiblePositionManager pm = INonfungiblePositionManager(Arc.NPM);
        uint256 id = l.positionId;

        vm.expectRevert();
        vm.prank(caller);
        npm.approve(caller, id);
        _assertPositionStillLocked(l, caller, "approve");

        vm.expectRevert();
        vm.prank(caller);
        npm.transferFrom(l.locker, caller, id);
        _assertPositionStillLocked(l, caller, "transferFrom");

        vm.expectRevert();
        vm.prank(caller);
        pm.safeTransferFrom(l.locker, caller, id);
        _assertPositionStillLocked(l, caller, "safeTransferFrom");

        vm.expectRevert();
        vm.prank(caller);
        pm.decreaseLiquidity(
            INonfungiblePositionManager.DecreaseLiquidityParams({
                tokenId: id, liquidity: l.liquidity, amount0Min: 0, amount1Min: 0, deadline: block.timestamp
            })
        );
        _assertPositionStillLocked(l, caller, "decreaseLiquidity");

        // Fees are collectable, but only BY the locker and only TO the locker.
        vm.expectRevert();
        vm.prank(caller);
        pm.collect(
            INonfungiblePositionManager.CollectParams({
                tokenId: id, recipient: caller, amount0Max: type(uint128).max, amount1Max: type(uint128).max
            })
        );
        _assertPositionStillLocked(l, caller, "collect to a stranger");

        vm.expectRevert();
        vm.prank(caller);
        npm.burn(id);
        _assertPositionStillLocked(l, caller, "burn");

        // The ERC-1271 route. Signature bytes are arbitrary: the call never gets
        // far enough to look at them.
        //
        // A LOW-LEVEL CALL, AND THE REVERT DATA IS THE ASSERTION. A bare
        // `expectRevert` here would pass just as happily if `permit` had died at
        // one of its own preconditions - `require(block.timestamp <= deadline,
        // 'Permit expired')` or `require(spender != owner, ...)` - which would
        // mean this probe never reached the hook it exists to test. Those
        // preconditions revert with an `Error(string)`, which is 100 bytes of
        // return data. Reaching the ERC-1271 call and finding no function to hit
        // gives an EMPTY revert, bubbled from a call to a contract with no
        // matching selector and no `fallback()`. So: empty is the proof.
        (bool permitted, bytes memory ret) = address(npm)
            .call(
                abi.encodeWithSelector(
                    INpmErc721.permit.selector,
                    caller,
                    id,
                    block.timestamp + 1 days,
                    uint8(27),
                    bytes32(uint256(1)),
                    bytes32(uint256(2))
                )
            );
        assertFalse(permitted, "permit approved a spender on the locked position");
        assertEq(ret.length, 0, "permit died before it reached the locker's missing ERC-1271 hook");
        _assertPositionStillLocked(l, caller, "permit");

        // THE ONE PROBE THAT SUCCEEDS, AND IS INERT. `setApprovalForAll` is not
        // authorised against any position: it writes
        // `_operatorApprovals[msg.sender][operator]`, i.e. the CALLER's own map,
        // so anybody may call it and it grants nothing over the locker's
        // position - `transferFrom` consults `isApprovedForAll(locker, spender)`,
        // which nobody but the locker can ever write.
        //
        // It is here rather than in the reverting list above precisely because
        // it does NOT revert. A suite written as "every approval path reverts"
        // would fail on this and send its reader hunting a bug in a contract
        // that is fine. What is asserted after it is the property that matters.
        vm.prank(caller);
        npm.setApprovalForAll(anyone, true);
        _assertPositionStillLocked(l, anyone, "an operator granted by a stranger");

        vm.expectRevert();
        vm.prank(anyone);
        npm.transferFrom(l.locker, anyone, id);
        _assertPositionStillLocked(l, anyone, "transferFrom by a stranger's operator");
    }

    function _assertPositionStillLocked(Launched memory l, address caller, string memory what) internal view {
        assertEq(
            INonfungiblePositionManager(Arc.NPM).ownerOf(l.positionId),
            l.locker,
            string.concat(what, ": the position left the locker")
        );
        assertEq(
            INpmErc721(Arc.NPM).getApproved(l.positionId),
            address(0),
            string.concat(what, ": somebody holds an approval on the position")
        );
        assertFalse(
            INpmErc721(Arc.NPM).isApprovedForAll(l.locker, caller),
            string.concat(what, ": somebody is an operator for the locker")
        );
        (,,,,,,, uint128 liq,,,,) = INonfungiblePositionManager(Arc.NPM).positions(l.positionId);
        assertEq(liq, l.liquidity, string.concat(what, ": the position's liquidity changed"));
    }

    /*//////////////////////////////////////////////////////////////
                     3 - TRADEABLE FROM THE FIRST BLOCK
    //////////////////////////////////////////////////////////////*/

    /// @dev No pre-graduation phase exists in this lineage: the pool is created,
    ///      priced and live inside the launch transaction, so a buy and a sell
    ///      must both work with no further ceremony. Through SwapRouter02, the
    ///      path a real buyer takes, so the token's tax branches run inside a
    ///      genuine `pool.swap`.
    function _tradeBothWaysImmediately(Launched memory l) internal {
        ArgusTaxToken tok = ArgusTaxToken(payable(l.token));

        uint256 priceBefore = usdc6PerToken18X18(l.pool);

        fundUsdc6(alice, OPENING_BUY_USDC6);
        uint256 spotBound = spotTokensOutFor(l.pool, OPENING_BUY_USDC6);
        uint256 swapped = buyViaRouter02(l.token, alice, OPENING_BUY_USDC6, 0);
        uint256 received = tok.balanceOf(alice);

        assertGt(swapped, 0, "the first buy returned nothing");
        // Fee and price impact, so a real fill is always under the zero-impact
        // spot bound. Above it would mean the price is inverted or mis-scaled by
        // 1e12.
        assertLt(swapped, spotBound, "the fill beat the spot price: the pool is priced wrong");

        // THE ROUTER OVER-REPORTS, AND IT IS SUPPOSED TO. `exactInputSingle`
        // returns the POOL's output delta, which is the amount the pool sent -
        // and the buy tax is skimmed out of that transfer on its way to the
        // buyer, so what lands in the wallet is exactly `out - out*buyTax`. Any
        // frontend quoting the router's number owes its user this subtraction.
        // Asserting it exactly (not just "less") pins the buy rate end to end
        // through a real router, which is the only place it can be observed.
        uint256 expectedSkim = (swapped * 500) / ArgusConstants.BPS;
        assertEq(received, swapped - expectedSkim, "the buy skim is not the configured 5%");
        assertEq(tok.accumulatedTax(), expectedSkim, "the buy tax did not accrue in the token");

        uint256 priceAfterBuy = usdc6PerToken18X18(l.pool);
        assertGt(priceAfterBuy, priceBefore, "buying made the token cheaper: the pool is priced inverted");

        // A FRACTION of what was bought. See the range note on this contract: a
        // sell that gives back everything the buys brought in pushes the tick to
        // `tickStart`, takes the single curve position out of range, and breaks
        // every later step for reasons that have nothing to do with the code.
        // A PARTIAL sell is also the only kind that pays a surcharge at all - a
        // max-sell pays zero by construction, which the README covers.
        uint256 sellTokens = received / 2;
        uint256 taxBeforeSell = tok.accumulatedTax();
        uint256 usdcOut = sellViaRouter02(l.token, alice, sellTokens, 0);

        assertGt(usdcOut, 0, "the sell returned nothing");
        assertEq(alice.balance, ArgusUnits.toNative18(usdcOut), "the seller was not paid in native quote");
        assertEq(IERC20(Arc.USDC).balanceOf(alice), usdcOut, "the two views onto the seller's quote disagree");

        // The sell tax is a SURCHARGE on the seller's remaining balance, never a
        // skim off what the pool receives - v3 re-reads its own balance and
        // reverts a wei short, so skimming the input would make the token a
        // literal honeypot.
        uint256 expectedSurcharge = (sellTokens * 500) / ArgusConstants.BPS;
        assertEq(
            tok.balanceOf(alice),
            received - sellTokens - expectedSurcharge,
            "the sell surcharge is not the configured 5% of the amount sold"
        );
        assertEq(tok.accumulatedTax(), taxBeforeSell + expectedSurcharge, "the sell surcharge did not accrue");

        uint256 priceAfterSell = usdc6PerToken18X18(l.pool);
        assertLt(priceAfterSell, priceAfterBuy, "selling made the token dearer: the pool is priced inverted");
        assertGt(priceAfterSell, priceBefore, "the sell gave back more than the buy took: see the range note");
        assertGt(
            IUniswapV3Pool(l.pool).liquidity(), 0, "the curve position fell out of range: see the range note"
        );

        assertDecimalViewsAgree(l.pool);
    }

    /*//////////////////////////////////////////////////////////////
              4 - TAX -> SWAPBACK -> DISPATCH -> A PASSIVE HOLDER
    //////////////////////////////////////////////////////////////*/

    /// @dev Where every payout in this system ends up. A struct rather than six
    ///      locals because the frame below is stack-too-deep on 0.8.24 without
    ///      via-IR otherwise - the same wall {ArgusPortal-launch} hit.
    struct Destinations {
        uint256 creatorWallet18;
        uint256 treasury18;
        uint256 tracker18;
        uint256 dead18;
        uint256 received18;
        uint256 keeper18;
    }

    /// @dev Alice's half-balance goes to Carol, who never touches the pool and
    ///      never pays a gas bill of her own. She is the claim the whole dividend
    ///      design is making: holding is enough.
    function _accrueSwapBackDispatchAndPayAHolder(Launched memory l) internal {
        uint256 gift = _giveCarolTokensSheNeverTradedFor(l);
        _swapBackAndSplit(l);
        _payThePassiveHolder(l, gift);
    }

    function _giveCarolTokensSheNeverTradedFor(Launched memory l) internal returns (uint256 gift) {
        ArgusTaxToken tok = ArgusTaxToken(payable(l.token));
        ArgusDividendTracker tracker = ArgusDividendTracker(payable(l.tracker));

        gift = tok.balanceOf(alice) / 2;
        assertGt(gift, 0, "alice has nothing to give");
        vm.prank(alice);
        tok.transfer(carol, gift);

        assertEq(tok.balanceOf(carol), gift, "carol was not given tokens");
        assertGt(tracker.shareOf(carol), 0, "carol holds tokens but has no dividend share");
        assertEq(tracker.withdrawableDividendOf(carol), 0, "carol earned before anything was deposited");
        assertEq(carol.balance, 0, "carol was pre-funded, weakening the payout assertion");
    }

    /// @dev THE ASSERTIONS ARE ON THE DESTINATIONS, NOT ON THE BUCKETS, and that
    ///      is deliberate rather than loose. The token now calls `dispatch()`
    ///      itself at the end of `swapBack()` - so the dividend deposit is never
    ///      left sitting as an unowned prize for whoever buys just before someone
    ///      cranks it - inside a try/catch. Which contract makes that call is an
    ///      implementation detail that has already changed once during this
    ///      milestone. What must hold either way is that the money reaches all
    ///      four destinations and that the processor's books still tie out, so
    ///      that is what is measured; the intermediate bucket state is empty or
    ///      not depending on whose turn it was to push.
    function _swapBackAndSplit(Launched memory l) internal {
        ArgusTaxToken tok = ArgusTaxToken(payable(l.token));
        ArgusTaxProcessor processor = ArgusTaxProcessor(payable(l.processor));

        // Named up front so a drift in the flow sizes fails HERE, with a message,
        // rather than one line later as an opaque BelowSwapBackThreshold.
        assertGe(
            tok.accumulatedTax(),
            tok.swapBackThreshold(),
            "the trades did not accrue $10 of tax: the flow sizes need re-deriving"
        );

        Destinations memory was = Destinations({
            creatorWallet18: creatorWallet.balance,
            treasury18: treasury.balance,
            tracker18: l.tracker.balance,
            dead18: tok.balanceOf(ArgusConstants.DEAD),
            received18: processor.totalReceivedNative18(),
            keeper18: keeper.balance
        });

        vm.prank(keeper);
        uint256 proceeds = tok.swapBack();

        assertGt(proceeds, 0, "swap-back returned nothing");
        assertEq(tok.accumulatedTax(), 0, "the tax accumulator did not drain");
        assertTrue(ArgusUnits.isRepresentable(proceeds), "gross proceeds are not a clean 1e12 multiple");
        assertGt(keeper.balance, was.keeper18, "the keeper bounty was not paid");
        assertEq(address(tok).balance, 0, "the token kept quote instead of forwarding it");
        assertEq(
            processor.totalReceivedNative18() - was.received18,
            proceeds - (keeper.balance - was.keeper18),
            "the processor did not receive the proceeds less the bounty"
        );

        // The belt for the case where `swapBack`'s internal dispatch had a
        // destination push swallowed by its try/catch. Usually there is nothing
        // left to do by this point, so the guard just skips a pointless call -
        // `dispatch` is a no-op on empty buckets, not a revert. Every assertion
        // below reads a destination rather than a bucket, so it holds whichever
        // of the two calls did the paying.
        if (_bucketSum(processor) != 0) processor.dispatch();

        // The creator's share PARKS; every other destination is still pushed.
        // Claimed here rather than asserted on `claimable` alone, so the
        // end-to-end lifecycle still proves the money reaches a wallet - which is
        // what this test is for.
        assertGt(processor.claimable(creatorWallet), 0, "the creator's tax share was not parked");
        processor.claim(creatorWallet);
        assertGt(creatorWallet.balance, was.creatorWallet18, "the creator's claim did not reach the wallet");
        assertGt(treasury.balance, was.treasury18, "the protocol fee was not paid");
        assertGt(l.tracker.balance, was.tracker18, "the dividend tracker was not funded");

        // The burn bucket either bought and burned, or parked itself for a later
        // dispatch. It must never have been consumed without doing one.
        (, uint256 burnLeft,,) = processor.buckets();
        assertTrue(
            tok.balanceOf(ArgusConstants.DEAD) > was.dead18 || burnLeft > 0,
            "the burn bucket vanished without burning or parking"
        );

        // Nothing created, nothing destroyed: every wei the processor still holds
        // is accounted for by a bucket or a parked payout.
        assertEq(
            _bucketSum(processor) + processor.totalClaimable(),
            address(processor).balance,
            "the processor's books drifted from its balance"
        );
        assertEq(processor.claimable(creatorWallet), 0, "the creator's tax share parked instead of paying");
        assertEq(processor.claimable(treasury), 0, "the protocol fee parked instead of paying");
    }

    /// @dev The whole point of the dividend design, in four lines: someone who
    ///      never touched the pool is paid, and a stranger pays the gas to do it.
    function _payThePassiveHolder(Launched memory l, uint256 gift) internal {
        ArgusDividendTracker tracker = ArgusDividendTracker(payable(l.tracker));

        uint256 owed = tracker.withdrawableDividendOf(carol);
        assertGt(owed, 0, "a holder who never traded earned nothing");

        vm.prank(anyone);
        tracker.withdrawDividendsFor(carol);

        assertEq(carol.balance, owed, "carol was not paid exactly what she was owed");
        assertEq(tracker.withdrawableDividendOf(carol), 0, "carol's entitlement survived being paid");
        assertEq(ArgusTaxToken(payable(l.token)).balanceOf(carol), gift, "being paid cost carol her tokens");
    }

    function _bucketSum(ArgusTaxProcessor processor) internal view returns (uint256) {
        (uint256 c, uint256 b, uint256 d, uint256 t) = processor.buckets();
        return c + b + d + t;
    }

    /*//////////////////////////////////////////////////////////////
                        7 - THE LOCKED POSITION EARNS
    //////////////////////////////////////////////////////////////*/

    /// @dev By this point the launch has seen a buy, a sell and a swap-back, so
    ///      the position has earned fees on BOTH legs: quote from the buys, token
    ///      from the sells. Both must be non-zero or the split below is only
    ///      testing half of itself.
    ///
    ///      Deltas are bracketed tightly around `collect()` because the treasury
    ///      and the creator wallet are paid by other things in this story too -
    ///      the treasury by the tax stream's protocol fee and the creator wallet
    ///      by the tax stream's creator share, both of which ran a step ago.
    ///      Since audit finding L-7 the LP fees land on the same `creatorWallet`
    ///      the tax stream pays, so the tight bracket is now load-bearing rather
    ///      than merely careful: an absolute balance here would be reading the
    ///      two streams added together.
    function _harvestLockerFees(Launched memory l) internal {
        ArgusTaxToken tok = ArgusTaxToken(payable(l.token));
        ArgusFeeLocker locker = ArgusFeeLocker(payable(l.locker));

        assertEq(address(locker).balance, 0, "the locker held quote before collecting any");
        assertEq(tok.balanceOf(l.locker), 0, "the locker held tokens before collecting any");

        uint256 treasuryBefore = treasury.balance;
        uint256 creatorWalletBefore = creatorWallet.balance;
        uint256 launcherBefore = creator.balance;
        uint256 deadBefore = tok.balanceOf(ArgusConstants.DEAD);

        // Pool-ordered, so which leg is which is read from the locker rather
        // than assumed. The two legs carry different SCALES - 6dp on the quote,
        // 18dp on the token - so getting this backwards is a factor of 1e12.
        //
        // Scoped, because the three locals it takes to sort the legs out are
        // exactly what tips this frame over into stack-too-deep on 0.8.24 once
        // the launcher's balance is tracked alongside the payee's - the same
        // wall {ArgusPortal-launch} hits, and the same fix.
        uint256 quoteUsdc6;
        uint256 tokenFees18;
        {
            // Permissionless: a stranger cranks it and earns nothing for doing so.
            vm.prank(anyone);
            (uint256 amount0, uint256 amount1) = locker.collect();

            bool quoteIs0 = locker.quoteIsToken0();
            assertEq(quoteIs0, !l.tokenIsToken0, "the locker has the fee legs the wrong way round");
            quoteUsdc6 = quoteIs0 ? amount0 : amount1;
            tokenFees18 = quoteIs0 ? amount1 : amount0;
        }

        assertGt(quoteUsdc6, 0, "the position earned no quote-side fees from the buys");
        assertGt(tokenFees18, 0, "the position earned no token-side fees from the sells");

        // The split, recomputed here rather than read off an event.
        uint256 expectedTreasury18 =
            ArgusUnits.toNative18((quoteUsdc6 * LOCKER_TREASURY_BPS) / ArgusConstants.BPS);
        uint256 expectedCreator18 = ArgusUnits.toNative18(quoteUsdc6) - expectedTreasury18;

        // THE CREATOR'S 90% GOES TO THE CONFIGURED WALLET, NOT TO THE LAUNCHER,
        // and that is audit finding L-7. The locker's `creator` is
        // `p.tax.creatorWallet`; `msg.sender` is only who signed. The launcher's
        // balance is asserted UNCHANGED in the same breath, because the getter
        // alone would still pass if a future edit spelled the old behaviour
        // `tx.origin` - here the money has to be somewhere, and this says where.
        assertEq(
            treasury.balance - treasuryBefore, expectedTreasury18, "the treasury's LP fee share is wrong"
        );
        assertEq(
            creatorWallet.balance - creatorWalletBefore,
            expectedCreator18,
            "the creator's LP fee share is wrong"
        );
        assertEq(creator.balance, launcherBefore, "the LP fees paid the launcher instead of the wallet");
        assertEq(
            (treasury.balance - treasuryBefore) + (creatorWallet.balance - creatorWalletBefore),
            ArgusUnits.toNative18(quoteUsdc6),
            "the split lost or invented quote"
        );
        assertEq(address(locker).balance, 0, "the locker kept quote it had already split");
        assertEq(locker.claimableNative18(treasury), 0, "the treasury's push was parked, not paid");
        assertEq(locker.claimableNative18(creatorWallet), 0, "the creator's push was parked, not paid");
        assertEq(locker.claimableNative18(creator), 0, "the locker parked anything at all for the launcher");

        // The token leg is burned rather than paid to anyone: see the note on
        // {ArgusFeeLocker-_burnTokenSide}.
        assertEq(tok.balanceOf(ArgusConstants.DEAD) - deadBefore, tokenFees18, "the token leg was not burned");
        assertEq(tok.balanceOf(l.locker), 0, "the locker kept token fees");

        // FEES CAME OUT; PRINCIPAL DID NOT.
        _assertPositionStillLocked(l, anyone, "collect");
    }

    /*//////////////////////////////////////////////////////////////
                    5 - BONDING IS A FLAG, AND ONLY AT THE TICK
    //////////////////////////////////////////////////////////////*/

    function test_bondIsRefusedUntilTheTickIsCrossed_tokenIsToken0() public {
        _bondOnlyOnceTheTickIsCrossed(_launchForFree(true));
    }

    function test_bondIsRefusedUntilTheTickIsCrossed_tokenIsToken1() public {
        _bondOnlyOnceTheTickIsCrossed(_launchForFree(false));
    }

    /// @dev `bond()` moves no funds and migrates nothing. There is no separate
    ///      curve contract to graduate out of and no second pool to move to: the
    ///      LP has been locked since the launch transaction and the pool has been
    ///      tradeable since the same block. So the assertion on both sides of it
    ///      is a full ledger comparison - if somebody later reintroduces a
    ///      migration here, this is what fails.
    function _bondOnlyOnceTheTickIsCrossed(Launched memory l) internal {
        assertFalse(portal.bondable(l.token), "a launch below its bond tick reports bondable");

        Ledger memory beforeRefusal = _snapshot(l);
        vm.expectRevert(ArgusPortal.NotBonded.selector);
        vm.prank(anyone);
        portal.bond(l.token);
        _assertNothingMoved(l, beforeRefusal, "a refused bond");

        // Cross it for real, with a swap through the router rather than by
        // writing slot0.
        fundUsdc6(whale, BOND_BUY_USDC6);
        buyViaRouter02(l.token, whale, BOND_BUY_USDC6, 0);

        (, int24 tick,,,,,) = IUniswapV3Pool(l.pool).slot0();
        if (l.tokenIsToken0) {
            assertGe(tick, l.tickBond, "token0: the buy did not carry the tick up past the bond tick");
        } else {
            assertLe(tick, l.tickBond, "token1: the buy did not carry the tick down past the bond tick");
        }
        assertTrue(portal.bondable(l.token), "the bond tick is crossed and the launch is not bondable");

        // Asserted BEFORE the latch, deliberately: after `bonded` is set,
        // `curveProgressBps` returns BPS off the flag without ever reading
        // slot0, so the same assertion afterwards would only be checking the
        // write we just made.
        assertEq(portal.curveProgressBps(l.token), ArgusConstants.BPS, "progress is not full at the bond tick");

        Ledger memory beforeBond = _snapshot(l);

        vm.expectEmit(true, true, false, true, address(portal));
        emit ArgusPortal.Bonded(l.token, l.pool, l.positionId);
        // Permissionless: a milestone nobody can record is not a milestone.
        vm.prank(anyone);
        portal.bond(l.token);

        _assertNothingMoved(l, beforeBond, "a successful bond");

        (,,,, bool bonded,,,,,) = portal.launches(l.token);
        assertTrue(bonded, "the bond flag did not latch");
        assertFalse(portal.bondable(l.token), "a bonded launch still reports bondable");

        vm.expectRevert(ArgusPortal.AlreadyBonded.selector);
        vm.prank(anyone);
        portal.bond(l.token);

        // Still tradeable, and still locked. Bonding changed neither.
        assertEq(
            INonfungiblePositionManager(Arc.NPM).ownerOf(l.positionId), l.locker, "bonding moved the position"
        );
        fundUsdc6(anyone, 10e6);
        assertGt(buyViaRouter02(l.token, anyone, 10e6, 0), 0, "a bonded token stopped trading");
    }

    /*//////////////////////////////////////////////////////////////
                                  LEDGER
    //////////////////////////////////////////////////////////////*/

    function _snapshot(Launched memory l) internal view returns (Ledger memory s) {
        s.poolQuoteUsdc6 = IERC20(Arc.USDC).balanceOf(l.pool);
        s.poolTokens18 = IERC20(l.token).balanceOf(l.pool);
        s.lockerNative18 = l.locker.balance;
        s.lockerTokens18 = IERC20(l.token).balanceOf(l.locker);
        s.portalNative18 = address(portal).balance;
        s.creatorNative18 = creator.balance;
        s.creatorWalletNative18 = creatorWallet.balance;
        s.treasuryNative18 = treasury.balance;
        s.totalSupply18 = IERC20(l.token).totalSupply();
        s.accumulatedTax18 = ArgusTaxToken(payable(l.token)).accumulatedTax();
        s.poolLiquidity = IUniswapV3Pool(l.pool).liquidity();
        s.positionOwner = INonfungiblePositionManager(Arc.NPM).ownerOf(l.positionId);
    }

    function _assertNothingMoved(Launched memory l, Ledger memory s, string memory what) internal view {
        Ledger memory now_ = _snapshot(l);
        assertEq(now_.poolQuoteUsdc6, s.poolQuoteUsdc6, string.concat(what, " moved the pool's quote"));
        assertEq(now_.poolTokens18, s.poolTokens18, string.concat(what, " moved the pool's tokens"));
        assertEq(now_.lockerNative18, s.lockerNative18, string.concat(what, " moved the locker's quote"));
        assertEq(now_.lockerTokens18, s.lockerTokens18, string.concat(what, " moved the locker's tokens"));
        assertEq(now_.portalNative18, s.portalNative18, string.concat(what, " moved the Portal's quote"));
        assertEq(now_.creatorNative18, s.creatorNative18, string.concat(what, " paid the launcher"));
        assertEq(
            now_.creatorWalletNative18, s.creatorWalletNative18, string.concat(what, " paid the creator")
        );
        assertEq(now_.treasuryNative18, s.treasuryNative18, string.concat(what, " paid the treasury"));
        assertEq(now_.totalSupply18, s.totalSupply18, string.concat(what, " changed the supply"));
        assertEq(now_.accumulatedTax18, s.accumulatedTax18, string.concat(what, " touched the tax pot"));
        assertEq(now_.poolLiquidity, s.poolLiquidity, string.concat(what, " changed the pool's liquidity"));
        assertEq(now_.positionOwner, s.positionOwner, string.concat(what, " moved the position"));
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
            creatorWallet: creatorWallet,
            taxDuration: 0,
            minimumShareBalance: 0
        });
    }

    function _params() internal view returns (LaunchParams memory) {
        return LaunchParams({
            name: "Argus Lifecycle",
            symbol: "ARKL",
            totalSupply: SUPPLY,
            startFdvUsdc6: START_FDV,
            bondFdvUsdc6: BOND_FDV,
            tax: _cfg()
        });
    }

    function _meta() internal pure returns (TokenMeta memory) {
        return TokenMeta({imageURI: "ipfs://ark", website: "", twitter: "", telegram: ""});
    }

    /// @notice The launch record, in the shape this file uses.
    function _read(address token) internal returns (Launched memory l) {
        l.token = token;
        (
            ,
            l.tickStart,
            l.tickBond,
            l.tokenIsToken0,,
            l.pool,
            l.processor,
            l.tracker,
            l.locker,
            l.positionId
        ) = portal.launches(token);

        (,,,,,,, l.liquidity,,,,) = INonfungiblePositionManager(Arc.NPM).positions(l.positionId);

        vm.label(l.token, "ArgusToken");
        vm.label(l.pool, "Pool(ArgusToken/USDC 1%)");
        vm.label(l.locker, "ArgusFeeLocker");
        vm.label(l.processor, "ArgusTaxProcessor");
        vm.label(l.tracker, "ArgusDividendTracker");
    }

    /// @notice A user salt whose launch lands the requested side of `0x3600`.
    ///
    /// @dev Mirrors {ArgusPortal-_grindSalt} at `tries == 0` rather than calling
    ///      {ArgusPortal-predictToken}, for cost: `predictToken` runs the whole
    ///      grind and every iteration of it is a real `getPool` against Arc's
    ///      factory over RPC. Safe to shortcut because the grind returns its
    ///      first candidate whenever nothing occupies the predicted address,
    ///      which on a fresh fork is always - no code, and no 1% pool for an
    ///      address that has never existed. {_launchForFree} asserts the ordering
    ///      it actually got, so a drift between this and the Portal fails loudly.
    function _saltFor(bool wantTokenIsToken0) internal view returns (bytes32) {
        for (uint256 i; i < 4_000; ++i) {
            bytes32 userSalt = bytes32(i);
            bytes32 tokenSalt = bytes32(uint256(keccak256(abi.encode(creator, userSalt))));
            address predicted = Clones.predictDeterministicAddress(tokenImpl, tokenSalt, address(portal));
            if ((uint160(predicted) < uint160(Arc.USDC)) == wantTokenIsToken0) return userSalt;
        }
        revert("no salt lands that ordering");
    }
}
