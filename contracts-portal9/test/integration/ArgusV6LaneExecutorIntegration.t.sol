// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ArgusV6LaunchMath} from "../../src/libraries/ArgusV6LaunchMath.sol";
import {IArgusV6LaneExecutor} from "../../src/interfaces/IArgusV6LaneExecutor.sol";
import {LaunchParams, LaunchRecord, PermitData, SkipReason} from "../../src/types/ArgusV6Types.sol";
import {ArgusV6Fees} from "../../src/libraries/ArgusV6Fees.sol";
import {MockERC20D} from "../p1a/mocks/MockTokens.sol";
import {PermitSigning} from "../p1d/PermitSigning.sol";
import {LaneIntegrationBase, Create2Deployer} from "./LaneIntegrationBase.sol";

/// @notice R10c: the REAL lane executor behind the REAL Portal (R-EX-0…R-EX-5, R-POR-9, R-POR-11, R-POR-13).
///         - WIRING: the executor deployed through the CREATE2 deployer with an explicit `deployer` (Q-D1) passes the
///           Portal's cross-check (`portal()`, the PartsFactory's `laneExecutor()`).
///         - END TO END, both token orderings: a plain `launch` and a one-signature `launchWithPermit` (USDC,
///           EIP-3009), public trades, then `crankBuy` / `crankLiquidity` / `crank` by a keeper. The executor finds the
///           launch through `launches(token)` with the Portal's real `positionId`, burns to dEaD (the BUY group is
///           burn-only since the lane removal, 2026-10-10), adds to the SAME position through the real locker, and
///           skips (DUST, RATE, ROOM) without touching state.
contract ArgusV6LaneExecutorIntegrationTest is LaneIntegrationBase, PermitSigning {
    uint256 constant SIGNER_PK = 0xA11CE5161;
    address constant RELAYER = address(0x4E1A7E4);

    // ================================================================ R-POR-11: wiring the real executor
    /// @notice §10 step 2 / Q-D1 / R-POR-11: the executor sits at its CREATE2 address, names the deploy key (not the
    ///         CREATE2 deployer) as `deployer`, took the Portal once, and the Portal's cross-check passed against it.
    function test_R_POR_11_realExecutorPassesTheCrossCheck() public {
        assertTrue(portal.wired(), "the cross-check passed");
        assertEq(ex.deployer(), DEPLOYER, "explicit deployer, not the CREATE2 deployer");
        assertTrue(ex.deployer() != Create2Deployer.ADDR);
        assertEq(ex.portal(), address(portal));
        assertEq(partsFactory.laneExecutor(), address(ex));
        assertEq(address(ex.poolManager()), address(pm));
        assertEq(address(ex.positionManager()), address(posm));
        // The one-shot setter is locked, and only ever the deployer's.
        vm.prank(DEPLOYER);
        vm.expectRevert(IArgusV6LaneExecutor.PortalAlreadySet.selector);
        ex.setPortal(address(0xBAD));
        vm.prank(Create2Deployer.ADDR);
        vm.expectRevert(IArgusV6LaneExecutor.NotDeployer.selector);
        ex.setPortal(address(0xBAD));
    }

    // ================================================================ end to end, plain `launch`
    /// @notice A 6-decimal quote below the token (quote = currency0): launch → trades → BUY, LIQUIDITY, both.
    function test_e2e_plainLaunch_quoteIsCurrency0() public {
        _e2e(_launchOrdered(quotes[0], true, 300, 500));
    }

    /// @notice A 6-decimal quote above the token (quote = currency1).
    function test_e2e_plainLaunch_quoteIsCurrency1() public {
        _e2e(_launchOrdered(quotes[1], false, 300, 500));
    }

    /// @notice An 18-decimal quote, both orderings (the executor's sizing at another scale).
    function test_e2e_plainLaunch_18Decimals_bothOrderings() public {
        _e2e(_launchOrdered(quotes[4], true, 300, 500));
        _e2e(_launchOrdered(quotes[5], false, 300, 500));
    }

    // ================================================================ end to end, `launchWithPermit`
    /// @notice R-POR-13 then R-EX: a one-signature USDC launch submitted by a relayer, in both orderings of USDC
    ///         against the token, then trades and cranks. The executor needs nothing from the permit path.
    function test_e2e_launchWithPermit_USDC_bothOrderings() public {
        address signer = vm.addr(SIGNER_PK);
        for (uint256 o; o < 2; ++o) {
            address token = _permitLaunch(signer, o == 0);
            assertEq(creatorRegistry.creatorOfRecord(token), signer);
            assertEq(USDC < token, o == 0, "the requested ordering");
            _e2e(token);
        }
    }

    /// @dev The relayed one-signature USDC launch.
    function _permitLaunch(address signer, bool quoteLow) internal returns (address token) {
        MockERC20D(USDC).mint(signer, 1e12);
        LaunchParams memory p = _paramsOrdered(signer, USDC, quoteLow, 300, 500);
        (bytes32 dg, uint256 total) = _permitDigest(p, signer);
        PermitData memory d = PermitData(signer, 0, _sign3009(SIGNER_PK, USDC, address(portal), total, p.deadline, dg));
        vm.prank(RELAYER, RELAYER);
        token = portal.launchWithPermit(p, d);
    }

    /// @dev The terms the launcher signs (`previewTerms`, then the digest).
    function _permitDigest(LaunchParams memory p, address signer) internal view returns (bytes32 dg, uint256 total) {
        (, uint256 seed,, uint256 fee,) = portal.previewTerms(p.quote, p.buyTaxBps, p.sellTaxBps, p.alloc);
        (dg, total) = ArgusV6LaunchMath.launchDigest(p, address(portal), signer, seed, fee);
    }

    // ================================================================ skips
    /// @notice R-EX-2 no-ops through the real Portal: a launch with no income skips DUST in both groups; a second
    ///         crank of the same group in the same block skips (DUST once the budget is spent, else RATE); a pump of
    ///         more than MAX_MOVE/2 after the block's anchor leaves the other group no ROOM. Every skip leaves the
    ///         executor's two slots unchanged.
    function test_e2e_skips_bothOrderings() public {
        for (uint256 o; o < 2; ++o) {
            address token = _launchOrdered(quotes[o], o == 0, 300, 500);
            _skipsNoIncome(token);
            _skipsSecondBuy(token);
            _skipsRoom(token, o == 0);
        }
    }

    /// @dev The skip cases, one helper each.
    function _skipsNoIncome(address token) internal {
        _next(ArgusV6Fees.K);
        (bytes32 a0, bytes32 b0) = _stateOf(token);
        Out memory s = _crank(token, 0);
        assertTrue(s.buySkipped && s.buyWhy == SkipReason.DUST, "no income: BUY DUST");
        assertTrue(s.liqSkipped && s.liqWhy == SkipReason.DUST, "no income: LIQUIDITY DUST");
        _assertUnchanged(token, a0, b0);
    }

    function _skipsSecondBuy(address token) internal {
        _trade(token, 8, 300e6);
        _next(ArgusV6Fees.K);
        Out memory b = _crank(token, 1);
        assertTrue(b.buyRan, "BUY executes");
        (bytes32 a0, bytes32 b0) = _stateOf(token);
        Out memory again = _crank(token, 1);
        assertTrue(again.buySkipped, "a second BUY in the block skips");
        assertTrue(again.buyWhy == SkipReason.RATE || again.buyWhy == SkipReason.DUST);
        _assertUnchanged(token, a0, b0);
    }

    /// @dev ROOM: the anchor is this block's; a public buy lifts spot ~120 ticks, past bound = anchor x 1.0001^50.
    function _skipsRoom(address token, bool quoteLow) internal {
        int24 t0 = _tick(token);
        _pumpTicks(token, 120);
        int24 moved = _tick(token) - t0;
        assertGe(quoteLow ? -moved : moved, 100, "spot moved up in the buy direction");
        (bytes32 a0, bytes32 b0) = _stateOf(token);
        Out memory r = _crank(token, 2);
        assertTrue(r.liqSkipped && r.liqWhy == SkipReason.ROOM, "spot above the bound: LIQUIDITY has no room");
        _assertUnchanged(token, a0, b0);
    }

    /// @notice R-EX-2 shared anchor (v1.9): BUY and LIQUIDITY in separate calls in ONE block share one anchor and
    ///         one bound. After BUY moved spot to the bound, LIQUIDITY in the same block has no ROOM (no state written);
    ///         K blocks later, once the reference has followed, it executes. Both orderings.
    function test_e2e_sameBlockSharesTheAnchor_bothOrderings() public {
        for (uint256 o; o < 2; ++o) {
            _sameBlockSharesTheAnchor(_launchOrdered(quotes[o], o == 0, 300, 500));
        }
    }

    /// @dev One ordering.
    function _sameBlockSharesTheAnchor(address token) internal {
        _trade(token, 8, 300e6);
        _next(ArgusV6Fees.K);
        assertTrue(_crank(token, 1).buyRan);
        (uint160 anchor,,,) = ex.launchState(token);
        (bytes32 a0, bytes32 b0) = _stateOf(token);
        Out memory q = _crank(token, 2);
        assertTrue(q.liqSkipped && q.liqWhy == SkipReason.ROOM, "same block: the bound is BUY's, already reached");
        _assertUnchanged(token, a0, b0);
        (uint160 anchor2,,,) = ex.launchState(token);
        assertEq(anchor2, anchor, "one anchor per block");
        _next(ArgusV6Fees.K);
        assertTrue(_crank(token, 2).liqRan, "K blocks later LIQUIDITY executes");
    }

    // ================================================================ authentication through the real Portal
    /// @notice R-EX-1: an address the Portal never launched is refused (`NotALaunch`), whatever it is.
    function test_e2e_notALaunchRefused() public {
        vm.expectRevert(abi.encodeWithSelector(IArgusV6LaneExecutor.NotALaunch.selector, quotes[0]));
        ex.crank(quotes[0]);
        address token = _launchOrdered(quotes[0], true, 300, 500);
        LaunchRecord memory r = portal.launches(token);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6LaneExecutor.NotALaunch.selector, r.hook));
        ex.crankBuy(r.hook);
    }

    /// @notice R-EX-1 escrow views: an escrow answering for another token, or another quote, is refused
    ///         (`EscrowMismatch`). The real Portal never binds such an escrow, so the views are mocked on a real
    ///         launch's escrow; with the mocks cleared the same launch cranks.
    function test_e2e_escrowViewsAuthenticated() public {
        address token = _launchOrdered(quotes[0], true, 300, 500);
        address escrow = portal.launches(token).escrow;
        vm.mockCall(escrow, abi.encodeWithSignature("token()"), abi.encode(address(0xBAD)));
        vm.expectRevert(abi.encodeWithSelector(IArgusV6LaneExecutor.EscrowMismatch.selector, token));
        ex.crank(token);
        vm.clearMockedCalls();
        vm.mockCall(escrow, abi.encodeWithSignature("quote()"), abi.encode(quotes[1]));
        vm.expectRevert(abi.encodeWithSelector(IArgusV6LaneExecutor.EscrowMismatch.selector, token));
        ex.crankBuy(token);
        vm.clearMockedCalls();
        _next(ArgusV6Fees.K);
        Out memory s = _crank(token, 0);
        assertTrue(s.buySkipped && s.liqSkipped, "the genuine escrow authenticates (no income yet: DUST)");
    }

    // ================================================================ the flow @dev Trades, then `crankBuy` (burn:
    /// every token bought to dEaD), `crankLiquidity` (same position) K blocks later, then
    ///      more trades and `crank` K blocks after that. Every crank is checked against balances and the escrow.
    function _e2e(address token) internal {
        _assertOwnPosition(token);
        LaunchRecord memory r = portal.launches(token);
        _next(10); // past the 3-second anti-snipe window
        _trade(token, 8, 300 * 10 ** MockERC20D(r.quote).decimals());
        _next(ArgusV6Fees.K);

        // BUY: one swap, every token bought to dEaD, the BURN budget down by the quote spent.
        uint256 bBuy = _budgetBuy(token);
        assertGe(bBuy, _escrow(token).minCrankRaw(), "trading funded the BUY group");
        uint256 dead0 = IERC20(token).balanceOf(DEAD);
        uint256 vault0 = IERC20(token).balanceOf(address(vault));
        Out memory b = _crank(token, 1);
        assertTrue(b.buyRan, "BUY executed");
        assertGt(b.burnTokens, 0);
        assertEq(IERC20(token).balanceOf(DEAD) - dead0, b.burnTokens, "every token bought to dEaD");
        assertEq(IERC20(token).balanceOf(address(ex)), 0, "the executor keeps no BUY token");
        assertEq(IERC20(token).balanceOf(address(vault)), vault0, "nothing reaches the vault slot");
        assertEq(bBuy - _budgetBuy(token), b.burnQuote, "BUY budget falls by the quote spent");
        assertEq(IERC20(r.quote).balanceOf(address(ex)), 0, "no quote left in the executor");

        // LIQUIDITY, K blocks later: the SAME position grows; no new NFT. (In BUY's block it would skip ROOM: the anchor
        // is shared per block and BUY used the block's MAX_MOVE/2 of room, test_e2e_sameBlockSharesTheAnchor.)
        _next(ArgusV6Fees.K);
        uint256 bLiq = _budgetLiq(token);
        uint256 liq0 = posm.getPositionLiquidity(r.positionId);
        uint256 nft0 = posm.nextTokenId();
        Out memory q = _crank(token, 2);
        assertTrue(q.liqRan, "LIQUIDITY executed");
        assertGt(q.liqAdded, 0);
        assertEq(posm.getPositionLiquidity(r.positionId), liq0 + q.liqAdded, "added to the recorded position");
        assertEq(posm.nextTokenId(), nft0, "never a new position");
        assertEq(bLiq - _budgetLiq(token), q.liqQuoteSwapped + q.liqQuoteAdded, "LIQUIDITY budget = swapped + added");
        assertEq(IERC20(r.quote).balanceOf(address(ex)), 0);
        _assertOwnPosition(token);

        // Both groups through `crank(token)`, K blocks later, after more trading.
        _trade(token, 4, 300 * 10 ** MockERC20D(r.quote).decimals());
        _next(ArgusV6Fees.K);
        Out memory c = _crank(token, 0);
        assertTrue(c.buyRan || c.buySkipped);
        assertTrue(c.liqRan || c.liqSkipped);
        assertTrue(c.buyRan || c.liqRan, "the keeper's crank executes a group");
        (, uint32 ab, uint32 lb, uint32 ll) = ex.launchState(token);
        assertEq(ab, vm.getBlockNumber(), "anchor stored this block");
        if (c.buyRan) assertEq(lb, vm.getBlockNumber());
        if (c.liqRan) assertEq(ll, vm.getBlockNumber());
    }

    function _assertUnchanged(address token, bytes32 a0, bytes32 b0) internal view {
        (bytes32 a1, bytes32 b1) = _stateOf(token);
        assertEq(a1, a0, "a skip leaves slot 1 unchanged");
        assertEq(b1, b0, "a skip leaves slot 2 unchanged");
    }
}
