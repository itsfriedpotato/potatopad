# Portal 9 IA-0 (W3): the internal-audit base branch and its scope

Run IA-0, window W3 (`argus-portal9-w3`), 2026-10-04. Spec **v2.23** (`ARGUS_PORTAL9_PRD_FINAL_v2.23_2026-10-04.md`,
213,538 bytes, SHA-256 `791471c64d26f882c8e2400a30a28f07841ddae5662b11f4bfc4af28dda77882`, checked before starting and
copied into `docs/portal9/`, `cmp` identical). Read first: §0.15, then §0.11–§0.14, §4.1, §7, §9, §15.

**Hard rules kept.** No deploy, broadcast or key. RPC use was read-only fork reads of Arc mainnet at the pinned blocks
through `ARC_RPC_URL=https://5042.rpc.thirdweb.com`, with Foundry's cache in a `$TMPDIR` Foundry home
(`$TMPDIR/ia0-fhome`, seeded with a copy of the existing RPC cache); no 429 seen. **One exception, before the Part B
fix:** the Part A `make ci` ran with `ARC_RPC_URL` unset, and the two `test/deploy/` suites (11 tests), which still had
the public fallback, opened their forks through `https://arc.drpc.org` (read-only). That is the defect Part B removes.
Merge commits only; nothing rebased, squashed, amended, reset or pushed. Only this folder was written. `src/` is
unchanged (A4). Files moved only by the two Part B `git mv`s. Compiler settings untouched. This run reviewed and fixed
no contract code.

## Summary

- **Branch** `portal9/ia-base` = `origin/portal9/p5-full-line` `4cd3a689` + `origin/portal9/deploy-scripts` `6a1d9913`
  + `origin/portal9/p5-diff` `95321a22`, two `--no-ff` merges. Seven conflicts, all docs or `tools/check-reqs`; no
  test or contract conflict.
- **`src/` diff against the full line: empty.**
- **`tools/check-reqs`:** the three copies give identical results on v2.17, v2.19, v2.20, v2.21, v2.22 and v2.23 (115
  R-IDs: 112 MUST, 1 SHOULD, 2 REMOVED). The deploy-scripts copy is kept.
- **Fork tests:** all 18 fork suites read `ARC_RPC_URL` through `ArcForkRpc` and live under a `fork/` directory (6
  files changed, 2 moved). `make ci` opens no fork.
- **CI:** gate = `FOUNDRY_PROFILE=ci make ci` without the full-line invariant suite; new `invariants` job runs that
  suite alone under `ci`, in parallel; fork job kept; local `make ci` unchanged.
- **Results:** `make ci` (unset) 475 / 475; `make ci-fork` 121 / 121; bare fork run unset 18 / 18 fail at `setUp` in
  1.0 s; `ci` gate 457 / 457 in 527 s; full-line invariants under `ci` 18 / 18 at 512 × 500 in 1,100 s. Sizes all <
  24,000 bytes. Launch gas: typical max 11,334,411, worst 12,527,217 (41.8% of the block).
- **`docs/portal9/audit/IA_SCOPE.md`** written: 50 `src/` files (5,884 SLOC) with one owner each, 459 function rows,
  the §7 map (39 Safe-only functions, all mapped), merged-unreviewed table, known-not-findings, finding format.

Commits on `portal9/ia-base` (oldest first):

| Commit | What |
|---|---|
| `069bd3d7` | Merge `portal9/deploy-scripts` (`6a1d9913`) |
| `7aee7f37` | Merge `portal9/p5-diff` (`95321a22`) |
| `d2dfced6` | Part A: spec v2.23 copied in; v2.22 history row |
| `0e261751` | Part B: every fork test on `ArcForkRpc` under `fork/`; CI gate / `invariants` split; the two audit docs |
| `c97afa32` | Part B tool fix (own commit): the moved test's path in `tools/portal9-rehearsal` and `tools/deploy-config/README.md` |
| Part C | `IA_SCOPE.md`, this report, the README rows |

