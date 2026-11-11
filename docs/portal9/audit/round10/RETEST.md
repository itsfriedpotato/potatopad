# Portal 9 · round 10 · the pinned owner Safe, and its scoped re-test

Run 2026-11-10 and 2026-11-11 on Linux (WSL Ubuntu, the round 9 box), for the owner's ruling of 2026-11-09: Portal 9's
owner Safe is the existing 2-of-3 ops Safe `0xf5A088fd51f93f798AD3f11e13B737DeD990eeEB`, used as it is, `buybackWallet` among its
owners (agreed by M (Slabz) on 2026-11-10, as relayed by the owner).
Branch `fix/opsafe-0xf5a0` off `arc-chain` `3446ec12`. Evidence only: this re-test signed, tagged and deployed nothing, and
nothing reached a network but read-only calls to the official host `https://rpc.mainnet.arc.io`.

**The tag.** The owner cut it on 2026-11-11: `arc-chain` fast-forwarded to `876ddd2f`, and the annotated tag
`portal9-audit-2026-11-11` points at that commit (read in the local repository: an annotated tag, commit `876ddd2f`;
this re-test did not make it). The remote-tracking `arc-chain` read `36296abe` when this was written: `876ddd2f` plus
this record's first commit, which changes this file only.

**Verdict: green on `make ci` and the round 10 suites, at `876ddd2f`.** That is the line's CI gate (Python tests
included), `R10PinnedSafeFork` on the official host and `R10SafePin`. Two other fork tests are red at the tag (F3):
test assertions that the committed config is unfilled, not fixed. By the owner's decision of 2026-11-11 the Python
mutants, every forge mutant group and the F3 fix were NOT run before the tag; the fork suites ran once, with those two
failures, and not again.

## 1. The Safe, read on Arc (2026-11-10, read-only)

| Fact | Value |
|---|---|
| Proxy | canonical v1.4.1 SafeProxy runtime (code hash `0xd7d408eb…fb4c`), `VERSION()` 1.4.1 |
| Singleton (slot 0) | SafeL2 v1.4.1 `0x29fcB43b46531BcA003ddC8FCB67FFE91900C762` (canonical code hash) |
| Owners, threshold | `0x7d613c6316eDe9d257f3BF512777Cb4Ea4A6beE4` (= `buybackWallet`), `0x80e550d91e6b018C8618ac8bF16480859fC25C02`, `0x9d8E7171CEA1B2619859c526B01085FA45B444a7`; 2 |
| `nonce()` | 16 |
| Guard, module guard | empty, empty |
| Fallback handler | `0xfd0732Dc9E303f09fCEf3a7388Ad10A83459Ec99` (canonical v1.4.1 CompatibilityFallbackHandler, code hash `0x7c6007a5…42f9`) |
| Modules, in list order | `0xb4f1f596EBa7014634dE2CD2581175D46f28204b` (ArgusIdentityAttestModule, code hash `0xe1ae07d1fb3a3d4ebb776f9674618b11b85e384976365081dcbb5b010597888e`), then `0x09F375Ce35614bF91cA89541a3FebBDd4209d7Ca` (ArgusQuoteAdmissionModule, `0x455e0058c048dee69dba411c62ebe954139875f90cf06da3468b3ab28cd896bc`), then the sentinel |
| Creation | tx `0x78ded9455e79e2180483d654122df605167550985578f6a4e172284e3b3cbd17`, block 19,870,284: `safe_creation.verify_config` (unchanged) verifies it: `createProxyWithNonce` on the v1.4.1 factory, SafeToL2Setup, the same three owners and threshold 2, the canonical handler. The official host answered null for this transaction and its receipt once, then served it on five reads: a host flake that a deploy-day preflight or gate run would show as a creation refusal (re-run it; never loosen) |

## 2. What the tools refused, and what they do now

At `3446ec12`, with this Safe in the config, the tools refused it in these places. Each now reads the config's
`safePin` (section 3). Line numbers: before at `3446ec12`, after at this branch.

