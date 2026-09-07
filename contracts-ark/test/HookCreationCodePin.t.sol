// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";

import {ArgusV4TaxHook} from "../src/ArgusV4TaxHook.sol";

/// @title HookCreationCodePinTest
/// @notice One assertion: `keccak256(type(ArgusV4TaxHook).creationCode)` is the
///         hash written down in `DEPLOYED.md`.
///
/// @dev 🔴 THIS TEST EXISTS BECAUSE THE THING IT GUARDS HAS ALREADY GONE WRONG
///      ONCE, SILENTLY, AND WAS FOUND BY ACCIDENT.
///
///      `ArgusV4HookedPortal._deployHook` CREATE2s the hook from
///      `type(ArgusV4TaxHook).creationCode`. The hook's address is therefore a
///      function of that bytecode, and a caller mines their `hookSalt` off chain
///      against `hookInitCodeHash(splitter, taxBps, taxBps)`, which contains it. So when
///      the creation code moves, EVERY hook address that EVERY set of launch
///      inputs produces moves with it.
///
///      🔴 THE PINNED VALUE NO LONGER DESCRIBES ANYTHING THAT IS DEPLOYED, AND
///      THAT IS THE NORMAL STATE BETWEEN DEPLOYS. It describes the SOURCE, which
///      is what the next Portal will splice. The live hook - the one behind
///      `0x7A17Ab01`, which has `JOAN` on it - is `0xbe285d66…` at 5,331 bytes,
///      and `DEPLOYED.md` keeps that block untouched precisely so the record of
///      what is on chain is not overwritten by the record of what is next.
///
///      When the anti-snipe window was added to the hook, the creation code went
///      from 4,019 bytes to 4,417 and the hash from `0xeae11c89...`. Routing the
///      opening tax to the treasury rather than into the splitter's four buckets,
///      which is `AUDIT_TAX_HOOK_ANTISNIPE.md` F-1, then took it to 4,899 and the
///      hash through `0xb2af4463...` to the value below. That second move added a
///      constructor argument, so it also moved `hookInitCodeHash` for every
///      `(splitter, taxBps)` pair a miner could ask about.
///      Nothing failed to compile, no test in `src/` noticed, and
///      the provenance block in `DEPLOYED.md` and the mining fixture in
///      `test/fixtures/hook-salt-miner.json` were both left describing a hook
///      that no longer existed. A creator mining against the stale hash gets
///      addresses that never launch, and pays for the mining first.
///
///      ------------------------------------------------------------------
///      WHY THIS IS A `test/` TEST AND NOT A `test/fork/` ONE
///      ------------------------------------------------------------------
///      `test/fork/HookSaltMinerCrossCheck.t.sol`'s `test_A` already catches the
///      stale FIXTURE, by asserting it against a live Portal. That is a better
///      check than this one in every respect but the one that matters here: it
///      is a fork test, `HOOK_SALT_MINING.md` §4.1 records that `make verify`
///      does not run fork tests, and it needs an RPC. Someone who edits the hook
///      and runs `make verify` gets green.
///
///      This runs with no RPC and no fork, so it goes red in the cheapest thing
///      anybody runs, and it guards the TRIGGER - the hook's bytecode moved -
///      rather than the symptom.
///
///      ------------------------------------------------------------------
///      🔴 A CORRECTION TO `test_F3`, WHICH DECIDED AGAINST EXACTLY THIS TEST
///      ------------------------------------------------------------------
///      `test_F3_threeIndependentSourcesAgreeOnTheHookCreationCode` says:
///
///        "NOT COMPARED AGAINST A CHECKED-IN CONSTANT, DELIBERATELY. Creation
///         code carries the CBOR metadata trailer, which hashes every source in
///         the compilation unit - so a hardcoded hash would go red on any edit
///         to `ArgusV4TaxHook.sol` or anything it imports, INCLUDING EDITS THAT
///         CHANGE NOTHING ABOUT THE DEPLOYMENT."
///
///      The mechanism is right and the conclusion is wrong, on the last clause.
///      `foundry.toml` sets no `bytecode_hash`, so the default `ipfs` trailer is
///      present and a comment-only edit to the hook DOES change the creation
///      code. It therefore DOES change the deployment: the hook lands at a
///      different address, and every salt mined before the edit is dead. There
///      is no such thing as an edit to this contract that moves the creation code
///      and changes nothing about the deployment.
///
///      So a red here is never a false positive. It is the one signal that says
///      "the hook moved, and two written-down artifacts are now describing the
///      old one".
///
///      The three F-tests are not made redundant by this and were not wrong to
///      exist: they check three independently produced copies of the creation
///      code against EACH OTHER, which catches a stale build artifact. All three
///      move together when the hook changes, which is the gap this fills.
///
///      ------------------------------------------------------------------
///      WHAT TO DO WHEN THIS GOES RED
///      ------------------------------------------------------------------
///      It is not a bug and the fix is not to update this constant on its own.
///      Three things move together and all three belong in one commit:
///
///        1. this constant,
///        2. the provenance block in `DEPLOYED.md` (the hash AND the byte count),
///        3. `test/fixtures/hook-salt-miner.json`, regenerated by running
///           `node tools/hook-salt-miner/prove-hook-salt-miner.mjs`, which needs
///           `ARC_RPC_URL` and broadcasts nothing.
///
///      Updating 1 without 3 leaves the fixture stale and moves the failure back
///      into the fork suite where it started.
contract HookCreationCodePinTest is Test {
    /// @dev Measured on `integrate/hooked-deploy` with solc 0.8.24, evm_version
    ///      cancun, optimizer on at 200 runs. `test_F2` pins those settings
    ///      separately, so a red here at unchanged sources means the SOURCES
    ///      moved and a red there means the SETTINGS did.
    bytes32 internal constant PINNED = 0x20806181287d15cdaffed9d21305db8ee98fdcbfe3c8bb252884e912d3db85ae;

    /// @dev The byte count is pinned beside the hash because it is the half a
    ///      human can act on. A changed hash says only "something moved"; a
    ///      changed length says how much, and 4,019 to 4,417 was the anti-snipe.
    ///
    ///      🔴 THE LENGTH IS THE WEAKER HALF AND THIS TREE PROVED IT. Recording
    ///      the Pons distinction and the window's block-time decision was a
    ///      COMMENT-ONLY edit: the creation code stayed at 4,899 bytes to the
    ///      byte and the hash still moved, because the CBOR metadata trailer
    ///      hashes the sources. A pin on the length alone would have been green
    ///      while every mined salt was dead.
    uint256 internal constant PINNED_LENGTH = 6_078;

    function test_theHookCreationCodeIsTheOneWrittenDownInDeployedMd() public pure {
        bytes memory code = type(ArgusV4TaxHook).creationCode;

        assertEq(
            code.length,
            PINNED_LENGTH,
            "ArgusV4TaxHook's creation code changed length: every mined hook address has moved. See this file's header."
        );
        assertEq(
            keccak256(code),
            PINNED,
            "ArgusV4TaxHook's creation code hash is not the one in DEPLOYED.md: every mined hook address has moved, and test/fixtures/hook-salt-miner.json is stale. See this file's header."
        );
    }
}