## Part A: the branch

### A1. SHAs

| What | SHA |
|---|---|
| Window start (`portal9/p5-diff`, local HEAD) | `95321a22` |
| `origin/portal9/p5-full-line` (R16d), the base: `git switch -c portal9/ia-base origin/portal9/p5-full-line` | `4cd3a689` (as required) |
| `origin/portal9/deploy-scripts` (R17d), merged first | `6a1d9913` (as required) |
| `origin/portal9/p5-diff` (R16b), merged second | `95321a22` |
| `origin/portal9/main` (G2), for §3 of IA_SCOPE | `f6e56e65` |
| Merge bases, full line × deploy-scripts | `26f35bce` and `0561ec9d` (criss-cross; git built a virtual base) |
| Merge base, ia-base × p5-diff | `26f35bce` |

### A2. Conflicts and the side taken

| # | Merge | File | Conflict | Taken |
|---|---|---|---|---|
| 1 | deploy-scripts | `docs/portal9/README.md` | "Other files" table: full line added the P5A and R16A rows, deploy-scripts the deploy config proposal, deploy scripts and R18 rehearsal rows | Union of rows (5), no duplicates (checked: no file name twice) |
| 2 | deploy-scripts | `tools/check-reqs` | the same fix, written twice (A3) | deploy-scripts copy |
| 3 | p5-diff | `docs/portal9/README.md` lines 3–6 | v2.22 (ia-base) vs v2.20 (p5-diff) spec pointer | The v2.23 text from the IA-0 prompt (lines 3 and 6 exact; line 5 unchanged) |
| 4 | p5-diff | `docs/portal9/REQUIREMENTS.md` line 3 | v2.22 vs v2.20 source line | The v2.23 text from the IA-0 prompt |
| 5 | p5-diff | `docs/portal9/audit/AUDIT_REGRESSION_MAP.md` | reference list: `full:` (full line) vs `p5diff:` (p5-diff) bullet | Union: both bullets kept verbatim |
| 6 | p5-diff | `tools/check-reqs` | ia-base's (deploy-scripts) copy vs p5-diff's | ia-base's copy (one version, A3) |

**REQUIREMENTS, row by row against the merge base** (script over all 115 rows: base, ours, theirs, result):
- Merge 1, against `0561ec9d` (the base both sides share after the R14 merge): 7 rows changed only on the full line
  (R-HOOK-8, R-EX-0…5), 3 only on deploy-scripts (R-POR-11, R-QR-3, R-QR-4), 1 (R-TOK-4) changed identically on
  both. Each row took the side that changed it. Against `26f35bce` alone, 23 rows look changed on
  both sides, but every one is either identical on both or a deploy-scripts row that is the 0561ec9d text; git's virtual
  base resolved them the same way.
- Merge 2: p5-diff changed no row. No duplicate note in any row (each note cell split into sentences, none repeated).

**Test files split or renamed by the full line (R16a B1/B2).** Renamed: `test/p1c/Smoke.t.sol`, `test/p1d/Scratch.t.sol`,
`test/p4a/ArgusV6LaneExecutorSmoke.t.sol` → `*FixtureSelfTest.t.sol`; split: `IntegrationBase` (→ `LaneIntegrationBase`),
`P2bBase`, `P2bMocks`. Neither deploy-scripts (since `0561ec9d`) nor p5-diff (since `26f35bce`) changed any of them
(`git diff --name-status`), so nothing had to be carried. p5-diff's new `test/p8diff/fork/P8DiffSurchargeFork.t.sol`
imports `IntegrationBase` from the full line's layout and compiles unchanged. **No other test or tool conflict.**

### A3. `tools/check-reqs`: the one kept

The three copies differ only in the dedup line of `spec_ids` and its comment:

| Copy | Condition |
|---|---|
| full line (`4cd3a689`) | `if rid not in out or (out[rid] == "?" and lvl):` |
| deploy-scripts (`6a1d9913`) | `if out.get(rid, "?") == "?":` (comment: "The first occurrence that carries a level wins …") |
| p5-diff (`95321a22`) | `if out.get(rid, "?") == "?":` (another comment wording) |

`spec_ids` of each copy (and the pre-fix `26f35bce` copy for contrast) on the six specs in `outputs/`:

| Spec | full line | deploy-scripts | p5-diff | pre-fix |
|---|---|---|---|---|
| v2.17 | 115: 112 MUST, 1 SHOULD, 2 REMOVED | same | same | same |
| v2.19 | same | same | same | same |
| v2.20 | same | same | same | 1 `?` (R-HOOK-8) |
| v2.21 | same | same | same | 1 `?` (R-HOOK-8) |
| v2.22 | same | same | same | 1 `?` (R-HOOK-8) |
| v2.23 | same | same | same | 1 `?` (R-HOOK-8) |

The three fixed copies produce the identical dict (same SHA-256 of the sorted items) on all six. **Kept: the
deploy-scripts copy**, because its comment uses the spec's own words (§0.13 R16b Q1, "the first occurrence that carries
a level wins"). On `portal9/ia-base`: `spec: …v2.23…; R-IDs: 115 defined (112 MUST = 107 on-chain + 5 OFF-CHAIN, 1 SHOULD,
0 MAY, 2 REMOVED); index consistent with spec; MUST coverage (on-chain): 107/107`.

### A4. `src/` diff

`git diff origin/portal9/p5-full-line portal9/ia-base -- contracts-portal9/src` is **empty** (0 lines), checked after each
merge and at every later commit.

### A5. Docs

README lines 3 and 6 and REQUIREMENTS line 3 are the IA-0 prompt's text. v2.23 copied in; v2.22 was already present
(R16d) and now has a history row (211,060 bytes, `8804bc7c…68ac`). All 16 specs v2.8–v2.23 in `docs/portal9/` re-checked
`cmp` identical to `outputs/`, each row's size and hash matching.

**Part A `make ci`** (default profile, `ARC_RPC_URL` unset, full compile): **46 suites, 486 / 486, 688 s wall** (test phase
175 s). The 486 include the 11 `test/deploy/` tests, which reached `arc.drpc.org` through their fallback (see top).

## Part B: fork tests and CI

### B1–B2. Files changed and moved

**Moved (`git mv`), the only moves in this run:**
- `contracts-portal9/test/deploy/ArgusV6DeployConfig.t.sol` → `test/deploy/fork/ArgusV6DeployConfig.t.sol`
- `contracts-portal9/test/deploy/ArgusV6DeployScripts.t.sol` → `test/deploy/fork/ArgusV6DeployScripts.t.sol`

Imports fixed (`../../src/` → `../../../src/`, `../../script/` → `../../../script/`, `../mocks/`, `../arc/` one level
deeper). The scripts and tests build every file path from `vm.projectRoot()`, and `fs_permissions` (read `../docs/portal9`,
`./test`, `./src`) still covers them: the deploy config and predictions are read the same way after the move (5 / 5 and
6 / 6 pass on the fork).

**Every fork file changed** (`vm.envOr("ARC_RPC_URL", "https://arc.drpc.org")` → `ArcForkRpc.url()`, plus the import):
`test/deploy/fork/ArgusV6DeployConfig.t.sol`, `test/deploy/fork/ArgusV6DeployScripts.t.sol`,
`test/p8diff/fork/P8DiffCurveFork.t.sol`, `test/p8diff/fork/P8DiffCurveLiveFork.t.sol`,
`test/p8diff/fork/P8DiffLedgerFork.t.sol`, `test/p8diff/fork/P8DiffSurchargeFork.t.sol`. The other 12 fork suites already
used `ArcForkRpc` (R16d).

Check after the change: `grep -rn 'drpc|thirdweb|envOr("ARC_RPC_URL"' test/` finds only `ArcForkRpc.sol` itself; every
file calling `createSelectFork` is under a `fork/` directory, except `test/p4b/P4bForkBase.sol`, a base contract (not a
`.t.sol`, so never collected by `forge test`) used only by `test/p4b/fork/*` (question 3).

**Tool fix, own commit `c97afa32`:** `tools/portal9-rehearsal` `standins` step runs `forge create
test/deploy/fork/ArgusV6DeployScripts.t.sol:StandInSafe` (the stand-in Safe's address depends on the operator's nonce,
not on the source path, so the rehearsal predictions are unchanged; `bash -n` passes; not run, it broadcasts to a local
anvil). `tools/deploy-config/README.md`: the fork check's new path, and a note that it reads `ARC_RPC_URL` only.

### B3. Proof

| Run | Result | Wall |
|---|---|---|
| `make ci`, `ARC_RPC_URL` unset (default profile, build cached) | **44 suites, 475 / 475**; no fork or deploy suite collected; size gate OK; reqs consistent, 107 / 107 | **152 s** (tests 149 s) |
| `make ci-fork`, `ARC_RPC_URL=https://5042.rpc.thirdweb.com` | **18 suites, 121 / 121** (incl. deploy 5 + 6, p8diff 7 + 1 + 1 + 2) | **315 s** (tests 313 s); no 429 |
| bare `forge test --match-path 'test/*/fork/*'`, unset | **18 suites, 0 passed, 18 failed**, each `setUp()` with `ARC_RPC_URL is not set: fork tests read Arc mainnet (chain 5042) at a pinned block; export ARC_RPC_URL or use make ci-fork` | **1.0 s** (each suite < 5 ms) |

Count reconciliation: Part A's 486 = 475 + the 11 deploy tests now under `fork/`; 475 + 121 = 596 tests across both lanes.

### B4. CI split

- **Makefile:** `FULLLINE_INVARIANTS := test/fullline/ArgusV6FullLineInvariant.t.sol`; `TEST_EXCLUDE ?=` (empty), and
  `test` skips `{test/*/fork/*,$(TEST_EXCLUDE)}` when it is set (forge's glob alternation; checked with `forge test
  --list`: 475 tests without it, 457 with it). New target `fullline-invariants: build` runs that suite alone. **Local
  `make ci` runs exactly the same command as before** (`make -n`: `forge test --no-match-path 'test/*/fork/*'`).
- **`.github/workflows/portal9.yml`:** `gate` runs `make ci TEST_EXCLUDE='$(FULLLINE_INVARIANTS)'` under
  `FOUNDRY_PROFILE=ci`; new job **`invariants`** (`FOUNDRY_PROFILE=ci make fullline-invariants`, timeout 120 min) with no
  `needs`, so it runs in parallel with `gate`; `detect-rpc` and `fork` unchanged. Header comment updated.
- **YAML parses** (Ruby's YAML loader, as R15b; `actionlint`, `yamllint` and PyYAML are not installed):
  `gate` (timeout 120, env `FOUNDRY_PROFILE=ci`) · `invariants` (120, `FOUNDRY_PROFILE=ci`) · `detect-rpc` · `fork`
  (needs `detect-rpc`, 60). Not yet run on GitHub.

### B5. Docs

`AUDIT_PACKAGE_DRAFT.md` (the commands block, was ~236–237) and `DIFFERENTIAL_PLAN.md` (line 12) now say the fork tests
read `ARC_RPC_URL` only through `ArcForkRpc`, fail at `setUp` when it is unset, and run under `make ci-fork`; the package's
command list gains the `make ci-fork` line. Older reports (R15B, R16B, R18) still describe the fallback as it was then
and are left as history.

### B6. Gates and measurements (all at `c97afa32`; `src/` = the full line's)

**Size gate** (`make sizes`, < 24,000 runtime bytes): **OK**, 74 gated contracts from `src/`. Largest: PartsFactory 22,376
(margin 1,624) · Portal 22,259 · LaneExecutor 19,898 · HookFactory 18,251 · TaxHook 15,326 · Escrow 14,953 · QuoteRegistry
13,623 · IdentityClaims 12,051 · CreatorRegistry 11,884. Identical to R16a (no `src/` change).

**§9.2 launch gas** (`test/fullline/ArgusV6FullLine.t.sol` unit, `test/fullline/fork/ArgusV6FullLineFork.t.sol` on the
fork; gate: typical ≤ 12M every mode, both entry points; worst ≤ 15M and ≤ 50% of the 30M block):

| Launch | Unit USDC | Unit basket | Fork USDC | Fork EURC | Fork basket |
|---|---:|---:|---:|---:|---:|
| WALLET, `launch` | 10,934,592 | 10,955,169 | 10,937,752 | 10,958,006 | 10,973,689 |
| WALLET, `launchWithPermit` | 10,876,532 | 10,895,096 | 10,873,866 | 10,921,641 | 10,916,134 |
| SPLIT(10), `launch` | 11,297,715 | 11,318,067 | 11,308,328 | 11,333,820 | **11,334,411** |
| SPLIT(10), `launchWithPermit` | 11,278,429 | 11,280,065 | 11,280,213 | 11,302,009 | 11,301,131 |
| IDENTITY, `launch` | 10,837,735 | 10,858,090 | 10,843,692 | 10,873,832 | 10,870,005 |
| IDENTITY, `launchWithPermit` | 10,884,797 | 10,886,425 | 10,886,579 | 10,908,360 | 10,907,482 |
| **Worst**, `launch` | 12,511,831 | 12,156,750 | — | **12,527,217** | 12,179,931 |
| **Worst**, `launchWithPermit` | 12,246,173 | 12,191,135 | — | 12,301,701 | 12,197,141 |

Typical max **11,334,411** (665,589 under 12M). Worst max **12,527,217** (2,472,783 under 15M; **41.8%** of 30M), so the
snipe-list cap stays 25. Unit 6 / 6 (1 s wall), fork 4 / 4 (1 s wall, cached reads). Crank gas: `crankBuy`
467,132–498,150 unit, 435,818–512,500 fork; `crankLiquidity` 607,011–609,679 unit, 522,859–635,833 fork.

**`make mutate-check`:** `mutate: 11 lists, 192 mutants, all valid` (0 s).

**`FOUNDRY_PROFILE=ci make ci TEST_EXCLUDE='$(FULLLINE_INVARIANTS)'`** (the new gate job, locally): **43 suites, 457 /
457**, fuzz at 5,000 runs, the other 20 invariants at 512 × 500 (256,000 calls each, 0 reverts); size gate OK; reqs
consistent. **527 s wall** (tests 524 s, 1,910 CPU-s).

**The full-line invariant suite alone under `ci`** (`FOUNDRY_PROFILE=ci make fullline-invariants`, the new `invariants`
job): **18 / 18** (I-1…I-18) at **512 × 500** (256,000 calls each, 0 reverts). **1,100 s wall** (suite 1,098 s, 8,599
CPU-s). On a 2-vCPU runner that CPU time suggests roughly 70–75 min, inside the 120-min timeout.

## Part C: `docs/portal9/audit/IA_SCOPE.md`

- §2: all **50** files under `contracts-portal9/src/` (21 IA-1, 14 IA-2, 15 IA-3), each with runtime bytes (from `forge
  build --sizes`), SLOC (non-blank, non-comment, by script) and exactly one owner; the script asserts no file is missing
  or doubly owned. Files the prompt does not name (interfaces, `TwapReaderBase`, the types file, `tools/mine-hook-salt`)
  are placed in §1 with the reason.
- §7: **459 function rows** over 32 contracts / abstract contracts / libraries, from the compiled ABIs (so inherited
  ERC20 / EIP712 / Nonces / `safe()` / `setPortal` functions are listed), 126 state-changing. Access for every
  state-changing function from its modifier or `msg.sender` check, hand-checked; R-IDs from NatSpec (and body
  comments, marked); empty Reviewed / Finding IDs / PoC test columns. Internal libraries list their internal functions.
- §6: the §7 admin powers mapped to functions. All 39 Safe-only functions found in `src/` map to a §7 row; no unlisted
  power was found by that mechanical check (IA-3 confirms by reading).
- §3 merged unreviewed (the nine G1/G2 PRs, from `git log --first-parent origin/portal9/main`), §8 known-not-findings
  (§15 one line each, the placeholder vault, the P7-prep rehearsal items), §9 finding format and severity matrix.

README: rows for `audit/IA_SCOPE.md` and `audit/IA0_REPORT.md`.

## Questions

1. **The Part A `make ci` reached `arc.drpc.org`.** Before the Part B fix, 11 deploy tests opened forks through the public
   fallback with `ARC_RPC_URL` unset (read-only, at the pin). Reported here; nothing else to do now that it is fixed.
2. **`tools/deploy-config/measure.py` keeps its own RPC fallbacks** (`ARC_RPC_URL`, then thirdweb, then drpc). §0.15 R16d
   Q4 names `p4b-crank-replay`, `portal8-baseline` and `v4-pin` as hand-run tools that keep theirs. Is `deploy-config`
   the same (and should its usage text say so, as R16d Q4 asks of the other three)? Left unchanged.
3. **`test/p4b/P4bForkBase.sol`** calls `createSelectFork` (through `ArcForkRpc`) but is a base in `test/p4b/`, not under
   `fork/`. It is not a test file, so `make ci` never runs it. Move it to `test/p4b/fork/` for tidiness, or leave it?
4. **`docs/portal9/deploy/portal9-deploy-config.anvil.json`** describes its stand-in Safe as "StandInSafe
   (test/deploy/ArgusV6DeployScripts.t.sol)". It is committed rehearsal evidence, so I left the string. Update it in the
   P7-prep re-run?
5. **`AUDIT_REGRESSION_MAP.md`'s `p5diff:` bullet** still says "not yet merged". On `ia-base` it is merged. Leave it as
   R16b wrote it, or reword at triage?
6. **Required checks:** §0.15 R16d Q1 makes `gate` and `invariants` both required once green. M adds `portal9 /
   invariants` beside `portal9 / gate` after their first runs. Lower the `gate` timeout from 120 min once a run time is
   known (locally it is now ~9 min)?
7. **Evidence tooling out of audit scope.** IA_SCOPE §1 treats `test/`, `tools/check-reqs`, `check-sizes`, `mutate`,
   `p8diff`, `p4b-crank-replay`, `portal8-baseline` and `v4-pin` as evidence, not audit targets. A defect there is a
   finding only if it hides a contract defect. Confirm?
8. **§15 IDs.** The spec numbers only AR-2…AR-5. IA_SCOPE cites the others as §15.5…§15.29 (position in v2.23). Should
   the spec give them AR numbers so findings and triage can cite them stably?
9. **Severity rule.** IA_SCOPE §9.1 is an impact × likelihood matrix written for this audit (a Safe misusing a §7 power
   is "Unlikely"; a single non-Safe key is "Possible"). Approve, or replace with M's own rule before IA-1 starts?
10. **R-IDs per function.** 152 of the 459 rows (33%) cite an R-ID in NatSpec, 155 counting body comments (most
    uncited rows are getters and inherited ERC20 functions); the rest show "—" with the contract's full
    R-ID set above the table. Should the audit fill the mapping, or is the per-contract set enough?
11. **Interfaces and the placeholder vault interface.** `IArgusLockVault` is assigned to IA-3 for the executor's side
    only; the vault itself is the later scoped review (v2.19 Q6). Confirm that split?

## Push

```bash
# Machine: M's Mac (cd ~/Desktop/"Agent Mac"/argus-portal9-w3)
git push -u origin portal9/ia-base
```

No PR: `portal9/ia-base` merges nowhere (G-IA).