| # | Where (before → after) | Refused | Now |
|---|---|---|---|
| 1 | `tools/deploy-config/preflight.py:340` → `:353` (`signer_set_problems`, offline) | `buybackWallet` in `addresses.safeOwners`: "an operational key" (§5.1, IA-R3c) | exempt only when the pin applies and lists it (`safe_pin.buyback_owner_exempt`, `:295`) |
| 2 | `preflight.py:530` → `:555-558` (live) | `buybackWallet` a Safe owner on chain (PH-6) | exempt only when the pin is honoured and every pinned fact holds live (`pin_live` empty) |
| 3 | `preflight.py:426`, `:545`, `:566` → `:440`, `:573`, `:596` | `nonce()` 16, not 0, before bundle 1 (gate check 15); `--safe-nonce` above 0 only with the extension approval (AF-110, AF-202) | the expected `nonce()` is the base (`expectedLiveNonce`); `--safe-nonce` defaults to it; above it needs the extension approval as before; below it is refused. Base 0 for every other Safe, messages unchanged |
| 4 | `contracts-portal9/script/Portal9DeployBase.sol:1172` → `:1345-1349` (check 3) | any module (IA3-005) | the pinned modules exactly, in list order, each with its code hash, page `n + 1`, the list ending at the sentinel; an EMPTY pin keeps the old check and message |
| 5 | `Portal9DeployBase.sol:1162` → `:1335` (check 12) | `buybackWallet` an owner (PH-6) | exempt only for `PINNED_OPS_SAFE` with an applying pin that lists it, and the live owners exactly the pin's (`_buybackOwnerExempt`) |
| 6 | `Portal9DeployBase.sol:1211` → `:1387` (check 14); `DeployPortal9Line.s.sol:37`, `DeployPortal9Portal.s.sol:58` | stages A and B expect `nonce()` 0 | stages A and B expect the base (`_expectedSafeNonceOf`, `DeployPortal9Line.s.sol:43`, `DeployPortal9Portal.s.sol:64`); `PORTAL9_SAFE_NONCE` stays absolute (base + k) |
| 7 | `CheckPortal9.s.sol:651` → `:662` (`CheckPortal9PreWire`) | pre-wire check's default 0 | the base when `PORTAL9_SAFE_NONCE` is unset |
| 8 | `CheckPortal9.s.sol:582` → `:587` (`_checkBaskets`) | "bundle 2 has run" at `n >= 2` | at `n >= base + 2` (`_bundle2Ran`) |
| 9 | `tools/portal9-deploy:1447` → `:1456` | `prewire` default 0 | the base (`safe_nonce_base`) |
| 10 | `tools/portal9-broadcast:313` | stage B's pre-wire default 0 | the base |
| 11 | `tools/portal9-broadcast:871` → `:874` | 12.5's fallback `nonce()` 11 | base + 11, from the step's own config |
| 12 | `tools/deploy-config/remeasure.py:260` → `:264` | (a loosening, not a refusal) the extension accepted any `nonce()` ≥ 1: the pinned Safe's own history would pass for bundle 1 | `nonce()` ≥ base + 1 |
| 13 | `tools/deploy-config/measure.py:1745` → `:1759` (`keep_inputs`) | (a loss) `measure.py --write`, runbook step 1's re-measure, would drop the pin | the pin is kept as the file holds it |

Unchanged, and passing for this Safe: v1.4.1 only (checks 6, 15; preflight), the proxy's own code (13), the
singleton's and handler's code hashes (10, 11), guard and module guard empty (4, 7), threshold ≥ 2 (2), the creation
transaction (`safe_creation.py`, the forge gate's I6), `verify_batch.py` (owners and threshold from the config,
`--nonce` explicit), the canary manifest's plan (relative to `--safe-nonce`), the keeper's driver (relative to the
manifest's `safeNonceAtBuild`; outside the audited paths).

## 3. The pin

`safePin`, top level of `docs/portal9/deploy/portal9-deploy-config.json` (outside `AUDITED_PATHS`; inside the
approved sha256): `safe`, `singleton`, `version`, `owners`, `threshold`, `fallbackHandler`, `modules`,
`moduleCodeHashes`, `expectedLiveNonce`, `reviewedThroughBlock`, plus `_comment` and `ruling`.

- **Scope.** A pin applies only when `safePin.safe` is `addresses.safe`; then it must be
  `PINNED_OPS_SAFE`, compiled into `arc_constants.py` and the generated `Portal9ArcConstants.sol`, or it is refused
  (`PIN_NOT_RULED`). A pin naming another Safe is inert: the config's Safe gets every fresh-Safe check. So the
  exemptions (modules, nonce base, `buybackWallet` as an owner) reach no other Safe, by config edit or otherwise.
- **Live, every fact.** Python (`safe_pin.live_problems`, in the live preflight): singleton, owners as a set with the
  same count, threshold, guard and module guard empty, handler, modules in order with code hashes, and no Safe log
  after `reviewedThroughBlock` other than an owner transaction (ExecutionSuccess / ExecutionFailure /
  SafeMultiSigTransaction), SafeReceived or ApproveHash: a module execution does not move `nonce()`, so this is what
  bounds the modules. Forge (`_requireSafe` → `_safePinProblem`, checks 3, 12, 14): the same facts but the log scan.
- **Nonce base.** The deploy's Safe transaction k (k = 0..14: bundle 1, bundle 2, `setSignerSet`, seven canaries,
  fund, claims, unpause, 12.11a, 12.11b) signs at `expectedLiveNonce` + k. With the pin at 16: bundle 1 at 16,
  `check --safe-nonce 19` at step 10, `bundle --safe-nonce 19` at 12.2, `nonce()` 31 after 12.11b.
