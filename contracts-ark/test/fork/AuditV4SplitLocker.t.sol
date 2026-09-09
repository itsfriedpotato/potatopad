// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {Vm} from "forge-std/Vm.sol";

import {ArgusV4HookedLocker} from "../../src/ArgusV4HookedLocker.sol";
import {ArgusV4HookedSplitter} from "../../src/ArgusV4HookedSplitter.sol";
import {ArgusV4LaunchConfig, RewardMode} from "../../src/ArgusV4LaunchConfig.sol";
import {ArgusUnits} from "../../src/libraries/ArgusUnits.sol";
import {TickMath} from "../../src/libraries/TickMath.sol";
import {HookedLineBase, HookedSwapper} from "./ArgusV4HookedLine.t.sol";
import {ArcV4, IPoolManagerMin, IStateViewMin, PoolKey} from "../utils/ArcV4.sol";

/*//////////////////////////////////////////////////////////////////////////
    INDEPENDENT ADVERSARIAL AUDIT - ArgusV4HookedSplitter + ArgusV4HookedLocker
    at feat/v4-hooked-line @ 3ab6929. Written for this audit; nothing here is
    imported from the rework report's numbers.
//////////////////////////////////////////////////////////////////////////*/

/// @notice Calls `distribute()` from inside its OWN PoolManager unlock, so the
///         splitter's netting swap cannot nest and is DISCLOSED-AND-SKIPPED.
///         This is `HookedReentrancyTest`'s primitive, reused as an ATTACK
///         rather than as a liveness check.
contract LockJammer {
    IPoolManagerMin private constant PM = IPoolManagerMin(ArcV4.POOL_MANAGER);

    function jam(address splitter) external {
        PM.unlock(abi.encode(splitter));
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        require(msg.sender == address(PM), "not pm");
        ArgusV4HookedSplitter(payable(abi.decode(data, (address)))).distribute();
        return "";
    }
}

/*//////////////////////////////////////////////////////////////////////////
    A - THE NETTING SWAP CAN BE SUPPRESSED BY A STRANGER, FOR GAS, FOREVER
//////////////////////////////////////////////////////////////////////////*/
contract AuditNettingSuppressionTest is HookedLineBase {
    uint256 internal constant BLOCKS = 24;

    function setUp() public {
        _fork();
        _setMode(RewardMode.NONE, 0);
    }

    struct Outcome {
        uint256 creatorQuote6;
        uint256 treasuryQuote6;
        uint256 treasuryToken18;
        uint256 splitterTokenLeft18;
        uint256 nettedCranks;
    }

    function _trade(Launched memory L) internal {
        PoolKey memory k = _key(L);
        bool z = _buyIsZeroForOne(L);
        HookedSwapper s = _newSwapper(L, 400_000_000, 0);
        s.swap(k, z, -int256(300_000_000), _limit(z));
        uint256 bal = IERC20(L.token).balanceOf(address(s));
        s.swap(k, !z, -int256(bal / 3), _limit(!z));
    }

    function _run(Launched memory L, bool jammed) internal returns (Outcome memory o) {
        LockJammer j = new LockJammer();
        uint256 t0 = treasury.balance;
        uint256 tt0 = IERC20(L.token).balanceOf(treasury);
        bytes32 nSig = keccak256("Netted(bool,uint256,uint256,uint160,bool)");

        for (uint256 i; i < BLOCKS; ++i) {
            vm.roll(block.number + 1);
            vm.recordLogs();
            if (jammed) j.jam(L.splitter);
            else ArgusV4HookedSplitter(payable(L.splitter)).distribute();
            Vm.Log[] memory logs = vm.getRecordedLogs();
            for (uint256 x; x < logs.length; ++x) {
                if (logs[x].emitter == L.splitter && logs[x].topics[0] == nSig) o.nettedCranks++;
            }
        }
        // CLAIM-ONLY: what the creator can actually take out after these
        // cranks, collected, so this stays a balance delta. On a jammed run
        // nothing accrues and {_claimed6} returns 0 without calling {claim}.
        o.creatorQuote6 = _creatorClaimed6(L.splitter);
        o.treasuryQuote6 = (treasury.balance - t0) / ArgusUnits.SCALE;
        o.treasuryToken18 = IERC20(L.token).balanceOf(treasury) - tt0;
        o.splitterTokenLeft18 = IERC20(L.token).balanceOf(L.splitter);
    }

    /// @notice 🔴 A STRANGER HOLDING THE POOLMANAGER'S UNLOCK CAN CRANK, AND
    ///         EVERY SUCH CRANK SKIMS THE TREASURY'S 10% OFF A TOKEN LEG THAT IS
    ///         NEVER SOLD. On a launch whose token-side weight is zero the token
    ///         leg has no claimant at all, so it is re-taxed every crank and the
    ///         creator receives none of it.
    function test_A1_aJammedCrankBleedsTheTokenLegToTheTreasury() public {
        Launched memory L = _launchWith(500, [uint16(10_000), 0, 0, 0], true);
        _trade(L);
        uint256 arrived = IERC20(L.token).balanceOf(L.splitter);
        assertGt(arrived, 0, "no token leg arrived");

        uint256 snap = vm.snapshotState();
        Outcome memory honest = _run(L, false);
        vm.revertToState(snap);
        Outcome memory jam = _run(L, true);

        emit log_named_uint("token leg that arrived      ", arrived);
        emit log_named_string("--- HONEST", "");
        emit log_named_uint("  netted cranks             ", honest.nettedCranks);
        emit log_named_uint("  creator quote6            ", honest.creatorQuote6);
        emit log_named_uint("  treasury token18          ", honest.treasuryToken18);
        emit log_named_uint("  token left at splitter    ", honest.splitterTokenLeft18);
        emit log_named_string("--- JAMMED", "");
        emit log_named_uint("  netted cranks             ", jam.nettedCranks);
        emit log_named_uint("  creator quote6            ", jam.creatorQuote6);
        emit log_named_uint("  treasury token18          ", jam.treasuryToken18);
        emit log_named_uint("  token left at splitter    ", jam.splitterTokenLeft18);

        // CONTROL: the honest run really does net, so the jam is what changed it.
        assertGt(honest.nettedCranks, 0, "CONTROL: the honest run never netted, so this proves nothing");
        assertEq(jam.nettedCranks, 0, "the jam did not suppress the netting swap");

        // 🔴🔴 THIS ASSERTION IS INVERTED FROM THE ONE THE AUDIT SHIPPED, AND
        // THE INVERSION IS THE ACCEPTANCE TEST. The audit wrote, verbatim:
        //
        //     // THE DEFECT: the treasury keeps taking 10% of a leg nobody is paid out
        //     // of, so the token leg is consumed without ever reaching the creator.
        //     assertGt(
        //         jam.treasuryToken18,
        //         honest.treasuryToken18,
        //         "the jam did not move more of the token leg to the treasury"
        //     );
        //
        // That is a correct measurement of the DEFECTIVE contract and it can
        // only ever pass on one. A reproduction test asserts the defect is
        // PRESENT; the fix makes it ABSENT; so it must go red, and it does -
        // `jam.treasuryToken18` measured 4,917,870,836,598,758,435,878,441
        // (91.99% of the leg) before the fix and 0 after it. Nothing here is
        // weakened: `assertEq(_, 0)` is strictly stronger than the `assertGt`
        // it replaces, the two rows below are new, and
        // `ARGUS_V4_HOOKED_SPLITTER_REWORK_2.md` §2 records both instruments
        // run against the PRE-FIX source, where all three go red.
        assertEq(jam.treasuryToken18, 0, "a jammed crank still moved token to the treasury");
        assertEq(jam.treasuryQuote6, 0, "a jammed crank still moved quote to the treasury");
        assertEq(jam.creatorQuote6, 0, "a jammed crank paid the creator at the un-netted ratio");

        // AND NOTHING WAS CONSUMED. The whole token leg is still at the
        // splitter, to the wei, after 24 jammed blocks - so the jam is a denial
        // of the jammer's OWN call and not a transfer.
        assertEq(jam.splitterTokenLeft18, arrived, "the jam consumed part of the token leg");
        emit log_named_uint(
            "token leg consumed by jam, ppm of arrived",
            (arrived - jam.splitterTokenLeft18) * 1_000_000 / arrived
        );

        // AND IT IS ALL STILL PAYABLE. One honest crank after the jam stops
        // distributes what 24 jammed blocks could not touch, which is the
        // property that makes "carried" mean carried rather than stranded.
        vm.roll(block.number + 8);
        uint256 treasuryQuoteBeforeA1 = treasury.balance;
        ArgusV4HookedSplitter(payable(L.splitter)).distribute();
        // 🔴 CLAIM-ONLY: the carried leg is ACCRUED on this crank, not sent,
        // so `creator.balance > 0` would no longer distinguish a crank that
        // paid from one that did nothing. Collected through {claim}.
        assertGt(_creatorClaimed6(L.splitter), 0, "the carried leg never reached the creator afterwards");

        // 🔴 PAID IN QUOTE, AND HOLDING NO TOKEN AT ANY POINT IN THIS TEST.
        // The treasury is a quote-side claimant now, so "the treasury was paid"
        // is a native-balance question. The token assertion below is the
        // stronger half: across a 24-block jam AND the honest crank that clears
        // it, not one unit of the launched token ever reached the treasury.
        assertGt(
            treasury.balance,
            treasuryQuoteBeforeA1,
            "the treasury was never paid afterwards"
        );
        assertEq(
            IERC20(L.token).balanceOf(treasury),
            0,
            "THE TREASURY WAS PAID IN THE LAUNCHED TOKEN"
        );
    }

    /// @notice The same suppression on a launch where the token leg DOES have
    ///         claimants - burn, and the token side of the liquidity bucket - so
    ///         the loss is a MISALLOCATION rather than a stranding.
    function test_A2_aJammedCrankMisallocatesAcrossCurrencies() public {
        // Dividend folded into liquidity EXPLICITLY: this fixture runs under
        // `RewardMode.NONE`, where the splitter folded it anyway, so the effective
        // weights are unchanged and the Portal's F-1 refusal is not tripped. The
        // launch was written four-way; it never behaved four-way on this path.
        Launched memory L = _launchWith(500, [uint16(2500), 2500, 0, 5000], true);
        _trade(L);

        uint256 snap = vm.snapshotState();
        Outcome memory honest = _run(L, false);
        vm.revertToState(snap);
        Outcome memory jam = _run(L, true);

        emit log_named_uint("honest creator quote6", honest.creatorQuote6);
        emit log_named_uint("jammed creator quote6", jam.creatorQuote6);
        assertGt(honest.nettedCranks, 0, "CONTROL: honest run never netted");
        assertEq(jam.nettedCranks, 0, "the jam did not suppress the netting");
        // 🔴 HOISTED, SAME CLASS AS `test_M8_f3`. The `emit` below divides by
        // `honest.creatorQuote6`. A zero there is a broken fixture, and it must
        // report itself by name rather than as `panic: division or modulo by
        // zero (0x12)` three lines later. This is the second instance of that
        // shape found on this branch; M8's was the one that actually fired.
        assertGt(honest.creatorQuote6, 0, "CONTROL: the honest run paid the creator nothing");
        assertLt(jam.creatorQuote6, honest.creatorQuote6, "the jam did not cost the creator");
        emit log_named_uint(
            "creator loss, ppm of honest ",
            (honest.creatorQuote6 - jam.creatorQuote6) * 1_000_000 / honest.creatorQuote6
        );
    }

    /// @notice 🔴 THE MECHANISM THAT MAKES THE DENIAL COMPLETE RATHER THAN A
    ///         RACE: a jammed crank runs {_applyCap} and SPENDS THE BLOCK'S SWAP
    ///         BUDGET before the swap it is about to fail. So one jam per block
    ///         denies netting to every honest crank in that block, and the
    ///         defender cannot win by cranking second.
    function test_A3_aJammedCrankBURNSTheBlocksSwapBudget() public {
        Launched memory L = _launchWith(500, [uint16(10_000), 0, 0, 0], true);
        _trade(L);
        ArgusV4HookedSplitter sp = ArgusV4HookedSplitter(payable(L.splitter));
        assertEq(sp.swapBudgetRemainingPpm(), 5_000, "budget did not start full");

        LockJammer j = new LockJammer();
        uint256 g = gasleft();
        j.jam(L.splitter);
        emit log_named_uint("gas for one jam", g - gasleft());

        // 🔴🔴 BOTH ASSERTIONS BELOW ARE INVERTED FROM THE ONES THE AUDIT
        // SHIPPED, FOR THE SAME REASON AS `test_A1`. The audit wrote, verbatim:
        //
        //     assertEq(sp.swapBudgetRemainingPpm(), 0, "the jammed crank did not spend the budget");
        //
        //     // AND THE DEFENDER, CRANKING SECOND IN THE SAME BLOCK, GETS NO SWAP.
        //     ...
        //         assertFalse(
        //             logs[i].emitter == L.splitter && logs[i].topics[0] == nSig,
        //             "the honest crank recovered the block - the denial is only a race"
        //         );
        //
        // and both passed, correctly, on the defective contract. `_applyCap`
        // spent the block's whole budget BEFORE the swap it was about to fail,
        // which is what made the denial complete rather than a race. The budget
        // is now committed by `_commitCap`, reached only after a swap returns,
        // so a jam costs the block nothing and the defender behind it wins.
        // Measured: budget 0 -> 5,000, gas per jam 165,066 -> 64,437.
        assertEq(sp.swapBudgetRemainingPpm(), 5_000, "the jammed crank spent the block's budget");

        // AND THE DEFENDER, CRANKING SECOND IN THE SAME BLOCK, GETS THE SWAP.
        vm.recordLogs();
        sp.distribute();
        Vm.Log[] memory logs = vm.getRecordedLogs();
        bytes32 nSig = keccak256("Netted(bool,uint256,uint256,uint160,bool)");
        bool recovered;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter == L.splitter && logs[i].topics[0] == nSig) recovered = true;
        }
        assertTrue(recovered, "the jam denied the block to the honest crank behind it");

        // CONTROL: the swap that just ran is what spent the budget, so the
        // zero-cost jam above is a measurement of the jam and not of an
        // already-empty budget.
        assertEq(sp.swapBudgetRemainingPpm(), 0, "CONTROL: the honest crank did not spend the budget either");
    }
}

