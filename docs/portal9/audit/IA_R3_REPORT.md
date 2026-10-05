# IA-R3 (W3): deploy and system fixes, docs to v2.24

Branch `portal9/ia-fix-3`, from `origin/portal9/ia-base` (`4f507edc`) with `--no-ff` merges of `origin/portal9/ia-1`
(`3471bb2e`), `ia-2` (`86f96918`) and `ia-3` (`c1937550`). All four heads were checked after `git fetch`, and all
matched. The tree was clean. The three merges had **no conflicts**. Spec: `ARGUS_PORTAL9_PRD_FINAL_v2.24_2026-10-04.md`,
222,254 bytes, SHA-256 `3a9c5bf5b2c0a51c6d32365099f12e95d7788392ae330663cdc0a5fe7a72923b` (both measured, both match).
§0.16 governs where it differs from the body.

Nothing was deployed, no key exists, nothing was pushed, and no history was rewritten. RPC use was read-only
(`https://5042.rpc.thirdweb.com`). No anvil was started, because no test needed one. `src/` and the other windows' test
files are untouched (`git diff --stat 17cb0643 HEAD -- contracts-portal9/src` is empty).

## Commits

| # | Commit | Item |
|---|---|---|
| 1 | `8828d62f` | Docs: the v2.24 copy, README lines 3 and 6, the v2.23 history row and the sentence under the table, REQUIREMENTS line 3, the `p5diff:` bullet |
| 2 | `67d260e3` | IA3-005 (Medium): the deploy gate and the checker verify the Safe |
| 3 | `54a6a050` | IA3-003 (Low): `auto_detect_remappings = false` |
| 4 | `2ef04d74` | IA3-006 (Info) and IA2-002 (Medium, checker side): the checker additions, `tools/portal9-deploy check`, runbook §5.3 |
| 5 | `a7eebf74` | IA3-004 (Info): the fork CI job fails without the secret, except on PRs from forks |
| 6 | `d02db3b4` | IA-0 Q2: `measure.py`'s usage text |
| 7 | this file | Report |

**Files changed outside the enumerated list**, because the items required them:
- `docs/portal9/deploy/portal9-deploy-config.json`. Fix 1 says "record it in the config". Fix 3 asserts the desk
  settings "from the config", which had none.
- `docs/portal9/PORTAL9_DEPLOY_SCRIPTS_REPORT.md` (§3.4, §5.1, §5.3). Fix 3 makes the runbook require the checker.

## Docs (commit 1)

- The spec copy is `cmp` identical to `outputs/`. README lines 3 and 6 and REQUIREMENTS line 3 are exactly the given
  text.
- v2.23 has a history row: 213,538 bytes, `791471c6…77882`. I re-checked that the copy here is `cmp` identical.
- The sentence under the table now covers v2.8 to v2.23 and records the v2.24 copy.
- `AUDIT_REGRESSION_MAP.md`: the `p5diff:` bullet now says the branch was merged into `ia-base` by IA-0 (`7aee7f37`,
  merging `95321a22`). The map cites exactly one `p5diff:` test, and it exists at that path on `ia-base` (checked).

## Fix 1: IA3-005, the Safe (commit 2)

**Diff.**
- `script/Portal9DeployBase.sol`: `_requireReady` ends with `_requireSafe(c)`. The silent `try/catch {}` is gone.
- `_safeChecks(c)` returns seven checks. Each is a low-level staticcall or a `vm.load`, and a revert or short return
  data **fails** the check:

| # | Check | How it is read |
|---|---|---|
| 0 | `getOwners()` answers with at least one owner | staticcall |
| 1 | The deploy key is not an owner | the existing message is kept |
| 2 | `getThreshold() ≥ 2` | staticcall |
| 3 | No module | `getModulesPaginated(0x1, 1)` returns an empty page |
| 4 | No guard | slot `keccak256("guard_manager.guard.address")` is zero |
| 5 | The singleton is a configured v1.4.1 singleton | slot 0 is in `safeChecks.singletons` |
| 6 | The version is 1.4.1 | `VERSION()` returns `"1.4.1"` |

