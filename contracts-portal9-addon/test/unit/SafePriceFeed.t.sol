// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

// Test code: casts of bounded test values throughout.
// forge-lint: disable-start(unsafe-typecast)

import {IHooks} from "v4-core/interfaces/IHooks.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {ArgusV6SafeOwned} from "argus-v6/base/ArgusV6SafeOwned.sol";
import {IArgusV6PriceReader} from "argus-v6/interfaces/IArgusV6PriceReader.sol";
import {QuoteKind, PricePool, PricePoolSpec, PriceRead} from "argus-v6/types/ArgusV6Types.sol";
import {ArgusV6SafePriceFeed as Feed} from "../../src/ArgusV6SafePriceFeed.sol";
import {ArgusV6SafePriceReader as Reader1} from "../../src/ArgusV6SafePriceReader.sol";
import {AddonUnitBase} from "../helpers/AddonUnitBase.sol";

/// @notice M1: the feed's roles and refusals, the reader, and what the real registry does with them.
contract SafePriceFeedTest is AddonUnitBase {
    event PriceSet(
        address indexed asset, uint256 oldPrice, uint64 oldExpiry, uint256 price, uint64 expiry, bool overrideUsed
    );
    event PriceCleared(address indexed asset, uint256 oldPrice, uint64 oldExpiry);

    uint256 constant SPAN = 7 days;
    Feed feed;
    Reader1 r1;

    function setUp() public override {
        super.setUp();
        feed = new Feed(SAFE, address(usdc), SPAN);
        r1 = new Reader1();
        vm.startPrank(SAFE);
        reg.setPriceReader("SAFE_SET_PRICE", address(r1));
        reg.setPriceVenue(address(feed), "SAFE_SET_PRICE", true);
        vm.stopPrank();
    }

    function _exp(uint256 secs) internal view returns (uint64) {
        return uint64(vm.getBlockTimestamp() + secs);
    }

    function _set(uint256 p, uint256 secs) internal {
        vm.prank(SAFE);
        feed.setPrice(address(asset), p, _exp(secs), false);
    }

    function _nextBlock() internal {
        vm.roll(vm.getBlockNumber() + 1);
    }

    function _id() internal view returns (bytes32) {
        return bytes32(uint256(uint160(address(asset))));
    }

    function _pr() internal view returns (PriceRead memory) {
        return PriceRead(address(feed), _id(), false, 18, 6, 0, 1);
    }

    function _sp() internal view returns (PricePoolSpec memory s) {
        s.factory = address(feed);
        s.pool = address(asset);
        s.minLiquidity = 1;
    }

    // ---------------------------------------------------------------- the feed
    function test_constructor() public {
        vm.expectRevert(ArgusV6SafeOwned.ZeroAddress.selector);
        new Feed(address(0), address(usdc), SPAN);
        vm.expectRevert(ArgusV6SafeOwned.ZeroAddress.selector);
        new Feed(SAFE, address(0), SPAN);
        vm.expectRevert(Feed.ZeroExpirySpan.selector);
        new Feed(SAFE, address(usdc), 0);
        assertEq(feed.safe(), SAFE);
        assertEq(feed.usdc(), address(usdc));
        assertEq(feed.maxExpirySpan(), SPAN);
        assertEq(feed.MAX_CHANGE_BPS(), 5_000);
    }

    function test_safeOnly() public {
        vm.startPrank(OTHER);
        vm.expectRevert(ArgusV6SafeOwned.NotSafe.selector);
        feed.setPrice(address(asset), 1e18, _exp(1 days), false);
        vm.expectRevert(ArgusV6SafeOwned.NotSafe.selector);
        feed.clearPrice(address(asset));
        vm.stopPrank();
    }

    function test_setPrice_refusals_boundaries() public {
        vm.startPrank(SAFE);
        vm.expectRevert(abi.encodeWithSelector(Feed.BadAsset.selector, address(0)));
        feed.setPrice(address(0), 1e18, _exp(1 days), false);
        vm.expectRevert(abi.encodeWithSelector(Feed.BadAsset.selector, address(usdc)));
        feed.setPrice(address(usdc), 1e18, _exp(1 days), false);
        vm.expectRevert(abi.encodeWithSelector(Feed.BadPrice.selector, 0));
        feed.setPrice(address(asset), 0, _exp(1 days), false);
        uint256 tooBig = uint256(type(uint192).max) + 1;
        vm.expectRevert(abi.encodeWithSelector(Feed.BadPrice.selector, tooBig));
        feed.setPrice(address(asset), tooBig, _exp(1 days), false);
        uint256 latest = vm.getBlockTimestamp() + SPAN;
        vm.expectRevert(abi.encodeWithSelector(Feed.BadExpiry.selector, uint64(vm.getBlockTimestamp()), latest));
        feed.setPrice(address(asset), 1e18, uint64(vm.getBlockTimestamp()), false); // already over
        vm.expectRevert(abi.encodeWithSelector(Feed.BadExpiry.selector, uint64(latest + 1), latest));
        feed.setPrice(address(asset), 1e18, uint64(latest + 1), false); // beyond the span
        feed.setPrice(address(asset), type(uint192).max, uint64(latest), false); // both upper bounds accepted
        feed.setPrice(address(asset), type(uint192).max, uint64(vm.getBlockTimestamp() + 1), false); // the nearest expiry
        vm.stopPrank();
        (uint192 p, uint64 e) = feed.priceOf(address(asset));
        assertEq(p, type(uint192).max);
        assertEq(e, vm.getBlockTimestamp() + 1);
    }

    function test_setPrice_events_oldValues() public {
        vm.expectEmit(true, true, true, true);
        emit PriceSet(address(asset), 0, 0, 2e18, _exp(1 days), false);
        _set(2e18, 1 days);
        _nextBlock();
        vm.expectEmit(true, true, true, true);
        emit PriceSet(address(asset), 2e18, _exp(1 days), 3e18, _exp(2 days), false);
        _set(3e18, 2 days);
    }

    function test_maxChange_boundary_bothWays() public {
        _set(100e18, 1 days); // the first price has no limit
        vm.startPrank(SAFE);
        vm.expectRevert(abi.encodeWithSelector(Feed.ChangeTooLarge.selector, 100e18, 150e18 + 1));
        feed.setPrice(address(asset), 150e18 + 1, _exp(1 days), false);
        vm.expectRevert(abi.encodeWithSelector(Feed.ChangeTooLarge.selector, 100e18, 50e18 - 1));
        feed.setPrice(address(asset), 50e18 - 1, _exp(1 days), false);
        _nextBlock();
        feed.setPrice(address(asset), 150e18, _exp(1 days), false); // exactly +50%
        _nextBlock();
        feed.setPrice(address(asset), 75e18, _exp(1 days), false); // exactly -50%
        vm.stopPrank();
        (uint192 p,) = feed.priceOf(address(asset));
        assertEq(p, 75e18);
    }

    function test_maxChange_overrideFlag_marksTheEvent() public {
        _set(100e18, 1 days);
        vm.expectEmit(true, true, true, true);
        emit PriceSet(address(asset), 100e18, _exp(1 days), 1_000e18, _exp(1 days), true);
        vm.prank(SAFE);
        feed.setPrice(address(asset), 1_000e18, _exp(1 days), true);
    }

    function test_maxChange_comparesAgainstAnExpiredPriceToo() public {
        _set(100e18, 1 days);
        vm.warp(vm.getBlockTimestamp() + 2 days);
        vm.prank(SAFE);
        vm.expectRevert(abi.encodeWithSelector(Feed.ChangeTooLarge.selector, 100e18, 200e18));
        feed.setPrice(address(asset), 200e18, _exp(1 days), false);
    }

    function testFuzz_maxChange(uint128 oldP, uint128 newP) public {
        vm.assume(oldP > 0 && newP > 0);
        _set(oldP, 1 days);
        _nextBlock();
        uint256 diff = newP > oldP ? uint256(newP) - oldP : uint256(oldP) - newP;
        bool tooLarge = diff * 2 > oldP;
        vm.prank(SAFE);
        if (tooLarge) vm.expectRevert(abi.encodeWithSelector(Feed.ChangeTooLarge.selector, oldP, newP));
        feed.setPrice(address(asset), newP, _exp(1 days), false);
    }

    /// @dev Round 8 C2: clear then set used to move the price any amount without the flag.
    function test_clearPrice_stopsAtOnce_keepsTheBaseline() public {
        _set(100e18, 1 days);
        vm.expectEmit(true, true, true, true);
        emit PriceCleared(address(asset), 100e18, _exp(1 days));
        vm.prank(SAFE);
        feed.clearPrice(address(asset));
        (uint192 p, uint64 e) = feed.priceOf(address(asset));
        assertEq(p, 0);
        assertEq(e, 0);
        (uint192 bp, uint64 bb) = feed.baselineOf(address(asset));
        assertEq(bp, 100e18, "the baseline survives the clear");
        assertEq(bb, vm.getBlockNumber());
        vm.expectRevert(IArgusV6PriceReader.NoPrice.selector);
        r1.read(_pr());
        _nextBlock();
        vm.startPrank(SAFE);
        vm.expectRevert(abi.encodeWithSelector(Feed.ChangeTooLarge.selector, 100e18, 1_000e18));
        feed.setPrice(address(asset), 1_000e18, _exp(1 days), false);
        feed.setPrice(address(asset), 150e18, _exp(1 days), false); // within 50% of the cleared price
        vm.stopPrank();
    }

    function test_clearPrice_thenOverride_movesTheBaseline() public {
        _set(100e18, 1 days);
        vm.startPrank(SAFE);
        feed.clearPrice(address(asset));
        vm.expectEmit(true, true, true, true);
        emit PriceSet(address(asset), 0, 0, 1_000e18, _exp(1 days), true);
        feed.setPrice(address(asset), 1_000e18, _exp(1 days), true);
        vm.stopPrank();
        (uint192 bp,) = feed.baselineOf(address(asset));
        assertEq(bp, 1_000e18);
    }

    /// @dev Round 8 C2, compounding: one Safe batch of 50% steps used to multiply them without the flag.
    function test_oneChangePerBlock_aBatchCannotCompound() public {
        _set(100e18, 1 days);
        _nextBlock();
        vm.startPrank(SAFE);
        feed.setPrice(address(asset), 150e18, _exp(1 days), false);
        vm.expectRevert(abi.encodeWithSelector(Feed.OneChangePerBlock.selector, 150e18, 225e18));
        feed.setPrice(address(asset), 225e18, _exp(1 days), false); // 1.5 x 1.5 in one block
        vm.expectRevert(abi.encodeWithSelector(Feed.OneChangePerBlock.selector, 150e18, 150e18 - 1));
        feed.setPrice(address(asset), 150e18 - 1, _exp(1 days), false); // any other price, however close
        feed.setPrice(address(asset), 150e18, _exp(2 days), false); // the same price: a new expiry only
        feed.setPrice(address(asset), 225e18, _exp(1 days), true); // the flag: the signers meant it
        vm.stopPrank();
        (uint192 p, uint64 e) = feed.priceOf(address(asset));
        assertEq(p, 225e18);
        assertEq(e, _exp(1 days));
        _nextBlock();
        _set(300e18, 1 days); // the next block, against the new baseline
    }

    function test_firstPriceEver_noLimit_baselineRecorded() public {
        (uint192 bp0,) = feed.baselineOf(address(asset));
        assertEq(bp0, 0);
        _set(type(uint192).max, 1 days);
        (uint192 bp, uint64 bb) = feed.baselineOf(address(asset));
        assertEq(bp, type(uint192).max);
        assertEq(bb, vm.getBlockNumber());
    }

    // ---------------------------------------------------------------- the reader
    function test_declarations() public view {
        assertEq(r1.venueKind(), bytes32("SAFE_SET_PRICE"));
        assertEq(r1.KIND(), bytes32("SAFE_SET_PRICE"));
        assertFalse(r1.currentPriceOnly());
    }

    function test_confirm_refusesBadSpecs() public {
        _set(1e18, 1 days);
        address f = address(feed);
        PricePoolSpec memory s = _sp();
        s.pool = address(0);
        vm.expectRevert(IArgusV6PriceReader.BadPoolSpec.selector);
        r1.confirm(f, s);
        s = _sp();
        s.twapWindow = 1;
        vm.expectRevert(IArgusV6PriceReader.BadPoolSpec.selector);
        r1.confirm(f, s);
        s = _sp();
        s.v4Key.currency0 = Currency.wrap(address(1));
        vm.expectRevert(IArgusV6PriceReader.BadPoolSpec.selector);
        r1.confirm(f, s);
        s = _sp();
        s.v4Key.currency1 = Currency.wrap(address(1));
        vm.expectRevert(IArgusV6PriceReader.BadPoolSpec.selector);
        r1.confirm(f, s);
        s = _sp();
        s.v4Key.fee = 1;
        vm.expectRevert(IArgusV6PriceReader.BadPoolSpec.selector);
        r1.confirm(f, s);
        s = _sp();
        s.v4Key.tickSpacing = 1;
        vm.expectRevert(IArgusV6PriceReader.BadPoolSpec.selector);
        r1.confirm(f, s);
        s = _sp();
        s.v4Key.hooks = IHooks(address(1));
        vm.expectRevert(IArgusV6PriceReader.BadPoolSpec.selector);
        r1.confirm(f, s);
    }

    function test_confirm_noPrice_expired_boundary() public {
        vm.expectRevert(IArgusV6PriceReader.PoolNotConfirmed.selector);
        r1.confirm(address(feed), _sp());
        _set(1e18, 100);
        vm.warp(vm.getBlockTimestamp() + 100);
        r1.confirm(address(feed), _sp()); // at the expiry second: valid
        vm.warp(vm.getBlockTimestamp() + 1);
        vm.expectRevert(IArgusV6PriceReader.PoolNotConfirmed.selector);
        r1.confirm(address(feed), _sp());
    }

    function test_confirm_returnsFeedAssetAndSortedPair() public {
        _set(1e18, 1 days);
        (address p, bytes32 id, address t0, address t1) = r1.confirm(address(feed), _sp());
        assertEq(p, address(feed));
        assertEq(id, _id());
        (address a, address b) =
            address(asset) < address(usdc) ? (address(asset), address(usdc)) : (address(usdc), address(asset));
        assertEq(t0, a);
        assertEq(t1, b);
        assertLt(uint160(t0), uint160(t1));
    }

    function test_confirm_sorted_whenAssetIsAboveAndBelowUsdc() public {
        // two feeds whose usdc sits above and below the asset: both orders of the sort
        Feed high = new Feed(SAFE, address(type(uint160).max), SPAN);
        Feed low = new Feed(SAFE, address(1), SPAN);
        vm.startPrank(SAFE);
        high.setPrice(address(asset), 1e18, _exp(1 days), false);
        low.setPrice(address(asset), 1e18, _exp(1 days), false);
        vm.stopPrank();
        PricePoolSpec memory s = _sp();
        (,, address t0, address t1) = r1.confirm(address(high), s);
        assertEq(t0, address(asset));
        assertEq(t1, address(type(uint160).max));
        (,, t0, t1) = r1.confirm(address(low), s);
        assertEq(t0, address(1));
        assertEq(t1, address(asset));
    }

    function test_read_price_expiry_boundary_window() public {
        vm.expectRevert(IArgusV6PriceReader.NoPrice.selector);
        r1.read(_pr());
        _set(123e18, 100);
        assertEq(r1.read(_pr()), 123e18);
        vm.warp(vm.getBlockTimestamp() + 100);
        assertEq(r1.read(_pr()), 123e18, "valid at the expiry second");
        vm.warp(vm.getBlockTimestamp() + 1);
        vm.expectRevert(abi.encodeWithSelector(Reader1.Expired.selector, uint64(vm.getBlockTimestamp() - 1)));
        r1.read(_pr());
        PriceRead memory r = _pr();
        r.twapWindow = 1;
        vm.expectRevert(IArgusV6PriceReader.BadWindow.selector);
        r1.read(r);
    }

    function test_read_ignoresLiquidityOrderAndDecimals() public {
        _set(5e18, 1 days);
        assertEq(r1.read(PriceRead(address(feed), _id(), true, 6, 18, 0, type(uint128).max)), 5e18);
    }

    // ---------------------------------------------------------------- what the registry does with it
    function test_registry_route_primaryAlone_expiry_failsClosed() public {
        _set(42e18, 100);
        vm.startPrank(SAFE);
        reg.admitQuote(address(asset), QuoteKind.TOKEN, false, 1, 0);
        reg.setPricePools(address(asset), _spec(address(feed), address(asset), 0, 1), 0);
        vm.stopPrank();
        (PricePool[] memory p,) = reg.pricePools(address(asset));
        assertEq(p[0].pool, address(feed));
        assertEq(p[0].poolId, _id());
        assertFalse(p[0].currentPriceOnly);
        (uint256 price,, bool ok) = reg.priceUsd(address(asset));
        assertTrue(ok);
        assertEq(price, 42e18);
        (uint256 bp, bool bok) = reg.refreshBondPrice(address(asset));
        assertTrue(bok);
        assertEq(bp, 42e18);
        vm.warp(vm.getBlockTimestamp() + 101);
        vm.roll(vm.getBlockNumber() + 1);
        (,, ok) = reg.priceUsd(address(asset));
        assertFalse(ok, "expired: the Portal path does not price");
        (, bok) = reg.refreshBondPrice(address(asset));
        assertFalse(bok, "expired: a forced refresh does not price");
        // As the NatSpec says: a stored bond price still serves a caller who accepts its age (bondPriceUsd, not refresh)
        (bp, bok) = reg.bondPriceUsd(address(asset), 10);
        assertTrue(bok, "the stored bond price outlives the feed by up to maxAge blocks");
        assertEq(bp, 42e18);
    }

    function test_registry_refusesAnExpiredPriceAtRegistration() public {
        _set(42e18, 100);
        vm.warp(vm.getBlockTimestamp() + 101);
        vm.startPrank(SAFE);
        reg.admitQuote(address(asset), QuoteKind.TOKEN, false, 1, 0);
        vm.expectRevert(IArgusV6PriceReader.PoolNotConfirmed.selector);
        reg.setPricePools(address(asset), _spec(address(feed), address(asset), 0, 1), 0);
        vm.stopPrank();
    }

    function test_registry_setPrice_portalPathSeesItAtOnce_bondPathAtRefresh() public {
        _set(42e18, 1 days);
        vm.startPrank(SAFE);
        reg.admitQuote(address(asset), QuoteKind.TOKEN, false, 1, 0);
        reg.setPricePools(address(asset), _spec(address(feed), address(asset), 0, 1), 0);
        vm.stopPrank();
        reg.refreshBondPrice(address(asset));
        _nextBlock();
        _set(50e18, 1 days);
        (uint256 price,,) = reg.priceUsd(address(asset));
        assertEq(price, 50e18);
        (uint256 stored,) = reg.bondPrice(address(asset));
        assertEq(stored, 42e18);
        (uint256 bp,) = reg.refreshBondPrice(address(asset));
        assertEq(bp, 50e18);
    }
}