/*//////////////////////////////////////////////////////////////////////////
    B - THE MULTI-BLOCK CAMPAIGN THE REPORT ACCEPTED WITHOUT DRIVING IT

    §5.4: "a campaign spanning many blocks gets one budget per block. That is
    accepted ... because each individual sandwich LOSES money, so repeating it
    multiplies the attacker's loss rather than their profit."

    That argument assumes every rung is a FULL sandwich - front-run AND unwind.
    An attacker who holds a position across blocks pays the round trip ONCE and
    collects the adverse fill K TIMES. This measures that, at taxBps = 0, which
    is the worst case and a legal launch, exactly as the ladder does.
//////////////////////////////////////////////////////////////////////////*/
contract AuditMultiBlockCampaignTest is HookedLineBase {
    uint256 private constant Q96 = 1 << 96;

    function setUp() public {
        _fork();
        _setMode(RewardMode.NONE, 0);
    }

    function _prime(Launched memory L) internal {
        bool z = _buyIsZeroForOne(L);
        HookedSwapper s = _newSwapper(L, 400_000_000, 0);
        s.swap(_key(L), z, -int256(300_000_000), _limit(z));
    }

    function _depthTokenSide(Launched memory L) internal view returns (uint256) {
        (uint160 sp,,,) = SV.getSlot0(_poolId(L));
        uint128 liq = SV.getLiquidity(_poolId(L));
        // token-side depth: token is currency0 iff tokenIsToken0
        return L.tokenIsToken0 ? Math.mulDiv(liq, Q96, sp) : Math.mulDiv(liq, sp, Q96);
    }

    /// @dev ONE CAMPAIGN. The attacker sells `front18` tokens, lets `k` capped
    ///      cranks run one per block, then spends every quote unit they hold
    ///      buying back. P&L is denominated in TOKENS: how many more (or fewer)
    ///      tokens they hold than they sold, for free.
    function campaign(Launched memory L, uint256 front18, uint256 k, uint256 pot18)
        external
        returns (int256 tokenPnl18)
    {
        deal(L.token, L.splitter, pot18);

        PoolKey memory kk = _key(L);
        bool buyZ = _buyIsZeroForOne(L);
        HookedSwapper a = _newSwapper(L, 0, front18);

        a.swap(kk, !buyZ, -int256(front18), _limit(!buyZ));
        uint256 quoteGot = IERC20(ArgusUnits.USDC).balanceOf(address(a));

        for (uint256 i; i < k; ++i) {
            vm.roll(block.number + 1);
            try ArgusV4HookedSplitter(payable(L.splitter)).distribute() {} catch {}
        }

        if (quoteGot != 0) a.swap(kk, buyZ, -int256(quoteGot), _limit(buyZ));
        return int256(IERC20(L.token).balanceOf(address(a))) - int256(front18);
    }

    function _row(Launched memory L, uint256 frontPpm, uint256 k, uint256 pot18, string memory tag)
        internal
    {
        uint256 snap = vm.snapshotState();
        uint256 depth = _depthTokenSide(L);
        uint256 front18 = depth * frontPpm / 1_000_000;
        int256 pnl;
        try this.campaign(L, front18, k, pot18) returns (int256 p) {
            pnl = p;
        } catch {
            emit log_named_string(tag, "unexecutable");
            vm.revertToState(snap);
            return;
        }
        emit log_named_string(
            tag,
            string.concat(
                "front ", vm.toString(frontPpm),
                " ppm  k=", vm.toString(k),
                "  tokenPnl ", vm.toString(pnl),
                "  ppm of depth ", vm.toString(pnl * int256(1_000_000) / int256(depth))
            )
        );
        vm.revertToState(snap);
    }

    /// @notice 🔴 THE CAMPAIGN LADDER. Same front-run, more blocks. If the
    ///         report's acceptance is right, P&L must not improve with k.
    function test_B1_campaignPnlAgainstBlockCount() public {
        Launched memory L = _launchLegsWith(0, 1, [uint16(10_000), 0, 0, 0], true);
        _prime(L);
        uint256 pot = _depthTokenSide(L) / 2; // a pot far bigger than one block's cap

        uint256[5] memory fronts = [uint256(2_000), 10_000, 40_000, 120_000, 400_000];
        uint256[6] memory ks = [uint256(0), 1, 4, 16, 48, 128];
        for (uint256 f; f < fronts.length; ++f) {
            for (uint256 i; i < ks.length; ++i) {
                _row(L, fronts[f], ks[i], pot, "  campaign");
            }
            emit log_named_string("  ---", "");
        }
    }

    /// @dev Same campaign, but it also totals the swap volume the cranks
    ///      actually put through the pool, so the result can be compared with
    ///      the ladder's break-even - which is denominated in VICTIM SIZE.
    function campaignMeasured(Launched memory L, uint256 front18, uint256 k, uint256 pot18)
        external
        returns (int256 tokenPnl18, uint256 victimIn18, uint256 cranksThatSwapped)
    {
        deal(L.token, L.splitter, pot18);
        PoolKey memory kk = _key(L);
        bool buyZ = _buyIsZeroForOne(L);
        HookedSwapper a = _newSwapper(L, 0, front18);
        a.swap(kk, !buyZ, -int256(front18), _limit(!buyZ));
        uint256 quoteGot = IERC20(ArgusUnits.USDC).balanceOf(address(a));

        bytes32 nSig = keccak256("Netted(bool,uint256,uint256,uint160,bool)");
        for (uint256 i; i < k; ++i) {
            vm.roll(block.number + 1);
            vm.recordLogs();
            try ArgusV4HookedSplitter(payable(L.splitter)).distribute() {} catch {}
            Vm.Log[] memory logs = vm.getRecordedLogs();
            for (uint256 x; x < logs.length; ++x) {
                if (logs[x].emitter != L.splitter || logs[x].topics[0] != nSig) continue;
                (, uint256 amtIn,,,) =
                    abi.decode(logs[x].data, (bool, uint256, uint256, uint160, bool));
                victimIn18 += amtIn;
                cranksThatSwapped++;
            }
        }
        if (quoteGot != 0) a.swap(kk, buyZ, -int256(quoteGot), _limit(buyZ));
        tokenPnl18 = int256(IERC20(L.token).balanceOf(address(a))) - int256(front18);
    }

    /// @notice 🔴 THE CROSSOVER, AGAINST THE LADDER'S OWN AXIS.
    ///
    /// @dev The ladder measured a break-even at 10,000-11,000 ppm of depth in
    ///      VICTIM SIZE, for ONE victim swap. This holds the per-block victim at
    ///      the shipped 5,000 ppm cap and varies only the BLOCK COUNT. If the two
    ///      instruments are measuring the same thing, the sign must flip when the
    ///      CUMULATIVE victim volume crosses that same band - which is the
    ///      statement that the per-block cap does not bound the quantity the
    ///      attacker's economics actually depend on.
    function test_B2_theCrossoverIsInCUMULATIVEVictimVolume() public {
        Launched memory L = _launchLegsWith(0, 1, [uint16(10_000), 0, 0, 0], true);
        _prime(L);
        uint256 pot = _depthTokenSide(L) / 2;
        uint256[8] memory ks = [uint256(0), 1, 2, 3, 4, 6, 8, 12];
        for (uint256 i; i < ks.length; ++i) {
            uint256 snap = vm.snapshotState();
            uint256 depth = _depthTokenSide(L);
            uint256 front18 = depth * 10_000 / 1_000_000;
            (int256 pnl, uint256 victim, uint256 n) =
                this.campaignMeasured(L, front18, ks[i], pot);
            emit log_named_string(
                "  k",
                string.concat(
                    vm.toString(ks[i]),
                    "  swapping cranks ", vm.toString(n),
                    "  cumulative victim ppm ", vm.toString(victim * 1_000_000 / depth),
                    "  attacker ppm of depth ", vm.toString(pnl * int256(1_000_000) / int256(depth))
                )
            );
            vm.revertToState(snap);
        }
    }

    /// @notice HOW BIG A POT DOES THE ATTACKER NEED? The profit saturates when
    ///         the pot runs out, so this bounds the attack by the launch's own
    ///         accumulated revenue rather than leaving it open-ended.
    function test_B3_profitAgainstPotSize() public {
        Launched memory L = _launchLegsWith(0, 1, [uint16(10_000), 0, 0, 0], true);
        _prime(L);
        uint256 depth0 = _depthTokenSide(L);
        uint256[6] memory potPpm = [uint256(5_000), 20_000, 50_000, 100_000, 250_000, 500_000];
        for (uint256 i; i < potPpm.length; ++i) {
            uint256 snap = vm.snapshotState();
            uint256 depth = _depthTokenSide(L);
            uint256 pot = depth * potPpm[i] / 1_000_000;
            (int256 pnl, uint256 victim,) =
                this.campaignMeasured(L, depth * 10_000 / 1_000_000, 48, pot);
            emit log_named_string(
                "  pot ppm of depth",
                string.concat(
                    vm.toString(potPpm[i]),
                    "  cumulative victim ppm ", vm.toString(victim * 1_000_000 / depth),
                    "  attacker ppm of depth ", vm.toString(pnl * int256(1_000_000) / int256(depth)),
                    "  attacker share of pot ppm ",
                    vm.toString(pnl * int256(1_000_000) / int256(pot))
                )
            );
            vm.revertToState(snap);
        }
        assertGt(depth0, 0, "no depth");
    }

    /// @notice IS THE FRONT-RUN LOAD-BEARING, OR IS THE CRANK SIMPLY SELLING
    ///         CHEAPLY TO WHOEVER SHOWS UP? Fixed block count, swept front-run
    ///         size down to ~nothing. If a ~0 front-run is also profitable the
    ///         mechanism is not a sandwich and the cap is not the right control;
    ///         if profit RISES with the front-run, it is.
    function test_B4_isTheFrontRunLoadBearing() public {
        Launched memory L = _launchLegsWith(0, 1, [uint16(10_000), 0, 0, 0], true);
        _prime(L);
        uint256 pot = _depthTokenSide(L) / 2;
        uint256[6] memory fronts = [uint256(1), 100, 2_000, 10_000, 40_000, 120_000];
        for (uint256 i; i < fronts.length; ++i) {
            uint256 snap = vm.snapshotState();
            uint256 depth = _depthTokenSide(L);
            uint256 front18 = depth * fronts[i] / 1_000_000;
            (int256 pnl,,) = this.campaignMeasured(L, front18, 12, pot);
            (int256 base,,) = (int256(0), uint256(0), uint256(0));
            emit log_named_string(
                "  front ppm",
                string.concat(
                    vm.toString(fronts[i]),
                    "  attacker ppm of depth ", vm.toString(pnl * int256(1_000_000) / int256(depth)),
                    "  (per unit of front-run, x1000) ",
                    vm.toString(front18 == 0 ? int256(0) : pnl * int256(1000) / int256(front18))
                )
            );
            base;
            vm.revertToState(snap);
        }
    }
}

