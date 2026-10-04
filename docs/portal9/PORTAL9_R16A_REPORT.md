# Portal 9 R16a (W2): the P5 fixes on the full line, pre-audit cleanup, mutation on the rest of the line

Run R16a, window W2 (`argus-portal9-w2`), branch `portal9/p5-full-line`, from `f607a54b`. Spec **v2.20**
(`ARGUS_PORTAL9_PRD_FINAL_v2.20_2026-10-03.md`, 203,067 bytes, SHA-256 `101b6673…d5`, copied into `docs/portal9/`, `cmp`
identical). Read first: §0.12, §0.11, §9, §15. 2026-10-03.

**Hard rules kept.** No deploy, broadcast or key. RPC use was read-only fork reads of Arc mainnet at the pinned blocks,
through Foundry's cache placed under `$TMPDIR` (a `$TMPDIR` Foundry home seeded with a copy of the existing cache; one
p1d fork run in B3 went through the default `~/.foundry` cache instead, read-only, all hits); no 429 seen. Merge commits
only; nothing rebased, squashed, amended or pushed. Only this folder was written. `src/` changed only by the merge (none
of it a conflict) and the B3 comment. Files moved only in B1 (splits) and B2 (`git mv`). Compiler settings untouched.

**Summary.**
- **Merge:** `portal9/p5-fixes` **`26f35bce`** merged as **`d0d82dc4`**. Three conflicting lines, all docs (README 3 and
  6, REQUIREMENTS 3), each resolved to the v2.20 text. **No code conflict.** One tool fix in the merge commit:
  `tools/check-reqs` misread v2.20.
- **After the merge:** everything green, including the 18 full-line invariants with the ESCROW-03 token. The I-8 check
  now also watches the token's own address and the Portal.
- **Launch gas (§9.2):** typical max **11.33M** (≤ 12M); worst **12.53M** (≤ 15M, 41.8% of the block). ESCROW-03 adds
  about 20–28k per launch.
