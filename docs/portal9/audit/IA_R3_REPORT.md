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

## IA-R3b (W3): four follow-ups

Same branch, from `7eb729a4`. M's answers to the questions above govern where they differ from §0.16's "Safe v1.4.1"
wording. They will be recorded in the post-verify spec bump. Nothing was deployed, no key exists, nothing was pushed,
and no history was rewritten. RPC use was read-only (`https://5042.rpc.thirdweb.com`; fork runs used
`HOME=$TMPDIR/p9home`, so the RPC cache stayed under `$TMPDIR`). `src/`, `HookSaltMiner.sol` and `MineHookSalt.s.sol`
are untouched (`git diff --stat 7eb729a4 HEAD -- contracts-portal9/src contracts-portal9/script/HookSaltMiner.sol
contracts-portal9/script/MineHookSalt.s.sol` is empty).

| # | Commit | Item |
|---|---|---|
| 1 | `167a1533` | Q1: admit Safe v1.4.1 and v1.5.0, plain and L2; a v1.5.0 proxy has no module guard |
| 2 | `2f08c40d` | Q2: the fallback handler is zero or the CompatibilityFallbackHandler of the Safe's version |
| 3 | `7020861c` | Q3: the deploy gate refuses a pauser that is a Safe owner |
| 4 | `dc629dd4` | Q6: runbook §5.3 step 1 is a fresh clone, and `forge clean` comes before every build |
| 5 | this section | Report |

### What Arc serves (measured)

I read each contract at the fork pin 23,926,200 and at head 24,322,793, with `eth_call VERSION()` and `eth_getCode`.
Each runtime code hash equals the canonical deployment's `codeHash` in `safe-global/safe-deployments`
(`src/assets/v1.4.1|v1.5.0/*.json`, fetched from `main`). The code is identical at both blocks.

| Contract | Address | `VERSION()` | Runtime code hash (= safe-deployments) | Bytes |
|---|---|---|---|---|
| Safe v1.4.1 | `0x41675C099F32341bf84BFc5382aF534df5C7461a` | "1.4.1" | `0x1fe2df85…e1c4` | 23,579 |
| SafeL2 v1.4.1 | `0x29fcB43b46531BcA003ddC8FCB67FFE91900C762` | "1.4.1" | `0xb1f92697…81ff` | 24,421 |
| Safe v1.5.0 | `0xFf51A5898e281Db6DfC7855790607438dF2ca44b` | "1.5.0" | `0xdda019cb…20f2` | 21,451 |
| SafeL2 v1.5.0 | `0xEdd160fEBBD92E350D4D398fb636302fccd67C7e` | "1.5.0" | `0x18019322…72dc` | 22,231 |
| CompatibilityFallbackHandler v1.4.1 | `0xfd0732Dc9E303f09fCEf3a7388Ad10A83459Ec99` | none (reverts) | `0x7c6007a5…42f9` | 5,637 |
| CompatibilityFallbackHandler v1.5.0 | `0x3EfCBb83A4A7AfcB4F68D501E2c2203a38be77f4` | none (reverts) | `0x3c6a85bc…8bbc` | 6,294 |
| SafeProxyFactory v1.4.1 (tests) | `0x4e1DCf7AD4e460CfD30791CCC4F9c8a4f820ec67` | | `0x50c3cdc4…3317` | 3,054 |
| SafeProxyFactory v1.5.0 (tests) | `0x14F2982D601c9458F93bd70B218933A6f8165e7b` | | `0x967dae4c…4529` | 3,321 |
| Safe v1.3.0 (tests: a version to refuse) | `0xd9Db270c1B5E3Bd161E8c8503c55cEABeE709552` | "1.3.0" | not compared | 22,958 |

- **The handlers answer no `VERSION()`.** Their version therefore rests on the code-hash match, and `measure.py`
  checks that hash, not a call.
- **The Portal 8 treasury Safe** `0x1D79…767f` reads as follows:
  - slot 0 = SafeL2 v1.5.0;
  - the fallback handler slot = CompatibilityFallbackHandler v1.5.0;
  - the module-guard and guard slots are empty.

  This is the shape Safe{Wallet} creates today, and the new gate admits it (threshold and owners aside).
- **`safeChecks` in `portal9-deploy-config.json`** is now written by `measure.py --safe-only --write`. The flag is new:
  it replaces only that block and leaves every other key byte-identical (checked with `git diff`). The block records:
  - `singletons`, `singletonNames`, `singletonVersions`, `singletonCodeHashes` (four each);
  - `fallbackHandlers`, `fallbackHandlerNames`, `fallbackHandlerVersions`, `fallbackHandlerCodeHashes` (two each);
  - `measuredAtBlock` 23,926,200.

  The old single `"version": "1.4.1"` key is gone, and nothing read it. `rpc.py` now also allows `eth_getCode`, which
  is read-only.

### Item 1 (Q1): v1.4.1 and v1.5.0

- **The version set is compiled in.** `_safeVersionAdmitted` accepts "1.4.1" and "1.5.0" and nothing else. A config
  cannot widen it: `_requireNonNull` refuses a `singletonVersions` entry outside the set, and it refuses a list that does
  not give one version per singleton.
- **Check 6.** The proxy's `VERSION()` must equal the config version of its own singleton (slot 0), and that version
  must be admitted. A v1.5.0 singleton answering "1.4.1" is refused.
- **Check 7 (new).** For v1.5.0, `MODULE_GUARD_STORAGE_SLOT` must be empty. The slot is
  `0xb104e0b93118902c651344349b610029d694cfdec91c589c91ebafbcd0289947`, which is
  `keccak256("module_manager.module_guard.address")`.
  - Source: safe-smart-account tag `v1.5.0`, `contracts/base/ModuleManager.sol` line 65. `setModuleGuard` writes it at
    line 258.
  - The fork test also checks this empirically: after a real v1.5.0 Safe's `setModuleGuard` transaction, the guard's
    address is in that slot.
  - v1.4.1 has no module guard, so its slot is not read.
- **Fail closed.** While the version is not established (check 6 fails), checks 7 and 8 fail too.

### Item 2 (Q2): the fallback handler

- **Check 8 (new).** `FALLBACK_HANDLER_STORAGE_SLOT` (`0x6c9a6c4a…18d5`, `keccak256("fallback_manager.handler.address")`)
  must be zero or a `fallbackHandlers` entry whose version equals the Safe's. The slot is at
  `contracts/base/FallbackManager.sol` line 14 in v1.4.1 and line 13 in v1.5.0.
- **Config refusals.** A null handler, an unadmitted handler version, or a length mismatch is refused.

### Item 3 (Q3): the pauser

- **Check 9 (new)** is in `_safeChecks`, so `_requireReady` refuses a pauser that is a Safe owner. The checker reports it
  through `_checkSafe`.
- **The checker's separate getOwners loop is removed**, along with its now-unused `ISafe141` import. It keeps "the
  pauser is not the Safe".
- `checkerRefusesEachNewCheck` case 9 still counts exactly 1 mismatch.

### Item 4 (Q6): the runbook

- **§5.3 header.** It now says to run `forge clean` in `contracts-portal9` before every build: each `tools/portal9-deploy`
  subcommand (each runs `forge build` or `forge script`), the simulation and the broadcast of steps 4 and 5, and the
  checker.
- **The cited reason is the cache caveat measured above.** After the `auto_detect_remappings` change, forge printed "No
  files changed, compilation skipped", and `out/` kept 15 remappings while `forge config` resolved 8.
- **Step 1** starts with a fresh `git clone`, `git checkout <audited commit>`, `git submodule update --init --recursive`,
  then `forge clean`.
- **§5.1's Safe and Pauser rows** now state the IA-R3b rules. This is outside item 4's wording. I put it in that commit
  because those rows would otherwise contradict items 1 to 3.

### Tests

The offline tests are in `test/ia/IA3DeployChecks.t.sol` and run in `make ci`: 13 before, 22 now. They use the mock;
its checks now come back as dynamic arrays, so the tests no longer hard-code the number of checks.

| Test | Item | Shows |
|---|---|---|
| `test_IA_R3b_requireReadyAcceptsASafeV150Shape` | 1 | a v1.5.0 proxy passes (control) |
| `test_IA_R3b_refusesAV150ModuleGuard` | 1 | refusal: module guard set |
| `test_IA_R3b_refusesAV150SingletonAnsweringAnotherVersion` | 1 | refusal: v1.5.0 singleton answering "1.4.1" or "1.5.1" |
| `test_IA3_005_refusesAnotherVersion` (updated) | 1 | refusal: v1.4.1 singleton answering "1.3.0" or "1.5.0" |
| `test_IA_R3b_refusesAConfigVersionOtherThan141Or150` | 1 | refusal: config records "1.3.0"; length mismatch |
| `test_IA_R3b_acceptsEachVersionsOwnFallbackHandler` | 2 | each version's own handler passes (control; zero is the mocks' default) |
| `test_IA_R3b_refusesAnUnlistedFallbackHandler` | 2 | refusal: unlisted handler (both versions) |
| `test_IA_R3b_refusesTheOtherVersionsFallbackHandler` | 2 | refusal: the other version's handler (both ways) |
| `test_IA_R3b_refusesABadFallbackHandlerConfig` | 2 | refusal: unadmitted handler version, null handler, length mismatch |
| `test_IA_R3b_refusesThePauserAsAnOwner` | 3 | refusal: pauser an owner (v1.4.1 and v1.5.0 shapes) |

The fork tests are in the new file `test/deploy/fork/SafeVersionsFork.t.sol`, on real Arc contracts. Each Safe comes
from its own version's SafeProxyFactory, and each change is a Safe transaction with two owners' approvals. The fixture
`SafeV141.sol` now also creates v1.5.0 and v1.3.0 proxies.

| Test | Item | Shows |
|---|---|---|
| `test_IA_R3b_configListsV141AndV150Singletons` | 1 | the committed config's four singletons and versions |
| `test_IA_R3b_gateAdmitsV141AndV150Proxies` | 1 | a 2-of-3 on each of the four singletons passes |
| `test_IA_R3b_gateRefusesAV150ModuleGuard` | 1 | `setModuleGuard` lands in the cited slot; refused; cleared, passes (plain and L2) |
| `test_IA_R3b_gateRefusesAV130Proxy` | 1 | a real v1.3.0 proxy: refused as unlisted, refused when recorded "1.3.0", refused on `VERSION()` when mislabelled "1.5.0" |
| `test_IA_R3b_gateRefusesAVersionMismatch` | 1 | a real v1.5.0 proxy under a config calling its singleton 1.4.1: refused |
| `test_IA_R3b_gateChecksTheFallbackHandler` | 2 | created with its own handler: passes; the other version's handler or another contract: refused; zero: passes (v1.4.1 and v1.5.0) |
| `test_IA_R3b_gateRefusesThePauserAsAnOwner` | 3 | the Safe adds the pauser: refused; removes it: passes (v1.4.1 and v1.5.0) |