/*//////////////////////////////////////////////////////////////////////////
    D - THE ADD-ONLY ENTRY POINT. THE LOCKER'S PROPERTY WEAKENED FROM
        "NOTHING CAN CHANGE THE POSITION" TO "NOTHING CAN REDUCE IT".
//////////////////////////////////////////////////////////////////////////*/

/// @notice A contract that tries to look like the splitter to the locker.
contract SplitterImpersonator {
    function tryAdd(address locker, uint256 q, uint256 t, uint256 liq)
        external
        returns (bool ok, bytes memory ret)
    {
        (ok, ret) =
            locker.call(abi.encodeWithSignature("addLiquidity(uint256,uint256,uint256)", q, t, liq));
    }
}

/// @notice Re-enters the locker from inside a token transfer it triggers.
contract ReentrantAdder {
    address public locker;
    bool public armed;
    uint256 public attempts;   // HOW MANY TIMES THE REENTRY ACTUALLY FIRED
    uint256 public succeeded;  // and how many of those the locker ACCEPTED
    bytes public lastRet;

    function set(address l) external {
        locker = l;
    }

    function arm() external {
        armed = true;
    }

    function fire(uint256 q, uint256 t, uint256 liq) external returns (bool, bytes memory) {
        armed = true;
        return locker.call(
            abi.encodeWithSignature("addLiquidity(uint256,uint256,uint256)", q, t, liq)
        );
    }

    function _reenter() private {
        if (!armed) return;
        armed = false;
        attempts++;
        (bool ok, bytes memory r) = locker.call(
            abi.encodeWithSignature("addLiquidity(uint256,uint256,uint256)", uint256(1), uint256(1), uint256(1))
        );
        if (ok) succeeded++;
        lastRet = r;
    }

    receive() external payable {
        _reenter();
    }

    // The locker forwards the TOKEN leg as an ERC-20 transfer, so a hostile
    // splitter is also reachable through any callback the token makes. Neither
    // path is assumed; both are counted.
    fallback() external payable {
        _reenter();
    }
}