- **No pin:** every decision is the fresh Safe's, as before (`N_SAFE_CHECKS` stays 16; the checker logs one more line
  only for an applying pin).

The committed pin holds today's values: both modules, `expectedLiveNonce` 16, `reviewedThroughBlock`
30,475,061.

## 4. Tests

Head `876ddd2f` (`d2e1c760` plus F2's two test files). Box: the round 9 box (7.9 GB RAM, swap 2 GB plus a 24 GB
swapfile), forge 1.7.1, Python 3 stdlib. Logs under `/root/opsafe-logs/` on that box.

| Step | Command | Result | Time | Log |
|---|---|---|---|---|
| Build | at `d2e1c760`: one `forge build <dir> -D warnings` per directory (`src script`, each `test/<dir>`, then all). At `876ddd2f`: `forge build test/ia -D warnings` (the two files F2 moved) | exit 0 each, no warning; `test/ia` peak RSS 7.2 GB | `test/ia` 871 s | `build-*.log`, `build2-*.log`; `build3-ia.log`, `build3-summary.txt` |
| The CI gate | `FOUNDRY_PROFILE=ci make -k ci`, offline (`ARC_RPC_URL` unset) | **exit 0, all targets pass**: build `-D warnings`; sizes; test 73 suites **724 / 724**, 0 skipped; `check-reqs --strict` PASS; audit-index; addon-build; pytests **658, 82, 6, 18, 17** (deploy-config, eventscan, p4b-crank-replay, check-reqs-tests, mutate); addon-lint; addon-test 11 suites **196 / 196** | 1,180 s | `ci3.txt` |
| `R10PinnedSafeFork` | `forge test --match-path 'test/*/fork/*' --threads 1`, `ARC_RPC_URL` the loopback `rpc_pacer.py`, upstream `https://rpc.mainnet.arc.io` (read-only) | **2 / 2**: `test_R10_theCommittedPinPassesAtTheReviewedBlock`, `test_R10_theGateOnTheRealOpsSafeAtTheReviewedBlock` | 56 s (the suite) | `fork2-all.txt`, `pacer2-all.log` |
| `R10SafePin` | `forge test --match-path test/ia/R10SafePin.t.sol --threads 1`, same pacer (the suite has no fork case; it is also in `make ci`) | **19 / 19** | 5 s | `fork2-all.txt` |

The pacer answered 146 requests, all 200, no internal retry: no host flake in this run, and no re-run. The null answer
for the Safe's creation transaction (section 1) did not recur.

The first `make ci` at `d2e1c760` (`ci2.txt`, exit 2 after 1,456 s) was red on two forge tests: F2. The machine
restarted after it; nothing from that run is counted above.