- `_requireNonNull` refuses an empty singleton list.
- The checker logs each of the same seven checks (`_checkSafe`).
- Config: a new `safeChecks` block lists Safe `0x41675C099F32341bf84BFc5382aF534df5C7461a` and SafeL2
  `0x29fcB43b46531BcA003ddC8FCB67FFE91900C762`. Both answer `VERSION()` = `"1.4.1"` on Arc. I read them with
  `measure.py`'s new `measure_safe` (eth_call at block 23,926,200), and the tool now emits the block on `--write`. The
  factory and fallback handler are also present at the fork pin and at the head (24,304,709).

**Tests.**
- `test/ia/IA3DeployChecks.t.sol` (offline) has 13 tests, all passing:
  - The two IA-3 PoCs are flipped: `test_IA3_005_requireReadyRefusesANonSafe` and
    `…RefusesASafeWithAModuleAndThresholdOne`.
  - One control passes.
  - There is one test per refusal: `getOwners` reverting, no owners, the deploy key as an owner, threshold 1, a module,
    `getModulesPaginated` reverting, a guard, a singleton not in the config, version 1.5.0, an empty singleton list.
- `test/deploy/fork/` now uses a **real Safe v1.4.1 proxy**, built by the new `SafeV141.sol`:
  - It is created with Arc's SafeProxyFactory: 2-of-3, SafeL2 singleton, CompatibilityFallbackHandler.
  - The canary batches run as real `execTransaction` calls with two owners' approvals. The R18 stand-in checked no
    signatures. Canary Safe transactions measured 10.73M–10.90M gas, under the test's 15M limit.
  - `_refuseSafesOnTheFork` refuses, on Arc's real contracts: R18's `StandInSafe`, a v1.4.1 Safe with threshold 1, one
    that enabled a module by a Safe transaction, one with a guard, and one whose singleton the config does not list. A
    2-of-3 Safe on the other (L1) singleton passes.
  - The checker reports a module, alongside an existing tamper, as exactly 2 mismatches.

**What I chose.** I accept **both** v1.4.1 singletons, Safe and SafeL2. v2.24 says "the Safe v1.4.1 singleton" without
choosing between them. Both are on Arc, and they share a storage layout and a guard slot. Question 1 asks whether to
narrow this to one.

## Fix 2: IA3-003, remappings (commit 3)

**Diff.**
- `foundry.toml` gains `auto_detect_remappings = false`, with a comment recording M's sign-off. The compiler settings
  are unchanged.
- The declared list has **8** entries. IA-3 said "declares 9", but one line in that block is a comment. I measured the
  build-info of the last build before the change: all 310 source units resolve through these 8, and none sits under a
  nested `lib/`.
- After the change, every contract's metadata embeds exactly these 8 remappings. Before, it embedded 15 (measured
  again here), and 3 of those pointed at directories that are absent here.

**Test.** `test/ia/IA3_003_build_env.sh` is now a regression test. It ran offline in 11 s and exited 0. It builds
LineControl, UniV4SpotReader and LaneExecutor four ways:

| Build | Setup | Result |
|---|---|---|
| A | this checkout | baseline |
| B | a copy with all 8 nested `lib/**/remappings.txt` files deleted | **byte-identical to A** |
| C | a copy whose nested libs carry extra phantom remapping files | **byte-identical to A** |
| D | the control: C with `FOUNDRY_AUTO_DETECT_REMAPPINGS=true` | **differs from A** (15 remappings), so the comparison is sensitive |

A embeds exactly `foundry.toml`'s list. A's three artifacts are also byte-identical to the full `make ci` build's.

**The cache caveat (measured).**
- After this one-line change, `forge build` printed "No files changed, compilation skipped". `out/` kept the old
  artifacts, still with 15 remappings, while `forge config` resolved 8.
- My first two `make ci` attempts at this commit were therefore invalid. I stopped them, ran `forge clean`, and
  rebuilt: 305 files in 874 s.
- **Any checkout that built before this commit must `forge clean`.** CI is unaffected because it starts from a fresh
  checkout. See question 6.

### Stale evidence

Nothing below was regenerated. v2.24 schedules all of it for the P7-prep re-run.