contract AuditAddOnlyTest is HookedLineBase {
    function setUp() public {
        _fork();
        _setMode(RewardMode.NONE, 0);
    }

    function _pos(Launched memory L) internal view returns (uint128) {
        return ArgusV4HookedLocker(L.locker).positionManager().getPositionLiquidity(L.positionId);
    }

    function _ticks(Launched memory L) internal view returns (bytes32) {
        (, uint256 info) =
            ArgusV4HookedLocker(L.locker).positionManager().getPoolAndPositionInfo(L.positionId);
        return bytes32(info);
    }

    function _tryAdd(Launched memory L, address who, uint256 q, uint256 t, uint256 liq)
        internal
        returns (bool ok, bytes4 sel)
    {
        vm.prank(who);
        bytes memory ret;
        (ok, ret) = L.locker.call(
            abi.encodeWithSignature("addLiquidity(uint256,uint256,uint256)", q, t, liq)
        );
        if (!ok && ret.length >= 4) sel = bytes4(ret);
    }

    /// @notice 🔴 EVERY CALLER THE PROMPT NAMES, ENUMERATED. Only the launch's
    ///         own splitter may reach the add-only entry point.
    function test_D1_onlyThisLaunchsSplitterCanReachTheAddOnlyEntryPoint() public {
        Launched memory L = _launch(500);
        uint128 before = _pos(L);
        bytes32 ticksBefore = _ticks(L);

        address[7] memory who = [
            address(portal),
            L.hook,
            creator,
            treasury,
            stranger,
            L.locker,
            address(ArcV4.POSITION_MANAGER)
        ];
        string[7] memory name =
            ["portal", "hook", "creator", "treasury", "stranger", "the locker itself", "PositionManager"];

        for (uint256 i; i < who.length; ++i) {
            (bool ok, bytes4 sel) = _tryAdd(L, who[i], 1_000_000, 1e21, 1);
            assertFalse(ok, string.concat(name[i], " reached addLiquidity"));
            assertEq(
                sel,
                ArgusV4HookedLocker.NotSplitter.selector,
                string.concat(name[i], " was refused for the WRONG reason")
            );
        }

        // A CONTRACT THAT IMPERSONATES THE SPLITTER.
        SplitterImpersonator imp = new SplitterImpersonator();
        (bool ok2, bytes memory r2) = imp.tryAdd(L.locker, 1_000_000, 1e21, 1);
        assertFalse(ok2, "an impersonating contract reached addLiquidity");
        assertEq(bytes4(r2), ArgusV4HookedLocker.NotSplitter.selector, "wrong refusal for the impersonator");

        // A SECOND LAUNCH'S SPLITTER, which is a real splitter - just not this
        // launch's. This is the case a role-based check would get wrong.
        // Dividend folded into liquidity EXPLICITLY: this fixture runs under
        // `RewardMode.NONE`, where the splitter folded it anyway, so the effective
        // weights are unchanged and the Portal's F-1 refusal is not tripped.
        Launched memory M = _launchWith(500, [uint16(3000), 2000, 0, 5000], false);
        (bool ok3, bytes4 sel3) = _tryAdd(L, M.splitter, 1_000_000, 1e21, 1);
        assertFalse(ok3, "ANOTHER LAUNCH'S splitter reached this locker");
        assertEq(sel3, ArgusV4HookedLocker.NotSplitter.selector, "wrong refusal for a sibling splitter");

        assertEq(_pos(L), before, "the position moved on refused adds");
        assertEq(_ticks(L), ticksBefore, "the position info moved on refused adds");
    }

    /// @notice 🔴 CAN THE SPLITTER ITSELF REDUCE THE POSITION, BY ANY ARGUMENT?
    ///         Swept including the two values the natspec names as the reason the
    ///         assertion is unreachable.
    function test_D2_noArgumentFromTheSplitterCanReduceThePosition() public {
        Launched memory L = _launch(500);
        uint128 before = _pos(L);
        bytes32 ticksBefore = _ticks(L);

        deal(L.token, L.splitter, 1e24);
        fundUsdc6(L.splitter, 1_000_000_000);
        vm.startPrank(L.splitter);
        IERC20(L.token).approve(L.locker, type(uint256).max);
        IERC20(ArgusUnits.USDC).approve(L.locker, type(uint256).max);
        vm.stopPrank();

        uint256[7] memory liq = [
            uint256(0),
            1,
            type(uint128).max,
            uint256(type(uint128).max) + 1,
            1 << 255,
            type(uint256).max - 1,
            type(uint256).max
        ];
        for (uint256 i; i < liq.length; ++i) {
            uint256 snap = vm.snapshotState();
            vm.prank(L.splitter);
            (bool ok, bytes memory ret) = L.locker.call(
                abi.encodeWithSignature(
                    "addLiquidity(uint256,uint256,uint256)", uint256(1_000_000), uint256(1e21), liq[i]
                )
            );
            uint128 nowLiq = _pos(L);
            emit log_named_string(
                "  liquidity arg",
                string.concat(
                    vm.toString(liq[i]),
                    "  ok ", ok ? "yes" : "no",
                    "  sel ", ret.length >= 4 ? vm.toString(bytes4(ret)) : "-",
                    "  position ", vm.toString(uint256(nowLiq))
                )
            );
            assertGe(nowLiq, before, "the position DECREASED");
            assertEq(_ticks(L), ticksBefore, "the position's range/info CHANGED");
            vm.revertToState(snap);
        }
    }

    /// @notice 🔴 REENTRANCY INTO THE ADD, WITH A HOSTILE CONTRACT INSTALLED AS
    ///         THE LOCKER'S SPLITTER.
    ///
    /// @dev The locker's `_forward` pushes both legs to the splitter, so a
    ///      hostile splitter gets control while the add is mid-flight - twice,
    ///      before the pull and again after the increase.
    ///
    ///      🔴 INSTRUMENT NOTE. The first version of this test used `vm.etch` to
    ///      put the hostile code at the splitter's address. `etch` replaces CODE
    ///      and keeps STORAGE, so the counters read the splitter's slots and
    ///      printed 7e46 attempts. The storage slot holding `splitter` is
    ///      repointed instead, and the repoint is VERIFIED through the locker's
    ///      own getter before anything is measured.
    function test_D3_theAddCannotBeReenteredEvenByTheSplitter() public {
        Launched memory L = _launch(500);
        uint128 before = _pos(L);

        ReentrantAdder hostile = new ReentrantAdder();
        hostile.set(L.locker);

        // FIND the slot rather than assume it: scan for the one that currently
        // holds the real splitter address.
        uint256 slot = type(uint256).max;
        for (uint256 i; i < 12; ++i) {
            if (address(uint160(uint256(vm.load(L.locker, bytes32(i))))) == L.splitter) {
                slot = i;
                break;
            }
        }
        assertTrue(slot != type(uint256).max, "could not locate the locker's splitter slot");
        vm.store(L.locker, bytes32(slot), bytes32(uint256(uint160(address(hostile)))));
        assertEq(
            ArgusV4HookedLocker(L.locker).splitter(),
            address(hostile),
            "CONTROL FAILED: the splitter slot was not repointed"
        );

        deal(L.token, address(hostile), 1e24);
        fundUsdc6(address(hostile), 1_000_000_000);
        vm.startPrank(address(hostile));
        IERC20(L.token).approve(L.locker, type(uint256).max);
        IERC20(ArgusUnits.USDC).approve(L.locker, type(uint256).max);
        vm.stopPrank();

        (bool ok,) = hostile.fire(1_000_000, 1e21, 1e12);
        emit log_named_string("outer add ok    ", ok ? "yes" : "no");
        emit log_named_uint("reentry attempts ", hostile.attempts());
        emit log_named_uint("reentry succeeded", hostile.succeeded());
        assertGe(_pos(L), before, "the position decreased under reentrancy");

        // THE RESULT IS STRONGER THAN "REFUSED": the add hands the splitter no
        // control at all. Both legs of `_forward` are ERC-20 `transfer`s and
        // neither runs the recipient's code, so there is nothing to refuse.
        assertEq(hostile.attempts(), 0, "the locker DID hand control to the splitter mid-add");

        // 🔴 THE CONTROL FOR THAT ZERO. A zero from an instrument that never
        // fires is worthless, so the same contract is shown reacting to a native
        // push - which is the shape the splitter's own `_pushQuote` uses.
        hostile.set(L.locker);
        vm.deal(address(this), 1 ether);
        vm.prank(address(this));
        hostile.arm();
        (bool sent,) = address(hostile).call{value: 1}("");
        assertTrue(sent, "the control push failed");
        assertGt(
            hostile.attempts(),
            0,
            "CONTROL FAILED: the probe does not react to a native push either, so the zero above means nothing"
        );
    }

}

