// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";

import {Arc} from "../utils/Arc.sol";
import {ArcV4, IStateViewMin} from "../utils/ArcV4.sol";

/*//////////////////////////////////////////////////////////////////////////
        THE MUTATION HARNESS'S PER-MUTANT POSITIVE CONTROL

    THIS FILE EXISTS BECAUSE A GATE THAT RUNS ONCE CLOSES ONE INSTANT.

    `tools/v4-portal/mutate.mjs` used to run every distinct selector against
    the unmutated source ONCE, before the mutation loop, and never again. An
    independent audit (AUDIT_V4_PORTAL.md, F1) defeated that in two lines: a
    proxy that forwards to `rpc.arc-scan.org` for six seconds and then returns
    429. The gate went green, and then M6 and M8 - two mutants that GENUINELY
    SURVIVE - were both reported KILLED, with the harness's own killer list
    reading `setUp(), setUp()`. Under a mid-run trip all four true survivors
    flip and the run prints a BETTER score than the truth. Both variants were
    reproduced on this branch before anything here was written.

    THE AUDIT'S PROPOSED ONE-LINE FIX - "refuse any result whose failing set is
    exactly {setUp()}" - WAS MEASURED AND REJECTED. A mutant that breaks the
    Portal's CONSTRUCTOR kills at `setUp()` too, against a perfectly healthy
    endpoint: mutating the `stateView_.poolManager()` cross-link gives
    `[FAIL: InvalidConfig()] setUp()` and nothing else. That rule would have
    converted a genuine kill into a false survivor - the same dead-instrument
    class, pointed the other way. `M21-constructor-crosslink-inverted` is that
    mutant, kept in the harness permanently as the control that would fail if
    this file's discrimination were ever replaced by a `setUp()` name check.

    So the discriminator cannot be the NAME of the failing test. It has to be
    an independent measurement of the ENVIRONMENT, taken in the same forge
    invocation and the same fork session as the mutant's own suite.

    THAT IS WHAT THIS CONTRACT IS, AND WHAT IT MUST NOT BE:

      - It does NOT import `src/ArgusV4Portal.sol`, directly or transitively.
        No mutation the harness can apply can change a single result here, so a
        red canary means the environment, never the subject. `ArcV4.sol` and
        `Arc.sol` are address/interface libraries with no `src/` imports; that
        is load-bearing, not incidental.

      - It DOES depend on the live endpoint in exactly the way every mutated
        suite does: `vm.createSelectFork` at the same pin. Measured on this
        branch - with `ARC_RPC_URL` pointed at a tripped proxy,
        `createSelectFork` fails in `setUp()` even with `~/.foundry/cache/rpc/5042`
        fully warm. The fork instantiation IS the shared RPC dependency, which
        is why matching it is the right coverage rather than a proxy for it.

    HONEST SCOPE, STATED RATHER THAN IMPLIED. Against a fully warm cache at a
    pinned block, fork instantiation is the only guaranteed RPC touch. So this
    canary detects a fault at fork-creation time and at any read the cache does
    not already hold - which is precisely the exposure the mutated suites have,
    no more. It is not a claim that no RPC fault can hide anywhere.
//////////////////////////////////////////////////////////////////////////*/
contract V4PortalMutationCanary is Test {
    /// @dev The SAME pin `V4PortalBase` uses. If that moves, this must move
    ///      with it or the canary stops measuring the environment the mutants
    ///      run in.
    uint256 internal constant PAD_FORK_BLOCK = 19_100_000;

    /// @dev A live 1% USDC-paired v4 pool, `(0x3600, 0x936df335…b665, 10000, 200, hooks 0)`.
    ///      Read live at the pin with `cast call`, not copied from a report.
    bytes32 internal constant LIVE_POOL_ID =
        0x08943d44f361b511f8419a8e8cf4d24ab8c40abf3eb452a6dfdbfef0c85f2768;
    uint160 internal constant LIVE_SQRT = 35_431_911_422_859_142_059_240_686_464_290_402_612;
    int24 internal constant LIVE_TICK = 398_390;

    function setUp() public {
        vm.createSelectFork(vm.envString("ARC_RPC_URL"), PAD_FORK_BLOCK);
    }

    /// @notice The fork is the chain and the block the mutants are measured at.
    function test_CANARY_theForkIsArcMainnetAtThePin() public view {
        assertEq(block.chainid, Arc.CHAIN_ID, "canary: not Arc mainnet");
        assertEq(block.number, PAD_FORK_BLOCK, "canary: not the pin the mutants use");
    }

    /// @notice The live address set answers, and its cross-link holds.
    /// @dev Four code reads and two calls, all after the fork exists, so a
    ///      fault arriving between `createSelectFork` and here is caught too.
    function test_CANARY_theLiveAddressSetAnswers() public view {
        assertGt(ArcV4.POOL_MANAGER.code.length, 20_000, "canary: PoolManager has no code");
        assertGt(ArcV4.POSITION_MANAGER.code.length, 20_000, "canary: PositionManager has no code");
        assertGt(ArcV4.STATE_VIEW.code.length, 3_000, "canary: StateView has no code");
        assertGt(ArcV4.PERMIT2.code.length, 9_000, "canary: Permit2 has no code");

        (bool ok, bytes memory ret) = ArcV4.STATE_VIEW.staticcall(abi.encodeWithSignature("poolManager()"));
        assertTrue(ok, "canary: StateView.poolManager() did not answer");
        assertEq(abi.decode(ret, (address)), ArcV4.POOL_MANAGER, "canary: cross-link broken");
    }

    /// @notice A real pool's slot0 reads back the value measured at this pin.
    /// @dev Exact values, not `!= 0`. At a pinned block the answer is
    ///      deterministic, so an exact assertion costs nothing and refuses a
    ///      degraded node that answers with zeroes.
    function test_CANARY_aLivePoolReadsBackExactly() public view {
        (uint160 sqrtPriceX96, int24 tick,, uint24 lpFee) =
            IStateViewMin(ArcV4.STATE_VIEW).getSlot0(LIVE_POOL_ID);
        assertEq(sqrtPriceX96, LIVE_SQRT, "canary: slot0 sqrtPriceX96 is not the pinned value");
        assertEq(tick, LIVE_TICK, "canary: slot0 tick is not the pinned value");
        assertEq(lpFee, 10_000, "canary: slot0 lpFee is not the pinned value");
    }
}
