# R15a report: P5 audit prep (docs only)

Spec v2.17 (`ARGUS_PORTAL9_PRD_FINAL_v2.17_2026-10-03.md`, SHA-256 `d7dc65fa…0301a0`, verified). Branch
`portal9/audit-prep`. Date 2026-10-03.

## What was done

- `git fetch origin`. **`origin/portal9/main` is f6e56e65, not 96b6a997.** PRs #127 (P2a), #129 (P2 desk) and #132
  (P3) have landed since 96b6a997, which is an ancestor of the new head. The branch was created from the live head,
  f6e56e65.
- Read-only reads of `origin/portal9/main`, `portal9/p3-identity-claims` (== main's content), `portal9/p4c-bucket-split`
  (f69791a2), `portal9/p2b-baskets` (f9b47bd8; one docs commit ahead of origin's 97d9ea3a), `portal9/deploy-config`
  (d712c4b5) and `portal9/p5-full-line` (== f6e56e65; no commits yet). W2's worktree was read and not touched.
- Six documents added under `docs/portal9/audit/`. No change to `src/`, `test/`, `foundry.toml`, `Makefile`, `README.md` or
  `REQUIREMENTS.md`. The sizes builds ran in scratch copies only.

| File | What it says |
|---|---|
| `AUDIT_REGRESSION_MAP.md` | 55 Portal 8 findings (52 open + 3 accepted). 39 PROVEN by named V6 tests (4 of them only on p4c), 2 PARTIAL, 1 MISSING, 7 off-chain, 6 n/a. Test specs for the 3 open ones plus 3 recommended |
| `INVARIANT_COVERAGE.md` | I-1…I-18 against 517 tests. **8 of 18 have no invariant or fuzz test** (I-1, I-2, I-9, I-13, I-15, I-16, I-17, I-18). Includes a gap-to-test table for R14/R16 |
| `HARNESS_PORT_PLAN.md` | The 270-test harness is **not on this machine** (n = 0 by 8 methods, with positive controls). The suite inventory comes from the extract, suites are mapped to V6, and the list of what M must copy is included |
| `AUDIT_PACKAGE_DRAFT.md` | Scope (every contract, LOC, via-IR size, margin), architecture, §7 powers, §15 risks, open items, §10 procedure, compiler settings, library linking for Etherscan |
| `DIFFERENTIAL_PLAN.md` | Curve/ticks, dividend ledger and surcharge: Portal 8 contracts, fork 23,926,200, source lines on both sides, 9 tests specified |
| `MUTATION_COVERAGE.md` | Every phase's mutation results per contract. §9.2 gaps: FeeRouter core 0, RewardAccounting 0, Escrow 3, FeeMath ~1 |

## Findings

1. **ESCROW-03 still reproduces on V6 (by reading the source; not run).** `ArgusV6Token` excludes only the Portal and
   `0x…dEaD` at construction (`ArgusV6Token.sol:103-113`). The Portal's step-6 list (`ArgusV6Portal.sol:519-532`) does
   not include the token, and `_update` treats `to == address(token)` as eligible. So tokens sent to the token's own
   address earn dividends nobody can claim, which is Portal 8's `test_token_tokensAtTokenAddress_earnUnclaimable`. §14
   calls ESCROW-03 "the sender's loss", but §15 does not list it. (Q2)
2. **GOV-02 was not built as the audit approved.** The audit and owner item 11 said the Safe approves every identity
   claim. V6 has a 2-of-3 server signer set with immediate, unlimited claims (§14 "Reduced and accepted", §15). The tests
   prove that no single key suffices. The auditor should be told about the change explicitly. (Q1)
3. **HOOK-11 cannot be reached by any current test.** `P1cBase._launch` hard-codes `treasuryBps = 3000`. HOOK-07's
   event is asserted only with `reclassified = 0`, the case Portal 8 already got right.
4. **EXEC-01/02/03/05 are proven only on p4c**, so they are not on main until P5 merges it. §9.2's "EXEC-01 PoC must
   fail" is covered by the P4b attack suite, but not as a literal port of the Portal 8 PoC (spec in the map, §3.4).
5. **Invariants:** no Foundry handler exists for the hook (swaps), FeeRouter, Portal, factories, LineControl, lane
   executor or Zap. `foundry.toml` has no `[invariant]` section, so suites run at defaults, and the only I-12 fuzz lowers
   itself to 64 runs. I-12's bound is checked from the start of the run, never "over any window of h blocks". I-7 (bold
   in §9.1) has no test that makes downstreams fail. W2 has no R14 invariant work committed or staged yet; it is
   part-way through merging p4c, with 4 conflicts.
6. **Mutation testing is not reproducible from the repo:** the runners lived in `$TMPDIR` and none is committed. §9.2's
   "router" (FeeRouter core) has never been mutated. RewardAccounting, Token, Locker, the readers, the factories and
   LineControl have no mutants either.
7. **Lock vault (R-LV-1):** `IArgusLockVault.sol` is still the placeholder on every branch. The spec required the
   interface frozen before P4 exit, and P4 has run to R10c without it. The vault and the executor's lock leg cannot be
   audited until it lands.
8. **No CI for Portal 9:** `.github/workflows` covers `contracts-ark` only, so every "make ci green" is a local run.
   **No deploy script:** the §10 order and the Q-R8-10 library link live only in test fixtures and the P1d-2 report.
9. **Main's docs pin spec v2.14.** `tools/check-reqs` on main checks against v2.14: 94/107 on-chain MUSTs cited on main
   alone, and 107/107 over main + p4c + p2b. W2's full-line merge is rewriting README/REQUIREMENTS.
10. **Merge hazard for P5a:** `test/p2b/P2bBase.sol` and `test/p2b/mocks/P2bMocks.sol` exist on main (TakeoverDesk) and on
    p2b-baskets (baskets) with different contents, and both declare `abstract contract P2bBase`.
11. **Sizes:** every via-IR runtime measured matches the reports. On the merged line the Portal is expected to be p2b's
    22,259 bytes (margin 1,741 ≥ 1,500, an inference), and PartsFactory is the tightest at 1,624.
12. **A related file found:** `~/Downloads/crank_replay_2026-10-01.zip` contains Andrew's `PrdCrank.t.sol` (P0 §7.5
    lists it as missing). It needs the harness base files to run.