/*//////////////////////////////////////////////////////////////////////////
    E - TOLD VERSUS DELIVERED, AND THE SOLVENCY INVARIANT
        (the Robinhood F-2 shape: a credited number that differs from a paid one)
//////////////////////////////////////////////////////////////////////////*/

/// @notice Refuses every native push, so its payout PARKS.
contract RefusingPayee {
    receive() external payable {
        revert("no");
    }
}

contract AuditToldVsDeliveredTest is HookedLineBase {
    function setUp() public {
        _fork();
        _setMode(RewardMode.QUOTE, 0);
    }

    function _trade(Launched memory L, uint256 usdc6) internal {
        PoolKey memory k = _key(L);
        bool z = _buyIsZeroForOne(L);
        HookedSwapper s = _newSwapper(L, usdc6 * 2, 0);
        s.swap(k, z, -int256(usdc6), _limit(z));
        uint256 bal = IERC20(L.token).balanceOf(address(s));
        if (bal > 3) s.swap(k, !z, -int256(bal / 3), _limit(!z));
    }

    /// @notice 🔴 THE SOLVENCY INVARIANT. `accounted*` is what the splitter says
    ///         it already owes somebody. If it ever exceeds what the splitter
    ///         HOLDS, `distribute()` underflows on its very first line and the
    ///         launch's whole fee stream is bricked with no owner to unstick it.
    ///
    ///         Driven across cranks that park, retry parked principal, are capped,
    ///         and pay a destination that refuses.
    function test_E1_theSplitterIsNeverAccountedForMoreThanItHolds() public {
        Launched memory L = _launchWith(500, [uint16(3000), 2000, 3000, 2000], true);
        ArgusV4HookedSplitter sp = ArgusV4HookedSplitter(payable(L.splitter));

        // A creator that refuses payment, so the parking path is exercised.
        RefusingPayee bad = new RefusingPayee();
        uint256 cslot = type(uint256).max;
        for (uint256 i; i < 20; ++i) {
            if (address(uint160(uint256(vm.load(L.splitter, bytes32(i))))) == creator) {
                cslot = i;
                break;
            }
        }
        assertTrue(cslot != type(uint256).max, "could not find the creator slot");
        vm.store(L.splitter, bytes32(cslot), bytes32(uint256(uint160(address(bad)))));
        assertEq(sp.creator(), address(bad), "CONTROL: creator was not repointed");

        for (uint256 i; i < 12; ++i) {
            _trade(L, 20_000_000);
            vm.roll(block.number + 1);
            ArgusV4HookedLocker(L.locker).collect();
            sp.distribute();

            uint256 heldQ = IERC20(ArgusUnits.USDC).balanceOf(L.splitter);
            uint256 heldT = IERC20(L.token).balanceOf(L.splitter);
            assertGe(heldQ, sp.accountedQuote6(), "INSOLVENT on the quote leg");
            assertGe(heldT, sp.accountedToken18(), "INSOLVENT on the token leg");
        }
        emit log_named_uint("parked claim (quote6) ", sp.claimableQuote6(address(bad)));
        emit log_named_uint("accountedQuote6       ", sp.accountedQuote6());
        emit log_named_uint("pendingPrincipalQuote6", sp.pendingPrincipalQuote6());
        // CONTROL: the parking path really was exercised.
        assertGt(sp.claimableQuote6(address(bad)), 0, "CONTROL FAILED: nothing ever parked");
    }

    struct Before {
        uint256 tQ;
        uint256 tT;
        uint256 cQ;
        uint256 dead;
        uint256 trk;
        uint128 pos;
        uint256 arrivedQ;
    }

    struct Told {
        uint256 treasuryQ;
        uint256 treasuryT;
        uint256 creatorQ;
        uint256 burn;
        uint256 dividend;
        uint256 principalQ;
        uint128 liq;
        uint256 distQ;
        uint256 carryQ;
    }

    /// @dev {test_E2}'s single collection of the creator's accrual. A storage
    ///      field rather than another parameter: `_report` and
    ///      `_assertToldEqualsDelivered` are already at five each and this file
    ///      compiles without `via_ir`.
    uint256 internal _e2CreatorGot6;

    function _scrape(Vm.Log[] memory logs, address sp) internal view returns (Told memory o) {
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter != sp) continue;
            bytes32 s0 = logs[i].topics[0];
            if (s0 == keccak256("Paid(address,address,uint256)")) {
                address to = address(uint160(uint256(logs[i].topics[1])));
                address cur = address(uint160(uint256(logs[i].topics[2])));
                uint256 amt = abi.decode(logs[i].data, (uint256));
                if (to == treasury && cur == ArgusUnits.USDC) o.treasuryQ += amt;
                else if (to == treasury) o.treasuryT += amt;
                else if (to == creator && cur == ArgusUnits.USDC) o.creatorQ += amt;
            } else if (s0 == keccak256("Accrued(address,address,uint256)")) {
                // 🔴 WITHOUT THIS BRANCH THIS TEST HAD STOPPED PROBING - AND IT
                // IS THE ONE TEST IN THE REPO WHOSE STATED PURPOSE IS EXACTLY
                // THE SHAPE CLAIM-ONLY INTRODUCED. Its docstring says "the
                // Robinhood F-2 shape is a credited number that differs from a
                // paid one". Under claim-only the creator's row IS a credited
                // number rather than a paid one: the splitter stopped emitting
                // {Paid} for the creator and started emitting {Accrued}, this
                // scraper knew only {Paid}, so `o.creatorQ` stayed 0 while the
                // balance delta was also 0 - and `assertEq(0, 0)` PASSED. The
                // test went green by ceasing to look at the row it exists for.
                address toA = address(uint160(uint256(logs[i].topics[1])));
                address curA = address(uint160(uint256(logs[i].topics[2])));
                uint256 amtA = abi.decode(logs[i].data, (uint256));
                if (toA == creator && curA == ArgusUnits.USDC) o.creatorQ += amtA;
            } else if (s0 == keccak256("Burned(uint256)")) {
                o.burn += abi.decode(logs[i].data, (uint256));
            } else if (s0 == keccak256("DividendFunded(address,uint256)")) {
                o.dividend += abi.decode(logs[i].data, (uint256));
            } else if (s0 == keccak256("PrincipalDelivered(uint256,uint256,uint128)")) {
                (o.principalQ,, o.liq) = abi.decode(logs[i].data, (uint256, uint256, uint128));
            } else if (s0 == keccak256("Distributed(uint256,uint256,uint256,uint256)")) {
                (o.distQ,, o.carryQ,) = abi.decode(logs[i].data, (uint256, uint256, uint256, uint256));
            }
        }
    }

    /// @notice 🔴 EVERY NUMBER THE CRANK REPORTS, AGAINST WHAT MOVED.
    ///         The Robinhood F-2 shape is a credited number that differs from a
    ///         paid one; this compares all nine, at the wei, on one crank.
    function test_E2_everyReportedNumberMatchesABalanceDelta() public {
        Launched memory L = _launchWith(500, [uint16(3000), 2000, 3000, 2000], true);
        _trade(L, 60_000_000);
        ArgusV4HookedLocker(L.locker).collect();
        ArgusV4HookedSplitter sp = ArgusV4HookedSplitter(payable(L.splitter));
        address tracker = sp.rewardTracker();
        assertTrue(tracker != address(0), "no tracker on a QUOTE launch");

        Before memory b;
        b.tQ = treasury.balance;
        b.tT = IERC20(L.token).balanceOf(treasury);
        b.cQ = creator.balance;
        b.dead = IERC20(L.token).balanceOf(address(0xdEaD));
        b.trk = IERC20(ArgusUnits.USDC).balanceOf(tracker);
        b.pos = ArgusV4HookedLocker(L.locker).positionManager().getPositionLiquidity(L.positionId);
        b.arrivedQ = IERC20(ArgusUnits.USDC).balanceOf(L.splitter) - sp.accountedQuote6();

        vm.recordLogs();
        (uint256 rq,) = sp.distribute();
        Told memory t = _scrape(vm.getRecordedLogs(), L.splitter);
        // Collected ONCE, here, and shared with both helpers below: {claim} is
        // not idempotent, so calling it from each of them would report the
        // second as a zero.
        _e2CreatorGot6 = _creatorClaimed6(L.splitter);

        _report(L, b, t, tracker, rq);
        _assertToldEqualsDelivered(L, b, t, tracker, rq);
    }

    function _report(Launched memory L, Before memory b, Told memory t, address trk, uint256 rq)
        internal
    {
        emit log_named_string("bucket", "TOLD -> DELIVERED");
        emit log_named_uint("treasury quote6 told ", t.treasuryQ);
        emit log_named_uint("treasury quote6 got  ", (treasury.balance - b.tQ) / ArgusUnits.SCALE);
        emit log_named_uint("treasury token18 told", t.treasuryT);
        emit log_named_uint("treasury token18 got ", IERC20(L.token).balanceOf(treasury) - b.tT);
        emit log_named_uint("creator quote6 told  ", t.creatorQ);
        emit log_named_uint("creator quote6 got   ", _e2CreatorGot6);
        emit log_named_uint("burn told            ", t.burn);
        emit log_named_uint("burn got (0xdEaD)    ", IERC20(L.token).balanceOf(address(0xdEaD)) - b.dead);
        emit log_named_uint("dividend told        ", t.dividend);
        emit log_named_uint("dividend got(tracker)", IERC20(ArgusUnits.USDC).balanceOf(trk) - b.trk);
        emit log_named_uint("liquidity added told ", t.liq);
        emit log_named_uint(
            "position liq delta   ",
            ArgusV4HookedLocker(L.locker).positionManager().getPositionLiquidity(L.positionId) - b.pos
        );
        emit log_named_uint("Distributed.quote    ", t.distQ);
        emit log_named_uint("distribute() ret q   ", rq);
        emit log_named_uint("arrivals unaccounted ", b.arrivedQ);
        emit log_named_uint("Distributed.carriedQ ", t.carryQ);
    }

    function _assertToldEqualsDelivered(
        Launched memory L,
        Before memory b,
        Told memory t,
        address trk,
        uint256 rq
    ) internal {
        assertEq(t.treasuryQ, (treasury.balance - b.tQ) / ArgusUnits.SCALE, "treasury quote told != delivered");
        assertEq(t.treasuryT, IERC20(L.token).balanceOf(treasury) - b.tT, "treasury token told != delivered");
        assertEq(t.creatorQ, _e2CreatorGot6, "creator told != delivered");
        assertGt(t.creatorQ, 0, "CONTROL: the creator row is zero, so it is not being compared");
        assertEq(t.burn, IERC20(L.token).balanceOf(address(0xdEaD)) - b.dead, "burn told != delivered");
        assertEq(t.dividend, IERC20(ArgusUnits.USDC).balanceOf(trk) - b.trk, "dividend told != delivered");
        assertEq(
            uint256(t.liq),
            uint256(
                ArgusV4HookedLocker(L.locker).positionManager().getPositionLiquidity(L.positionId) - b.pos
            ),
            "principal liquidity told != added"
        );
        assertEq(t.distQ + t.carryQ, b.arrivedQ, "Distributed + carried != what arrived");
        assertEq(rq, t.distQ, "the return value disagrees with the event");
    }

}

