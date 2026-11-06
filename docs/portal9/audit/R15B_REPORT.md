# R15b report: P5 fixes and test infrastructure (W3)

Spec v2.19 (`ARGUS_PORTAL9_PRD_FINAL_v2.19_2026-10-03.md`, 197,067 bytes, SHA-256 `4ae8c02f…2314e9`, verified before the
copy and `cmp`-identical after it). Branch `portal9/p5-fixes`, created from `origin/portal9/main` at **`f6e56e65`**
(`git fetch origin` first; main had not moved). Date 2026-10-03. Nothing pushed, deployed, broadcast or signed; no key used.

## Commits

| # | SHA | Title | `make ci` |
|---|---|---|---|
| — | `59d94ade` | Merge `portal9/audit-prep` (R15a docs, PR #137) into `portal9/p5-fixes` | docs only |
| 1 | `3fe41fab` | Portal 9 docs: spec v2.19 | docs only (the check-reqs report reads v2.19) |
| 2 | `bdceca1e` | Portal 9 ESCROW-03: the token excludes its own address (v2.19) | green, 380 tests |
| 3 | `c49889c3` | Portal 9 P5 tests: HOOK-11, HOOK-07 | green, 384 tests |
| 4 | `ffa78413` | Portal 9 test config: invariant profile | green, 384 tests |
| 5 | `b7d8b1d2` | Portal 9 mutation tooling (tools/mutate) | green, 393 tests |
| 6 | (this commit) | Portal 9 CI workflow (+ this report) | green, 393 tests; the GitHub configuration green, 352 tests |

**The merge before commit 1.** `AUDIT_REGRESSION_MAP.md` and `MUTATION_COVERAGE.md`, which commits 2, 3 and 5 must
update, exist only on `portal9/audit-prep` (PR #137, open), not on main. I merged `origin/portal9/audit-prep`
(`16c1d295`, docs only, no conflicts) with a merge commit rather than recreate the files. If #137 lands first, this
merge becomes a no-op in the PR's diff. Question 1.

### Commit 1: spec v2.19
The spec is copied into `docs/portal9/` (older versions kept). The three lines were replaced with exactly the given
text: `docs/portal9/README.md` lines 3 and 6 and `docs/portal9/REQUIREMENTS.md` line 3. They were the spec lines on main
(they pointed at v2.14). `tools/check-reqs` picks the newest spec by glob and now reports against v2.19: 115 R-IDs,
index consistent, 94/107 on-chain MUSTs cited on main (unchanged).

### Commit 2: ESCROW-03
- `src/ArgusV6Token.sol`: the constructor adds `isExcluded[address(this)] = true` and emits `Excluded(address(this))`,
  after the Portal and dEaD, plus the R-TOK-4 NatSpec line. The token holds no balance at construction and the eligible
  supply is 0, so nothing needs settling. The init code is still `creationCode ++ abi.encode(name, symbol)` (R-TOK-1).
  This is the only `src/` change in the run. The constructor now emits three `Excluded` events (Portal, dEaD, the
  token), which matters to an indexer that counts them. The Portal never calls `exclude(token)`, which would now revert
  `AlreadyExcluded`, and `markPool(token)` was already impossible (the token has no `factory()`).
- **Tests:**
  - `test_ESCROW03_tokensAtTokenAddressEarnNothing` (`test/p1b/ArgusV6Token.t.sol`) is the V6 regression for Portal 8's
    `ESCROW/EscrowUnit.t.sol::test_token_tokensAtTokenAddress_earnUnclaimable`. Tokens sent to the token's address
    leave the eligible supply and earn 0, and the remaining holders take the whole accrual (50:300 of 7,000, then
    again after a second deposit).
  - `test_ESCROW03_tokenSelfAddressDividends` (`test/p1d/ArgusV6Portal.t.sol`) does the same on a real launch:
    AUDIT_REGRESSION_MAP §3.2 with the asserts flipped.
  - **Port caveat:** the Portal 8 harness is still not on this machine (§0.11 Q5 pending), so the port follows the
    test's description in the audit extract (line 1574) and the map's spec, not its source. Question 10.
- **Existing tests updated, all to add the new exclusion, none weakened:**
  - `test_R_TOK_1_fixedSupplyToPortalNameSymbolOnly` asserts the three constructor exclusions on a freshly created token.
  - `test_R_TOK_4_exclusionsFrozenAfterBind` adds `isExcluded(address(token))`.
  - The Portal's `_checkBinds` (used by every full-launch test) adds the token to the 12 addresses it checks.
- **Mutant `T-SELF`** (the two new lines removed) is killed by both ESCROW03 tests (`tools/mutate`, list `token`).
- **REQUIREMENTS:** R-TOK-4's notes only. **AUDIT_REGRESSION_MAP:** ESCROW-03 → fixed / PROVEN; counts updated.

### Commit 3: HOOK-11, HOOK-07 (+ HOOK-02)
- `P1cBase.Cfg` gains `split`, `treasuryBps` and `alloc`. Unset, `_launch` binds exactly as before (3,000 and 20% per
  lane). Every existing P1c test passes unchanged.
- **HOOK-07** (`test_R_HOOK_9_feeBookedExactWithReclassified`): no holder, so the dividend slice is reclassified.
  - After the window, the event is asserted exactly: fee 10e6, reclassified 1.4e6 > 0, toEscrow = fee − reclassified,
    toRouter = reclassified.
  - In second 0: toRouter = surcharge + reclassified, with surcharge > 0 and reclassified > 0.
  - In both cases every event term equals the measured 6909 deltas, in both orderings.
- **HOOK-11:**
  - `testFuzz_HOOK11_zeroTreasuryFullDividendRetiredCarry` runs at treasury 0 with 100% dividends: two holders buy,
    both sell out (eligible supply 0, a carry retired), then a new buyer and a dust buy. It asserts each `FeeBooked`
    identity, escrow receipts == the sum booked, and liability ≤ the sum booked. The dust is bounded to [2, 200]: a
    gross of 1 is refused by design.
  - The natural carry stays below one wei, so the `reclassified <= fee` clamp is driven separately by
    `test_HOOK11_retiredCarryAboveFeeClamped`: a retired carry of 5 whole wei is written with `vm.store` (slot 8,
    checked via `carryScaled()`), and a fee of 1 is booked as toEscrow 0, toRouter 1, with no revert.
- **HOOK-02** (§3.5, recommended; runs on main): `test_HOOK02_emptyFloatLargeFirstBuyNeverReverts`.
- **Not done here:**
  - EXEC-01 (§3.4) needs p4c's suite (R16).
  - GOV-04 (§3.6) is a deploy-script check (R17).
  - ESCROW-03 (§3.2) was done in commit 2.

### Commit 4: invariant profile
`foundry.toml` gains `[profile.default.invariant]` at runs 256 and depth 500 (Foundry's defaults, now explicit), and
`[profile.ci.invariant]` at runs 512 and depth 500 for the GitHub workflow. Nothing else in the file changed; the
compiler settings are untouched.

**Suites setting their own runs below the default, on main:** one. `ArgusV6IdentityClaimsInvariantTest` had
`forge-config: default.invariant.runs = 128` and `depth = 200`. Its runs are restored to 256; its depth stays at 200
(question 3). No suite sets its own fuzz runs. P4c's I-12 fuzz is not on main (R16). The other inline configs only set
`fail-on-revert = true`.

## Token-hash fallout

`type(ArgusV6Token).creationCode`, keccak256 over the bytes in `out/` (via-IR, the frozen settings):

| | Old (`src/` of `3fe41fab` = main `f6e56e65`) | New (`bdceca1e` onward) |
|---|---|---|
| ArgusV6Token creation code | `0x894d7b5533a9f372a96262d4e7563bf43448e618e56e4489d80e3c8eae385534` | `0xb9a1cd849258aef8f7a4f59048e0648addbffa8217cab619f9c5698efbad29f6` |
| ArgusV6Token runtime | `0xc6a1354f…24e2780` (6,426 bytes) | `0x862f8177…3842c90` (6,426 bytes) |
| ArgusV6TokenFactory creation | `0x034ce950…f54977` | `0xc258373b…2a0d46` |

- **Whole-tree diff:** creation and runtime hashes of all 26 non-interface artifacts, before vs after. Only
  `ArgusV6Token` and `ArgusV6TokenFactory` changed. The Portal, PartsFactory, HookFactory, TaxHook, Escrow and every
  library are byte-identical, the Portal compared on its unlinked bytecode.
- **What depends on the hash, committed in this repo:**
  - `tools/mine-hook-salt` and `script/MineHookSalt.s.sol` / `HookSaltMiner.sol` mine the hook salt only. The hook's
    init code embeds the escrow and locker, not the token, so they do not read the token's hash. No change.
  - `test/p1d/ArgusV6PortalWiring.t.sol:361` checks `tokenFactory.tokenInitCodeHash(name, symbol)` against a hash it
    computes at runtime. It passes; no change.
  - No committed constant, fixture, vanity salt or predicted token address exists. Searched: 32-byte literals under
    `src/ script/ test/ tools/`, `tokenSalt` literals, `git ls-files` for vanity, grind or salt. All six P1d fixtures
    mine their token salt at runtime.
  - `ark-web/lib/hookSalt/*` is the Portal 5–8 miner (splitter / Portal #6 paths) and does not target V6.
- **For the site:** the vanity grinder must hash the new creation code: `keccak256(creationCode ++ abi.encode(name,
  symbol))`, with the creation code from a build of this commit, or read `TokenFactory.tokenInitCodeHash(name, symbol)`
  from the deployed factory. Any address mined against the old code is now wrong. Question 9.

## Sizes (runtime, via-IR; gate 24,000)

| Contract | Before | After | Margin after |
|---|---|---|---|
| ArgusV6TokenFactory | 9,534 | 9,569 (+35) | 14,431 |
| ArgusV6PartsFactory | 22,376 | 22,376 | 1,624 |
| ArgusV6Portal | 22,191 | 22,191 | 1,809 |
| ArgusV6Token | 6,426 | 6,426 (constructor only; init 8,222) | 17,574 |

## Invariant config timings

`make ci` (build -D warnings, sizes, test, reqs), warm cache, this machine (10 cores, shared with two other sessions, so
wall time is noisy; CPU time is also given):

| Run | Config | Tests | Test-phase wall | `make ci` wall | Test CPU |
|---|---|---|---|---|---|
| Baseline, `f6e56e65` + R15a docs | no `[invariant]`; IdentityClaims 128 × 200 | 378 | 152.7 s | **155.2 s** | 539 s |
| Commit 4 | default 256 × 500; IdentityClaims 256 × 200 | 384 | 158.8 s | **178.3 s (1.15×)** | 660 s |
| Trial, not adopted | `FOUNDRY_PROFILE=ci` test phase with IdentityClaims 256 × **500** | 384 | 271.1 s (1.75×) | — | 844 s |
| GitHub configuration | `FOUNDRY_PROFILE=ci make ci TEST_ARGS=<no fork>` (ci: fuzz 5,000, invariants 512 × 500) | 352 (32 suites) | 295.2 s | **297.5 s** (here, not on a GitHub runner) | 1,450 s |

The other `make ci` runs in this session (137–247 s for the same work) show the noise. The critical path is the slowest
invariant suite: TakeoverDesk and Escrow at about 159 s each, and IdentityClaims at 123 s with depth 200. At depth 500
IdentityClaims alone took 169 s standalone and 270 s in the full run. That is why its depth is a question rather than
a change.

## Mutation testing (commit 5)

`tools/mutate/` holds `mutate.py` (the runner) and `mutants/*.json` (committed lists).
- **Make targets:** `make mutate [TARGET=…] [ONLY=…] [JOBS=…]` and `make mutate-check`. Neither is in `make ci`.
- **Logs:** each run writes logs and `results.json` under `$TMPDIR/argus-mutate/<run>/`.
- **Summary:** a full run writes `docs/portal9/audit/mutation/SUMMARY.md`.
- **Method:** the runner clones the project into the run directory and never edits the repo's `src/`. Each mutant
  is checked to occur exactly once, and each file is restored byte-for-byte.
- **Invariant depth:** suites run at 32 runs × depth 100 inside mutation runs (a printed override; question 7).

First pass, then final, on the commit 5 tree:

| Target | Generated | First pass: killed / survived / equivalent | Survivors closed by | Final: killed / survived / equivalent |
|---|---|---|---|---|
| FeeRouter, incl. 80/20 split | 16 | 15 / 1 / 0 | R13: `test_R_FR_2_redeemsOneWei` | 16 / 0 / 0 |
| ArgusV6RewardAccounting | 17 | 11 / 5 / 1 | A1, A6, A8, A13, A14: four `test_R_TOK_3_*` tests | 16 / 0 / 1 |
| Escrow accounting | 20 | 16 / 4 / 0 | E3, E4: `test_R_ESC_1_sharesFloorOnIndivisibleReceipts`; E6: `test_R_ESC_1_claimCoverageCountsPoolForfeit`; E20: `test_R_ESC_5_closedIdentityEpochFullyDrawn` | 20 / 0 / 0 |
| Fee math (FeeMath, SwapCases, hook `_book`/`_surcharge`/`_legPips`/`_snipeTaxBps`) | 19 | 15 / 3 / 1 | F2: `test_R_HOOK_11_exactInGrossOfOneRefused`; F15, F19: equivalent | 16 / 0 / 3 |
| TakeoverDesk | 16 | 15 / 1 / 0 | D1: equivalent | 15 / 0 / 1 |
| Token exclusions (beyond §9.2) | 3 | 3 / 0 / 0 | — | 3 / 0 / 0 |
| **Total** | **91** | **75 / 14 / 2** | 11 tests, 3 arguments | **86 / 0 / 5** (0 stillborn; 28.8 min wall, 3 lists in parallel) |

**Equivalent mutants and why:**
- **A3:** at `quoteAmount == room` the overflow is 0 and every write is a no-op.
- **F6:** a zero gross pays fee 0, and `fee >= gross` refuses it with the same error.
- **F15:** at 3 s, `9,900 >> 14 = 0`. Equivalent for these constants only.
- **F19:** `checkFill` is false only for the lane executor, which is always FULL-exempt, so the fee is 0.
- **D1:** `approve` has already refused a lapsed application, so the one being approved is open and `openCount ≥ 1`.
- **R6 was not equivalent:** I had annotated it so, and it was killed (a test asserts the extra `Distributed` event).
  The annotation is removed.

**What the survivors exposed (each is a test now):**
- E4 is a real over-allocation: on 7 quote-wei of receipts, the treasury takes 3 and the lanes 5. Nothing pinned the
  rounding direction.
- The dust guard `fee >= gross` was only ever exercised at gross 0, which is refused earlier.
- The sub-wei carry paths (A1, A6, A8, A13) are invisible at 18-decimal balances; the new tests use 3- and 7-wei
  eligible supplies.

`MUTATION_COVERAGE.md` gains §6, with the table and the not-yet-mutated list.

## CI workflow (commit 6)

`.github/workflows/portal9.yml` runs on `pull_request` into `portal9/**` and on `workflow_dispatch`.

- **Pins:** actions by commit SHA (`actions/checkout` v4.2.2 `11bd7190…`, `foundry-rs/foundry-toolchain` v1.4.0
  `82dee4ba…`, SHAs resolved with `gh api`), Foundry `v1.7.1` (the local version), `submodules: recursive`.
- **`gate` lane:** `FOUNDRY_PROFILE=ci make ci TEST_ARGS="--no-match-path 'test/*/fork/*'"`, then the sizes and
  check-reqs steps.
  - The fork tests are excluded because, with `ARC_RPC_URL` unset, they fall back to `https://arc.drpc.org` (e.g.
    `test/p1c/fork/ArgusV6P1cFork.t.sol:118`). A gate must not depend on a free endpoint.
  - `TEST_ARGS` is a new optional Makefile variable, empty by default, so local `make ci` is unchanged.
  - Checked locally: the glob excludes all 6 fork suites (`forge test --list`: 0 left), and `--match-path` selects
    exactly those 6.
- **`fork` lane:** runs `forge test --match-path 'test/*/fork/*'` only when the `ARC_RPC_URL` secret is set.
  - A `detect-rpc` job reads the secret into an output. The fork job's `if:` on that output makes GitHub report it as
    **skipped**, not failed or passed. Secrets are not passed to fork PRs, so it is skipped there too.
- **Untouched:** the `contracts-ark` workflows.
- **Checked:** YAML parse with Ruby's YAML loader passed. `actionlint`, `yamllint` and PyYAML are not installed here, so
  no Actions-schema lint ran.
- **It has not run on GitHub.** The first PR run is its test.

## Network use (hard rules)

- No deploys, broadcasts or keys.
- **One deviation from "cache under `$TMPDIR`":**
  - `make ci` includes the six fork suites, which read Arc mainnet at block 23,926,200 through Foundry's RPC cache in
    `~/.foundry/cache/rpc/5042/`, not `$TMPDIR`.
  - With `ARC_RPC_URL` unset, a cache miss goes to `arc.drpc.org`. The cache file was rewritten during this session,
    which forge does on every fork run, so I cannot show that no request left the machine.
  - Every fork test passed, and no 429 or RPC error appeared.
  - `make ci` ran 7 times in full with the fork suites, plus once in the GitHub configuration (fork suites excluded)
    and one test-only trial at the `ci` profile.
  - The mutation test sets contain no fork suite.
  - Question 5.

## Files that should go (none deleted)

- `contracts-portal9/test/p1d/Scratch.t.sol` (`P1dFixtureSelfTest`) and `contracts-portal9/test/p1c/Smoke.t.sol`
  (`P1cFixtureSelfTest`) are fixture self-tests on main whose names say scratch/smoke. Keep, rename or delete (question 6).
- No scratch files were added by this run. Everything throwaway is under `$TMPDIR/r15b/` and `$TMPDIR/argus-mutate/`.

## Findings

1. **ESCROW-03 is fixed and proven.** Only the token and TokenFactory bytes changed; the token's init-code hash is new.
2. **A latent accounting edge in the HOOK-11 clamp** (by reading; not measured on a real flow).
   - When `reclassified > fee` and the hook clamps, the excess (`reclassified − fee` wei) stays in the escrow. The
     token's `totalReclassifiedRaw` still counts it, and `receipts()` treats that as already-drawn.
   - So `receipts()` counts those wei twice, and the lanes could end short by that many wei.
   - It needs a retired carry of more whole wei than the fee: about 1e11 carry retirements per launch (each retirement
     is < the eligible supply ≤ 1e27 scaled units; one wei is 2^128). It is reachable only in tests with `vm.store`.
   - Question 4.
3. **The fork suites are part of `make ci` and reach a public RPC by default** (above).
4. **`ArgusV6Portal.sol:516-517` has a stale comment:** "the token excludes the Portal and dEaD itself". Only item 1
   could touch `src/`, and editing a Portal comment changes its CBOR metadata hash, so it is unchanged. Question 2.
5. **Mutation exposed six classes of untested behaviour,** listed above. E4 is the only over-allocation one.

## Questions for M

1. **The audit-prep merge:** OK to carry R15a's docs in this PR through the merge commit `59d94ade`? The alternative is
   to land #137 first; the merge then becomes a no-op.
2. **The stale Portal comment** (`ArgusV6Portal.sol:516-517`): fix it in the next change that already alters the Portal's
   bytes (the P5a merge), or leave it?
3. **IdentityClaims invariant depth:** keep 200 (P3's setting; Q8 named runs only), or restore 500? The cost is about
   +90 s on the critical path of `make ci`: about 1.6–1.8× the baseline by the trial above, over the 1.5× budget.
4. **The clamp edge (finding 2):** accept it in §15 as unreachable, or fix it in a later token or hook change? One way
   is for the hook to report the clamped excess back so the ledger books only `fee`. Either way the code change is
   outside R15b's scope.
5. **Fork suites in `make ci`:** should they skip when `ARC_RPC_URL` is unset (a test-only change), or move to a
   separate `make test-fork`? Today a plain `make ci` reaches `arc.drpc.org` on a cache miss.
6. **`Scratch.t.sol` / `Smoke.t.sol`:** rename them to `*SelfTest.t.sol`, delete them, or keep them?
7. **Mutation depth:** the runs here use invariants at 32 × 100. Is that acceptable as §9.2 evidence for the audit
   package, or should the package's run be at 256 × 500 on the merged line? That would take several hours on this
   machine.
8. **GitHub:** add the `ARC_RPC_URL` repository secret (for the fork lane) and make `portal9 / gate` a required check on
   `portal9/**`? The workflow has never run; the first PR is its test, and the ci-profile wall time on a GitHub runner
   is unknown.
9. **Vanity grinder:** who updates the site's grinder to the new creation code (`0xb9a1cd84…`)? The site is not in this
   repo.
10. **ESCROW-03 port:** when the Portal 8 harness arrives (§0.11 Q5), re-check `test_ESCROW03_*` against the original
    `test_token_tokensAtTokenAddress_earnUnclaimable`. This port was written from its description.
