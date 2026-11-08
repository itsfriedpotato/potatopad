# Portal 9 round 8: the two leftovers (branch `fix/r8-leftovers`)

Base `arc-chain` `675734cb` (round 8 fixes and #157 merged). Written 2026-11-08 so the merged head can be re-tested and
tagged as the new `$AUDIT` (the owner's decision of 2026-11-08). The two items `FIXES_TOOLS.md` left open: T2's forge
gate, and T1's stale external-audit text; section 3 adds the re-test round's F2, F3, F5 and F6 (`tools/deploy-config`
`rpc.py` and two test files, `tools/mutate`, runbook text). `contracts-portal9/src` is not touched (tree `1d6915f4`); no predicted-addresses
file changes; no config, `arc_constants.py` or generated `Portal9ArcConstants.sol` change. No broadcast, no transaction.

## 1. T2: the forge gate takes a v1.4.1 Safe only

The Python tools have refused a v1.5.0 Safe since round 8 (`safe_creation.py` `version_problem`, `preflight.py`). The forge
gate (`contracts-portal9/script/Portal9DeployBase.sol`) still admitted one. Now it holds the same rule, in two places:

- **Check 15** (`N_SAFE_CHECKS` 16, `Portal9DeployBase.sol:156`; `_safeChecks` `:1203-1207`, message `:1139-1142`): the
  Safe is v1.4.1 on all three readings: its singleton's config version, its `VERSION()` (through check 6), and its own
  code, which must be the canonical v1.4.1 SafeProxy runtime from `_safeCanon` (compiled in, `_canonProxyCodeHash`
  `:1091-1096`; never the config's row). A v1.5.0 Safe that passes checks 0-14 is refused by check 15 alone, with:
  "Portal9: the Safe is not v1.4.1 (its singleton's config version, VERSION() and SafeProxy code): the deploy takes a
  v1.4.1 Safe only: verify_batch.py accepts only v1.4.1's MultiSendCallOnly 0x9641d764fc13c8B624c04430C7356C1C7C8102e2,
  so a v1.5.0 Safe would stop the deploy at bundle 1, after the line is bound to it. Create a new v1.4.1 Safe (runbook
  row 1; round 8 T2)". `CheckPortal9` logs it as its 16th Safe check (`_checkSafe` iterates `N_SAFE_CHECKS`).
- **The creation check** (`_factoryLogProblem`, `:620-627`; doc `:579-580`): a creation by the v1.5.0 SafeProxyFactory
  is refused by the factory's address, before its code is compared (as `safe_creation.py` `verify_config` refuses it
  before any code read), with "the Safe was created by the v1.5.0 SafeProxyFactory: " and the same reason.
- **Numbering:** "check 15" here is index 15 of `_safeChecks`, the 16th check, numbered as the code numbers checks 0 to
  14. Some older records count from 1 and call the nonce check (index 14) "check 15" (`safe_creation.py`'s docstring, the
  IA-F3b rows of `AUDIT_TEST_INDEX.md`): there it means the nonce check, not this one.
- The constants: `SAFE_DEPLOY_VERSION = SAFE_V141` and `SAFE_DEPLOY_VERSION_WHY` (`:160-166`).
- `CheckPortal9.s.sol:53-55`: the checker's header names check 15.
- Mutants G64-G67 added to `tools/mutate/mutants/deploygates.json` (run against `test/ia/IA3DeployChecks.t.sol`): check
  15 without each of its three readings, and the creation check admitting the v1.5.0 factory. Each has a test in which
  only that reading fails (`test_R8_T2_checkFifteenReadsEachVersionFacet`, `test_R8_T2_creationByTheV150FactoryIsRefused`).

**Design decision: the 1.5.0 rows stay.** The brief allowed changing the 1.5.0 rows in `arc_constants.py` if they lived
there. They are PH-7's canonical Safe deployments (`measure.py` `SAFE_SINGLETONS`, `SAFE_FALLBACK_HANDLERS`,
`SAFE_PROXY_FACTORIES`, `SAFE_TO_L2_SETUPS`; `safe_creation.py` `CANONICAL_PROXY_CODE_HASHES`), which `arc_constants.py
--write-sol` copies into `Portal9ArcConstants.sol`. The decoder (`verify()`, `--samples`) and its v1.5.0 tests read them,
and the committed configs list them. The gate never admitted a version through those rows: `_safeVersionAdmitted` did.
Narrowing `_safeVersionAdmitted` instead would have made `_requireNonNull` refuse every committed config (each lists the
v1.5.0 rows), forcing a config change that moves its sha256. So the rows and `_safeVersionAdmitted` keep v1.5.0 as a known
version the checks read, and check 15 refuses it as the deploy's Safe, exactly as the Python split
(`canonical_problems` admits the rows; `version_problem` refuses the Safe). `--check-sol` passes unchanged.

**One rule, held equal across the languages:** `IA3DeployChecks.test_R8_T2_theVersionMessageNamesTheCanarysMultiSend`
(the message names the canary's `MULTISEND_CALL_ONLY`, which `verify_batch.py` reads), and
`test_safe_creation.R8T2OnlyV141.test_R8_T2_the_forge_gate_holds_the_same_rule` (`SAFE_DEPLOY_VERSION` is
`DEPLOY_SAFE_VERSION`, and the message names `V141_MULTISEND_CALL_ONLY`).

### Tests changed

Offline, `test/ia/IA3DeployChecks.t.sol`:

- New: `test_R8_T2_requireReadyRefusesASafeV150Shape` (was `test_IA_R3b_requireReadyAcceptsASafeV150Shape`, the
  v1.5.0 control: checks 0-14 pass, check 15 alone refuses), `test_R8_T2_checkFifteenReadsEachVersionFacet` (the
  singleton's version, `VERSION()` and the proxy code each refuse alone; a config labelling the v1.5.0 runtime "1.4.1"
  gets past check 13, not check 15), `test_R8_T2_theVersionMessageNamesTheCanarysMultiSend`,
  `test_R8_T2_creationByTheV150FactoryIsRefused` (the v1.5.0 factory's log is refused offline, before any code read; the
  same log from the v1.4.1 factory gets the code refusal).
- Adjusted where a v1.5.0 Safe used to pass: `test_IA_R3b_acceptsEachVersionsOwnFallbackHandler`,
  `test_IA_R3c_refusesOtherCodeAtTheFallbackHandler`, `test_IA_R3d_refusesAKeeperOwnerWithHotKeysEmpty`,
  `test_PH6_refusesABuybackWalletOwner`, `test_J_gateAdmitsTheSafeAsTeamWallet`,
  `test_IAF3b_refusesASafeThatHasExecutedATransaction` (each: checks 0-14 pass, check 15 alone refuses);
  `test_IAF3b_requiresExactlyTheExpectedCount` now on the v1.4.1 shape; two `ok.length` asserts 15 to 16.

Fork (`test/deploy/fork/`; need `ARC_RPC_URL`):

- `SafeVersionsFork`: `test_R8_T2_gateAdmitsV141RefusesV150Proxies` (was `test_IA_R3b_gateAdmitsV141AndV150Proxies`);
  every place a real v1.5.0 proxy passed now asserts checks 0-14 pass and check 15 refuses (`_readyOrV150Refused`).
- `ToolingD1GateFork`: `test_I6_gateAcceptsBothCanonicalSetups` keeps the two v1.4.1 creations; new
  `test_R8_T2_gateRefusesAV150Creation` (the real v1.5.0 creation `0x6ef85003…02be`, accepted before, is refused with
  the reason).
- `SafeProxyCodeFork.test_IAF3_fork_configProxyCodeHashesAreTheFactoriesProxies`: 16 checks; check 15 passes v1.4.1
  only. `SafeSetupDelegatecallFork`: the hidden-module PoC passes every check on v1.4.1 (the hole the creation check
  closes is real on the deploy's version); on v1.5.0 check 15 refuses it; the exact-nonce test moves to a v1.4.1 SafeL2.

## 2. T1: the external-audit text

The owner's ruling of 2026-11-05: there is no external audit; the internal review rounds are the audit; `$AUDIT` is the
commit the last round signed off (today `cd2da081a2493f3f76e290d8a9a8801221f89572`, tag `portal9-audit-2026-11-03`; it
moves to the re-tested head). Superseded text is struck and a dated bold note added, as the files do.

| File | Line(s) | Change |
|---|---|---|
| `POTATO_HANDOFF.md` | 39-41 | Round 8 note: the forge gate now refuses a v1.5.0 Safe too |
| `POTATO_HANDOFF.md` | 50-52 | "after the external auditor's view" struck: AF-350 is answered (round 8), M3 for an Argus token is M's per-token opt-in (AF-390) |
| `POTATO_HANDOFF.md` | 54-57 | The add-on's review status: reviewed in round 8 (C1 to C4; tools T9, T11); its fixes go through the re-test round. The old lead-in was **replaced, not struck**: it held one of the phrases the owner's rule bars from Argus files, and a strike would keep it |
| `POTATO_HANDOFF.md` | 222-223 | "written for ... the external auditor" struck |
| `POTATO_HANDOFF.md` | 338 (0.5) row 5 | Item, action, reason and status: CLOSED (AF-48), `$AUDIT` = `cd2da081…` until the re-test round signs off round 8's fixes; the old tag history kept |
| `POTATO_HANDOFF.md` | 352-353 | "the independent external auditor" struck from Potato's open list |
| `POTATO_HANDOFF.md` | 527-529 | (d) item 1: G-IA "excludes ... the external audit" struck |
| `POTATO_HANDOFF.md` | 537-542 | (d) item 5: "External audit ... Not started; the auditor is not named" struck; the audit is the review rounds |
| `POTATO_HANDOFF.md` | 602 | (f) "External audit / not started" row: closed |
| `addon/ADDON_CONTRACTS.md` | 24-28 | §1 item 1: "a question for the external auditor, alongside AF-350" struck; round 8's answer (a recorder exception keyed by `hook.portal()` with a pinned code hash; none built) |
| `addon/ADDON_CONTRACTS.md` | 72 | §1a: "after the external auditor's view" struck (AF-350 answered; AF-390) |
| `deploy/DEPLOY_RUNBOOK.md` | 2206-2208 | §9 (A23) "What neither run can show": "AF-350's question to the auditor" struck, answered |
| `audit/P9_AUDIT_FINAL_CHANGES.md` | AF-409, AF-410 | Dated notes pointing here |
| `audit/round8/FIXES_TOOLS.md` | "Left open" 1, 2 | Dated "done" notes |
| `audit/AUDIT_TEST_INDEX.md` | IA3-005 rows (two), new §41 | The two renamed tests' rows (in the code commit, so `audit-index` holds at it); §41: six AF-410 rows, home `8720b8c5` |

Checked and left: `POTATO_HANDOFF.md` (c)'s 2026-10-07 row "(8) Q-27-4: Potato commissions the external audit" is a dated
record of M's answers (history; (d) item 5, which it points to, now says what holds). The runbook's row 16 and its
§6.4, §6.8 lines were done on `fix/r8-tools` (T1). `ADDON_CONTRACTS.md` line 9 already states the review status
positively. `DEPLOY_RUNBOOK.md:1039` uses one of the phrases the owner's rule bars, about the §6.3 helper script (docs,
outside `AUDITED_PATHS`), not about an external audit: not edited here, for the owner's call (a word change, not a fact).

## 3. The re-test round's findings at `675734cb` (F2, F3, F5, F6)

Added 2026-11-08 at the lead's request, after `origin/arc-chain` `8f672f99` was merged in (docs-only Migrate merges and
the frozen root `SESSION_LOG.md`, blob `90ece721`, restored; one conflict in `P9_AUDIT_FINAL_CHANGES.md`: AF-408's
CLOSED from arc-chain kept beside this branch's AF-409 and AF-410 notes).

**F2. `test_rpc.NoKeysCommitted` failed on every machine.** #157 committed `tools/migrate-checks/package-lock.json` and
`tools/migrate-snapshot/package-lock.json`, whose `resolved` URLs on `registry.npmjs.org` carry package-name segments of
24 or more characters, which the keyed-URL pattern reads as a key. `test_rpc.py:545`: `PUBLIC_HOSTS =
("registry.npmjs.org",)`, matched on the exact `https` host (`urlsplit(u).netloc`, so no port, no user info, no look-alike
host, no plain http); `keyed_urls` / `keyed_files` (`:548-578`) hold the scan, and lockfiles are scanned like every other
file. New `test_R8_F2_a_public_npm_resolved_url_passes_and_a_keyed_url_in_a_lockfile_does_not` (`:586`): a registry URL
passes; a keyed RPC URL passes neither alone nor inside a `package-lock.json` beside registry URLs; the look-alikes are
refused. Its URLs are built at run time, so the file holds no keyed-looking literal. The lockfiles' URL hosts are
`registry.npmjs.org`, `github.com` and `paulmillr.com` (the last two not matched as keyed). Three hand mutants (the
host compared by `hostname`, by substring, and the filter removed): all killed.

**F3. `test_remeasure.AF110RehearsalFork` skipped with `ARC_RPC_URL` set.** Checked once: `rpc.mainnet.arc.io` answers 403
to urllib's default User-Agent and 200 to rpc.py's. So the relay's upstream refused every request, anvil never started,
and setUp called `skipTest`.
- `rpc.py:68`: `USER_AGENT = "portal9-deploy-config/1"`, the value rpc.py already sent, now a constant (`:334` uses it).
- `test_remeasure.py:499-546`: `relay` sends `rpc.USER_AGENT`, keeps the upstream's status codes, and ignores the
  connection anvil drops when it is killed.
- `:551-599`: `start_fork` starts the relay and anvil and raises `ForkDidNotStart` (both stopped) with the reason: the
  upstream's host and its answers, never the URL; the URL stays off every command line (T18).
- `:747`: `AF110RehearsalFork.setUp` skips only when `ARC_RPC_URL` is unset (the class decorator is gone, so setUp
  decides). With it set, no anvil or a fork that does not start FAILS, with the reason.
- `:548`: setUp reads `SHELL_ARC_RPC_URL`, the shell's value read once at import (unittest discover imports every module
  before it runs any test). A first full run found why: other suites set `ARC_RPC_URL` and do not restore it
  (`test_portal9_deploy` leaves `https://x`), so with a run-time read the fork test ran on a stand-in URL and failed.
  Those leaks predate this branch and are left as they are.
- New tests (`:645-729`): the relay sends rpc.py's User-Agent (an upstream that answers 403 to `Python-urllib`);
  `start_fork` with no anvil binary raises; anvil on a dead upstream raises naming the 502s; with `ARC_RPC_URL` set
  setUp fails, never skips, and forks from the shell's URL, not a leaked one; it skips when the shell has none.
  `test_rpc.test_R8_F3_every_request_carries_USER_AGENT` (`:60`).
- **Run with `ARC_RPC_URL` = the official endpoint:** `AF110RehearsalFork.test_extension_on_the_rehearsal_fork`
  PASSED (it skipped before). Hand mutants: the User-Agent removed, either `fail` turned back into `skipTest`, the old
  skip condition (ARC_RPC_URL and anvil), the status codes not kept: all killed. One survives as equivalent: dropping
  the early exit when anvil has died only makes `start_fork` wait out its tries before raising.

**F5. The add-on deploy's gas.** The re-test round 9 rehearsal at `675734cb`, after round 8 moved the add-on: 4
transactions, 3,914,857 gas, signed limits 5,733,068. Struck and noted, the files' way: `DEPLOY_RUNBOOK.md:159` (§1 row 5)
and `:1838` (§6.8 A); dated notes in `FIXES_TOOLS.md:146` (T17, a record, not rewritten), `P9_AUDIT_FINAL_CHANGES.md`
AF-425 and `PORTAL9_DEPLOY_SCRIPTS_REPORT.md:9` (run A23's values). **Row 5's "about 6M gas in USDC" top-up still
covers the signed limits: 5,733,068 < 6,000,000** (said in row 5 and §6.8 A). Left as records: the §9 (A23) tables
(`DEPLOY_RUNBOOK.md` :2089, :2134), the run logs under `docs/portal9/addon/`, `ADDON_CONTRACTS.md:490` (run D3's table), and
`ROUND8_FINDINGS.md` (the verbatim round-8 page). No tool reads these figures.

**F6. `make addon-mutate` silently skipped the deployscript list on Linux.**
- `tools/mutate/mutate.py:104-122`: `make_workdir` COPIES `docs/portal9` into the scratch clone instead of linking
  `docs/`. forge resolves the symlink, so the add-on's read-write path (`../docs/portal9/addon`) resolved outside its
  fs_permissions and `DeployAddon.t.sol`'s `vm.writeFile` was refused. The copy also keeps a run's writes out of the repo
  and needs no symlink right on Windows for that folder (14 MB, 225 files, per workdir). `lib/` and the add-on's
  `../contracts-portal9` are still linked.
- `:231-241`: a list whose unmutated baseline fails reports "BASELINE FAILED: ... none of its N mutants ran", on stderr
  at once and in the summary row.
- `main()` (`:433-449`): exits 1 and prints a last line naming each list that ran no mutant. At `675734cb` `main()` already
  returned 1 when a list reported an error; what was missing was saying so, in a line a reader of the run cannot miss.
- New tests in `tools/mutate/test_mutate.py`: `test_R8_F6_docs_portal9_is_copied_not_linked` (`:72`; symlinks and the
  `out/` clone stubbed, so it runs on Windows), `test_R8_F6_a_failing_baseline_runs_no_mutant_and_names_the_list`
  (`:105`), `Cli.test_R8_F6_a_list_whose_baseline_failed_fails_the_run_by_name` (`:235`).
- Hand mutants: the docs symlink back, `bad` not set, the last line dropped, the baseline error dropped: all killed.
- Not run here: `make addon-mutate` itself (Linux; this box needs symlink rights for `lib/`).

## Tests run

Windows 11, forge 1.5.1 (CI pins 1.7.1), Python 3.14.3, `PYTHONUTF8=1`. The code commit is `8720b8c5`.

| What | Result |
|---|---|
| `forge build` (full, cold at `675734cb`, then incremental with the change: 11 files) | compiled, no compiler warning (forge-lint notes only, none on the new lines) |
| `forge test --match-path test/ia/IA3DeployChecks.t.sol` | **64 passed, 0 failed** |
| The four fork suites, `--threads 1`, `ARC_RPC_URL` = the official `https://rpc.mainnet.arc.io` (in the environment, not on the command line) | **31 passed, 3 failed.** `SafeVersionsFork` 13 / 13 (with `test_R8_T2_gateAdmitsV141RefusesV150Proxies`), `SafeProxyCodeFork` 3 / 3, `SafeSetupDelegatecallFork` 4 / 4, `ToolingD1GateFork` 11 / 14. The 3 are the suite's creation-receipt reads: `test_I6_gateAcceptsBothCanonicalSetups`, `test_I6_gateRefusesAnotherSafeOrAnUnknownTransaction` (unchanged by this branch) and the new `test_R8_T2_gateRefusesAV150Creation`, each "the Safe's creation receipt could not be read from the RPC", after the suite's one 60 s retry; rerun alone a few minutes later (`docs/portal9/SESSION_LOG.md`'s procedure for this known transient, which passed alone there), the same 3. The endpoint served the v1.5.0 creation's receipt to one direct `eth_getTransactionReceipt` (block `0x173e75c`, status 1, 3 logs), so the empty answer comes from the gate's `vm.rpc` read on this box (forge 1.5.1, not the CI pin 1.7.1), not from a missing receipt. **These three need a run on forge 1.7.1 (or the paid node).** The rule itself is proved offline by `test_R8_T2_creationByTheV150FactoryIsRefused` and mutant G67 |
| Mutants G64, G65, G66, G67, hand-applied in the worktree (mutate.py's runner clones with symlinks and `cp -c`; this box is Windows), each against `IA3DeployChecks`, the file restored and its sha256 checked after each | **4 / 4 killed**: G64, G65 by `test_R8_T2_checkFifteenReadsEachVersionFacet`; G66 by it and `test_IAF3_refusesASafeShapedContractThatIsNotAProxy`; G67 by `test_R8_T2_creationByTheV150FactoryIsRefused` |
| `mutate.py --check` | 41 lists, 480 mutants, all valid (476 before; the add-on's 5 lists, 256, unchanged) |
| `test_safe_creation.py` / `test_arc_constants.py` / `test_preflight.py` | 43 OK / 48 OK / 58 OK |
| `test_portal9_broadcast.py` (it reads `Portal9DeployBase.sol`'s constants) | 38 run, 3 errors, all this box's known ones (`FIXES_TOOLS.md` "Tests"): two `/bin/sh`, `test_DEPLOY15_approved_config_hash` |
| `arc_constants.py --check-sol` | the generated file matches (unchanged) |
| `check-reqs --strict` | PASS |
| `audit-log/check.py --strict` (the working-tree index at `8720b8c5`) | 912 rows, 0 misses |
| **Section 3 (code commit `0476148e`, after the arc-chain merge):** | |
| `test_rpc.py` | 29 OK (27 at `8f672f99`, where `NoKeysCommitted` fails) |
| `test_remeasure.py`, offline / with `ARC_RPC_URL` = the official endpoint | 31 OK, 1 skipped (`AF110RehearsalFork`) / `AF110RehearsalFork` **passes** (it skipped before) |
| The whole `tools/deploy-config` discover, offline | 614 run: 1 failure, 4 errors, 98 skipped. All five also fail at `8f672f99`, run there singly: `test_addon_deploy` `test_a_change_to_the_addon_breaks_the_binding` (a FAIL and an ERROR: its temporary git repository, which Windows will not delete) and `test_portal9_broadcast`'s three (`/bin/sh` twice, `test_DEPLOY15_approved_config_hash`). A first run had one more failure, the fork test on a leaked stand-in URL; fixed (`SHELL_ARC_RPC_URL`, above) |
| `tools/mutate` unit tests | 17 run, 1 error: `test_D2_addon_points_at_the_addon_project_and_lists` (WinError 1314, symlink right; this box's known one); the three new F6 tests pass |
| `pymutate.py --check` / `mutate.py --check` (line, add-on) | 30 lists, 505 mutants / 41 lists, 480 / 5 lists, 256: all valid |
| `git rev-parse HEAD:contracts-portal9/src` | `1d6915f47453d1771aa2f73c0d3de6ca67608b45` (unchanged) |
| `docs/portal9/deploy/*predicted*`, `docs/portal9/addon/*predicted*`, the configs | unchanged |

## Not done here

- **`ToolingD1GateFork`'s three creation-receipt tests** (above) did not run green here: rerun on forge 1.7.1,
  `forge test --match-path test/deploy/fork/ToolingD1GateFork.t.sol --threads 1`.
- **`forge build -D warnings`** fails on 1.5.1 for an unknown lint id (known); CI's 1.7.1 runs it.
- The full `make ci` (and the whole `tools/deploy-config` discover) was not run; the modules above are the ones this
  change touches.