/*//////////////////////////////////////////////////////////////////////////
    F - THE TREASURY CUT, AND WHETHER THE RESIDUAL CAN BE INFLATED
//////////////////////////////////////////////////////////////////////////*/
contract AuditTreasuryCutTest is HookedLineBase {
    function setUp() public {
        _fork();
        _setMode(RewardMode.NONE, 0);
    }

    function _trade(Launched memory L) internal {
        PoolKey memory k = _key(L);
        bool z = _buyIsZeroForOne(L);
        HookedSwapper s = _newSwapper(L, 400_000_000, 0);
        s.swap(k, z, -int256(300_000_000), _limit(z));
        uint256 bal = IERC20(L.token).balanceOf(address(s));
        s.swap(k, !z, -int256(bal / 3), _limit(!z));
    }

    uint256 private constant Q96 = 1 << 96;

    function _valQ(Launched memory L, uint256 token18, uint160 sp) internal pure returns (uint256) {
        if (token18 == 0) return 0;
        // value the TOKEN leg in quote units at `sp`
        return L.tokenIsToken0
            ? Math.mulDiv(Math.mulDiv(token18, sp, Q96), sp, Q96)
            : Math.mulDiv(Math.mulDiv(token18, Q96, sp), Q96, sp);
    }

    /// @dev EFFECTIVE TREASURY CUT = total value the treasury receives across the
    ///      whole cascade, over the value of the FIRST generation of revenue.
    ///      Both legs, both valued at ONE reference spot - the pre-crank spot -
    ///      so the ratio is not contaminated by the price moving underneath it.
    function _cutValue(uint16 liqBps) internal returns (uint256 gen1V, uint256 treasV) {
        uint16 creatorBps = 10_000 - liqBps;
        Launched memory L = _launchWith(500, [creatorBps, 0, 0, liqBps], true);
        _trade(L);
        ArgusV4HookedLocker(L.locker).collect();

        ArgusV4HookedSplitter sp = ArgusV4HookedSplitter(payable(L.splitter));
        (uint160 ref,,,) = SV.getSlot0(_poolId(L));

        uint256 g1q = IERC20(ArgusUnits.USDC).balanceOf(L.splitter) - sp.accountedQuote6();
        uint256 g1t = IERC20(L.token).balanceOf(L.splitter) - sp.accountedToken18();
        gen1V = g1q + _valQ(L, g1t, ref);

        uint256 t0q = treasury.balance;
        uint256 t0t = IERC20(L.token).balanceOf(treasury);
        for (uint256 i; i < 40; ++i) {
            vm.roll(block.number + 1);
            ArgusV4HookedLocker(L.locker).collect();
            sp.distribute();
        }
        treasV = (treasury.balance - t0q) / ArgusUnits.SCALE
            + _valQ(L, IERC20(L.token).balanceOf(treasury) - t0t, ref);
    }

    /// @notice 🔴 THE EFFECTIVE CUT AT EVERY ALLOCATION, INCLUDING BOTH ENDS,
    ///         MEASURED IN VALUE ACROSS THE WHOLE CASCADE.
    function test_F1_theEffectiveTreasuryCutAtEveryLiquidityAllocation() public {
        uint16[5] memory liq = [uint16(0), 2500, 5000, 7500, 10_000];
        for (uint256 i; i < liq.length; ++i) {
            uint256 snap = vm.snapshotState();
            (uint256 g1, uint256 tre) = _cutValue(liq[i]);
            emit log_named_string(
                "  liquidityBps",
                string.concat(
                    vm.toString(uint256(liq[i])),
                    "  gen1 value6 ", vm.toString(g1),
                    "  treasury value6 ", vm.toString(tre),
                    "  effective cut, ppm ", vm.toString(g1 == 0 ? 0 : tre * 1_000_000 / g1)
                )
            );
            assertGt(g1, 0, "no revenue");
            vm.revertToState(snap);
        }
    }

    /// @notice 🔴 CAN ANYONE INFLATE THE RESIDUAL DELIBERATELY? The stated cause
    ///         is the netting swap's own 1% pool fee returning through the locked
    ///         position, so the residual should grow with the NUMBER of swaps the
    ///         same money is put through. `distribute()` is permissionless and the
    ///         cap carries, so a stranger chooses how many swaps that is.
    function test_F2_canAStrangerInflateTheResidualByFragmentingTheCrank() public {
        // Same launch, same revenue, cranked ONCE per block versus cranked in
        // many small pieces across many blocks.
        uint256 snap = vm.snapshotState();
        (uint256 g1a, uint256 trea) = _cutValue(0);
        emit log_named_string(
            "  40 cranks",
            string.concat("gen1 ", vm.toString(g1a), "  treasury ", vm.toString(trea),
                "  cut ppm ", vm.toString(trea * 1_000_000 / g1a))
        );
        vm.revertToState(snap);

        Launched memory L = _launchWith(500, [uint16(10_000), 0, 0, 0], true);
        _trade(L);
        ArgusV4HookedLocker(L.locker).collect();
        ArgusV4HookedSplitter sp = ArgusV4HookedSplitter(payable(L.splitter));
        (uint160 ref,,,) = SV.getSlot0(_poolId(L));
        uint256 g1 = IERC20(ArgusUnits.USDC).balanceOf(L.splitter) - sp.accountedQuote6()
            + _valQ(L, IERC20(L.token).balanceOf(L.splitter) - sp.accountedToken18(), ref);
        uint256 t0q = treasury.balance;
        uint256 t0t = IERC20(L.token).balanceOf(treasury);
        // 400 cranks - the attacker pays gas and nothing else.
        for (uint256 i; i < 400; ++i) {
            vm.roll(block.number + 1);
            ArgusV4HookedLocker(L.locker).collect();
            sp.distribute();
        }
        uint256 tre = (treasury.balance - t0q) / ArgusUnits.SCALE
            + _valQ(L, IERC20(L.token).balanceOf(treasury) - t0t, ref);
        emit log_named_string(
            "  400 cranks",
            string.concat("gen1 ", vm.toString(g1), "  treasury ", vm.toString(tre),
                "  cut ppm ", vm.toString(tre * 1_000_000 / g1))
        );
    }

}