`ArgusV6DeployScripts.t.sol` changes in two places:
- `_refuseSafesOnTheFork` gives its one-singleton config one version;
- the committed config has four singletons.

### Results (this machine)

| Run | Result | Wall time |
|---|---|---|
| `make ci`, commit 1 | exit 0; **501** passed, 0 failed, 50 suites | 3 min 1 s |
| `make ci`, commit 2 | exit 0; **505** passed, 0 failed | 4 min 30 s |
| `make ci`, commit 3 | exit 0; **506** passed, 0 failed | 4 min 3 s |
| `make ci`, commit 4 | exit 0; 506 passed, 0 failed | 4 min 52 s |
| `make ci`, this report | exit 0; 506 passed, 0 failed | 3 min 25 s |
| `test/deploy/fork/*` `--threads 1`, commit 1 | 16 passed, **1 failed: an HTTP 429** in `gateRefusesAV130Proxy`'s fork read (no assertion failed) | 15 s |
| the same suite after a 60 s back-off | 5 of 5 passed (`SafeVersionsFork`) | under 1 s of tests |
| `test/deploy/fork/*` `--threads 1`, commit 2 | 18 passed, 0 failed | 5 s |
| `test/deploy/fork/*` `--threads 1`, commit 3 (includes a 156 s recompile) | 19 passed, 0 failed | 2 min 31 s |
| `test/deploy/fork/*` `--threads 1`, HEAD (warm RPC cache) | **19 passed, 0 failed, 3 suites** | 5 s |
| `measure.py --safe-only` at the pin and at 24,322,793 | 4 singletons + 2 handlers = canonical, both blocks | 33 s (back-off on 429s), then 4 s cached |

- `make ci` went from 497 to 506. The +9 are the offline tests above: 4 in commit 1, 4 in commit 2, 1 in commit 3.
- The deploy fork set went from 12 to 19. The +7 are `SafeVersionsFork`.
- Each incremental `forge build` after a script change took about 156 s. That is outside the 4 to 5 min `make ci`
  figures, which compiled nothing new.

### Questions

1. **The cost of `forge clean` before every build.**
   - A cold build of this tree took 874 s in IA-R3. §5.3 now cleans before about 9 builds: step 3 ×3, steps 4 and 5
     ×2 each, step 10, and step 12.2. That is roughly 2 hours of compiling on deploy day.
   - A fresh clone at a fixed commit has no `out/` or `cache/`, so only its first build can be affected by a stale
     cache, and only if `foundry.toml` changes after that.
   - Keep "before every build" as answered, or "once, after the clone, and again after any `foundry.toml` change"?
2. **Singleton code in the gate.** The config records each singleton's code hash. The gate does not check it: it trusts
   the canonical address, whose code `measure.py` verified at the pin and at head. Adding `extcodehash(singleton) ==
   singletonCodeHashes[i]` costs one read. Add it?
3. **The hot EOA** (the second half of IA-R3 Q3). M's answer covers the pauser only. The config still has no hot-EOA
   field, so neither the gate nor the checker can refuse it as an owner. Leave it out?
4. **The anvil config** still has no `safeChecks` (IA-R3, stale evidence). At the P7-prep re-run it needs the full
   IA-R3b block: copy the mainnet config's block, or run `measure.py --safe-only` against it? Its Safe also needs to be
   a real v1.4.1 or v1.5.0 proxy created with that version's handler. `SafeV141.sol`'s `_newSafe` shows how.
5. **v1.4.1 and the module-guard slot.** For a v1.4.1 Safe, the gate does not read the v1.5.0 module-guard slot, as
   item 1 specified. A v1.4.1 Safe never reads that slot, so a value there is inert. Requiring it empty for every
   version would be stricter at no cost to a real Safe. Keep it v1.5.0-only?

## IA-R3c (W3): seven follow-ups

Same branch, from `0840be07`. Spec v2.24 §0.16 governs. M's answers to the IA-R3b questions follow; they will be
recorded in the post-verify spec bump. Nothing was deployed, no key exists, nothing was pushed, and no history was
rewritten. RPC use was read-only (`https://5042.rpc.thirdweb.com` as `ARC_RPC_URL`, `HOME=$TMPDIR/p9home`). These are
untouched (`git diff --stat 0840be07 HEAD` over them is empty): `src/`, `HookSaltMiner.sol`, `MineHookSalt.s.sol`,
`tools/mutate/mutants/*.json` (W1 and W2 own them) and `.github/`.

### M's answers to the IA-R3b questions

| IA-R3b question | M's answer | Where |
|---|---|---|
| Q1 `forge clean` before every build | Once, right after the fresh clone; again only after a `foundry.toml` change. Before each build, assert `foundry.toml` is unchanged from the audit commit (`git diff --quiet`) | item 4 |
| Q2 singleton code in the gate | Require `extcodehash(singleton)` == the recorded hash; the same for a non-zero fallback handler | item 1 |
| Q3 the hot EOA | Add a `hotKeys` array (may be empty); the gate and the checker refuse any of them as an owner. Hot keys are any EOA that signs operationally: the canary trader, keeper or crank keys, desk ops. The mainnet list stays empty; M fills it with the deploy addresses | item 3 |
| Q4 the anvil config | At P7-prep, re-measure it with `measure.py --safe-only` (do not copy the mainnet block); its Safe is a real v1.4.1 or v1.5.0 proxy as in `SafeV141.sol`'s `_newSafe`. No change now | none (question 2 below) |
| Q5 the module-guard slot | Require it empty for every version, v1.4.1 included | item 2 |

