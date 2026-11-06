// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Vm} from "forge-std/Vm.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ArgusV6Escrow} from "../../src/ArgusV6Escrow.sol";
import {IArgusV6Token} from "../../src/interfaces/IArgusV6Token.sol";
import {IArgusV6Portal} from "../../src/interfaces/IArgusV6Portal.sol";
import {IArgusV6TakeoverDesk} from "../../src/interfaces/IArgusV6TakeoverDesk.sol";
import {IArgusV6TaxHook} from "../../src/interfaces/IArgusV6TaxHook.sol";
import {IArgusV6VestingVault} from "../../src/interfaces/IArgusV6VestingVault.sol";
import {
    DevLock,
    Lane,
    LaunchParams,
    LaunchRecord,
    PayoutConfig,
    PayoutMode,
    PricePoolSpec,
    QuoteKind,
    RouterLeg
} from "../../src/types/ArgusV6Types.sol";
import {MockBlocklistToken} from "../p1a/mocks/MockTokens.sol";
import {MockUniV3Pool} from "../p1a/mocks/PriceVenueMocks.sol";
import {FullLineUnitBase} from "./FullLineUnitBase.sol";
import {
    CheckpointHook, CreditProbe, DonationProbe, FullLineEnv, FullLineHandler, LL
} from "./FullLineInvariantHandler.sol";