/*//////////////////////////////////////////////////////////////////////////
    G - THE BRANCH IN WHICH THE SANDWICH CAP DOES NOT APPLY AT ALL
//////////////////////////////////////////////////////////////////////////*/
contract AuditUncappedBranchTest is HookedLineBase {
    function setUp() public {
        _fork();
        _setMode(RewardMode.NONE, 0);
    }

    /// @notice 🔴 `_applyCap` RETURNS `(false, amountIn)` WHEN IN-RANGE LIQUIDITY
    ///         IS ZERO - no cap, and no budget spent either. The report says
    ///         "the manipulation bound is SWAP_CAP_PPM and nothing else"; this
    ///         asks whether that bound is always in force.
    function test_G1_isThereAPoolStateWithZeroInRangeLiquidity() public {
        Launched memory L = _launchWith(500, [uint16(10_000), 0, 0, 0], true);
        bool z = _buyIsZeroForOne(L);
        HookedSwapper s = _newSwapper(L, 400_000_000, 0);
        s.swap(_key(L), z, -int256(300_000_000), _limit(z));

        emit log_named_uint("liquidity after prime", SV.getLiquidity(_poolId(L)));

        // Sell everything back and then some, to run the price down through the
        // bottom of the single-sided range.
        uint256 bal = IERC20(L.token).balanceOf(address(s));
        deal(L.token, address(s), bal * 50);
        try s.swap(_key(L), !z, -int256(bal * 50), _limit(!z)) {} catch {}
        (uint160 sp, int24 tick,,) = SV.getSlot0(_poolId(L));
        uint128 liq = SV.getLiquidity(_poolId(L));
        emit log_named_int("tick after dump      ", tick);
        emit log_named_int("tickStart            ", L.tickStart);
        emit log_named_uint("sqrtP after dump     ", sp);
        emit log_named_uint("liquidity after dump ", liq);

        ArgusV4HookedSplitter s2 = ArgusV4HookedSplitter(payable(L.splitter));
        emit log_named_uint("budget before crank  ", s2.swapBudgetRemainingPpm());
        vm.roll(block.number + 1);
        s2.distribute();
        emit log_named_uint("budget after crank   ", s2.swapBudgetRemainingPpm());
        if (liq == 0) {
            assertEq(
                s2.swapBudgetRemainingPpm(),
                5_000,
                "at zero in-range liquidity the crank DID spend budget"
            );
        }
    }

    /// @dev Split out for the 0.8.24 stack limit.
    function _crankAndReport(Launched memory L) internal {
        ArgusV4HookedSplitter sp = ArgusV4HookedSplitter(payable(L.splitter));
        fundUsdc6(L.splitter, 500_000_000);
        vm.roll(block.number + 1);
        emit log_named_uint("budget before   ", sp.swapBudgetRemainingPpm());
        vm.recordLogs();
        sp.distribute();
        Vm.Log[] memory logs = vm.getRecordedLogs();
        uint256 amtIn;
        bytes32 nSig = keccak256("Netted(bool,uint256,uint256,uint160,bool)");
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter == L.splitter && logs[i].topics[0] == nSig) {
                (, amtIn,,,) = abi.decode(logs[i].data, (bool, uint256, uint256, uint160, bool));
            }
        }
        emit log_named_uint("budget after    ", sp.swapBudgetRemainingPpm());
        emit log_named_uint("netting amountIn", amtIn);
        emit log_named_uint("liq after crank ", SV.getLiquidity(_poolId(L)));
    }

    /// @notice 🔴 THE REALISTIC SUB-CASE. G1 reached zero in-range liquidity by
    ///         running the price to MIN_TICK, where the pool is dead and an
    ///         uncapped swap can do nothing anyway. This asks whether the price
    ///         can sit BELOW the single-sided range but still ABOVE the floor,
    ///         with liquidity waiting above it - the state in which an uncapped
    ///         BUY would be a real, unbounded protocol swap.
    function test_G2_zeroLiquidityWithTheRangeStillAbove() public {
        Launched memory L = _launchWith(500, [uint16(0), 10_000, 0, 0], true); // burn-heavy => the crank BUYS
        bool z = _buyIsZeroForOne(L);
        HookedSwapper s = _newSwapper(L, 400_000_000, 0);
        s.swap(_key(L), z, -int256(300_000_000), _limit(z));
        (, int24 t0,,) = SV.getSlot0(_poolId(L));
        emit log_named_int("tick after prime", t0);
        emit log_named_uint("liq after prime ", SV.getLiquidity(_poolId(L)));

        uint256 bal = IERC20(L.token).balanceOf(address(s));
        deal(L.token, address(s), bal * 20);
        uint160 stop = TickMath.getSqrtRatioAtTick(L.tickStart - 400);
        try s.swap(_key(L), !z, -int256(bal * 20), stop) {} catch {}
        _reportState(L);
        _crankAndReport(L);
    }

    function _reportState(Launched memory L) internal {
        (uint160 spNow, int24 t1,,) = SV.getSlot0(_poolId(L));
        emit log_named_int("tick after dump ", t1);
        emit log_named_int("tickStart       ", L.tickStart);
        emit log_named_uint("sqrtP           ", spNow);
        emit log_named_uint("liq at spot     ", SV.getLiquidity(_poolId(L)));
    }
}