Two more items came from other workers' questions: item 5 (W1's Q9) and items 6 and 7 (W2's Q8 and Q5).

### Commits

| # | Commit | Item |
|---|---|---|
| 1 | `baf09b80` | Items 1-3: the gate checks the Safe's code, the module-guard slot on every version, and hot keys |
| 2 | `90715851` | Item 4: runbook §5.3 runs `forge clean` once after the clone and asserts `foundry.toml` before each build |
| 3 | `3d836c78` | Item 5: `make ci-fork` runs on one thread (`FORK_THREADS` overrides it) |
| 4 | `ae80876e` | Item 6: `mutate.py` names fuzz-only killers; fork lists fail fast without `ARC_RPC_URL` |
| 5 | this section | Report |

Items 1-3 are one commit. All three edit `_safeChecks` (`N_SAFE_CHECKS` 10 → 13) and the same three test files, so
splitting them would have meant staging interleaved hunks.

### Items 1-3: the deploy gate and the checker

`_safeChecks` (`script/Portal9DeployBase.sol`) is shared. The gate (`_requireReady`) reverts on the first check that
fails. The checker logs every failing check through `_checkSafe`. So each new check applies to both.

| Check | Rule | Fails when |
|---|---|---|
| 7 (changed) | the v1.5.0 module-guard slot (`0xb104…9947`) is empty, **read on every version** | any non-zero value, v1.4.1 included |
| 10 (new) | `singleton.codehash == safeChecks.singletonCodeHashes[i]`, where `i` is the listed singleton in the proxy's slot 0 | other code, or no code, at a listed singleton address |
| 11 (new) | if the fallback handler is non-zero, `handler.codehash == safeChecks.fallbackHandlerCodeHashes[i]` (`i` is the listed handler of the Safe's version) | other code at the handler; it stays false while the version is not established, like check 8 |
| 12 (new) | no `addresses.hotKeys` entry is in `getOwners()` | a hot key is an owner; also false while `getOwners()` fails, like checks 1 and 9 |

- **Config refusals** (`_requireNonNull`) run before any chain read:
  - each hash list must give one hash per singleton and per handler, and no hash may be zero;
  - a `hotKeys` entry may not be null or the Safe.
- **Loading.** `_loadConfig` reads `singletonCodeHashes`, `fallbackHandlerCodeHashes` and `addresses.hotKeys`. Each is
  a required key, so an absent one reverts. `hotKeys: []` is valid.
- **The hashes were already in the config.** `measure.py` measured them in IA-R3b: each equals the safe-deployments
  hash, at the pin and at head. Until now nothing read them.
- **Check 7 no longer depends on the version.** A non-Safe with an empty slot passes check 7, and it still fails
  checks 0, 2, 3, 5, 6, 8 and 10-12.
- **The config.** `addresses.hotKeys` is `[]`.
  - `measure.py` writes `[]`, and a full `--write` keeps M's list, as it keeps the other input addresses. `--safe-only`
    replaces only `safeChecks`.
  - The `safeChecks._comment` was regenerated from `measure_safe` without an RPC: every other `safeChecks` value was
    asserted unchanged first. The file is still exactly `json.dump(indent=2)` output.
- **The runbook.** §5.1's Safe row now states checks 7 and 10-12. A new Hot keys row says what goes in the list.

### Item 4: the runbook (§5.3)

- **`forge clean` runs once,** in step 1, right after the clone. Step 1 now runs `export AUDIT=<the audited commit>`
  and `git checkout "$AUDIT"`.
- **Before every command that builds,** the runbook runs this assert:
  `git diff --quiet "$AUDIT" -- foundry.toml || { echo "...: STOP"; false; }`.
  - The steps that build: 3, 4, 5, 10, 12.2, 12.5-12.7 and 12.11. Each of these steps now says it in its own text.
  - The assert compares the working tree with the audit commit, not with `HEAD`. So it still holds after step 1
    commits the filled config.
  - If it fails, the runbook says stop; it does not say `forge clean` and carry on. Only a deliberate, re-audited
    change continues, with a new `$AUDIT` and a `forge clean` first.
- **Checked here:** an appended line makes it exit 1 with the message; restored, it exits 0.
- **The cited reason is unchanged:** the IA-R3 cache caveat. A fresh clone has no `out/` or `cache/`, so only a
  settings change after the clone can bring the caveat back, and the assert catches that.

### Item 5: the fork lane's threads, and forge's retry options

- **`test-fork` runs on one thread by default.** It passes `--threads $(FORK_THREADS)`, and `FORK_THREADS ?= 1`.
  - `make -n` gives `--threads 1` by default, `--threads 4` with `FORK_THREADS=4` in the environment, and
    `--threads 0` with `FORK_THREADS=0` on the command line.
  - The CI fork job still runs `make ci-fork`, unchanged. It is now single-threaded, and nothing else about it changes.
- **Forge's retry options are not added.** The pinned forge (1.7.1, the CI pin) **has** `--fork-retries` and
  `--fork-retry-backoff`, but neither helps these suites:
  - **They require `--rpc-url`.** Without it, clap refuses: "the following required arguments were not provided:
    --rpc-url". `--rpc-url` would make every test start on a run-wide fork, and these suites do not use one.
  - **They do not reach `vm.createSelectFork` forks.** I measured this against a local endpoint that answers HTTP 429
    to everything (`ArgusV6DeployConfig`'s setUp fork, `--threads 1`). Every variant made **18 requests: 9 attempts
    about 0.8 s apart**, then failed:
    - no flag;
    - `--fork-retries 1 --fork-retry-backoff 100` and `--fork-retries 3 --fork-retry-backoff 2000`, each with a real
      `--rpc-url` and `--fork-block-number`;
    - `FOUNDRY_FORK_RETRIES` 0, 2 or 8, with `FOUNDRY_FORK_RETRY_BACKOFF` 100 or 3000.

### Item 6: `tools/mutate/mutate.py`

- **The old parser missed every fuzz and invariant kill.** The regex was `^\[FAIL[^\]]*\] (\w+)\(`. On forge 1.7.1,
  measured on a scratch suite (one unit test, two fuzz tests and one invariant, all failing), it found **1 of 4**
  names: the unit test. The two failure shapes it cannot read:
  - a fuzz FAIL's reason contains `counterexample: … args=[…]`, so a `]` comes before the name;
  - an invariant FAIL puts `[Sequence]` lines between `[FAIL: reason]` and ` name() (runs: …)`.
- **The new parser** starts at a `[FAIL` line. The first line ending in a `(gas: …)` or `(runs: …)` trailer names the
  test, and the name is the last `] name(` on that line whose remainder is the signature and trailer. It finds **4 of
  4**. A custom error (`ERC20InsufficientBalance(…)`) or a string argument containing `] z(` in the reason is not
  taken as the name (checked).
- **A fuzz-only kill is now recorded in full.** This is a kill where every failing test has a `runs:` trailer, i.e.
  only fuzz or invariant tests caught the mutant.
  - `results.json` gets every killer's name (not only the first 6), `fuzzOnly: true`, and `fuzzSeed`, the seed forge
    printed (`--fuzz-seed` reproduces it). The log line and the summary note carry the same.
  - A `KILLED` verdict with no parsed name writes the output tail to the log.
  - End-to-end through `run_target` on a scratch project: a mutant only a fuzz test catches gives `killedBy
    [testFuzz_halfNeverAbove]`, `fuzzOnly`, and the seed. A unit kill records as before.
- **Fork lists fail fast.** With `ARC_RPC_URL` unset, the runner refuses any selected list whose `tests` include a
  `/fork/` path. It names each list and path and exits 1 before any scratch clone (run directories 18 before, 18
  after).
  - Two of the 11 lists have one: `portal` (`test/p1d/fork/ArgusV6P1dFork.t.sol`) and `zap`
    (`test/p2b/fork/ArgusV6P2bFork.t.sol`). So `make mutate` (`--all`) now needs `ARC_RPC_URL`.
  - `--check` runs no forge and needs no RPC.

### Item 7: `approvePayoutRequest`

**Nothing builds it.** `grep -rl approvePayoutRequest` over `contracts-portal9/script`, `tools` and
`docs/portal9/deploy` (the Safe bundle generator, the deploy, canary and rehearsal tools, and the bundle files) finds
**0** files. The 8 files under `test/` call the registry directly. No Safe bundle or script calls it, so none needs the
third argument.

On this branch `approvePayoutRequest(address token, uint8 legIndex)` still takes two arguments
(`src/ArgusV6CreatorRegistry.sol:203`). W2's IA2-001 change is not here.

### Tests

**Offline** (`test/ia/IA3DeployChecks.t.sol`, in `make ci`): 22 → 28. The mock's singleton and handler stand-ins now
have code, and `_cfg` records each one's `codehash`.

| Test | Item | Shows |
|---|---|---|
| `test_IA_R3c_refusesOtherCodeAtTheSingleton` | 1 | other code, then no code, at a listed singleton (v1.4.1 and v1.5.0 shapes): only check 10 fails |
| `test_IA_R3c_refusesOtherCodeAtTheFallbackHandler` | 1 | other code, then no code, at the Safe's own handler: check 11; zero handler passes |
| `test_IA_R3c_refusesABadCodeHashConfig` | 1 | refusal: hash list length mismatch (singletons, handlers); a zero hash |
| `test_IA_R3c_refusesAModuleGuardSlotOnV141` | 2 | `vm.store` on a v1.4.1 Safe's module-guard slot: refused (passes before) |
| `test_IA_R3c_refusesAHotKeyAsAnOwner` | 3 | hot keys that are not owners pass; one that is an owner is refused (v1.4.1 and v1.5.0 shapes) |
| `test_IA_R3c_refusesABadHotKeyConfig` | 3 | refusal: a null hot key; the Safe as a hot key |
| `test_IA3_005_requireReadyRefusesANonSafe` (updated) | 1-3 | check 7 now passes on an empty slot; checks 10, 11, 12 fail |

**Fork** (`test/deploy/fork/SafeVersionsFork.t.sol`): 7 → 12, on Arc's real Safe contracts. Each change to a Safe's
owners is a Safe transaction with two owners' approvals.

| Test | Item | Shows |
|---|---|---|
| `test_IA_R3c_configCodeHashesAreTheLiveCode` | 1 | every config hash equals the live `codehash` at the pin |
| `test_IA_R3c_gateRefusesOtherCodeAtTheSingleton` | 1 | for each of the 4 singletons, `vm.etch` of its same-version sibling's code (Safe ↔ SafeL2) is refused with check 10's message (the views answer the same, so only the hash can fail); restored, it passes |
| `test_IA_R3c_gateRefusesOtherCodeAtTheFallbackHandler` | 1 | `vm.etch` of the other version's handler code, then a factory's code, at the Safe's own handler: check 11 refuses (v1.4.1 and v1.5.0); restored, it passes |
| `test_IA_R3c_gateRefusesTheModuleGuardSlotOnV141` | 2 | a real v1.4.1 Safe (plain and L2) with `vm.store` on the slot: refused; cleared, it passes |
| `test_IA_R3c_gateRefusesAHotKeyAsAnOwner` | 3 | the committed `hotKeys` is empty; a hot key added as an owner by a Safe transaction is refused, and removed it passes (v1.4.1 and v1.5.0) |
| `test_IA_R3b_gateRefusesAV150ModuleGuard` (updated) | 2 | the new check-7 message |

**The checker on the fork** (`ArgusV6DeployScripts.t.sol`, `checkerRefusesEachNewCheck`). Each new case counts
exactly 1 mismatch, and the run ends at 0:
- **Case 11:** the keeper is listed as a hot key, then made an owner by a Safe transaction. One mismatch; the same
  owner set without the listing: 0.
- **Case 12:** `vm.etch` of Safe v1.4.1's code at the test Safe's SafeL2 v1.4.1 singleton. One mismatch.

`_refuseSafesOnTheFork`'s one-singleton config now also gives one code hash.

### Results (this machine)

| Run | Result | Wall time |
|---|---|---|
| `forge build -D warnings` after items 1-3 | exit 0, no warnings (11 files) | 2 min 47 s |
| `test/ia/IA3DeployChecks.t.sol` | 28 passed, 0 failed | < 1 s |
| `env -u ARC_RPC_URL make ci`, HEAD | exit 0; **512 passed, 0 failed, 50 suites** (506 + 6); sizes and reqs pass | 3 min 35 s |
| `test/deploy/fork/*` `--threads 1`, after items 1-3 | **24 passed, 0 failed, 3 suites** (19 + 5) | 13 s |
| `test/deploy/fork/*` `--threads 1`, HEAD | 24 passed, 0 failed | 5 s |
| `make ci-fork`, HEAD (prints `forge test --match-path 'test/*/fork/*' --threads 1`) | exit 0; **135 passed, 0 failed, 20 suites** (warm RPC cache) | 32 s |
| `env -u ARC_RPC_URL make ci-fork` | exit 2 at `fork-env`, before the build (unchanged) | |
| `make mutate-check` | exit 0: 11 lists, 192 mutants, all valid | < 1 s |
| `env -u ARC_RPC_URL make mutate` / `mutate.py --target zap` | exit 1 / 1: refused, naming `portal` and `zap` / `zap`; no run directory | < 1 s |
| `forge fmt --check` on the 5 changed Solidity files | clean | |

No HTTP 429 in any run this time: every fork run was single-threaded on a warm cache.

### Questions

1. **The canary trader and the keeper are hot keys by M's definition.** Both are already `addresses.canaryTrader` and
   `addresses.keeper` in the same config. As built, they are refused as owners only if M also lists them in
   `hotKeys`. Should the gate add each one that is non-null automatically, so that a list left short cannot miss
   them?
2. **The anvil config at P7-prep (M's Q4 answer).** `measure.py --safe-only --write` writes only
   `portal9-deploy-config.json`: `CONFIG_PATH` is fixed and there is no `--config` flag. The anvil config also lacks
   the whole `safeChecks` block and `addresses.hotKeys`, so `_loadConfig` reverts on it today. Two options:
   - add a `--config <path>` flag to `measure.py` at P7-prep, which keeps "re-measure, don't copy";
   - point the run at the anvil node with the mainnet config path.

   I recommend the flag. Not done now, per the answer.
3. **Thread count for the fork lane on CI.** The local warm-cache run of the whole set took 32 s on one thread. IA-R3
   measured 5 min 13 s on a colder cache. CI starts cold each run, under the job's 60-minute timeout. Nothing measured
   suggests the timeout is at risk; I will report CI's first single-threaded wall time when it runs.
4. **Empty "Killed by" cells in the committed `SUMMARY.md`.** The old parser wrote it. **10 of its 187 KILLED rows**
   have an empty cell (counted with `grep`), for example BF5, X20 and R11. The old parser leaves the cell empty
   exactly when it cannot name any failing test, which is a fuzz-only or invariant-only kill, or a failure with no
   test line. Which of the two each row is, only a re-run shows. Regenerating is a full `make mutate` (hours, and now
   `ARC_RPC_URL`). Should it be regenerated in W1's or W2's next mutation run, or by me?

## IA-R3d (W3): two follow-ups

Same branch, from `2ea293ed`. Spec v2.24 §0.16 governs. Nothing was deployed, no key exists, nothing was pushed, and
no history was rewritten. RPC use was read-only (`https://5042.rpc.thirdweb.com` as `ARC_RPC_URL`,
`HOME=$TMPDIR/p9home`). These are untouched (`git diff --stat 2ea293ed HEAD` over them is empty): `src/`, `.github/`,
`tools/mutate/` and `docs/portal9/deploy/portal9-deploy-config.anvil.json` (P7-prep fills it).

### M's answers to the IA-R3c questions

| IA-R3c question | M's answer | Where |
|---|---|---|
| Q1 the canary trader and keeper as hot keys | The gate (`_safeChecks`) and the checker check `hotKeys` ∪ {`canaryTrader`, `keeper`}, each when non-null; duplicates are harmless. A null `canaryTrader` or `keeper` still refuses only at the canary | item 1 |
| Q2 the anvil config at P7-prep | Add `measure.py --config <path>` (default the mainnet config). `--write` and `--safe-only --write` read and write that path, keeping its addresses. Do not create or fill the anvil config now (P7-prep does) | item 2 |
| Q3 the fork lane's thread count on CI | Fine. Report CI's first single-threaded fork-lane wall time when it runs | question 1 below |
| Q4 the empty "Killed by" cells | IA-M regenerates `audit/mutation/SUMMARY.md` with its full `make mutate` on the merged tree (keyed `ARC_RPC_URL`). Nothing to do here | none |

### Commits

| # | Commit | Item |
|---|---|---|
| 1 | `c7989935` | Item 1: the gate and the checker treat a non-null `canaryTrader` / `keeper` as hot keys |
| 2 | `93a5301a` | Item 2: `measure.py --config`; the §5.1 input rows; `measure.py`'s `safeChecks._comment` for item 1 |
| 3 | this section | Report |

`measure.py` carries item 1's `_comment` text and item 2's flag. Both are in commit 2, so commit 1's committed config
`_comment` briefly runs ahead of the script that generates it. The §5.1 rows for both items are in commit 2 as well.

### Item 1: hot keys include the canary trader and the keeper

In `_safeChecks` (`script/Portal9DeployBase.sol`), check 12 now also fails when an owner equals a non-null
`c.canaryTrader` or `c.keeper`. Its message is now `Portal9: a config hotKeys entry, the canaryTrader or the keeper is
an owner of the Safe (7, IA-R3c)`. Nothing else changed:
- `N_SAFE_CHECKS` is still 13.
- A null address is skipped. `_requireCanary` still refuses it at the canary.
- A key that appears both in `hotKeys` and as `keeper` sets the same flag twice.

Text updated to match:
- the `Portal9Cfg.hotKeys` comment and the contract docs (`Portal9DeployBase`, `CheckPortal9`);
- `measure.py`'s `safeChecks._comment` and the committed config's copy of it, which is the same `json.dump(indent=2)`
  round trip. The item 2 proof below shows `measure.py --safe-only` now writes a `safeChecks` block equal to the
  committed one.
- §5.1 of `PORTAL9_DEPLOY_SCRIPTS_REPORT.md`: the Safe, Hot keys, Canary trader and Keeper rows.

### Item 2: `measure.py --config <path>`

The default is `CONFIG_PATH` (the mainnet config). The path is used in three places:
- `--safe-only --write` reads the file, replaces `safeChecks` and writes it back.
- A full `--write` keeps that file's `INPUT_ADDRESSES`, `CANARY_ADDRESSES` and `hotKeys`.
- The message names the file, relative to the repo if it is inside it.

`tools/deploy-config/README.md` gains one command line. Nothing else in `measure.py` changed.

### Tests

| Test | Kind | Shows |
|---|---|---|
| `test_IA_R3d_refusesAKeeperOwnerWithHotKeysEmpty` (`test/ia/IA3DeployChecks.t.sol`) | offline | With `hotKeys` empty, null and non-owner keepers and trader pass. A keeper that is an owner is refused with check 12 (v1.4.1 and v1.5.0 shapes), and so is a trader that is an owner, also when it is listed in `hotKeys` too. A duplicate that is not an owner passes |
| `test_IA_R3d_gateRefusesAKeeperOwnerWithHotKeysEmpty` (`test/deploy/fork/SafeVersionsFork.t.sol`) | fork, real SafeL2 v1.4.1 proxy | Checks that the committed `hotKeys` is empty and `keeper` is null. A keeper made an owner by a Safe transaction is refused with check 12's message. The same Safe with a null keeper passes. Removed, it passes |
| `checkerRefusesEachNewCheck` case 11 (`ArgusV6DeployScripts.t.sol`) | fork, checker | With `cfg.hotKeys` empty and `cfg.keeper` (`TEST_KEEPER`) an owner: **exactly 1 mismatch**. With `keeper` nulled: 0. The run still ends at 0 |

Case 11 had to change. Its old last assertion ("the same owner set, not listed as a hot key: 0") is what item 1 makes
false, because `cfg.keeper` was already `TEST_KEEPER`.

### Results (this machine)

| Run | Result | Wall time |
|---|---|---|
| `forge build` after item 1 | exit 0 | 3 min 48 s |
| `test/ia/IA3DeployChecks.t.sol` | 29 passed, 0 failed (28 + 1) | < 1 s |
| `env -u ARC_RPC_URL make ci` | exit 0; **513 passed, 0 failed, 50 suites** (512 + 1); sizes and reqs pass | 6 min 27 s |
| `test/deploy/fork/*` `--threads 1` | exit 0; **25 passed, 0 failed, 3 suites** (24 + 1) | 7 s |
| `forge fmt --check` on the 5 changed Solidity files | clean | |
| `measure.py --help` | exit 0; lists `--config CONFIG` (default `docs/portal9/deploy/portal9-deploy-config.json`) | |
| `measure.py --config <scratch copy> --safe-only --write` | exit 0 (block 23,926,200, 1 request, 10 cache hits). The copy was outside the repo, with stale `safeChecks` and a filled `keeper` and `hotKeys`. Afterwards its `safeChecks` equals the committed file's; its `keeper` and `hotKeys` are kept; every other key equals the committed file's; the committed file's SHA-256 is unchanged | 1 s |

No HTTP 429 in any run.

### Questions

1. **CI's first single-threaded fork-lane wall time (M's Q3).** It is not measured yet. This branch has not been
   pushed, so the fork lane has not run on CI. I will report it from the first CI run.

## IA-F3 (W3): IA-V-A's V-A-02, V-A-07, V-A-08, V-A-09

Branch `portal9/iaf-3` from `portal9/ia-fixed` (`75feed18`). Source:
`outputs/portal9-audit-log/IA_V_A.md` (IA3-003, IA3-005, V-A-02, V-A-07, V-A-08, V-A-09; tests A8, A10). Not pushed.

### Commits

| # | Commit | What |
|---|---|---|
| 1 | `7d270cda` | V-A-02 regression test alone, red on `75feed18` |
| 2 | `d3bf50de` | V-A-02 fix: check 14 (gate and checker), `measure.py`, the committed config's `safeChecks`, the offline tests re-scoped, two more fork tests |
| 3 | `1deb3c45` | V-A-09: runbook §5.4; V-A-02 in runbook §3.4 / §5.1 |
| 4 | `a75643c9` | V-A-08: the workflow header records the fork-PR path as accepted (comment only) |
| 5 | `6feb646c` | V-A-07 / A10: `tools/portal9-deploy` refuses other remapping settings; `IA3_003_build_env.sh` covers all 17 contracts |
| 6 | this section | Report |

### V-A-02 (Medium): the gate accepted a contract that is not a Safe

**Regression test first** (`test/deploy/fork/SafeProxyCodeFork.t.sol::test_IAVA_fork_gateAcceptsANonSafeWithSingletonInSlot0`,
IA-V-A A8; the name is IA-V-A's). The test builds `IAVASafeImpostor`:
- slot 0 holds Arc's SafeL2 v1.4.1 singleton, and every other call is delegated to it;
- its constructor runs the singleton's own `setup` (2-of-3 owners, the v1.4.1 handler);
- `exec(to, value, data)` lets one key make any call as the contract.

The test asserts that the contract passes each of the 13 checks of `75feed18`, and that the one key calls a target
as the "Safe". It then requires `requireReady` to revert with check 14's message. It runs the same steps for the other
three admitted singletons.

- **Red on `75feed18`** (commit 1, the fix absent): `[FAIL: next call did not revert as expected]`. All 13 asserted
  checks pass and the one-key call succeeds; only the refusal is missing.
- **Green after commit 2:** `[PASS]`.

**The fix.** `_safeChecks` (`script/Portal9DeployBase.sol`; it serves both the gate and the checker) gains check 13,
so `N_SAFE_CHECKS` goes from 13 to 14. It requires `extcodehash(safe)` to equal the config's
`safeChecks.proxyCodeHashes` entry whose `proxyVersions` entry is the version of the Safe's singleton. A Safe whose
singleton is not listed has no version, and check 13 fails.
- SafeProxy's runtime only delegates to slot 0, so once the code is fixed, the views the other 13 checks read are the
  singleton's own answers.
- `_loadConfig` fails closed when either key is absent.
- `_requireNonNull` requires at least one entry, one hash per version, no zero hash, and only 1.4.1 or 1.5.0.
- The failure message is `Portal9: the Safe's own code is not the config proxyCodeHashes entry of its singleton's version - not a SafeProxy (V-A-02)`.
- The checker's NatSpec is updated. It logs the new check like the others.

**Measured proxy hashes and their canonical match** (`measure.py --safe-only`; read-only, chain 5042):

| Version | SafeProxyFactory | Factory code hash = safe-deployments canonical | Runtime its `proxyCreationCode()` deploys | Real proxies on Arc (all equal) |
|---|---|---|---|---|
| v1.4.1 | `0x4e1DCf7A…ec67` | `0x50c3cdc4…3317`, yes | `0xd7d408ebcd99b2b70be43e20253d6d92a8ea8fab29bd3be7f55b10032331fb4c`, 171 bytes | 4 |
| v1.5.0 | `0x14F2982D…5e7b` | `0x967dae4c…4529`, yes | `0x4e381985ca68b3e5d27b4425fa581c19cf33146d3f887a3cfca96f55528ea46f`, 123 bytes | 9 |

- **safe-deployments records no proxy code hash.** Its `safe_proxy_factory.json` has only the factory's
  `codeHash`, and lists chain 5042 as "canonical" for both versions (fetched 2026-10-05). The proxy hash is therefore
  tied to safe-deployments through the factory, in three steps that must agree:
  1. the factory on Arc has the canonical code hash;
  2. the factory's `proxyCreationCode()`, run as an `eth_call` contract creation with each of the version's two
     singletons as the argument, deploys one runtime (the argument only fills slot 0);
  3. every real proxy found on Arc has that runtime.
- **The real proxies.** They come from a scan of both factories' `ProxyCreation` / `ProxyCreationL2` logs, back from
  block 24,429,489 in 446 chunks of 1,000 blocks (to 23,983,489): 13 proxies in all.
  - `measure.py` re-reads each one's creation log.
  - The code hashes are equal within each version, across both singletons. Eight proxies were created on the plain
    Safe singleton and now hold SafeL2 in slot 0; four were created on SafeL2; one stays on Safe.
  - All 13 postdate the 23,926,200 pin, so each is read at its creation block. SafeProxy's runtime has no
    SELFDESTRUCT and no SSTORE (disassembled), so its code cannot change after creation.
- **The config.** `safeChecks` gains `proxyVersions`, `proxyCodeHashes`, `proxyFactories`, `proxyFactoryCodeHashes`
  and `proxySamples`; its `_comment` describes check 14. The gate reads only `proxyVersions` and `proxyCodeHashes`.
- **`--safe-only --write`, scratch copy first.** On a copy of the committed config, only `safeChecks` changed, and
  every earlier `safeChecks` key kept its value. Then on the committed config: the result is byte-identical to the
  scratch copy, 38,344 bytes.

**The control tests re-scoped** (`IA3DeployChecks.t.sol:216` / `:221` on `75feed18`). Their names are kept, because
`AUDIT_TEST_INDEX.md` names them and `make ci`'s `audit-index --strict` requires every indexed function to exist.
- The old `IA3MockSafe` is now `IA3MockSafeSingleton`, a stand-in **singleton**. Every "Safe" in the suite is Arc's
  **real SafeProxy runtime** (the 171- and 123-byte codes above, as constants whose hashes `setUp` asserts), etched,
  with slot 0 pointing at the stand-in.
- So the two controls now pass a real SafeProxy over a stand-in singleton. That proves the gate's logic. That a real
  Safe passes is proved on Arc by `SafeVersionsFork::test_IA_R3b_gateAdmitsV141AndV150Proxies` and
  `SafeProxyCodeFork::test_IAF3_fork_configProxyCodeHashesAreTheFactoriesProxies`.
- The old mock's shape (a contract that answers the views itself) is `IA3SafeShapedNonProxy`. It is **refused**.
- No test asserts that a contract which is not a SafeProxy passes.

New tests:

| Test | Kind | Shows |
|---|---|---|
| `SafeProxyCodeFork::test_IAVA_fork_gateAcceptsANonSafeWithSingletonInSlot0` | fork, 4 real singletons | V-A-02's contract passes checks 0-12 and acts with one key; refused by check 13 (red on `75feed18`) |
| `SafeProxyCodeFork::test_IAF3_fork_configProxyCodeHashesAreTheFactoriesProxies` | fork | Proxies created at the pin by each version's canonical factory, one per singleton, have the config's hash and pass all 14 |
| `SafeProxyCodeFork::test_IAF3_fork_gateRefusesAV130FactoryProxyOfAV141Singleton` | fork | A real Safe on SafeL2 v1.4.1, created by the v1.3.0 factory: passes 0-12, refused by check 13 alone |
| `IA3DeployChecks::test_IAF3_refusesASafeShapedContractThatIsNotAProxy` | offline | The IA-R3 controls' old mock passes 0-12 and is refused by check 13, on each version |
| `IA3DeployChecks::test_IAF3_refusesTheOtherVersionsProxyCode` | offline | A v1.5.0 proxy runtime over the v1.4.1 singleton, and the reverse: refused |
| `IA3DeployChecks::test_IAF3_refusesOtherCodeAtTheSafe` | offline | The v1.4.1 runtime one byte short: refused; restored: passes |
| `IA3DeployChecks::test_IAF3_refusesABadProxyCodeHashConfig` | offline | Empty, wrong length, zero hash, version 1.3.0: refused. Only the v1.5.0 hash recorded: a v1.4.1 Safe fails check 13 |

Changed for the proxy design: `test_IA_R3c_refusesOtherCodeAtTheSingleton`.
- Its "other code" is now the stand-in's sibling (`IA3MockSafeSingletonSibling`), which still answers every view, so
  only check 10 fails.
- In its no-code case the proxy delegates to nothing, so check 0 fails first. The test asserts that check 10 also
  fails and that the gate reverts.

### V-A-09: the Safe's `approvePayoutRequest` procedure

Runbook §5.4 (`PORTAL9_DEPLOY_SCRIPTS_REPORT.md`):
1. Read `pendingRequest(token, leg)` and `payeesOf(token)`.
2. Review that wallet out of band, all 40 hex characters.
3. Build `approvePayoutRequest(token, leg, <that wallet>)` with all three arguments. The third is copied from the
   read. Each signer re-reads before signing.
4. A reverted Safe transaction is **discarded, never executed later**. With `safeTxGas` 0 the whole `execTransaction`
   reverts, so the nonce is not used and the signed transaction stays executable. The runbook therefore has the Safe
   burn the nonce at once with a rejection, then start again.

**Nothing builds the call.** `grep -rn approvePayoutRequest contracts-portal9/script tools docs/portal9/deploy` finds
0 lines, so no bundle or script needs the third argument.

### V-A-07 / A10: the remapping guarantee and the environment

**`tools/portal9-deploy`.** Before any subcommand, it resolves `forge config --json` in `contracts-portal9`, with the
caller's environment. It refuses (exit 1, before any build or write) unless the result has
`auto_detect_remappings = false` and **exactly** foundry.toml's 8 remappings. Measured with forge 1.7.1, these
settings each undo the fix without touching foundry.toml:
- `FOUNDRY_AUTO_DETECT_REMAPPINGS=true` resolves 15 remappings;
- `FOUNDRY_REMAPPINGS` is read even with auto-detection off;
- a root `remappings.txt` is read even with auto-detection off (8 → 9).

So the tool checks the resolved list, not only the flag.

**`test/ia/IA3_003_build_env.sh`** now covers **all 17** deployed contracts:
- the 16 stage-A contracts from the plain build;
- the Portal from the build linked to each variant's own LaunchMath CREATE2 address (from the committed config).

For every one of the 17, A == B == C byte for byte, the D control differs (8 vs 15 remappings), and A embeds exactly
foundry.toml's remappings (the Portal: one library, `0xccaaf852…389b`).

**New case E:**
- E1: `FOUNDRY_AUTO_DETECT_REMAPPINGS=true tools/portal9-deploy predict`;
- E2: `FOUNDRY_REMAPPINGS`;
- E3: a `remappings.txt`, in a tool copy whose `contracts-portal9` is copy B.

Each is refused, exit 1. The control passes in the clean environment. `docs/portal9/deploy` is unchanged (hashed
before and after). Exit 0, 1 min 14 s.

`make ci` still does not run the script (IA-V-A's third note); see question 2.

### V-A-08: the fork-PR path

The path is unchanged. The header of `.github/workflows/portal9.yml` now records it as **accepted**. A fork PR's
`fork` check is green with nothing run, so it is never evidence. The fork suites count only from a run on a branch of
this repository, or from a local `make ci-fork`.

### Results (this machine)

| Run | Result | Wall time |
|---|---|---|
| `SafeProxyCodeFork.t.sol` at commit 1 (fix absent) | **1 failed**: `[FAIL: next call did not revert as expected] test_IAVA_fork_gateAcceptsANonSafeWithSingletonInSlot0` | < 1 s |
| `test/ia/IA3DeployChecks.t.sol` | **33 passed**, 0 failed (29 + 4) | < 1 s |
| `test/deploy/fork/*` `--threads 1`, HEAD | exit 0; **28 passed, 0 failed, 4 suites** (`ArgusV6DeployConfig` 5, `SafeProxyCodeFork` 3, `SafeVersionsFork` 13, `ArgusV6DeployScripts` 7); after commit 2 before the two extra fork tests, 26 / 26 | 3 s (warm build) |
| `bash test/ia/IA3_003_build_env.sh` | exit 0; 17 / 17; E1-E3 refused | 1 min 14 s |
| `measure.py --safe-only --write` (scratch copy, then the committed config) | exit 0 both; byte-identical; 48 requests on the first run, then from the cache | 13 s / < 1 s |
| `env -u ARC_RPC_URL make ci`, HEAD | exit 0; **543 passed, 0 failed, 57 suites**; sizes, reqs and `audit-index --strict` (238 rows, 39 files) pass | 15 min 45 s (full-line invariants included) |
| `forge fmt --check` on the 4 changed Solidity files | clean | |

No HTTP 429 in any run.

### Questions

1. **New, not fixed here: a real SafeProxy can hide a module (or an owner).** Safe's `setup(owners, threshold, to,
   data, …)` delegatecalls `to` with `data`. At least 8 of the 13 real proxies above used that delegatecall, to move
   slot 0 to SafeL2.
   - A creator can use it to write `modules[KEY] = 1` without linking KEY from the sentinel.
   - `getModulesPaginated` then reports no module, but `execTransactionFromModule` accepts KEY.
   - The same works for an unlinked owner entry: `checkSignatures` reads `owners[x] != 0`; `getOwners` walks the list.
   - **Measured** (a scratch fork test, not committed; it would assert that a backdoored Safe passes): a real v1.4.1
     proxy from the canonical factory, set up this way on SafeL2, passes all 14 checks. KEY alone then calls a target
     as the Safe.
   - It is V-A-02's class with the same cell (Critical × Unlikely): the config must name a Safe that someone else
     created. Storage cannot detect it, because mappings are not enumerable.
   - One fix: the gate or the checker requires the Safe's creation to show `setup` with `to` = zero or a recorded
     SafeToL2Setup. Checking this needs the creation transaction, so it would live in `measure.py` or the runbook, not
     in forge.
   - Alternatively the runbook requires that the team create the Safe itself, through the Safe UI, and record its
     creation transaction. Which do you want?
2. **`IA3_003_build_env.sh` is still outside `make ci`.** It now takes ~70 s and writes only under `$TMPDIR`. Add a
   `make build-env` target, run by `make ci`? It needs rsync and three project copies (lib/ included).
3. **`AUDIT_TEST_INDEX.md` / `AUDIT_CHANGELOG.md`** (not mine to edit) need, for IA-M or AL:
   - the two re-scoped controls described as "real SafeProxy runtime, stand-in singleton", not "mock Safe";
   - rows for the 3 `SafeProxyCodeFork` and 4 `IA3DeployChecks` IA-F3 tests;
   - the IA-F3 entry.
4. **The anvil rehearsal config has no `safeChecks`** (pre-existing since IA3-005, not changed here). `_loadConfig`
   reverts on it, so `tools/portal9-rehearsal` cannot run until it gets a `safeChecks` block (now with the proxy keys)
   and a real Safe. Fill it at the P7-prep re-run?

## IA-F3b (W3): the Safe that hides a module through `setup`'s delegatecall

Branch `portal9/iaf-3`, on top of `e66bbf19`. Source: IA-F3 question 1 above. M's grade: **Medium**, the same cell as
V-A-02, fixed before G-IA. Not pushed.

### Commits

| # | Commit | What |
|---|---|---|
| 1 | `418119e6` | Regression first: the PoC as a fork test, and its calldata exported as a fixture |
| 2 | `334352d8` | `tools/deploy-config/safe_creation.py`: the creation-transaction check. `measure.py`, `rpc.py`, the config (`addresses.safeCreationTx`, `safeChecks.toL2Setups*`), `tools/portal9-deploy safe-creation`, 35 Python tests |
| 3 | `f5022c21` | Gate check 15: the Safe's `nonce()`; `--safe-nonce` in the tool; offline and fork tests |
| 4 | `3932bce6` | Runbook §3.4 / §5.1 / §5.3 |
| 5 | this section | Report |

### The regression test (commit 1)

`test/deploy/fork/SafeSetupDelegatecallFork.t.sol::test_IAF3b_fork_hiddenModulePassesEveryOnChainCheck`, on Arc at
the pin. It is the IA-F3 scratch PoC, now committed, and it now covers both versions.
- The Safe is a **real** SafeProxy, created by its version's canonical factory the way the Safe UI does it
  (`createProxyWithNonce` + `setup`): SafeL2, 2-of-3, its version's handler.
- One thing differs: `setup`'s `(to, data)` delegatecalls a writer, and the writer stores `modules[KEY] = 1` without
  linking `KEY` from the sentinel.
- The test asserts all of the following, on v1.4.1 and v1.5.0:
  - the Safe's code is the config's proxy hash;
  - `nonce()` is 0;
  - `getModulesPaginated` lists nothing;
  - **every check of the gate passes** (14 at commit 1; all 15 after commit 3, because the length is read
    dynamically), and `requireReady` does not revert;
  - `isModuleEnabled(KEY)` is true;
  - `KEY` alone calls `execTransactionFromModule`, and the target sees the Safe as the caller.
- **The test asserts that the hole exists on chain, by design.** Mappings are not enumerable, so nothing the gate can
  read on chain shows the entry. The fix is off chain (commit 2). The test is green on every commit.

`test_IAF3b_fork_exportPocFixture` logs the v1.4.1 creation as `IAF3B_POC` lines and pins the calldata's keccak-256
(`0xcabe21d1…36f7`). `tools/deploy-config/fixtures/make_poc_fixture.py` runs the test and writes
`fixtures/poc-hidden-module-v141.json` in the shape `eth_getTransactionByHash` / `eth_getTransactionReceipt` return.
It is not a mined transaction, so its `hash` is a stand-in, labelled as one.

### Measured first: the 13 real creations (`safe_creation.py --samples`)

Read-only, chain 5042, each `measure.py` `SAFE_PROXY_SAMPLES` proxy. The tool finds its `ProxyCreation` log, fetches
the transaction and receipt, decodes them, and runs the full verifier on each.

| # | v | proxy | block | tx | call | singleton | setup (to, data) | handler | payment / receiver | Safe logs | verdict |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | 1.4.1 | `0x602b3617b56f43b99a53d164cc476f48376267e2` | 24,389,810 | `0x4c636e7c…` | createProxyWithNonce (to = factory) | Safe | SafeToL2Setup, setupToL2(0x29fcb43b…) | 0xfd0732dc… | 0 / zero | ChangedMasterCopy + SafeSetup | admitted |
| 2 | 1.4.1 | `0x3c84978a2427c4056ea67265ab5e6e34d910cb0c` | 24,196,100 | `0xa2cd5e8f…` | createProxyWithNonce + 32-byte 0x5afe00… suffix (to = factory) | SafeL2 | none | 0xfd0732dc… | 0 / zero | SafeSetup | admitted |
| 3 | 1.4.1 | `0x8798245d1606712828731a238e5414eefbbbb59c` | 23,984,392 | `0xa2dd218e…` | createProxyWithNonce (to = factory) | SafeL2 | none | 0xfd0732dc… | 0 / zero | SafeSetup | admitted |
| 4 | 1.4.1 | `0x544ebf74b3c00b5db21e365b5258a589451529e4` | 23,984,396 | `0x0e0ac580…` | createProxyWithNonce (to = factory) | SafeL2 | none | 0xfd0732dc… | 0 / zero | SafeSetup | admitted |
| 5 | 1.5.0 | `0x9f1e49735b43af3ff923d186c57b3b43bc980768` | 24,424,743 | `0x0dd564bc…` | createProxyWithNonce (to = factory) | Safe | SafeToL2Setup, setupToL2(0xedd160fe…) | 0x3efcbb83… | 0 / 0x5afe7a11e7000000000000000000000000000000 | SafeSetup + ChangedMasterCopy | admitted |
| 6 | 1.5.0 | `0x629513efef94b9e8c241b85dbd23a276ad9f8c66` | 24,392,241 | `0xe314f965…` | createProxyWithNonce (to = factory) | Safe | SafeToL2Setup, setupToL2(0xedd160fe…) | 0x3efcbb83… | 0 / 0x5afe7a11e7000000000000000000000000000000 | SafeSetup + ChangedMasterCopy | admitted |
| 7 | 1.5.0 | `0xc8790966c69b0c69839f0b394a03c3dd2b995ecb` | 24,391,485 | `0x9aef0c34…` | createProxyWithNonce (to = factory) | Safe | SafeToL2Setup, setupToL2(0xedd160fe…) | 0x3efcbb83… | 0 / 0x5afe7a11e7000000000000000000000000000000 | SafeSetup + ChangedMasterCopy | admitted |
| 8 | 1.5.0 | `0x2d79174325d5b6560b3dfa640cccca37347003ef` | 24,382,158 | `0x90c7b87f…` | createProxyWithNonce (to = factory) | Safe | SafeToL2Setup, setupToL2(0xedd160fe…) | 0x3efcbb83… | 0 / 0x5afe7a11e7000000000000000000000000000000 | SafeSetup + ChangedMasterCopy | admitted |
| 9 | 1.5.0 | `0x5905ef0d67cf4d3401623dcc9456e50dcfdc3652` | 24,379,577 | `0xc5796e3b…` | createProxyWithNonce (to = factory) | Safe | SafeToL2Setup, setupToL2(0xedd160fe…) | 0x3efcbb83… | 0 / 0x5afe7a11e7000000000000000000000000000000 | SafeSetup + ChangedMasterCopy | admitted |
| 10 | 1.5.0 | `0x72bb8416eefe38fe76a4568ed826359ac5253db1` | 24,373,084 | `0x6ef85003…` | createProxyWithNonce (to = factory) | Safe | SafeToL2Setup, setupToL2(0xedd160fe…) | 0x3efcbb83… | 0 / 0x5afe7a11e7000000000000000000000000000000 | SafeSetup + ChangedMasterCopy | admitted |
| 11 | 1.5.0 | `0x54030de9e5ac2de5e9d1e073a914b527a314c7d3` | 24,249,203 | `0xf4bc9223…` | createProxyWithNonce (to = factory) | Safe | SafeToL2Setup, setupToL2(0xedd160fe…) | 0x3efcbb83… | 0 / 0x5afe7a11e7000000000000000000000000000000 | SafeSetup + ChangedMasterCopy | admitted |
| 12 | 1.5.0 | `0x81d228d042fe451e9b0fe63ad782d4f30f2f3259` | 24,103,208 | `0xec47eb05…` | createProxyWithNonce (to = factory) | SafeL2 | none | 0x3efcbb83… | 0 / zero | SafeSetup | admitted |
| 13 | 1.5.0 | `0x83c0608f4695e82b6658757f9a0b658001a73a73` | 24,044,619 | `0x0cdfff33…` | createProxyWithNonce (to = factory) | Safe | none | zero | 0 / zero | SafeSetup | admitted |

13 / 13 admitted

- **13 / 13 are direct calls to the canonical factory, `createProxyWithNonce`, and 13 / 13 are admitted.** None used
  `createChainSpecificProxyWithNonce`, the v1.5.0 `…L2` variants, a relayer, or MultiSend.
- **`(to, data)`:** 8 used SafeToL2Setup, each with data exactly `setupToL2(<that version's SafeL2>)` on the
  plain Safe singleton: 1 on v1.4.1 and 7 on v1.5.0. 5 used none (`to` = 0, empty data): 4 created directly on
  SafeL2 (3 on v1.4.1, 1 on v1.5.0), and 1 on the v1.5.0 plain Safe, which stays there.
- **The Safe UI's standard path passes.** The recent v1.5.0 creations (7 of 9 v1.5.0) are SafeToL2Setup with
  `paymentReceiver` `0x5afe7a11e7…` and payment 0. With payment 0 the receiver is inert, so it is admitted and printed.
- **SafeToL2Setup is canonical on Arc:**
  - safe-deployments `safe_to_l2_setup.json` lists chain 5042 as "canonical" for v1.4.1 (`0xBD89…dc54`) and v1.5.0
    (`0x900C…D82a`), fetched 2026-10-05;
  - the runtime code hash on Arc equals the canonical `codeHash` for both, at the pin (23,926,200) and at the head
    (24,437,354): `0x2f25df28…274b` and `0xf6034d84…8f18`. Both are 820 bytes.
- **One finding the strict decoder caught:** sample 2 (`0x3c84…0cb0c`) carries **32 bytes after
  `createProxyWithNonce`'s canonical arguments**: `0x5afe00` followed by 29 ASCII hex characters, a Safe{Wallet}
  on-chain identifier. The factory never reads past its arguments, so the suffix is inert.
  - Admitted only in that shape: prefix `0x5afe`, at most 64 bytes, on the outer call only. The initializer must be
    byte-exact canonical. The suffix is printed.
  - Any other suffix is refused (`test_suffixNotASafeIdentifier`).
- The Safe's logs are `SafeSetup` alone, or `SafeSetup` + `ChangedMasterCopy`. The order differs by version (v1.4.1
  emits `ChangedMasterCopy` first), so the verifier counts the logs and does not depend on their order.

### The creation-transaction check (commit 2): `tools/deploy-config/safe_creation.py`

**Placement:** `tools/deploy-config`, beside `measure.py`, whose `rpc.py` (read-only, cached, fallbacks) and
`SAFE_PROXY_SAMPLES` it reuses. `tools/portal9-deploy` calls it as the `safe-creation` subcommand, and `check` runs it
before the forge checker. The tool sees no key and sends nothing.
- `rpc.py`: `eth_getTransactionByHash` and `eth_getTransactionReceipt` are added to the read-only allowlist.
- The deploy check reads both **uncached**. `--samples` may use the cache.

**What it requires** (any failure exits 1, and every failure is printed):
1. `addresses.safe` and `addresses.safeCreationTx` are non-null, and the hash is 32 bytes. **A null value refuses
   before any RPC read.**
2. The RPC's `eth_chainId` and the transaction's `chainId` are the config's (5042). The receipt has status `0x1`, and
   the value is 0.
3. `tx.to` is a `safeChecks.proxyFactories` entry, and its live code hash is the `proxyFactoryCodeHashes` entry. That
   entry's `proxyVersions` value is the version.
4. The selector is `createProxyWithNonce` or `createChainSpecificProxyWithNonce`, and the arguments re-encode byte
   for byte (plus at most the identifier suffix above). The singleton is a `singletons` entry of that version.
5. The initializer is `setup(...)`, byte-exact canonical, with these values:
   - `(to, data)` = `(0, empty)`, **or** `to` = that version's `toL2Setups` entry, with its live code hash equal to
     `toL2SetupCodeHashes` (= safe-deployments), data **exactly** `setupToL2(<that version's SafeL2>)`, and the
     singleton the version's plain Safe;
   - `fallbackHandler` zero or the version's `fallbackHandlers` entry;
   - `payment` 0 and `paymentToken` 0. M asked for `payment == 0`. `paymentToken == 0` is stricter, holds on 13 / 13,
     and is inert when payment is 0 anyway.
6. Logs:
   - **no log from any contract** other than the factory and the Safe;
   - the factory emits exactly one `ProxyCreation(addresses.safe, singleton)`;
   - the Safe emits exactly one `SafeSetup(factory, owners, threshold, to, fallbackHandler)` equal to the decoded
     call, exactly one `ChangedMasterCopy(<SafeL2>)` when SafeToL2Setup ran (none otherwise), and **nothing else**.

**Config:**
- `addresses.safeCreationTx` is added, `null`, after `safe`. `measure.py --write` keeps it, like the other input
  addresses.
- `safeChecks` gains `toL2Setups`, `toL2SetupVersions` and `toL2SetupCodeHashes`, which `measure.py --safe-only`
  measures against the canonical hashes. Its `_comment` describes the off-chain check.
- `--safe-only --write` ran on a scratch copy first: only `safeChecks` changed, and in it only those three keys and
  `_comment`. Then it ran on the committed config, byte-identical to the scratch copy (39,134 bytes). Adding
  `safeCreationTx` makes 39,162 bytes. The Solidity side never reads the new keys.

**Live runs (read-only):**
- `tools/portal9-deploy safe-creation` on the committed config: refused, exit 1, "addresses.safe is null" and
  "addresses.safeCreationTx is null".
- On a scratch config naming sample 10 (`0x72bb…3db1`, v1.5.0, SafeToL2Setup) and its transaction: `Safe creation
  verified`, exit 0.
- The same transaction against another Safe address (`0x5403…c7d3`): refused, exit 1, with four failures (logs from
  another contract, `ProxyCreation`, `SafeSetup`, `ChangedMasterCopy`).

**Python tests** (`python3 -m unittest discover -s tools/deploy-config -p 'test_*.py'`): **35 passed**, offline. The
fixtures are 4 real Arc creations (v1.4.1 plain, v1.4.1 SafeToL2Setup, v1.5.0 SafeToL2Setup, and the v1.4.1
identifier-suffix creation) plus the PoC. Each refusal case is a clean creation with exactly one change.
`test_rewriteIsIdentityWithNoChange` proves that the mutation helper alone changes nothing.
- **Admitted (5):** a clean plain setup; a clean SafeToL2Setup setup on v1.5.0 and on v1.4.1; the identifier suffix;
  the identity check.
- **Refused (27):**
  - **the PoC's calldata, with exactly one failure** (`setup DELEGATECALLs 0x…f3b0f3b0 with 36 bytes`): the proxy,
    factory and singleton are all real;
  - the PoC's data with `to` = 0;
  - the factory: wrong factory (v1.3.0), a contract creation, the factory's code hash, another factory function;
  - the singleton: wrong singleton (the other version's), an unlisted singleton;
  - the payment: non-zero payment, non-zero paymentToken;
  - the other version's handler;
  - SafeToL2Setup: another target, trailing data, the other version's SafeToL2Setup, its code hash, SafeToL2Setup on
    the L2 singleton;
  - a non-identifier suffix, a non-canonical initializer;
  - the logs: an extra Safe log (`EnabledModule`), a second `SafeSetup`, a missing `ChangedMasterCopy`, a log from
    another contract;
  - another Safe address, a failed receipt, another chain, a missing receipt, a config without `toL2Setups`.
- **Config inputs (3):** the committed config's null value is refused; a malformed hash is refused; `main()` exits 1
  while the value is null, before any RPC read.

### Check 15: the Safe's nonce (commit 3)

`_safeChecks` gains a check at index 14, the 15th, so `N_SAFE_CHECKS` goes from 14 to 15:
- the check: `nonce()` (staticcall; a revert fails it) `== _expectedSafeNonce()`;
- the message: `Portal9: the Safe's nonce() is not the expected number of executed Safe transactions (0 at stages A
  and B; PORTAL9_SAFE_NONCE for the checker and the canary) (IA-F3b)`.

`_expectedSafeNonce()` is virtual:
- **`DeployPortal9Line` (stage A) and `DeployPortal9Portal` (stage B) override it to 0.** The Safe's first
  transaction is bundle 1 (§5.3 step 6), so at both stages its storage is exactly what the verified creation wrote.
- **Every other entry point reads `PORTAL9_SAFE_NONCE`:** `CheckPortal9`, `CheckPortal9Portal`, and the canary
  scripts through `_ctx`. Unset, it returns `type(uint256).max`, which no Safe's nonce reaches, so the check **fails
  closed**.
- `tools/portal9-deploy check` **requires** `--safe-nonce N`, and `bundle --rpc-url` needs it too. The tool clears
  any `PORTAL9_SAFE_NONCE` already set in the shell and passes only the flag's value to forge.

**The count the checker requires** (runbook §5.3 step 10, derived step by step). Each Transaction Builder batch is one
Safe transaction (MultiSendCallOnly):

| Point | Safe transactions so far | Where it comes from |
|---|---|---|
| stages A, B (steps 4, 5) | **0** | nothing before bundle 1; compiled in |
| checker, step 10; canary batches, step 12.2 | **3** | step 6 bundle 1, step 8 bundle 2, step 9 `setSignerSet` (step 7 is a transfer *to* the Safe: none) |
| canary trades / status / crank, steps 12.5-12.7 | **11** | + step 12.3's seven canary files + step 12.4's fund |
| checker before the unpause, step 12.11 | **12** | + step 12.8's claims |

Each rejection the Safe executes adds one (§5.4 burns a nonce this way), and each is recorded in the session log. A
Safe transaction that reverts as a whole uses no nonce.

**Offline tests** (`IA3DeployChecks.t.sol`, +4). The stand-in singleton gains `nonce()` / `setNonce`, and the
non-proxy shape answers `nonce()` 0.

| Test | Shows |
|---|---|
| `test_IAF3b_refusesASafeThatHasExecutedATransaction` | v1.4.1 and v1.5.0: nonce 0 passes all 15; nonce 1 passes 0-13 and is refused by check 14 alone |
| `test_IAF3b_requiresExactlyTheExpectedCount` | expected 3: nonce 0, 2 and 4 refused, 3 passes |
| `test_IAF3b_refusesANonceViewThatReverts` | refused |
| `test_IAF3b_stagesExpectZeroOthersReadPortal9SafeNonce` | unset: `type(uint256).max` and the check fails; set to 7: the default reads 7; **stage A's and stage B's own contracts return 0 while it is 7**; end to end, 7 passes and 6 fails |

**Fork tests** (`SafeSetupDelegatecallFork.t.sol`, +2):

| Test | Shows |
|---|---|
| `test_IAF3b_fork_nonceRefusesAModulePlantedAfterCreation` | **Why check 15 is needed alongside the creation check.** A clean creation (one `safe_creation.py` admits), then one 2-of-3 Safe transaction that delegatecalls the same writer. The module is planted and invisible, and checks 0-13 still pass. Check 14 refuses it alone, on v1.4.1 and v1.5.0 |
| `test_IAF3b_fork_nonceMustEqualTheExpectedCount` | A real Safe after 3 Safe transactions: expected 2 and 4 refused, 3 passes |

**Existing tests that send real Safe transactions now state their count**
(`h.setExpectedSafeNonce(n)` after each `_safeExec`). Each harness overrides `_expectedSafeNonce` with a value the test
sets, defaulting to the stages' 0.
- Five `SafeVersionsFork` tests, and `checkerRefusesEachNewCheck`.
- `safeBundleThenChecker` now also asserts that the checker reports the unexpected Safe transaction: **3** mismatches
  (the tamper, the module, the nonce) before the count is set, and the existing 2 after.
- No assertion was weakened. `SafeProxyCodeFork`'s "all 14" assertion becomes "all 15".

### Runbook (commit 4)

- **§5.1:**
  - the Safe row: **the team creates the Safe itself in the Safe UI on Arc, with nothing else in that
    transaction** (no other call batched, no setup module or transaction added in the UI), and its nonce is 0 until
    bundle 1;
  - a new row, `addresses.safeCreationTx`: committed `null`, refused while null, kept by `measure.py --write`.
- **§5.3:**
  - step 1: create the Safe and record its hash;
  - **step 4 starts with `tools/portal9-deploy safe-creation --rpc-url "$ARC_RPC_URL"`, which must print `Safe
    creation verified`. A refusal is a stop:** create a new Safe and start again from step 1. Nonce 0 at stages A
    and B is stated;
  - step 10: `--safe-nonce 3`, with the count table above in prose;
  - step 12.2: `--safe-nonce 3`;
  - steps 12.5-12.7: `PORTAL9_SAFE_NONCE=11`;
  - step 12.11: `--safe-nonce 12`.
- **§3.4:** check 15, and what no on-chain check can see.
- **Fail closed, and where that stops:**
  - the off-chain check fails closed (null, missing or any mismatch exits 1), and `check` runs it before the forge
    checker;
  - **stage A itself is a raw `forge script`, which cannot fetch a transaction**, so step 4's order is a runbook rule,
    not a mechanism. What forge does enforce at stages A and B is the nonce. See question 1.

### Results (this machine)

| Run | Result | Wall time |
|---|---|---|
| `SafeSetupDelegatecallFork` at commit 1 | 2 passed. The regression **passes**: the backdoored Safe passes all 14 checks and `KEY` acts as the Safe; the export matches the pinned hash | < 1 s |
| `safe_creation.py --samples` | 13 / 13 decoded and admitted (table above) | < 10 s |
| Python unit tests | **35 passed**, 0 failed | < 1 s |
| `test/ia/IA3DeployChecks.t.sol` | **37 passed**, 0 failed (33 + 4) | < 1 s |
| `test/deploy/fork/*` `--threads 1`, HEAD | exit 0; **32 passed, 0 failed, 5 suites**: `ArgusV6DeployConfig` 5, `SafeProxyCodeFork` 3, `SafeSetupDelegatecallFork` 4, `SafeVersionsFork` 13, `ArgusV6DeployScripts` 7 | 6 s (warm build) |
| `env -u ARC_RPC_URL make ci`, HEAD `3932bce6` | exit 0; **547 passed, 0 failed, 57 suites** (543 + 4); the size gate, reqs and `audit-index --strict` (238 rows, 39 files, 0 misses) pass | 5 min 49 s (warm build, full-line invariants included) |
| `measure.py --safe-only --write` (a scratch copy, then the committed config) | exit 0 both; byte-identical | < 1 s (cache) |
| `tools/portal9-deploy safe-creation`, live | committed config: refused, exit 1; sample 10: verified, exit 0; the same transaction against another Safe: refused, exit 1 | seconds |
| `forge fmt --check` on the 9 changed Solidity files | clean (`script/CanaryPortal9.s.sol` has a fmt diff from before this branch; not touched) | |

No HTTP 429 in any run.

### Questions

1. **Stage A cannot itself enforce step 4's order.** Stage A is a raw `forge script`, and forge cannot fetch a
   transaction, so "safe-creation passed before stage A" is a runbook rule. Forge does enforce nonce 0 at stages A and
   B, which still lets a backdoored creation through. Two ways to make it mechanical:
   - (a) the gate also requires `addresses.safeCreationTx` to be non-null, so a forgotten hash is refused. Cheap,
     but every offline test config needs the field;
   - (b) the gate re-verifies the transaction through `vm.rpc("eth_getTransactionReceipt", …)`, duplicating the
     Python in Solidity.

   I recommend (a) and keeping the Python as the verifier. Which do you want, if either?
2. **The Python tests are outside `make ci`** (the Makefile is not mine). Add a target that runs
   `python3 -m unittest discover -s ../tools/deploy-config -p 'test_*.py'`, called by `make ci`? It is stdlib only,
   offline, and takes < 1 s.
3. **`tools/portal9-rehearsal` (not mine) needs, at the P7-prep re-run** (with your Q4 answer's `safeChecks`):
   - `PORTAL9_SAFE_NONCE` for its checker and canary runs (11 / 12 there, as in §5.3);
   - an anvil Safe creation transaction in the anvil config's `addresses.safeCreationTx`;
   - the new `safeChecks.toL2Setups*` keys.

   The fallback `CanaryPortal9Claim` script, off the runbook path, needs `PORTAL9_SAFE_NONCE` too (11 if it
   replaces the Safe's claims batch).
4. **The Safe{Wallet} identifier suffix.** I admit 32 bytes after `createProxyWithNonce`'s arguments only in its
   measured shape (`0x5afe…`, at most 64 bytes, outer call only). It is inert, and refusing it could force a new
   Safe if the UI adds it. Keep it, or require no suffix at all?
5. **For IA-M2** (`AUDIT_TEST_INDEX.md` / `AUDIT_CHANGELOG.md`, not mine), the new tests:
   - `SafeSetupDelegatecallFork`: 4 tests;
   - `IA3DeployChecks`: 4 `test_IAF3b_*` tests;
   - `test_safe_creation.py`: 35 tests;
   - the IA-F3b entry.

   `SafeProxyCodeFork::test_IAF3_fork_configProxyCodeHashesAreTheFactoriesProxies` now asserts "all 15".
6. **Owners, not only modules.** The regression plants a module. An unlinked owner entry uses the same mechanism, and
   the creation check refuses every `setup` delegatecall target except SafeToL2Setup, so no separate owner test was
   added. Do you want one anyway?

## IA-F3b follow-ups (IA-M2 Part A, W3)

Branch `portal9/iaf-3`, on top of `a074059d`, one commit. Source: M's answers to the IA-F3b questions above. Not pushed.

### M's answers

| Q | Answer | Done here |
|---|---|---|
| 1 | (a): the gate refuses a null `addresses.safeCreationTx` whenever `addresses.safe` is set, at every stage | yes, below |
| 2 | The Python tests (safe_creation, measure, eventscan) run as part of `make ci` | yes: `make pytests`; eventscan's directory is added at the IA-M2 merge (it is not on this branch) |
| 3 | `tools/portal9-rehearsal`'s needs are handled at the P7-prep re-run | recorded; the anvil config gets `"safeCreationTx": null` here (below), nothing else |
| 4 | Keep admitting the `0x5afe` Safe{Wallet} identifier suffix in its measured shape | recorded; no change |
| 5 | IA-M2 adds the index and change-log rows | recorded; done in IA-M2 |
| 6 | Add the hidden-owner test, kept cheap | yes, below |

### Q1: the gate refuses a null creation transaction

`script/Portal9DeployBase.sol`:
- `Portal9Cfg` gains `bytes32 safeCreationTx`. `_loadConfig` reads it with `_hash`: JSON `null` decodes to 0 and a
  32-byte hex string to itself (both measured with a scratch forge test); anything else (a shorter hex string decodes
  as dynamic bytes, more than 32 bytes) refuses; an absent key reverts.
- **At load:** `require(safe == 0 || safeCreationTx != 0)`. Every one of the 12 script entry points calls
  `_loadConfig` first, so each refuses a config that names a Safe without its creation transaction.
- **In `_requireNonNull`** (every entry point, and configs built in memory by the tests): right after the Safe's own
  null check, so a null Safe is still refused first with the old message.
- Message: `Portal9: config addresses.safeCreationTx is null - record the Safe's creation transaction and verify it
  (tools/portal9-deploy safe-creation) before running (IA-F3b)`.
- Forge only checks that the hash is recorded. `safe_creation.py` still verifies it (runbook §5.3 step 4).

The anvil rehearsal config names a Safe and had no `safeCreationTx` key, so it already refused (absent key). It now
has `"safeCreationTx": null`, so it refuses with the message above. That is the P7-prep work Q3 records.

Tests:

| Test | Shows |
|---|---|
| `IA3DeployChecks::test_IAM2_refusesANullSafeCreationTxWhereverTheSafeIsSet` (offline) | in memory: `requireNonNull` and `requireReady` refuse it, a null Safe is refused first; the anvil config refuses at load; with `PORTAL9_CONFIG` set to it, **each of the 12 entry points** (`PredictPortal9Line`, `DeployPortal9Line`, `PredictPortal9Portal`, `DeployPortal9Portal`, `Portal9SafeBundle`, `CheckPortal9`, `CheckPortal9Portal`, the five canary scripts) reverts with exactly this message; the committed config (Safe null) still loads; the decoder: null, a hash, a 4-byte string refused |
| `ArgusV6DeployScripts::test_deployScripts_refuseNullOrCodeless` (fork) | + the stand-in config with only `safeCreationTx` nulled: `requireNonNull` and stage A refuse |

Test-only changes: `_cfg` (offline) and the setUp of the four deploy fork suites fill a stand-in
`safeCreationTx` (`0x…5afec4ea7e`) beside their other stand-ins.

**Found while checking:** `IA3bStageANonce.expected()` and `IA3bStageBNonce.expected()` (IA-F3b, `test/ia/IA3DeployChecks.t.sol`)
were `view` over a `pure` override. That is solc warning 2018, which `make build` (`-D warnings`) turns into an
error. A warm cache hid it at `a074059d`; a forced build shows it. Both are now `pure` (test only).

### Q6: the hidden owner

`test_safe_creation.py::test_hiddenOwnerThroughSetupDelegatecall`: a clean v1.4.1 creation with only `setup`'s
`(to, data)` changed to a writer of `owners[X]` (`writeOwner(address)`, 36 bytes). Refused with
`setup DELEGATECALLs 0x…f3b0f3b1 with 36 bytes`. The unchanged logs also fail the `SafeSetup` comparison. No fork test:
the creation check refuses every delegatecall target except SafeToL2Setup, so the owner and the module are one case.

### Q2: `make pytests`, in `make ci`

`contracts-portal9/Makefile`: `pytests` runs `python3 -m unittest discover -s <dir> -p 'test_*.py'` for each
`PYTEST_DIRS` entry, and `ci` now ends with it. A directory that runs 0 tests fails (measured on `../tools/mutate`:
`NO TESTS RAN`, exit 2), so a moved file cannot pass silently. **`measure.py` has no unit tests of its own (0 files
found).** Any `test_*.py` added beside it is picked up.

### Results (this machine; W1 compiling on ia-base at the same time)

| Run | Result | Wall time |
|---|---|---|
| `test/ia/IA3DeployChecks.t.sol` | **38 passed**, 0 failed (37 + 1) | 3 min 9 s (build) |
| `test/deploy/fork/*` `--threads 1`, `ARC_RPC_URL=https://5042.rpc.thirdweb.com` | **32 passed**, 0 failed, 5 suites | 2 min 59 s (build) |
| `make pytests` | `../tools/deploy-config: 36 passed` (35 + 1) | < 1 s |
| `forge build -D warnings --force` on the changed files (scratch out dir) | clean after the two `pure` fixes | 4 min 37 s |
| `forge fmt --check` on the 6 changed Solidity files | clean | |

The full gate runs on the merged head (IA-M2, `IA_M2_REPORT.md`).
