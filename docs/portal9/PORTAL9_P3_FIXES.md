# Portal 9: P3 fixes (spec v2.14) and via-IR-proof P2/P3 tests

- **Date:** 2026-10-02
- **Spec:** `docs/portal9/ARGUS_PORTAL9_PRD_FINAL_v2.14_2026-10-02.md` (v2.14, 178,589 bytes, SHA-256 `193597330405c06f032e87586ce0999b0637d9dc2b02eb7d06a529fe24d34b8d`), copied `cmp`-identical from `~/Desktop/Agent Mac/outputs/`; v2.8–v2.13 kept. Read: §0.6 (P3 table first), R-CR-1, §6.10.
- **Run:** R11b (W2). Branch `portal9/p3-identity-claims` only, from `7c480519`.
- **Folder:** `~/Desktop/Agent Mac/argus-portal9-w2` only. `argus-portal9`, `argus-portal9-w3`, `contracts-ark/`, `portal8-baseline/` untouched. **`foundry.toml` unchanged in the repo** (`via_ir = false`); via-IR ran only in a scratch copy under `$TMPDIR` with `lib/` symlinked.
- **Hard rules:** no deploys, no broadcasts, no keys. RPC: only the existing P1a/P1b/P3 fork tests (read-only forks of Arc).

**Commits (local only, nothing pushed):**

| Commit | What |
|---|---|
| `6e4f399d` | Portal 9 docs: spec v2.14 — spec copy, README lines 3 and 6, REQUIREMENTS.md line 3 (exact text from the run prompt) |
| `d259d379` | Portal 9 P3 fixes (spec v2.14) — R-CR-1 `bind` refuses a migrated-away identity key; NatSpec + REQUIREMENTS notes for the §0.6 confirmations |
| (this commit) | Portal 9 P2/P3 tests: via-IR-proof — 114 block-context reads in `test/p2a`, `test/p2b`, `test/p3` moved to `vm.getBlockTimestamp()` / `vm.getChainId()`; four over-long comment lines from commit 2 rewrapped (§6); this report; README row |

## 1. Summary

- **Fix (Q-P3-3, R-CR-1 v2.14): done.** `ArgusV6CreatorRegistry.bind` refuses an IDENTITY config whose key has migrated away (`identityClaims.migratedTo(key) != 0`) with `IdentityMigrated(key)`. Refused for the old key and for an intermediate key of a chain; allowed for the final key and for never-migrated keys. Unit test (mock IdentityClaims) + integration test with the **real** IdentityClaims (chain `x:S → github:S → x:S+1`, then a real claim on the final key). **Mutants 5 / 5 killed.**
- **Confirmations (rest of §0.6 P3 table):** no code change needed; NatSpec and REQUIREMENTS notes now say what v2.14 confirms (claim-right migration, Safe-only `migrateTokens`, exactly-threshold signatures, empty signer set at deploy, provider id encoding, and Q-P3-4/8/9/10/11/12/13/14).
- **via-IR:** the full suite under via-IR (solc 0.8.26, cancun, 200 runs, `via_ir = true`) compiled with **no stack-too-deep** and failed **7 / 271** tests, every one a stale block-context read after `vm.warp` / `vm.chainId`. After the fix: **271 / 271 under via-IR and 271 / 271 under legacy.** No assertion weakened, no log-decoding helper needed splitting.
- **via-IR sizes / gas:** all three contracts shrink under via-IR (registry −1,641, desk −988, IdentityClaims −1,611 runtime bytes). Claim gas is within 0.6% of legacy; **50 tokens = 8,777,141 gas under via-IR, ≤ 15M ceiling (Q-P3-10), margin 6,222,859.**
- **`make ci` green at every commit** (legacy): 269 (commit 1, docs only) → **271** (commit 2: +2 tests) → **271** (commit 3). `check-reqs`: index consistent with v2.14; 60 / 107 on-chain MUSTs cited (unchanged).
- **3 questions** (§8).

## 2. The fix (R-CR-1 v2.14, Q-P3-3)

`src/ArgusV6CreatorRegistry.sol`, in `bind`, after `_setConfig` validated the config (provider allowlisted, subject ≠ 0) and before anything else is written:

```solidity
if (config.mode == PayoutMode.IDENTITY) {
    bytes32 key = identityKeyOf(token);
    if (IArgusV6IdentityClaims(identityClaims).migratedTo(key) != bytes32(0)) revert IdentityMigrated(key);
}
```

- New error in the registry: `error IdentityMigrated(bytes32 key);` (the name the spec gives). No clash: the registry does not inherit `IArgusV6IdentityClaims`, whose `IdentityMigrated` is an event.
- `migratedTo(key)` is non-zero for the old key **and** every intermediate key of a chain (each hop writes `migratedTo[old] = new`, and `migrateIdentity` refuses a key already migrated away), and zero only for the final key. So a single read implements "has migrated away"; no chain walk is needed.
- The key is the one the registry stores (`identityKeyOf(token)` = `keccak256(abi.encode("argus.v6.identity", provider, subject))`), identical to `IdentityClaims.identityKey` (R-ID-1, Q-P2A-3).
- A refused `bind` reverts the whole call: the token stays unbound (`escrowOf == 0`, `lastActive == 0`), asserted in both tests; the Portal's launch reverts with it (the Portal is unchanged, as v2.14 says).
- **Scope: `bind` only, as the spec words it.** `reassignIdentity` also goes through `_setConfig`, but its only caller, `IdentityClaims.reassign`, already refuses a migrated-away target (`IdentityMigratedAway`, P3). I did not duplicate the check there: with the real IdentityClaims it would be unreachable, so no test could kill a mutant of it (see Q-R11b-1).

**Tests (2 new):**

| Test | File | What it proves |
|---|---|---|
| `test_R_CR_1_bindRefusesMigratedIdentity` | `test/p2a/ArgusV6CreatorRegistry.t.sol` | mock `migratedTo(x:42) = github:42`: `bind(x:42)` reverts `IdentityMigrated(key(x,42))` and leaves the token unbound; the same token then binds `github:42`; `x:43` (another subject) binds; WALLET and SPLIT launches unaffected |
| `test_int_R_CR_1_bindRefusesMigratedKey` | `test/p3/ArgusV6IdentityClaimsIntegration.t.sol` | **real** IdentityClaims, chain `x:S → github:S → x:S+1`: old key refused, intermediate key refused (each naming its own key), launch not recorded; final key binds; a never-migrated key (`github:S+2`) binds; a real 2-of-3 claim by the final key pays 140e6 and sets `claimedFrom` |

Test-support edit: `MockIdentityP2a` (`test/p2a/mocks/P2aMocks.sol`) gains `migratedTo` and `setMigratedTo` (the registry now reads it at every IDENTITY bind; the P2b suites use the same mock).

**Mutants (bind change), each run against every P2/P3 suite (`--match-path "test/p[23]*/*"`), backed up and restored `cmp`-identical:**

| # | Mutation | Result |
|---|---|---|
| M1 | remove the `migratedTo` check | killed (both new tests) |
| M2 | `!= bytes32(0)` → `== bytes32(0)` (refuse never-migrated keys) | killed (47 tests, every identity launch incl. `setUp`s) |
| M3 | guard on `PayoutMode.SPLIT` instead of `IDENTITY` | killed (both new tests) |
| M4 | revert names `migratedTo(key)` instead of `key` | killed (both new tests, error-argument mismatch) |
| M5 | check `migratedTo(migratedTo(key))` (refuse only keys two hops from the end) | killed (both new tests) |

**5 / 5 killed.**

## 3. Confirmations (§0.6 P3 table): what changed in NatSpec / REQUIREMENTS

No behaviour change; each was already built as confirmed. Text only:

| Q | Confirmed | Where it is now stated |
|---|---|---|
| Q-P3-1 | carry moves by claim right, no escrow entry, incl. tokens CTO'd away | `ArgusV6IdentityClaims` header (MIGRATE: "accepted as built", replaces "see the P3 report … this run may not make"); `IArgusV6IdentityClaims.migrateIdentity` NatSpec (was "Remaps every token bound to the old key", which described the pre-P3 reading); REQUIREMENTS R-ID-8 |
| Q-P3-2 | `migrateTokens` Safe-only, and why | IdentityClaims header + `migrateTokens` NatSpec; interface `migrateTokens`; REQUIREMENTS R-ID-8 |
| Q-P3-3 | (the fix above) | registry `bind` NatSpec + error; `IArgusV6CreatorRegistry.bind`; `IArgusV6IdentityClaims.migratedTo`; IdentityClaims header; REQUIREMENTS R-CR-1, R-ID-8 |
| Q-P3-4 | `claimedFrom` only by the current identity | REQUIREMENTS R-ID-4, R-ID-7 (NatSpec at `_payAll` already said so) |
| Q-P3-5 | exactly `threshold` signatures, more refused | IdentityClaims header; interface `WrongSignatureCount`; REQUIREMENTS R-ID-3 |
| Q-P3-6 | signer set empty at deploy; Safe sets 3 / threshold 2 before launches unpause | IdentityClaims header (WIRING); REQUIREMENTS R-ID-3 |
| Q-P3-7 | provider id = ASCII name left-aligned in `bytes32`; app-scoped ids fit 32 bytes | IdentityClaims header (KEYS); REQUIREMENTS R-ID-1 |
| Q-P3-8 / 9 / 10 / 11 / 12 / 13 / 14 | as built | REQUIREMENTS R-ID-9, R-CTO-2, R-ID-4 (incl. the ≤ 15M via-IR ceiling, measured in §5), R-ID-8, R-ID-10 |

## 4. via-IR test changes