/*//////////////////////////////////////////////////////////////////////////
    H - THE NEW TESTS, ATTACKED. `test_V4` IS THE PROOF THE REPORT LEANS ON.
//////////////////////////////////////////////////////////////////////////*/
contract AuditNewTestsTest is HookedLineBase {
    uint256 private constant Q96 = 1 << 96;

    function setUp() public {
        _fork();
    }

    /// @notice 🔴 `test_V4` RUNS `[5000, 5000, 0, 0]` UNDER `RewardMode.NONE`,
    ///         so `wQuote == creatorBps` and `wToken == burnBps` EXACTLY. Its
    ///         assertion is then `pot * w / w == pot`, which holds for ANY value
    ///         of `w` - including a wrong one. This shows the arithmetic is
    ///         degenerate, then re-runs the property on a launch where all four
    ///         buckets are live and the pots really are divided.
    function test_H1_V4sAllocationIsDegenerateAndTheRealOneHolds() public {
        // (a) THE DEGENERACY, from the contract's own view functions.
        _setMode(RewardMode.NONE, 0);
        Launched memory D = _launchWith(500, [uint16(5000), 5000, 0, 0], true);
        ArgusV4HookedSplitter sd = ArgusV4HookedSplitter(payable(D.splitter));
        assertEq(sd.creatorBps(), 5000, "V4's creator weight");
        assertEq(sd.dividendBps(), 0, "V4 has no dividend bucket");
        assertEq(sd.liquidityBps(), 0, "V4 has no liquidity bucket");
        assertEq(sd.rewardTracker(), address(0), "V4 runs RewardMode.NONE");
        // => wQuote == creatorBps and wToken == burnBps, so each pot has exactly
        //    ONE claimant and `_shares` returns the whole pot by construction.

        // (b) THE SAME PROPERTY ON A LAUNCH WHERE THE DIVISION IS REAL.
        _setMode(RewardMode.QUOTE, 0);
        Launched memory L = _launchWith(500, [uint16(3000), 2000, 3000, 2000], true);
        _prime(L);
        _tradeBothWays(L);
        ArgusV4HookedLocker(L.locker).collect();

        uint256 snap = vm.snapshotState();
        (uint256 cleanCreator, uint256 cleanDiv, uint256 cleanBurn) = _crankAndRead(L);
        vm.revertToState(snap);

        // THE MANIPULATION, in the same block, immediately before the crank.
        (uint160 before,,,) = SV.getSlot0(_poolId(L));
        {
            bool z = _buyIsZeroForOne(L);
            HookedSwapper atk = _newSwapper(L, 250_000_000, 0);
            atk.swap(_key(L), z, -int256(200_000_000), _limit(z));
        }
        (uint160 moved,,,) = SV.getSlot0(_poolId(L));
        assertGt(moved, before * 105 / 100, "CONTROL: the manipulation moved the price under 5%");
        (uint256 mCreator, uint256 mDiv, uint256 mBurn) = _crankAndRead(L);

        emit log_named_uint("clean creator quote6 ", cleanCreator);
        emit log_named_uint("clean dividend quote6", cleanDiv);
        emit log_named_uint("clean burn token18   ", cleanBurn);
        emit log_named_uint("moved creator quote6 ", mCreator);
        emit log_named_uint("moved dividend quote6", mDiv);
        emit log_named_uint("moved burn token18   ", mBurn);

        // 🔴 THE PROPERTY THAT IS ACTUALLY CLAIMED, ON A NON-DEGENERATE POT:
        // within one pot, the ratio between two claimants is their weight ratio
        // and nothing else - so it must be IDENTICAL clean and manipulated.
        // creator 3000 : dividend 3000 => 1:1, exactly, at any price.
        assertEq(cleanCreator, cleanDiv, "clean: creator and dividend have equal weight");
        assertEq(mCreator, mDiv, "manipulated: the within-pot ratio moved");

        // 🔴 AND THE CONTROL, NOW ON THE DIVIDEND RATHER THAN THE CREATOR.
        //
        // This is the assertion that keeps the two equalities above from being
        // tautologies, so it is the one that has to be independent of the thing
        // under test. It used to read `mCreator != cleanCreator` - the creator's
        // payout used as the liveness signal for a test about the creator's
        // payout. Under claim-only both sides went to zero and the control
        // failed as `0 != 0`, which is the honest outcome but tells you nothing.
        //
        // The DIVIDEND is delivered by `_fundTracker`, a real ERC-20 transfer to
        // the tracker, and it is a claimant of the same pot at the same 3000
        // bps. So it moves exactly when the pot moves and it does not touch the
        // creator's payout mechanism at any point. If the manipulation changed
        // the pot, this sees it; and given the equalities above, a dividend that
        // moved is a creator share that moved too.
        assertTrue(mDiv != cleanDiv, "CONTROL FAILED: the manipulation changed nothing at all");

        // Same hoist as `test_A2` and `test_M8_f3`: the emit below divides by
        // `cleanCreator`, and the equality above is satisfied by two zeroes.
        assertGt(cleanCreator, 0, "CONTROL: the clean crank credited the creator nothing");
        emit log_named_uint(
            "creator absolute shift ppm",
            (mCreator > cleanCreator ? mCreator - cleanCreator : cleanCreator - mCreator) * 1_000_000
                / cleanCreator
        );
    }

    function _crankAndRead(Launched memory L)
        internal
        returns (uint256 creatorQ6, uint256 divQ6, uint256 burn18)
    {
        ArgusV4HookedSplitter sp = ArgusV4HookedSplitter(payable(L.splitter));
        address trk = sp.rewardTracker();
        uint256 d0 = IERC20(ArgusUnits.USDC).balanceOf(trk);
        uint256 b0 = IERC20(L.token).balanceOf(address(0xdEaD));
        sp.distribute();
        creatorQ6 = _creatorClaimed6(L.splitter);
        divQ6 = IERC20(ArgusUnits.USDC).balanceOf(trk) - d0;
        burn18 = IERC20(L.token).balanceOf(address(0xdEaD)) - b0;
    }

    function _prime(Launched memory L) internal {
        bool z = _buyIsZeroForOne(L);
        HookedSwapper s = _newSwapper(L, 400_000_000, 0);
        s.swap(_key(L), z, -int256(300_000_000), _limit(z));
    }

    function _tradeBothWays(Launched memory L) internal {
        bool z = _buyIsZeroForOne(L);
        HookedSwapper s = _newSwapper(L, 60_000_000, 0);
        s.swap(_key(L), z, -int256(50_000_000), _limit(z));
        uint256 bal = IERC20(L.token).balanceOf(address(s));
        s.swap(_key(L), !z, -int256(bal / 3), _limit(!z));
    }
}

/*//////////////////////////////////////////////////////////////////////////
    I - THE LOCKER'S WEAKENED PROPERTY: GRIEF AND UNBOUNDED GROWTH
//////////////////////////////////////////////////////////////////////////*/
contract AuditLockerGrowthTest is HookedLineBase {
    function setUp() public {
        _fork();
        _setMode(RewardMode.NONE, 0);
    }

    function _pos(Launched memory L) internal view returns (uint128) {
        return ArgusV4HookedLocker(L.locker).positionManager().getPositionLiquidity(L.positionId);
    }

    /// @notice 🔴 THE POSITION GROWS MONOTONICALLY AND NOTHING CAN EVER TAKE IT
    ///         OUT. Under a 100% liquidity allocation every crank adds principal
    ///         to a position with no exit, so the amount at risk from a broken
    ///         hook is no longer fixed at launch - it grows with the launch's
    ///         whole lifetime fee stream.
    function test_I1_thePositionOnlyGrowsAndTheGrowthIsUnbounded() public {
        Launched memory L = _launchWith(500, [uint16(0), 0, 0, 10_000], true);
        bool z = _buyIsZeroForOne(L);
        HookedSwapper s = _newSwapper(L, 900_000_000, 0);
        s.swap(_key(L), z, -int256(300_000_000), _limit(z));

        uint128 atLaunch = _pos(L);
        uint128 prev = atLaunch;
        for (uint256 i; i < 10; ++i) {
            vm.roll(block.number + 1);
            uint256 bal = IERC20(L.token).balanceOf(address(s));
            if (bal > 10) s.swap(_key(L), !z, -int256(bal / 10), _limit(!z));
            ArgusV4HookedLocker(L.locker).collect();
            ArgusV4HookedSplitter(payable(L.splitter)).distribute();
            uint128 now_ = _pos(L);
            assertGe(now_, prev, "the locked position DECREASED across a crank");
            prev = now_;
        }
        emit log_named_uint("position at launch", atLaunch);
        emit log_named_uint("position after 10 ", prev);
        emit log_named_uint(
            "growth, ppm of launch", uint256(prev - atLaunch) * 1_000_000 / atLaunch
        );
        assertGt(prev, atLaunch, "CONTROL FAILED: the position never grew, so this measures nothing");

        // AND THERE IS NO WAY OUT. The locker's whole external surface is
        // enumerated by `test_W1`; nothing on it can reduce the position.
        (bool ok,) = L.locker.call(abi.encodeWithSignature("withdraw()"));
        assertFalse(ok, "the locker has a withdraw");
        (ok,) = L.locker.call(abi.encodeWithSignature("rescue(address,uint256)", L.token, 1));
        assertFalse(ok, "the locker has a rescue");
    }

    /// @notice GRIEF: can a stranger make the harvest or the add unaffordable by
    ///         forcing many tiny adds? `distribute()` is permissionless, so the
    ///         attacker chooses the granularity.
    function test_I2_dustAddsDoNotMakeTheHarvestUnaffordable() public {
        Launched memory L = _launchWith(500, [uint16(0), 0, 0, 10_000], true);
        bool z = _buyIsZeroForOne(L);
        HookedSwapper s = _newSwapper(L, 900_000_000, 0);
        s.swap(_key(L), z, -int256(300_000_000), _limit(z));

        uint256 g0 = gasleft();
        ArgusV4HookedLocker(L.locker).collect();
        uint256 firstCollect = g0 - gasleft();

        for (uint256 i; i < 60; ++i) {
            vm.roll(block.number + 1);
            ArgusV4HookedSplitter(payable(L.splitter)).distribute();
        }

        uint256 g1 = gasleft();
        ArgusV4HookedLocker(L.locker).collect();
        uint256 lastCollect = g1 - gasleft();
        emit log_named_uint("collect gas, first    ", firstCollect);
        emit log_named_uint("collect gas, after 60 ", lastCollect);
        assertLt(lastCollect, firstCollect * 3, "collect() got materially more expensive with adds");
    }
}