- `docs/portal9/deploy/portal9-predicted-addresses.anvil.json`: **16 of 16** stage-A addresses differ.
  - I re-predicted them with this build, using `PredictPortal9Line` on a temporary copy of the anvil config with
    `safeChecks` added. The copy was deleted afterwards.
  - The constructor args are unchanged, so the move is entirely the bytecode. For example, LineControl moves from
    `0xFC45…b77C` to `0x923D…06c1`.
  - The Portal moves too, because its init code embeds the moved line addresses.
- Every Safe bundle built from those addresses (22 files: 11 `.anvil.json` plus their `.md` notes):
  - `portal9-safe-bundle-configure` and `-baskets`;
  - `-canary-{USDC,EURC,cirBTC,WETH,ARGUS,bUSDC-EURC,bUSDC-ARGUS}`, whose hook salts were mined against the old
    HookFactory;
  - `-canary-fund` and `-canary-claims`, whose escrows and tokens derive from the old Portal.
- `portal9-rehearsal-log.anvil.txt` contains all 17 old addresses.
- Cited addresses in `PORTAL9_R18_REHEARSAL.md` and `PORTAL9_DEPLOY_SCRIPTS_REPORT.md` (one each).
- `portal9-deploy-config.anvil.json` lacks `safeChecks`, so the scripts now refuse to load it. Its stand-in Safe is the
  R18 `StandInSafe`, which the gate now refuses (IA-0 Q4 already scheduled it for the P7-prep re-run).
- `tools/portal9-rehearsal` still deploys `StandInSafe` and calls its `exec`. **Unchanged** (see question 5):
  - Rewriting it now could not be run without regenerating the rehearsal.
  - At the re-run it needs to create the Safe through Arc's SafeProxyFactory and run each batch via `execTransaction`
    with two owners' approvals. `SafeV141.sol` shows both.
  - `StandInSafe` stays in the test file only for that tool, and its NatSpec now says the gate refuses it.

**Tests that compare the build with committed anvil evidence.** There is only one: the IA3-003 script. It still
computes LineControl's address from the committed anvil salt and args, and prints it beside the committed one. It no
longer requires them to differ (that was the PoC). It reports the move as stale evidence, and its pass condition is
the reproducibility property. No forge test reads the anvil files.

## Fix 3: IA2-002 (checker side) and IA3-006 (commit 4)

**Two entry points.** The Portal can be re-derived only from the build linked to `ArgusV6LaunchMath`'s address. The
line can be re-predicted only from the plain build. Since `--libraries` changes every contract's metadata (v2.20 R17
Q5), the two cannot meet in one compilation. The checker therefore has two halves:
- `CheckPortal9` (plain build) checks the line, wiring, config, Safe, signers, desk and pools.
- `CheckPortal9Portal` (new, linked build) checks the Portal's CREATE2 address re-derived from that build, its
  immutables, the Safe and the pause.
- `tools/portal9-deploy check --rpc-url` runs both and fails if either does.
- The fork harness runs both halves in one build (`_check`). `checkParts` runs each half alone.

**New checks.**
- The Portal's immutables: `deployer`, `poolManager`, `positionManager`, `universalRouter`, `lineControl`,
  `quoteRegistry`, `feeRouter`.
- **IA2-002:** `FeeRouter.basketFactory()` answers `isBasket(address(0)) == false`. This is a staticcall, so a revert
  fails the check.
- **The signer set:**
  - `signers()` equals `line.identitySigners.signers` (3, ascending).
  - The config's count is 3 and its threshold is 2.
  - The on-chain threshold is 2.
  - Signing is not paused.
- **The desk:** `params()` equals the new `line.takeoverDesk` block. It holds the constructor's defaults, which
  `measure.py` now emits.
- **Every price-pool field:** `kind`, `reader`, `currentPriceOnly`, `quoteIsToken0`, `usdDecimals`, window and floor.
  For the pool: a TWAP pool is checked against its config address with id 0; a v4 pool against the PoolManager with
  its id.
- From IA3-006's list, because §0.16 says "all of these":
  - each quote's `symbolHash` equals keccak of its config name;
  - the pauser is neither the Safe nor a Safe owner.
