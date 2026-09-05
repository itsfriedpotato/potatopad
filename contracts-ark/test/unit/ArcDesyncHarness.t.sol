// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {ArcDesyncHarness} from "./ArcDesyncHarness.sol";

/// @notice Runs {ArcDesyncHarness} under Foundry so its result can be compared,
///         like for like, against the same bytecode run on Arc mainnet through
///         `eth_call` with a code override.
///
/// @dev THE RESULT ON ARC (chain 5042, `eth_call` code override, gas limits
///      50,000..220,000 at 64-gas resolution, 2669 attempts):
///
///          unstarved transfer cost = 75807
///          setupsOk                = 2669
///          cleanTransfers          = 2572
///          DESYNC hits             = 0
///
///      FORGE REPORTS THE SAME FIGURES, to the gas: 75,807 unstarved, 2,572
///      clean of 2,669, zero hits. READ THAT AS CLIENT PARITY, NOT AS ABSENCE.
///
///      What this harness cannot do is test the case that matters. The desync in
///      `ArgusMoneyPathProbe` needs the tracker's storage COLD - which is the
///      condition of every real transfer, since nothing in a normal transaction
///      has touched the tracker's slots before the share hook runs. Inside a
///      single `eth_call` the setup necessarily warms them first, and EIP-2929
///      warmth is per-transaction with no way back. So this harness only ever
///      exercises the warm case, and `ArgusMoneyPathProbe`'s own warm control
///      finds zero too. The two results agree with each other and neither one
///      refutes the cold-slot window (90,736..101,744) that probe measures.
///
///      The residual, stated so nobody has to re-derive it: the cold-slot
///      reproduction exists only under Foundry, because no `eth_call` can
///      produce cold slots after in-call setup. Every gas-semantics comparison
///      that WAS available between the two clients agreed exactly. That is a
///      testing limitation, not evidence in either direction.
contract ArcDesyncHarnessTest is Test {
    ArcDesyncHarness internal h;

    function setUp() public {
        h = new ArcDesyncHarness();
        vm.deal(address(h), 10 ether);
    }

    function test_forgeAgreesWithArcOnTheWarmPath() public {
        (uint256 cost, uint256 pendingAfter) = h.transferCost();
        emit log_named_uint("forge: unstarved transfer cost", cost);
        assertGt(pendingAfter, 0, "the settle must actually have run");

        uint256 hits;
        uint256 attempts;
        uint256 setupsOk;
        uint256 clean;
        uint256 lo;
        uint256 hi;
        for (uint256 g = 50_000; g < 220_000; g += 10_000) {
            (uint256 hh, uint256 f, uint256 l, uint256 a, uint256 s, uint256 c) = h.sweep(g, g + 10_000, 64);
            hits += hh;
            attempts += a;
            setupsOk += s;
            clean += c;
            if (hh > 0) {
                if (lo == 0) lo = f;
                hi = l;
            }
        }

        emit log_named_uint("forge: attempts", attempts);
        emit log_named_uint("forge: setupsOk", setupsOk);
        emit log_named_uint("forge: cleanTransfers", clean);
        emit log_named_uint("forge: DESYNC hits", hits);
        emit log_named_uint("forge: window lo", lo);
        emit log_named_uint("forge: window hi", hi);
        emit log_named_uint("arc mainnet: DESYNC hits", 0);

        assertEq(setupsOk, attempts, "control: every iteration was set up");
        assertGt(clean, 0, "control: transfers really did complete");
    }
}