**Not run for this tag (owner's decision, 2026-11-11):** every Python mutant list under `tools/mutate/py-mutants/`
(`deploytools-r10.json` included), every forge mutant (`deploygates-r10` R10-1 to R10-22 and the older `deploygates`
G mutants; no group ran), and the fork suites other than the two above as a passing set (F3). Steps that need the
network and a build of their own (`AF110RehearsalFork`, the rehearsals, the add-on fork suite) were not in scope.

## 5. Findings

- **F1. Five deploy-config tests were red at `3446ec12` (test-only; fixed here).** `test_preflight.Offline.
  test_committed_config_refuses_every_null_input`, `test_safe_creation.ConfigInputs.
  test_committedConfigRecordsNullCreationTx` and `test_mainFailsClosedWhileNull`, `test_verify_batch.Signers.
  test_main_refuses_on_the_committed_config` and `test_refuses_while_owners_or_threshold_are_null` asserted that the
  committed config is unfilled; `3624e381` (2026-11-09) filled it, so `make ci`'s `pytests` failed from then on. Each
  now builds the unfilled config itself (names kept for the audit index). Baseline at `3446ec12`: 614 tests, these 5
  and `AF110RehearsalFork` (round 9 O2, the host flake) failed.
- **F2. Two forge tests were red at `d2e1c760` (test-only; fixed in `876ddd2f`).** `make ci` (`ci2.txt`): 722 passed,
  2 failed. `test/ia/IA3DeployChecks.t.sol` `test_IAM2_refusesANullSafeCreationTxWhereverTheSafeIsSet` ("committed: no
  Safe yet: 0xf5A0… != 0x0000…": it asserted that the committed config names no Safe) and
  `test/ia/R10SafePin.t.sol` `test_R10_theLoaderReadsThePin` ("config addresses.safeCreationTx is null": it loaded the
  anvil config, whose creation transaction is null, not the committed one). Both were stale test assertions, the same
  kind as F1. `d2e1c760..876ddd2f` touches these two test files only. At `876ddd2f`: 724 / 724.
- **F3. Two fork tests are red at the tag, `876ddd2f` (test assertions that the committed config is unfilled; NOT
  fixed, by the owner's decision of 2026-11-11).**
  Before the scope was cut, the whole `test/*/fork/*` set ran once through the pacer (`fork2-all.txt`, 201 s):
  31 suites, 216 tests, 209 passed, 5 skipped (the D1 prototype suite, which needs `ADDON_FORK_RPC`, as in round 9),
  **2 failed**, both on every request answered 200 (not a host flake):
  `test/deploy/fork/ArgusV6DeployScripts.t.sol` `test_deployScripts_refuseNullOrCodeless` ("next call did not revert
  as expected": it expects "config address safe is null" from each script's `run()` on the committed config, which
  now names the Safe) and `test/deploy/fork/SafeVersionsFork.t.sol:326`
  `test_IA_R3d_gateRefusesAKeeperOwnerWithHotKeysEmpty` ("committed addresses.keeper is null: 0xa5F3… != 0x0000…":
  it asserts the committed keeper is null; it is filled). Like F1 and F2 they assert an unfilled committed config.
  `make ci-fork` is red until they are fixed; no audited path is involved.
  **Coverage that did not run.** `test_deployScripts_refuseNullOrCodeless` fails at its first expectation
  (`ArgusV6DeployScripts.t.sol:1176`), so nothing after it ran at the tag (lines 1189 on): the null refusal of
  `safe`, `pauser`, `deployer`, `buybackWallet` and `teamWallet` at `requireReady` and `deployLine`; a Safe with no
  code; the deploy key as a Safe owner; `_refuseSafesOnTheFork`; the wrong `chainId`; stage B before stage A's code;
  the null `safeCreationTx` at the gate and at stage A (IA-M2); the canary's null `canaryTrader` and `keeper`, and
  either being the Safe; and whatever follows in that test. `test_IA_R3d_gateRefusesAKeeperOwnerWithHotKeysEmpty`
  stops at its second line, so its case (a keeper made a Safe owner, on a real SafeL2 v1.4.1 proxy, hotKeys empty) did
  not run. The non-fork suites in `make ci` cover several of these refusals with stand-ins (IA3's
  `test_IA_R3d_refusesAKeeperOwnerWithHotKeysEmpty` among them); this record did not map which, so treat the list as
  not covered on a fork at this tag.

## 6. Audited paths

`git diff --stat 903aa7d9..876ddd2f` over the audited paths (`903aa7d9` is the tag `portal9-audit-2026-11-08`):

```
 contracts-portal9/script/CheckPortal9.s.sol        |  17 +-
 contracts-portal9/script/DeployPortal9Line.s.sol   |   6 +
 contracts-portal9/script/DeployPortal9Portal.s.sol |   6 +
 contracts-portal9/script/Portal9ArcConstants.sol   |   1 +
 contracts-portal9/script/Portal9DeployBase.sol     | 232 +++++-
 tools/deploy-config/arc_constants.py               |   7 +-
 .../fixtures/r10-ops-safe-logs-after-nonce15.json  | 379 +++++++++
 tools/deploy-config/measure.py                     |   5 +
 tools/deploy-config/preflight.py                   |  67 +-
 tools/deploy-config/rehearsal_safe.py              |   3 +-
 tools/deploy-config/remeasure.py                   |  11 +-
 tools/deploy-config/safe_pin.py                    | 433 ++++++++++
 tools/deploy-config/test_portal9_broadcast.py      |   4 +-
 tools/deploy-config/test_portal9_deploy.py         |   4 +-
 tools/deploy-config/test_preflight.py              |  17 +-
 tools/deploy-config/test_rpc.py                    |   7 +-
 tools/deploy-config/test_safe_creation.py          |  11 +-
 tools/deploy-config/test_safe_pin.py               | 914 +++++++++++++++++++++
 tools/deploy-config/test_verify_batch.py           |  19 +-
 tools/portal9-broadcast                            |  17 +-
 tools/portal9-deploy                               |  35 +-
 21 files changed, 2146 insertions(+), 49 deletions(-)
```

Nothing under `contracts-portal9/src`, `contracts-portal9/lib`, `contracts-portal9/foundry.toml`,
`tools/portal9-eventscan`, the add-on's audited paths or `tools/portal9-addon-deploy` moved. `d2e1c760..876ddd2f`
touches no audited path (`git diff --stat` over them is empty; each path's tree or blob id is the same at both): the
audited paths the build and the first `make ci` saw are the ones tested here. The new `$AUDIT` must name a commit
whose audited paths are these.

## 7. Preflight on the new config

`python3 tools/deploy-config/preflight.py` at `876ddd2f`, offline, on the committed
`docs/portal9/deploy/portal9-deploy-config.json` (`preflight3-offline.txt`): **REFUSED, 5 problems, exit 1**, each a
step not yet done. No refusal names the Safe, its owners, `buybackWallet` or the pin.

1. `.addresses.identityColdSigner` is null.
2. `measuredAtBlock` is still the R12b pin 23,926,200: re-measure at the head and have M approve the diff.
3. `line.identitySigners.signers` has 0 addresses, not 3 (the Safe's `setSignerSet`, runbook §5.3 step 9).
4. The approval's sha256 is absent, not the config's `0xdaad9484…41e7e1`: nothing is approved yet, and every broadcast
   refuses until M approves this file.
5. No `--rpc-url`: the live checks (chain, code at the Safe, the Safe's shape, nonce and creation transaction) did not
   run. The live preflight was not run here.

## 8. Open

- **Mutation was not run before the tag `portal9-audit-2026-11-11` (owner's decision, 2026-11-11).** No Python mutant list ran
  (`tools/mutate/py-mutants/`, `deploytools-r10.json` included) and no forge mutant ran: groups 1 (R10-1, R10-2,
  R10-7, R10-8, R10-16, G12), 2 (R10-6, G7, R10-14), 3 and 4 are all outstanding. So this record does not show that
  the round 10 tests kill the round 10 mutants. Group 3 must run before the stage A broadcast.
- **The fork suites are not green at the tag (F3).** Two stale tests fail in `test/deploy/fork` and the F3 fix was
  not made before the tag (owner's decision, 2026-11-11); the other 29 suites' 209 passes come from one pass, without
  a re-run. Fix the two tests (test-only; the tag's audited paths stay as they are) and run `make ci-fork` through
  the pacer before the stage A broadcast.
- **Preflight (section 7).** `identityColdSigner`, the re-measure at the head with M's approval of the diff, the
  three identity signers, M's approval of the config's sha256, and the live preflight with `--rpc-url`.
- **The pin is a snapshot.** `reviewedThroughBlock` 30,475,061, `expectedLiveNonce` 16: any Safe transaction or
  module change after that block makes the live checks refuse until the pin is reviewed again.
- **Host flake (section 1).** The official host may answer null for the Safe's creation transaction: re-run, never
  loosen.
- The rehearsals, `AF110RehearsalFork`, the add-on fork suite and the keeper's suites were not re-run in round 10;
  round 9's record covers them at `903aa7d9`.
- This record's own commits sit on `fix/opsafe-0xf5a0` after the tag; they change this file only.