- **Not done:** "the absence of anything extra" (other quotes, venues, readers, factories, Zap pools). Mappings are not
  enumerable, and only events show those entries (question 8).

**Runbook (`PORTAL9_DEPLOY_SCRIPTS_REPORT.md` §5.3).**
- The Safe's signer set (now step 9) comes **before** the checker (step 10, both builds).
- Step 12.11 requires the checker to pass again immediately before the final `unpause`. A failing checker means no
  unpause.
- §3.4 and §5.1 are updated to match.

**Tests (fork; 12 passed in the deploy suites, 5 min 39 s).**
- In `safeBundleThenChecker`, after bundle 1 the checker reports **exactly 2** mismatches: the two on-chain signer
  checks. After the Safe's `setSignerSet` it reports 0.
- The new `test_deployScripts_checkerRefusesEachNewCheck` first passes the stand-in, including each half alone. It then
  makes 10 tampers, each reported alone with its own message:

| # | Tamper | Mismatches reported |
|---|---|---|
| 1 | Signer set differs from the config | 1 |
| 2 | Threshold 3 | 1 |
| 3 | Signing paused | 1 |
| 4 | Config lists 0 signers | 2: its count and the comparison |
| 5 | Desk fee 251 USDC | 1 |
| 6 | EURC re-registered through a reader the line did not deploy | 2: the venue's reader, as before, and pool 0's stored reader, new |
| 7 | `isBasket(0)` returns true, or reverts | 1 each |
| 8 | A config the Portal was not built from | 1 per half: the immutable in the plain half, the re-derived address in the linked half |
| 9 | Pauser added as a Safe owner by a Safe transaction | 1 |
| 10 | EURC's symbol hash | 1 |

- The pass state is restored at the end.
- **A mistake I caught:** my first case 9 changed the config's pauser. That moves LineControl's constructor args, so it
  "passed" on the address check instead of the pauser check. I reworked it so the Safe adds the pauser as an owner.

## Fix 4: IA3-004, the workflow (commit 5)

The `detect-rpc` job and the `fork` job's job-level `if` are removed. The `fork` job always runs. Its first step works
in the workspace before checkout, and covers three cases:

| Case | What happens | Why |
|---|---|---|
| `ARC_RPC_URL` set | `run=true`; checkout, toolchain and `make ci-fork` run; the job's result is theirs | normal path |
| Secret empty on a `pull_request` whose head repository ≠ `github.repository` (a fork) | `::notice::`, `run=false`; the other steps are skipped by their step-level `if`; **the job passes** | GitHub passes no secrets to a fork's PR, so it cannot run; v2.24 exempts it. A maintainer re-runs it on a branch here. |
| Secret empty on a PR from a branch here, or on `workflow_dispatch` | `::error::`, exit 1; **the job fails** | the IA3-004 fix: a missing secret can no longer pass as a skip |

**Shown.**
- Ruby's YAML loader parses the file: jobs `gate`, `invariants`, `fork`; triggers `pull_request` on `portal9/**` and
  `workflow_dispatch`. Ruby's YAML 1.1 reads the `on:` key as boolean `true`; that is a quirk of the loader, not a
  defect in the file.
- I extracted the step's script and ran it under bash for the three cases. The results were `run=true` with exit 0,
  `run=false` with exit 0 and the notice, and exit 1 with the error.
- `actionlint` and `yamllint` are not installed. The workflow has not yet run on GitHub.

## Fix 5: IA-0 Q2 (commit 6)

`measure.py`'s docstring, which is its `--help` text, now says three things:
- It is a hand-run tool, like `p4b-crank-replay`, `portal8-baseline` and `v4-pin`.
- CI and `make` never run it (I checked the Makefile and the workflow).
- It keeps its fallbacks: `ARC_RPC_URL`, then thirdweb, then drpc. The fork tests use `ARC_RPC_URL` only.

## Results (this machine; another window was compiling concurrently)