- **Part B:** all nine items done, one commit each.
- **Part C:** five new lists, **101 mutants**. The first pass left **11 survivors**; each is closed by a test (8 new,
  2 extended), with **no equivalent mutants**. The full `make mutate` over all 11 lists: **192 generated, 187 killed,
  0 survived, 5 equivalent** (R15b's five, unchanged).
- **Final tree** (`c37d4cba` + this docs commit): `make ci` **470 / 470** (264 s wall); `make ci-fork` **99 / 99**
  (6.3 s, warm cache).
- **Questions:** 8, below. The first is the full-line invariant suite's lowered runs.

## Part A: the merge

`git fetch origin`, then `git merge --no-ff 26f35bce9858ac84e922083e0f4fc2c7882bf1d5` (`origin/portal9/p5-fixes`, R15b)
into `portal9/p5-full-line` at `f607a54b`. Merge base `f6e56e65` (`portal9/main`). **Merge commit `d0d82dc4`.**

R15b's own merge of PR #137 (audit-prep, `16c1d295` via `59d94ade`) came in with it; `portal9/audit-prep` is not a
separate merge here (v2.20 R15b Q1: #137 first, then the p5-fixes merge of it is a no-op).

**Conflicts: two files, three lines, all docs. No code conflict.**

| File | Conflict | Side taken | Why |
|---|---|---|---|
| `docs/portal9/README.md` line 3 | v2.17 (ours) vs v2.19 (theirs) | The v2.20 text given in the run prompt | Run rule |
| `docs/portal9/README.md` line 6 | v2.17 vs v2.19 copy line | The v2.20 text | Run rule |
| `docs/portal9/REQUIREMENTS.md` line 3 | v2.17 vs v2.19 source line | The v2.20 text | Run rule |

- **README tables:** no row conflicted; p5-fixes changed only lines 3 and 6, so the union is the full line's table.
- **REQUIREMENTS, row by row against the merge base:** only one row changed on the p5-fixes side, R-TOK-4 (the
  ESCROW-03 note); the full line never touched it, so git took theirs. No row was changed on both sides; no note is
  duplicated (checked: every R-ID appears once).
- **Code:** `src/ArgusV6Token.sol` (ESCROW-03), the p5-fixes tests, `foundry.toml` (`[invariant]` profiles), the
  Makefile (mutate targets), `tools/mutate/`, `.github/workflows/portal9.yml` and `docs/portal9/audit/` all auto-merged
  (one side each).
- **One change beyond conflict resolution, in the merge commit:** `tools/check-reqs` read R-HOOK-8's level as `?` on
  v2.20. Its parser keeps the first bold `**R-…**` hit, and v2.20 §0.12 has `**R-HOOK-8 → DECIDED**` before the
  definition. The fix: a later hit that carries a level replaces an earlier one that has none. Same 115 IDs and levels as
  before on v2.17 and v2.19 (checked), so the gate is unchanged in what it accepts.

**Test updated for the new exclusion set (commit `9a833728`).** No full-line test counted exclusions, but the I-8
invariant hashed the exclusion flags of a fixed list of 24 addresses that left out the two the token excludes at
construction: the token itself (new, ESCROW-03) and the Portal. A lost ESCROW-03 exclusion would have hashed an
unchanged `false`. The list is now 26, and `setUp` asserts both start excluded. 18/18 pass.

**After the merge** (tree `d0d82dc4`; the gate then still ran the fork suites inside `make ci`, so they are given apart):

| Check | Result |
|---|---|
| `forge build -D warnings` | green (cold: 10 min 53 s) |
| non-fork tests | **463 / 463**, 42 suites (207 s wall) |
| fork tests (Arc, pinned blocks) | **98 / 98**, 12 suites (8.7 s, warm cache) |
| full-line e2e, unit + fork | 5 + 4 pass (`test/fullline/`) |
| I-1…I-18 (`ArgusV6FullLineInvariant.t.sol`) | **18 / 18** with the ESCROW-03 token |
| sizes | all < 24,000 (below) |
| reqs | 115 R-IDs consistent; on-chain MUST coverage 107 / 107 |

**§9.2 launch gas, re-checked on the merged line** (gate: typical ≤ 12M every mode on both entry points; worst ≤ 15M and
≤ 50% of Arc's 30M block):

| Launch | Unit USDC | Unit basket | Fork USDC | Fork EURC | Fork basket |
|---|---:|---:|---:|---:|---:|
| WALLET, `launch` | 10,939,570 | 10,959,909 | 10,937,752 | 10,958,006 | 10,973,689 |
| WALLET, `launchWithPermit` | 10,876,562 | 10,899,836 | 10,873,846 | 10,921,641 | 10,916,134 |
| SPLIT(10), `launch` | 11,292,797 | 11,313,387 | 11,308,328 | 11,333,820 | **11,334,411** |
| SPLIT(10), `launchWithPermit` | 11,283,407 | 11,284,805 | 11,280,213 | 11,306,627 | 11,301,131 |
| IDENTITY, `launch` | 10,837,765 | 10,858,120 | 10,848,350 | 10,873,832 | 10,874,425 |
| IDENTITY, `launchWithPermit` | 10,889,775 | 10,891,165 | 10,886,579 | 10,908,360 | 10,903,062 |
| **Worst**, `launch` | 12,506,913 | 12,156,780 | — | **12,527,217** | 12,179,931 |
| **Worst**, `launchWithPermit` | 12,246,203 | 12,191,165 | — | 12,306,319 | 12,197,141 |

- Typical max **11,334,411** (0.67M under 12M). Worst max **12,527,217** (2.47M under 15M; **41.8%** of 30M), so the
  snipe-list cap stays 25.
- vs P5a: about **+21k to +28k per launch** (unit WALLET `launch` 10,916,103 → 10,939,570, +23,467; worst
  12,508,366 → 12,527,217, +18,851). This is ESCROW-03: the token's constructor writes one more exclusion and emits one
  more `Excluded`.
- Crank gas is unchanged from P5a (`crankBuy` 467,132–499,013 unit; `crankLiquidity` 607,011–610,538 unit).

**Sizes** (runtime bytes, gate 24,000, at the final commit): PartsFactory 22,376 · Portal 22,259 · LaneExecutor 19,898 ·
HookFactory 18,251 · TaxHook 15,326 · Escrow 14,953 · QuoteRegistry 13,623 · IdentityClaims 12,051 · CreatorRegistry
11,884 · TakeoverDesk 9,643 · TokenFactory **9,569** (P5a 9,534: it embeds the token's creation code, +35) · BasketFactory
9,209 · LaunchMath 8,264 · Zap 7,890 · Token 6,426 · Locker 5,032 · FeeRouter 4,696 · Basket 4,383 · UniV3TwapReader
3,917 · AeroLiteTwapReader 3,913 · UniV4SpotReader 1,966 · LineControl 1,878. All pass.

## Part B: pre-audit cleanup (one commit each)

| # | Commit | What | Result |
|---|---|---|---|
| B1 | `5063f8c1` | One contract per file in the four shared test files (R14 Q3), split by origin: `integration/IntegrationBase.sol` → + `LaneIntegrationBase.sol` (W3's `LaneIntegrationBase` with its `Create2Deployer` library, as in W3's file); `integration/fork/ArgusV6IntegrationFork.t.sol` → + `ArgusV6LaneExecutorIntegrationFork.t.sol`; `p2b/P2bBase.sol` → + `P2bBasketsBase.sol`; `p2b/mocks/P2bMocks.sol` (`MockPortalP2b`) → + `MockFotToken.sol`, `MockReentrantToken.sol`. Bodies moved unchanged (non-blank body lines identical to the original, checked per file); imports recomputed per file; 5 consumers re-pointed | 143 / 143 in the 16 affected suites, incl. fork |
| B2 | `ad238d69` | `git mv`: `p1d/Scratch.t.sol` → `p1d/P1dFixtureSelfTest.t.sol`, `p1c/Smoke.t.sol` → `p1c/P1cFixtureSelfTest.t.sol`, `p4a/ArgusV6LaneExecutorSmoke.t.sol` → `p4a/P4aFixtureSelfTest.t.sol` (each already held the contract of that name; nothing imported them; 0 lines changed) | 3 / 3 |
| B3 | `d852fbdc` | The stale step-6 comment in `ArgusV6Portal.sol:516-517` now says the token excludes the Portal, dEaD **and its own address** at construction (R-TOK-4, ESCROW-03). Comment only | Runtime **22,259 → 22,259**, init **22,981 → 22,981**. With the CBOR metadata stripped both are byte-identical (runtime SHA-256 `5d1b8f63…`, init `98d421d0…`); only the metadata hash moved. No other `src/` file imports the Portal's source, so no other artifact changed. p1d 53 / 53 |
| B4 | `c55cbf30` | README history rows for v2.12, v2.13, v2.14, v2.15, v2.16, v2.17, v2.19 (size and SHA-256 measured; each `cmp` identical to its copy in `outputs/`). v2.18 (R17) was never copied into the folder and is named as such; v2.20 stays at the top | — |
| B5 | `cf8f3ee7` | REQUIREMENTS (R14 Q5): R-HOOK-8 OPEN → **DECIDED**, §0 #6 and §0 #12 cleared from its blockers; §0 #12 cleared from R-EX-0 (stays OPEN on LV-q1, the lock leg) and R-EX-2; R-EX-5 keeps LV-q6. One v2.20 note per changed row. The column holding §0 #12 is "Blocked on" (the prompt says "Open parts"; that is the notes column) | check-reqs consistent |
| B6 | `88b9c448` | `make ci` = build + sizes + `forge test --no-match-path 'test/*/fork/*'` + reqs. New `make ci-fork` = a fail-fast `ARC_RPC_URL` check, build, then only `test/*/fork/*`. The workflow's gate lane runs `make ci` (its `TEST_ARGS` exclusion is now built in), its fork lane `make ci-fork` | see the timing table |
| B7 | `158c5708` | IdentityClaims invariants: `ci.invariant.depth = 500` (default stays 200) | default 256 × 200: 4 / 4, 163 s; **ci 512 × 500: 4 / 4, 588 s** (standalone) |
| B8 | `d6f8a3b0` | `testFuzz_I_12_perGroupLevels`: its lowered runs removed | **512 runs 2.1 s; ci 5,000 runs 8.1 s.** Well under 3 minutes; no lower number needed |
| B9 | `1014b764` | `AUDIT_REGRESSION_MAP`: EXEC-01/02/03/05 point at the full line (`full:` ref), with the full-line system tests beside the branch tests; all 101 `main:`/`p4c:` references checked to exist on the full line; totals recounted (55 findings: 42 PROVEN, 0 PARTIAL, 0 MISSING, 7 off-chain, 6 n/a). `INVARIANT_COVERAGE` §5: R14's 18 system invariants by test name; recount 561 test functions in 51 files, 38 `invariant_*` in 7 suites (was 20 in 5), 8 fuzz tests; all 18 IDs have an invariant | — |

### `make ci` and `make ci-fork`

Wall times on this machine, which two other windows share (so the times are noisy):

| When | `make ci` | `make ci-fork` (`ARC_RPC_URL` set) | `make ci-fork` (`ARC_RPC_URL` unset) |
|---|---|---|---|
| B6 (`88b9c448`) | 463 / 463, 42 suites, **191 s** (test phase 187 s) | 98 / 98, 12 suites, **10.3 s** | exits 2: `make ci-fork: ARC_RPC_URL is not set. …` before building |
| Final (`c37d4cba`) | **470 / 470**, 42 suites, **264 s** (test phase 261 s; B8's restored fuzz, B7 is ci-only) | **99 / 99**, 12 suites, **6.3 s** | same message, exit 2 |

The +7 non-fork and +1 fork tests are Part C's. `FOUNDRY_PROFILE=ci make ci` was not run in full here; its slowest new
part is B7 (IdentityClaims 512 × 500, 588 s standalone).

## Part C: mutation on the rest of the line

Runner `tools/mutate/mutate.py`: one exact single-occurrence replacement per mutant, run in a scratch clone under
`$TMPDIR/argus-mutate/`; `src/` here is never edited. Invariants run at 32 × 100. The zap and portal test sets include
fork suites (read-only, cached) and the full-line unit e2e. Every list passes `make mutate-check`. Runner fix:
two runs started in the same second shared a run directory and crashed; a clash now appends the PID.

| List | Contract(s) | Required | Generated | First pass: killed / survived / equivalent | Final: killed / survived / equivalent |
|---|---|---|---|---|---|
| `executor` | ArgusV6LaneExecutor | ≥ 15 | **29** | 28 / 1 / 0 | **29 / 0 / 0** |
| `basket` | ArgusV6Basket 8 + ArgusV6BasketFactory 8 | ≥ 10 | **16** | 15 / 1 / 0 | **16 / 0 / 0** |
| `zap` | ArgusV6Zap | ≥ 10 | **13** | 9 / 4 / 0 | **13 / 0 / 0** |
| `quoteregistry` | QuoteRegistry pricing + basket composition | ≥ 10 | **18** | 15 / 3 / 0 | **18 / 0 / 0** |
| `portal` | ArgusV6Portal 12 + ArgusV6LaunchMath 13 | ≥ 15 | **25** | 23 / 2 / 0 | **25 / 0 / 0** |
| **New, total** | | | **101** | **90 / 11 / 0** | **101 / 0 / 0** |
| R15b's six lists, re-run on the full line | FeeRouter, RewardAccounting, Escrow, fee math, Desk, Token | — | 91 | — | 86 / 0 / 5 (as R15b) |
| **`make mutate`, all 11** | | | **192** | | **187 / 0 / 5**, 0 stillborn, 79 min wall (3 jobs) |

**What the lists cover:**
- **Executor:** the P4 phases' strongest mutants reproduced: P4a M2–M5, M8, M9, M10, M11–M15, M17; P4b A4, A5, A9,
  A10, A11; P4c B1–B4, B6, B7; the integration run's M1. New ones on:
  - the per-group bucket: crank()'s start figures lost; an executed crank writing its own level to both groups;
  - skips: a silent skip; a skip that writes state;
  - `retryLock`: does nothing; pending never cleared; the 63/64 guard removed.
- **Portal + LaunchMath:**
  - the `launchWithPermit` digest: chain id, signer and params each dropped;
  - EIP-3009: the nonce is not the digest; `validBefore` is not the deadline; the fee is left out of the total; the fee
    is not forwarded;
  - the Permit2 witness: the raw digest; the type string without TokenPermissions; the bound pulled instead of the
    seed; the batch fee leg;
  - also: the anchor ticks' rounding, the seed's rounding, the terms hash, exclusions, the bundle-crossed-bond and
    slippage checks, the Zap's reservation, `_pull`'s return check, the fee pull.

**Survivors, and the test that closes each** (all re-run killed):

| Mutant | What survived | Killing test |
|---|---|---|
| X18 | a sub-floor BUY budget still takes a `cap_g` share (only LIQUIDITY was ever sub-floor) | `p4c::test_R_EX_2_subFloorBuyGroupCountsZero` (new) |
| BF3 | `MAX_CONSTITUENTS` 3 → 4 (the test read the cap from the contract) | `p2b::test_R_BSK_2_shapeRefusals` pins 3 (extended) |
| Q1 | band measured against the higher price | `p1a::test_R_QR_3_twoPoolsBand` at the edge, 25 vs 24 ticks at 25 bps (extended) |
| Q3 | TWAP + current pair priced at the first read | `p1a::test_R_QR_3_twapPlusCurrentPricesAtTheTwapWhenPrimaryFails` (new) |
| Q13 | basket `minCrankRaw` rounded down (every test price divided 1e36) | `p2b::test_R_BSK_2_minCrankRawRoundsUpAtAnIndivisiblePrice` (new) |
| Z2 | the v3 callback pays the active pool whoever calls it | `p2b::test_R_BSK_5_strangerCannotCallBackDuringALeg` with the new mock `ProbeV3Pool` (new) |
| Z12 | a leg pool on another pair accepted | `p2b::test_R_BSK_5_legPoolMustTradeTheLegsPair` (new) |
| Z6, Z9 | a stray launch token stays in the Zap; constituents-out sell paid to the caller | `p2b/fork::test_fork_R_BSK_5_zapSweepsStrayAndPaysTheRecipient` (new) |
| P16 | terms hash without the basket composition (only TOKEN quotes were checked) | `fullline::test_fullLine_R_POR_4_termsHashCoversTheBasketComposition` (new) |
| P24 | `_pull` ignores a `false` return | `p1d::test_R_LC_5_falseReturningTransferIsUnpaid` (new) |

**Docs:**
- `docs/portal9/audit/mutation/SUMMARY.md` is regenerated by `make mutate` at `c37d4cba`, with every mutant and its
  first killing tests.
- `docs/portal9/audit/MUTATION_COVERAGE.md` gets §7 (this table, what each survivor said about the tests, what is still
  not mutated) and an R16a header line.
- No `src/` bug was found.

## Questions

1. **The full-line invariant suite lowers its own runs.** It sets 32 × 100 by default and 128 × 200 under `ci`, both
   below the profile defaults (256 × 500; `ci` 512 × 500). v2.19 §0.11 Q8 says no suite may do that, but this run's
   list named only B8. I left it unchanged (the conservative option).
   - Cost of restoring: 18 invariants take about 21–24 s now. The defaults are 40× the calls (~15 min) and `ci` 80×
     (~30 min), measured from the current rate.
   - Options: (a) restore both; (b) keep 32 × 100 in `make ci` and use the defaults under `ci`; (c) keep as is and
     record an exception.
2. **B1, the basket mocks:** I read "one contract per file" literally, so `MockFotToken.sol` and `MockReentrantToken.sol`
   are separate files. OK, or one `P2bBasketMocks.sol` holding both (two contracts from the same run)?
3. **The fork tests still fall back to `arc.drpc.org`** when run directly with `forge test` and `ARC_RPC_URL` unset;
   only `make ci-fork` refuses. Remove the fallback from the tests too (a test-only change, ~11 files), so a bare
   `forge test` cannot reach a public RPC?
4. **`tools/check-reqs` was fixed inside the merge commit**, so the reqs gate passes on v2.20. Confirm that, or should
   it be a separate commit next time? Its result on v2.17 and v2.19 is unchanged.
5. **B4:** the history table has no v2.20 row (it is the current spec, described at the top). v2.18 was never copied
   into `docs/portal9/`. Copy it in, for a complete history?
6. **Z6:** the new fork test pins that a launch token sent to the Zap outside a zap goes to the next buyer, so the Zap
   still ends empty (I-14). Is that the intended owner of a stray, or should the Zap leave strays alone?
7. **Mutants killed only on the fork.** Z6 and Z9 are killed only by a fork test, so the GitHub gate lane (no fork)
   cannot catch them. They are caught by the fork lane once `ARC_RPC_URL` is set (v2.20 R15b Q8). OK?
8. **B7 cost:** IdentityClaims at 512 × 500 takes 588 s standalone, the slowest suite in the `ci` profile. It is within
   the gate job's 90-minute timeout. Fine as decided (R15b Q3), or cap `ci` runs for this suite?

## Files and commits

`d0d82dc4` merge · `9a833728` I-8 · `5063f8c1` B1 · `ad238d69` B2 · `d852fbdc` B3 · `c55cbf30` B4 · `cf8f3ee7` B5 ·
`88b9c448` B6 · `158c5708` B7 · `d6f8a3b0` B8 · `1014b764` B9 · `c37d4cba` Part C (lists, killing tests, runner fix)
· then the docs commit: this report, the README row, `SUMMARY.md`, `MUTATION_COVERAGE.md`.

Scratch, under `$TMPDIR` only:
- `r16a/`: split helper, bytecode checks, logs;
- `r16a-fhome/`: the Foundry home with the RPC cache;
- `argus-mutate/20261003-*`: the mutation run directories.

Nothing pushed. The working tree is clean after the docs commit.

## R16d (v2.22 follow-ups)

Run R16d (W2), against spec v2.22 (§0.14), on `portal9/p5-full-line` from `4dd67c97`. Three commits plus this docs
commit; no `src/` change, compiler settings untouched, `make ci` green at every commit. Nothing pushed.

| # | Commit | What | `make ci` |
|---|---|---|---|
| 1 | `19fe361c` | v2.22 copied into `docs/portal9/` (`cmp` identical; 211,060 bytes, SHA-256 `8804bc7c…1b68ac`, verified before copying). README lines 3 and 6, REQUIREMENTS line 3 replaced with the given text. v2.18 (R16a Q5) and v2.21 copied (`cmp` identical) with history rows. **v2.20 also got a row**: it stops being the current spec, and R14 Q4 asks for a row for every spec version in the folder. The note under the table now says every row, v2.8–v2.21, is `cmp` identical (all 15 spec files re-checked). `check-reqs` reads v2.22: 115 R-IDs, index consistent | 470 / 470, 263 s |
| 2 | `6e3032d6` | Full-line invariants (R16a Q1): default 32 × 100 kept as the recorded exception, NatSpec cites v2.22 R16a Q1; `ci` at 512 × 500. Gate `timeout-minutes` 90 → 120 | 470 / 470, 326 s |
| 3 | `42739907` | Fork tests read `ARC_RPC_URL` only (R16a Q3); see the file list | 470 / 470, 171 s |

### Commit 2: the `ci` lines are kept, set to 512 × 500 (a deviation from "remove")

The prompt said to remove the suite's `ci` override. **Removing it does not give 512 × 500.** In Foundry 1.7.1 a
`default.` inline key applies under *every* profile that does not set the same key itself. Measured in a scratch
project (profile defaults 7 runs default / 9 runs ci; one invariant with `default.invariant.runs = 3`). Under
`FOUNDRY_PROFILE=ci`, the annotated invariant ran **3** runs and the unannotated one **9**. `default.fail-on-revert = true`
also reached `ci`. So with the `ci` lines deleted, `ci` would have run 32 × 100. The suite now carries
`ci.invariant.runs = 512` / `ci.invariant.depth = 500`, equal to `[profile.ci.invariant]` in `foundry.toml`, and the
NatSpec says why and that they must stay equal. The IdentityClaims suite (`default.depth = 200`, `ci.depth = 500`)
already works this way. The other invariant suites set only `default.fail-on-revert`, so they get the profile's runs
under `ci`.

### Full-line invariants at 512 × 500 (`FOUNDRY_PROFILE=ci`, no network; this machine: 10 cores, 4P + 6E)

| Invariant | Result | Runs | Calls | Reverts |
|---|---|---|---|---|
| I-1 `invariant_I_1_exactTaxEveryShape` | PASS | 512 | 256,000 | 0 |
| I-2 `invariant_I_2_noSwapRevertsFromFeeDelivery` | PASS | 512 | 256,000 | 0 |
| I-3 `invariant_I_3_escrowsSolvent` | PASS | 512 | 256,000 | 0 |
| I-4 `invariant_I_4_drawsWithinEntitlement` | PASS | 512 | 256,000 | 0 |
| I-5 `invariant_I_5_routerLegs` | PASS | 512 | 256,000 | 0 |
| I-6 `invariant_I_6_streamsChangeOnlyByPowers` | PASS | 512 | 256,000 | 0 |
| I-7 `invariant_I_7_accrualOnlyFromSwaps` | PASS | 512 | 256,000 | 0 |
| I-8 `invariant_I_8_exclusionsFrozen` | PASS | 512 | 256,000 | 0 |
| I-9 `invariant_I_9_factoriesPortalOnly` | PASS | 512 | 256,000 | 0 |
| I-10 `invariant_I_10_identityClaims` | PASS | 512 | 256,000 | 0 |
| I-11 `invariant_I_11_cto` | PASS | 512 | 256,000 | 0 |
| I-12 `invariant_I_12_laneExecutor` | PASS | 512 | 256,000 | 0 |
| I-13 `invariant_I_13_pauseAffectsOnlyLaunch` | PASS | 512 | 256,000 | 0 |
| I-14 `invariant_I_14_basketCollateralisedZapEmpty` | PASS | 512 | 256,000 | 0 |
| I-15 `invariant_I_15_bondNeverFalse` | PASS | 512 | 256,000 | 0 |
| I-16 `invariant_I_16_oracleFailureNeverRevertsSwap` | PASS | 512 | 256,000 | 0 |
| I-17 `invariant_I_17_onlyOwnPositionAddsLiquidity` | PASS | 512 | 256,000 | 0 |
| I-18 `invariant_I_18_noSameBlockProfit` | PASS | 512 | 256,000 | 0 |

**18 / 18 pass, 4,608,000 calls in total, 0 reverts** (`fail-on-revert` on). Suite **1,270 s**, 9,561 CPU-s by forge's
count. The whole command took 21 min 51 s, including a 39 s compile, with 8,800 user-CPU-s. Forge runs the 18 invariants in
parallel and reports no per-invariant time. No invariant failed, so the bug rule was not triggered. The ~30 min in
R16a Q1 was a 1-core extrapolation; the parallel wall time here is ~21 min.

### `FOUNDRY_PROFILE=ci make ci` time estimate

Measured under `FOUNDRY_PROFILE=ci`, non-fork, split in two runs:

| Part | Wall | User CPU |
|---|---|---|
| The full-line invariant suite alone | 1,270 s (suite), 1,311 s (command) | 8,800 s |
| The other 41 suites, 452 tests (`--no-match-path 'test/{*/fork/*,fullline/ArgusV6FullLineInvariant.t.sol}'`) | 622 s | 2,844 s |
| Slowest of those: IdentityClaims invariants (512 × 500) | 622 s | — |
| then TakeoverDesk invariants | 405 s | — |
| then Escrow invariants | 190 s | — |

- **Here (10 cores):** about 11,600 test CPU-seconds. Run as one command, the floor is max(the 1,270 s suite, 11,600 / 10
  cores) ≈ **21–25 min**, plus the build.
- **The GitHub gate (`ubuntu-24.04`, private repo):** GitHub's standard runner for a private repo has **2 vCPU**. That
  is from GitHub's documentation as I recall it, not measured here. The work is CPU-bound, so the estimate is
  11,600 / 2 ≈ **97 min at this machine's per-core speed**. Add a from-scratch via-IR build, which the runner has no
  cache for (not measured here), and a runner core probably slower than this Mac's.
- **The estimate is over 75 min, so the gate's `timeout-minutes` is now 120** (commit 2, with a comment). It may still
  not be enough: see Q1.

### Commit 3: files changed

All the fallbacks were the same line,
`vm.createSelectFork(vm.envOr("ARC_RPC_URL", string("https://arc.drpc.org")), FORK_BLOCK);`. It now reads
`vm.createSelectFork(ArcForkRpc.url(), FORK_BLOCK);`, with an import:

1. `contracts-portal9/test/arc/ArcForkRpc.sol` (new): library `ArcForkRpc.url()`. It returns `ARC_RPC_URL`, or, unset
   or empty, reverts with the required message.
2. `contracts-portal9/test/fullline/fork/ArgusV6FullLineFork.t.sol`
3. `contracts-portal9/test/integration/fork/ArgusV6IntegrationFork.t.sol`
4. `contracts-portal9/test/integration/fork/ArgusV6LaneExecutorIntegrationFork.t.sol`
5. `contracts-portal9/test/p1a/fork/ArgusV6PricingFork.t.sol` (also its NatSpec: "ARC_RPC_URL only")
6. `contracts-portal9/test/p1b/fork/ArgusV6P1bFork.t.sol`
7. `contracts-portal9/test/p1c/fork/ArgusV6P1cFork.t.sol`
8. `contracts-portal9/test/p1d/fork/ArgusV6P1dFork.t.sol`
9. `contracts-portal9/test/p2b/fork/ArgusV6P2bFork.t.sol`
10. `contracts-portal9/test/p3/fork/ArgusV6P3Fork.t.sol`
11. `contracts-portal9/test/p4a/fork/ArgusV6P4aFork.t.sol`
12. `contracts-portal9/test/p4b/P4bForkBase.sol` (the base of the two `test/p4b/fork/*` suites)
13. `contracts-portal9/Makefile`: comment only (it said the suites fall back to a public RPC)
14. `.github/workflows/portal9.yml`: header comment only (same)

Searched with `grep -rn 'drpc\|thirdweb\|ARC_RPC_URL\|createSelectFork\|envOr' test script`. There were 11 fork sites
and no other RPC reference under `test/` or `script/`, and none is left.

### `make ci` / `make ci-fork` (final tree, `42739907`)

| Run | Result |
|---|---|
| `make ci` (default profile) | **470 / 470**, 42 suites, **171 s** (test phase 168 s) |
| `make ci-fork`, `ARC_RPC_URL=https://5042.rpc.thirdweb.com` | **99 / 99**, 12 suites, **5.8 s** (test phase 4.3 s; most reads came from the `$TMPDIR/r16a-fhome` RPC cache; no 429s) |
| `make ci-fork`, `ARC_RPC_URL` unset | exit 2 before building: `make ci-fork: ARC_RPC_URL is not set. …` |
| bare `forge test --match-path 'test/*/fork/*'`, `ARC_RPC_URL` unset | **12 / 12 suites fail at `setUp`** with `ARC_RPC_URL is not set: fork tests read Arc mainnet (chain 5042) at a pinned block; export ARC_RPC_URL or use make ci-fork`; 0 tests run; **1.1 s** wall, 5 ms in tests. The revert comes before `createSelectFork`, so no fork is opened |

### Questions

1. **The gate may not fit in 120 min.** The `ci` lane is ~11,600 CPU-seconds of tests. On a 2-vCPU private-repo runner
   that is ≥ 97 min before the build and before any per-core slowdown. Options:
   - (a) keep 120 and read the first GitHub run's time;
   - (b) run the full-line invariant suite as its own job (in parallel; ~8,800 CPU-s, ~75 min on 2 vCPU), so neither job nears its limit;
   - (c) a larger runner.
   I'd do (b) if the first run goes over 100 min.
2. **The inline-config behaviour (commit 2)** is Foundry 1.7.1's. If a later forge stops applying `default.` keys
   under other profiles, the explicit `ci` lines keep the result the same. OK to keep the explicit lines rather than
   the deletion the prompt asked for?
3. **Two audit documents still describe the removed fallback.** `docs/portal9/audit/AUDIT_PACKAGE_DRAFT.md:231-232` says
   "`ARC_RPC_URL` is optional, and the fork tests fall back to `https://arc.drpc.org`", and
   `docs/portal9/audit/DIFFERENTIAL_PLAN.md:12` quotes the old `envOr` line. Neither was in this run's scope, so I left
   them. Fix both in the audit-tag run (R16c)?
4. **Python tools keep a public fallback:** `tools/p4b-crank-replay/fetch/rpc.py:8` (thirdweb, then drpc),
   `tools/portal8-baseline/fetch_and_match.py:218` and `tools/v4-pin/check_v4_pin.py:36` (drpc). They are not fork
   tests and do not run in `make ci`. Remove those fallbacks too, or leave them as offline tools?

### Files and commits (R16d)

`19fe361c` docs · `6e3032d6` full-line invariants + gate timeout · `42739907` fork RPC · then this docs commit (this
section, the README row). Logs are under `$TMPDIR/r16d/`, and the Foundry home with the RPC cache is reused from
`$TMPDIR/r16a-fhome/`.