/// @notice R14 Part C: the §9.1 invariants I-1…I-18 as Foundry invariant tests on the FULL LINE (every contract real,
///         the `ArgusV6VestingVault` in slot 7 included), and (vesting vault) the dev-lock invariants VV in the SAME
///         campaign. Five launches cover both token orderings and 6- and 18-decimal quotes, every payout mode, a basket
///         quote and a blocklistable 6-decimal quote:
///         - L0: USDC (6, USD), quote = currency0, WALLET(W), 3%/5%; dev lock 50%, 30 daily tranches after 1 day
///         - L1: USDC, quote = currency1, SPLIT(3), 1%/10%
///         - L2: the basket (18, USDC 0.5 + Q18 0.25), IDENTITY(x:42), 10%/1%
///         - L3: QB (6, $1, P1a's `MockBlocklistToken`), WALLET(W2), 2%/2%
///         - L4: Q18 (18, $2, real v3 TWAP reader), SPLIT(2), 5%/3%; dev lock 100%, one unlock after 7 days
///         Both dev locks are on the opening buy's output for RECIPIENT (the opening-buy recipient, who never trades).
///         The handler (`FullLineHandler`, FullLineInvariantHandler.sol) drives every user and Safe action across the
///         line (4 swap shapes, cranks, claims, identity claims, the router, the CTO desk, blocklisting, a broken
///         oracle, the pause, outsider liquidity, factory pokes, same-block sandwiches, basket mint/redeem, (v2.24)
///         donations to the launch pools through `DonationProbe`, (IA-F1) credits through `CreditProbe`, and
///         permissionless `release` / `releaseMany` of the dev locks by any caller with time at vesting scale); each
///         action keeps ghost state that the invariants here read. No invariant is weakened: each assertion is the
///         §9.1 statement or a system-level consequence of it, and the report says which part of each I-n a handler
///         can reach.
/// @dev The fixture (this contract: the line, the launches, the invariants) and the actions (the handler) are two
///      contracts since the vesting-vault test hardening: as one, the fixture was ~357 KB of runtime and adding a
///      dev-lock action tripped a via-IR internal compiler error ("Assembly exception for bytecode", V3). The handler is
///      deployed by artifact (`deployCode`), so neither embeds the other's code. The dev-lock suite of V3
///      (`ArgusV6FullLineDevLockInvariant.t.sol`: the same two locks, buys / sells / warps / releases only) is folded in
///      here: its setUp checks are `_setUpLaunch`'s, its three invariants are the VV ones below.
///      Runs and depth: the ONE recorded exception to v2.19 §0.11 Q8 (no suite lowers its own runs below the default),
///      decided in v2.22 §0.14 R16a Q1 (option b). The default profile keeps 32 × 100 so `make ci` stays a few
///      minutes; the `ci` profile runs the profile defaults, 512 × 500 (~30 min); the audit tag (R16c) runs it at
///      256 × 500 as evidence. The `ci.invariant.runs = 512` / `ci.invariant.depth = 500` lines repeat foundry.toml's
///      `[profile.ci.invariant]` on purpose: Foundry 1.7.1 applies a `default.` inline key under EVERY profile that
///      does not set its own (measured R16d), so without them `ci` would also run 32 × 100. Keep them equal to
///      foundry.toml. `fail-on-revert = true` reaches `ci` the same way.
contract ArgusV6FullLineInvariantTest is FullLineUnitBase {
    address constant ALICE = address(0xA11CE);
    address constant BOB = address(0xB0B);
    address constant CAROL = address(0xCA201);
    address constant W2 = address(0xC0FFEE2);
    address constant ATTACKER = address(0xA77AC);
    uint256 constant N = 5;
    /// @dev AF-42: a run of at least this many handler calls must have called the Zap. Each call picks one of 28
    ///      targeted functions (`FullLineHandler.selectors()`; AF-86 item 14: this said 30), `zapBuy` always calls the
    ///      Zap, so a 450-call run misses it with probability at most (27/28)^450 < 7.9e-8 (about 4.0e-5 over a 512-run
    ///      ci campaign). The default profile's 100-call runs miss it about 2.6% of the time, so there the check would
    ///      be noise and is not made; the `ci` profile (500) makes it.
    uint256 constant ZAP_CHECK_MIN_CALLS = 450;

    LL[5] ls;
    MockBlocklistToken qb;
    FullLineHandler h;
    // The two dev locks (L0, L4): their vault ids and RECIPIENT's liquid share at launch.
    uint256[2] devId;
    uint256[2] devLiquid;

    // ================================================================ set-up
    function setUp() public override {
        super.setUp();
        // QB: a blocklistable 6-decimal quote at $1 on the v3 TWAP (P1a's mock venue).
        qb = new MockBlocklistToken();
        MockUniV3Pool qbPool = new MockUniV3Pool(USDC, address(qb), 500);
        qbPool.setMeanTick(0);
        v3Factory.register(qbPool);
        PricePoolSpec[] memory specs = new PricePoolSpec[](1);
        (specs[0].factory, specs[0].pool, specs[0].twapWindow, specs[0].minLiquidity) =
        (address(v3Factory), address(qbPool), 600, 1);
        vm.startPrank(SAFE);
        reg.admitQuote(address(qb), QuoteKind.TOKEN, false, 1e6, 0);
        reg.setPricePools(address(qb), specs, 0);
        vm.stopPrank();

        DevLock memory none;
        _setUpLaunch(0, USDC, true, _wallet(W), 300, 500, DevLock(5_000, 1 days, 1 days, 30));
        _setUpLaunch(1, USDC, false, _split(3, 0), 100, 1_000, none);
        _setUpLaunch(
            2,
            address(basket),
            address(basket) < address(0x8000000000000000000000000000000000000000),
            _identity(X, SUBJECT),
            1_000,
            100,
            none
        );
        _setUpLaunch(
            3, address(qb), address(qb) < address(0x8000000000000000000000000000000000000000), _wallet(W2), 200, 200, none
        );
        _setUpLaunch(4, Q18, true, _split(2, 0x50), 500, 300, DevLock(10_000, 7 days, 0, 1));
        // A launch kept ready for the paused-launch probe (I-13).
        LaunchParams memory pausedLaunch = _params(CREATOR, USDC, _wallet(W));
        _next(10); // past every snipe window
        for (uint256 i; i < N; ++i) {
            // v2.19 R-TOK-4 (ESCROW-03): the watched set starts with the token excluding itself and the Portal.
            assertTrue(IArgusV6Token(ls[i].token).isExcluded(ls[i].token), "ESCROW-03: token not self-excluded");
            assertTrue(IArgusV6Token(ls[i].token).isExcluded(address(portal)), "Portal not excluded");
        }
        // The handler takes the I-6 / I-8 / I-12 baselines (`cfgHash`, `exclHash`, the hook checkpoints) and deploys
        // the three probes in its constructor, at this point of the set-up.
        h = FullLineHandler(
            deployCode(
                "FullLineInvariantHandler.sol:FullLineHandler",
                abi.encode(_env(), ls, abi.encode(pausedLaunch), devId, devLiquid)
            )
        );
        _checkNames();
        // The handler's 26 fuzz entry points only (its other external functions serve the probes and the invariants).
        targetContract(address(h));
        targetSelector(FuzzSelector(address(h), h.selectors()));
        // v2.24 (IA1-001): donations, refused by every launch hook. Only `donate` is fuzzed on the probe.
        bytes4[] memory only = new bytes4[](1);
        only[0] = DonationProbe.donate.selector;
        targetSelector(FuzzSelector(address(h.donor()), only));
        // IA-F1: credits on a launch's own position without a donation. Only `credit` is fuzzed on the probe.
        only = new bytes4[](1);
        only[0] = CreditProbe.credit.selector;
        targetSelector(FuzzSelector(address(h.creditor()), only));
    }

    /// @dev A launch with the requested ordering. With a dev lock (`dl.count != 0`, L0 and L4) the opening buy's FULL
    ///      output is split with no tax in either direction: exactly floor(out * lockBps / 10,000) credited to and held
    ///      by the vault for RECIPIENT (`openingBuyRecipient`), exactly the rest to RECIPIENT; the vault is excluded; the
    ///      Portal keeps nothing (V3's dev-lock suite, folded in).
    function _setUpLaunch(
        uint256 i,
        address quote,
        bool quoteLow,
        PayoutConfig memory payout,
        uint16 b,
        uint16 s,
        DevLock memory dl
    ) internal {
        LaunchParams memory p = _params(CREATOR, quote, payout);
        (p.buyTaxBps, p.sellTaxBps) = (b, s);
        p.devLock = dl;
        for (uint256 k;; ++k) {
            p.tokenSalt = keccak256(abi.encode("r14.order", i, k));
            if ((quote < portal.predictToken(CREATOR, p.tokenSalt, p.name, p.symbol)) == quoteLow) break;
        }
        _finalize(p, CREATOR);
        vm.recordLogs();
        (address token,) = _launch(p, CREATOR);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        LaunchRecord memory r = portal.launches(token);
        assertEq(r.tokenIsToken0, !quoteLow, "the requested ordering");
        ls[i] = LL(token, quote, r.escrow, r.hook, b, s);
        if (dl.count == 0) return;
        uint256 j = i == 0 ? 0 : 1;
        uint256 out = _openingBuyOut(logs);
        uint256 id = vault.lockCount();
        IArgusV6VestingVault.Lock memory l = vault.getLock(id);
        uint256 locked = out * dl.lockBps / 10_000;
        assertEq(l.token, token);
        assertEq(l.beneficiary, RECIPIENT, "beneficiary = openingBuyRecipient");
        assertEq(uint256(l.amount), locked, "untaxed in: the vault credits exactly the locked share");
        assertEq(IERC20(token).balanceOf(address(vault)), locked, "untaxed in: the vault holds exactly that");
        assertEq(IERC20(token).balanceOf(RECIPIENT), out - locked, "untaxed: the rest, exactly, to the recipient");
        assertEq(IERC20(token).balanceOf(address(portal)), 0);
        assertTrue(IArgusV6Token(token).isExcluded(address(vault)), "the vault is excluded");
        (devId[j], devLiquid[j]) = (id, out - locked);
    }

    function _openingBuyOut(Vm.Log[] memory logs) internal view returns (uint256 out) {
        for (uint256 j; j < logs.length; ++j) {
            if (logs[j].emitter == address(portal) && logs[j].topics[0] == IArgusV6Portal.OpeningBuy.selector) {
                (, out) = abi.decode(logs[j].data, (uint256, uint256));
            }
        }
    }

    /// @dev The line, for the handler.
    function _env() internal view returns (FullLineEnv memory e) {
        (e.pm, e.posm, e.trader, e.portal, e.executor, e.router) = (pm, posm, trader, portal, executor, router);
        (e.desk, e.ic, e.registry, e.lineControl, e.vault) = (desk, ic, registry, lineControl, vault);
        (e.tokenFactory, e.partsFactory, e.hookFactory) = (tokenFactory, partsFactory, hookFactory);
        (e.basket, e.zap, e.q18Pool, e.qb, e.signerKeys) = (basket, zap, q18Pool, qb, signerKeys);
    }

    /// @dev The handler's copies of the fixture's names equal the fixture's own.
    function _checkNames() internal view {
        (address[19] memory a, uint256 subject, bytes32 x) = h.names();
        address[19] memory mine = [
            SAFE,
            DEPLOYER,
            BUYBACK,
            TEAM,
            DEAD,
            USDC,
            CREATOR,
            RELAYER,
            RECIPIENT,
            KEEPER,
            W,
            APPLICANT,
            ID_RECIPIENT,
            ALICE,
            BOB,
            CAROL,
            W2,
            ATTACKER,
            Q18
        ];
        for (uint256 k; k < 19; ++k) {
            assertEq(a[k], mine[k], "the handler's names");
        }
        assertEq(subject, SUBJECT);
        assertEq(x, X);
    }

    function _esc(uint256 i) internal view returns (ArgusV6Escrow) {
        return ArgusV6Escrow(ls[i].escrow);
    }

    // ================================================================ the invariants
    /// forge-config: default.invariant.runs = 32
    /// forge-config: default.invariant.depth = 100
    /// forge-config: default.invariant.fail-on-revert = true
    /// forge-config: ci.invariant.runs = 512
    /// forge-config: ci.invariant.depth = 500
    function invariant_I_1_exactTaxEveryShape() public view {
        assertEq(h.i1Bad(), 0, "I-1: fee != ceil(tax x gross)");
    }

    /// forge-config: default.invariant.runs = 32
    /// forge-config: default.invariant.depth = 100
    /// forge-config: default.invariant.fail-on-revert = true
    /// forge-config: ci.invariant.runs = 512
    /// forge-config: ci.invariant.depth = 500
    function invariant_I_2_noSwapRevertsFromFeeDelivery() public view {
        assertEq(h.swapReverts(), 0, "I-2: a swap reverted");
    }

    /// forge-config: default.invariant.runs = 32
    /// forge-config: default.invariant.depth = 100
    /// forge-config: default.invariant.fail-on-revert = true
    /// forge-config: ci.invariant.runs = 512
    /// forge-config: ci.invariant.depth = 500
    function invariant_I_3_escrowsSolvent() public view {
        for (uint256 i; i < N; ++i) {
            ArgusV6Escrow e = _esc(i);
            uint256 holdings = IERC20(ls[i].quote).balanceOf(address(e)) + e.claims6909();
            uint256 owed = e.owedTreasury() + e.poolForfeitOwed() + e.dividendSurplusOwed()
                + (e.creatorAccrued() - e.creatorDrawn()) + e.laneBudget(Lane.BURN) + e.laneBudget(Lane.LIQUIDITY)
                + IArgusV6Token(ls[i].token).rawLiability();
            assertGe(holdings, owed, "I-3: escrow insolvent");
        }
        assertEq(h.receiptsBad(), 0, "R-ESC-1: receipts moved across a crank other than by the credit's income (IA-F1)");
    }

    /// forge-config: default.invariant.runs = 32
    /// forge-config: default.invariant.depth = 100
    /// forge-config: default.invariant.fail-on-revert = true
    /// forge-config: ci.invariant.runs = 512
    /// forge-config: ci.invariant.depth = 500
    function invariant_I_4_drawsWithinEntitlement() public view {
        for (uint256 i; i < N; ++i) {
            ArgusV6Escrow e = _esc(i);
            assertLe(e.creatorDrawn() + e.identityCarryTotal(), e.creatorAccrued(), "I-4: creator draws");
            assertLe(e.drawn(Lane.BURN), e.laneAccrued(Lane.BURN), "I-4: BURN");
            assertLe(e.drawn(Lane.LIQUIDITY), e.laneAccrued(Lane.LIQUIDITY), "I-4: LIQUIDITY");
            for (uint256 ep; ep <= e.currentEpoch(); ++ep) {
                (PayoutMode mode,, address[] memory payees,) = e.epochInfo(ep);
                if (mode == PayoutMode.IDENTITY) continue; // owed per identity key: I-10
                for (uint256 k; k < payees.length; ++k) {
                    e.legOwed(ep, k); // underflows if a leg drew past its entitlement
                }
            }
        }
        assertEq(h.otherBad(), 0, h.otherBadWhy());
    }

    /// forge-config: default.invariant.runs = 32
    /// forge-config: default.invariant.depth = 100
    /// forge-config: default.invariant.fail-on-revert = true
    /// forge-config: ci.invariant.runs = 512
    /// forge-config: ci.invariant.depth = 500
    function invariant_I_5_routerLegs() public view {
        assertEq(h.routerBad(), 0, "I-5: a router call failed for a reason other than its own leg's blocklist");
        for (uint256 k; k < 4; ++k) {
            address t = h.routerTokens(k);
            for (uint256 lg; lg < 2; ++lg) {
                RouterLeg leg = lg == 0 ? RouterLeg.BUYBACK : RouterLeg.TEAM;
                assertEq(h.rWithdrawn(lg, t) + router.pending(leg, t), h.rDistributed(lg, t), "I-5: per-leg ledger");
            }
            assertGe(IERC20(t).balanceOf(address(router)), router.allocated(t), "I-5: allocated is held");
            assertEq(
                router.allocated(t),
                router.pending(RouterLeg.BUYBACK, t) + router.pending(RouterLeg.TEAM, t),
                "I-5: allocated = owed"
            );
        }
    }

    /// forge-config: default.invariant.runs = 32
    /// forge-config: default.invariant.depth = 100
    /// forge-config: default.invariant.fail-on-revert = true
    /// forge-config: ci.invariant.runs = 512
    /// forge-config: ci.invariant.depth = 500
    function invariant_I_6_streamsChangeOnlyByPowers() public view {
        for (uint256 i; i < N; ++i) {
            assertEq(h.cfg(i), h.cfgHash(i), "I-6: a creator stream changed outside a section 7 power");
        }
    }

    /// forge-config: default.invariant.runs = 32
    /// forge-config: default.invariant.depth = 100
    /// forge-config: default.invariant.fail-on-revert = true
    /// forge-config: ci.invariant.runs = 512
    /// forge-config: ci.invariant.depth = 500
    function invariant_I_7_accrualOnlyFromSwaps() public view {
        assertEq(h.accrualOutsideSwap(), 0, "I-7: accrual changed outside a swap");
    }

    /// forge-config: default.invariant.runs = 32
    /// forge-config: default.invariant.depth = 100
    /// forge-config: default.invariant.fail-on-revert = true
    /// forge-config: ci.invariant.runs = 512
    /// forge-config: ci.invariant.depth = 500
    function invariant_I_8_exclusionsFrozen() public view {
        for (uint256 i; i < N; ++i) {
            assertEq(h.excl(i), h.exclHash(i), "I-8: the exclusion set changed");
        }
    }

    /// forge-config: default.invariant.runs = 32
    /// forge-config: default.invariant.depth = 100
    /// forge-config: default.invariant.fail-on-revert = true
    /// forge-config: ci.invariant.runs = 512
    /// forge-config: ci.invariant.depth = 500
    function invariant_I_9_factoriesPortalOnly() public view {
        assertEq(h.factoryAccepted(), 0, "I-9: a factory deployed for a non-Portal caller");
        assertEq(h.factoryRefusedOther(), 0, "I-9: a poke was refused for a reason other than NotPortal");
    }

    /// forge-config: default.invariant.runs = 32
    /// forge-config: default.invariant.depth = 100
    /// forge-config: default.invariant.fail-on-revert = true
    /// forge-config: ci.invariant.runs = 512
    /// forge-config: ci.invariant.depth = 500
    function invariant_I_10_identityClaims() public view {
        assertEq(h.idBad(), 0, "I-10");
        assertEq(h.idRefusedOther(), 0, "I-10: a replay / under-signed / paused claim refused for another reason");
    }

    /// forge-config: default.invariant.runs = 32
    /// forge-config: default.invariant.depth = 100
    /// forge-config: default.invariant.fail-on-revert = true
    /// forge-config: ci.invariant.runs = 512
    /// forge-config: ci.invariant.depth = 500
    function invariant_I_11_cto() public view {
        assertEq(h.ctoMismatch(), 0, "I-11: approve outside its predicate");
        assertEq(h.expireRefused(), 0, "I-11: expire refused after the lapse");
        // Holdings = open deposits + pull balances (R-CTO-5).
        uint256 feesHeld;
        for (uint256 k; k < 2; ++k) {
            address t = ls[k == 0 ? 0 : 3].token;
            uint256[] memory p = desk.pendingOf(t);
            uint256 held;
            for (uint256 j; j < p.length; ++j) {
                IArgusV6TakeoverDesk.Application memory a = desk.applicationOf(p[j]);
                held += a.deposit;
                feesHeld += a.snap.fee;
            }
            assertEq(IERC20(t).balanceOf(address(desk)), held + _owedIn(t), "I-11: desk token holdings");
            assertEq(_owedIn(t) + h.withdrawnOut(t), h.refundedIn(t), "I-11: token refunds in full");
        }
        assertEq(
            IERC20(USDC).balanceOf(address(desk)), feesHeld + _owedIn(USDC) + desk.routerFeesOwed(), "I-11: desk USDC"
        );
        assertEq(_owedIn(USDC) + h.withdrawnOut(USDC), h.refundedIn(USDC), "I-11: fee refunds in full");
    }

    function _owedIn(address asset) internal view returns (uint256 o) {
        for (uint256 k; k < 3; ++k) {
            o += desk.refundOf(h.actors(k), asset);
        }
    }

    /// forge-config: default.invariant.runs = 32
    /// forge-config: default.invariant.depth = 100
    /// forge-config: default.invariant.fail-on-revert = true
    /// forge-config: ci.invariant.runs = 512
    /// forge-config: ci.invariant.depth = 500
    function invariant_I_12_laneExecutor() public view {
        assertEq(h.crankReverts(), 0, "I-12: a crank reverted (skips never revert)");
        assertEq(h.crankRevertsDelta(), 0, "I-12: a crank reverted DeltaNotNegative (IA1-001)");
        assertEq(h.donor().accepted(), 0, "I-12: a donation reached a launch pool (IA1-001)");
        assertEq(h.donor().refusedOther(), 0, "I-12: a donation failed for a reason other than DonationRefused (N1)");
        assertEq(h.crankBad(), 0, h.crankBadWhy());
        assertEq(h.refBad(), 0, "I-12: the reference moved more than MAX_STEP per block");
    }

    /// forge-config: default.invariant.runs = 32
    /// forge-config: default.invariant.depth = 100
    /// forge-config: default.invariant.fail-on-revert = true
    /// forge-config: ci.invariant.runs = 512
    /// forge-config: ci.invariant.depth = 500
    function invariant_I_13_pauseAffectsOnlyLaunch() public view {
        assertEq(h.pausedLaunchAccepted(), 0, "I-13: a launch went through while paused");
        assertEq(h.pausedLaunchRefusedOther(), 0, "I-13: a paused launch was refused for a reason other than LaunchesPaused");
        assertEq(lineControl.launchesPaused(), h.paused());
    }

    /// forge-config: default.invariant.runs = 32
    /// forge-config: default.invariant.depth = 100
    /// forge-config: default.invariant.fail-on-revert = true
    /// forge-config: ci.invariant.runs = 512
    /// forge-config: ci.invariant.depth = 500
    function invariant_I_14_basketCollateralisedZapEmpty() public view {
        assertEq(h.basketBad(), 0, "I-14: mint/redeem not exact");
        address[] memory cs = basket.constituents();
        uint256[] memory us = basket.unitAmounts();
        uint256 supply = basket.totalSupply();
        for (uint256 k; k < cs.length; ++k) {
            assertGe(IERC20(cs[k]).balanceOf(address(basket)), us[k] * supply / 1e18, "I-14: under-collateralised");
            assertEq(IERC20(cs[k]).balanceOf(zap), 0, "I-14: the zap holds a constituent");
        }
        assertEq(basket.balanceOf(zap), 0, "I-14: the zap holds basket");
        // Since the 10-08 backlog window (item 2) the campaign zaps (buy and sell of L2): the Zap ended every zap empty,
        // and every well-formed zap went through.
        assertEq(h.zapBad(), 0, h.zapBadWhy());
        (address l2,,,,,) = h.lsOf(2);
        assertEq(IERC20(l2).balanceOf(zap), 0, "I-14: the zap holds the basket launch's token");
    }

    /// forge-config: default.invariant.runs = 32
    /// forge-config: default.invariant.depth = 100
    /// forge-config: default.invariant.fail-on-revert = true
    /// forge-config: ci.invariant.runs = 512
    /// forge-config: ci.invariant.depth = 500
    function invariant_I_15_bondNeverFalse() public view {
        assertEq(h.bondFalse(), 0, "I-15: bonded below the bond mcap");
    }

    /// forge-config: default.invariant.runs = 32
    /// forge-config: default.invariant.depth = 100
    /// forge-config: default.invariant.fail-on-revert = true
    /// forge-config: ci.invariant.runs = 512
    /// forge-config: ci.invariant.depth = 500
    function invariant_I_16_oracleFailureNeverRevertsSwap() public view {
        assertEq(h.swapRevertsWhileOracleBroken(), 0, "I-16");
    }

    /// forge-config: default.invariant.runs = 32
    /// forge-config: default.invariant.depth = 100
    /// forge-config: default.invariant.fail-on-revert = true
    /// forge-config: ci.invariant.runs = 512
    /// forge-config: ci.invariant.depth = 500
    function invariant_I_17_onlyOwnPositionAddsLiquidity() public view {
        assertEq(h.outsiderAdded(), 0, "I-17: an outsider added liquidity");
        assertEq(h.outsiderRefusedOther(), 0, "I-17: an outside add was refused for a reason other than OutsideLiquidity");
    }

    /// forge-config: default.invariant.runs = 32
    /// forge-config: default.invariant.depth = 100
    /// forge-config: default.invariant.fail-on-revert = true
    /// forge-config: ci.invariant.runs = 512
    /// forge-config: ci.invariant.depth = 500
    function invariant_I_18_noSameBlockProfit() public view {
        assertEq(h.sandwichProfit(), 0, "I-18: a same-block sequence was profitable");
    }

    // ================================================================ the dev locks (VV)
    /// @notice VV, excluded from dividends (ruling E2): the vault is excluded on each locked token, is owed nothing, and
    ///         its balance sits outside `eligibleSupply` (locked supply raises every other holder's share).
    ///         Cites R-VV-12 (spec v2.30 §6.13).
    /// forge-config: default.invariant.runs = 32
    /// forge-config: default.invariant.depth = 100
    /// forge-config: default.invariant.fail-on-revert = true
    /// forge-config: ci.invariant.runs = 512
    /// forge-config: ci.invariant.depth = 500
    function invariant_VV_lockedDevSupplyExcludedFromDividends() public view {
        for (uint256 j; j < 2; ++j) {
            address t = ls[h.devLaunch(j)].token;
            IArgusV6Token token = IArgusV6Token(t);
            assertTrue(token.isExcluded(address(vault)), "VV: the vault is excluded");
            assertEq(token.pendingOf(address(vault)), 0, "VV: the vault is owed no dividends");
            uint256 vaultBal = IERC20(t).balanceOf(address(vault));
            assertLe(token.eligibleSupply() + vaultBal, IERC20(t).totalSupply(), "VV: outside eligibleSupply");
        }
    }

    /// @notice VV, untaxed in and out: the vault holds exactly the unreleased part (its `lockedTotal`), the beneficiary
    ///         exactly its liquid share plus every release, and no release touched the fee accounting (`vvBad`).
    ///         Cites R-VV-12 (spec v2.30 §6.13).
    /// forge-config: default.invariant.runs = 32
    /// forge-config: default.invariant.depth = 100
    /// forge-config: default.invariant.fail-on-revert = true
    /// forge-config: ci.invariant.runs = 512
    /// forge-config: ci.invariant.depth = 500
    function invariant_VV_lockedDevSupplyUntaxedInAndOut() public view {
        for (uint256 j; j < 2; ++j) {
            address t = ls[h.devLaunch(j)].token;
            IArgusV6VestingVault.Lock memory l = vault.getLock(devId[j]);
            uint256 still = uint256(l.amount) - l.released;
            assertEq(IERC20(t).balanceOf(address(vault)), still, "VV: the vault holds the unreleased part");
            assertEq(vault.lockedTotal(t), still, "VV: lockedTotal");
            assertEq(IERC20(t).balanceOf(RECIPIENT), devLiquid[j] + h.devPaid(j), "VV: the beneficiary holds exactly");
        }
        assertEq(h.vvBad(), 0, h.vvBadWhy());
    }

    /// @notice VV, released only to its beneficiary (decision 3, ruling E7): RECIPIENT forever; `released` is exactly
    ///         what RECIPIENT was paid; never more than vested.
    ///         Cites R-VV-12 (spec v2.30 §6.13).
    /// forge-config: default.invariant.runs = 32
    /// forge-config: default.invariant.depth = 100
    /// forge-config: default.invariant.fail-on-revert = true
    /// forge-config: ci.invariant.runs = 512
    /// forge-config: ci.invariant.depth = 500
    function invariant_VV_lockedDevSupplyReleasedOnlyToBeneficiary() public view {
        for (uint256 j; j < 2; ++j) {
            IArgusV6VestingVault.Lock memory l = vault.getLock(devId[j]);
            assertEq(l.beneficiary, RECIPIENT, "VV: the beneficiary never changes");
            assertEq(uint256(l.released), h.devPaid(j), "VV: released == what the beneficiary was paid");
            assertLe(uint256(l.released), vault.vestedAt(devId[j], vm.getBlockTimestamp()), "VV: never ahead of vesting");
        }
        assertEq(h.vvBad(), 0, h.vvBadWhy());
    }

    // ================================================================ regressions
    /// @notice AF-41 (P9 audit final changes; `R2 runs`, 2026-10-15): `R2`'s ci-profile counterexample to
    ///         `invariant_I_15_bondNeverFalse`, rebuilt from its description (Andrew's `Review2I15Replay` replaces it
    ///         if AF-47 brings it): in one block a Zap action swaps the basket launch's pool before the handler's own
    ///         swap action, and the handler's swap then latches the bond. The hook latches on the block's OPENING tick
    ///         (R-MCAP-7), which is past the bond tick; the Zap's sell has moved the spot back below it. The handler
    ///         took the opening tick inside its swap action only, i.e. after the Zap, and counted this correct latch
    ///         as false (`bondFalse == 1`, the I-15 failure). It now takes it at the start of every handler call.
    ///         The Q18 venue is broken (`oracle(true)`) until the Zap has sold, and every stored shared price is older
    ///         than the confirming read's 119-block maxAge, so neither the pump nor the Zap's own swap can confirm the
    ///         bond (I-16: the read fails closed and the swap goes through): the first latch is the handler's swap.
    ///         `isolate`: every call is its own transaction, as in the invariant campaign (A5: inflow is transient).
    ///         Cites R-MCAP-7 as amended in spec v2.31 (AF-73: the latch on the block-opening price).
    /// forge-config: default.isolate = true
    function test_I15_zapBeforeSwapInBlock_AF41() public {
        LL memory l = ls[2];
        IArgusV6TaxHook hook = IArgusV6TaxHook(l.hook);
        int24 bondUp = _up(l.token, portal.launches(l.token).tickBond);
        assertFalse(hook.bonded(), "L2 starts unbonded");
        assertLt(_up(l.token, _tick(l.token)), bondUp, "L2 starts below its bond tick");
        _next(130);
        h.oracle(true);
        // Block B: ALICE buys L2 until the spot is past the bond tick. Block B opened below it: no latch.
        _next(1);
        for (uint256 k; k < 400 && _up(l.token, _tick(l.token)) <= bondUp; ++k) {
            _swap(ALICE, l.token, true, 5_000e18);
        }
        assertGt(_up(l.token, _tick(l.token)), bondUp, "block B ends past the bond tick");
        assertFalse(hook.bonded(), "no latch in block B (it opened below the bond tick)");
        // Block B + 1 opens past the bond tick. First action: the Zap sells all of ALICE's L2 back below it, with the
        // venue still broken (no confirming read, no latch).
        _next(1);
        int24 openUp = _up(l.token, _tick(l.token));
        h.zapSell(IERC20(l.token).balanceOf(ALICE), 0, false);
        assertEq(h.zapSells(), 1, "the Zap sold");
        assertLt(_up(l.token, _tick(l.token)), bondUp, "the Zap moved the spot back below the bond tick");
        assertFalse(hook.bonded(), "no latch by the Zap's swap (venue broken)");
        // The venue recovers; the handler's own buy, in the same block, latches on the block's opening tick.
        h.oracle(false);
        h.swap(2, 0, 1e18, 1);
        assertTrue(hook.bonded(), "the handler's swap latched");
        (int24 cpOpen,, uint256 cpBlock,) = CheckpointHook(l.hook).checkpoint();
        assertEq(cpBlock, vm.getBlockNumber(), "the checkpoint is this block's");
        assertEq(_up(l.token, cpOpen), openUp, "the hook latched on the block-opening tick");
        assertEq(h.bondLatched(), 1, "one latch seen by the handler");
        assertEq(h.bondFalse(), 0, "I-15: the correct latch is not counted as false");
    }

    /// @dev The tick in the token's "up" direction (higher = higher token price), as the handler's `_upTick`.
    function _up(address token, int24 t) internal view returns (int24) {
        return portal.launches(token).tokenIsToken0 ? t : -t;
    }

    /// @notice Coverage of the run (shown with -vv). AF-42 (P9 audit final changes; `R2 J7`): the Zap handler is real,
    ///         and now the run must show it ran (`ZAP_CHECK_MIN_CALLS`).
    function afterInvariant() public {
        if (h.inflowChecks() >= ZAP_CHECK_MIN_CALLS) {
            assertGt(h.zapCalls(), 0, "AF-42: a full-depth run made no Zap call");
        }
        emit log_named_uint("swaps", h.swaps());
        emit log_named_uint("I-1 swaps checked", h.i1Checked());
        emit log_named_uint("swaps while oracle broken", h.swapsWhileOracleBroken());
        emit log_named_uint("crank calls", h.crankCalls());
        emit log_named_uint("crank groups executed", h.crankExecuted());
        emit log_named_uint("crank reverts under AR-5 (escrow blocklisted by its quote)", h.crankRevertsAR5());
        emit log_named_uint("identity claims paid", h.idPaid());
        emit log_named_uint("CTO approvals", h.ctoApprovals());
        emit log_named_uint("paused-launch attempts", h.pausedLaunchAttempts());
        emit log_named_uint("bond latches", h.bondLatched());
        emit log_named_uint("outsider liquidity attempts", h.outsiderAttempts());
        emit log_named_uint("donation attempts (all refused)", h.donor().attempts());
        emit log_named_uint("quote credits planted", h.creditor().quoteCredits());
        emit log_named_uint("launch-token credits planted", h.creditor().tokenCredits());
        emit log_named_uint("cranks that returned a credit (CreditReturned)", h.creditsReturned());
        emit log_named_uint("of which part was escrow income (above drawn)", h.creditIncome());
        emit log_named_uint("handler calls past the A5 inflow boundary", h.inflowChecks());
        emit log_named_uint("factory pokes", h.factoryPokes());
        emit log_named_uint("sandwiches", h.sandwiches());
        emit log_named_uint("zap calls (buy and sell, any outcome)", h.zapCalls());
        emit log_named_uint("zap buys (L2)", h.zapBuys());
        emit log_named_uint("zap sells (L2)", h.zapSells());
        emit log_named_uint("zap dust sells refused (R-HOOK-11, exact reason)", h.zapDustRefused());
        emit log_named_uint("dev-lock release calls", h.devReleaseCalls());
        emit log_named_uint("of which releaseMany (each with an unknown id)", h.devBatches());
        emit log_named_uint("L0 dev lock (50%): releases that paid", h.devReleases(0));
        emit log_named_uint("L0 dev lock (50%): released", h.devPaid(0));
        emit log_named_uint("L0 dev lock (50%): locked", vault.getLock(devId[0]).amount);
        emit log_named_uint("L4 dev lock (100%): releases that paid", h.devReleases(1));
        emit log_named_uint("L4 dev lock (100%): released", h.devPaid(1));
        emit log_named_uint("L4 dev lock (100%): locked", vault.getLock(devId[1]).amount);
    }
}