| Run | Result | Wall time |
|---|---|---|
| `make ci`, commit 1 (cold build) | exit 0; 486 passed, 0 failed, 50 suites | 17 min 19 s |
| `make ci`, commit 2 | exit 0; 497 passed, 0 failed | 5 min 16 s |
| `make ci`, commit 3 (after `forge clean`; 305 files compiled in 874 s) | exit 0; 497 passed, 0 failed | 17 min 50 s |
| `bash test/ia/IA3_003_build_env.sh`, commit 3 | exit 0 | 11 s |
| `make ci`, commit 4 | exit 0; 497 passed, 0 failed | 4 min 56 s |
| `make ci`, commit 5 | exit 0; 497 passed, 0 failed | 3 min 21 s |
| `make ci`, commit 6 | exit 0; 497 passed, 0 failed | 6 min 59 s |
| `test/deploy/fork/*`, commit 2 | 11 passed, 0 failed | 4 min 49 s |
| `test/deploy/fork/*`, commit 4 | 12 passed, 0 failed | 5 min 39 s |
| `make ci-fork`, final (parallel) | exit 2: 97 passed, **12 failed, every failure an HTTP 429** from thirdweb's public RPC (no assertion failed; another window shares the endpoint) | 22 min 42 s |
| the fork suites again, backing off (`forge test --match-path 'test/*/fork/*' --rerun --threads 1`) | exit 0: **123 passed, 0 failed, 19 suites** (the whole fork set; the parallel run counted a suite whose `setUp` fork got a 429 as one failure) | 5 min 13 s (warm RPC cache) |

- +11 tests in `make ci` (486 → 497) are the IA3-005 tests: 13, up from 2 PoCs.
- The +1 fork test is `checkerRefusesEachNewCheck`.
- **RPC cache.** One fork run (commit 2) left its RPC cache in `~/.foundry/cache/rpc`. I had wrongly set
  `FOUNDRY_CACHE_PATH`, which relocates the *compiler* cache. Every later fork run used `HOME=$TMPDIR/p9home`, with the
  svm directory symlinked, so the RPC cache stays under `$TMPDIR`.

## Questions

1. **Safe version on Arc.** I measured the Portal 8 treasury Safe `0x1D79…767f`. It is a **v1.5.0** proxy: singleton
   `0xEdd1…7C7e`, `VERSION()` "1.5.0", threshold 3. If M creates the Portal 9 Safe in Safe{Wallet} today, it will
   probably be v1.5.0, and the gate will refuse it.
   - Option A: create the Safe as v1.4.1 explicitly, with the Safe CLI or SDK against the v1.4.1 factory.
   - Option B: admit v1.5.0. It adds module guards, which §7 mentions ("or a module guard"), so the module and guard
     checks would need a design.

   I also accept both v1.4.1 singletons, Safe and SafeL2. Should this narrow to one?
2. **Fallback handler.** It is not checked. In v1.4.1 a fallback handler cannot act as the Safe, but a non-standard one
   changes what the Safe answers. Should it be pinned to CompatibilityFallbackHandler 1.4.1 (`0xfd07…Ec99`)?
3. **Pauser as a Safe owner.** The checker refuses it (IA3-006's list), but the deploy gate does not, because §0.16's
   gate list does not include it. Should the gate refuse it too, and also the hot EOA? The config has no field for the
   hot EOA.
4. **Signers before the checker.** The checker now fails until the Safe sets the signer set. The runbook moves
   `setSignerSet` before the checker and re-runs the checker before the final unpause. Is that the order M wants? Also,
   the config's `line.identitySigners.signers` must be filled (3, ascending) before step 10.
5. **`tools/portal9-rehearsal`.** It still uses the R18 `StandInSafe`, which the gate refuses. Should its rewrite to a
   real Safe v1.4.1 proxy with `execTransaction` batches belong to the P7-prep re-run, with the anvil config (IA-0 Q4)?
6. **Stale build caches.** Should the runbook's §5.3 step 1 add `forge clean` (or a fresh clone), given the measured
   cache behaviour above? It already says "clean checkout".
7. **Desk settings in the config.** `line.takeoverDesk` mirrors the constructor's defaults. If M wants other launch
   values, a bundle-1 call is needed, which v2.24 does not have.
8. **Absence of anything extra** (IA3-006). This is not checkable from views. It needs an event-log scan over the deploy
   blocks, from a tool rather than a forge script. Should it be built, or should it stay a manual review of the
   bundles' events?