**Method.** Scratch copy `$TMPDIR/r11b_viair/contracts-portal9` (rsync of the repo project minus `out/`, `cache/`, `lib/`; `lib` symlinked to the repo's; `docs/portal9` copied beside it), `via_ir = true` the only difference (`diff` of `foundry.toml`: line 31). Full `forge test` under via-IR before and after the fix; the repo's `test/` and `src/` re-synced into the scratch copy and `diff -r` identical before the second run.

**Before (via-IR):** builds (no stack-too-deep), **264 passed, 7 failed**:

| Test | File | Failure | Cause |
|---|---|---|---|
| `test_R_CTO_4_lapse` | `test/p2b/ArgusV6TakeoverDesk.t.sol` | arithmetic underflow | `t0 = block.timestamp` read stale after an earlier `vm.warp` |
| `test_int_R_CTO_4_fullCto` | `test/p2b/ArgusV6TakeoverDeskIntegration.t.sol` | arithmetic underflow | stale `block.timestamp` in `vm.warp(block.timestamp + 3 days)` and `claimedAt` |
| `test_int_R_CTO_4_payoutChangeBlocks` | same | arithmetic underflow | stale `changedAt` / `approvedAt` |
| `test_int_R_CTO_4_keeperAndOldPartiesNeverBlock` | same | `1800259200 != 1800172800` | stale `wonAt` |
| `test_R_ID_3_crossChainAndCrossContractReplay` | `test/p3/ArgusV6IdentityClaims.t.sol` | `BadSignature(0)` | `chain = block.chainid` read after `vm.chainId` |
| `test_int_R_ID_4_identityClaimBlocksCto` | `test/p3/ArgusV6IdentityClaimsIntegration.t.sol` | expected revert did not happen | stale `t0` |
| `test_int_carryConservationAcrossFlows` | same | `ClaimExpired(1800003600)` | `P3Base._claimStruct` expiry from a stale `block.timestamp` |

**Change.** Every read of `block.timestamp` / `block.number` / `block.chainid` in test code under `test/p2a`, `test/p2b`, `test/p3` (114 sites in 12 files: 112 × `block.timestamp` → `vm.getBlockTimestamp()`, 2 × `block.chainid` → `vm.getChainId()`, 0 × `block.number`), not only the 7 failing tests. Reason: a read that happens to pass under via-IR today is one optimizer decision away from going stale, and the cheatcodes return the same value as the opcode under the legacy pipeline, so the change is behaviour-neutral there. Every site is inside a `Test`-derived contract (test contracts, the P2a/P2b/P3 handlers, `P3Base`, the P3 fork test). `test/p0`, `test/p1a`, `test/p1b`, `test/arc` (W1's) untouched; they pass under via-IR as they are.

- **No assertion weakened:** every changed line keeps its operator, operands and message; only the source of "now" changed. Two assertions that went past 120 characters are wrapped over several lines (the bare `assertEq(` / `);` / argument lines below). The list also shows the two commit-2 test comments rewrapped in this commit (L224–225 of the registry test, L89–90 of the integration test).
- **No log-decoding helper hit stack-too-deep** (the via-IR build of the whole tree, tests included, succeeded first time), so none was split.

**Proof the change is what fixes it (via-IR, scratch copy, each mutant restored, test tree `diff -r` identical afterwards):**

| # | Revert to `block.*` (via-IR) | Result |
|---|---|---|
| R1 | `ArgusV6IdentityClaims.t.sol` L312 `vm.getChainId()` | `test_R_ID_3_crossChainAndCrossContractReplay` fails again (`BadSignature(0)`) |
| R2 | `ArgusV6TakeoverDesk.t.sol` L518 `t0` | `test_R_CTO_4_lapse` fails again (underflow) |
| R3b | `P3Base.sol` L193 claim expiry | `test_int_carryConservationAcrossFlows` fails again (`ClaimExpired`) |
| R5 | `ArgusV6TakeoverDeskIntegration.t.sol` L244 `wonAt` | `test_int_R_CTO_4_keeperAndOldPartiesNeverBlock` fails again |
| R6 | `ArgusV6IdentityClaimsIntegration.t.sol` L30 `t0` | `test_int_R_ID_4_identityClaimBlocksCto` fails again |
| R7 | `ArgusV6TakeoverDeskIntegration.t.sol` L201 `changedAt` | `test_int_R_CTO_4_payoutChangeBlocks` fails again (`TooEarly(3)`) |
| R4 / R4b | `fullCto` L46 alone / L27 alone | **still pass** — each site alone is not enough |
| R4c | `fullCto` L27 **and** L46 together | fails again (underflow) |
| R3 | `P3Base.sol` L240 (`_cto` warp) alone | still passes (no failing test depended on it alone) |

**Assertions still bite (via-IR):**

| # | Perturbation | Result |
|---|---|---|
| A1 | `ArgusV6IdentityClaimsIntegration.t.sol` L67: `lastActive == now + 1` | fails (`1800000000 != 1800000001`) |
| A2 | `ArgusV6IdentityClaims.t.sol` L312: `chain = getChainId() - 1` | fails (the replay is no longer refused) |
| A3 | `ArgusV6TakeoverDeskIntegration.t.sol` L46: `claimedAt = now - 1` | fails (`PayeeStillActive`) |

**After:** **271 / 271 under via-IR**; **271 / 271 under legacy** (`make ci`).

**Every changed line** (`git diff -U0` against commit 2, post-change line numbers; 124 added lines, 114 of them the replaced reads):

**`test/p2a/ArgusV6CreatorRegistry.t.sol`**

- L224: `///         the refusal leaves the token unbound. The migration target, another subject and non-identity configs`
- L225: `///         bind.`
- L256: `vm.warp(vm.getBlockTimestamp() + 1 days);`
- L258: `assertEq(registry.lastActive(address(b.token)), vm.getBlockTimestamp());`
- L259: `vm.warp(vm.getBlockTimestamp() + 1 days);`
- L261: `assertEq(registry.lastActive(address(a.token)), vm.getBlockTimestamp());`
- L302: `vm.warp(vm.getBlockTimestamp() + 2 days);`
- L333: `assertEq(registry.lastActive(t), vm.getBlockTimestamp(), "CTO-B: fresh window");`
- L389: `vm.warp(vm.getBlockTimestamp() + 5 days);`
- L452: `assertEq(exp, vm.getBlockTimestamp() + 7 days);`
- L477: `vm.warp(vm.getBlockTimestamp() + 6 days);`
- L484: `assertEq(registry.lastActive(t), vm.getBlockTimestamp(), "CTO-B");`
- L500: `vm.warp(vm.getBlockTimestamp() + 7 days); // last valid second`
- L504: `vm.warp(vm.getBlockTimestamp() + 1);`
- L559: `vm.warp(vm.getBlockTimestamp() + 4 days);`
- L584: `assertEq(registry.lastActive(t), vm.getBlockTimestamp());`
- L614: `vm.warp(vm.getBlockTimestamp() + 1 days);`
- L630: `assertEq(registry.lastActive(t), vm.getBlockTimestamp(), "the new payee starts fresh");`
- L652: `vm.warp(vm.getBlockTimestamp() + 2 days);`
- L664: `assertEq(la, vm.getBlockTimestamp() - 2 days, "the window is still running from bind");`
- L672: `assertEq(`
- L673: `registry.lastActive(t),`
- L674: `uint64(vm.getBlockTimestamp()),`
- L675: `"v2.12 R-CR-7 (Q-P2A-1): migrate restarts the window"`
- L676: `);`
- L689: `vm.warp(vm.getBlockTimestamp() + 1 days);`
- L707: `assertEq(registry.lastActive(t), vm.getBlockTimestamp());`
- L733: `vm.warp(vm.getBlockTimestamp() + 1 days);`
- L734: `uint256 dl = vm.getBlockTimestamp() + 1 hours;`
- L751: `assertEq(registry.lastActive(t), vm.getBlockTimestamp());`
- L764: `bytes memory stale = _sigFor(pk, t, 0, payee, vm.getBlockTimestamp() + 1, 1);`
- L766: `registry.heartbeatBySig(t, 0, vm.getBlockTimestamp() + 1, stale);`
- L780: `vm.warp(vm.getBlockTimestamp() + 2 days);`
- L781: `uint256 dl = vm.getBlockTimestamp() + 1;`
- L788: `assertEq(registry.lastActive(t), vm.getBlockTimestamp(), "an ERC-1271 contract payee that can only sign");`
- L802: `vm.warp(vm.getBlockTimestamp() + 1);`
- L805: `assertEq(registry.lastActive(address(a.token)), vm.getBlockTimestamp());`
- L812: `vm.warp(vm.getBlockTimestamp() + 1 days);`
- L817: `assertEq(registry.lastActive(t), vm.getBlockTimestamp() - 1 days);`
- L821: `assertEq(registry.lastActive(t), vm.getBlockTimestamp());`
- L825: `vm.warp(vm.getBlockTimestamp() + 1 days);`

**`test/p2a/ArgusV6CreatorRegistryEscrow.t.sol`**

- L102: `vm.warp(vm.getBlockTimestamp() + 1 days);`
- L107: `vm.warp(vm.getBlockTimestamp() + 1 days);`
- L110: `assertEq(registry.lastActive(t), vm.getBlockTimestamp(), "a zero self-claim by the current payee counts");`
- L112: `vm.warp(vm.getBlockTimestamp() + 1 days);`
- L115: `assertEq(`
- L116: `registry.lastActive(t), vm.getBlockTimestamp(), "a claim by the creator of record (not a payee) counts"`
- L117: `);`
- L123: `assertEq(tCto, vm.getBlockTimestamp(), "CTO restarts the window");`
- L125: `vm.warp(vm.getBlockTimestamp() + 1 days);`
- L134: `assertEq(registry.lastActive(t), vm.getBlockTimestamp(), "the winner's claim counts");`
- L144: `vm.warp(vm.getBlockTimestamp() + 2 days);`
- L150: `assertEq(registry.lastActive(t), vm.getBlockTimestamp());`
- L161: `vm.warp(vm.getBlockTimestamp() + 1 days);`

**`test/p2a/ArgusV6CreatorRegistryInvariant.t.sol`**

- L67: `return uint64(vm.getBlockTimestamp());`
- L81: `vm.warp(vm.getBlockTimestamp() + bound(dt, 1, 2 days));`
- L296: `return uint64(vm.getBlockTimestamp());`
- L314: `vm.warp(vm.getBlockTimestamp() + bound(dt, 1, 2 days));`

**`test/p2b/ArgusV6TakeoverDesk.t.sol`**

- L272: `vm.warp(vm.getBlockTimestamp() + 3 days);`
- L308: `assertEq(a.appliedAt, vm.getBlockTimestamp());`
- L357: `vm.warp(vm.getBlockTimestamp() + 3 days);`
- L373: `vm.warp(vm.getBlockTimestamp() + 3 days);`
- L407: `vm.warp(vm.getBlockTimestamp() + 14 days);`
- L425: `vm.warp(vm.getBlockTimestamp() + 3 days);`
- L446: `assertEq(registry.lastActive(t), vm.getBlockTimestamp(), "CTO-B: the winner starts fresh");`
- L477: `vm.warp(vm.getBlockTimestamp() + 3 days);`
- L503: `uint256 t0 = vm.getBlockTimestamp();`
- L518: `uint256 t0 = vm.getBlockTimestamp();`
- L534: `vm.warp(vm.getBlockTimestamp() + 13 days);`
- L537: `vm.warp(vm.getBlockTimestamp() + 1 days); // Alice's application lapses (not expired: still pending)`
- L610: `vm.warp(vm.getBlockTimestamp() + 15 days); // lapsed ones are rejected too`
- L634: `uint256 t0 = vm.getBlockTimestamp();`
- L697: `vm.warp(vm.getBlockTimestamp() + 3 days);`
- L777: `vm.warp(vm.getBlockTimestamp() + 14 days);`
- L797: `vm.warp(vm.getBlockTimestamp() + 3 days);`
- L806: `vm.warp(vm.getBlockTimestamp() + 3 days);`
- L850: `vm.warp(vm.getBlockTimestamp() + 3 days);`
- L883: `vm.warp(vm.getBlockTimestamp() + 14 days);`

**`test/p2b/ArgusV6TakeoverDeskIntegration.t.sol`**

- L27: `vm.warp(vm.getBlockTimestamp() + 3 days);`
- L46: `uint256 claimedAt = vm.getBlockTimestamp();`
- L65: `vm.warp(vm.getBlockTimestamp() + 3 days);`
- L70: `vm.warp(vm.getBlockTimestamp() + 1 days);`
- L152: `uint256 deadline = vm.getBlockTimestamp() + 1 hours;`
- L198: `vm.warp(vm.getBlockTimestamp() + 3 days);`
- L201: `uint256 changedAt = vm.getBlockTimestamp();`
- L217: `uint256 approvedAt = vm.getBlockTimestamp();`
- L238: `vm.warp(vm.getBlockTimestamp() + 2 days);`
- L242: `vm.warp(vm.getBlockTimestamp() + 1 days);`
- L244: `uint256 wonAt = vm.getBlockTimestamp();`
- L267: `vm.warp(vm.getBlockTimestamp() + 3 days);`
- L287: `vm.warp(vm.getBlockTimestamp() + 14 days);`
- L309: `vm.warp(vm.getBlockTimestamp() + 3 days);`
- L314: `vm.warp(vm.getBlockTimestamp() + 1 days);`

**`test/p2b/ArgusV6TakeoverDeskInvariant.t.sol`**

- L152: `uint256 nowTs = vm.getBlockTimestamp();`
- L185: `uint256 nowTs = vm.getBlockTimestamp();`
- L214: `uint256 nowTs = vm.getBlockTimestamp();`
- L278: `vm.warp(vm.getBlockTimestamp() + bound(dt, 1 hours, 4 days));`

**`test/p3/ArgusV6IdentityClaims.t.sol`**

- L292: `c.expiry = vm.getBlockTimestamp() + 100;`
- L312: `uint256 chain = vm.getChainId();`
- L393: `vm.warp(vm.getBlockTimestamp() + 1 days);`
- L412: `assertEq(registry.lastActive(t[0]), vm.getBlockTimestamp(), "identity activity (R-CR-7)");`
- L413: `assertEq(registry.lastActive(t[1]), vm.getBlockTimestamp());`
- L415: `vm.warp(vm.getBlockTimestamp() + 1);`
- L418: `assertEq(registry.lastActive(t[0]), vm.getBlockTimestamp());`
- L487: `vm.warp(vm.getBlockTimestamp() + 1 days);`
- L543: `vm.warp(vm.getBlockTimestamp() + 1 days);`
- L666: `vm.warp(vm.getBlockTimestamp() + 1 days);`
- L673: `assertEq(registry.lastActive(t[2]), vm.getBlockTimestamp());`
- L686: `vm.warp(vm.getBlockTimestamp() + 1 days);`
- L689: `assertEq(registry.lastActive(address(l.token)), vm.getBlockTimestamp());`

**`test/p3/ArgusV6IdentityClaimsGas.t.sol`**

- L18: `vm.warp(vm.getBlockTimestamp() + 1 days);`

**`test/p3/ArgusV6IdentityClaimsIntegration.t.sol`**

- L30: `uint256 t0 = vm.getBlockTimestamp();`
- L67: `assertEq(registry.lastActive(address(b.token)), vm.getBlockTimestamp());`
- L79: `vm.warp(vm.getBlockTimestamp() + 1 hours);`
- L89: `` ///         launch to the old key or to the intermediate key is refused (`IdentityMigrated(key)`); the final key ``
- L90: `///         and a never-migrated key bind, and the final key claims there.`

**`test/p3/ArgusV6IdentityClaimsInvariant.t.sol`**

- L115: `c.expiry = vm.getBlockTimestamp();`
- L209: `vm.warp(vm.getBlockTimestamp() + 3 days);`
- L231: `vm.warp(vm.getBlockTimestamp() + bound(dt, 1, 2 days));`

**`test/p3/P3Base.sol`**

- L193: `c.expiry = vm.getBlockTimestamp() + 1 hours;`
- L240: `vm.warp(vm.getBlockTimestamp() + 3 days);`

**`test/p3/fork/ArgusV6P3Fork.t.sol`**

- L51: `assertEq(vm.getChainId(), 5042);`
- L137: `c.expiry = vm.getBlockTimestamp() + 600;`
- L161: `assertEq(registry.lastActive(tokens[i]), vm.getBlockTimestamp());`

## 5. via-IR sizes and claim gas (scratch copy; legacy from the repo at commit 2, same `src/`)

| Contract | Runtime legacy | Runtime via-IR | Δ | Initcode legacy | Initcode via-IR | via-IR margin to 24,000 |
|---|---:|---:|---:|---:|---:|---:|
| `ArgusV6CreatorRegistry` | 13,525 | 11,884 | −1,641 | 14,686 | 13,155 | 12,116 |
| `ArgusV6TakeoverDesk` | 10,631 | 9,643 | −988 | 11,278 | 10,265 | 14,357 |
| `ArgusV6IdentityClaims` | 13,662 | 12,051 | −1,611 | 15,113 | 13,768 | 11,949 |

Bytes, from `forge build --sizes --json`. Largest runtime in the via-IR tree: v4-core's `PoolManager` (17,151, a test dependency).

| `claim` (relayed, 2-of-3, every escrow holding only 6909 claims) | Legacy | via-IR | Δ |
|---|---:|---:|---:|
| 1 token | 242,993 | 243,380 | +387 |
| 10 tokens | 1,774,693 | 1,781,973 | +7,280 |
| 50 tokens | 8,730,401 | 8,777,141 | +46,740 (+0.54%) |

- **Q-P3-10 ceiling: 50 tokens ≤ 15M under via-IR — met, 8,777,141 (margin 6,222,859; 29.3% of Arc's 30M block gas limit).** Measured by `test/p3/ArgusV6IdentityClaimsGas.t.sol` (`gasleft()` around `ic.claim`), whose `assertLt(g, 15_000_000)` guard already holds under both pipelines.
- The legacy figures here are 2,000 gas below the P3 report's (244,993 / 1,776,693 / 8,732,401) in all three rows: same test, same `claim` code path, measured today on this branch. I did not chase the constant 2,000 (the `bind` change runs at launch, not in `claim`); the P3 report's numbers should be read as superseded by these.

## 6. Shared-file edits (line by line)

`foundry.toml`: **unchanged.** No edit to the Portal, factories, hook, token, escrow, locker, QuoteRegistry, LineControl, FeeRouter, lane executor or their interfaces.

**`src/ArgusV6CreatorRegistry.sol`** (commit 2):
- after `error ZeroSubject();`: +2 lines — NatSpec + `error IdentityMigrated(bytes32 key);`
- `bind` NatSpec: +3 lines (v2.14 Q-P3-3 sentence)
- `bind` body after `_setConfig(token, config);`: +4 lines (the check in §2)

**`src/ArgusV6IdentityClaims.sol`** (comments only; net against `7c480519`):
- header KEYS: +2 lines after the allowlist line (provider id encoding, Q-P3-7)
- header CLAIMS: 2 lines reworded into 3 ("exactly `threshold` … (more are refused, v2.14 Q-P3-5)"; commit 3 rewrapped the over-long second line)
- header MIGRATE: its last 2 lines replaced by 5 (Q-P3-1 accepted, Q-P3-2 reason, Q-P3-3 pointer)
- header WIRING: last line replaced by 3 (Q-P3-6)
- `migrateTokens` NatSpec: 2 lines reworded into 3 ("Safe-only (v2.14, Q-P3-2)"; commit 3 rewrapped)

**`src/interfaces/IArgusV6CreatorRegistry.sol`** (commit 2, comments only): `bind` NatSpec, 1 line replaced by 2 (Q-P3-3).

**`src/interfaces/IArgusV6IdentityClaims.sol`** (commit 2, comments only):
- `migrateIdentity` NatSpec: 2 lines replaced by 3 (claim-right migration, Q-P3-1)
- `migrateTokens` NatSpec: 1 line replaced by 2 ("(v2.14, Q-P3-2)")
- `migratedTo`: +2 NatSpec lines (Q-P3-3)
- `WrongSignatureCount`: +1 NatSpec line (Q-P3-5)

**Tests** (commit 2): `test/p2a/mocks/P2aMocks.sol` +6 (`migratedTo`, `setMigratedTo`); `test/p2a/ArgusV6CreatorRegistry.t.sol` +17 (one test); `test/p3/ArgusV6IdentityClaimsIntegration.t.sol` +29 (one test, one import). Commit 3: §4's list (114 sites in 12 files, plus the assertion wraps and the two rewrapped test comments).

**Docs:** `docs/portal9/README.md` lines 3 and 6 (commit 1, exact prompt text) and one row in "Other files" (commit 3); `docs/portal9/REQUIREMENTS.md` line 3 (commit 1, exact prompt text) and the **notes column only** of R-CR-1, R-ID-1, R-ID-3, R-ID-4, R-ID-7, R-ID-8, R-ID-9, R-ID-10, R-CTO-2 (commit 2, text appended, nothing removed); new spec file and this report.

## 7. Not done / for the record

- `forge fmt --check` reports pre-existing drift in files this run did not author (e.g. `src/ArgusV6Escrow.sol`, `ArgusV6CreatorRegistry.wire`, `ArgusV6IdentityClaims` constructor, `IArgusV6IdentityClaims.migrateIdentity`, several P2a tests). Not a `make ci` gate; not reformatted, to keep the merge with `portal9/main` minimal. Every line added in this run is within 120 characters (checked on the net diff against `7c480519`; four comment lines from commit 2 that were not are rewrapped in commit 3).
- Nothing deleted. Scratch files (via-IR copy, logs, mutant outputs) are under `$TMPDIR/r11b_*` only; nothing to remove from the repo.

## 8. Questions

- **Q-R11b-1 (R-CR-1 scope).** The v2.14 text puts the migrated-key refusal on `bind`. `reassignIdentity` (registry) does not repeat it, because `IdentityClaims.reassign` refuses a migrated target first (`IdentityMigratedAway`) and is the only caller. Built as the spec words it (bind only). Should the registry also refuse in `reassignIdentity` as defence in depth? It would be unreachable through the real IdentityClaims, so no test could kill a mutant of it.
- **Q-R11b-2 (error names).** The same condition now has two names: the registry's `IdentityMigrated(key)` (spec-given, at bind) and IdentityClaims' `IdentityMigratedAway(key)` (P3, at claim / reassign / migrate). Keep both (spec text as written), or rename one at a later fix so front ends decode one error?
- **Q-R11b-3 (via-IR scope).** I converted every block-context read in `test/p2a`, `test/p2b`, `test/p3` (114), not only the 7 failing tests, so these suites do not depend on what the optimizer happens to cache. `test/p0`, `test/p1a`, `test/p1b`, `test/arc` (W1's phases) still read `block.*` directly and pass under via-IR today. Leave them to W1, or should each window convert its own phases the same way?