13. **Spec housekeeping:** §0.2 items 4, 6, 9 and 11 are answered by the reports but not ticked. §0.2 #10b's "899–999 s"
    cardinality note is stale (the deploy-config branch measured cirBTC v3 at 3,600 and ARGUS v3 at 4,500).

## Questions for M

1. **GOV-02:** confirm the audit package presents GOV-02 as "the approved fix (Safe approves claims) was replaced by a
   2-of-3 signer set, accepted in §15", so the auditor reviews the signer-set design rather than the original fix.
2. **ESCROW-03, the token's own address:** fix it (one line in the token constructor, `isExcluded[address(this)] = true`;
   no Portal bytes), or accept it and add it to §15 with ESCROW-03? I recommend the fix: it is per-launch bytecode, cheap
   now and impossible after deploy.
3. **Base commit:** the prompt named 96b6a997 and I branched from the live `origin/portal9/main` f6e56e65. Keep that?
4. **"270-test port green" (§12):** is it met by a 270-row table where each harness test is ported (P), a V6 regression
   (R), or kept on Portal 8 only (K, for removed contracts and live checks), with P and R green on V6 and K green on
   Portal 8? Or must all 270 run against V6? Many cannot: the Converter, IdentityEscrow, attest module and the three
   executors are gone.
5. **Harness copy:** please copy `C:\1. Final Codes\Pinksale\Personal Projects\Arc\Portal 9\audit\` (without the RPC key
   file) plus `PORTAL_9_CHANGELIST.md` to `~/Desktop/Agent Mac/outputs/portal8-audit/`. The minimum set is in
   `HARNESS_PORT_PLAN.md` §5. Also: may the port reuse Andrew's harness code verbatim?
6. **Lock vault:** P4 exit required the interface frozen and it isn't. Does P5/P6 go ahead with the placeholder, with the
   vault and the executor's lock leg as a later audit increment? Or does the audit wait? Note that a vault change after
   the audit means a new executor and a new Portal.
7. **Mutation tooling:** commit a runner and logs (`tools/mutate/`, `make mutate`). Gambit, or the phases' Python
   runner formalised? This adds a Makefile target in R15/R16.
8. **Invariant config:** may R14/R16 add an `[invariant]` section (runs/depth, plus a `ci` profile) to `foundry.toml`?
   That is not a compiler setting, but the file is otherwise frozen.
9. **Differential:** (a) state in §3 that the V6 surcharge cap omits Portal 8's `BASE_FEE_BPS`, so in second 0 the V6
   surcharge is up to 100 bps larger; (b) may the one V5 library file (`ArgusV5RewardAccounting`) be compiled with 0.8.26
   under `test/p8diff/` for D-DIV-1? (c) refetch P4b's 160 MB Portal 8 log cache in R16, or commit a trimmed copy?
10. **CI and deploy script:** add a Portal 9 GitHub workflow (fork lane with the `ARC_RPC_URL` secret) and a P7 deploy
    script, both before P6, so the auditor's commit has a CI record and the library-link step is reviewable?
11. **Deploy config Q1–Q5** (`portal9/deploy-config`) are still unanswered: the minLiquidity basis for drained pools,
    whether to admit or defer XAUM, GBPA cardinality, the $1 basket unit, and the 5% reference move.
12. **Auditor (§0.1 #2):** not named. The package draft is ready to send once the full line is merged and tagged.
