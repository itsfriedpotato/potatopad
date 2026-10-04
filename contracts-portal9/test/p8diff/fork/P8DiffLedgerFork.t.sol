// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test, console2} from "forge-std/Test.sol";
import {stdJson} from "forge-std/StdJson.sol";
import {P8DiffLedgerV5, P8DiffLedgerV6} from "../P8DiffLedgerHarness.sol";
import {P8, IP8Token} from "../P8DiffPortal8.sol";
import {ArcForkRpc} from "../../arc/ArcForkRpc.sol";

/// @notice R16b D-DIV-3 (DIFFERENTIAL_PLAN §3, live replay, report + assert), and the check that compiling Portal 8's
///         `ArgusV5RewardAccounting` at 0.8.26 changed nothing (§0.11 Q9b; the plan's "a unit test equal to the deployed
///         token's `pendingOf` on a replayed sequence").
///
///         Fixture `fixtures/p8_ledger_tapes.json` (read-only, `tools/p8diff/fetch_fixtures.py tapes`): for each selected
///         Portal 8 token, every ledger event it emitted up to 23,926,200 in (block, logIndex) order - `Excluded`,
///         `Transfer`, `QuoteAccrued` (amount and the live `reclassifiedRaw`), `ClaimConsumed` - and the live state at the
///         pin of every address the tape touches (`pendingOf`, `balanceOf`, `isExcluded`, by Multicall3), plus
///         `rawLiability` and `carryScaled`.
///
///         The tape drives `P8DiffLedgerV5` (Portal 8's library at 0.8.26) and `P8DiffLedgerV6` (V6's library) side by
///         side. Asserted per token:
///         - at every accrual, both harnesses return the reclassified amount the live token emitted;
///         - at every claim, both return the amount the live token consumed;
///         - at the end, for EVERY touched address: V5 pending == V6 pending == the live `pendingOf`; balances and
///           exclusion == live; `rawLiability` and both carries == live;
///         - and the fixture is the chain: on the fork at the pin, the live token's `pendingOf` / `balanceOf` for up to
///           ten holders (the largest pending first) and its `rawLiability` equal the fixture.
contract P8DiffLedgerForkTest is Test {
    using stdJson for string;

    string constant FIXTURE = "test/p8diff/fixtures/p8_ledger_tapes.json";
    uint256 constant REC = 105; // kind(1) | a(20) | b(20) | amount(32) | extra(32)

    function setUp() public {
        vm.createSelectFork(ArcForkRpc.url(), P8.FORK_BLOCK);
        assertEq(block.chainid, 5042);
    }

    struct Rec {
        uint8 kind;
        address a;
        address b;
        uint256 amount;
        uint256 extra;
    }

    function _rec(bytes memory tape, uint256 i) internal pure returns (Rec memory r) {
        uint256 o = i * REC;
        uint256 w0;
        uint256 w1;
        uint256 w2;
        uint256 w3;
        assembly ("memory-safe") {
            let p := add(add(tape, 0x20), o)
            w0 := mload(p) // kind | a | b[0..11)
            w1 := mload(add(p, 21)) // b | ...
            w2 := mload(add(p, 41)) // amount
            w3 := mload(add(p, 73)) // extra
        }
        // casting is safe: each value is shifted down to exactly its field's width (8 / 160 / 160 bits).
        // forge-lint: disable-start(unsafe-typecast)
        r.kind = uint8(w0 >> 248);
        r.a = address(uint160(w0 >> 88));
        r.b = address(uint160(w1 >> 96));
        // forge-lint: disable-end(unsafe-typecast)
        r.amount = w2;
        r.extra = w3;
    }

    struct Replay {
        uint256 transfers;
        uint256 accruals;
        uint256 claims;
        uint256 excludes;
    }

    function _replay(bytes memory tape, P8DiffLedgerV5 v5, P8DiffLedgerV6 v6) internal returns (Replay memory c) {
        assertEq(tape.length % REC, 0, "whole records");
        uint256 n = tape.length / REC;
        for (uint256 i; i < n; ++i) {
            Rec memory r = _rec(tape, i);
            if (r.kind == 1) {
                v5.exclude(r.a);
                v6.exclude(r.a);
                ++c.excludes;
            } else if (r.kind == 2) {
                v5.transfer(r.a, r.b, r.amount);
                v6.transfer(r.a, r.b, r.amount);
                ++c.transfers;
            } else if (r.kind == 3) {
                assertEq(v5.accrue(r.amount), r.extra, "V5 accrual returns the live reclassifiedRaw");
                assertEq(v6.accrue(r.amount), r.extra, "V6 accrual returns the live reclassifiedRaw");
                ++c.accruals;
            } else if (r.kind == 4) {
                assertEq(v5.consume(r.a), r.amount, "V5 claim == the live ClaimConsumed");
                assertEq(v6.consume(r.a), r.amount, "V6 claim == the live ClaimConsumed");
                ++c.claims;
            } else {
                revert("unknown record kind");
            }
        }
    }

    function test_DDIV3_liveReplay() public {
        string memory j = vm.readFile(FIXTURE);
        bytes memory list = j.parseRaw(".tokens");
        uint256 nTok = abi.decode(list, (bytes[])).length;
        assertGt(nTok, 0, "n > 0");
        uint256 holdersChecked;
        uint256 nonZeroPending;
        uint256 accruals;
        bool sampleSeen;
        vm.pauseGasMetering();
        for (uint256 t; t < nTok; ++t) {
            string memory k = string.concat(".tokens[", vm.toString(t), "]");
            address token = j.readAddress(string.concat(k, ".token"));
            if (token == P8.SAMPLE_TOKEN) sampleSeen = true;
            P8DiffLedgerV5 v5 = new P8DiffLedgerV5(new address[](0));
            P8DiffLedgerV6 v6 = new P8DiffLedgerV6(new address[](0));
            Replay memory c = _replay(j.readBytes(string.concat(k, ".tape")), v5, v6);
            accruals += c.accruals;

            address[] memory hs = j.readAddressArray(string.concat(k, ".holders"));
            string[] memory pend = j.readStringArray(string.concat(k, ".pendingOf"));
            string[] memory bal = j.readStringArray(string.concat(k, ".balanceOf"));
            uint256[] memory exc = j.readUintArray(string.concat(k, ".isExcluded"));
            uint256 best;
            for (uint256 i; i < hs.length; ++i) {
                uint256 live = vm.parseUint(pend[i]);
                assertEq(v5.pendingOf(hs[i]), live, "V5 (0.8.26) pending == the deployed token's pendingOf");
                assertEq(v6.pendingOf(hs[i]), live, "V6 pending == the deployed token's pendingOf");
                assertEq(v5.balanceOf(hs[i]), vm.parseUint(bal[i]), "replayed balance == live");
                assertEq(v5.isExcluded(hs[i]) ? 1 : 0, exc[i], "replayed exclusion == live");
                if (live != 0) ++nonZeroPending;
                if (live > vm.parseUint(pend[best])) best = i;
            }
            holdersChecked += hs.length;
            assertEq(v5.rawLiability(), vm.parseUint(j.readString(string.concat(k, ".rawLiability"))), "rawLiability");
            assertEq(v6.rawLiability(), v5.rawLiability());
            (uint256 a5, uint256 r5) = v5.carryScaled();
            (uint256 a6, uint256 r6) = v6.carryScaled();
            assertEq(a5, vm.parseUint(j.readString(string.concat(k, ".activeCarryScaled"))), "active carry == live");
            assertEq(r5, vm.parseUint(j.readString(string.concat(k, ".retiredCarryScaled"))), "retired carry == live");
            assertEq(a6, a5);
            assertEq(r6, r5);

            // The fixture is the chain (fork reads at the pin): the largest pending holder, then up to nine more.
            vm.resumeGasMetering();
            assertEq(IP8Token(token).rawLiability(), v5.rawLiability(), "fork: rawLiability");
            for (uint256 i; i < hs.length && i < 10; ++i) {
                address hd = i == 0 ? hs[best] : hs[i];
                assertEq(IP8Token(token).pendingOf(hd), v5.pendingOf(hd), "fork: pendingOf");
                assertEq(IP8Token(token).balanceOf(hd), v5.balanceOf(hd), "fork: balanceOf");
            }
            vm.pauseGasMetering();
            console2.log(vm.toString(token));
            console2.log("  transfers / accruals / claims / excludes", c.transfers, c.accruals, c.claims);
            console2.log("  excludes, addresses", c.excludes, hs.length);
        }
        vm.resumeGasMetering();
        assertTrue(sampleSeen, "the sample launch is in the replay");
        assertGt(accruals, 0, "accruals replayed");
        assertGt(nonZeroPending, 0, "some holder is owed");
        console2.log("D-DIV-3 tokens", nTok);
        console2.log("  addresses compared, with non-zero pending", holdersChecked, nonZeroPending);
        console2.log("  accruals replayed", accruals);
    }
}
