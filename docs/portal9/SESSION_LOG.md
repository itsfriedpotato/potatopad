Earlier entries are in the root `SESSION_LOG.md` (frozen after `97536097`; never edit it, see `AGENTS.md`).

# Argus Portal 9 — session log (from 2026-10-06 (i))

## 2026-10-06 (i) — rulings recorded; pre-handoff Lows fixed; three review rounds (tools and docs only)

- **Rule:** root `SESSION_LOG.md` frozen (blob `90ece721`, as at `97536097`); `make ci`'s first target `session-log`
  fails otherwise (content pin, after round 1 showed a history walk misses the PR's own commits on GitHub's merge ref).
  Scratch-clone proof, 9 cases: clean 0; working-tree edit, merged edit, edit inside a merge, deleted, renamed, PR merge
  ref with a violation all 2; clean merge ref and squash 0; mutant `exit 1` → `true` lets an edit pass.
- **Rulings (M, 2026-10-06), docs only:** identity signers option A (runbook §1 row 9; spec wording it departs from
  listed there; GOV-02's acceptance basis changes, tell the auditor); X/GitHub verification is Potato's; sell-back to the
  12.1 funder (§6.1, now checked against the 12.1 transactions' Transfer logs); panel sell path once by hand (§6.2, 12.13).
  Also in `control/decisions.md`.
- **Code:** `e2bd300d` Lows 8, 11, 12, 13, 14 (part), 15 (part), 17, 20; `6b67010f` round 1 (guard H, v4 keys M1, bundle
  inputs M2, Lows); `0978d753` round 2 (bundle re-derives the predictions M, guard message M, admission fields, Lows).
  No `src/`, `script/`, `foundry.toml`, `lib/` change; no ci-fork / invariants.
- **Evidence:** `make ci` exit 0 at `e2bd300d`, `6b67010f`, `0978d753`: 562/562, pytests 139 → 149 → 158 (+ 33).
  pymutate both lists at `0978d753`: 105, 103 killed, 2 equivalent (D13, F21), 0 survived. Bundle gate proven with forge
  on a rehearsal-config copy (control 4 files; edited `line.BasketFactory` refused, 0 files; temp files deleted).
  Preflight on the committed config: 12 offline, 12 with both public RPCs (read-only), anvil 19. Raw logs:
  `outputs/argus/PRE_HANDOFF_2026-10-06i/`.
- **Review:** round 1 ×2, round 2 ×2, round 3 ×1. Highs and Mediums fixed; round-3 Lows logged (`AUDIT_CHANGELOG.md`).

## 2026-10-06 (j) — M's rulings 1–5: forge gate pins Arc's values; preflight rulings; rehearsal with the real keeper

- **Ruling 1 (script change):** `script/Portal9ArcConstants.sol` generated from `tools/deploy-config/arc_constants.py`
  (`--write-sol` / `--check-sol`; drift fails `make ci`). `_requireArcPins` at every forge entry point (chain id,
  PoolManager, PositionManager, Universal Router, USDC ×2, CREATE2 deployer, ARGUS exception, canonical `safeChecks`
  rows); canary `PERMIT2` from the generated file; after review, `_requireMeasuredPins` (bundle + canary) and
  `_requireLineIsPredicted` (bundle). Commits `50f0ccbe`, `77e8f3b3`, `f39d6f95`, `dd6e3509`, `0d9884a9`.
- **Rulings 2–4 (preflight):** teamWallet = Safe allowed; live freshness 170,000 blocks (config may only lower it);
  `addresses.identityColdSigner` checked offline and against the Safe owners live. Preflight: 13 / 14 / anvil 20.
- **Evidence:** `make ci` 578/578 at `dd6e3509` (baseline 562); `ci-fork` 146/146 and invariants 18/18 at 512×500 at
  `0d9884a9`; forge gate mutants 47/47 killed; Python mutants 125/125 (2 equivalent). Rehearsal `all`: exit 0, real
  keeper driver at crank (30 passes, every duty proved), `nonce()` 13, `.anvil.*` restored byte for byte. Raw:
  `outputs/argus/PRE_HANDOFF_2026-10-06j/`.
- **Review:** 2 rounds × 2 reviewers + 2 verifications; Mediums fixed; open: forge does not verify `safeCreationTx`
  (question for M); Lows logged in `AUDIT_CHANGELOG.md` (j).

## 2026-10-07 (k) — M's ruling on the (j) questions; Potato hand-off (docs only)

- **Ruling (M, 2026-10-07):** J-R2-SC (forge never verifies `safeCreationTx`, Medium, pre-existing) and the (j) canary
  Low stay logged, not fixed. Instead, the tool-first rule at the top of `DEPLOY_RUNBOOK.md` and in §3: no forge
  deploy, bundle or canary script directly; only the listed direct runs, in order, inputs unchanged from step 3; a
  reverted canary batch is regenerated only while `nonce()` is 3. CTO monitor: a follow-up PR (M).
  `AUDIT_CHANGELOG.md` row J-R2-SC and entry (k).
- **New:** `docs/portal9/POTATO_HANDOFF.md`, the single entry point for Potato across #143, #144 and #142. Facts
  gathered read-only from the site, keeper and keeper-fix worktrees and GitHub's run history. Fact-check: fresh
  read-only reviewers, round 1 (4 High, 10 Medium, 11 Low), round 2 (0 High, 4 Medium, 10 Low), round 3, targeted
  (0 High, 2 Medium, 6 Low); all fixed or reworded. Round 1 corrected the CI history: checks passed on #142 and #144 before GitHub billing broke
  (~2026-10-06 22:58 UTC); the keeper image was built in CI at `fe5ae8c9`.
- **Scope:** docs only. No `contracts-portal9/`, `script/` or `tools/` change; no forge or anvil run. The keeper soak in
  `argus-portal9` was not touched.

## 2026-10-07 (l) — decisions register for Potato (docs only)

- **New:** `docs/portal9/DECISIONS_REGISTER.md`: every decision taken during the build that changes, adds to, or fills a
  gap in spec v2.26, across #143, #144 and #142, each with who decided, where it is recorded, alternatives, reason,
  risk accepted, where it lives and how to change it (Safe call / config / code plus re-audit / redeploy). "Top 10 for
  Potato to review" first, then the register by area, then an index. 145 entries (contracts 50, deploy tooling 24,
  site 28, keeper 12, ops 31; 92 flagged for review) plus 22 contract confirmation ledger rows. Linked from the top of
  `POTATO_HANDOFF.md` and its (c).
- **Sources:** spec §0.1–§0.18 and the inline v2.9–v2.12 answers, DEC-1…8, §15 additions, the builder-named surface,
  `docs/portal9/audit/`, the runbook, `control/decisions.md`, the keeper (`[KFIX]` `b821d65c`: HANDOFF §A/§0, AUDIT_STEP2
  §8–§10, the keeper PRD), the site (`306a0c6b`, its docs and 11 PR bodies). Swept by four read-only subagents.
- **Found, not fixed (other branches or the frozen spec):** 12 inconsistencies, listed in the register (e.g. `SPEC:51`
  stale price-read gas cap, `SPEC:1741` stale Zap-buy question, `SPEC:2100` "two compromised signers" under option A,
  `control/decisions.md` lacks the (j)/(k) rulings, the keeper cutover plan is in no committed file).
- **Fact-check:** round 1, three fresh reviewers by slice (~530 citations): 2 High (QuoteRegistry `setBasketFactory`
  does not validate; the keeper PRD does define phase-exit criteria for the cutover), 9 Medium, ~30 Low; all fixed.
  Round 2, one reviewer on every fix plus counts, index and a random sample: 1 High from source drift (the site PR body
  gained 47 lines and M answered the (k) log-leak questions during the session: `PR144k` lines shifted, DR-S-28
  rewritten), 2 Medium, 6 Low; all fixed. No third round checked the round-2 fixes.
- **Scope:** docs only. No `contracts-portal9/`, `script/` or `tools/` change; no forge or anvil run; the root
  `SESSION_LOG.md` untouched.

## 2026-10-07 (m) — spec v2.27, the hand-off spec (docs only)

- **New:** `docs/portal9/ARGUS_PORTAL9_PRD_FINAL_v2.27_2026-10-07.md` from v2.26 (266,150 bytes, SHA-256 `e2e48ba9…1c95`;
  `outputs/` copy `cmp` identical). §0.19 "Handoff reconciliation" records 16 changes: STATUS's "next spec bump"
  items 1–11 (item 9 is not spec: no change) and the register's spec-side inconsistencies 1–6. Option A is written into
  §0 items 3/18, §0.11 Q1, §1 item 11, R-ID-3, R-ID-11, §8.2, §12, §13 ID1, §14 GOV-02, §15. Builder defaults (A4
  timing, P1b Q-B8/Q-B12) are tagged as such. Open questions for M: Q-27-1…Q-27-5.
- **Repointed:** `README.md` (current spec, v2.26 into history); `DECISIONS_REGISTER.md` (`SPEC` = v2.27, 473 citations
  remapped by line diff, 2 mis-mapped non-spec citations caught and restored; inconsistencies marked fixed / open /
  flagged for owners; `decisions.md` lines +7); `POTATO_HANDOFF.md` (spec v2.27, Q-27 list). `control/decisions.md`
  (root repo, not committed): (j) rulings 1–5, (k) tool-first rule, CTO-monitor follow-up.
- **Checks:** `tools/check-reqs --strict` PASS (107/107 on-chain MUSTs). Fact-check: fresh read-only reviewers, round 1
  (58 items: 0 High, 3 Medium, 11 Low), round 2 (63 items: 0 High, 1 Medium, 4 Low); all fixed. No third round checked
  the round-2 fixes.
- **Scope:** docs only. No `contracts-portal9/`, `script/` or `tools/` change; no forge or anvil run; root
  `SESSION_LOG.md` untouched.

## 2026-10-07 (n) — M's answers to Q-27-1…5 and five hand-off rulings recorded; runbook §6.3 (docs only)

- **Recorded in place (no version bump):** spec v2.27 §0.19 "M's answers" 1–10, with Q-27-1…5 marked resolved and the
  passages they touch updated (§0 item 2, §0.11 Q1, §5 step 7, R-ESC-2, R-ID-11, §8.4 head note, §11, §14 GOV-02,
  Appendix A). Spec now 272,707 bytes, SHA-256 `24532c6b…5441`; README updated; `outputs/` copy `cmp` identical.
- **Answers:** (1) #143 merge commit, not squash (recommendation; Potato merges); (2) tool-first reading confirmed;
  (3) canary revert after a launch: new runbook §6.3; (4) `argus-keeper` start command a Potato input; (5) Global
  Keeper PRD governs, §8.4 interim; (6) A4 after the final unpause, not a gate; (7) Q-B8 / Q-B12 confirmed;
  (8) Potato commissions the external audit, GOV-02 note in `POTATO_HANDOFF.md` (d) item 5; (9) cold-key claim is an
  anomaly to flag, build deferred to the CTO-monitor follow-up PR (DR-S-29); (10) keeper cutover: 72 h shadow as three
  24 h windows with a restart (H10), Portal 8 enabled in the GK's crank and holder paths before the old keeper stops
  (H12), citing `[KFIX]` `keeper/docs/CUTOVER_RUNBOOK.md` at `c683d1e3`.
- **Runbook §6.3:** state, checks, re-execute the signed batch or rebuild that one batch from its own file (only the
  price words; helper script in the runbook, tested read-only against the 7 `.anvil.json` canary batches, checksum via
  `tools/portal9-deploy`'s function) and re-sign at the same nonce; stop conditions. `CanaryPortal9SafeBundles`
  refuses after any launch (`script/CanaryPortal9.s.sol:465`), so 12.2 cannot do it. **Open for M:** whether the
  rebuild is a tool-first exception; until then step 3 needs M's go.
- **Register:** 147 entries (new DR-S-29, DR-OPS-32; DR-C-50, DR-D-01, DR-D-21, DR-K-12, DR-OPS-01/03/20/21/31
  updated); counts re-measured from the index; 87 `SPEC:` / `RB:` citations remapped by line diff. **Hand-off:** (a)
  heads re-read with `ls-remote` (#143 `30380541`, #144 `0ccfbe40`, #142 `3d9ed679`; `[KFIX]` now `c683d1e3`, not on
  GitHub), (b) items 4, 5, 10, (c), (d) item 5, (e), (f).
- **Checks:** `tools/check-reqs --strict` PASS. Fact-check: round 1 (2 High, 4 Medium, 5 Low: shell overflow in
  NEW_MAX, GOV-02 note overstated the monitor, balance check, exception wrongly attributed to M, shifted citations,
  #144 head), round 2 (0 High, 1 Medium, 3 Low: stale `[SITE]` lines, wrapped one-liner, alert wording, pointer
  caveats); all fixed; no third round.
- **Scope:** docs only. No `contracts-portal9/`, `script/` or `tools/` change; no forge or anvil run; root
  `SESSION_LOG.md` untouched.

## 2026-10-07 (o) — basket cap measurement; spec v2.28 (§0.20); register, runbook, hand-off (docs only)

- **Measurement (before the docs, same session):** can `MAX_CONSTITUENTS` go from 3 to 5? Measured in local scratchpad
  copies only (forge, Arc fork 23,926,200, solc 0.8.26 / 200 / via-IR unchanged), griefed worst case (3 UniV3 TWAP pools
  per constituent, 65,535-slot histories, `isolate`) and live routes, at 3 / 4 / 5. Worktree untouched: SHA-256 of all
  271 files under `contracts-portal9/{src,script,test}` and `tools/` identical before and after. Two full scratch
  compiles were OOM-killed (default jobs, then `-j 1`, max RSS 6.42 GB); sparse compiles only. Report:
  `docs/portal9/reports/BASKET_CAP_MEASUREMENT_2026-10-07.md` (copy of `outputs/argus/BASKET_CAP_5_MEASUREMENT_2026-10-07.md`).
- **M's rulings (2026-10-07):** the cap stays 3 (a griefed one-call basket bond refresh needs 480,000 at 3, 622,500 at
  4, 767,500 at 5, against the hook's 600,000); a griefed price route is a worst-case launch (≤ 15M), live routes
  typical (≤ 12.5M); F1 open for Potato (Q-28-1) with the interim rule `priceReadGasCap` ≥ 150,000.
- **Spec v2.28** = v2.27 + §0.20 (cap kept, 3 / 4 / 5 table, path to 4; F3 measured figures replace the "~420k
  griefed" model in the §0.8 cap row, R-BSK-1 and R-QR-3; F2; F1 and Q-28-1, also in R-QR-7, §0.8 R12 Q4, §9.2 and
  §13). 284,121 bytes; `outputs/` copy `cmp` identical; README repointed (v2.27 to history).
- **Register:** 150 entries (new DR-C-51, DR-C-52, DR-C-53; DR-C-08, DR-C-46 updated); DR-C-53 (F1) is Top 10 #4 and
  bumps DR-S-22 / DR-S-23 to "Next in line"; counts re-measured (M 112, OPEN 2); 197 `SPEC:` citations remapped
  v2.27 → v2.28 and 8 `RB:` citations remapped, by line diff. Inconsistencies 7 and 11 and DR-S-28 RESOLVED by site
  session (l) (`[SITE]` `0ccfbe40`, `2a9b75f2`; code `c1edcb33`): 12 inconsistencies, 11 closed, 1 open (10, tools).
  #142's cutover runbook is on GitHub since `2da61d50` (read with `ls-remote`).
- **Runbook §3:** "Price-read gas cap" rule (≥ 150,000) at bundle 1 (step 6) and at any later `setPriceReadGasCap`
  (§8 row too). No tool checks a floor: `tools/deploy-config` only writes 150,000 (`measure.py:875`); the preflight
  has no `priceReadGasCap` check; a floor is proposed, not applied (`tools/` frozen this session).
- **Hand-off:** review list (F1, F2, cap 3 / path to 4); (a) heads re-read with `ls-remote` (#143 `d2e7467e`, #144
  `2a9b75f2`, #142 `2da61d50`); (c) row (o); (f) F1 row.
- **ARGUS check:** ARGUS is a constituent of the planned standard basket `bUSDC-ARGUS`
  (`deploy/portal9-deploy-config.json:845-846`; spec §0.10 Q4). Production names ARGUS as the fee-on-transfer
  exception (`addresses.argusFeeOnTransferException`, config :163, pinned at `script/Portal9DeployBase.sol:278`); the
  measurement could not admit it only because the test fixture passes `address(0)` (`test/integration/IntegrationBase.sol:300-302`).
- **Checks:** `make ci` exit 0 (session-log; build skipped, cache warm; sizes; 578/578; reqs; audit-index 475 / 0 misses;
  pytests 174 + 33). `tools/check-reqs --strict` PASS against v2.28. Review (one internal round, fresh reviewer):
  0 High, 6 Medium (README and hand-off still naming v2.27 as current; README's unbacked outputs-copy and session-log
  claims; "exactly" for a 1-gas difference against P2b), 5 Low (`~660k` vs `~640k`, missing TARGET EXCEEDED labels,
  report provenance wording, runbook "§7 powers", a register "v2.27 lines" phrase) and one nit (constructor
  `:56-63`); all fixed. Counts, all 197 `SPEC:` and 32 `RB:` citations, code citations and tables: no findings.
- **Scope:** docs only. No `contracts-portal9/`, `script/` or `tools/` change; root `SESSION_LOG.md` untouched.

## 2026-10-07 (p) — M confirms the runbook §6.3 rebuild as a tool-first exception (docs only)

- **M's ruling (2026-10-07):** §6.3's canary-batch rebuild (rebuild that one batch at the current price and re-sign it
  at the same nonce) is confirmed as an exception to the tool-first rule; M's go is no longer needed first. §6.3's
  stop-and-tell-M conditions are unchanged.
- **Runbook:** the pending wording removed and the confirmation stated with its date in §3 (the tool-first rule's 12.2
  note), §6 (the canary seed note), §6.3 (the rebuild paragraph; the only §6.3 hunk) and §8 ("A canary batch reverts").
- **Register:** DR-D-01 and DR-D-21 say "confirmed by M 2026-10-07 (p)"; the header names (p) among the labelled new
  decisions ("two labelled exceptions", already stale at three, now "these labelled exceptions"). Index, counts and
  Top 10 unchanged.
- **Spec v2.28:** §0.19 answer 3 records the confirmation in place (no version bump, as (n) did). 284,206 bytes,
  SHA-256 `18ecd6956f00768fdd3d48aa17af91e39c84158677961e5303e8d158e6544d30`; README updated; `outputs/` copy `cmp`
  identical. **Hand-off:** (b) item 10 says confirmed; (c) gains a (p) row.
- **Line-neutral:** the runbook, spec and register keep their line counts (777 / 2631 / 1702), so no `RB:` or `SPEC:`
  citation moved.
- **Checks:** `tools/check-reqs --strict` PASS; `make ci` result in the commit message / PR body. Review (one internal
  round, fresh reviewer): 0 High, 1 Medium (this entry was not yet written), 1 Low (the register's exceptions list
  lacked (p)), 1 cosmetic (date form at runbook §6.3); all fixed.
- **Scope:** docs only. No `contracts-portal9/`, `script/` or `tools/` change; root `SESSION_LOG.md` untouched.

## 2026-10-07 (q) — the overnight keeper soak result and M's disk-target ruling (docs only)

- **Source:** `[KEEP]` `codex/argus-gk5` at `2da61d50` (unchanged since (o)), `keeper/soak/REPORT_2026-10-06.md`,
  addendum "2026-10-07: overnight soak `overnight-3b`": all 8 H findings harness artifacts, no keeper `src/` change
  (`:399`); re-run on the final code 13 of 13 reorgs applied first attempt, 0 findings (`:548-550`, `:572`); disk after
  the 6 h retention window +3.48 MB/day (`:413`) against the ≤ 1 MiB/day target (`AUDIT_STEP2_2026-10-06.md:664`).
- **M's ruling (2026-10-07):** the disk target is missed (about 1.2 GiB a year) and accepted for the hand-off; tightening
  retention (report item 10, `:342`) is Potato's call.
- **Hand-off:** (f) row "Overnight keeper soak" filled in with the result, the ruling and `[KEEP]` line citations
  (was "running; result: to be filled in"). No other row or pending list said the soak was running. Line-neutral
  (258 lines); no (c) row added, to keep it so.
- **Register:** no entry covers the soak or the disk target (DR-K-08 is the step-3b results only), so it is unchanged.
  No `RB:` or `SPEC:` citation moved (runbook, spec and register not edited).
- **Checks:** `make ci` exit 0 (session-log; 578/578; reqs; audit-index 475 / 0 misses; pytests 174 + 33).
  `tools/check-reqs --strict` PASS against v2.28.
- **Scope:** docs only. No `contracts-portal9/`, `script/` or `tools/` change; root `SESSION_LOG.md` untouched.

## 2026-10-09 (r) — Delta D1, Step 0 audit only; stopped on I8d (no code)

- **Branch:** `portal9/delta-decided` at `0105ca95`. Foundry 1.7.1. Read-only audit of the seven D1 rulings, plus a
  contracts-only `--sizes` baseline (1:35, 1.8 GB).
- **Stopped:** I8d as stated ("flag set on the first `markPool` through it") needs `ArgusV6Token.markPool` to write a
  usage flag into LineControl. LineControl has no Portal reference and is deployed before the Portal, so it cannot tell
  a Portal 9 token from any other caller without new wiring (a deploy step, out of scope). Owner decision requested.
- **Scope:** no `contracts-portal9/` change, no commit; root `SESSION_LOG.md` untouched.

## 2026-10-09 (s) — Delta D1 implemented: seven owner-ruled contract changes

- **Rulings:** M 2026-10-08, and 2026-10-09 on (r)'s questions (I8d = option E, LineControl only; I11 by the current
  payout mode; I8b test note). Commits `b35efce1` (I5), `7c1b5a3c` (I14), `a4348c84` (I8a), `c47c17b7` (I8b),
  `e0bfeecb` (I8d), `2903b1d8` (I9), `f5a8913a` (I11), `563d6bb4` (I9 test setup), then the docs. Not pushed; no PR.
- **I14:** measured worst tail after a real bond read 154,884 (Arc fork, Universal Router, EURC sell) → reserve
  186,000. The reported 402,920–432,920 window did not reproduce on this fixture.
- **Docs:** new `docs/portal9/DELTA_D1.md`; `audit/AUDIT_CHANGELOG.md` (entry, Delta D1 rows, F1 graded Low,
  Fixed-pending-verify); `audit/AUDIT_TEST_INDEX.md` §13 (15 rows; `check.py`: all 15 resolve, the 475 older misses
  are the shallow clone's).
- **Checks:** groups one at a time (`DELTA_D1.md` "Test runs"); the sweep was stopped by the memory guard at
  `ArgusV6DeployScripts.t.sol`; that file, three deploy fork files and test/ia were not run. `make ci` not run.
- **Environment:** `ARC_RPC_URL` in this shell held one URL twice back to back; the runs used one copy (never printed).
- **Scope:** no deploy script, config, prediction, pin, PRD, ark-web or keeper change; root `SESSION_LOG.md` untouched.

## 2026-10-10 (t) — Tooling D1: twelve owner-ruled deploy-tooling items

- **Branch:** `portal9/deploy-tooling-d1` from `portal9/delta-decided` at `6d54308`. Foundry 1.7.1. Step 0 audit
  reported first; M's 2026-10-10 answers (I6 two setup cases; PRICE-1 → I2 → I5; add-on null; owners/threshold from
  the config; pause step kept). Twelve commits `adcd894` … `fb2f551`, then the docs. Not pushed; no PR.
- **Items:** PRICE-1, I9 follow-ups (eventscan `--dry-run` passes again), I2, I5/DEPLOY-17, I9a, I9c, DEPLOY-1..4
  (`verify_batch.py`), I9b, I6 (gate reads the creation receipt and logs), DEPLOY-5..8, DEPLOY-9, DEPLOY-10..15
  (`tools/portal9-broadcast`). Detail: `docs/portal9/TOOLING_D1.md`; audit change log section "Tooling D1".
- **Checks:** Python unittest (pytest not installed): deploy-config 209, eventscan 36. `forge build script` (4–7 min
  each). Forge files one at a time: ToolingD1GateFork 12, ArgusV6DeployConfig 5, SafeVersionsFork, SafeProxyCodeFork,
  SafeSetupDelegatecallFork (counts in TOOLING_D1.md). Not run (memory): ArgusV6DeployScripts, IA3DeployChecks.
- **Pending:** vault-dependent pins, prediction / rehearsal-fixture / anchor-sheet regeneration, the two heavy files,
  the treasury add-on (Potato), owners/threshold (Potato), the approved config hash (M), `foundry.toml [rpc_endpoints]`
  (frozen; owner at the next settings sign-off).
- **Environment:** `ARC_RPC_URL` used, never printed. Official RPCs probed once (public URLs).
- **Scope:** no `src/`, vault, PRD, identity-signer, keeper/ or ark-web/ change; root `SESSION_LOG.md` untouched.

## 2026-10-10 (u) — Spec v2.29: owner rulings through 2026-10-10 (docs only)

- **Branch:** `portal9/spec-v2.29` from `portal9/deploy-tooling-d1` (`23686c8`). Docs only; no forge, no compile.
- **Spec:** new `ARGUS_PORTAL9_PRD_FINAL_v2.29_2026-10-10.md` (copy of v2.28, then edited): §0.21 records Delta D1
  (I5, I14, I8a, I8b, I8d option E, I9, I11) and Tooling D1 (I2, PRICE-1, I9a/b/c, I6, DEPLOY-1..15, DEPLOY-17), I3
  accepted, Etherscan-team verification (Sourcify dropped), FEES-7/FEES-4 skipped, the keeper cutover decoupled and
  ID-2, and the I13 corrections. F1 / Q-28-1 closed. Superseded text struck, not deleted.
- **OPEN (owner) notes, not decided:** identity signers / GOV-02 / `identityColdSigner` / R-ID-11 scope; the lock vault;
  I7 / I-15 latch timing; the keeper's `eth_call` fallback.
- **Register:** DR-C-54…63, DR-D-25…30, DR-K-13, DR-OPS-33 new; 20 entries updated; DR-C-53 closed. Counts 168 / ★ 108.
  `SPEC:` line numbers left at v2.28 (stated in the register's citation note).
- **Requirements:** 22 rows annotated "v2.29"; R-MCAP-7 status OPEN (I7). Source line → v2.29.
- **Checks:** `make session-log` ok; `tools/check-reqs --strict` PASS against v2.29 (115 R-IDs, 107/107 on-chain MUSTs cited).
- **Scope:** no `contracts-portal9/`, `tools/`, `keeper/` or `ark-web/` change; root `SESSION_LOG.md` untouched.
- **Second commit, same session (M's two 2026-10-10 rulings):** I7 / I-15 **accepted risk, no `confirmBond()`**:
  I-15, R-MCAP-7, §13 I7 and §15 "Live-USD bond" restated (the read runs only at a gas limit of ~525k or more;
  node-estimate wallets and bots no longer latch; flag and event only). **Lock lane removal PENDING REDESIGN**: a
  marked note at the top of each lock-lane / R-LV-1 / DEC-4 section (§0 item 1, §1, §3, §4.1, §6.13, §6.14, §7,
  §10 step 3, §13 DEC-4, §15) and §0.21 items 8–9; the lane text is not rewritten. Register DR-C-63 (accepted) and
  DR-C-64 (new); counts 169 / ★ 109. Requirements: R-MCAP-7 back to DECIDED; R-LV-1, R-EX-0, R-EX-5 noted.
  `check-reqs --strict` PASS.

## 2026-10-10 (v) — Design: lock lane removal and dev-supply vesting vault (docs only)

- **Branch:** `portal9/vault-design` from `portal9/spec-v2.29` (`b23ed4d`). One doc,
  `docs/portal9/VAULT_AND_LANE_REMOVAL_DESIGN.md`: A lane-removal inventory (src, scripts, config, tools, tests, keeper,
  site, spec rows), B the launch flow and signed payload today, C the vault (`ArgusV6VestingVault`), D integration
  options, E twenty owner decisions, F the build plan. Owner decisions of 2026-10-10 taken as given.
- **Measured** (contracts-only `forge build src --skip test --skip script --sizes`, throwaway local branch
  `tmp/measure-lane-removal`, deleted; nothing from it committed): lane removal saves LaneExecutor 2,546, Escrow and
  PartsFactory 62 each, Portal 48 (22,694 → 22,646). Option 1 variants on the Portal: +692 inline, +542 via
  `ArgusV6LaunchMath`, **+397 via the library with no pre-check (recommended, 23,043)**; vault sketch 4,932 bytes.
  R-POR-12's 1,500-byte margin is against 24,000 (already 1,306 since D1; 957 with the recommendation): owner decision.
- **Keeper:** not on this branch; inventoried from `portal9/keeper-day1` (`b0e5c96`), possibly stale vs PR #145. Site:
  no Portal 9 code on any local branch (PR #144 not checked out).
- **Leftovers noted, not edited:** spec §4.1 lane-executor row and §13 E1g still say "shared anchor and bucket"
  (superseded v2.14); rewritten with the lane removal.
- **Scope:** no `src/`, `script/`, `tools/`, `keeper/`, `ark-web/` or spec change; no tests compiled; root
  `SESSION_LOG.md` untouched.

## 2026-10-11 (w) — Lane removal: tests and docs (resumed window)

- **Branch:** `portal9/lane-removal` from `portal9/vault-design` (`8002ff1`). Resumed a window that died with the tests
  and docs uncommitted. Found: no orphaned forge / solc / runner processes; the old window's logs gone. Commits:
  `077f682` contracts and `db8905e` scripts / tools (earlier window); `6163ef3` tests; this docs-and-spec commit.
- **Compile fix (tests only):** `test/integration` failed via-IR "stack too deep" (1 slot). Located by compiling one file
  at a time: `fork/ArgusV6LaneExecutorIntegrationFork.t.sol`, whose `_launch` (unchanged but for the `uint16[4]` literal)
  inlined into the two-ordering loops. `_launch` split into `_launchParams` / `_hookSalt`, loops unrolled. Splits in
  `LaneIntegrationBase` (log parsing, memory-struct decodes) and the non-fork integration tests were made while the
  frame was being located, before the per-file compile found it; kept. No `src/`, `foundry.toml` or optimizer change.
- **Runs** (one group or file at a time; table in `LANE_REMOVAL.md` §4): **675 passed, 0 failed, 0 skipped** (163 fork):
  p1a 99, p1b 58, p1c 44, p1d 59, p2a 41, p2b 90, p3 39, p4a 41, p4b 36, p4c 8, p8diff 18, fullline 32,
  integration 28, `test/ia` 17 files 45, `test/deploy` 5 files 37. Groups the old window had run were re-run from the
  forge cache (no recompile) for exact counts. Not run (OOM here): `ArgusV6DeployScripts.t.sol`, `IA3DeployChecks.t.sol`.
- **Environment:** the exported `ARC_RPC_URL` begins with two terminal focus escape sequences (`ESC[O ESC[I`), so forge
  rejected it; runs used the value with ANSI sequences stripped, in the command's environment only. Fix the export.
- **Sizes** (`forge build --skip test --skip script --sizes`): as in `LANE_REMOVAL.md` §2; Portal 22,646, 1,354 under
  24,000. **Docs:** `LANE_REMOVAL.md` runs table; `AUDIT_CHANGELOG.md` LR-1 tests commit; `AUDIT_TEST_INDEX.md` §14
  (4 rows, the `#lane-removal` anchor LR-1 links to); spec v2.29 §0.21 item 10 and the lane sections.
  `tools/check-reqs --strict` PASS. Mutants X35 / X36 not run.
- **Scope:** not pushed; no predictions, pins or ABIs regenerated; vesting vault not started; root `SESSION_LOG.md`
  untouched.

## 2026-10-11 (x) — Vesting vault V0–V3: Portal size pass, ArgusV6VestingVault, partial dev lock, real vault in fixtures

- **Branch:** `portal9/vesting-vault` from `portal9/lane-removal` (`57a308e`), no upstream, not pushed. Restored an
  uncommitted, uncompiled draft from another machine (V0 size pass, V1 vault + `test/vault/`) and reviewed it against
  design §C and M's rulings before coding. Commits: `4181b9f` V0 size pass, `6d553f4` V1 vault, `81ff841` V2 dev lock,
  `3757dcb` V3 fixtures, `62700e5` two test pins after the size pass, then this log. V4 (mutants), V5 (deploy / stage A / tooling) and V6 (spec) are next.
- **Rulings (M, final):** E1 size pass first, Portal ≤ 22,500 after V2; **E10 overridden: a PARTIAL dev lock**
  (`DevLock {lockBps, firstUnlockAfter, interval, count}`; locked = floor(out × lockBps / 10,000), the rest liquid);
  **E12 amended:** `OpeningBuy` unchanged (recipient = `openingBuyRecipient`, tokensOut = the full output); E2–E9, E11,
  E13, E14, E16, E18, E20 as recommended.
- **V0** (zero behavior change): `checkWiring` (+ `_expect`, three getter interfaces), `validatePayout`, `emitLaunched`
  moved into `ArgusV6LaunchMath` (DELEGATECALL). Portal 22,646 → 20,592: wiring −1,428, payout −461, emit −17 alone
  (−165 on top). Launch gas +6,104 typical, +30,256 / +30,264 worst (plain / permit).
- **V1:** draft fixes — `exclusionStatus` by raw staticcall (a `try` with a decoded return reverted on a no-code
  address); invariant handler interval bound (could exceed 365 days) and a `releaseMany` index overflow (the 330
  "reverts" of the draft's run); V-3 end check added; fail-on-revert; unit tests pinned to a constant start time (via-IR
  re-reads `block.timestamp` after `vm.warp`); new tests: refusal through `lock` itself, uint128 max, blocklisted
  `releaseMany`. Vault 5,460 bytes.
- **V2:** step 3 refuses a malformed `devLock` (`BadDevLock`) or a lock without an opening buy (`DevLockWithoutBuy`);
  step 12 swaps to the Portal, checks the full output, then `ArgusV6LaunchMath.devLock` approves exactly `locked`,
  calls `vault.lock(..., openingBuyRecipient, schedule)` and sends the rest; the vault alone judges the schedule.
  `PortalWiring.lockVault` → `vestingVault`. Selectors: `launch` 0xe4bb3709 → 0x5c093a86, `launchWithPermit` 0xad996317
  → 0x4ec8cc7f. Portal 21,234 (2,766 under 24,000). p1d fixtures wire the real vault.
- **V3:** the real vault in the integration / full-line fixtures; new suite `ArgusV6FullLineDevLockInvariant.t.sol`
  (excluded from dividends, untaxed in and out, released only to the beneficiary; 256 × 500, 0 reverts).
  `ArgusV6FullLineInvariantTest` (~370 KB runtime) trips a via-IR internal compiler error ("Assembly exception for
  bytecode") when a dev-lock action is added to it or to its handler (reproduced 4 times; not a plain size threshold:
  removing the vault's embedded creation code did not clear it; root cause not found). That file is unchanged but for
  its NatSpec.
- **Gas (p1d unit):** no lock 11,484,457 typical / 12,935,879 worst; worst + 100% lock 13,144,669, + 50% 13,124,891;
  permit worst + 100% 13,277,446, + 50% 12,851,259; Arc fork worst + 100% (Permit2 batch) 13,098,528. All ≤ 15,000,000.
- **Final run** (one group or file at a time, Foundry 1.7.1, default profile, fork suites on `ARC_RPC_URL`):

  | Group / file | Result | Note |
  |---|---|---|
  | p1a | 99 / 99 | first run: 1 OOG, `test_R_HOOK_2b_noOtherFeeConstantInSrc` (its EVM byte scan of `src/` outgrew the gas limit); `_count` now the `split` cheatcode (`62700e5`); the sweep's 429 retried once |
  | p1b, p1c, p1d | 58, 44, 67 | p1d +8 (dev lock) |
  | p2a, p2b, p3 | 41, 90, 39 | |
  | p4a, p4b, p4c | 41, 36, 8 | |
  | p8diff | 18 | |
  | fullline | 35 | +3 (`ArgusV6FullLineDevLockInvariant.t.sol`) |
  | integration | 28 | |
  | vault | 38 | new (unit 32, fuzz 4, invariants 2) |
  | `test/ia`, 17 files (heavy one excluded) | 45 / 45 | |
  | `test/deploy`, 5 files (heavy one excluded) | 37 / 37 | `ToolingD1GateFork`: first run 2 fails (the RPC could not return the Safe's creation receipt), 12 / 12 alone on retry |
  | **heavy** `deploy/fork/ArgusV6DeployScripts.t.sol` (alone, 5.6 GB) | 6 / 7 | link-site pin 3 → 8 (`62700e5`, caused by V0/V2). Remaining fail `canaryAsSafeTransactions` (`launchCount` 9 != 7, then fund batch 7 != 5) is **pre-existing**: fails identically at `57a308e` (stale Tooling D1 I2 literals); not fixed (tooling, V5) |
  | **heavy** `ia/IA3DeployChecks.t.sol` (alone, 5.1 GB) | 41 / 57 | 16 fail `vm.parseJsonUint` on an empty string; **pre-existing**: the same 16 with the same errors at `57a308e`; not investigated further here |

  Total outside the two heavy files: 724 passed, 0 failed (after the two fixes / retry). Sizes (contracts-only, fresh):
  Portal 22,646 → **21,234** (2,766 under 24,000), LaunchMath 8,267 → 13,041, VestingVault 5,460 (new); every other
  contract unchanged (PartsFactory 22,930).
- **Scope:** not pushed; no predictions, pins, ABIs, deploy scripts (but the wiring rename in `Portal9PortalStage.sol`),
  tools, keeper, site or spec changed; root `SESSION_LOG.md` untouched.

## 2026-10-12 (y) — Vesting vault: test hardening (fee-constant guard proven, full-line split with the dev lock) and V4 mutants

- **Branch:** `portal9/vesting-vault` from `14be5a68`, not pushed. Test files and mutation records only: `src/`,
  `script/`, `tools/`, keeper, site and spec untouched. Commits: `05299dc` full-line split, `e742707` V4 mutants, this
  log. Foundry 1.7.1, Mac Mini 16 GB.
- **Part A (no commit, nothing to change):** `test_R_HOOK_2b_noOtherFeeConstantInSrc` (`62700e5`, byte loop → `vm.split`)
  is not weakened. The file walk is unchanged; the old `_count` counted overlapping matches, the new one non-overlapping
  ones, which agree for every needle that cannot overlap itself (none of the four can; measured equal on all 51 `src/`
  files). Six plants, each run alone, each FAILED and passed again once removed (`src/` clean after): `BASE_FEE_BPS`
  and `MIN_FEE_PIPS` constants and a `FEE_PIPS` comment in `ArgusV6Fees.sol`; a second `constant MIN_FEE_BPS` / `MAX_FEE_BPS`
  in a new `src/libraries/plant/` file; a second `MAX_FEE_BPS` comment in `ArgusV6VestingVault.sol`; the one
  `MIN_FEE_BPS` definition no longer matching (defs 1 != 2).
- **Part B (`05299dc`):** the full-line invariant fixture is split: `FullLineHandler` (new
  `test/fullline/FullLineInvariantHandler.sol`, 55,121 bytes runtime, with the three probes) holds every action and
  ghost; `ArgusV6FullLineInvariantTest` keeps `setUp` and every invariant (313,194 bytes, was 357,122) and deploys the
  handler by artifact (`deployCode`), so neither embeds the other. No internal compiler error (42 s, 2.3 GB). Actions
  moved verbatim (`external` → `internal`; fuzz entries `router` / `basket` renamed `routerOp` / `basketOp`, they now
  clash with state names); every I-1…I-18 assertion is the same statement reading `h.`; the fixture checks the
  handler's 19 copied address constants against its own. L0 carries a 50% dev lock (30 daily tranches after 1 day),
  L4 100% (one unlock after 7 days); new actions: `release` / `releaseMany` (with an unknown id, or both locks) by any
  fuzzed caller, twice weighted, and a 1-7 day warp. The three VV invariants run in the same campaign;
  `ArgusV6FullLineDevLockInvariant.t.sol` is folded in (deleted). 32 × 100 (ci 512 × 500 unchanged),
  fail-on-revert: 21 / 21, 0 reverts. Releases over all 32 runs (temporary counter, not committed): seed 0x1, L0 75
  paying releases (295.9M tokens), L4 28 (each the full 69.78M); seed 0x2a, L0 84 (346.4M), L4 32.
- **Part C (`e742707`):** X35 / X36 (lane removal) killed. New lists in `docs/portal9/audit/mutation/vesting-vault/`
  (this window could not change `tools/`; run by the unmodified runner pointed there, `README.md`): `vault.json` 58
  mutants, 57 killed, 1 equivalent (VV6); `devlock.json` 17 (Portal / LaunchMath dev lock + P23 re-anchored as P23r),
  17 killed. The first vault pass left 8 survivors, all test gaps (no `src/` bug), each killed after new or stronger
  tests in `test/vault/ArgusV6VestingVault.t.sol`: the reentrancy tests assert `ReentrancyGuardReentrantCall` (VV55-58;
  new nested `releaseMany` and `sweep` tests), effects before the transfer seen from the token hook (VV11), an empty
  `releaseMany` emits nothing (VV18), `checkSchedule`'s overflow pre-check and END rule with tranches (VV48, VV53).
  `RESULTS.md` in the summary format. `make mutate-check` still fails on G37 (stale since the lane-removal base) and
  `portal` P23 (stale since `81ff841`'s rename): both in `tools/`, left for a window that may change it.
- **Final run** (one group or file at a time, default profile, fork suites on `ARC_RPC_URL`): p1a 99, p1b 58, p1c 44,
  p1d 67, p2a 41, p2b 90, p3 39, p4a 41, p4b 36, p4c 8, p8diff 18, fullline 35, integration 28, vault 41 (+3),
  `test/ia` 17 files 45, `test/deploy` 5 files 37: **727 passed, 0 failed**. `ToolingD1GateFork`: first run 2 fails
  (the RPC could not return the Safe's creation receipt, as in (x)), 12 / 12 on one retry (12 s later, not 60). Not run
  (heavy, window 3): `ArgusV6DeployScripts.t.sol`, `IA3DeployChecks.t.sol`.
- **Sizes:** a fresh contracts-only build at HEAD and one of `14be5a68`'s `src/` (`git archive`): all 79 `src/`
  artifacts byte-identical (runtime and init); Portal 21,234, LaunchMath 13,041, VestingVault 5,460, PartsFactory 22,930.
- **Noted, not changed:** `actTryLaunch`'s paused launch carries the set-up's 1-hour deadline, so after the first warp
  a refusal may be the deadline's, not the pause's (I-13 holds either way; pre-existing).
- **Scope:** not pushed; no predictions, pins or ABIs regenerated; root `SESSION_LOG.md` untouched.

## 2026-10-12 (z) — Vesting vault V5: the vault in the deploy; IA3DeployChecks fixed; mutant lists; I-13 probes and CI scope

- **Branch:** `portal9/vesting-vault` from `897ef827`, not pushed. Foundry 1.7.1, Mac Mini 16 GB, Python 3.14.6 (unittest).
  Commits: `a08bab1` IA3DeployChecks (Part B), `1a06624` mutant lists (C), `650198f` I-13 probe and CI scope (D),
  `b10654b` V5 stage A / wiring / checker pins / dev-lock canary, `163fabf` V5 eventscan, `51f1b44` V5 rehearsal,
  `7845fc7` minimal lockVault fixture, then this log and `docs/portal9/V5.md` (the record: every file, every literal).
  `src/`, the spec, keeper/ and ark-web/ untouched; root `SESSION_LOG.md` untouched.
- **Step 0:** `hw.memsize` 17,179,869,184; forge 1.7.1 (`4072e487`); `ARC_RPC_URL` set (never printed); tree clean at
  `897ef827`. Tooling at the base: deploy-config 210 run, 2 fail + 2 errors (`test_I9c_portal_storage_layout`'s stale
  `lockVault`; verify_batch on the stale `.anvil` bundles); eventscan not importable (V0's `emitLaunched`); audit-log 11.
- **Part A (V5):**
  - Stage A deploys `ArgusV6VestingVault` by CREATE2 with constructor `(addresses.safe)`, the field every Safe-owned
    stage-A contract takes. It is 4th (§10 step 3 item 4), salt `VestingVault`. `N_LINE` 16 → 17 (V5.md §2.2 lists every
    site); wiring slot 7 = the stage-A vault.
  - The `lockVault` input is gone from config, preflight, measure, the loader and the predicted file; a stale key or file
    is refused.
  - `CheckPortal9._checkVault`: DEPLOY-16 runtime code hash (= this build's vault with the Safe, from a reverted
    snapshot), `sweeper() == Safe`, the six E8 limits as literals, and Portal slot 7.
    `test_deployScripts_checkerPinsTheVestingVault` shows each check fails alone, including an identical vault wired in
    slot 7.
  - Eventscan: vault role; `Locked` compared per stage (none, then exactly the EURC canary's, its amount from the
    `OpeningBuy`); `Unit.Event.selector` and DELEGATECALLed libraries in solevents (the suite imports again); 45 tests.
  - Canary: the EURC launch carries a partial dev lock: a $50 opening buy, 50% locked for the Safe (7 daily tranches
    from day 1), 50% liquid. `minTokensOut` keeps DEPLOY-11's rule: a reverted dry run, less 1%. EURC because forge cannot
    simulate an Arc USDC transfer at 12.2.
  - Stale canary literals fixed (since Tooling D1 I2, `434e12d`): `launchCount` 7 → 9, the fund batch 5 → 7. The
    rehearsal's: 7 rows → 9, nonces 10–13 → 12–15.
  - Regenerated only test fixtures (eventscan `clean_logs.json`, the IA `j-*` and eventscan configs).
- **Part B:** root cause `c.json == ""` in `_cfg`'s in-memory configs. `d6027722` (I9b) ended `_requireReady` with
  `_requireFresh` (parses `.measuredAtBlock`) and `fb2f5515` added `_requireProductionRun` (reads `._standIns`); the file
  was never run then. Fix in setUp only: the committed config's JSON, and a roll to its `measuredAtBlock`. 57 / 57 (was
  41); 59 / 59 with V5's two tests.
- **Part C:** `vault.json` / `devlock.json` → `tools/mutate/mutants/`; P23 → P23r (out of devlock, now 16); G37
  re-anchored. `make mutate-check`: 20 lists, 382 mutants, valid. G37 alone: baseline 57 / 57, KILLED by 12 tests.
  `pymutate --check` still lists J8, J20, F1 (pre-existing).
- **Part D:** I-13's paused-launch probe gets a fresh deadline and must revert exactly `LaunchesPaused`. Same exact-reason
  rule (DonationProbe's) for I-17 outsider adds (`OutsideLiquidity`), I-9 factory pokes (`NotPortal`) and I-10's
  replay / one-signature / paused claims. The VV invariants stay out of the gate (R16d Q1, time); `make
  fullline-invariants` (the `invariants` job) now fails unless all three VV invariants ran and passed. Documented in the
  Makefile and the workflow.
- **Final run** (one group or file at a time; fork files `--threads 1`):

  | Group / file | Result | Note |
  |---|---|---|
  | p1a, p1b, p1c, p1d | 99, 58, 44, 67 | ≤ 3.6 GB |
  | p2a, p2b, p3 | 41, 90, 39 | |
  | p4a, p4b, p4c | 41, 36, 8 | |
  | p8diff, fullline, integration, vault | 18, 35, 28, 41 | fullline: the new probe ghosts, 0 reverts |
  | `test/ia`, 17 files | 45 / 45 | |
  | `test/deploy`, 5 files | 37 / 37 | ToolingD1GateFork 12 / 12 with `--threads 1`; in a parallel dev run its I6 test twice got no receipt from `vm.rpc` (curl has all three), alone it passed |
  | **heavy** `ia/IA3DeployChecks.t.sol` (alone) | **59 / 59** | 6.5 GB compiling; was 41 / 57 |
  | **heavy** `deploy/fork/ArgusV6DeployScripts.t.sol` (alone) | **8 / 8** | 6.2 GB compiling; was 6 / 7 (`canaryAsSafeTransactions` now passes against the real flow) |
  | tooling: deploy-config | 211 / 214 | the 3 verify_batch tests on the committed `.anvil` canary bundle (pre-lane-removal `launch` selector `0x59a8d3e5`) need the regeneration window |
  | tooling: eventscan, audit-log | 45, 11 | |

  Total forge: **794 passed, 0 failed**.
- **Sizes:** fresh contracts-only builds of `src/` at HEAD and of `897ef827` (`git archive`): all 78 `src/` artifacts
  byte-identical (init and runtime); Portal 21,234, LaunchMath 13,041, VestingVault 5,460, PartsFactory 22,930.
- **For the next windows** (V5.md §8):
  - V6 / docs: runbook §1 row 10 goes; 12.1 funds the EURC opening buy before 12.2; `PORTAL9_CANARY_DEVLOCK`; the Safe's
    canary EURC-token holdings (M to rule); spec §10 / §7; the audit index rows for the new tests.
  - Regeneration: predictions, `.anvil` bundles, anchors, rehearsal log; then M approves the changed config hash.
  - Open (pre-existing): forge cannot quote the USDC canary buy (12.5) on real Arc.

## 2026-10-12 (aa) — Vesting vault V6: spec v2.30, register, records, runbook, audit index, hand-off docs

- **Branch:** `portal9/vesting-vault` from `b435a2e6` (V0–V5 done), not pushed. Docs plus M's code exceptions. Commits:
  `37fa8810` IArgusV6Token NatSpec, `c5a116a9` R-VV citations (comment-only), `7b9a93b8` PH6 rename, `66f046f9` spec
  v2.30, `ecfa00bb` register / records / runbook, `1d4c8caa` audit index and change log, `c5725ce6` hand-off docs, then
  this log. Foundry 1.7.1, Mac Mini 16 GB; contracts-only builds only.
- **Step 0:** tree clean at `b435a2e6`. `check-reqs --strict` PASS (v2.29: 115 R-IDs, 107 / 107); `make audit-index`
  **4 misses** (the four LR-1 rows: SHA `6163ef3` is 7 hex digits, the checker wants 8-40); `make mutate-check` 20 lists,
  382 mutants, valid; no link checker exists in the repo.
- **Two questions to M, answered in session:** (1) R-VV MUST rows vs `--strict` with test/ off-limits → a fourth
  exception, comment-only R-VV citations in the tests; (2) G2, G3, G3b, G3c, G4, G6, G7, G8 / SITE-3, P1, K2, S1–S4 and
  G11's "option B" are defined nowhere in the repo → recorded as IDs, text OPEN (M to supply).
- **Part A (spec v2.30):** §0.22 (every ruling: the design decisions, G1, E1–E20 with E10 overridden and E12 amended,
  N1 the EURC canary's dev-lock tokens; what changed since v2.29; numbers with sources; open items C1–C7); §6.13
  rewritten (R-LV-1 removed, R-VV-1…R-VV-13); §5 steps 3, 6, 7, 12; R-POR-2/3/4/8/9/11/12/13; §7; §9.1 (V-1…V-4, VV,
  I-13); §10 steps 3 and 6; §12; §13 DEC-4; §15. Selectors read from the build: `launch` 0x5c093a86, `launchWithPermit`
  0x4ec8cc7f, `previewTerms` 0x78a639da; topic0s by `cast keccak`. REQUIREMENTS: 128 R-IDs (124 MUST, 3 REMOVED).
- **E17:** I1 moot on the repo's evidence (the executor's vault guards at `8002ff1` all deleted in `077f682`; no
  executor → vault call remains); I8c OPEN (M): only its name is in the repo.
- **Canary token ruling:** recorded in the spec (§10 step 6, §0.22 N1 / C3), the register (DR-OPS-34) and the runbook
  (12.12, §6.1). Gap OPEN: the sell-back rule is one by-hand step at 12.12 from the trader's wallet returning to the
  12.1 funder; no Safe path, no per-tranche step, no destination for the Safe's proceeds. Code listed for a later window.
- **Part B:** register DR-C-65…DR-C-89, DR-D-31, DR-S-30, DR-OPS-34, DR-OPS-35 new; DR-C-35/36/63/64, DR-OPS-04 updated;
  counts 169 → 198, ★ 109 → 123. DELTA_D1 (lock terms closed, I1 moot, I8c open); LANE_REMOVAL §5a. Runbook: §1 row 10
  removed, row 2 corrected (owners / threshold are in the config since Tooling D1), 12.1 / 12.2 / 12.3 / 12.5 / 12.6 /
  12.11 / 12.12, §6, §6.1; deploy-scripts report §5 noted in place.
- **Part C:** index §15, 75 rows; the four LR-1 SHAs fixed (`6163ef3f`); change log rows VV-0…VV-5, VV-H and entry (aa).
- **Part D:** POTATO_HANDOFF section (0); new `DECISIONS_TREE.md` (198 register entries + 19 others; 33 open: M 11,
  M + dev team 2, dev team 5, Potato 8, M-then-Potato 7).
- **Code exceptions:** (1) NatSpec only; `forge build --skip test --skip script --sizes` before / after and a fresh build
  into a scratch out/cache: every size unchanged (Portal 21,234, LaunchMath 13,041, VestingVault 5,460, PartsFactory
  22,930); 45 artifacts differ, each only in CBOR metadata (10 `src/`: CreatorRegistry, Escrow, HookFactory,
  IdentityClaims, LaneExecutor, PartsFactory, Portal, TaxHook, Token, TokenFactory; 35 test helpers). (2) PH6 renamed;
  preflight suite 52 OK. (3) 52 comment lines in 7 test files (not compiled here).
- **Final checks:** `check-reqs --strict` PASS (128 R-IDs, 119 / 119); `make audit-index` 569 rows, 0 misses;
  `make mutate-check` valid; audit-log unittest 11 OK; preflight 52 OK; deploy-config 214 run, 211 pass (the 3
  verify_batch tests of `V5.md` §7); `make session-log` ok; `pymutate --check` still J8, J20, F1 (pre-existing).
- **For later windows:** regeneration (predictions, `.anvil` bundles, anchors, rehearsal; the 10 init-code hashes
  above); M approves the config hash; the Safe's canary-token sell (M's ruling, then code); the USDC canary buy at 12.5;
  I8c and the G-item texts (M); keeper (PR #145) and site (PR #144); compile the 7 cited test files in the next test run.
- **Scope:** no other `src/`, `script/`, `test/`, `tools/`, keeper, site, Makefile or workflow change; nothing
  regenerated; not pushed; root `SESSION_LOG.md` untouched.

## 2026-10-12 (ab) — Item texts and three rulings; the 10-08 review's test / CI backlog; records

- **Branch:** `portal9/vesting-vault` from `76d0ef5d` (V0–V6 done), not pushed. Foundry 1.7.1, Mac Mini 16 GB, Python
  3.14.6. Commits: `01cc949d` Part 0, `c2add53a` CI / tooling, `7a89ecc2` unit tests, `10bd48ee` full-line Zap and p4b
  fork tests, `db5d7f09` v4 protocol fee fork test, `a4e8f791` records, then this log. `src/`, `script/`, keeper, site
  and deploy configs untouched; nothing regenerated; root `SESSION_LOG.md` untouched.
- **Step 0:** `hw.memsize` 17,179,869,184; forge 1.7.1 (`4072e487`); `ARC_RPC_URL` set (never printed); tree clean at
  `76d0ef5d`. **`docs/portal9/inbox/` exists and is empty**: none of the Yoga files (the 10-08 implementation review,
  `PORTAL9_OPEN_GATES_2026-10-09.md`, the keeper findings file) reached the repo, so nothing was committed under
  `audit/yoga-sources/`, and every item below is from M's summary in the prompt. (`git log --all` warns that the main
  checkout's commit `bc76ca5d` is in the commit graph but not the object store.)
- **Part 0 (`01cc949d`):** texts from M's 2026-10-11 handoff §4–§5 (supplied in chat): G1's date (10-09) and unlock
  sentence; G2, G3 (10-09), G3b, G3c (10-10) as DR-C-68…DR-C-71 (each matches R-VV-2 / R-VV-3 as built); G11 = option B
  (DR-C-63, mapping confirmed); G4…G10, P1, K2, S1 as open items (hand-off (0.5) rows 6–15, tree §6, spec §0.22 C8).
  S2–S4 and K3 stay "M to supply". Difference with the repo: G4 records an I4 ruling of 2026-10-08 ("signers held
  separately, independent 2-of-3") that the repo does not have; DR-OPS-01 still records option A (noted there, not
  changed). Rulings (M, 2026-10-12): (1) the Safe HOLDS its EURC canary dev-lock tokens, no sell-back, no code (spec
  §0.22 N1 / C3, §10 step 6, Appendix A; DR-OPS-34; runbook header, 12.12, §6.1 with the "stop and tell M" line removed;
  hand-off; tree); (2) DR-OPS-35 is M✓B; (3) I1 moot, M's confirmation (DR-C-87, spec E17, DELTA_D1). I8c stays OPEN (M).
  Register Who counts M 159, B 21, M✓B 5; tree 184 decided.
- **Part A (inventory, then build).** Done before: item 4 at the default allocation (EXEC-01 = `test_pumpAndHold_*`),
  item 8's used nonce (`aadf9129`), item 10's generator (no tests; `make stdjson` did not call it), item 7 in part.
  Built: 1 `make ci` → `reqs-strict` (workflow step renamed; local PASS); 2 `zapBuy` / `zapSell` in the full-line
  handler (fixed-rate v3-style pool, `test/fullline/FixedRateV3Pool.sol`), I-14 asserts `zapBad == 0` (a dust sell's
  R-HOOK-11 `InvalidAmount` accepted by exact data); 3–4 fairness ×9 and pump-and-hold ×3 at BUY:LIQUIDITY 60:40,
  70:30, 90:10 (my reading of the item: the default is 40:20; at 1%/1% every split executed 10 / 10 per group, as the
  default does); 5 gate-off JIT assertions (re-measured first: first profit 1,270 / 1,530 / 1,320 / 70 blocks, as
  recorded); 6 the replay exits 1 on a FAILed ceiling (6 tests, in `make pytests`); 7 `testFuzz_I_12_twoCranksPerBlock`;
  8 the cancelled Permit2 nonce; 9 the I4 recovery (option A), cross-token / cross-chain `heartbeatBySig`,
  `test_fork_v4ProtocolFee`; 10 `test_stdjson.py` (6), `make stdjson` = `python3 ../tools/portal9-deploy etherscan
  --verify`; 11 J8 (→ `arc_constants.py`), J20, F1 re-anchored. Not built: item 9's "I3 non-payee block" and
  "reserved-address sweep" (undefined). Mutants, each alone: X37, IC1, IC2, CR1, ZF1, ST1, ST2, RX1, J8, J20, F1 all
  KILLED (the python ones by a scratch runner: `pymutate`'s baseline is red, see below).
- **Found:** (C9) the Uniswap v4 protocol fee is live on Arc: a controller (`0x2f2b…3782`) since block 24,430,314
  (2026-10-05), 19 `ProtocolFeeUpdated` in 24,430,314–24,730,313 (125–1,000 pips per direction); the rest to 25,618,870
  unverified (the RPC answered `eth_getLogs` with HTTP 403). Measured on a Portal 9 pool at 0.1%: buy tax unchanged (fee
  on top), sell tax 2,476,288 → 2,471,340. (C10) `test_fork_BondLatchGasSweep_tailCost` fails: worst tail 155,214,
  reserve 186,000 = 19.83% (needs 186,257); passed at `7845fc74`; the only `src/` change since is `37fa8810`'s NatSpec
  (metadata → CREATE2 addresses). Both OPEN for M; no `src/` change.
- **Final run** (one forge command at a time; the `test/<g>/*.t.sol` glob also matched `fork/`, so each group line is the
  whole group; fork files then again with `--threads 1`; the p3 file carried `a4e8f791`'s comment edit):

  | Group / file | Result | Note |
  |---|---|---|
  | p1a, p1b, p1c, p1d | 99, 58, 44, 69 | p1d +2 (cancelled nonce, protocol fee) |
  | p2a, p2b, p3 | 42, 90, 40 | +1, +0, +1 |
  | p4a, p4b, p4c | 41, 48, 9 | p4b +12; p4c +1 |
  | p8diff, integration, vault | 18 (+11 fork), 28, 41 | p8diff 3.70 GB, the largest |
  | fullline | 34 / 35 | `test_fork_BondLatchGasSweep_tailCost` FAILS (C10; deterministic, pre-existing since `37fa8810`); the invariant file 21 / 21 |
  | `test/ia`, 17 files | 45 / 45 | ≤ 2.22 GB |
  | `test/deploy`, 5 files | 37 / 37 | `ToolingD1GateFork`: 1 fail in the run (the Safe's receipt not read from the RPC, as in (x)–(z)), 12 / 12 alone |
  | **heavy** `ia/IA3DeployChecks.t.sol` (alone) | 59 / 59 | max RSS 6.47 GB, footprint 2.40 GB |
  | **heavy** `deploy/fork/ArgusV6DeployScripts.t.sol` (alone) | 8 / 8 | first run 7 / 8 (HTTP 429), 60 s, retry 8 / 8; max RSS 5.50 GB |
  | tooling: deploy-config, eventscan, replay, audit-log | 217 / 220, 45, 6, 11 | the 3 stale verify_batch tests (regeneration window) |

- **Checks:** `check-reqs --strict` PASS; `make audit-index` 604 rows, 0 misses; `make mutate-check` 23 lists, 387
  mutants, valid; `pymutate --check` 4 lists, 130 mutants, valid (a `pymutate` run needs a green deploy-config baseline);
  fresh contracts-only builds of `src/` at HEAD and at `76d0ef5d`: all 79 artifacts byte-identical; Portal 21,234,
  LaunchMath 13,041, VestingVault 5,460, PartsFactory 22,930.
- **For the regeneration window (6a):** regenerate the predictions, `.anvil` bundles, anchors and rehearsal (then the 3
  verify_batch tests and `pymutate` can run); re-measure the bond-read tail at the audited commit (C10); generate the
  standard JSON there with `make stdjson`, from a clean checkout, after `predict`. **For the keeper window:** the keeper
  findings file never reached the repo, so nothing here covers KEEP-5/32/34/35/36/75; check which Arc pools carry a v4
  protocol fee (Portal 8's included; C9); G6 and K2 are Potato's.

## 2026-10-12 (ac) — Yoga sources; the 10-08 review reconciled; C10 reserve 187,000; C9, C10, §8.4 and G5 rulings

- **Branch:** `portal9/vesting-vault` from `dfbe2b19`, not pushed. Foundry 1.7.1, Mac Mini 16 GB, Python 3.14.6.
  Commits: `948e4efc` Yoga sources, `e2e957f6` 10-08 tests, `f1e1f261` 10-08 records, `7cfea54b` C10 layout
  measurement, `3339d39f` **the one `src/` change** (reserve 187,000), `29514cd0` test mirror, `2f75b2c6` C10 records,
  `8292b512` I3 test comment, `7a047eeb` rulings, then this log. `script/`, keeper, site, deploy configs untouched;
  nothing regenerated; root `SESSION_LOG.md` untouched.
- **Step 0:** `hw.memsize` 17,179,869,184; forge 1.7.1 (`4072e487`); `ARC_RPC_URL` set (official host; path never
  printed); tree clean at `dfbe2b19`.
- **Part 0 (`948e4efc`):** found in `~/Downloads` by name, confirmed by content: `PORTAL9_IMPL_REVIEW_DECISIONS_2026-10-08.md`
  (the 10-08 review) and `PORTAL9_AUDIT_FINDINGS.md` (2026-10-07 findings list; the only candidate defining KEEP-5, 32,
  34, 35, 36, 75). **`PORTAL9_OPEN_GATES_2026-10-09.md` not found** (no `*10-09*` name; the `*PROXY_GATES*` files are
  2026-09-08 proxy notes). Secret scan: none (two public official RPC URLs, two site domains, one env-var name).
  Copied (not moved) to `docs/portal9/inbox/` and committed unchanged (SHA-256 equal) under `audit/yoga-sources/` with a
  README.
- **Part A (`e2e957f6`, `f1e1f261`; `audit/RECONCILE_1008.md`).** The review has no numbered list; its §5 is the
  backlog. Same: B1008-1, 2, 4 (EXEC-01), 5, 6, 7, 10. **Different:** B1008-3: the axis is the allocation (the review:
  "only at the default allocation"), but (ab) kept the assertion the review names ("only as 'LIQUIDITY ran at least
  once'"); every fairness run (21) now checks Q-B2's `cap_g = CAP × share_g` per crank call, a per-group charge bound
  and the starting split (6,000 / 7,000 / 9,000 bps; charged 60.2 / 70.2 / 90.1%); mutant FS1 (shares ignored) **passed
  all 21 of (ab)'s tests** and fails all 21 now; FS2 too. B1008-8: the named assertion ("the nonce is spent") still
  passed on `TokenSaltUsed`; now reads Permit2's `nonceBitmap`. B1008-9: "I3 non-payee block" is defined (D2) and
  accepted (DR-C-61): `test_I3_nonPayeeCreatorOfRecordBlocksTakeover` documents it (no `src/` bug); mutants I3A, I3B
  killed. "Reserved-address sweep": listed in the review without a definition: OPEN (M). B1008-11 is not in the review.
  Review items (ab) did not carry: the vault tests (moot: no executor → vault call), F1 (closed by D1 I5 under other
  names), the fork lane (fixed by IA3-004), `check-reqs` counting comments (still true; OPEN, M), the index's 5 R-IDs
  (still 5). **I8c:** not named in the review; by elimination its §3 vault-rewrite guards; moot on that reading
  (executor lock path deleted `077f682`; E14, E15); OPEN (M) only to confirm. **G4:** the review's D3 is a
  recommendation with "M's call" empty, so the "I4 ruling of 2026-10-08" is not in it (noted in the register and
  hand-off). Keeper findings file: recorded, not worked (keeper window).
- **Part B (C10).** `BondLatchGasSweep`: `_tailAt` factored out; `tailLayouts_*` (12 tests, 2 layouts each: a layout
  costs ~350M gas, a test's ceiling is 2^30) bring up a second line under 23 CREATE2 namespaces plus `setUp`'s, the
  token on each side of EURC. **48 measurements: 154,884 (token = currency0) and 155,214 (currency1), identical in every
  layout; min 154,884, max 155,214, spread 330; only the token's side of the quote moves it** (the hook's own address
  moved with the bump and the tail did not). Worst always the sell at a 450k limit. Reserve: 155,214 × 1.2 = 186,257
  → **187,000** (`3339d39f`, `ArgusV6TaxHook`). Sizes before / after identical (TaxHook 15,429, Portal 21,234,
  PartsFactory 22,930, LaunchMath 13,041, VestingVault 5,460, HookFactory 18,354); artifacts that differ from
  `dfbe2b19`: `ArgusV6TaxHook` and `ArgusV6HookFactory` (embeds the hook's creation code), init and runtime; the other
  77 identical. Derived: headroom 600,000 + 187,000 = **787,000**; latching threshold (2,500 grid) buy 522,500 →
  525,000, sell 525,000; lowest passing 268,041 / 283,275; test mirror 187,000; spec, REQUIREMENTS R-MCAP-7, register
  DR-C-54, DELTA_D1, change log row C10, index §17. No mutant pins the reserve. HTTP 429 twice on layouts 16–23 / 18–23:
  60 s, one retry each, both passed.
- **Part C (`7a047eeb`).** C9 disclose + monitor: §15 "enabled on Arc" with the facts, `DISCLOSURES.md` D-1, §8.4b the
  keeper's `ProtocolFeeUpdated` alert, runbook §6.2 row 2 (not a gate), DR-OPS-36. **Rescan, one try of
  `rpc.drpc.mainnet.arc.io`, 24,730,314 → 25,633,073: refused (HTTP 400, "ranges over 10000 blocks are not supported on
  free plan"); unverified.** C10: DR-C-90. §8.4 / DR-K-13 decided (degraded mode with a critical alert; PR #145
  `1000dcd2`, `b0e5c962`). G5: the site is a spec for Potato (`portal9/site-spec`, site window), DR-S-31. Register 201
  entries, ★ 126, M 163, OPEN 1; tree 189 decided, §6 28 rows / 24 open, 32 open in all.
- **Slips (reported):** one `forge build --skip script` (compiled the tests too) while setting up Part B, finished
  without trouble; a mutant log written for a moment to `~/argus/p9-vesting-i3b.tmp` (outside the worktree, not in the
  other windows' folders), moved to the scratchpad at once.
- **Final run** (one forge command at a time; each group's non-fork files, then each fork file with `--threads 1`):

  | Group / file | Result | Note |
  |---|---|---|
  | p1a, p1b, p1c, p1d | 99, 58, 44, 69 | p1d 3.15 GB |
  | p2a, p2b, p3 | 42, 91, 40 | p2b +1 (I3) |
  | p4a, p4b, p4c | 41, 48, 9 | p4b: the 21 fairness runs carry the Q-B2 share checks |
  | p8diff, fullline, integration, vault | 18, 47, 28, 41 | fullline: 27 + full-line fork 4 + `BondLatchGasSweep` 16 (+12 layouts; `tailCost` passes again) |
  | `test/ia`, 17 files | 45 / 45 | ≤ 3.69 GB (`IAVAFork`) |
  | `test/deploy`, 5 files | 36 / 37 | `ToolingD1GateFork` 10 / 12, then after 60 s one retry **11 / 12**: `test_I6_gateAcceptsBothCanonicalSetups` "the Safe's creation receipt could not be read from the RPC" (the transient `vm.rpc` read of (x)–(ab)); not retried again |
  | **heavy** `ia/IA3DeployChecks.t.sol` (alone) | **59 / 59** | max RSS 6.33 GB, peak footprint 2.40 GB |
  | **heavy** `deploy/fork/ArgusV6DeployScripts.t.sol` (alone) | **8 / 8** | max RSS 6.27 GB, peak footprint 2.47 GB |
  | tooling: deploy-config, eventscan, replay, audit-log | 217 / 220, 45, 6, 11 | the 3 stale verify_batch tests (regeneration window) |

  Total forge: **823 passed, 1 failed** (the RPC read above).
- **Checks:** `tools/check-reqs --strict` PASS (128 R-IDs, 119 / 119); `make audit-index` 630 rows, 0 misses;
  `make mutate-check` 24 lists, 391 mutants, valid; `pymutate --check` 4 lists, 130 mutants, valid; `make session-log`
  ok. Fresh contracts-only build of `src/` at HEAD (`git archive`) vs `dfbe2b19`: 77 of 79 artifacts byte-identical;
  `ArgusV6TaxHook` and `ArgusV6HookFactory` differ (C10); every runtime size unchanged.
- **For the regeneration window:** the reserve is **187,000**: the hook's and HookFactory's bytecode changed, so the hook
  init code hash, salt mining, predictions, `.anvil` bundles, anchors and rehearsal are regenerated after `3339d39f`
  (as well as after (aa)'s metadata change); then the 3 verify_batch tests and `pymutate`; `make stdjson` at the audited
  commit. `BondLatchGasSweep` re-runs there (the tail depends only on the token's side of the quote; 20% rule kept).
- **For the keeper window:** the keeper findings file is `audit/yoga-sources/PORTAL9_AUDIT_FINDINGS.md` (KEEP-1…5,
  30…37, 50…58, 70…77; the original stays in `~/Downloads`). C9: build the alert on any `ProtocolFeeUpdated` (topic0
  `0xe9c42593…96f9`) from Arc's PoolManager for a Portal 9 or Portal 8 pool, and scan 24,730,314 → head in ≤ 10,000-block
  ranges (both official RPCs refused the full range). DR-K-13 is decided as PR #145 built it (degraded mode, critical
  alert). G6 and K2 stay Potato's.
- **For the site window:** G5: the site is a spec for Potato on `portal9/site-spec` (the `ark-web` UI frozen): it
  carries the C9 disclosure (`DISCLOSURES.md` D-1) and `PORTAL9_BOND_READ_HEADROOM` = **787,000** (600,000 + 187,000;
  was 786,000).

## 2026-10-12 (ad) — The regeneration window: local deploy artifacts, the V5 rehearsal, rulings, the I6 flake

- **Branch:** `portal9/vesting-vault` from `256b3821`, not pushed. Foundry 1.7.1 (`4072e487`), anvil 1.7.1, Mac Mini
  16 GB, Python 3.14.6, node 26.10.0. Commits: `91e262cc` artifacts (A), `e53a1f68` rehearsal (B), `5643d847` I8c /
  sweep / check-reqs (D), `906d0f8b` Part E, `a480e556` the I5 test (C), `308429d2` records, then this log. `src/` untouched (byte-identical, below); root
  `SESSION_LOG.md` untouched; keeper, site, production config untouched; nothing broadcast beyond the local anvil.
- **Step 0:** `hw.memsize` 17,179,869,184; forge / anvil 1.7.1; `ARC_RPC_URL` set (official host; path never printed);
  tree clean at `256b3821`.
- **Part A (`91e262cc`):** through the tools only (`tools/portal9-rehearsal` predict / bundle / canarybundle, hook salts
  re-mined for the new hook init code hash; `verify_batch.py anchors`). `.anvil` predictions: 17 line contracts
  (`line.VestingVault`, no `lockVault`) + the Portal `0x92C9A0Eb…142b`, Safe `0xA9BF19e9…95c5`; bundles 1–2 (31 + 6
  calls) and 11 canary files (9 launches incl. XAUM and GBPA, new; fund; claims) with sidecars; SafeTx anchors as two
  `.anvil` sheets (nonces 0–1 and 3–13; stand-in owners 0xa11ce / 0xb0b01, threshold 2). The production sheet stays the
  pending placeholder (deploy-day bundles and Safe). Old → new hashes in the window's report. Not regenerated:
  `portal9-keeper-rehearsal.anvil.json` (the keeper driver predates nine launches). test_verify_batch's 27 → 31 (stale
  since I2). deploy-config **220 / 220** (was 217 / 220).
- **Part B (`e53a1f68`):** fresh anvil fork of Arc at 23,926,200 (official `ARC_RPC_URL`, chain 5042, auto-impersonate,
  accounts 0, harness-tracked, stopped at the end and confirmed gone). Every step passed: stage A 17 tx / 38,214,353 gas;
  stage B 9 / 5,382,528; nonces 1, 2, 3; `check` 264 / 0 and 26 / 0 (DEPLOY-16 pins) at nonce 3 and 14; scan configured
  CLEAN (53 logs, no `Locked`); 9 canary launches (11.2–11.8M gas each), EURC dev lock = vault lock id 1, 9,418,116.36
  tokens for the Safe, none released; fund 7 / 7 exact; 8 × 33 trades; converged 9 / 9 after 50 blocks; 9 cranks,
  7,621,559 gas; claims USDC 1,167,905,904 → 1,169,585,904; dry-runs 9 / 9; scan final CLEAN (154 logs, 9 `Launched`,
  exactly one `Locked`); unpause, nonce 15. 316 sends, 0 failures. Three tooling bugs fixed on the way (no `src/`):
  (1) the gate's receipt decode vs anvil's `blobGasPrice` (stage A refused); (2) the rehearsal never funded XAUM / GBPA
  (stale since I2; the XAUM canary batch reverted) and the XAUM holder had no gas; (3) the keeper driver at `fcb07c49`
  refuses nine launches → `REHEARSAL_CRANK=canary` (runbook 12.7's command). Resumed twice on the same node (in the log).
  A first attempt (before the fixes) was discarded with its node; its outputs are in the scratchpad.
- **Part D (`5643d847`), M's rulings 2026-10-12:** (1) I8c MOOT recorded (DR-C-87, spec E17 / C4, DELTA_D1, RECONCILE §4,
  tree, hand-off). (2) The B1008-9 reserved-address sweep, built and closed: `test/fullline/ArgusV6ReservedSweep.t.sol`
  (3 tests): 29 classes (R-POR-8 / `isReserved`: 21 line-wide incl. the vault, Zap, dEaD, a reader, a basket; another
  launch's 4 parts; this launch's 4, in flight) × WALLET payee, 3 SPLIT legs, opening-buy recipient, dev-lock
  beneficiary, snipe list (Portal / LaunchMath `ReservedAddress`); `requestPayoutChange` (WALLET, 3 legs), `recoverLeg`
  (WALLET, 3 legs), `reassign` (WALLET, 3 legs) (the registry's `ReservedAddress`); the desk applicant
  (`ReservedApplicant`). Controls per entry point. Mutants RS1–RS7 (one per guard; D9 already covered the desk), each
  alone: 7 / 7 KILLED (~38 s each, ≤ 2.0 GB). (3) `tools/check-reqs`: a citation only in a test function's name or its
  directly-adjacent comment block; `tools/check-reqs-tests` (13, in `make pytests`; 4 checker mutants killed);
  `--strict` PASS 119 / 119; 61 (R-ID, file) mentions stopped counting, none a MUST row's only one (no test change
  needed).
- **Part E (`906d0f8b`):** root cause of `test_I6_gateAcceptsBothCanonicalSetups`' flake: `rpc.mainnet.arc.io` rate-limits
  bursts of fork reads (Cloudflare HTTP 429, -32005 "rate limit exceeded", after forge's own retries), caught on
  `vm.eth_getLogs` (run 7 of the first series, runs 4 and 9 of the final one); on the receipt read the same failure
  reaches the gate as an empty answer (`_rpcView` turns a `vm.rpc` revert into ""), hence "the Safe's creation receipt
  could not be read". Also seen once by curl: HTTP 200 `"result": null` for an existing receipt (1 in 435 reads; drpc 0
  in 390); 360 receipt reads inside forge, 0 failures. Fix: the test waits the full 60 s and retries once on a transient
  RPC failure (any other revert fails at once); the production gate re-reads the receipt up to 5 times while the answer
  is not a receipt (decode and checks unchanged; an unknown transaction still refuses). The gate's `vm.eth_getLogs`
  reads still read once (a 429 there reverts the run loudly; reported, not changed). **10 consecutive runs of the file
  alone, `--threads 1`: 13 / 13 each, ~1.5 GB; runs 4 and 9 absorbed one 429 each.**
- **Part C, mutation** (time box ~2.5 h from 17:12; one forge mutation at a time, `--jobs 1`). Estimated first from one
  probe per list: hook 86 s / mutant, identityclaims 24, creatorregistry 19, zap-fullline 70, vault 14, devlock 68,
  portal 139, executor 111; deploygates not probed (each mutant recompiles and runs the heavy `IA3DeployChecks`
  alone). Ran in full: hook 3 / 3 KILLED, identityclaims 2 / 2, creatorregistry 1 / 1, zap-fullline 1 / 1, vault 57
  KILLED + 1 equivalent (as listed), devlock 16 / 16, portal 26 / 26, the sweep's RS1–RS7 7 / 7. **Not run (time box):
  executor (30 of 31; only the probe X1 ran, KILLED), deploygates (63) and its sub-lists (4).** No survivor in any list run. `pymutate` (full, its baseline
  green now): 130 generated, 127 KILLED, 2 EQUIVALENT (D13, F21, as listed), 1 SURVIVED → test
  `test_a_v4_route_pins_its_pool_id` (`a480e556`; I5 alone then KILLED).
- **Part C, standard JSON (dry run):** `tools/portal9-deploy etherscan --verify` against the regenerated `.anvil`
  predictions (anvil config, test dirs skipped from the build): **18 / 18 inputs recompile to the build's creation
  bytecode** (17 line contracts + the Portal from the linked build), all 18 with constructor args; 4.36 GB. Outputs moved
  to the scratchpad, not committed (the final inputs are generated at the audited commit).
- **Part C, C9 history** (read-only, last): `ProtocolFeeUpdated` (topic0 `0xe9c42593…96f9`) on Arc's PoolManager,
  24,730,314 → 25,673,989, `rpc.mainnet.arc.io` in 944 ranges of 1,000 blocks (976 requests, 31 waits of 60 s on HTTP
  429; drpc refuses any `eth_getLogs` range on its free plan): **3 events**: 24,744,811 pool `0xa04f…9917` 500 / 500
  pips (native USDC / `$TABL`, 0.30%, no hook); 25,078,395 `0xca93…d0ea` 400 / 400 (native USDC / `STOCK`, 0.25%, no
  hook); 25,622,238 `0xae7b…b05b` 400 / 400 (native USDC / `HPCANARY`, 0.25%, no hook). Keys read from the
  PositionManager's `poolKeys`, each re-hashed to its id. **None is a Portal 9 or Portal 8 pool** (Portal 8 pools carry
  `ArgusV5TaxHook`; Portal 9's their hook and the dynamic-fee flag; `ArgusV4Portal`'s are 1% / spacing 200). New facts
  recorded: `DISCLOSURES.md` D-1, spec §15. The 19 events of 24,430,314–24,730,313 still have unidentified pools.
- **Slips / notes (reported):** the tools' internal bare `forge build` ran with `FOUNDRY_SKIP` set to every `test/`
  directory but `test/rehearsal` (16 GB rule; not a compiler setting, PH-1 unaffected); a first rehearsal attempt
  (before the fixes) was abandoned with its node, its outputs kept in the scratchpad and the deploy files restored per
  file from HEAD; the first 4 timing probes did not start (a zsh word-splitting slip), rerun; drpc refuses even
  1,000-block `eth_getLogs` ("ranges over 10000 blocks", code 35), so C9 ran on the official host only.
- **Final run** (one forge command at a time; each group's non-fork files, then each fork file `--threads 1`; `test/ia`
  and `test/deploy` one file at a time; the heavy files alone, nothing else running):

  | Group / file | Result | Note |
  |---|---|---|
  | p1a, p1b, p1c, p1d | 99, 58, 44, 69 | ≤ 2.16 GB |
  | p2a, p2b, p3 | 42, 91, 40 | |
  | p4a, p4b, p4c | 41, 48, 9 | |
  | p8diff, fullline, integration, vault | 18, 50, 28, 41 | fullline +3 (the sweep) |
  | `test/ia`, 17 files | 45 / 45 | ≤ 2.23 GB |
  | `test/deploy`, 5 files | 38 / 38 | `ToolingD1GateFork` 13 / 13 (+1, the receipt shapes) |
  | **heavy** `deploy/fork/ArgusV6DeployScripts.t.sol` (alone) | **8 / 8** | max RSS 5.93 GB, peak footprint 2.31 GB |
  | **heavy** `ia/IA3DeployChecks.t.sol` (alone) | **59 / 59** | max RSS 6.02 GB, peak footprint 2.52 GB, 271 s |
  | tooling: deploy-config, eventscan, replay, check-reqs, audit-log | 221, 45, 6, 13, 11 | `make pytests` green; deploy-config was 217 / 220 |

  Total forge: **828 passed, 0 failed, 0 skipped**.
- **Checks:** `tools/check-reqs --strict` (tightened) PASS 119 / 119; `make audit-index` (`--strict`) 647 rows, 0 misses;
  `make mutate-check` 27 lists, 398 mutants, valid; `pymutate --check` 4 lists, 130, valid; `make session-log` ok.
  Fresh contracts-only builds (`git archive` of HEAD and of `256b3821`, clean out / cache): **all 78 `src/` artifacts
  byte-identical** (init and runtime); sizes unchanged (Portal 21,234, LaunchMath 13,041, VestingVault 5,460,
  PartsFactory 22,930, TaxHook 15,429, HookFactory 18,354).
- **For the keeper window (ABI / PINS):** vendor from `contracts-portal9/out/<C>.sol/<C>.json` of a contracts-only build
  (`forge build --skip test --skip script`) at **`256b3821`** (`src/` unchanged through this window's HEAD; HEAD works
  equally). The keeper's `abi/p9` is pre-lane-removal (`launch` `0x59a8d3e5` → now `0x5c093a86`; no
  `ArgusV6VestingVault`); its rehearsal driver (`scripts/rehearse-p9.ts`) still expects five quotes and seven launches;
  `portal9-keeper-rehearsal.anvil.json` is regenerated once that driver is updated.
- **For audit round 2:** the two gate fixes in `script/Portal9DeployBase.sol` (`e53a1f68` the receipt decode, `906d0f8b`
  the bounded receipt re-read) are deploy-tooling changes since (ac); the gate's `vm.eth_getLogs` reads are still
  single reads (a 429 fails loudly, never passes). `src/` is unchanged. Mutation not run here: executor (30 of 31),
  deploygates (63, ~4.7 h: each mutant recompiles and runs the heavy IA3DeployChecks) and its 3 sub-lists.
  The production deploy-day items stay open: the production predictions / bundles / anchors, M's DEPLOY-15 approval,
  the USDC canary buy at 12.5.

## 2026-10-13 (ae) — The keeper rehearsal fixture: a full local rehearsal with the keeper's driver at 12.7

- **Branch:** `portal9/vesting-vault` at `96fb5094`, not pushed; run from the keeper window (`portal9/keeper-followup`, its own
  log in `keeper/docs/FOLLOWUP_2026-10-12.md`). Changed here only: `portal9-keeper-rehearsal.anvil.json` (regenerated by the
  tool), the rehearsal log's new section, runbook §9 (V5) rows 12.7 and "differs", this entry. `src/`, `script/`, `tools/`,
  production config untouched; nothing broadcast beyond the local anvil. Foundry / anvil 1.7.1, node 24 for the keeper.
- **Keeper side first:** `0af3de4f` vendored ABIs from a contracts-only scratch build at `96fb5094` (12 ABIs, 486 pins; the
  hand-written deltas retired, every one found in the compiled JSON except `bucketState`'s output names, which the delta
  had taken from the interface: same types and selector; owner ruled the vendored ABI wins); `994ddf95` the rehearsal
  driver takes its population from the deploy config (admitted quotes + baskets = 9 launches, no hard-coded count).
- **Run:** fresh anvil fork of Arc at 23,926,200 (`127.0.0.1:8571`, `ARC_RPC_URL` official host, `--chain-id 5042
  --auto-impersonate --accounts 0 --hardfork prague --compute-units-per-second 100 --retries 20 --fork-retry-backoff
  2000`, harness-tracked, stopped at the end and confirmed gone, its `~/.foundry/anvil/tmp` state removed); builds with
  `FOUNDRY_SKIP` = every `test/` directory but `test/rehearsal`; `tools/portal9-rehearsal` step by step with
  `REHEARSAL_KEEPER_ROOT=<p9-keeper>/keeper` and no `REHEARSAL_CRANK`; plus the production read-only commands at nonces 3
  and 14 and both event scans, as in (ad). 03:20–03:35 UTC, no step resumed, no fix needed.
- **Results (every step as in (ad)):** stage A 17 / 38,214,353 gas, stage B 9 / 5,382,528 (to the gas); nonces 1, 2, 3;
  `CheckPortal9` 264 / 0; `check --safe-nonce 3` 264 / 0 and 26 / 0; scan configured 23,926,209–23,926,246, 53 logs, 0
  unknown, CLEAN; 9 canary Safe transactions (11.21–11.70M gas), nonce 12, EURC dev lock = vault lock id 1
  (9,420,888.76 tokens for the Safe, none released); fund 7 / 7 exact, nonce 13; 8 × 33 trades (3.27–4.44M a round);
  converged 9 / 9 after 50 blocks. **12.7, the keeper's driver:** 9 / 9 launches discovered (`launchCount` 9), 30 passes,
  0 refusals, **80 sends, every one proved**, 17,532,124 gas: `crankBuy` 9 (3,555,503), `crankLiquidity` 9 (5,907,251),
  `pushTreasury` 9, `claimDividendsFor` 10, `claimCreatorLeg` 9, `distribute` 9, `redeem` 9, `withdraw` 16; all five
  duties proved on each of the 9 launches. Claims: nonce 14, nothing left to claim (the Safe's USDC 1,169,386,407 before
  and after; the keeper's `claimCreatorLeg` paid first, as in (j)); dry-runs 9 / 9; `check --safe-nonce 14` 264 / 0 and
  26 / 0; scan final 23,926,209–23,926,988, 192 logs (9 `Launched`, exactly one `Locked`, 111 activity), 0 unknown, CLEAN;
  unpause, nonce 15. 307 logged sends (316 in (ad) less its 9 `CanaryPortal9Crank` transactions) + the keeper's 80; 15
  Safe executions. 0 failures.
- **Restored / not committed:** the anvil config back to its template form (the run's Safe and signers); the 11 canary
  bundle files and sidecars (regenerated by `canarybundle` with timing-dependent deadlines and amounts: the committed V5
  ones stand); the Safe state and the keeper's sqlite moved to the window's scratchpad. The predictions and bundles 1–2
  regenerated byte-identical. The (V5) paragraph's sentence "the keeper fixture … is from the earlier keeper run" is
  superseded by the 12.7 row (this window may change only that row and the "differs" row).
- **Checks:** `make pytests` deploy-config 221 / 221, eventscan 45, replay 6, check-reqs 13; `make session-log` ok.
  Fixture sha256 `870e6d30…` → `82374bd0…`.

## 2026-10-13 (af) — Executor and deploygates mutation (the lists (ad) could not fit); runbook §9 (V5) sentence

- **Branch:** `portal9/vesting-vault` from `37d41ef4`, not pushed; unattended overnight window. Foundry 1.7.1
  (`4072e487`), Mac Mini 16 GB (`hw.memsize` 17,179,869,184). Commits: `f23cfd8b` the runbook sentence, then this one
  (records). `src/` and `script/` untouched (byte-identical, below); tests untouched (no survivor); root `SESSION_LOG.md`
  untouched; no anvil started (`pgrep -x anvil` empty at the start); no fork suite in any list run (no RPC read).
- **Step 0:** tree clean at `37d41ef4`; 121 GiB free on `/System/Volumes/Data`; `make mutate-check` 27 lists, 398 mutants,
  valid. Plan from (ad)'s probes: executor 31 × ~111 s, deploygates 63 × ~271 s and its 3 sub-lists (4 mutants, each
  list with its own baseline), about 6.3 h.
- **Part 0 (`f23cfd8b`):** runbook §9 (V5): the paragraph's sentence "the keeper fixture … is from the earlier keeper
  run" (stale since (ae)) now says the fixture was regenerated on 2026-10-13 (`37d41ef4`) by a second full rehearsal
  with the keeper's own driver at 12.7 (`994ddf95`, nine launches from the config), 9 / 9 cranked. Nothing else in §9.
- **Mutation** (each list alone through the unmodified runner, `mutate.py --target <list> --jobs 1`, invariant runs 32 /
  depth 100; nothing else running; free space checked before each list; after each list its log copied to the
  window's scratchpad and its run directory under `$TMPDIR/argus-mutate/` deleted):

  | List | Run dir | UTC | Generated | Killed | Equivalent | Survived | Per mutant | Max RSS | Free before / after |
  |---|---|---|---|---|---|---|---|---|---|
  | executor | `20261012-224706` | 03:47–04:45 | 31 | 31 | 0 | 0 | 106–111 s | 4.45 GB | 121 / 120 GiB |
  | deploygates | `20261012-234858` | 04:49–09:36 | 63 | 62 | 1 (G19) | 0 | 257–277 s | 7.21 GB | 120 / 112 GiB |
  | deploygates-bundle | `20261013-043627` | 09:36–09:50 | 2 | 2 | 0 | 0 | 260–263 s | 7.46 GB | 112 / 112 GiB |
  | deploygates-predictline | `20261013-044945` | 09:50–09:59 | 1 | 1 | 0 | 0 | 266 s | 7.39 GB | 112 / 112 GiB |
  | deploygates-predictportal | `20261013-045844` | 09:59–10:08 | 1 | 1 | 0 | 0 | 265 s | 7.46 GB | 112 / 112 GiB |

  **98 mutants: 97 KILLED, 1 EQUIVALENT, 0 survivors, 0 stillborn, 0 timeouts; no finding.** G19 is the list's own
  equivalence (PH-3: every value reaching `_addr`'s check already passed `raw.length == 32` and decoded non-zero, so no
  input separates `== 42 && 0x` from `>= 40 && parseAddress == a`; (h)). X20 (per-group bucket: BUY refills at the CAP
  rate) was killed by fuzz tests only (`testFuzz_I_12_perGroupLevels`, `testFuzz_I_12_twoCranksPerBlock`, seed
  `0x5c7082c8…681abe7a`, in the record). No HTTP 429 / transient RPC error (no list reads Arc). Free space dropped
  121 → 112 GiB over the window, not from the run directories (each 2.7 GB of APFS clones, deleted). Total 6 h 20 min
  (03:47–10:08 UTC). Record: `docs/portal9/audit/mutation/vesting-vault/RESULTS_EXECUTOR_DEPLOYGATES.md` (the runner's
  own `write_summary` over the five results files; the header names the five run directories) and its README row. No
  new test, so no audit-index or change-log row. With (ad), every forge list touched by the vesting-vault work has now
  run in full.
- **Checks:** `make mutate-check` 27 lists, 398 mutants, valid; `make audit-index` (`--strict`) 647 rows, 0 misses;
  `tools/check-reqs --strict` PASS 119 / 119; `make session-log` ok. No test file touched (none to run). Fresh
  contracts-only builds (`forge build --skip test --skip script`, `git archive` of `37d41ef4` and of HEAD, scratch
  out / cache, deleted afterwards): **all 78 `src/` artifacts byte-identical** (init and runtime); Portal 21,234,
  LaneExecutor 17,465, VestingVault 5,460.
- **Left:** the deploy-day items in (ad) stand. `$TMPDIR` holds 3,645 `argus-fills-*` directories (135 not empty) from other
  tooling, dated before this window; not touched.

## 2026-10-13 (ag) — Audit round 2: the contracts and tooling findings fixed per M's triage; the deploy re-proved

- **Branch:** `portal9/vesting-vault`, fast-forwarded to the findings commit `c8def38f` (`portal9/audit-r2` deleted), not
  pushed. Foundry / anvil 1.7.1, Mac Mini 16 GB, Python 3.14.6, node 24.21 for the keeper driver. Commits: `d1722963`
  (R2-T-1, R2-T-9), `3bd6362a` (R2-T-2), `15297222` (R2-T-4, R2-T-7), `45b8eae6` (R2-T-3, R2-T-5, R2-T-6, R2-T-8),
  `1b8ae73f` (R2-C-3), `4efc9024` (records), `1ba39e3f` (mutants), `759996ef` (rehearsal), then this entry. **No `src/`
  change** (byte-identical, below); root `SESSION_LOG.md` untouched; keeper, site, production config untouched; nothing
  broadcast beyond the local anvil; no key used.
- **Step 0:** tree clean; HEAD `c8def38f` after the fast-forward; 111 GiB free; `pgrep -x anvil` empty.
- **Part 1, the Mediums.** R2-T-1: the event scan compares only a vault `Locked` whose depositor is the Portal (none at
  `configured`; at `final` exactly the EURC canary's: token, beneficiary the Safe, amount, interval, count and now
  `firstUnlock`); every other `Locked` is third-party activity, printed and listed in the report (`thirdPartyLocks`),
  never a difference. R2-T-2: `CanaryPortal9Status`'s `_devLockOf` reads the vault's `Locked` logs in the launch block
  (the hook's `launchBlock`, `vm.eth_getLogs`) and takes the one the Portal deposited, with the canary's schedule from the
  launch (`lockedAt` = the hook's `launchedAt`); two Portal-deposited locks refuse; other locks of the token for the Safe
  are counted (`PORTAL9_CANARY_OTHER_LOCKS`). Tests: eventscan 45 → 59 (the stranger's 1-wei lock, the stranger's lock of
  the canary token for the Safe, a differing Portal lock, each at both stages; the audit's proof shape now exits 0);
  `test/deploy/CanaryDevLock.t.sol` 8 (the proof shape on the real vault, a same-block forgery, 205 planted locks, two
  Portal locks, schedule and lockedAt, emitter / removed / topic0 / topics, token / beneficiary). Mutants each alone:
  `py-mutants/eventscan-r2.json` R2E1–R2E10 10 / 10, `mutants/canary-devlock.json` CD1–CD12 12 / 12 KILLED.
- **Part 2, the Lows.** R2-T-3: `tools/portal9-deploy prewire` (the predictions recomputed, then `CheckPortal9PreWire`,
  plain build: every line address = this build's re-prediction, with code; the vault's DEPLOY-16 code hash and sweeper),
  run by `portal9-broadcast stage-b` and the rehearsal's stage B; stage B's own vault check (code, `sweeper()`, its
  runtime but for the CBOR tail) before `wire`; every canary step through the broadcaster recomputes the predictions.
  R2-T-4: loopback = an IP literal in 127.0.0.0/8 or ::1 only. R2-T-5: every URL in `portal9-deploy`'s error paths and
  in `portal9-broadcast`'s streamed forge output redacted. R2-T-6 (M, decision 1): the approval stays a hash file approved
  by M's commit (procedural; DR-D-34); `tools/portal9-broadcast` in `AUDITED_PATHS`. R2-T-7: `verify_batch` binds every
  target (predicted line / Portal, config quotes, constituents and pinned infrastructure; on chain a BasketFactory basket
  or a launch's escrow), every value 0, every target with code, the canonical MultiSendCallOnly with code hash
  `0xecd5bd14…9939` (read from Arc today); **the choice: `verify` refuses without `--rpc-url`** (DR-D-35). R2-T-8: a
  `_standIns` config skips DEPLOY-15 / DEPLOY-12 only when `REHEARSAL_RPC` is `http://127.0.0.1:<port>`, that node is
  anvil, and its `blockhash(block.number − 1)` (an `eth_call` probe) equals the fork's (DR-D-36). R2-T-9: endpoint head
  ≥ `--to-block`, per-chunk cross-check (strict subset refused), empty-chunk re-read, `firstUnlock` against the block.
  R2-C-3: `releasedTotal` across partial releases; `ArgusV6VestingVaultAdversarialInvariantTest` (plain, 1%
  fee-on-transfer, freezable tokens). R2-C-1 (M, decision 3), R2-C-4, R2-C-5: accepted, register DR-C-91…93, spec R-VV-6
  note (no `src/` change; C-5's NatSpec is `src/`, unchanged). R2-T-10: the scan's non-list answer exits 2; the stale
  statements corrected (V5.md, TOOLING_D1.md, the runbook's J-R2-SC and §4, the change log's VV-4 and check 14 / 15, the
  register, the rehearsal header, the eventscan README); the other notes accepted (DR-D-37).
- **R2-C-2: STOPPED (a `src/` change).** The C10 method on the pinned fork over two-hop Universal Router routes through the
  Portal 9 pool and Arc's USDC/EURC v4 pool, both token orderings, limits 450k–1.2M. Worst **169,752** (Portal 9 pool
  FIRST, a sell token → EURC → USDC, token = currency1, at 450k; 169,423 as currency0); Portal 9 pool LAST (a buy USDC →
  EURC → token): 146,644; the single-hop worst stays 155,214. 187,000 covers 169,752 by **10.2%**, below the 20% rule (≥
  203,703 → 204,000). Not built; the measurement is `docs/portal9/audit/round2/R2-C-2_multihop_tail_measurement.patch`;
  register DR-C-94 (OPEN, M).
- **Part 3, records (`4efc9024`):** the findings file's Disposition column and closing note; change log rows R2-T-1…10,
  R2-C-1…5 and its (ag) entry; register DR-C-91…94, DR-D-32…37, counts 211 / 133; test index §19 (46 rows; 693 in all).
- **Part 4, mutation (each mutant alone; one forge list at a time, `--jobs 1`):** new forge lists
  `deploygates-r2-rehearsal` RG1–RG10 10 / 10, `deploygates-r2-standins` SI1–SI2 2 / 2, `prewire-check` PW1–PW5 5 / 5,
  `prewire-stageb` VB1–VB3 3 / 3 (VB3 killed by a new case: the same vault runtime with another CBOR tail passes stage B's
  guard and fails the exact pre-wire hash), with `canary-devlock` 12 / 12 above. No existing `deploygates*` mutant sits in
  a function this window changed (`_requireProductionRun` / `_requireApprovedConfig` / `DeployPortal9Portal.run` have
  none); `deploygates-predictportal` E2 was re-run anyway (its file changed): KILLED. Python: `deploytools-r2` R2D1–R2D22
  22 / 22; then the **full `pymutate` run: 162 generated, 160 KILLED, 2 EQUIVALENT (D13, F21, as listed), 0 survivors**.
  `make mutate-check` 32 lists, 430 mutants; `pymutate --check` 6 lists, 162. **Slip (fixed, tests only):** the first
  `deploygates-r2-standins` baseline was red because `test_DEPLOY12_*` and `test_DEPLOY15_*` both set the process-wide
  `REHEARSAL_RPC` and `mutate.py` runs the file in parallel; only `test_DEPLOY12_*` sets it now (`1ba39e3f`), then 2 / 2.
- **Part 5, the rehearsal (`759996ef`; runbook §9 (ag)):** a fresh anvil 1.7.1 fork of Arc at 23,926,200 (`127.0.0.1:8571`,
  official `ARC_RPC_URL`, chain 5042, auto-impersonate, accounts 0, harness-tracked, PID 72766), `tools/portal9-rehearsal`
  step by step at `1ba39e3f` with `FOUNDRY_SKIP` (every `test/` directory but `test/rehearsal`, as a JSON array) and the
  keeper's driver from a `git archive` of `portal9/keeper-followup` `b99a2b04` in the scratchpad (its 17 pinned packages by
  `npm ci`; `REHEARSAL_KEEPER_ROOT` there; `~/argus/p9-keeper` not used). 15:54–16:05 UTC, no step resumed, no fix needed:
  stage A 17 / 38,214,353 gas; prewire 36 / 0; stage B 9 / 5,382,528 (to the gas); nonces 1–3; `CheckPortal9` and `check
  --safe-nonce 3` 264 / 0 and 26 / 0; scan configured 53 logs CLEAN; 9 canaries (11.21–11.75M gas), the EURC dev lock
  (lock id 1, 9,419,964.55 tokens) found from the launch block's logs; fund 13; 8 × 33 trades. **REHEARSAL-ONLY `plant`:**
  a stranger locks 1 wei of WETH for itself and 1 raw unit of the EURC canary token for the Safe (`lockCount` 3,
  `lockCountOf(Safe)` 2); `CanaryPortal9Status` still finds lock id 1 (`PORTAL9_CANARY_OTHER_LOCKS EURC 1`); converged 9 / 9
  after 50 blocks; 12.7 the keeper's driver: 9 / 9 launches, 30 passes, 0 refusals, 80 sends all proved, 17,574,159 gas;
  claims nonce 14 (nothing left); dry-runs 9 / 9; `check --safe-nonce 14` 264 / 0 and 26 / 0; scan final 23,926,209–
  23,926,994, 194 logs (3 `Locked`: the dev lock compared, the two planted ones third-party), 0 unknown, **CLEAN**, and
  CLEAN again with the endpoint given twice (cross-checked); unpause, nonce 15. 313 logged sends + the keeper's 80, 15
  Safe executions, 0 failures. Committed: the log section and §9 (ag). Restored (timing only): the anvil config, the 10
  timing-dependent canary bundles with their sidecars (the claims bundle regenerated identical), the keeper fixture
  (blocks shifted by the planted transactions, random action ids; same launches and duty evidence). The Safe state and the
  keeper sqlite moved to the scratchpad. anvil stopped; `pgrep -x anvil` then empty, so `~/.foundry/anvil/tmp` (3.4 GB, 17
  entries) was removed.
- **Final run** (one forge command at a time; fork files `--threads 1`; each `test/ia` and `test/deploy` file alone; the
  heavy files alone, nothing else running):

  | Group / file | Result | Note |
  |---|---|---|
  | p1a, p1b, p1c, p1d (non-fork) | 99, 58, 44, 69 | ≤ 2.4 GB; fork files 15, 8, 8, 9 |
  | p2a, p2b, p3 (non-fork) | 42, 91, 40 | fork files p2b 8, p3 2 |
  | p4a, p4b, p4c | 41, 0 + fork 48, 9 | p4a fork 8 |
  | p8diff, fullline, integration, vault (non-fork) | 18, 50, 28, **43** | vault +2 (R2-C-3); fork files 11, 20, 3 |
  | `test/ia`, 17 files (heavy aside) | 45 / 45 | ≤ 2.37 GB |
  | `test/deploy`, 7 files (heavy aside) | **50 / 50** | +12: CanaryDevLock 8, RehearsalGuard 4; ToolingD1GateFork 13 / 13 on the retry (below) |
  | **heavy** `deploy/fork/ArgusV6DeployScripts.t.sol` (alone) | **9 / 9** | +1 (the pre-wire test); max RSS 6.66 GB, peak footprint 2.38 GB, 221 s |
  | **heavy** `ia/IA3DeployChecks.t.sol` (alone) | **59 / 59** | max RSS 6.96 GB, peak footprint 2.59 GB, 287 s |
  | tooling (`make pytests`) + audit-log | deploy-config **235**, eventscan **59**, replay 6, check-reqs 13; audit-log 11 | deploy-config was 221 |

  Forge: 632 non-fork group tests + 140 fork-file tests + 45 + 50 + 68 = **935 passed, 0 failed**. ToolingD1GateFork's
  first run in the series failed `test_I6_gateAcceptsBothCanonicalSetups` ("the Safe's creation receipt could not be
  read", after its own 60 s wait and retry, right after the Safe fork suites' burst of reads: the (ad) Part E transient);
  re-run alone after > 60 s: 13 / 13. The same happened once earlier in the window (re-run: pass). Batch 1's first pass
  did not print the fork files' counts (a summary-regex slip), so every batch-1 fork file was re-run alone and its count
  read from its own log.
- **Checks:** `tools/check-reqs --strict` PASS 119 / 119; `make audit-index` (`--strict`) 693 rows, 0 misses; `make
  mutate-check` 32 lists, 430 mutants, valid; `pymutate --check` 6 lists, 162, valid; `make session-log` ok. Fresh
  contracts-only builds (`forge build --skip test --skip script`, `git archive` of `59143672` and of HEAD, scratch out /
  cache, deleted afterwards): **all 78 `src/` artifacts byte-identical** (init and runtime); Portal 21,234, LaunchMath
  13,041, VestingVault 5,460, LaneExecutor 17,465. Free space 111 GiB at the start, 114 GiB at the end.
- **Left for M:** R2-C-2 (DR-C-94: raise the reserve to ≥ 204,000, a redeploy, or narrow I-16 to single-hop and
  Portal-9-last routes); the deploy-day items of (ad) stand (production predictions / bundles / anchors, DEPLOY-15's
  approval, the USDC canary buy at 12.5). The `tools/portal9-deploy` audit binding now includes `tools/portal9-broadcast`:
  `$AUDIT` must be a commit at or after `45b8eae6`.

## 2026-10-13 (ah) — R2-C-2: the bond-read reserve 204,000 (M's ruling, option A), proved and carried through

- **Branch:** `portal9/vesting-vault` from `51c8f6f3`, not pushed. Foundry / anvil 1.7.1 (`4072e487`), Mac Mini 16 GB
  (`hw.memsize` 17,179,869,184), Python 3.14.6, node 24.21 for the keeper driver. Commits: `b41aa913` **the one `src/`
  change** (reserve 204,000), `7aad7604` two-hop regression tests / C10 re-measured, `47d9c98a` mutants, `7735dfd6` local
  artifacts, `80ea5128` rehearsal, `cb8dd67b` records, then this entry. Root `SESSION_LOG.md` untouched; keeper, site,
  `ark-web/`, production config untouched; nothing broadcast beyond the local anvil; no key used; `~/argus/p9-keeper` and
  `~/argus/p9-site` not touched (other branches read through git refs only).
- **M's ruling (2026-10-13, final):** R2-C-2 option A. `BOND_READ_RESERVE` 187,000 → 204,000 (169,752 × 1.2 = 203,703,
  rounded up to the thousand). I-16's guarantee (the reserve covers the tail after the hook by ≥ 20%) covers single-hop and
  two-hop Universal Router routes through a Portal 9 pool, the pool first or last, both token orderings; three or more hops
  are an accepted limit (a revert of that swap, no loss of funds). DR-C-94 decided.
- **Step 0:** `hw.memsize` 17,179,869,184; forge 1.7.1; 114 GiB free; `pgrep -x anvil` empty; tree clean at `51c8f6f3`.
  Hits for 187,000 / 787,000 / 525,000 / 522,500 / 186,257 / `PORTAL9_BOND_READ_HEADROOM` (all spellings; `ark-web`'s
  `1_787_000…` timestamps, a contracts-ark spike and a p8diff fixture are false positives): `src/ArgusV6TaxHook.sol`
  102–103; `BondLatchGasSweep.t.sol` 64–65, 396; spec v2.30 (19 lines), v2.29 / v2.28 (the frozen predecessors); register
  (15), tree (2), DELTA_D1 (7), POTATO_HANDOFF (3), REQUIREMENTS 164, runbook 810, change log (6), test index (2), the
  findings file (7), the measurement patch, the 2026-10-07 basket-cap report, this log's earlier entries. Corrected where
  they state today's value (below); the frozen spec versions, the basket-cap report, the patch and earlier log entries are
  history and stay. **Other branches (read-only, for the follow-up window):** `origin/portal9/keeper-followup` `9f4a20c0`:
  `docs/portal9/audit/round2/KEEPER_SITE_FINDINGS.md:479,480,517`, `keeper/docs/FOLLOWUP_2026-10-12.md:88` (and `:85`'s
  186,000 history). `origin/portal9/site-spec` `420759d7`: `docs/portal9/site/SITE_SPEC_FOR_POTATO.md:32,39,40,41,245,247,
  252,253,744,769,820,845` and `docs/portal9/site/SESSION_LOG_SITE.md:10,11` (the site's own: the headroom 787,000 →
  **804,000**, the threshold ~525,000 → **~542,500**, the 187,000 references, the multi-hop route rule); its copies of the
  shared docs (spec v2.30 :582,597,642,664,683,816,2454,2732,2801,2963,2968,2969, register :675,678,735, DELTA_D1
  :60,61,175,177, REQUIREMENTS :164, change log :425,426, `BondLatchGasSweep.t.sol:247`) predate (ac) and take this
  branch's text on merge.
- **Part 1 (`b41aa913`):** the constant and its NatSpec only (the `src/` diff is 4 + / 2 − lines in
  `ArgusV6TaxHook.sol`). Contracts-only builds (scratch, `git archive`): runtime sizes unchanged (TaxHook 15,429,
  HookFactory 18,354, Portal 21,234, PartsFactory 22,930, LaunchMath 13,041, VestingVault 5,460); of the 78 `src/`
  artifacts only `ArgusV6TaxHook` and `ArgusV6HookFactory` differ (init and runtime), as at `3339d39f`. The build also
  compiles 13 non-`src/` helpers that differ: `ArgusV6TaxHookNoRef`, `ArgusV6TaxHookNoCheckpoint` (`test/p1c/P1cHarness.sol`)
  and `P8DiffSurchargeProbe` inherit the hook (code), the other 10 (`script/HookSaltMiner.sol`, test bases) only in their
  CBOR metadata hash (they import the hook's source). The test mirror 187,000 → 204,000 (`tailCost` green, worst 155,214).
- **Part 2 (`7aad7604`; fork, pinned block, `--threads 1`):** `BondLatchGasSweep`'s helpers moved into an abstract
  `BondTailFixture`; `BondReadReserveView` (inherits the hook, never deployed: its runtime etched, a pure getter) gives the
  tests `BOND_READ_RESERVE` from the contract; `tailCost` / `tailLayouts` check the pin 204,000 against it.
  `test/fullline/fork/BondReadMultiHop.t.sol`: the R2-C-2 patch as 4 regressions (Portal 9 pool first / last × both
  orderings; limits 450k, 500k, 550k, 600k, 700k, 800k, 1M, 1.2M; every limit must read; margin ≥ 20% against the contract's
  reserve) and one three-hop measurement (logged, not asserted). **At 204,000:** two-hop worst **169,752** (P9 first,
  token = currency1, 450k; margin **20.17%**), 169,423 (currency0, 20.41%); P9 last 146,644 / 146,351 (39.1% / 39.4%).
  **C10 re-run:** 48 measurements (24 layouts × 2 orderings), 154,884 / 155,214 in every layout, unchanged; worst 155,214 ×
  1.2 = 186,257 ≤ 204,000 (margin 31.4%). **Three-hop** (token → EURC → USDC → ARGUS on Arc's USDC/ARGUS v4 pool, fee
  9,850, spacing 99; P9 first, currency1): worst **223,732** at 500k (450k: no swap completes behind a read even with a
  300k keep), 19,732 above the reserve; 1M / 1.2M: 195,387 / 189,381. **Skip threshold:** `urEurcBuy` / `urEurcSell`
  (every limit from the lowest passing one to 700,000 on the 2,500 grid; first limit that refreshes and latches):
  **542,500 buy and sell** (was 525,000 / 525,000; lowest passing 268,041 / 283,275, unchanged); `registryKeepsEverything`
  now starts there. **Headroom** = `BOND_READ_GAS` (600,000, `src/ArgusV6TaxHook.sol:96`) + `BOND_READ_RESERVE` =
  **804,000**, from the constants. HTTP 429 once (layouts 20–23): 60 s, one retry, passed.
- **Part 3 (`47d9c98a`; each list alone, `--jobs 1`, `FOUNDRY_THREADS=1` for the two fork lists):** new list
  `bondreserve` (test set `BondReadMultiHop`): BR1 the reserve at 187,000, BR2 at 203,000 (my reading of "drops the
  margin check's two-hop case": the largest thousand that fails only the two-hop margin, still above every single-hop
  one) — **both KILLED alone**, each by the two Portal-9-first tests. The taxhook list and every list whose test set
  covers the bond-read gas path (a test file exercising `_sharedBondPrice`): hook 3 / 3, quoteregistry 20 / 20, token 3 / 3,
  feemath 16 / 16 + F6, F15, F19 equivalent (as listed), basket 16 / 16, zap 16 / 16, devlock 16 / 16, portal 26 / 26.
  **121 mutants: 118 KILLED, 3 EQUIVALENT, 0 survivors** (no new test). 17:53–20:26 UTC; max RSS ≤ 5.10 GB (portal);
  record `docs/portal9/audit/mutation/vesting-vault/RESULTS_BOND_RESERVE.md`; run directories deleted after copying
  their logs to the window's scratchpad.
- **Part 4 (`7735dfd6`):** a fresh anvil fork (as Part 5's), `tools/portal9-rehearsal` node … canary (predict, bundle,
  canarybundle; hook salts re-mined), then `verify_batch.py anchors` (the run's anvil config with the Safe's on-chain
  owners 0xa11ce / 0xb0b01, threshold 2, as `test_verify_batch`'s fixture; `--rpc-url` the local node). **Predicted:
  HookFactory `0xDcf6C08e8ce3524fC3509234d7881Fc3DEA0C6d9` → `0xc20d79601Cd03cE00d5e09EF01C1B1FD44915066`**; the other 16
  and the Portal unchanged. Changed files (sha256 old → new, first 12): predicted `ca522bf4f680` → `f8e1943c6c64`; canary
  bundles .json / .md: USDC `775f5d8f7b62` → `45a98301db59` / `1ed2129fe04a` → `c310ee71db01`, EURC `4ccb41bd114d` →
  `56858a19be94` / `0f9257a5196d` → `891911e3086c`, cirBTC `1d06f0a5cf86` → `bdeb4fb32ad9` / `ddf4f21206a4` → `cf264852403f`,
  XAUM `c0a3012112e3` → `8f6a661196bb` / `bba90bd9001a` → `3a89615a97ce`, WETH `a502b3b2fd2f` → `6e48616051ca` /
  `1240e2692551` → `f347ff2cba79`, ARGUS `d5bd8d575445` → `6271e50e33f9` / `5840800e0427` → `ae87070892d2`, GBPA
  `fabd034c5c72` → `0c0e278cb428` / `9cf59631e2e3` → `5e9fa3945703`, bUSDC-EURC `390eaa6b04ab` → `4947e9e3286d` /
  `a8988f8cd134` → `bf34209ea1ae`, bUSDC-ARGUS `5dba73744c87` → `a59b875ae9fb` / `ed25c43ebebf` → `22d1478d8e3f`, fund
  `356f29b0128f` → `5d10ebeba405` / `b80af5a02000` → `a0fb60542170`; `portal9-safe-tx-anchors-canary.anvil.json`
  `cc810a6d0d22` → `c43e7694f1d2`. Byte-identical: bundles 1–2, the claims bundle, `portal9-safe-tx-anchors.anvil.json`.
  The run's log section is in the scratchpad (the anvil config and log restored); the production placeholders stand.
  deploy-config 235 / 235 (`test_verify_batch` 16 / 16).
- **Part 5 (`80ea5128`; runbook §9 (ah)):** fresh anvil 1.7.1 fork of Arc at 23,926,200 (`127.0.0.1:8571`, official
  `ARC_RPC_URL`, chain 5042, auto-impersonate, accounts 0, harness-tracked), `tools/portal9-rehearsal` step by step at
  `7735dfd6`, `FOUNDRY_SKIP` (every `test/` directory but `test/rehearsal`), the keeper's driver from a `git archive` of
  `portal9/keeper-followup` `9f4a20c0` in the scratchpad (`npm ci`, node 24.21). 20:53–21:07 UTC, no step resumed, no fix
  needed: predictions and bundles 1–2 byte-identical to `7735dfd6`; stage A 17 / 38,214,365 gas (+12 vs (ag): the
  HookFactory's bytes), prewire 36 / 0, stage B 9 / 5,382,528; nonces 1–3; `CheckPortal9` and check3 264 / 0, 26 / 0;
  scan configured 23,926,209–23,926,246, 53 logs CLEAN; 9 canaries (11.21–11.75M gas), EURC dev lock id 1
  (9,418,116.36 tokens); fund 13; 8 × 33 trades; **planted locks** (`lockCount` 3, `lockCountOf(Safe)` 2,
  `PORTAL9_CANARY_OTHER_LOCKS EURC 1`); converged 9 / 9 after 50 blocks; **12.7 the keeper's driver: 9 / 9 launches, 30
  passes, 0 refusals, 80 sends all proved (status 1), 17,551,640 gas** (`crankBuy` 9 / 3,555,048, `crankLiquidity` 9 /
  5,906,223, `pushTreasury` 9, `claimDividendsFor` 10, `claimCreatorLeg` 9, `distribute` 9, `redeem` 9, `withdraw` 16);
  claims nonce 14 (nothing left); dry-runs 9 / 9; check14 264 / 0, 26 / 0; scan final 23,926,209–23,926,994, 194 logs
  (3 `Locked`), CLEAN, and CLEAN cross-checked; unpause, nonce 15. 313 logged sends + 80, all status 1; 15 Safe
  executions. Restored: the anvil config, the canary bundles (timing only: deadlines and amounts; the hook salts equal
  `7735dfd6`'s), the keeper fixture (blocks, action ids, finish time only); Safe state and sqlite to the scratchpad.
  anvil stopped, `pgrep -x anvil` empty, `~/.foundry/anvil/tmp` (795 MB, 1 entry) removed: 116 → 117 GiB free.
- **Part 6 (`cb8dd67b`):** register DR-C-94 decided, DR-C-90 superseded value, DR-C-54 / DR-C-63 thresholds, counts M 171 /
  OPEN 1; spec v2.30 §0.22 A / D (C10), I-15, I-16, R-MCAP-7, the headroom line, §0.21's note, the I7 row, §15's new
  "routes of three or more hops"; change log R2-C-2 → Fixed-pending-verify with the commits, entry (ah); the findings
  file's disposition; test index §20 (5 rows) and §17 / I14 notes; DELTA_D1, REQUIREMENTS R-MCAP-7, POTATO_HANDOFF, V5.md.
  The tree lacked (ag)'s ten register entries (DR-C-91…94, DR-D-32…37): added, recounted 211.
- **Final run** (one forge command at a time; non-fork files of a group together with `--no-match-path 'test/*/fork/*'`,
  each fork file alone `--threads 1`; each `test/ia` and `test/deploy` file alone; the heavy files alone, last):

  | Group / file | Result | Note |
  |---|---|---|
  | p1a, p1b, p1c, p1d | 84 + 15, 50 + 8, 36 + 8, 60 + 9 | non-fork + fork; (ag)'s group figures counted the fork files twice (its glob matched them) |
  | p2a, p2b, p3 | 42, 83 + 8, 38 + 2 | |
  | p4a, p4b, p4c | 33 + 8, 0 + 40 + 8, 9 | |
  | p8diff, fullline, integration, vault | 7 + 11, **30 + 4 + 16 + 5**, 25 + 3, 43 | fullline: `BondLatchGasSweep` 16, `BondReadMultiHop` 5 (new) |
  | `test/ia`, 17 files (heavy aside) | 45 / 45 | ≤ 3.69 GB (`IAVAFork`) |
  | `test/deploy`, 7 files (heavy aside) | 50 / 50 | `ToolingD1GateFork` 13 / 13 first try |
  | **heavy** `deploy/fork/ArgusV6DeployScripts.t.sol` (alone) | **9 / 9** | max RSS 6.49 GB, peak footprint 2.37 GB, 235 s |
  | **heavy** `ia/IA3DeployChecks.t.sol` (alone) | **59 / 59** | max RSS 6.74 GB, peak footprint 2.60 GB, 284 s |
  | tooling (`make pytests`) + audit-log | deploy-config 235, eventscan 59, replay 6, check-reqs 13; audit-log 11 | |

  Forge: **848 passed, 0 failed, 0 skipped** (57 runs; (ag)'s 843 + the 5 new). No HTTP 429 in the final run.
- **Checks:** `tools/check-reqs --strict` PASS; `make audit-index` (`--strict`) 698 rows, 0 misses; `make mutate-check` 33
  lists, 432 mutants, valid; `pymutate --check` 6 lists, 162, valid; `make session-log` ok. Fresh contracts-only builds
  (`git archive` of `51c8f6f3` and of HEAD `cb8dd67b`, scratch out / cache, deleted after): the `src/` diff is exactly
  the constant and its NatSpec; of 78 `src/` artifacts only `ArgusV6TaxHook` and `ArgusV6HookFactory` differ (Part 1's
  two); size tables identical. Free space 114 GiB at the start, 115 GiB at the end.
- **Slips (reported):** `forge lint` on the two test files rewrote their artifacts in `out/` without bytecode, so the next
  `forge test` found no tests: `out/` and `cache/` (gitignored, 1.1 GB) deleted and rebuilt; the first check3 ran without
  `PORTAL9_CONFIG` (read-only; refused for want of `AUDIT` on the production config), re-run on the anvil config; several
  `tail -F | grep` waits overran (the tail lingered after grep matched; `|` in a basic-regex pattern) until the waiter
  killed its tail by PID; a scratch `rm -rf` with an unguarded variable was refused by the safety check and re-issued
  with literal paths. `check-reqs` read "DR-C-94" in the new test's NatSpec as an R-ID: reworded (comments only).
- **For the follow-up window (keeper, site-spec):** the headroom `PORTAL9_BOND_READ_HEADROOM` = **804,000**; the read
  threshold ~**542,500** buy and sell; the reserve 204,000 at `b41aa913:contracts-portal9/src/ArgusV6TaxHook.sol:105`;
  multi-hop: two hops are covered, three or more are not (spec §15): a site route of 3+ hops through a Portal 9 pool can
  revert at the node estimate + headroom (measured three-hop tail 223,732), so the site sends at most two hops or adds
  the extra gas. The hits are listed under Step 0. The production deploy-day items of (ad) stand.

## 2026-10-13 (ai) — Re-audit: RA-C-1 measured on every first-party path and STOPPED; the tooling findings fixed; the deploy re-proved

- **Branch:** `portal9/vesting-vault`, fast-forwarded to the re-audit commit `41aa81a6` (`portal9/reaudit-contracts`
  deleted), not pushed. Foundry / anvil 1.7.1, Mac Mini 16 GB, Python 3.14.6, node 24.21 (Homebrew `node@24`; the
  default node 26 is refused by the keeper's `engines`).
- **Commits:**
  - `8de7c67a`: RA-C-1 measured, STOP;
  - `618640bb`: the tooling fixes;
  - `e72d721f`: mutation;
  - `659b60ca`: the rehearsal and the runbook;
  - `f7ec896a`: records;
  - then this entry.
- **No `src/` change:** the `src/` tree is `098b0079` at `e8faa2af` and at HEAD.
- **Untouched:** the root `SESSION_LOG.md`, `keeper/`, `ark-web/` and the production config. Nothing was broadcast
  beyond the local anvil, and no key was used. `~/argus/p9-keeper` and `p9-site` were not touched (other branches read
  through git refs only).
- **M's rulings (2026-10-13, final):**
  - 1: RA-C-1 option A: the reserve over every first-party path and Universal Router routes up to three hops, by the
    20% rule, with the three stop conditions.
  - 2: RA-T-1 accepted (NatSpec and docs corrected; register entry).
  - 3: RA-T-7 and RA-T-8 accepted (docs); every other RA finding fixed.
- **Step 0:** tree clean; HEAD `41aa81a6` after the fast-forward; 114 GiB free. `pgrep -x anvil`: one, the other
  window's 8-second test anvil (chain 31337, random port).
  - **Hits for 204,000 / 804,000 / 542,500** (all spellings), on this branch:
    - `src/ArgusV6TaxHook.sol:104-105`;
    - `BondLatchGasSweep.t.sol` 75, 76, 341, 491, 492, 501 and `BondReadMultiHop.t.sol` 8, 18;
    - spec v2.30 (13 lines), the register (14), the tree (4), DELTA_D1 (4), POTATO_HANDOFF (5), REQUIREMENTS 164,
      V5.md 316, this log (15), the change log (9), the test index (6);
    - `mutation/vesting-vault/README.md`, `RESULTS_BOND_RESERVE.md`, `CONTRACTS_TOOLING_FINDINGS.md` (7),
      `REAUDIT_CONTRACTS_TOOLING.md` (13), the runbook (5), the rehearsal log (2), `tools/mutate/mutants/bondreserve.json`
      (3);
    - false positives: `p8_ledger_tapes.json`, `launch-verify-usdc-canary.json` (bytecode).
  - **No correction was needed:** the reserve did not change (STOP), so every statement of 204,000 / 804,000 / ~542,500
    still holds. RA-C-1's facts were added where I-16's coverage is stated (spec, register).
- **Part 1, RA-C-1 (pinned fork 23,926,200, `--threads 1`, `isolate`): STOP 1.**
  - **Which paths read:** only public-class swaps (`_class`). The Portal's seed and opening buy, the executor, the escrow
    and the FeeRouter never read. So the measured paths are the Zap and Universal Router routes.
  - **Method:**
    - The committed keep-bisection measured: the Zap sell, 1 leg 450,160, 3 legs 650,368; UR three hops 223,720.
    - It under-measures the Zap twice over:
      - a registry that burns its stipend and *fails* rolls back every EIP-2929 warm-up of the read (the legs then pay
        cold), which the returning probe does not see: the 3-leg sell needs 838,824 by the keep metric in fail mode;
      - at the Zap's limits the stipend is capped at `BOND_READ_GAS`, so the hook holds more than the reserve.
    - So the measurement bisects the reserve itself, per limit, until the call completes against a registry that uses
      everything (fail and real-read modes). On UR it agrees with the committed method: 147,052 vs 155,214 single-hop.
  - **Worst per class** (layout 0 unless stated; token = currency1; the limit is where the worst falls):

    | Path class | Worst needed |
    |---|---|
    | Zap sell → USDC, 3 real Arc legs [EURC, WETH, ARGUS] | **841,554** (fail mode, 1,250,000; estimate 1,245,155; real read 830,492) |
    | Zap sell → USDC, 1 leg | 442,841 |
    | Zap sell → constituents | 236,029 |
    | Zap buy, 3 legs | 198,995 |
    | UR 3 hops, P9 first | 213,906 |
    | UR 2 hops | 160,038 |
    | UR 1 hop | 147,052 |
    | UR basket routes | 129,257 |

    Layouts 1 and 2 of the [WETH, XAUM, ARGUS] sell equal layout 0 per ordering; the two orderings are 3,161 apart.
  - **Computed:** ceil(841,554 × 1.2) → **1,010,000 > 350,000: STOP**, no `src/` change.
  - **The other stop conditions do not hold at 1,010,000:**
    - keeper `86d03f21`'s sends at `KEEPER_MAX_GAS` 3,000,000: cranks complete without reading; `refreshBond` passes
      600,000 and reads;
    - the worst sell completes at all 71 limits from its estimate to 3M against a burning registry (at 204,000: 40 of
      71 fail, 1.25M–2.225M);
    - launches complete at 1.0–2.5 × their estimates (11.55M–11.82M) and never read.
  - **Records:** `audit/round2/RA-C-1_first_party_tail_measurement.md` and its measure-only `.patch` (not in the tree,
    as (ag)'s R2-C-2 patch). DR-C-95 is OPEN for M. RA-T-4 (the two-hop layout spread) is open with it.
- **Part 3 (`618640bb`):**
  - **RA-T-2:** `verify_batch` binds every argument.
    - configure, baskets and claims are re-derived byte for byte (claims: `predictEscrow` on chain).
    - A canary's sequence is rebuilt from its own amounts, and every `LaunchParams` field is exact, except the
      timing-dependent ones, which sit in stated sets: seed ≤ 2 × the live seed, the dev-lock canary's opening buy
      ≤ 1.5 × $50, `minTokensOut` > 0, deadline ≤ now + 7 days. The hook salt is the first one mined.
    - The fund bundle: exact tokens, order and recipient; amounts ≤ 1.5 × the live need. The amounts are
      price-dependent, so they are bounded, not re-derived.
    - The re-audit's attack is refused at `anchors` and at `verify`.
  - **RA-T-3:** a loopback RPC only for a `_standIns` config, in every tool.
  - **RA-T-5:** a test and a mutant for each gap. The `script/` call sites were split to test them without a node
    (`_beforeBroadcast`, `_runPreWire`, `_localRehearsalProblem`, `_blockLogs`, virtual `_rpcAt` / `_requireReady` /
    `_preWire`). The vault invariant measures `releaseMany`'s deltas, and a fixed run proves the freezable and
    fee-token paths.
  - **RA-T-6:** IPv6 redaction. **RA-T-9:** the eventscan is audit-bound. **RA-T-10:** decode with replacement.
  - **RA-T-11:** `prewire --safe-nonce` (default 0; stage-b passes its own). Stage B itself still expects 0 (IA-F3b).
  - **RA-T-1:** the NatSpec, the refusal message and the docs now say the tie proves the same chain.
- **Part 4 (`e72d721f`; each mutant alone, `--jobs 1`):**
  - **forge, 49 / 49 KILLED.**
    - New: `ra-t5-*` (16).
    - Re-run because Part 3 changed their functions: `canary-devlock` 12, `deploygates-r2-rehearsal` 10,
      `deploygates-r2-standins` 2, `prewire-check` 5, `deploygates-predictportal` E2, `deploygates` G14 / G20 / G37.
    - Max RSS 7.21 GB.
  - **Python:** new `deploytools-ra` (54) and `eventscan-ra` (2).
    - The full `pymutate` run (218, ~3 h beside the forge runs): 206 KILLED, 2 EQUIVALENT (D13, F21), 6 SURVIVED, 4
      TIMEOUT.
    - The survivors: R2D1–R2D3, because RA-T-3 had made R2-T-4's negative assertions trivial; and RC4, RC19, RC20.
      The timeouts (RL1, RL2, RL4, RL6) were tests that reached a real loopback request under the mutant.
    - All ten were closed by tests (tests only) and re-run alone: 10 / 10 KILLED. **Final: 216 KILLED, 2 EQUIVALENT, 0
      survivors.**
  - **Not re-run:** the hook / gas-path / Zap lists (no `src/` change). The "204,000 back" mutant is moot: 204,000 is
    the reserve.
  - Record: `mutation/vesting-vault/RESULTS_REAUDIT.md`.
- **Part 5:** not applicable. The bytecode did not change, so neither did the predictions, salts or bundles. The
  rehearsal's `predict` / `bundle` came out byte-identical, and the committed anchor sheets and bundles are unchanged.
- **Part 6 (`659b60ca`; runbook §9 (ai)):** a fresh anvil fork at 23,926,200 (`127.0.0.1:8571`, official `ARC_RPC_URL`,
  chain 5042, auto-impersonate, accounts 0, harness-tracked, pid 70119), 04:07–04:18 UTC, no step resumed.
  - **`verify_batch` with the new rules** before each Safe execution: configure (0), baskets (1), the nine canaries and
    the fund (3–12) and claims (13), **13 / 13 PASSED** on the node.
  - Stage A 17 / 38,214,365; prewire 36 / 0; stage B 9 / 5,382,528.
  - `check` at nonces 3 and 14: 264 / 0 and 26 / 0. The configured scan: 53 logs, CLEAN. The final scan: 194 logs, 0
    unknown, CLEAN.
  - The final scan again:
    - with the same URL twice: CLEAN, `crossChecked` 0. Answers are keyed by URL, so the same URL is one endpoint;
      (ah)'s "cross-checked" may have meant that.
    - with two spellings of the node: CLEAN, `crossChecked` 1.
  - The planted locks; converged 9 / 9 after 50 blocks.
  - 12.7, the keeper's driver at `86d03f21`: 9 / 9 launches, 30 passes, 0 refusals, 80 sends proved, 17,573,129 gas.
  - Claims at nonce 14 (nothing left); dry-runs 9 / 9; the unpause at nonce 15.
  - 313 + 80 sends, all status 1; 15 Safe executions.
  - Restored: the anvil config, the timing-dependent canary and fund bundles, the keeper fixture. The Safe state and
    the sqlite moved to the scratchpad.
  - anvil stopped, `pgrep -x anvil` empty, `~/.foundry/anvil/tmp` (794 MB, 1 entry) removed: 111 → 112 GiB.
- **Part 7 (`f7ec896a`):**
  - the register: DR-C-95 (OPEN) and DR-D-38…41, notes on DR-C-94, DR-D-35, DR-D-36; 216 entries / 136 starred; the
    tree recounted;
  - the spec: I-16, §0.22 C10, §15;
  - the change log's rows and its (ai) entry; the re-audit's Disposition column;
  - the test index §21 (32 rows; 730 in all);
  - the runbook (RA-T-2, -3, -8, -9, -11), in `659b60ca`.
- **Final run** (one forge command at a time; the non-fork files of a group together, each fork file alone `--threads
  1`; each `test/ia` and `test/deploy` file alone; the heavy files alone):

  | Group / file | Result | Note |
  |---|---|---|
  | p1a, p1b, p1c, p1d | 84 + 15, 50 + 8, 36 + 8, 60 + 9 | |
  | p2a, p2b, p3 | 42, 83 + 8, 38 + 2 | |
  | p4a, p4b, p4c | 33 + 8, 0 + 40 + 8, 9 | |
  | p8diff, fullline, integration, vault | 7 + 11, 30 + 4 + 16 + 5, 25 + 3, **44** | vault +1 (the adversarial-paths run) |
  | `test/ia`, 17 files (heavy aside) | 45 / 45 | ≤ 2.41 GB |
  | `test/deploy`, 8 files (heavy aside) | **57 / 57** | +7 (StageBPreWireGates 4, RehearsalGuard 1, CanaryDevLock 2). ToolingD1GateFork first 12 / 13 (`test_I6_gateRefusesAnotherSafeOrAnUnknownTransaction`: "the Safe's creation receipt could not be read from the RPC", the known transient); after 60 s, alone: **13 / 13** |
  | **heavy** `ia/IA3DeployChecks.t.sol` | **59 / 59** | max RSS 7.04 GB, peak footprint 2.58 GB, 305 s |
  | **heavy** `deploy/fork/ArgusV6DeployScripts.t.sol` | **9 / 9** | max RSS 6.69 GB, peak footprint 2.40 GB, 231 s |
  | tooling (`make pytests`) | deploy-config **256**, eventscan **61**, replay 6, check-reqs 13 | was 235 / 59 |

  Forge: **856 passed, 0 failed** ((ah)'s 848 + 8 new).
- **Checks:**
  - `tools/check-reqs --strict` PASS;
  - `make audit-index` 730 rows, 0 misses;
  - `make mutate-check` 40 lists, 448 mutants; `pymutate --check` 8 lists, 218;
  - `make session-log` ok;
  - fresh contracts-only builds (`git archive` of `e8faa2af` and of HEAD, scratch out / cache, deleted after): all 78
    `src/` artifacts byte-identical; runtime sizes unchanged (TaxHook 15,429, HookFactory 18,354, Portal 21,234,
    PartsFactory 22,930, LaunchMath 13,041, VestingVault 5,460, Zap 7,886).
  - Free space 114 GiB at the start, 112 GiB at the end.
- **Slips (reported):**
  - A scratch subclass without `isolate` ran the measurements warm (numbers discarded).
  - A fail-mode flag set after `vm.snapshotState` was reverted with the state (caught; the recorded fail-mode runs set
    it before any snapshot).
  - The first reserve bisection ran out of the 2^30 test gas (the code re-scanned per step; fixed).
  - zsh does not word-split `$V` / `$t`: one heavy mutation target was skipped and run on its own; one `verify_batch`
    call was re-issued.
  - The tail-and-grep waiters outlived the tool timeout and went to the background; each was stopped with `pkill`.
  - RM1's list text first claimed only the new check kills it; V-1 / V-2 kill it too (corrected).
- **For M:** RA-C-1 / DR-C-95: (a) a reserve above 350,000 (1,010,000: the read threshold ~1.35–1.4M, the site's
  headroom 1.61M); (b) a narrower coverage (UR up to three hops plus the Zap's constituent sells and buys: 284,000);
  or (c) a design change. Until then 204,000 stands, and the Zap's sells with legs are not covered.
- **For the follow-up window (keeper, site-spec):** the values do not change (204,000 / 804,000 / ~542,500 stand).
  - The hits, unchanged:
    - `origin/portal9/keeper-followup`: `audit/round2/KEEPER_SITE_FINDINGS.md:479,480,518`, `keeper/HANDOFF.md:41`,
      `keeper/docs/FOLLOWUP_2026-10-12.md:88,237,240,241,252`. False positives: `GK-10_LIVE_CENSUS.json:92`,
      `GK-4_FORK_EVIDENCE*.json:143` (logsBloom / bytecode) and 97 lines of `arc-finality-2026-10-06.json`.
    - `origin/portal9/site-spec`: `docs/portal9/site/SESSION_LOG_SITE.md:11,12,27,29,30,31`,
      `docs/portal9/site/SITE_SPEC_FOR_POTATO.md:34,42,43,44,251,256,258,664,757,784,835,860`. Fixtures (false
      positives): `p8_ledger_tapes.json`, `launch-verify-usdc-canary.json`.
  - What is new for the site:
    - The Zap's sells that pay out through constituent legs are not covered at 204,000 (DR-C-95). Against a registry
      that burns its stipend, the three-leg sell completes only from a 2,250,000 gas limit (it failed up to 2,225,000).
    - The headroom rule (estimate + 804,000) does not cover it. Until M decides, send Zap sells with legs at ≥
      2,300,000 gas, or deliver the constituents (needs 236,029).

## 2026-10-14 (aj) — The hand-off window: M's last rulings recorded, the deploy re-proved with the final keeper, the four hand-off documents, the audit tag

- **Branch:** `portal9/vesting-vault` (PR #151), from `6981aef7`; not pushed. Foundry / anvil 1.7.1, Mac Mini 16 GB,
  node 24.21 (Homebrew `node@24`). Read-only refs: keeper `origin/portal9/keeper-followup` `f2c99fbc` (PR #152), site
  spec `origin/portal9/site-spec` `d5ea6a6d` (PR #153).
- **Commits:**
  - site spec (`~/argus/p9-site`, `portal9/site-spec`, the one change outside this worktree): `7c226ee8`;
  - `da133857`: records;
  - `787c1e40`: the rehearsal;
  - `2e350dd8`: the four hand-off documents and the POTATO_HANDOFF pointer;
  - then this entry, tagged `portal9-audit-2026-10-14`.
- **No `src/`, `script/`, `tools/` or test change.** Untouched: the root `SESSION_LOG.md`, `keeper/`, `ark-web/`, the
  production config. Nothing broadcast beyond the local anvil; no key used.
- **M's rulings (2026-10-14, final):**
  - 1: DR-C-95, option D (ruled 2026-10-13): `BOND_READ_RESERVE` stays 204,000; guaranteed by ≥ 20%: UR routes of one
    and two hops through a Portal 9 pool; accepted limits (a revert when the registry uses its whole stipend, never a
    loss of funds): three or more hops and every Zap sell; site rule: every Zap call ≥ 2,300,000 gas, UR routes ≤ 2 hops.
  - 2: Zap buys (198,995) covered at 204,000 without the 20% margin: a thin-margin case; the floor applies to every Zap
    call, buys included.
  - 3: the keeper's `module-gated` alert also goes critical when all sending is stopped: accepted as built (DR-K-15).
  - 4: RA-T-4 closed: the two-hop route needs 160,038 by the direct method (27% at 204,000).
- **Step 0:** tree clean; fetch ok; keeper-followup = `f2c99fbc`, site-spec = `d5ea6a6d`; 113 GiB free; no anvil.
- **Part 1, records (`da133857`; site `7c226ee8`):**
  - the register: DR-C-95 decided (option D; Zap buys a thin-margin case; RA-T-4 closed); DR-K-14 (RA-K-1), DR-K-15
    (ruling 3), DR-K-16 (RA-K-2…5), DR-S-32 (RA-S-1…5), DR-S-33 (the site's Zap floor and route rule); 221 entries /
    139 starred; Who: M 180, B 21, M / B 11, M✓B 5, OPEN 1 (DR-OPS-31), P 2, M✓B / M 1; the tree recounted (209
    decided, 5 superseded / closed, open M 1, Potato 4, dev team 2);
  - spec v2.30 C10 row, I-16 (the final coverage) and §15 (the Zap's swaps accepted; three-hop routes kept);
  - `REAUDIT_CONTRACTS_TOOLING.md` and `AUDIT_CHANGELOG.md`: RA-C-1 accepted, RA-T-4 closed; the change log's (aj)
    entry; a dated note in the test index §21;
  - the site spec (`~/argus/p9-site`, prefix "Site spec:"): the 2,300,000 floor applies to every Zap call, buys
    included, in §0, §1.7, §5, §6.1, §6.2 O3, §6.4, §7 X8 and Appendix B; `PORTAL9_ZAP_SELL_MIN_GAS` renamed
    `PORTAL9_ZAP_MIN_GAS`; `recompute-selectors.mjs` at `KEEPER_REF=f2c99fbc`: 55 checked, 0 wrong, 0 missing; its own
    log entry (s6).
- **Part 2, the rehearsal (`787c1e40`; runbook §9 (final)):** the (ai) procedure on a fresh anvil 1.7.1 fork of Arc at
  23,926,200 (`127.0.0.1:8571`, official `ARC_RPC_URL`, harness-tracked), 05:15–05:26 UTC, no step resumed, no fix.
  - predictions and bundles 1–2 byte-identical (`f8e1943c6c64`); stage A 17 / 38,214,365; prewire 36 / 0; stage B 9 /
    5,382,528;
  - `verify_batch anchors` + `verify` on the node before every Safe execution: 13 / 13 PASSED; the configure, baskets
    and claims SafeTx hashes equal (ai)'s; the claims bundle byte-identical;
  - check3 / check14 264 / 0 and 26 / 0; scan configured 53 logs CLEAN; 9 canaries (11.21–11.75M gas); the EURC dev
    lock id 1, 9418116356338815469488573 raw (as (ai)); fund 13 exact; 8 × 33 trades; planted locks; converged 9 / 9;
  - 12.7, the keeper's driver from a `git archive` of `f2c99fbc` (`npm ci`, 17 packages, in the scratchpad): 9 / 9,
    30 passes, 0 refusals, 80 sends all proved (journal: 80 included), 17,571,947 gas;
  - claims nonce 14 (nothing left); dry-runs 9 / 9; scan final 194 logs CLEAN, `crossChecked` 1 (two spellings of the
    node); unpause, nonce 15; 313 + 80 sends, all status 1; 15 Safe executions;
  - restored the anvil config, the canary and fund bundles (timing only), the keeper fixture; the Safe state and the
    sqlite moved to the scratchpad; anvil stopped; `~/.foundry/anvil/tmp` (795 MB) removed.
- **Part 3, the four hand-off documents (`2e350dd8`)** in `docs/portal9/handoff/`, each section naming its sources:
  `PORTAL9_SCOPE_AND_HANDOFF.md` (89.6 KB), `PORTAL9_VESTING_VAULT.md` (62.6 KB; selectors from the build artifact),
  `OPEN_QUESTIONS_FOR_POTATO.md` (30.7 KB; 21 questions), `PORTAL9_DECISIONS_CHANGELOG.md` (172 KB; 221 / 221 register
  entries, 22 / 22 ledger rows, 16 audit dispositions not in the register). Drafted by four read-only subagents, then
  checked here: the vault selectors and the worked example recomputed independently, the changelog's coverage counted
  by script. `POTATO_HANDOFF.md` gains a "Start here (2026-10-14)" pointer; its old open-items text stays as history.
- **Checks:** `tools/check-reqs --strict` PASS; `make audit-index` 730 rows, 0 misses; `make session-log` ok. No forge
  test run (no `src/` or test change); the only forge commands were the rehearsal's own builds and scripts
  (`FOUNDRY_SKIP`).
- **Free space:** 113 GiB at the start, 113 GiB at the end.
- **Stale texts the writers found (reported, not fixed: docs outside this window's scope):** `docs/portal9/README.md`
  names spec v2.28; `REVIEW_GUIDE.md` cites v2.25 and the placeholder lock vault; runbook §0 says stage A is 16 CREATE2
  deploys (§3, §4, §9: 17); runbook §3 line 223 still refers to Q-28-1 as open; the dev-lock mutant list is 17 in
  `RESULTS.md` / spec §15 but 16 in the change log and `RESULTS_BOND_RESERVE.md`; the deploy config's `.spec` /
  `.status` say v2.18; `POTATO_HANDOFF.md` (0.4) lists items since closed.

## 2026-10-14 (aj-2) — The tagged commit cleaned up (docs only): the stale texts (aj) listed, the PR table, the vault gas report; the tag moved

- **Branch:** `portal9/vesting-vault` (PR #151), from `4b44a5da`; not pushed. Foundry 1.7.1, Mac Mini 16 GB.
- **Commit:** this entry's commit; the local tag `portal9-audit-2026-10-14` (never pushed) deleted from `4b44a5da` and
  re-created, annotated, on it.
- **No `src/`, `script/`, `tools/` or test change; no deploy-config change** (`portal9-deploy-config.json` and the
  `.anvil.json` files untouched). Untouched: the root `SESSION_LOG.md`. No anvil, no broadcast, no key.
- **Stale texts (from (aj)'s list), corrected where they stand; history kept:**
  - `docs/portal9/README.md`: the current spec v2.28 → v2.30 (header from the spec's Status / Supersedes; size 392,780,
    SHA-256 `8db9272a…c7d3` after this commit's §15 edit, `e13d8b3c…9768` before); v2.28 and v2.29 added to the history
    table;
  - `docs/portal9/audit/REVIEW_GUIDE.md`: spec link v2.25 → v2.30 (written against v2.25; §0.21 / §0.22 named); "Spec
    sections are v2.30", the numbering checked unchanged from v2.25 except §6.13 (now `ArgusV6VestingVault`); the
    placeholder lock vault marked superseded (v2.29 §0.21, v2.30 §6.13 / §0.22);
  - `DEPLOY_RUNBOOK.md` §0: stage A "16 CREATE2 deploys" → 17 (16 before V5); §3: the price-read cap ≥ 150,000 is
    enforced on chain (`MIN_PRICE_READ_GAS_CAP`, `src/ArgusV6QuoteRegistry.sol:40`; Q-28-1 closed, spec §13, §0.21 Delta
    D1 I5); the 2026-10-07 interim rule kept as history; the setter range 150,000–500,000;
  - the dev-lock mutant list is 16 (`tools/mutate/mutants/devlock.json`; P23r moved to `portal.json` in V5, `V5.md`):
    spec v2.30 §15, Doc 2 §8.1 and Doc 1 §10.3 say 16 now and 17 only as the first run; `RESULTS.md` gains a dated note
    above its (unchanged) table;
  - Doc 1: one sentence where it describes the deploy config: `.spec` / `.status` are informational and still read v2.18
    (left as they are: the config's sha256 is part of the deploy gate); its own stale-text notes updated.
- **Left as written (dated history):** the spec's §0.22 V4 row and `RESULTS.md`'s table (17, the first run);
  `POTATO_HANDOFF.md` (0.4); `REVIEW_GUIDE.md`'s reading-order table (its "burn + lock" BUY row; Doc 1 §1 says so).
- **PR table (Doc 1 §2.1):** `gh pr view <n> --json number,title,headRefName,baseRefName,state` for 145–153 (signed in;
  all nine open), commit ranges from `git log --oneline origin/<base>..origin/<head>` after a fetch. #145 is
  `portal9/keeper-day1` (base `codex/argus-gk5`, head `b0e5c962`); #146–#151 are the stack 1/6…6/6.
- **Vault gas (Doc 2 §8.2):** `forge test --match-path 'test/vault/*.t.sol' --no-match-path '*fork*' --gas-report` at
  `4b44a5da` (default profile, plain build; harness-tracked, one forge command): 4 suites, 44 passed, 0 failed (192.7 s).
  `ArgusV6VestingVault` (min / avg / median / max, calls): `lock` 12,143 / 149,251 / 152,279 / 308,651, 62,149;
  `release` 1,267 / 12,141 / 1,738 / 131,712, 62,796; `releaseMany` 1,592 / 30,043 / 26,504 / 174,074, 59,940; `sweep`
  3,401 / 17,122 / 16,229 / 120,792, 58,446; deployment 1,235,715. The "no gas snapshot" note replaced; the two
  planted-lock receipts kept as the real-chain data points.
- **Checks:** `tools/check-reqs --strict` PASS; `make audit-index` (`check.py --strict`) 730 rows, 0 misses (at
  `4b44a5da` and at this commit); `make session-log` ok.
- **Free space:** 113 GiB at the start, 113 GiB at the end.

## 2026-10-14 (aj-3) — The hand-off documents' "where things are" text corrected after the tag (docs only)

- **Branch:** `portal9/vesting-vault` (PR #151), from `e1fac943` (= the pushed annotated tag `portal9-audit-2026-10-14`,
  object `eb47c11f`); not pushed. The tag is not moved. Keeper `f2c99fbc` and site spec `7c226ee8` read as pushed
  (`git ls-remote origin`; `gh pr view` heads of #151 / #153: `e1fac943` / `7c226ee8`).
- **Commit:** this entry's commit. Only `docs/portal9/handoff/` (four files) and this log. No `src/`, `script/`,
  `tools/`, test or deploy-config change; no forge build or test; no anvil, no broadcast, no key. Untouched: the root
  `SESSION_LOG.md`.
- **Corrected:** all four documents' opening lines (the tag = `e1fac943`, pushed; written at `2e350dd8`, cleaned at
  `e1fac943`, corrected here; keeper and site spec pushed); Doc 1 §2.1 rows #151 (82 commits, head `e1fac943`) and #153
  (6 commits, head `7c226ee8`) and the "local" note, §2.2 Tag line, §10.2 (the (aj-2) vault gas-report run, 44 / 0),
  §10.3 (spec §15 says 16 of 16; `RESULTS.md` keeps 17 as its first run, with its dated note); the changelog's DR-K-15
  source (session log (aj), ruling 3); Doc 2 §8.2's "size 5,646".
- **Doc 2 §8.2, the gas report's size:** forge v1.7.1 `crates/forge/src/gas_report.rs:96` sets the size to
  `trace.data.len()`, the creation call's data. Read from the existing artifact `out/ArgusV6VestingVault.sol/
  ArgusV6VestingVault.json` (no build): `bytecode.object` 5,614 bytes + the 32-byte `sweeper_` argument = 5,646;
  `deployedBytecode.object` 5,460 (the runtime size used everywhere else). Both stated, with sources.
- **Checks:** `git diff 6981aef7 e1fac943` over `contracts-portal9/src`, `script`, `test` and `tools/` empty;
  `tools/check-reqs --strict` PASS; `make audit-index` 730 rows, 0 misses; `make session-log` ok.
- **Free space:** 113 GiB at the start, 113 GiB at the end.

## 2026-10-15 (ak) — P9 audit final changes started (docs only)

- **Branch:** `portal9/audit-final-changes`, from `cfd928f6` (`portal9/vesting-vault`). The tag
  `portal9-audit-2026-10-14` (`e1fac943`) is not moved.
- **Commit:** this entry's commit. Only `docs/portal9/audit/P9_AUDIT_FINAL_CHANGES.md` (new) and this log. No `src/`,
  `script/`, `tools/`, test or deploy-config change; no build, no broadcast, no key. Untouched: the root `SESSION_LOG.md`.
- **What:** the file every remaining change runs through, from the hand-off to the deploy. Sources: Andrew's review
  round 2 (`R2`, items J1–J9, read from its claude.ai page on 2026-10-15) and M's rulings of 2026-10-15 (as recorded on
  that page, plus "no `src/` changes unless needed"). Rows AF-01…AF-98, each with a status (RULED, PROPOSED, OPEN,
  INPUT, WAITING). D-1 (keeper bond refresh at deploy) is OPEN at M's request.
- **Not done here:** every row. A later code run implements the RULED and CONFIRMED rows (the file's §7).

## 2026-10-16 (ak-2) — P9 audit final changes: scope final (docs only)

- **Branch:** `portal9/audit-final-changes` (from `cfd928f6`). The tag is not moved.
- **Commits:** `R2`'s completed runs folded in (§6; AF-45 closed; AF-17, AF-49 added), then this entry's commit: M's
  2026-10-16 rulings — the scope is final (`R2` as updated 2026-10-15 22:22 UTC is the last input), bond refresh off
  (D-1), every PROPOSED row CONFIRMED as written, deploy inputs come last, the external audit follows the code. Only
  `docs/portal9/audit/P9_AUDIT_FINAL_CHANGES.md` and this log. No `src/`, `script/`, `tools/`, test or deploy-config
  change. Untouched: the root `SESSION_LOG.md`.

## 2026-10-16 (al) — P9 audit final changes, run A (contracts repo: tests, deploy tooling, runbook, spec, register, hand-off)

- **Branch:** `portal9/audit-final-1`, from `origin/portal9/audit-final-changes` `5656dff7`; not pushed. The tag
  `portal9-audit-2026-10-14` (`e1fac943`) is not moved. Keeper and site rows are other windows (run B on
  `portal9/audit-final-1-keeper`, the site on `portal9/audit-final-1-site`), read only here.
- **Commits:** `963890e6` (area 1: build and tests), `f1d6f3e6` (area 1 records, AF-49), `eab9113d` (area 2: deploy
  day), `16906f6b` (area 3: text), `c54676f7` (area 4: spec v2.31), `a5c81a89` (area 5: register), `919c1a5c` (area 6:
  hand-off), and this entry's records commit (`P9_AUDIT_FINAL_CHANGES.md` statuses and §8, `AUDIT_TEST_INDEX.md` §23,
  `AUDIT_CHANGELOG.md` (al), this log). **No `src/` change** (`git diff 5656dff7 -- contracts-portal9/src` empty).
  Untouched: the root `SESSION_LOG.md`.
- **Machine:** 16 GB RAM (`hw.memsize` 17,179,869,184), below the 48 GB the full build needs (`R2`: 31.5 GB resident +
  19 GB swap), so **no full cold build: `make build` and `make ci` were not run.** A warm forge cache was cloned from the
  `p9-vesting` worktree (`cfd928f6`, docs-only after the tag): every build here is incremental (the largest, 22 files,
  514 s; peak 2.75 GB). No `ARC_RPC_URL`: no fork suite ran.
- **Checks (final):** `forge build -D warnings` exit 0; `make test` 69 suites, 663 passed, 0 failed (at `963890e6`);
  full-line invariants 22 / 22 (32 × 100) and `invariant_I_15_bondNeverFalse` at 512 × 500 (256,000 calls, 0 reverts);
  deploy suites (non-fork) 24 / 24, `IA3DeployChecks` 59 / 59, `ArgusV6IdentityClaims` 26 / 26; `make pytests`
  deploy-config 277, eventscan 61, crank replay 6, check-reqs 18; `tools/check-reqs --strict` PASS (119 / 119, 28 / 28
  amended dated); `make audit-index` 762 rows, 0 misses; `make session-log` ok.
- **Tools installed outside the repo:** Slither 0.11.6 in a scratch Python 3.12 venv (AF-49); nothing committed from it.

## 2026-10-16 (al-B) — P9 audit final, run B: keeper (AF-20…AF-29, AF-34 (b), (d))

_Copied verbatim by run A2 (2026-10-17) from the keeper branch's history: `git show 47031d72:docs/portal9/SESSION_LOG.md` (`portal9/audit-final-1-keeper`; the file was removed there by `56a72145`, M's ruling of 2026-10-17)._

- **Scope:** `docs/portal9/audit/P9_AUDIT_FINAL_CHANGES.md` (`portal9/audit-final-changes`, scope final, M 2026-10-16),
  keeper rows only. Keeper code and keeper docs, plus the keeper's own CI workflow fixture; no contracts, no
  `contracts-portal9/`, no site files; root `SESSION_LOG.md` untouched; nothing pushed. Bond refresh stays OFF (AF-03).
- **Baseline** (`f2c99fbc`, Node 24.21.0, `npm ci`): typecheck clean; `npm test` 655 tests, 654 pass, 0 fail, 1 skipped
  (real-snapshot import), 85 s.
- **Commits:** AF-20 `2ea22531` basket bond-refresh proof per constituent; AF-21 `782943d5` skip-reason receipts are
  no-ops for the degraded-mode backoff; AF-22 `b24c0ac5` holder policy p9 with send.json holders off refused (startup,
  reload), critical `holder-p9-gate-off`; AF-23 `998c1b39` `wallet-underfunded` band warning; AF-24 `441e3814` webhook
  required in every mode, `handoff-check` requires D-1's five conditions; AF-25 `34f0fa6a` P8 failover on at cutover,
  `cutover-compare.ts preflight`; AF-26 `fccbb177` + `920b0329` official endpoints only, URLs from env, never argv or
  printed; AF-29 `e83704c1` TWAP-versus-spot alert, `twapGuard.band` required with no default; AF-34 `8cf5f409` fresh
  recipient warns, 3 identities in an hour critical, delivered through the webhook; AF-27 and the record in
  `keeper/HANDOFF.md` "P9 audit final: keeper rows (2026-10-16)" (with this entry).
- **Decisions recorded** (HANDOFF): AF-25 (failover on, preflight before the old keeper stops), AF-27 (one launch per
  pass, bound B(N) = 4·N·(1 s + t_pass); B(9) ≈ 73 s at 1.03 s, ≈ 372 s at 9.32 s; revisit near the 1,200-block bucket
  window), AF-29 (band from the deploy measurements, two levels, venue against a USD quote), AF-34 (3 identities, 1 h of
  block time).
- **D-1's five conditions (AF-24):** webhook; P9 module on; P9 deployment params; P9 monitor file; `p8.yaml` with
  `params.portal` and `params.fromBlock`. Derived from the code (R2 J5's own list is not in the repo).
- **After** (`920b0329`): typecheck clean; `npm test` 673 tests, 672 pass, 0 fail, 1 skipped, 84 s; `test:a6` 1/1
  (256 s); SIGKILL store test (100 kills) 1/1. Hosted CI blocked (AF-28: waits on M's runner decision); the CI `image`
  job (Docker) not run, its new synthetic config checked locally against `handoff-check`.

## 2026-10-17 (al-2) — P9 audit final, run A2: contracts follow-up (AF-04, AF-18, AF-83…AF-85) and the reconcile

- **Branch:** `portal9/audit-final-1`, after run A's 8 commits (`3e647343`); not pushed. The tag
  `portal9-audit-2026-10-14` (`e1fac943`) is not moved. **No `src/` change** (`git diff 3e647343 --
  contracts-portal9/src` empty), no `script/` change. Untouched: the root `SESSION_LOG.md`. The keeper and site
  branches were read with `git log` / `git show` only, never edited from here.
- **Run B's entry** is the (al-B) entry above, copied verbatim from the keeper branch's history (`47031d72`), where
  `56a72145` removed the file.
- **Commits:** `70f53284` (AF-18: `tools/portal9-broadcast canary-trade-usdc`; runbook 12.5 (b)), `5e61ffe3` (AF-04:
  the preflight's signer-key check), `e2fd5e7d` and `85750818` (AF-83: the R-ID-3 recovery test), `08318a59`
  (register: DR-D-47, DR-K-21…23, DR-OPS-40 new, 15 updated; AF-84), `832245fe` (the changes file: §3.2 rows 10 and 11,
  the new rows, §4.8 deploy inputs (AF-85), every keeper and site status), `19c70591` (spec v2.31 §0.23), `40a227a7`
  (the four hand-off documents), and this entry's records commit (`AUDIT_TEST_INDEX.md` §24, `AUDIT_CHANGELOG.md`
  (al-2), this log).
- **Keeper runs B2 and B3** (`portal9/audit-final-1-keeper`, head `6941a652`): their log is `keeper/HANDOFF.md`
  "Run B2 (2026-10-17)" (AF-26b `f989f13d`, `b11d498b`; AF-24b `c7d2804e`; the session-log removal `56a72145`; record
  `552fc3ef`; `npm test` 681 / 680 pass at `56a72145`) and "Run B3 (2026-10-17)" (AF-24c `738fc15a`; AF-26c
  `e5955943`, `12da2158`; record `6941a652`; `npm test` 689 tests, 688 pass, 0 fail, 1 skipped at `12da2158`).
- **Site run C2** (`portal9/audit-final-1-site`, head `38f03c10`): its log is `docs/portal9/site/SESSION_LOG_SITE.md`
  (s8) (the burst count `aef29082`, the explorer `441743c1`, AF-97 extended `8fced06c`, the link check `38f03c10`);
  run C is (s7) there.
- **Machine:** 16 GB RAM; no full build. The one forge build here was incremental (one test file; peak 2.8 GB). No
  `ARC_RPC_URL`: no fork suite, and `canary-trade-usdc` was tested against a fake cast node only.
- **Checks (final):** `make session-log` ok; `tools/check-reqs --strict` PASS (119 / 119; 28 / 28 amended dated);
  `make audit-index` 778 rows, 0 misses; `make pytests` deploy-config 292, eventscan 61, crank replay 6, check-reqs 18;
  `forge test --match-path test/p3/ArgusV6IdentityClaims.t.sol` 26 passed, 0 failed (at `e2fd5e7d` and `85750818`).
  `make mutate-check` fails on 3 entries (`ra-t5-prewire-run` PR1–PR3, `script/CheckPortal9.s.sol`), stale since
  run A's `eab9113d`; not fixed here (listed).

## 2026-10-17 (al-3) — P9 audit final, run A3: the independent review's fixes (AF-86)

- **Branch:** `portal9/audit-final-1`, after run A2's records (`2e9e5ad3`); not pushed. The tag
  `portal9-audit-2026-10-14` (`e1fac943`) is not moved. **No `src/` change** (`git diff 2e9e5ad3 --
  contracts-portal9/src` empty). `script/` changed once beyond comments: `Portal9DeployBase._approvalPath()` (virtual,
  the committed approval in every script; item 1's test). Untouched: the root `SESSION_LOG.md`.
- **Brief:** M's run-A3 brief: the independent review of `2e9e5ad3`, 15 items (2 blockers, 5 should-fix, 8 nits), one
  new row AF-86 "Independent review fixes (2026-10-17)" in `audit/P9_AUDIT_FINAL_CHANGES.md` §4.9.
- **Commits:** `3e2f0435` (item 1), `e22d05c7` (item 2), `00c1030d` (item 3), `45806629` (items 4, 5, 6, 11, 12), `40791553` (item 7), `30a62c82` (item 8), `5eeb970c` (items 9, 10), `ce9e4cd4` (item 13), `13c8371e` (item 14), `d085c2a0` (item 15), and this entry's records commit (the changes file's §4.9 and change log, `AUDIT_TEST_INDEX.md`
  §25, `AUDIT_CHANGELOG.md` (al-3), this log).
- **The two blockers.** (1) `remeasure.approve` wrote the approval's sha256 without "0x"; forge's `_hash` refuses that
  (measured: the bare form fails `_requireApprovedConfig` with "config .sha256 is not null or a 32-byte hash"), so every
  broadcasting entry point would have refused on deploy day. Every writer and reader now uses the 0x form. (2)
  `tools/portal9-deploy`'s solc was the macOS svm path only: now `PORTAL9_SOLC`, svm's Linux path, then macOS, and only
  `0.8.26+commit.8a97fa7a`; the `stdjson` job has its own 420-minute default timeout.
- **Item 11's choice:** `--keeper-stopped` removed (not a documented no-op).
- **Keeper and site:** the keeper and site review fixes run in parallel on their branches: run **B4**
  (`portal9/audit-final-1-keeper`, `keeper/HANDOFF.md` "Run B4") and run **C3** (`portal9/audit-final-1-site`,
  `docs/portal9/site/SESSION_LOG_SITE.md` (s9)); cited by section, their commits not awaited or read here.
- **Machine:** 16 GB RAM; `make build` / `make ci` not run. One incremental `forge build` (20 files, 538 s, peak memory
  footprint 3.31 GB, max RSS 8.19 GB). No `ARC_RPC_URL`: no fork suite; `canary-trade-usdc` tested against a fake cast
  node only.
- **Checks (final):** `make session-log` ok; `tools/check-reqs --strict` PASS (119 / 119; 28 / 28 amended dated);
  `make audit-index` 795 rows, 0 misses; `make pytests` deploy-config 303, eventscan 61, crank replay 6, check-reqs 18;
  `make mutate-check` 40 lists, 450 mutants, all valid; `make mutate` PR5 killed (87 s) and SB2 killed (84 s); `forge test
  --match-path`: `test/deploy/AuditFinalGates.t.sol` 4 / 4, `test/p3/ArgusV6IdentityClaims.t.sol` 26 / 26,
  `test/fullline/ArgusV6FullLineInvariant.t.sol` 22 / 22 (default profile).

## 2026-10-17 (al-4) — P9 audit final, run A4: the last AF-86 fixes; the keeper and site fixes recorded

- **Branch:** `portal9/audit-final-1`, after run A3's records (`cbcd0e7d`); not pushed. The tag
  `portal9-audit-2026-10-14` (`e1fac943`) is not moved. **No `src/`, `script/` or `test/` change** (`git diff cbcd0e7d
  -- contracts-portal9/src contracts-portal9/script contracts-portal9/test` empty). Untouched: the root `SESSION_LOG.md`.
- **Brief:** M's run-A4 brief: items 1–3 (AF-86 (16)…(18)) were committed and pushed before an interrupted pymutate
  run left mutant RA12 in `tools/deploy-config/verify_batch.py`; it was restored (`git checkout`) before this session,
  and `git status` was clean at the start.
- **Commits:** `fa7ec6d5` (item 16), `9cba1013` (item 17), `30462ab9` (item 18), `a3d62add` (item 19: the hand-off
  decisions change log's DR-OPS-01 heading), `767d7a0a` (item 20: §4.9 rows (16)…(19), (K-B4), (K-B5), (S-C3), (S-C4),
  §3.2 row 12, change log row), and this entry's records commit (`AUDIT_TEST_INDEX.md` §26, `AUDIT_CHANGELOG.md`
  (al-4), this log).
- **pymutate re-run** (`tools/mutate/pymutate.py --only AB1,…,AB11,RA9,RA11,RA12,RC9,RC10`, at `30462ab9`; one mutant
  at a time, every list's baseline green first): **16 / 16 KILLED**, 0 survived, 0 timeouts, 46–52 s each (18 min 51 s
  in all). AB1, AB2, AB4 by `test_AF_86_item6_the_python_gates_refuse`; AB3, AB5, AB7 by
  `test_AF_18_main_runs_every_gate_before_cast`; AB6, AB8 by `test_AF_86_A4_item1_the_safe_nonce_is_read_before_every_round`;
  AB9, AB10 by `test_AF_86_item5_a_resumed_basket_canary_mints_only_the_shortfall`; AB11 by
  `test_AF_86_A4_item1_a_broadcast_unmined_send_is_never_reported_not_sent`; RA9, RC9, RC10 by
  `test_AF_16_timing_fields_within_1_10_of_the_live_value`; RA11, RA12 by
  `test_anchors_and_verify_refuse_the_attack_end_to_end`. Afterwards `git diff -- tools` empty and no `.orig` backup
  left: no mutant in any file.
- **Keeper and site:** every commit of runs B4 / B5 and C3 / C4 read from `portal9/audit-final-1-keeper` (head
  `c10cc6c6`) and `portal9/audit-final-1-site` (head `6750c798`), local and origin, each an ancestor of its head.
  The dev team's rulings recorded as §3.2 row 12 from `keeper/HANDOFF.md` "Run B4" item 4 and the site spec §3.3 /
  `SESSION_LOG_SITE.md` (s9)–(s11).
- **Machine:** 16 GB RAM; `make build` / `make ci` not run; no forge build or test (no Solidity touched).
- **Checks (final):** `make session-log` ok; `tools/check-reqs --strict` PASS (119 / 119; 28 / 28 amended dated);
  `make audit-index` 798 rows, 0 misses; `make pytests` deploy-config 306, eventscan 61, crank replay 6, check-reqs 18;
  `make mutate-check` 40 lists, 450 mutants, all valid; `pymutate --check` 9 lists, 229 mutants, all valid.

## 2026-10-19 (am) — P9 audit final, run A5: audit round 3 (R3): contracts, tooling, spec v2.32

- **Branch:** `portal9/audit-final-1`, from `5a2a0f3c` (run A4's records); `git status` clean at the start; not
  pushed. The tag `portal9-audit-2026-10-14` (`e1fac943`) is not moved and no new tag is made (run A6's). Untouched:
  the root `SESSION_LOG.md`.
- **Brief:** M's run-A5 brief: `R3` (Andrew's heavy pass, round 3, 2026-10-17 / 18) and M's rulings on it (J10, J11
  2026-10-17; the takeover fee, the dust sells, the Zap legs 2026-10-18; dRPC retired 2026-10-16); M confirmed every R3
  recommendation on 2026-10-19. **The no-`src/` rule ends for AF-100…AF-103 only.** `R3`'s page is not in the repo.
- **M's answer in this session (2026-10-19), J11's modes:** a contract launcher's WALLET launch names `payout.wallet`;
  a SPLIT is refused (no single recipient); an IDENTITY launch (the directed-launch rule) keeps the launcher.
- **Commits:** `62d6ba50` (§4.10 rows), `c3981e95` (AF-100), `be84bdbb` (AF-101), `d30d1d1e` (AF-102), `bf45a47a`
  (AF-103), `b3982be3` (AF-104), `29089c6a` (AF-105), `546ff088` (AF-106), `d82c841c` and `52a045c9` (AF-107),
  `13155653` (AF-108), `2de0473c` and `be43191b` (AF-109), `250cf1fb` (AF-110), `686712d9` (AF-111), `6c748904`
  (AF-112), `f906ad04` (spec v2.32), `479635e7` (register), `9cd176d0` (hand-off docs), and this records commit
  (the §4.10 statuses, §1, `AUDIT_TEST_INDEX.md` §27, `AUDIT_CHANGELOG.md` (am), this log)
- **J10 latch, measured** (`test_J10_openingBuyPastTheBondLatchesOnTheNextBlocksFirstPublicSwap`, a priced 18-decimal
  quote and USDC): the launch never latches; a public buy later in the launch block does not latch (the latch compares
  the block-opening tick, and the launch block opened at the start tick); the next block's first public-class swap
  (here a small sell) latches, `Bonded` at that block's opening tick.
- **Dust sells (AF-104), measured:** in second 0 at 1%/1% on USDC, sells of gross 2, 5, 10, 21, 43, 87 base units paid
  tax 1 plus surcharge 1, 4, 9, 20, 42, 85: their whole gross; a zero-gross sell reverts.
- **Build (16 GB machine, Foundry 1.7.1):** incremental `forge build -D warnings` after the `src/` edits: 113 files,
  23 min 44 s, **peak resident 9.19 GB** (`/usr/bin/time -l`: maximum resident set 9,193,259,008 bytes), swap grew to
  about 16 GB, default threads (no `--threads 1` needed); it compiled, then lint stopped it on two `bytes4(err)` casts in
  the new Zap test (annotated); the rebuild (2 files) passed in 42 s. `make test`: 230 s, peak resident 2.9 GB.
- **Sizes** (`forge build --sizes`; gate 24,000): Portal 21,208 (margin 2,792; 3,368 to EIP-170; hand-off 21,234),
  PartsFactory 22,930 (1,070; 1,646), TakeoverDesk 9,856 (14,144), Zap 7,891 (16,109), VestingVault 5,460; `make sizes`
  OK. Predictions recomputed (deploy-scripts report §10): seven line contracts (CreatorRegistry, HookFactory,
  LaneExecutor, LaunchMath, PartsFactory, TakeoverDesk, Zap) and the Portal move. The committed `.anvil` rehearsal set
  is **not** regenerated (its canary bundles need a fork; a partial regeneration fails `verify_batch`).
- **Checks (final):** `forge build -D warnings` ok; `make test` **70 suites, 679 tests, 0 failed** (the full-line
  invariants at the default profile included; the desk's new `invariant_R_CTO_5_routerOwedApprovedAndRejectedFees`
  256 × 500, 0 reverts); `make sizes` ok; `make pytests` deploy-config 322, eventscan 61, crank replay 6, check-reqs
  18; `tools/check-reqs --strict` PASS (119 / 119; 31 / 31 amended dated); `make audit-index` 817 rows, 0 misses;
  `make mutate-check` 40 lists, 456 mutants, all valid; `pymutate --check` 229 valid (AB9 re-anchored, killed alone);
  `make session-log` ok.
- **Not run:** `make ci` and the fork suites (no `ARC_RPC_URL`); AF-110's rehearsal-fork test (skipped: Andrew's
  round 4); forge mutation runs of the new mutants (P21b…P21e, D6b, D6c, Z-AF103; listed and valid, not run: each
  needs a via-IR rebuild); the canary `.anvil` bundles (they read a deployed line: a rehearsal fork).
- **Found, not fixed (for M and the external audit):**
  1. **AF-101 opens a salt-squatting front-run.** The creator is no longer always the caller, and the predicted
     token, escrow, locker and hook are keyed on it. Anyone can launch from a contract with a victim's wallet as
     `payout.wallet` and the victim's salts, name and symbol (seen in the mempool, or announced), at the victim's
     predicted addresses with the attacker's taxes, allocation, snipe list and opening buy. The victim's own launch then
     reverts `TokenSaltUsed`. The attacker pays the launch, and the victim is payee and creator of record. A fix would key
     the CREATE2 salts on the caller as well (a `src/` change and a new ruling).
  2. **Site run C5's AF-119 (a) says such a launch "may show as bonded from its first block".** Measured here: never
     within the launch block; the first public swap of the next block latches. Run C6 should take the measured wording.
  3. **Row numbering:** the brief names the keeper and site rows AF-113…AF-118; the branches use AF-113…AF-116 (keeper
     B6) and AF-117…AF-119 (site C5). §4.10 records the branches' numbers.
  4. **LaunchMath's address moves with the Portal interface** (its metadata hash covers `IArgusV6Portal.sol`): any
     interface edit moves the library and the four line contracts that name it. Worth stating for the auditors.
  5. **`cast estimate` takes no state overrides** (Foundry 1.7.1), so AF-109's basket mint is an `eth_call` under
     overridden allowances, not an estimate, and a token whose allowance is not a plain mapping (possibly Arc USDC's
     precompile-backed view) prints `SKIPPED`. Check on deploy day which constituents skip.
  6. **The committed `.anvil` rehearsal set predates AF-100…AF-103** until the next full rehearsal regenerates it.
  7. **J11 and smart-account users:** a contract wallet (a Safe, a 4337 or EIP-7702 account) can no longer make a SPLIT
     launch with plain `launch` (only through `launchWithPermit` as the signer, or WALLET mode).

## 2026-10-19 (am-1) — P9 audit final, run A5b: J11's address key (AF-120, run A5's finding 1)

- **Branch:** `portal9/audit-final-1`, from `2b97d8d8` (run A5's records, 20 commits ahead of origin); `git status`
  clean at the start; not pushed. The tag `portal9-audit-2026-10-14` is not moved and no new tag is made. Untouched:
  the root `SESSION_LOG.md`. Official Arc endpoints only (no RPC used); no invented addresses (the rehearsal Safe and
  its creation transaction are the committed run's, `portal9-rehearsal-log.anvil.txt`).
- **Brief:** the dev team's fix of run A5's finding 1 (2026-10-19; M may veto): separate AF-101's two roles. `src/`
  changes allowed for this fix only.
- **Creator-use classification** (`src/`): *address key* (`Ctx.launcher`): `_predict`'s four predictions and the
  in-flight `LaunchRecord` parts it records; `_deployAndBind`'s `deployToken` / `deployEscrow` / `deployLocker` (the
  hook through `_hookConfig`'s escrow and locker); the views `predictToken`, `predictEscrow`, `hookInitCodeHash` and
  the PartsFactory's `predictLocker`; the factories' `_salt`, `_escrowSalt`, `_lockerSalt`. *Creator of record*
  (`Ctx.creator`): `CreatorRegistry.bind` (step 9) and `Launched`'s indexed `creator` (`ArgusV6LaunchMath.emitLaunched`).
  Neither: the payer (`Ctx.payer`, `msg.sender` or the Portal); `ContractLauncherWithoutWallet` (still on `launch`,
  before the fee pull). The token, escrow and locker store no creator; `LaunchRecord` has no creator field; the escrow
  reads the registry's `creatorOfRecord`.
- **Commits:** `6e6ce852` (the fix, tests, tools, P21f), `742bd557` (spec), `7085e7c4` (register), `c6459ef5`
  (hand-off), `80d3c884` (types comments reverted), `09481f84` (report §11), and this records commit (§4.10 row AF-120
  and §1, `AUDIT_TEST_INDEX.md` §28, `AUDIT_CHANGELOG.md` (am-1), this log).
- **The types-file revert:** the first build also edited two comments in `src/types/ArgusV6Types.sol`; the predictions
  then moved LineControl, FeeRouter, QuoteRegistry, the three readers, BasketFactory and IdentityClaims too (the ipfs
  metadata hash covers every imported source). Reverted; the address key is stated on the views and factories.
- **Build (16 GB, Foundry 1.7.1):** full `forge build -D warnings`, 151 files, 22 min 52 s (and 22 min 48 s after the
  revert); `make test` 3 min 47 s.
- **Mutation:** `make mutate TARGET=portal ONLY=P21f` refuses without `ARC_RPC_URL` (the portal list includes
  `test/p1d/fork/`). Run by hand instead: a copy of `contracts-portal9` in the scratchpad, P21f's exact find / replace,
  `forge test` on the AF tests (incremental, 38 s, peak resident 3.1 GB): **KILLED**, 5 of 8 fail (the EOA hijack's
  exact replay no longer reverts; the contract-launcher tests revert `HookMismatch`, their salts mined for the
  launcher). The copy was deleted.
- **Checks (final):** `forge build -D warnings` ok; `make test` **70 suites, 683 tests, 0 failed**; `make sizes` ok,
  Portal 21,225 (margin 2,775; 3,351 to EIP-170), PartsFactory 22,930 (1,070; 1,646); `make pytests` deploy-config 322,
  eventscan 61, crank replay 6, check-reqs 18; `tools/check-reqs --strict` PASS (119 / 119; 32 / 32 amended dated);
  `make audit-index` 823 rows, 0 misses; `make mutate-check` 40 lists, 457 mutants, all valid; `pymutate --check` 229
  valid; `make session-log` ok.
- **Not run:** `make ci` and the fork suites (no `ARC_RPC_URL`); the other new forge mutants of run A5; the `.anvil`
  rehearsal set (a rehearsal fork).
- **Found, not fixed:**
  1. **Creator-of-record impersonation stays possible.** Anyone can launch from a contract, at its own addresses, a
     token naming a victim's wallet (with the victim's name and symbol), so `Launched.creator` and the registry name
     the victim. The victim only gains (the creator fees, a claim that counts), but an indexer or the site must not
     read `Launched.creator` as "who launched": the address key is in no event (the transaction's caller of the
     Portal, from a trace).
  2. **`ArgusV6Types.sol`'s comments still say `keccak(portal, creator, tokenSalt)`** (`LaunchParams.tokenSalt`) and
     "the creator of record" for `PermitData.signer`; left for the next edit that changes the file anyway.
  3. **The mutation runner has no way to skip a list's fork suites**, so the portal list (P21b…P21f) cannot run without
     `ARC_RPC_URL`.
  4. **The site's AF-119 (b) and the keeper** may still describe the wallet as the key (not read here): run C6 and the
     keeper sync follow the deploy-scripts report §11.
  5. **Comment-only edits to shared sources move addresses** (run A5's item 4, widened: the types file reaches
     LineControl and the readers). Worth stating for the auditors and for any edit before deploy.

## 2026-10-19 (am-2) — P9 audit final, run A5c: `Launched` names the launcher (AF-121, AF-122; run A5b's finding 1)

- **Branch:** `portal9/audit-final-1`, from `f06c18cc` (run A5b's records, 27 commits ahead of origin); `git status`
  clean at the start; not pushed. The tag `portal9-audit-2026-10-14` is not moved and no new tag is made. Untouched:
  the root `SESSION_LOG.md`. Official Arc endpoints only (no RPC used); no invented addresses (the rehearsal Safe
  `0xa9bf19e9…95c5` and its creation transaction `0x73a66869…aa19` are the committed run's,
  `portal9-rehearsal-log.anvil.txt`, as in run A5b).
- **Brief:** M's ruling of 2026-10-19 on run A5b's finding 1: `Launched` also emits the real launcher. `src/` changes
  allowed for AF-121 and AF-122 only.
- **AF-121:** `Launched(..., uint256 launchFee, address launcher)`, the address key (`Ctx.launcher`) appended last and
  unindexed: `token`, `creator` and `quote` already take the three indexed slots, and appending keeps every earlier
  data word at its offset. topic0 `0x9ad211c1348d630e40d203775284d9a4f7fb8a8fd5afc7395c3525bbcd210c73` (`cast
  sig-event`, Foundry 1.7.1; was `0xbeab4017…dc24a4c`). `emitLaunched` takes `launcher` after `creator`, in
  `LaunchedData`'s last slot; the Portal passes `c.launcher`.
- **AF-122:** the two types comments run A5b reverted (`80d3c884`) are back. Predicted addresses: everything but the
  VestingVault moves (the deploy-scripts report §12).
- **Commits:** `b9c0bb52` (AF-121: `src`, tests, P21g), `8edc146f` (AF-122), `24f0c12d` (eventscan, `launch_verify.py`,
  `portal9-deploy`), `64008ba9` (spec), `b85d16b2` (register DR-C-106), `f4fb6c38` (hand-off), `aefed700` (report §12),
  and this records commit (§4.10 rows AF-121 and AF-122, §1, `AUDIT_TEST_INDEX.md` §29, `AUDIT_CHANGELOG.md` (am-2),
  this log).
- **Build (Foundry 1.7.1):** full `forge build -D warnings`, 151 files, 22 min 34 s; `make test` 4 min 11 s.
- **Predictions:** `tools/portal9-deploy predict` needs a config with `addresses.safe` and `safeCreationTx` set, and
  forge reads only under `docs/portal9` (`fs_permissions`). So a filled copy of the committed anvil config went in the
  git-ignored `docs/portal9/deploy/etherscan/a5c-tmp/` (Safe and creation transaction from the rehearsal log), was
  run, then deleted. The unchanged VestingVault address matches run A5b's, which confirms the config.
- **Mutation:** P21g (`launcher: creator`) was run by hand, as for P21f: a scratch copy of `contracts-portal9` with
  `out/` and `cache/`, P21g's exact find / replace, and `forge test` on the AF-121, full-launch and permit tests
  (incremental, 66 s, peak resident 3.0 GB). **KILLED**: 2 of 7 fail, the contract WALLET and impersonation tests (the
  EOA and permit tests pass under it: launcher = creator there). The copy was deleted. `make mutate-check`: 458 valid.
- **Checks (final):** `forge build -D warnings` ok; `make test` **70 suites, 688 tests, 0 failed** (683 + 5 AF-121);
  `make sizes` ok, Portal 21,254 (margin 2,746; 3,322 to EIP-170), LaunchMath 13,070 (10,930), PartsFactory 22,930
  (1,070; 1,646); `make pytests` deploy-config 323, eventscan 62, crank replay 6, check-reqs 18; `tools/check-reqs
  --strict` PASS (119 / 119; 32 / 32 amended dated); `make audit-index` 830 rows, 0 misses; `make
  mutate-check` 40 lists, 458 mutants, all valid; `pymutate --check` 229 valid; `make session-log` ok.
- **Not run:** `make ci` and the fork suites (no `ARC_RPC_URL`); the `.anvil` rehearsal set (a rehearsal fork).
- **Found, not fixed:**
  1. **The keeper's and the site's `Launched` decoders are on their own branches** (`portal9/audit-final-1-keeper`,
     `portal9/audit-final-1-site`; not read here). Both must take the new topic0 and the 20-word data before they
     run against this line, or they see no launches. The signature is in report §12 and the spec's R-POR-9.
  2. **`ark-web` on this branch** is the earlier site (no Portal 9 `Launched` decoder found); untouched.
  3. **`launch_verify.py`'s fixture is now reshaped twice** (`_four_lane`, then `_with_launcher`): it predates the lane
     removal and AF-121, pending the next rehearsal, like the `.anvil` set.
  4. **`tools/p4b-crank-replay/fetch/fetch_consts.py`'s `T_LAUNCHED`** is an earlier Portal's eight-field `Launched`, not
     Portal 9's; left as it is (a replay of that line).
  5. **The mutation runner still cannot skip a list's fork suites** (run A5b's item 3), so P21g, like P21f, was killed
     by hand.
  6. **`check-reqs --strict` warns that tests cite the off-chain R-CTO-8**; not from this run.
  7. **A one-line comment moved 17 of the 18 predicted addresses** (AF-122), which confirms run A5b's item 5: any later
     edit to a shared source, comment or not, regenerates every prediction and every bundle.

## 2026-10-19 (am-3) — P9 audit final, run A6: the close (reconcile, rehearsal set, final checks, the new audit tag)

- **Branch:** `portal9/audit-final-1`, from `45f3f996` (run A5c's records); `git status` clean at the start; not pushed
  (no branch, no tag). The tag `portal9-audit-2026-10-14` (`e1fac943`) is not moved. Untouched: the root
  `SESSION_LOG.md`, `contracts-portal9/src/` (`git diff 45f3f996 HEAD -- contracts-portal9/src` empty), and the keeper
  and site worktrees (read and tested only; both `git status` clean at their heads). Official Arc endpoints only:
  `ARC_RPC_URL` (host `rpc.mainnet.arc.io`) through `--rpc-url arc` for the tools; anvil and the AF-110 test take it on
  anvil's own argv (anvil reads no fork URL from the environment), never printed.
- **Brief:** M's run-A6 brief (2026-10-19): reconcile `P9_AUDIT_FINAL_CHANGES.md`, regenerate the rehearsal set, the
  final checks, the records, and the new audit tag.
- **Heads read:** keeper `portal9/audit-final-1-keeper` **`e84f5648`** (run B7, as expected), site
  `portal9/audit-final-1-site` **`8d47e8f3`** (run C6, as expected). All 31 commits the brief names (B6 6, B7 9, C5 6,
  C6 10) are ancestors of their heads; none missing.
- **Commits:** `3135b845` (item 2: the `.anvil` set, the anchor sheets, the keeper and `launch_verify` fixtures, the
  tests pinned to them, runbook §9 (A6)), `acd385e2` (item 1: the reconcile, §4.11), `594ca5c6` (item 3: AF-137, a test
  helper `view`), the records commit (`AUDIT_CHANGELOG.md` (am-3), `AUDIT_TEST_INDEX.md` §30, AF-137 and §6 in the
  reconcile, this log), and the hand-off commit.
- **Reconcile:** AF-113…AF-122 DONE with their keeper and site commits; AF-28b's queued items DONE (keeper `fbb58631`,
  run B4); C6's "stale keeper ABIs" closed by B7 (`d0c40dff`). Final statuses of AF-01…AF-122 (101 rows): DONE 92,
  CLOSED 3, DONE in part 3, INPUT 2, WAITING 1; not final: AF-01 (Potato), AF-28 (M), AF-46 (M), AF-47 (Andrew), AF-48
  (M), AF-96 (Potato). New rows AF-123…AF-137 (§4.11).
- **Rehearsal:** `tools/portal9-rehearsal --fresh all`, fresh anvil 1.7.1 fork of Arc at 23,926,200 (`127.0.0.1:8571`),
  `REHEARSAL_KEEPER_ROOT=~/argus/p9-af-keeper/keeper` (`e84f5648`), Node 24.21.0, `FOUNDRY_SKIP` every `test/`
  directory but `test/rehearsal`; 23:47–23:51 UTC; every step passed (figures: runbook §9 (A6)). Eventscan `--stage
  final` to the block before the unpause: 194 logs, CLEAN, cross-checked; `etherscan-launch --verify` 36 / 36;
  `checkLaunchedBy` passed; every canary's `Launched.launcher` and creator is the Safe `0xa9bf19e9…95c5`. **Peak
  memory:** forge 2.95 GB resident (largest process), sampled total 2.6 GB, anvil 0.39 GB. Attempts discarded: (1) the
  block-hash probe refused on a `0xEF…` hash at `canary-bUSDC-ARGUS` (AF-136); (2) one `-32603` at `gas` left a
  transaction pending. Each attempt's changed files went to the scratchpad and the committed set was restored first.
  The anvil node stopped (confirmed gone) and its `~/.foundry/anvil/tmp` state (796 MB) was removed.
- **Regenerated and committed:** the `.anvil` predictions (all 18 equal to report §12), bundles 1–2, eleven canary
  bundles with sidecars, both anchor sheets (`verify_batch.py anchors` from the run's config; 13 / 13 equal the
  executed digests), the keeper fixture, the log section, `launch_verify.py`'s fixture (re-captured from the USDC
  canary; `_four_lane` / `_with_launcher` removed). Tests pinned to the old set moved with it: `test_verify_batch`'s stub
  hook init hash and AF-93's binding, `test_runbook`'s `EURC_OPENING`. The anvil config keeps its placeholder Safe.
- **Checks (final):** forced full `forge build -D warnings` (341 files): failed once on AF-137's warning, ok after
  `594ca5c6` (1,357 s, 9.97 GB); `make test` 70 suites, 688 / 688; `make sizes` ok (Portal 21,254, margin 2,746;
  LaunchMath 13,070; PartsFactory 22,930, 1,070); `make pytests` 323 / 62 / 6 / 18; `check-reqs --strict` PASS (119 /
  119; 32 / 32); `make audit-index` 0 misses; `make mutate-check` 458 valid; `pymutate --check` 229 valid; `make
  session-log` ok; **`make ci` with `ARC_RPC_URL`: passes** (359 s). `make test-fork`: 26 suites, 199 / 199 after 8
  suites that failed on the endpoint alone (429, `-32603`) were re-run one at a time. AF-110's fork test passes (2 / 2).
  Keeper at `e84f5648` under Node 24: typecheck clean, `npm test` 736, 735 pass, 1 skipped.
- **Found, not fixed:**
  1. **The rehearsal gate's block-hash probe** fails about 1 in 256 gated calls (AF-136, OPEN, M): a `script/` fix.
  2. **The official endpoint rate-limits fork bursts** (HTTP 429, `-32603 internal error` on account reads, also at
     anvil's genesis with its ten default accounts): the fork suites and AF-110's test need a re-run on a transient
     failure; the full `make test-fork` does not pass in one go against `rpc.mainnet.arc.io` from this Mac.
  3. **An incremental `forge build -D warnings` does not re-report a cached file's warning** (AF-137): only a forced
     or clean build is evidence for the gate.

## 2026-10-19 (am-4) — P9 audit final, run A6b: the rehearsal's block-hash probe (AF-136), re-proved, the tag re-made

- **Branch:** `portal9/audit-final-1`, from `fe49483b` (run A6's hand-off); `git status` clean at the start; not pushed
  (no branch, no tag). Untouched: the root `SESSION_LOG.md`, `contracts-portal9/src/` (`git diff 45f3f996 HEAD --
  contracts-portal9/src` empty), the keeper and site worktrees (the keeper's driver run at 12.7 only; both `git status`
  clean at `e84f5648` and `8d47e8f3`). Official Arc endpoint only: `ARC_RPC_URL` through `--rpc-url arc` and on anvil's
  own argv, never printed (anvil's output kept redacted).
- **Brief:** M's run-A6b brief (2026-10-19): fix AF-136, re-prove it, re-make the local audit tag on the fixed commit.
- **Commits:** `9e28c23e` (item 1: the probe, its tests, the mutants), the records commit (`P9_AUDIT_FINAL_CHANGES.md`
  AF-136 DONE, §1, §4.11, §6, §8; `AUDIT_CHANGELOG.md` (am-4); `AUDIT_TEST_INDEX.md` §31; runbook §9 (A6b); this log),
  and the hand-off commit. Item 2 committed nothing: the rehearsal regenerated no real change.
- **The fix:** `_blockhashProbe` was `7f <n> 40 5f 52 60 20 5f f3` (return the 32-byte hash as code), refused by
  EIP-3541 on an `0xEF…` hash; now `7f <n> 40 60 01 52 60 21 5f f3` (return `0x00 ‖ hash`, 33 bytes), and
  `_localRehearsalProblem` ties only `h.length == 33 && h[0] == 0x00`, the hash `mload(add(h, 33))`. Two new tests,
  two moved to the 33-byte form (RehearsalGuard 7 / 7); mutants RG11, RF5, RF6 new and RG9, RF1, RF2 re-pointed, 11 / 11
  and 6 / 6 killed (RG11 by `test_AF_136_aHashStartingWithEFPassesTheGate` and the probe test).
- **Rehearsal (runbook §9 (A6b)):** one attempt on a fresh fork at 23,926,200, keeper `e84f5648`, Node 24.21.0,
  02:57–03:01 UTC: every step passed, no 429 or `-32603`. Byte-identical to (A6): the predictions (18, report §12),
  bundles 1–2, canary-fund, claims. Fork-time only: nine canary launch bundles and sidecars (deadline +10 s; the
  bUSDC-ARGUS terms hash through the basket's `minCrankRaw`, set from ARGUS's TWAP at admission: recomputing with
  (A6)'s logged value gives (A6)'s hash), the keeper fixture (`actionId`s, `finishedAt`), the anvil config (the run's
  Safe). Committed set restored; the log section, Safe state and sqlite went to the scratchpad. Peak memory: forge
  2.13 GB resident, anvil 0.40 GB, node 0.35 GB, sampled total 2.82 GB. anvil stopped; `~/.foundry/anvil/tmp` (796 MB,
  1 entry) removed.
- **Checks:** forced full `forge build -D warnings` 341 files ok, 1,376 s, max resident 9.47 GB; `make test` 70
  suites, 690 / 690 (217 s); `make sizes` ok (unchanged); `make pytests` 323 / 62 / 6 / 18; `check-reqs --strict` PASS
  (119 / 119; 32 / 32); `make audit-index` 0 misses; `make mutate-check` 461 valid; `pymutate --check` 229 valid; `make
  session-log` ok; **`make ci` with `ARC_RPC_URL`: passes** (375 s); `make test-fork` 26 suites, **199 / 199 in one
  pass** (49 s, no re-run).
- **Tag:** `git ls-remote --tags origin portal9-audit-2026-10-19` empty (only `-10-14` is on origin; **corrected
  2026-10-21 (am-7), run A9:** true then; pushed to `origin` 2026-10-20, tag object `15dc369a` → `3fe7f7b7`), so the local tag
  was deleted and made again, annotated, on this branch's tip after the hand-off commit; `portal9-audit-2026-10-14`
  (`e1fac943`) untouched.
- **Found, not fixed:**
  1. **`make test-fork` passed in one go this time** (A6's found #2 said it does not against the official endpoint):
     the pinned-block reads were most likely served by Foundry's local RPC cache (`~/.foundry/cache/rpc`, 71 MB). A
     clean machine should still expect A6's 429s.
  2. **A canary bundle on a TWAP-priced basket is never byte-reproducible across rehearsals**: the basket's
     `minCrankRaw` comes from the live price at admission, so bUSDC-ARGUS's `expectedTermsHash` moves with fork time
     (as every launch deadline does). Comparisons of the `.anvil` set must allow it.
  3. **`forge fmt --check` reports 13 diffs in `script/Portal9DeployBase.sol`**, the same 13 at `fe49483b`: none in
     the lines this run changed, and `fmt-check` is not in `make ci`.
  4. **3 of the run's 797 local blocks have `0xEF…` hashes** (23,926,216, 23,926,427, 23,926,789); which block each
     gated call probed was not pinned down, so the live run is not claimed as a hit; the unit test is the proof.

## 2026-10-21 (am-5) — P9 audit final, run A7: stale hand-off lines and the mutation runner's fork skip (AF-138…AF-144)

- **Branch:** `portal9/audit-final-1`, from `3fe7f7b7` (run A6b's hand-off, tagged `portal9-audit-2026-10-19`);
  `git status` clean at the start; not pushed; no tag moved or re-made. Untouched: the root `SESSION_LOG.md`,
  `contracts-portal9/src/` and `script/` (`git diff 3fe7f7b7 HEAD -- contracts-portal9/src contracts-portal9/script`
  empty). No RPC: `ARC_RPC_URL` was not set on this machine.
- **Brief:** M's run-A7 brief (2026-10-21): correct the stale documents before the Potato hand-off, give the mutation
  runner a way to skip a list's fork suites (AF-123), check `deploy.requiredAddresses`, and log what is left alone.
- **Commits:** `6fb86a54` (item 1, AF-138, the runbook), `0050ed12` (item 2, AF-139, the deploy-scripts report),
  `1defac3c` (item 3, AF-140, the hand-off, `DECISIONS_TREE.md` §6, the workflow comment), `6eeb3124` (item 4, AF-141,
  spec v2.32), `953fe225` (item 5, AF-142, §4.8 and DR-OPS-40), `9ab6d528` (item 7, AF-144, runbook §2),
  `cca71b78` (item 6, AF-143, `mutate.py --no-fork` and its tests), and the records commit (item 9:
  `P9_AUDIT_FINAL_CHANGES.md` §4.12, AF-123, §4.11, §6, §8; `AUDIT_CHANGELOG.md` (am-5); `AUDIT_TEST_INDEX.md` §32;
  this log).
- **Item 1, the preflight re-run:** `preflight.py` offline on the production config at `3fe7f7b7`: **15 problems**
  (the seven required role addresses, `safeCreationTx` and `identityColdSigner` null; `safeOwners`, `safeThreshold`
  null; `measuredAtBlock` the R12b pin; the signer set empty; the approval's sha256 null; no `--rpc-url`), exit 1; the
  anvil config 21. The live count is not re-measured.
- **Item 6, the proofs:** (1) `mutate.py --target portal --only P21f,P21g --no-fork`, `ARC_RPC_URL` unset: the
  skipped suite `test/p1d/fork/ArgusV6P1dFork.t.sol` named in the log, the summary and stdout; baseline 92 / 92 on six
  non-fork suites; **P21f KILLED** (7 failing, `test_AF120_hijackOfAContractVictimLandsElsewhere` among them), **P21g
  KILLED** (2, `test_AF121_contractWalletLaunchNamesTheContract`, `test_AF121_impersonationLaunchNamesTheImpersonator`);
  exit 0, 387 s. (2) The default path: no `ARC_RPC_URL` here, so no live full run (none was possible: the brief needs no RPC). Instead, the runner as it was at `3fe7f7b7` and the new one, on the same default (no `--no-fork`) run, `--target feerouter --only R1,R2`: the same `--match-path` glob, R1 and R2 KILLED by both, `results.json` equal apart from seconds, exit 0 both; and on `--target portal` without `ARC_RPC_URL` both refuse before cloning (the new message adds the `--no-fork` hint). The 12 unit tests cover the `ARC_RPC_URL`-set path (glob, environment, verdicts, exit code unchanged). (3) 12 unit tests (`tools/mutate/test_mutate.py`), 12 / 12.
- **Item 7, `deploy.requiredAddresses`:** read by nothing (only `measure.py` writes it, from `INPUT_ADDRESSES`;
  `test_preflight.py` asserts it names no `lockVault`); aligning the config would change no prediction, bundle or test,
  but step 1's mandatory re-measure rewrites it to 5, and `measure.py` is outside this run's allowed files: **left,
  documented in runbook §2**.
- **Item 8, left alone:** the `treasuryAddOn` check (it cannot be written until Potato gives the add-on's address and
  type, Q-15), and the config's `.spec` / `.status` fields (left on purpose, SH §8).
- **Checks:** `make pytests` deploy-config 323, eventscan 62, crank replay 6, check-reqs 18; `tools/mutate/test_mutate.py` 12 / 12 (not in `make pytests`); `tools/check-reqs --strict` PASS (119 / 119; amended since v2.29 32 / 32); `make audit-index` 0 misses (850 rows with §32); `make mutate-check` 40 lists, 461 mutants, all valid; `pymutate --check` 9 lists, 229, all valid; `make session-log` ok (the frozen blob); `git diff 3fe7f7b7 HEAD -- contracts-portal9/src contracts-portal9/script` empty. No forge build (the mutation runs compiled incrementally in their scratch clones); no `make test` / `make ci` (no `src/`, `script/` or `test/` change).
- **Found, not fixed:**
  1. **`tools/mutate/test_mutate.py` is not in `make pytests`:** `PYTEST_DIRS` (`contracts-portal9/Makefile:117`) does
     not list `../tools/mutate`, so neither `make pytests` nor `make ci` runs the 12 tests; the Makefile was outside
     this run's allowed files. A one-line change adds it.
  2. **Keeper run B8 is on the keeper branch but not reconciled here:** `portal9/audit-final-1-keeper` is at
     `317b6a6c` (B8 items 1–2, `cccbc33e`, `317b6a6c`), while the hand-off's "Final heads" and §4.11 still name
     `e84f5648`. §4.8 row 6 is marked pending B8.
  3. **`preflight.py`'s docstring still shows `--rpc-url "$ARC_RPC_URL"`** (its `--help`), which AF-13's tools refuse
     (they take the `arc` / `arc2` aliases); the runbook's command is right.
  4. **`DECISIONS_TREE.md` §6 also said K2, S1 and S2–S4 were OPEN**; corrected with the hand-off (item 3), its count
     now 15 open; the other rows were not re-checked.
  5. **Bundle 1's gas (2,008,555) is R17's, for 27 calls**; the 31-call bundle's gas was not re-measured here.

## 2026-10-21 (am-6) — P9 audit final, run A8: keeper run B8 and site run C7 reconciled, run A7's leftovers, the hand-off tag

- **Branch:** `portal9/audit-final-1`, from `d7ccc1ed` (run A7); `git status` clean at the start; not pushed (no
  branch, no tag). Untouched: the root `SESSION_LOG.md`, `contracts-portal9/src/` and `script/` (`git diff 3fe7f7b7
  HEAD -- contracts-portal9/src contracts-portal9/script` empty), and the keeper and site worktrees (read only, `git
  -C`; both still clean at the end). No RPC.
- **Brief:** M's run-A8 brief (2026-10-21): record the final fix runs, clear run A7's leftovers, make the hand-off tag.
- **Commits:** `af02f958` (item 2a, AF-165), `71b22b5d` (2b, AF-166), `d6b6a83e` (2c, AF-144 aligned), `36aca614`
  (2e, AF-168), `887e11f2` (item 1, the reconcile: §4.13 AF-145…AF-164; AF-129, AF-130, AF-142, §4.8 row 6, AF-118,
  register DR-S-02 (am-6)), `156d6b68` (item 3, the hand-off documents), `a4945a79` (2d, AF-167, `DECISIONS_TREE.md`),
  and the records commit (item 6: §4.13's own rows AF-165…AF-168, AF-144, §6 run A8's checks, §8;
  `AUDIT_CHANGELOG.md` (am-6); `AUDIT_TEST_INDEX.md` §33; this log).
- **Item 1:** keeper `rev-parse HEAD` = `09850bac` and site = `f7618e8d`, as expected; all 11 B8 commits and 7 C7
  commits exist and are ancestors of their heads (and are the only commits since `e84f5648` / `8d47e8f3`). Rows
  AF-145…AF-152 (B8), AF-153…AF-159 (C7), residuals AF-160…AF-164 (B8 found #1, #3–#6; #2 into AF-130; #7 a record).
- **Item 2c:** `measure.py` `REQUIRED_ADDRESSES = INPUT_ADDRESSES + CANARY_ADDRESSES`, written as
  `deploy.requiredAddresses`; `preflight.py` imports it. Both configs carry the 7. `predict` on a filled copy of the
  anvil config in the git-ignored `docs/portal9/deploy/etherscan/a8-tmp/` (the rehearsal Safe `0xA9BF19e9…95c5` and its
  creation transaction from the log): **byte-identical** to the committed `.anvil` predictions; offline `bundle`
  rewrote bundles 1–2's `.anvil` files with no change; the copy deleted. `make test` 70 suites, 690 / 690.
- **Item 2e:** run A6's committed rehearsal log: bundle 1, one Safe transaction at nonce 1, **gasUsed 2,524,016**, 31
  calls (the `.anvil` configure bundle has 31); bundle 2 2,884,576; signer set 238,241.
- **Item 2d:** delegated to a helper agent, then spot-checked (`[rpc_endpoints]` is `arc` only; the keeper's
  ProtocolFeeUpdated monitor exists at `09850bac`; 256 rows).
- **Checks:** `make pytests` deploy-config 324, eventscan 62, crank replay 6, check-reqs 18, mutate 12;
  `tools/check-reqs --strict` PASS (119 / 119; 32 / 32); `make audit-index` 0 misses (851 rows with §33); `make mutate-check` 40
  lists, 461 mutants; `pymutate --check` 9 lists, 229, all valid; `make session-log` ok; keeper `npm run typecheck`
  clean, `npm test` 745 / 744 pass / 0 fail / 1 skipped; site `recompute-selectors-c6.py` 79 checked, 0 not matching;
  the src/script diff empty.
- **Found, not fixed:**
  1. **`portal9-audit-2026-10-19` is on `origin`** (`git ls-remote --tags origin`: the same tag object `15dc369a` →
     `3fe7f7b7`), while runs A6b and A7 call it "local, not pushed". Not moved; the new tag is local only.
  2. **The B8 residuals** AF-160…AF-164 (keeper, M; AF-163 Potato) stay OPEN.
  3. `DECISIONS_TREE.md` counts the same signer input three times (DR-OPS-01, DR-OPS-37, §6 G4); CI billing's owner
     differs between the hand-off (Potato) and §4.11 (M, for the runner and hosted runs).

## 2026-10-21 (am-7) — P9 audit final, run A9: keeper run B9 reconciled, the tag status corrected, the hand-off tag re-made

- **Branch:** `portal9/audit-final-1`, from `f3a4db60` (run A8); `git status` clean at the start; not pushed (no
  branch, no tag). Untouched: the root `SESSION_LOG.md`, `contracts-portal9/src/` and `script/` (`git diff 3fe7f7b7
  HEAD -- contracts-portal9/src contracts-portal9/script` empty), and the keeper and site worktrees (read only, `git
  -C`; the keeper's tests run in place, both still clean at the end). No RPC.
- **Brief:** M's run-A9 brief (2026-10-21): record keeper run B9 and re-make the hand-off tag on the final heads.
- **Commits:** `1e3636ff` (item 1, the reconcile: §4.14), `13563feb` (item 2, the tag status), `5f1eef01` (item 3, the
  hand-off documents), and the records commit (item 4: §6 run A9's checks, §8; `AUDIT_CHANGELOG.md` (am-7); this log).
- **Item 1:** keeper `rev-parse HEAD` = `379218e2`, as expected; `1943a957`, `125b7153`, `aa623940`, `379218e2` exist,
  are ancestors of the head and are the only commits since `09850bac`. Site still `f7618e8d`. AF-160, AF-162, AF-164
  DONE; AF-169…AF-172 from B9's found #1–#3 (#2 split in two); B9's #4 (B8's residuals stand) adds no row. Counts: 151
  rows; DONE 125, CLOSED 5, DONE in part 4, INPUT 2, WAITING 2, OPEN 13. Not final: 21 (M 10, Potato 8, Andrew 3).
- **Item 2:** `git ls-remote --tags origin "portal9-audit-*"`: `-10-14` and `-10-19` (`15dc369a` → `3fe7f7b7`). Every
  "local, not pushed" / "never pushed" for `-10-19` given a dated note (it was true at run A6b, stale from the push on
  2026-10-20); records of what a run saw then are kept, with the note beside them.
- **Item 3:** `POTATO_HANDOFF.md`, `PORTAL9_SCOPE_AND_HANDOFF.md` (a new run-A9 bullet; run A8's marked superseded),
  the runbook header, `OPEN_QUESTIONS_FOR_POTATO.md`, `PORTAL9_DECISIONS_CHANGELOG.md`, `PORTAL9_VESTING_VAULT.md`,
  P9_AUDIT_FINAL_CHANGES §1: keeper `379218e2`, site `f7618e8d`, the tag on run A9's tip.
- **Checks:** `make pytests` deploy-config 324, eventscan 62, crank replay 6, check-reqs 18, mutate 12;
  `tools/check-reqs --strict` PASS (119 / 119; 32 / 32); `make audit-index` 0 misses (851); `make mutate-check` 40
  lists, 461 mutants; `pymutate --check` 9 lists, 229, all valid; `make session-log` ok; keeper (Node 24.21.0) `npm run
  typecheck` clean, `npm test` 749 / 748 pass / 0 fail / 1 skipped (89 s); site `recompute-selectors-c6.py` 79
  checked, 0 not matching; the src/script diff empty.
- **Tag:** `git ls-remote --tags origin portal9-audit-2026-10-21` empty, so run A8's local tag (on `f3a4db60`) is
  deleted and made again, annotated, on this branch's tip after this commit; `-10-19` and `-10-14` untouched.
- **Found, not fixed:** none new. The OPEN rows stand with their owners (§4.14); AF-170 and AF-171 are accepted, M may
  veto.

## 2026-10-21 (am-8) — P9 audit final, run A10: the last stale lines before the hand-off (AF-173…AF-175)

- **Branch:** `portal9/audit-final-1`, from `67caa621` (run A9; the tag `portal9-audit-2026-10-21`, both on `origin`);
  `git status` clean at the start; not pushed. Docs only. Untouched: the root `SESSION_LOG.md`, every `AUDITED_PATHS`
  entry (`tools/portal9-deploy:282-284`; `git diff 67caa621 HEAD -- <path>` empty for all nine), and every tag. No RPC.
- **Brief:** M's run-A10 brief (2026-10-21): the tag's status, the external audit's scope, `$AUDIT`'s form.
- **Commits:** `35112cf7` (item 1), `9ae665ef` (item 2), `472d5a89` (item 3), and the records commit (item 4: §4.15
  AF-173…AF-175, §6 run A10's checks, §8; `AUDIT_CHANGELOG.md` (am-8); this log).
- **Item 1 (AF-173):** `git ls-remote`: `portal9-audit-2026-10-21` = tag object `3253f21f` → `67caa621`. "Local, not
  pushed" for it corrected at `POTATO_HANDOFF.md` :33, `PORTAL9_SCOPE_AND_HANDOFF.md` :16-17 and P9_AUDIT_FINAL_CHANGES
  §1 (:178-179). Kept as written: run A8's block (its tag on `f3a4db60` was never pushed), `AUDIT_CHANGELOG.md` (am-6)
  and (am-7), and this log's (am-7), records of what those runs saw.
- **Item 2 (AF-174):** `git rev-parse 3fe7f7b7:<path>` vs `67caa621:<path>`: `tools/portal9-deploy`,
  `tools/deploy-config`, `tools/portal9-eventscan` differ (run A8, `71b22b5d`, `d6b6a83e`); `tools/portal9-broadcast`,
  `foundry.toml`, `src`, `script`, `lib` equal. So the scope is the tree at `67caa621`. Row 5, AF-48 and
  `DECISIONS_TREE.md` §6 say so; `DECISIONS_REGISTER.md` has no scope entry. M's ruling unchanged.
- **Item 3 (AF-175):** `audit_problems` (`tools/portal9-deploy:305-306`) refuses anything but `[0-9a-f]{40}`. Runbook
  row 16 and the report §5.3 step 1 say so, with today's value `67caa621fed53c2586a66d9d6df3e415ba30d76e`.
- **Checks:** `make pytests` deploy-config 324, eventscan 62, crank replay 6, check-reqs 18, mutate 12;
  `tools/check-reqs --strict` PASS (119 / 119; 32 / 32); `make audit-index` 0 misses (851); `make session-log` ok;
  the nine `AUDITED_PATHS` diffs against `67caa621` empty; `git ls-remote --tags origin "portal9-audit-*"` unchanged
  (`-10-14`, `-10-19`, `-10-21` → `67caa621`).
- **Found, not fixed:** none. The 21 rows not final stand with their owners (§4.14).

## 2026-10-25 (am-9) — P9 audit final, run A12: Portal 9's price routes after run A11 (AF-176…AF-183)

- **Branch:** `portal9/audit-final-1`, from `ce96e4b9` (run A10); `git status` clean at the start; not pushed; no tag
  made, moved or deleted. Untouched: the root `SESSION_LOG.md`, `contracts-portal9/src/` (`git diff 3fe7f7b7 HEAD --
  contracts-portal9/src` empty; the 18 predicted addresses unchanged), `~/argus/p9-af-keeper` (keeper run B11 was
  working there; the rehearsal used a separate clean worktree of `0220297c`, made with `git worktree add` and removed at
  the end) and the site worktree (read only). **Changed audited paths:** `contracts-portal9/script`,
  `tools/deploy-config`, `tools/portal9-deploy`, `tools/portal9-broadcast`, `tools/portal9-eventscan`: the next
  hand-off tag's audit scope includes them. RPC: `ARC_RPC_URL` (the official host) through `--rpc-url arc`; it serves
  10,000-block `eth_getLogs` ranges and 429s about every second request, so the full measurement ran at about one
  request per second (3,319 s for 5,248 requests; the v4 `Initialize` scan 2,207 chunks once).
- **Brief:** M's run-A12 brief (2026-10-25): WETH not admitted at deploy (I2 reversed for WETH only), EURC's second
  TWAP pool (PRICE-1 reversed for EURC only), build all three: the factory enumeration in `measure.py`, a canary fallback
  in the tooling, a runbook procedure for adding or replacing a price pool.
- **Commits:** `5fe844f6` (item 1, WETH out at deploy), `243ecc15` (item 2, the WETH admission procedure, `price_pools.py`,
  `verify_batch.py`'s price-pools kind), `1f477c6c` (item 3, EURC's second pool: the re-measured configs, the generated
  constants, the spec line, register DR-C-107 and DR-C-108; `7af169ad`, its follow-up: the IA3 fixtures `test/ia/fixtures/j-*`
  regenerated from the new config, found by `make test`), `09ce25ec` (item 4, the enumeration, the cardinality guard,
  `LOG_CHUNK`, `remeasure.py routes`, the v4 pool index), `817341cb` (item 5, the canary manifest, `--skip-unpriced`, the
  drained-quote path, the manifest in every later step), `b0907906` (item 6, runbook §6.5), `71afa269` (item 7, the
  rehearsal's regenerated `.anvil` set and fixtures, runbook §9 (A12)), and the records commit (item 9; item 8 is report
  only). Items 1 and 3 share one re-measure: commit 1 carries `measure.py`'s `NOT_AT_DEPLOY` and the count pins, commit 3
  the regenerated configs and constants, so `make ci` is green from commit 3 on, not between.
- **Item 1:** `NOT_AT_DEPLOY["WETH"]` with run A11's reason; the config keeps WETH (`admitAtDeploy` false,
  `notAdmittedReason`, its pool measured); `CheckPortal9` counts the config's admitted quotes; bundle 1 29 calls; eight
  canaries at Safe tx nonces 3–10, the fund 11, the claims 12, the unpause 13 (`nonce()` 14); the funding rows, the
  deploy-scripts report, every test that pinned seven or nine. No basket uses WETH (USDC/EURC, USDC/ARGUS).
- **Item 2:** runbook §6.4 with the exact calls and their argument sources (the temp config's `quotes.WETH`);
  `price_pools.py bundle --quote WETH --admit`; `verify_batch.py` kind "price pools" (`pool_rule_problems`).
- **Item 3:** the v3 fee-500 EURC/USDC pool `0x6fd5F2fb831940DcD61A98c5B3aCB7D8C6f3bFc1` (`getPool(EURC, USDC, 500)`;
  44,287 hex chars of code and cardinality 1,000 at the pin, observation 0 at ts 1790703274, ceiling 999 s: enough
  history for the 600 s floor). Both configs re-measured at the pin with the fixed head 24,004,120 (the cache was empty).
  Diff (`remeasure.py diff`, 65 changed values): EURC's second pool (window 960 s, floor 517,077,775,894; at the pin
  $45,957 balances, cost $1,129 to move 5% over the window, flagged as not reaching $10,000, headroom 15.8), EURC's price
  1125575077889346560 → 1125687641025010880 (the two-TWAP mean) and `minCrankRaw` 888435 → 888346, `maxDeviationBps`
  0 → 25, WETH's `admitAtDeploy` and `notAdmittedReason`, the EURC-derived bUSDC-EURC unit 444217 → 444173 (and its
  expected value), the flags (two new EURC v3 lines), the head check's rows for the new pool, `rpc.methods` (the
  generator's text). **Every other quote's values unchanged.** The anvil config: the same 65 (its `_standIns` header
  kept: `keep_inputs` re-heads a rehearsal config). `arc_constants.py --write-sol`: `Quote("EURC", …, 25)`,
  `Quote("WETH", …, false, false, 0, 0)`, 8 `pricePools()` rows. The spec's "7 price pools" line amended in place.
- **Item 4:** the enumeration (v3 fee tiers 100/500/3000/10000, Aero spacings 1/50/100/200/2000/10, the hookless v4
  pools: 261 of 241,180 `Initialize` logs from the PoolManager's deployment block 1,948,056, cursor 24,004,120 in
  `docs/portal9/deploy/portal9-v4-pools.json`); 280 pools scored at the pin (8 routed): every winner is the committed
  route; the candidates are not eligible (cardinality ≤ 1, dust, or v4 cross-checks); the cardinality guard;
  `LOG_CHUNK` 10,000; `remeasure.py routes`; 14 tests in `test_measure.py`, 2 in `test_remeasure.py`.
- **Item 5:** `CanaryPortal9.s.sol` `_buildSet` / `_quotes` (the skip list, the manifest), `tools/portal9-deploy bundle
  --skip-unpriced`, the manifest and `canary-manifest --drop`, `tools/portal9-broadcast` (12.5's nonce from the
  manifest), `tools/portal9-rehearsal` (counts and nonces from the manifest), `verify_batch.py` and the eventscan
  (skipped / dropped excluded); runbook §6.3 (the drained-quote path, step 5) and its stop table, §8; 7 tests in
  `test_portal9_deploy.py`, 3 forge tests, 2 eventscan tests; 28 mutants (`deploytools-a12.json`).
- **Item 6:** runbook §6.5, the six steps.
- **Item 7:** `tools/portal9-rehearsal --fresh all` on a fresh anvil 1.7.1 fork of Arc at 23,926,200 with a clean worktree of the keeper at `0220297c` (Node 24.21.0; `git worktree add`, removed after), 3 min 57 s, every step passed in one attempt: bundle 1 29 calls (2,338,555 gas), stage A 17 tx 38,232,544 gas and stage B 9 tx 5,386,836 gas (unchanged), `CheckPortal9` 256 / 0, the manifest 8 canaries (6 quotes + 2 baskets, 0 skipped), eight canary Safe transactions at nonces 3–10 (11.21–11.84M gas), the fund at 11 (6 transfers), `PORTAL9_CANARY_CONVERGED 8/8` after 100 blocks, the keeper's `rehearse-p9` `expectedLaunches` 8 (from the config's admitted quotes and baskets) = 8 discovered = the manifest's count, 30 passes, 0 refusals, 71 sends all proved, the claims at 12, the unpause at 13 (`nonce()` 14); the `.anvil` set regenerated (the WETH canary files removed, the manifest added, both anchor sheets regenerated against the fork), the predicted file byte-identical (runbook §9 (A12))
- **Checks:** `forge build --force -D warnings` 342 files ok, 1,442 s solc (1,445 s wall), max resident 8.74 GB, peak
  footprint 4.11 GB; `make test` 71 suites, 693 / 693 (234 s); `make ci` (`ARC_RPC_URL` set) passes, 6 min 12 s; `make
  test-fork` 26 suites, 198 / 199 in the first pass (53 s; `test_deployScripts_launchEveryQuoteAndBasket` on an endpoint
  `-32603`), the one re-run alone PASS (4.4 s): 199 / 199; `make pytests` deploy-config 358, eventscan 64, crank replay 6,
  check-reqs 18, mutate 12; `tools/check-reqs --strict` PASS (119 / 119; 32 / 32); `make audit-index` 0 misses (864 rows,
  §34); `make mutate-check` 40 lists, 461 mutants; `pymutate --check` 10 lists, 257 mutants, all valid; `make session-log`
  ok (the frozen blob `90ece721`); `git diff 3fe7f7b7 HEAD -- contracts-portal9/src` empty; the 18 predicted addresses
  (`portal9-predicted-addresses.anvil.json`) byte-identical to `3fe7f7b7`'s.
- **Item 8 (report only):** keeper `0220297c`: `keeper/scripts/rehearse-p9.ts:102`; `keeper/test/rehearse-p9.test.ts:15,
  :17-18, :26, :33, :63, :139`; `keeper/docs/FOLLOWUP_2026-10-12.md:163, :171, :175`; `keeper/docs/GK-15_DRIVER.md:5`;
  nothing outside `keeper/` on that branch. Site `f7618e8d`: §4.16's AF-183 list (its copies of this branch's older
  files). The keeper's `p9:price-liquidity-warn` and `p9:route-thin` do not exist at `0220297c` (`p9:price-liquidity`
  and `p9:deeper-pool` do).
- **Found, not fixed:**
  1. The official host rate-limits bursts (a 429 about every second request): a first enumeration costs ~55 min; the
     cursor and the cache make re-runs fast. `measure.py --no-enumerate` skips it.
  2. The keeper's `rehearse-p9` expects one launch per admitted quote and basket from the config: a skipped or dropped
     canary makes its count differ from the manifest's until the keeper reads the manifest (AF-183, M / the dev team).
  3. The committed configs' `rpc.methods` text lacked `eth_getCode` (the generator writes it since IA-R3b); now written.
  4. `test/ia/fixtures/j-*-config.json` are hand-maintained copies of the committed config plus one deviation each, so a
     re-measure silently strands them until `make test` fails at `_requireMeasuredPins` (regenerated here, `7af169ad`); a
     generator for them would remove the step.
  5. `_quotes` in the fork test harness points at no manifest (`_manifestPath` override): a committed production manifest
     with a skipped canary would otherwise change the fork tests' canary set.

## 2026-10-25 (am-10) — P9 audit final, run A13: keeper runs B11 and B12 reconciled, the manifest's chain and Safe, the hand-off tag `portal9-audit-2026-10-25` (AF-184…AF-201)

- **Branch:** `portal9/audit-final-1`, from `6660bfaf` (run A12); `git status` clean at the start; not pushed; **the
  annotated tag `portal9-audit-2026-10-25` made on the tip after the records commit, local, not pushed**; no earlier tag
  moved (`-10-14`, `-10-19`, `-10-21` as they were, the last two on `origin`). Untouched: the root `SESSION_LOG.md`,
  `contracts-portal9/src/` (`git diff 3fe7f7b7 HEAD -- contracts-portal9/src` empty; the 18 predicted addresses
  byte-identical), `contracts-portal9/script/`, `~/argus/p9-af-keeper` (read with `git -C`; the rehearsal and the keeper
  checks used a clean temporary worktree of `14a9c77d`, `git worktree add`, `npm ci` 17 packages, removed at the end) and
  `~/argus/p9-af-site` (read only; tip `f7618e8d`). **Changed audited path:** `tools/portal9-deploy` (item 1), so the tag's
  audit scope is its tree: `src/` = `3fe7f7b7`'s, `script/` and `tools/deploy-config` as changed by runs A12 and A13. RPC:
  `ARC_RPC_URL` (the official host) on anvil's argv and through `--rpc-url arc`; never printed.
- **Brief:** M's run-A13 brief (2026-10-25): close out the price-route work and make the next hand-off tag (seven items).
- **Commits:** `141ac79f` (item 1, the manifest's `chainId` and `safe`), `a4464b38` (item 2, the runbook lines that predate
  keeper run B12), `94894fd8` (item 3, keeper runs B11 and B12 reconciled: §4.17), `31e0c4fd` (item 4, the rehearsal with
  the final keeper), and the records commit (item 6; item 5 is the checks, item 7 the tag).
- **Item 1:** `tools/portal9-deploy` `canary_manifest` writes `chainId` and `safe` from the config (`manifest_identity`:
  a positive integer and a non-zero address, never typed or defaulted); `cmd_bundle` checks them against the RPC's
  `eth_chainId` and every canary batch's `chainId` / `createdFromSafeAddress` before writing (`manifest_identity_problems`);
  `load_manifest(path, cfg)` requires both keys and refuses another chain or Safe (case-insensitive), so an A12 manifest is
  refused by name; `--drop` keeps them (`dict(man)`; pinned); `print_plan` shows them. The committed `.anvil` manifest
  regenerated by item 4's rehearsal (`chainId` 5042, `safe` the rehearsal Safe `0xa9bf…95c5`; nothing else changed). Tests:
  `CanaryManifest` `test_A13_*` (4) and the extended `test_load_manifest_refuses_a_missing_or_short_file`; mutants
  `deploytools-a13.json` (8). The keeper's driver at `14a9c77d` checks `chainId` (5042) and `safe` (the bindings' Safe)
  when present (`manifestPopulation`, `scripts/rehearse-p9.ts:187-190`): its test file passes 12 / 12 in the clean
  worktree, and the rehearsal's report (`expectedLaunchesFrom` `manifest`) is its acceptance of the new manifest.
- **Item 2:** runbook §6.3 (the skipped-quote path and step 5's dropped-canary path) and the 12.7 row: since keeper run B12
  (`dc11cd59`) the keeper's `rehearse-p9` takes its expected launches from the manifest; the old text struck through, the
  new dated. `AUDIT_CHANGELOG.md` (am-9)'s AF-183 paragraph carries the dated note. Runbook §9 (A12)'s record of the
  `0220297c` driver kept as written.
- **Item 3:** keeper tip `14a9c77d`; the twelve commits confirmed (`git -C ~/argus/p9-af-keeper log -1 <sha>` each): B11
  `3eb75d53`, `c06397f7`, `9aeb6415`, `b004d36e`, `030c283f`, `382950ed`; B12 `be0953e0`, `0ec0f851`, `f4f57519`,
  `432ded6b`, `dc11cd59`, `14a9c77d`. §4.17: AF-184…AF-188 (B11), AF-189…AF-192 (B12), the found-not-fixed items
  AF-193…AF-197 (OPEN, M: the v4 in-range notional's ±2 % span; the band fallback at `maxDeviationBps` 0; no
  native-currency v4 candidates; the unlaunched quote's TWAP guard at the route cadence, HANDOFF's #7 (the brief's #6);
  the backfill's estimated pass count and the route alerts' silence about an incomplete backfill); A12's rows AF-180,
  AF-181, AF-182 annotated, AF-183 DONE in part (the keeper side by `f4f57519` and `dc11cd59`; the site's lines OPEN,
  Potato). The site tip is still `f7618e8d`: a grep of `docs/portal9/site/*.md` for seven / nine / eight / six quotes or
  canaries, Safe tx nonces, `maxDeviation`, two TWAP pools and the fee-500 pool finds nothing but
  `SITE_SPEC_FOR_POTATO.md:777` (a WETH seed) and `APPENDIX_B_PR144_LOGIC.md:42`'s unrelated "eight rules": the site spec
  itself pins none of the changed counts, as run A12's item 8 said.
- **Item 4 (runbook §9 (A13)):** `tools/portal9-rehearsal --fresh all`, `REHEARSAL_KEEPER_ROOT` the `14a9c77d` worktree,
  Node 24.21.0, `FOUNDRY_SKIP` every `test/` directory but `test/rehearsal`. **Two attempts**: attempt 1 (01:48 UTC) stopped
  at step `usdc`, the fork's first upstream account fetch answering `-32603 internal error` (the official host); the anvil
  was stopped, its state removed, a fresh fork started. Attempt 2 (01:50–01:54 UTC, 3 min 53 s wall) passed every step:
  the predicted file equals the recomputed predictions; stage A 17 tx 38,232,544 gas, `prewire` 36 / 0, stage B 9 tx
  5,386,836 gas; bundles 1–2 at Safe tx nonces 0–1 (2,338,555 and 2,966,090 gas); `CheckPortal9` 256 / 0; the manifest
  8 canaries (6 quotes + 2 baskets), 0 skipped, built at block 23,926,252, **chain 5042, Safe `0xa9bf…95c5`**; eight canary
  Safe transactions at nonces 3–10 (11.21–11.84 M gas), `allowance(Safe, Portal)` 0 after each; the fund at 11; 240 trades;
  `PORTAL9_CANARY_CONVERGED 8/8` after 100 blocks; **the keeper's driver: `expectedLaunchesFrom` `manifest`, 8 expected =
  8 discovered, 30 passes, 0 refusals, 71 sends all proved** (`crankBuy` 8, `crankLiquidity` 8, `pushTreasury` 8,
  `claimDividendsFor` 9, `claimCreatorLeg` 8, `redeem` 8, `distribute` 8, `withdraw` 14; all five duties on each launch);
  the claims at 12 (the Safe's USDC 1,169,622,756 unchanged); eight dry runs ok; the unpause at 13, `nonce()` 14.
  **Diff against A12's committed set:** the manifest gained `chainId` and `safe` (and its `_comment` says so), nothing
  else; the keeper report gained the driver's `expectedLaunchesFrom`, `canaryManifest`, `canaries`, `skippedCanaries`,
  `droppedCanaries` (new `actionId`s and `finishedAt`, the same 71 sends and journal); the eight canary batches and the
  fund batch with their sidecars differed only in fork-time values: the launch deadline word (1791572849 → 1791572689),
  the price-dependent amounts the fork's clock moves (the EURC opening buy 44,421,737 → 44,419,516 and its `minTokensOut`,
  the ARGUS / XAUM / EURC seeds and approvals, the baskets' mint amounts and terms hashes, the fund's five transfer
  amounts) and so `meta.checksum`; the USDC, GBPA and cirBTC batches in the deadline alone; the claims batch unchanged.
  **Committed:** the manifest, the keeper report, the log (the aborted attempt's four-line section included). **Not
  committed:** the batches and sidecars (restored to A12's, so both anchor sheets and `test_runbook.py`'s pin stand), the
  anvil config (the run writes the created Safe, its creation tx and the stand-in signers into it; restored), the run's
  `.sqlite` and Safe-state files (removed).
- **Checks:** `forge build --force -D warnings` 342 files ok, 1,441.7 s solc (1,444 s wall), max resident 9.91 GB,
  peak footprint 4.11 GB; `make test` 71 suites, 693 / 693 (241 s); `make ci` (`ARC_RPC_URL` set) passes, 392 s (6 min 32 s: session-log, build
  with no warnings, sizes unchanged (Portal 21,254, PartsFactory 22,930, LaunchMath 13,070), test 693 / 693 in 251 s,
  reqs-strict, audit-index, pytests);
  `make test-fork` 26 suites, 199 / 199 in the first pass (48 s; no endpoint-only failure to re-run); `make pytests`
  deploy-config 362 (358 + 4), eventscan 64, crank replay 6, check-reqs 18, mutate 12; `tools/check-reqs --strict` PASS
  (119 / 119; 32 / 32); `make audit-index` 0 misses (869 rows, §35's 5; checked again on the records commit);
  `make mutate-check` 40 lists, 461 mutants; `pymutate --check` 11 lists, 265 mutants, all valid; `make session-log` ok
  (the frozen blob `90ece721`); the keeper, read-only in the `14a9c77d` worktree (Node 24.21.0): `npm run typecheck`
  clean, `npm test` 776 tests, 775 pass, 0 fail, 1 skipped (90.6 s), the worktree clean after; the site selector check
  (`OUT=` this build's `out/`) 79 checked, 0 not matching; `git diff 3fe7f7b7 HEAD -- contracts-portal9/src` empty; the
  18 predicted addresses byte-identical to `3fe7f7b7`'s.
- **Item 6:** `POTATO_HANDOFF.md` (the run-A13 block: the heads, the tag, the scope, the backfill), `PORTAL9_SCOPE_AND_HANDOFF.md`
  (the run-A13 bullet), `OPEN_QUESTIONS_FOR_POTATO.md`, `PORTAL9_VESTING_VAULT.md`, `PORTAL9_DECISIONS_CHANGELOG.md` (the
  "Since" lines), `DECISIONS_TREE.md` §6 (the external auditor's scope), `PORTAL9_DEPLOY_SCRIPTS_REPORT.md` (`$AUDIT`),
  `P9_AUDIT_FINAL_CHANGES.md` (§1, AF-48, AF-174, AF-175, §4.17's AF-200 / AF-201, the counts, §6, §8), `AUDIT_CHANGELOG.md`
  (am-10), `AUDIT_TEST_INDEX.md` §35 (5 rows), this entry. **The keeper's first v4 backfill** (about 3,230 passes, about
  27 h, at the default 1,000-block chunk; about 324 at a 10,000-block range) is to run during the keeper's `SEND=0` shadow
  period, before deploy day.
- **Item 7:** the annotated tag `portal9-audit-2026-10-25` on the tip after the records commit (its name free locally and on
  `origin` first: `git ls-remote --tags origin 'portal9-audit-2026-10-25*'` empty); its message lists the contracts head (this records commit, in full), keeper `14a9c77d`, site `f7618e8d`, the spec
  v2.32, the changelog (am-10), that `src/` is identical to `3fe7f7b7` while `script/` and `tools/deploy-config` changed
  (runs A12, A13), that it supersedes `portal9-audit-2026-10-21` (on `origin`, not moved), and the rows still WAITING,
  INPUT or OPEN with owners (§4.17); `git cat-file tag portal9-audit-2026-10-25` shows it, the run's final report gives
  the tag object's hash. Not pushed.
- **Found, not fixed:**
  1. The official host answered `-32603 internal error` to the fresh fork's first account fetch once (attempt 1); the
     retry on a fresh fork passed. Same class as run A12's `test_deployScripts_launchEveryQuoteAndBasket` endpoint failure.
  2. The regenerated canary batches differ from the committed ones in fork-time values on every run (deadline, prices),
     so a rehearsal that changes nothing real still rewrites 18 files and both anchor sheets fall stale; a run that only
     re-anchors (or a comparison tool that ignores the fork-time words) would make "commit only real changes" mechanical.
  3. `portal9-keeper-rehearsal.anvil.json`'s `canaryManifest` is an absolute path (the driver records the path it read);
     a relative path would make the fixture machine-independent (keeper, M / the dev team).
  4. The keeper's `HANDOFF.md` "Run B11" numbers its found items 1–8; the brief's "#6" (the unlaunched quote's TWAP guard)
     is HANDOFF's #7 (its #6 is the spot-priced fresh candidate). §4.17's AF-196 names both.
  5. `verify_batch.py`'s and the eventscan's manifest loaders read `skipped` / `dropped` only and do not check `chainId` /
     `safe` (the batch's own chain and Safe are verified against the config there); `tools/portal9-deploy`'s loader does.


## 2026-10-26 (am-11) — P9 audit final, run A14: the preflight after bundle 1, the stale hand-off lines, the hand-off tag `portal9-audit-2026-10-26` (AF-202…AF-208)

- **Branch:** `portal9/audit-final-1`, from `95c04a77` (run A13, `portal9-audit-2026-10-25`); `git status` clean at the
  start; not pushed; **the annotated tag `portal9-audit-2026-10-26` made on the tip after the records commit, local, not
  pushed**; no earlier tag moved (`-10-14`, `-10-19`, `-10-21`, `-10-25` as they were). Untouched: the root `SESSION_LOG.md`,
  `contracts-portal9/src/` (`git diff 3fe7f7b7 HEAD -- contracts-portal9/src` empty; the 18 predicted addresses
  byte-identical), `contracts-portal9/script/`, `~/argus/p9-af-keeper` (read with `git -C`; the rehearsal and the keeper
  checks used a clean temporary worktree of `14a9c77d` in the session scratch directory, `git worktree add`, `npm ci` 17
  packages under Node 24.21.0 from Homebrew's `node@24`, removed at the end) and `~/argus/p9-af-site` (read only; tip
  `f7618e8d`, its `recompute-selectors-c6.py` run against this build's `out/`). **Changed audited paths:**
  `tools/deploy-config` (item 1) and `tools/portal9-broadcast` (text only, item 2d). RPC: `ARC_RPC_URL` was not set in
  this session's environment; the official host was taken from `tools/deploy-config/rpc.py`'s `OFFICIAL_ENDPOINTS`
  (`export ARC_RPC_URL=$(python3 -c '… print(rpc.OFFICIAL_ENDPOINTS[0])')`, never typed) and used on anvil's argv and
  through `--rpc-url arc`; `ARC_RPC_URL_2` unavailable (the paid node), so no `--rpc-url-2` run; never printed.
- **Brief:** M's run-A14 brief (2026-10-26): one tooling defect and the stale lines a hand-off review found, the checks,
  a new hand-off tag (four items).
- **Commits:** `327dd934` (item 1, the preflight after bundle 1), `0174e008` (item 2, the stale lines), `8fb56356` (item 3,
  the rehearsal and the extension end to end), and the records commit (item 4's documents; the tag after it).
- **Item 1 (AF-202):** `tools/deploy-config/preflight.py` `--safe-nonce N` (default 0): `expected_safe_nonce(n, approval)`
  accepts N above 0 only when the approval record beside the config is an extension approval (`approve --extension`
  wrote `extension`), else 0 with a refusal by name (a normal approval, no approval, a rehearsal config, an unreadable
  file, a negative N); `live_problems(..., safe_nonce)` requires `nonce() == N` exactly (the mismatch names the resume);
  `main` passes the gated value. Tests `test_remeasure.py` `A14PreflightSafeNonce` (5); deploy-config 367 / 367. Mutants
  `deploytools-a14.json` (7) + F17 re-pointed: 8 / 8 KILLED (each run of the 367-test suite about 62 s). Runbook §2, §3.2
  (the block reads N with `cast call … nonce()`), the deploy-scripts report §5.3 step 1, `tools/deploy-config/README.md`.
- **Item 2 (AF-203…AF-206):** (a)–(h) as the brief lists them, each struck through and dated; (i) AF-194 corrected (XAUM,
  ARGUS and GBPA are band 0 at deploy), §4.8 row 8 and Q-17 corrected, the second venues reported from the committed
  files (no second TWAP pool for XAUM, GBPA or WETH; run A12's enumeration found every non-route candidate not
  eligible; hookless v4 QUOTE/USDC pools in `portal9-v4-pools.json`: XAUM 16, GBPA 3, WETH 20, ARGUS 132; no depth
  committed) and left as M's decision (AF-204, OPEN); (j) the v4 backfill's timing corrected in `POTATO_HANDOFF.md`,
  `PORTAL9_SCOPE_AND_HANDOFF.md`, AF-189, AF-197, AF-201 (keeper `monitor-runner.ts:36`, `crank.ts:89-95`,
  `handoff-check.ts:216-219` read at `14a9c77d`: the backfill starts at the `MONITOR` step after stage B; AF-205); (k) C3:
  no contracts-branch document still calls it open; keeper `HANDOFF.md` §D row C3 and `docs/CUTOVER_RUNBOOK.md` §A.1
  do, report-only (AF-206). **The sweep** (seven quotes, nine canaries, WETH at deploy, EURC on one pool, nonces 3–11 /
  12 / 13 / 14, `67caa621` / `portal9-audit-2026-10-21` as current, outside struck text): fixed `AUDIT_PACKAGE_DRAFT.md:210`,
  `DECISIONS_TREE.md:397`, `DECISIONS_REGISTER.md:186` and the DR-OPS-10 heading, `REQUIREMENTS.md` R-QR-4's ruling note,
  `PORTAL9_DEPLOY_SCRIPTS_REPORT.md:18`, the runbook header's AF-12 line. **Left as they are, with the reason:** runbook §9's
  (A12), (A6b), (A6), (final), (ai), (ah), (ag), (V5), (j), (g) tables and §6.3's dated A7 note (dated rehearsal records);
  the report's dated AF-12 note (:213) and run-A5 note (:608) and its `MAP`/history lines; `PORTAL9_SCOPE_AND_HANDOFF.md`'s
  (final) rehearsal table (:1070–1086) and its superseded-tag lines; `V5.md:142`, `TOOLING_D1.md:14, :75`,
  `PORTAL9_P1A_REPORT.md`, `PORTAL9_P1A_FIXES.md`, `PORTAL9_DEPLOY_CONFIG_PROPOSAL.md` (phase reports of their day);
  `DECISIONS_REGISTER.md:1538` (a dated 2026-10-16 note) and DR-OPS-10's body (marked history); `P9_AUDIT_FINAL_CHANGES.md`
  §3.1's I2 ruling row, AF-71, AF-138 and §6's run-A5 rehearsal row (dated records); `POTATO_HANDOFF.md:121` (already
  annotated by run A12); the `IA_*` and mutation reports' "9/9" (unrelated counts).
- **Item 3 (AF-207):** `forge build --force -D warnings` 342 files ok, 1,468.5 s solc (1,471 s wall), max resident 9.09 GB,
  peak footprint 4.11 GB; `make test` 71 suites, 693 / 693 (269 s); `make ci` (`ARC_RPC_URL` set) passes, 401 s (6 min 41 s:
  session-log, build with no warnings, sizes unchanged (Portal 21,254, PartsFactory 22,930, LaunchMath 13,070), test
  693 / 693 in 257 s, reqs-strict, audit-index 869 rows / 0 misses at `0174e008`, pytests 467); `make test-fork` 26 suites,
  199 / 199 in the first pass (169 s; one suite 127 s on the official host); `make pytests` deploy-config 367 (362 + 5),
  eventscan 64, crank replay 6, check-reqs 18, mutate 12; `tools/check-reqs --strict` PASS (119 / 119; 32 / 32); `make
  audit-index` 0 misses (874 rows, §36's 5; checked on the records commit); `make mutate-check` 40 lists, 461 mutants;
  `pymutate --check` 12 lists, 272 mutants, all valid; `make session-log` ok (the frozen blob `90ece721`); the keeper,
  read-only in the `14a9c77d` worktree (Node 24.21.0): `npm run typecheck` clean, `npm test` 776 tests, 775 pass, 0 fail,
  1 skipped (90.0 s), the worktree clean after; the site selector check 79 checked, 0 not matching; `git diff 3fe7f7b7
  HEAD -- contracts-portal9/src` empty; `script/` unchanged since `portal9-audit-2026-10-25`.
  **The rehearsal** (runbook §9 (A14)): three attempts on fresh anvil 1.7.1 forks at 23,926,200 (`127.0.0.1:8571`, Node
  24.21.0, the keeper worktree at `14a9c77d`): attempts 1 and 2 (`--compute-units-per-second 100`) stopped at step `usdc`
  on the official host's `-32603 internal error` at the fork's first account fetch (the host refuses bursts: probed by
  hand, five spaced `eth_getTransactionCount` answers, then five refusals in a burst); attempt 3 at
  `--compute-units-per-second 25` (11:49–11:53 UTC, 3 min 51 s) passed every step: stage A 17 tx 38,232,544 gas, stage B
  9 tx 5,386,836, bundle 1 2,338,555, bundle 2 2,966,090, `check` 256 / 0, the manifest 8 canaries (6 + 2, 0 skipped) with
  chain 5042 and Safe `0xa9bf…95c5`, **byte-identical to the committed one**, eight canary Safe transactions at nonces
  3–10 (11.21–11.84 M gas), the fund at 11 (327,237), 240 trades all status 1, `PORTAL9_CANARY_CONVERGED 8/8` after 100
  blocks, the keeper's driver `expectedLaunchesFrom` `manifest`, 8 = 8, 30 passes, 0 refusals, 71 sends all proved, the
  claims at 12 (844,020; the Safe's USDC 1,169,633,256 unchanged), eight dry runs ok, the unpause at 13 (60,544),
  `nonce()` 14. **The extension end to end** on the same fork at `nonce()` 14, in a temp copy of the `.anvil` config:
  `freshness` 810 blocks old; `extend` 23,926,200 → 23,927,010, one line; `approve --by M --extension` on a copy without
  `_standIns` (`--baseline` the copy before): 25 pinned values exact, `extension.measuredAtBlock` 23,927,010; `remeasure
  check` PASSED; `preflight.py --safe-nonce 14` offline: the option accepted (15 refusals, all the rehearsal config's
  stand-ins and "no --rpc-url"); with a normal approval: `--safe-nonce 14 above 0 is accepted only after bundle 1 … not an
  extension approval`; `--rpc-url` on the loopback: refused before any request (RA-T-3); the live Safe checks run in
  process against the fork (the official-endpoint and local-node guards left in the list): at 14 no nonce refusal, the
  code hash, `VERSION()`, owners, threshold and creation transaction verified; at 0 exactly `the Safe's nonce() is 14, not
  0: it has executed a transaction before bundle 1 (gate check 15)`. **Committed:** the log (attempt 3's section). **Not
  committed:** the eight canary batches and the fund batch with sidecars (calldata words and checksums only; the claims
  batch unchanged), the keeper report (71 `actionId`s and `finishedAt` only), the anvil config (restored), the run's
  `.sqlite` and Safe-state files (removed); the manifest and the predicted file did not change.
- **Item 4 (AF-208):** `POTATO_HANDOFF.md` (the run-A14 block; row 5's scope), `PORTAL9_SCOPE_AND_HANDOFF.md` (the run-A14
  bullet), `OPEN_QUESTIONS_FOR_POTATO.md`, `PORTAL9_VESTING_VAULT.md`, `PORTAL9_DECISIONS_CHANGELOG.md` (the "Since"
  lines), `DECISIONS_TREE.md` §6, `PORTAL9_DEPLOY_SCRIPTS_REPORT.md` (`$AUDIT`), `P9_AUDIT_FINAL_CHANGES.md` (the header,
  Contents, §1's tag (run A13's paragraph moved from §2 D-1, where run A13 had left it, to the tag bullet), AF-48, AF-174,
  AF-175, §4.18 (AF-202…AF-208, the not-final list of 29 with owners, the counts: 187 rows, DONE 153, CLOSED 5, DONE in
  part 5, INPUT 2, WAITING 2, OPEN 20), §6, §8), `AUDIT_CHANGELOG.md` (am-11), `AUDIT_TEST_INDEX.md` §36 (5 rows), this
  entry; then the annotated tag `portal9-audit-2026-10-26` on the tip (its name free locally and on `origin` first: `git
  ls-remote --tags origin 'portal9-audit-2026-10-26*'` empty), message as run A13's: the contracts head in full, keeper
  `14a9c77d`, site `f7618e8d`, spec v2.32, changelog (am-11), `src/` identical to `3fe7f7b7`'s, the paths changed since
  `portal9-audit-2026-10-25` (`tools/deploy-config`, `tools/portal9-broadcast` text, the documents), the rows still
  WAITING, INPUT or OPEN with owners (§4.18); `portal9-audit-2026-10-25` not moved. Not pushed. The run's final report
  gives the tag's commit hash.
- **Found, not fixed:**
  1. The official host answers `-32603 internal error` to bursts of account reads at the pinned block (two of three
     fresh-fork attempts failed at the first account fetch; a lower `--compute-units-per-second` passed). anvil's
     `--fork-retry-backoff` does not retry a `-32603`. A rehearsal note for the next run: start anvil at 25 CU/s.
  2. `preflight.py` never runs its live checks against a loopback node (RA-T-3, by design), so the extension's live
     nonce check can only be rehearsed in process on a fork, as §9 (A14) did; the CLI path is production-only.
  3. The `.anvil` canary batches and the keeper report change on every rehearsal in fork-time values and ids only (A13's
     finding 2 again); a comparison tool that ignores those words would make "commit only real changes" mechanical.
  4. Run A13 had placed its §1 tag paragraph in `P9_AUDIT_FINAL_CHANGES.md` under §2 D-1's "Background" instead of §1's
     tag bullet; moved in this run's records commit.
  5. `tools/deploy-config/fixtures/safe141-runtime.json` holds the factory and the singleton but not the SafeProxy runtime,
     so a main-level preflight test cannot serve a canonical proxy code from a fixture; `A14PreflightSafeNonce` answers
     the stub's code hash through the module's `keccak256` name instead (test only).
  6. `ARC_RPC_URL_2` (the paid node) is not available in this environment, so no `--rpc-url-2` command was run; the
     preflight's `--rpc-url-2` path is covered by the unit tests only.

## 2026-10-26 (am-12) — P9 audit final, run A15: Andrew's round 6 recorded, keeper run B13 reconciled, his runbook rules, the native-USDC canary path on Circle's Arc Foundry, the two-pool EURC basket's gas (AF-209…AF-248)

- **Branch:** `portal9/audit-final-1`, from `cc6a2b41` (run A14, the commit tagged `portal9-audit-2026-10-26`); `git status`
  clean at the start; not pushed; **no tag made or moved** (`git ls-remote --tags origin 'portal9-audit-*'` on 2026-10-26:
  `-10-14`, `-10-19`, `-10-21`, `-10-25` (`6f486d99` → `95c04a77`) and `-10-26` (`7c1533f2` → `cc6a2b41`) are on `origin`;
  run A14 recorded the last two as local). **No audited path changed:** `git diff cc6a2b41 HEAD --` over
  `contracts-portal9/foundry.toml`, `src`, `script`, `lib`, `remappings.txt`, `tools/portal9-deploy`,
  `tools/portal9-broadcast`, `tools/deploy-config`, `tools/portal9-eventscan` is empty, so `$AUDIT` stays `cc6a2b41`; `git
  diff 3fe7f7b7 HEAD -- contracts-portal9/src` empty, the 18 predicted addresses byte-identical. Untouched: the root
  `SESSION_LOG.md`, `~/argus/p9-af-keeper` (read with `git -C` at `bbade053`; the rehearsals and the keeper checks used a
  clean temporary worktree of `bbade053` in the session scratch directory, `git worktree add`, `npm ci` under Node 24.21.0,
  removed at the end) and `~/argus/p9-af-site` (read only; `f7618e8d`, its `recompute-selectors-c6.py` run against this
  build's `out/`). RPC: `ARC_RPC_URL` was not set in the session; the official host was taken from `rpc.py`'s
  `OFFICIAL_ENDPOINTS` (never typed), used on each anvil's argv and through `--rpc-url arc`; `ARC_RPC_URL_2` unavailable.
- **Brief:** M's run-A15 brief (2026-10-26): six items, one commit each, prefixed "Portal 9 audit-final (run A15)"; stop any
  item that needs an audited path.
- **Commits:** `75a2b635` (item 1), `e57a166e` (item 2), `b5f7d3fe` (item 3), `c6dde1ff` (item 4), `f6955738` (item 5), and
  the records commit (item 6).
- **Item 1 (AF-209…AF-230):** §4.19 records Andrew's round 6 as he wrote it (heads, tools, verdict, results, what it does not
  cover: the canary manifest and its nonce plan, `--skip-unpriced` / `--drop`, `price_pools.py` and the WETH / price-pool
  batches, `preflight --safe-nonce`, the six-quote eight-canary set and EURC's second pool, the mutation runner's
  `--no-fork`, the keeper's route monitoring, v4 backfill and manifest-driven driver and B13's items, the compose
  secrets layout, site run C7); one row per finding with its owner; AF-47 (none of his evidence is committed, from `R2` or
  round 6: searched the tree, every branch and both worktrees), AF-123 (his report does not mention the fork-backed
  mutation run), AF-130 (his Docker hour at `e84f5648` predates the compose change; B13 could not run Docker).
- **Item 2 (AF-231…AF-244):** B13's eleven items with their commits; its found-not-fixed list, one row each; found #12: a
  dated run-A15 note in DR-OPS-20 (item 2 and its Risk line), the register's Top-10 row 9, `POTATO_HANDOFF.md` (b) item 4,
  `PORTAL9_DECISIONS_CHANGELOG.md`'s DR-OPS-20 copy, `DECISIONS_TREE.md`'s K2 row and runbook §10: the old keeper's cranks
  stop at the cutover, its Portal 8 dividend pushes keep running until the keeper's holder census is proved (M, 2026-10-26,
  following O1; the proof: keeper `docs/CUTOVER_RUNBOOK.md` §0 item 5). `PORTAL9_SCOPE_AND_HANDOFF.md` made no such claim;
  `POTATO_HANDOFF.md:383` ((n), 2026-10-07) is a dated record and stays. AF-206 DONE by B13 `eff39bfd`.
- **Item 3 (AF-211…AF-215, AF-222…AF-229):** runbook §3.1 step 5 (O2; `verify_batch.py` measured: its selector-keyed ABI
  index names `0x095ea7b3`'s inputs `spender` / `value` from `ArgusV6Basket`'s ERC-20 ABI and lists `ArgusV6TakeoverDesk`
  among seven contracts, so a desk `approve(EURC, 7)` prints `{'spender': <EURC>, 'value': 7}`: reported, audited path);
  §3's cap paragraph and §6.5 step 2 (O3 / R1); §6.6 new (O5, O6; R9's fee note); §1 row 14; `DISCLOSURES.md` D-2 and D-1's
  R5 row; `OPEN_QUESTIONS_FOR_POTATO.md` §6, Q-22…Q-29 (S1–S4, C1, R2, R3, R4 with item 5's figures, O4's placement) and
  the summary rows; R6: the runbook row 12.5, both USDC mock headers (`test/arc/ArcUsdcPrecompiles.sol`: the blocklist item
  rewritten from the Arc Foundry trace, `transferFrom` STATICCALLs `0x1800…0001` `isBlocklisted(address)` `0x8e204c43`
  once on the spender, `transfer` not at all, the proxy's `isBlacklisted` forwards, and from docs.arc.io: a transfer whose
  sender or recipient is blocklisted reverts, pre-mempool rejection, the `Blocklisted` / `UnBlocklisted` events; the from /
  to enforcement is the Native Coin Authority's and is not modelled; `test/rehearsal/ArcUsdcAnvilStandIn.sol`),
  `tools/portal9-rehearsal`'s step comment, `POTATO_HANDOFF.md:191`, `DECISIONS_TREE.md:437`, DR-D-43 / DR-D-47 / DR-OPS-35,
  the changelog's copies, `V5.md` §8, each dated; **left as dated records:** `PORTAL9_R18_REHEARSAL.md` D1, the spec v2.32
  N2 and C2 lines (the spec changes at the next bump), the AF-10 / AF-18 rows' history; **audited paths, reported only:**
  `script/CanaryPortal9.s.sol:103-105`, `:974-980`, `:1103-1108`, `tools/portal9-broadcast:25` and `usdc_main`'s docstring
  (true of the pinned forge they run under). R7: the owners' gas 5 USDC (the native fork's 21 gwei: ~0.24 USDC a canary
  execution, 14 executions). R8: `ArcUsdc.deal6` sets; `give6` adds; the eleven plain-amount callers take `give6`;
  `test/arc/fork/ArcUsdcDeal6Fork.t.sol` 2 / 2; `make test-fork` 28 suites 204 / 204. The `REHEARSAL_USDC=native` mode
  (item 4's) is in the same file.
- **Item 4 (AF-245, AF-246):** Arc Foundry v0.8.0-2 (`circlefin/arc-foundry`, release 2026-09-18; foundry 1.7.1-dev
  `d497bee`; the macOS arm64 archive's sha256 `90e3eefb…db87` equal to the published `.sha256`) extracted into
  `~/.arc-foundry/v0.8.0-2/bin/` as `arc-forge` / `arc-cast` / `arc-anvil`, never on PATH (`which forge` stays
  `~/.foundry/bin/forge` 1.7.1); the binaries needed Homebrew's `libusb` (installed). Probe on an `arc-anvil` fork at
  23,926,200 (port 8572; `web3_clientVersion` `anvil/v1.7.1`, `anvil_nodeInfo.network` `arc`, hardfork Zero6, base fee 20
  gwei): a holder's `transfer` of 1 USDC status 1, 73,746 gas, the 18-decimal log from `0xffff…fffe` then the 6-decimal
  one from `0x3600…0000`, native balances moved; `debug_traceCall` (callTracer) of `transfer`: `DELEGATECALL` the
  implementation → `CALL 0x1800…0000` `0xbeabacc8`; of `transferFrom`: one `STATICCALL 0x1800…0001` `0x8e204c43` with
  the spender, then the move; `eth_simulateV1`, `anvil_mine`, `anvil_setBalance` answered. **The native rehearsal**
  (port 8573, 25 CU/s, keeper `bbade053`): 15:07–15:09 UTC to 12.4 in one pass; the first forge trade round refused
  `vm.isFile` on the mode's temp manifest in `$TMPDIR` (foundry.toml's `fs_permissions`): moved beside the real manifest
  (the tool's one fix); `trade` to `unpause` 15:09–15:12 UTC on the same fork. Figures: runbook §9 (A15) (stage A
  38,232,544; stage B 5,386,836; bundles 2,343,358 / 2,992,608 (the real implementation's reads); `check` 256 / 0; the
  manifest byte-identical; eight canaries 3–10 (USDC 11,201,096 … bUSDC-ARGUS 11,438,739); the fund 314,312; forge 8 × 15
  tx for the five non-USDC canaries; `run_usdc_buys`: the dry run read 3 canaries (`PLAN`, `DRYRUN` lines; approve
  estimates 55,772; 55,832 / 55,831 / 45,933; 55,820 / 49,466 / 45,933), then 24 buys status 1 (blocks 23,926,430–
  23,926,554), the Safe's nonce 12 read before every round, `wait_next_block` satisfied by `anvil_mine`; converged 8/8 at
  200 blocks; the keeper `expectedLaunchesFrom` `manifest`, 8 = 8, 30 passes, 0 refusals, 71 proved (8 `crankBuy`, 8
  `crankLiquidity`, 8 treasury, 9 dividend, 8 creator, 8 redeem, 8 distribute, 14 withdraw); claims at 12 (839,422 gas; the
  Safe's USDC 1,169,633,256 unchanged); dry runs 8 / 8; unpause at 13 (60,544); `nonce()` 14). **The plain rehearsal**
  (port 8574, `--hardfork prague`): attempts 1 and 2 (25 CU/s) stopped at `usdc` and `gas` on the host's `-32603`; attempt 3
  (15 CU/s, 15:15–15:19 UTC) passed to 12.6, then the keeper's driver `discovery head regressed` (the native run's
  `portal9-keeper-rehearsal.anvil.sqlite`, cursor 23,926,760, still beside the report: removed); `crank` to `unpause`
  15:19–15:20 UTC: (A14)'s figures, 240 buys, 71 proved, `nonce()` 14. **Committed:** the log's two sections. **Not
  committed:** the canary and fund batches and sidecars (words only), the keeper report, the anvil config (restored), the
  `.sqlite` and Safe-state files (removed); the manifest, the predicted file and the configure, baskets and claims batches
  unchanged. **The fork suites on `arc-forge`** (its own `out/arc`, `cache/arc`; cold build 342 files, 1,466 s, 9.6 GB):
  28 suites, 204 / 204, 99.6 s (a first run with `--match-path` after the build reported "Nothing to compile" and ran no
  test; the new test files compiled on the next invocation, 543 s; then the run above). `.github/workflows/portal9.yml`:
  the `arc-fork` job. The hand-off lines that said `canary-trade-usdc`'s first run is the deploy (DR-D-47, the changelog,
  AF-18, AF-109) say what this run proved, and what stays deploy day's (the CLI's production gates, the wallet flag, the
  official host).
- **Item 5 (AF-247):** `test/fullline/fork/BasketEurcTwoPoolGas.t.sol`, 3 / 3 (`FullLineForkBase`'s two hooks virtual):
  cold `priceUsd(bUSDC-EURC)` 164,117, `refreshBondPrice(bUSDC-EURC)` 110,717 (EURC alone 160,797 / 107,581), unchanged by
  the cap; a sparsely traded bUSDC-EURC launch: lowest passing 114,268 (buy) / 104,668 (sell), first latch 455,000 /
  452,500 at 150,000, 670,000 at 350,000, 832,500 at 500,000; the worst launch shape 13,273,224 (`launch`) / 13,003,392
  (`launchWithPermit`, 5 USDC fee), ±240 across the caps. 150,000 is enough for the two-pool EURC basket: no config change.
- **Item 6 (AF-248):** §6 "Run A15's checks": `forge build --force -D warnings` 344 files ok, 1,458.8 s solc (1,462 s wall), max resident 10.09 GB, peak footprint 4.13 GB; `make test` 71 suites 693 / 693 (265 s); `make ci` passes
  (421 s: test 693 / 693 in 277 s, audit-index 874 / 0 at `f6955738`); `make test-fork` 28 suites 204 / 204 (47 s); `make pytests` 367 / 64 / 6 / 18 / 12; `tools/check-reqs --strict`
  PASS 119 / 119, 32 / 32; `make audit-index` 879 rows, 0 misses (checked on the records commit); `make mutate-check` 40
  lists, 461; `pymutate --check` 12 lists, 272; `make session-log` ok; the keeper in the `bbade053` worktree: typecheck
  clean, `npm test` 798 / 797 / 0 / 1 skipped (92.1 s); the site selectors 79 / 0; the audited-path diffs empty.
  Records: `P9_AUDIT_FINAL_CHANGES.md` (the header, Contents, §1's tag note, §4.19 with the not-final list of 44 and the
  counts 227 / DONE 175 / CLOSED 8 / DONE in part 5 / INPUT 2 / WAITING 2 / OPEN 35, §6, §8), `AUDIT_CHANGELOG.md`
  (am-12), `AUDIT_TEST_INDEX.md` §37 (5 rows), `POTATO_HANDOFF.md` and `PORTAL9_SCOPE_AND_HANDOFF.md` (the run-A15
  blocks), this entry.
- **Found, not fixed:**
  1. The rehearsal's `--fresh` moves the Safe-state file aside but not the keeper's `portal9-keeper-rehearsal.anvil.sqlite`;
     a second rehearsal in the same checkout against a fresh fork then fails at `crank` with `discovery head regressed`
     (the store's cursor is past the new fork's head). Remove the `.sqlite` between runs (done here); a `--fresh` that
     moves it aside too is a tool change for a later run.
  2. The official host's `-32603` under bursts again (two plain attempts; the native run had just used the host); 15
     CU/s passed. `anvil --fork-retry-backoff` does not retry it.
  3. `tools/deploy-config/verify_batch.py` decodes a TakeoverDesk `approve(token, appId)` as ERC-20 `approve(spender,
     value)` (AF-211): a `tools/deploy-config` change is M's (it moves `$AUDIT`); the runbook rule covers the signer.
  4. `script/CanaryPortal9.s.sol` and `tools/portal9-broadcast` say forge or revm "cannot" run the USDC precompile without
     "plain Foundry" (AF-226): audited paths, reported.
  5. `arc-forge test --match-path …` right after `arc-forge build` into the same `--out` reported "Nothing to compile" and
     ran no test once (the new test files were not in that build); the next invocation compiled them and ran everything.
     The `arc-fork` CI job builds and tests in one checkout, so it does not meet this; noted for a local run.
  6. The tags `portal9-audit-2026-10-25` and `-10-26` are on `origin` (pushed after run A14 recorded them as local): the
     hand-off blocks of runs A13 and A14 still say "local, not pushed"; the run-A15 blocks and §1 say where they are.
  7. The spec's lines for R2–R5, R9 and R6's N2 / C2 wait for the next bump (the standing rule, §4.7); nothing in v2.32
     was edited.
  8. The native rehearsal's keeper report, batches and anvil config were regenerated and not committed (fork-time values
     only), as in (A14): the comparison tool (A14's found #3) would still help.

## 2026-10-27 (am-13) — P9 audit final, run A17: GBPA out and EURC on its Uniswap v3 pool after Aero's full launch, the runbook after the move, both rehearsals, the hand-off tag `portal9-audit-2026-10-27` (AF-249…AF-268)

- **Branch:** `portal9/audit-final-1`, from `ba11555e` (run A15); `git status` clean at the start; not pushed. **The
  hand-off tag `portal9-audit-2026-10-27`** (annotated, local) on this branch's tip after this records commit (its full
  hash: `git rev-parse portal9-audit-2026-10-27^{}`, and the tag message); `portal9-audit-2026-10-26` not moved (`git
  ls-remote` on 2026-10-27: `-10-25` `6f486d99` → `95c04a77` and `-10-26` `7c1533f2` → `cc6a2b41` on `origin`).
  **Audited paths changed:** `contracts-portal9/script` (the generated constants, three comments and one check label),
  `tools/deploy-config` (`measure.py`, the README, nine test files), `tools/portal9-broadcast` (the fallback
  `USDC_SAFE_NONCE` 11 and its text), `tools/portal9-eventscan/tests`; so the new tag is the new `$AUDIT`. `git diff
  3fe7f7b7 HEAD -- contracts-portal9/src` empty; the 18 predicted addresses byte-identical. Untouched: the root
  `SESSION_LOG.md`, `~/argus/p9-af-keeper` (read with `git -C` at `1a29cae1`, run B14; a clean temporary worktree of it in
  the session scratch directory for both rehearsals, `npm ci` under Node 24.21.0, removed at the end), `~/argus/p9-af-site`
  (`f7618e8d`, read only: its app code names neither the old EURC pool nor GBPA). RPC: `ARC_RPC_URL` exported from
  `rpc.py`'s `OFFICIAL_ENDPOINTS` (never typed), on each anvil's argv and through `--rpc-url arc` / `rpc.py`; every RPC
  user serial; the forks at `--compute-units-per-second 25`.
- **Brief:** M's run-A17 brief and rulings (2026-10-27): five items, one commit each, prefixed "Portal 9 audit-final (run
  A17)". Read-only runs A16 / A16b's figures (their scratch notes outside the repo) are the source of AF-255…AF-261.
- **Commits:** `35a1f0c3` (item 1), `77b08823` (item 2), `5cf05676` (item 3), `60f108e0` (item 4), and the records commit
  (item 5).
- **Item 1 (AF-249):** `NOT_AT_DEPLOY["GBPA"]`; both configs re-measured at the pin with the fixed head 24,004,120 from the
  cache (2 requests): GBPA's `admitAtDeploy`, its reason and the comment only; the constants; every pin of six quotes or
  eight canaries (forge: `ArgusV6DeployConfig`, `ArgusV6DeployScripts`; Python: arc_constants, measure, remeasure,
  verify_batch, portal9_deploy, portal9_broadcast, eventscan); the IA3 `j-*` fixtures regenerated by a script that first
  reproduced the old ones byte for byte; the rehearsal's funding; the docs.
- **Item 2 (AF-250):** `ROUTES["EURC"]` the v3 pool alone, band 0; both configs re-measured at the pin (153 requests,
  serial); `remeasure.py diff`: 89 changed values, all EURC's or derived; every other quote unchanged. Register DR-C-109
  (both rulings); the count table recounted (it had missed run A12's two entries); the spec's R-QR-4 table and §10 step
  4 (which still said seven quotes after run A12) dated in place. `BasketEurcTwoPoolGas` follows the committed route.
- **Item 3 (AF-251…AF-264):** runbook §6.4 generalised, §6.5's primary-pool rule, §3.2's expected deploy-day `--accept`
  list (computed offline from A16b's measurements file by `measure.build_config` and `remeasure`'s bands: four values),
  §4.20 with runs A16 / A16b, AF-204's swapped pools corrected, the "local, not pushed" tag lines dated.
- **Item 4 (AF-265…AF-267):** the plain rehearsal 14:46–14:50 UTC and the native one 14:55–14:59 UTC, each every step in
  one attempt (runbook §9 (A17)); the `.anvil` set from the plain run, both anchor sheets re-made against its fork; each
  run's `.sqlite` and Safe state moved out of the repo. Checks: build 344 files ok (1,486.5 s solc); `make test` 693 / 693;
  the chain's first `make ci` stopped at pytests (`test_portal9_deploy.py`'s manifest count 8) and its `make test-fork`
  had 202 / 204 (the checker case's Aero Lite reader for EURC's pool 0; one `-32603` from the host): both fixed, then
  `make test-fork` 204 / 204 and `make ci` passing (418 s); pytests 368 / 64 / 6 / 18 / 12; audit-index 880 / 0;
  mutate-check 461; pymutate 272.
- **Item 5 (AF-268):** the hand-off documents name the tag and how to get its hash (runbook header and §1 row 16, the
  deploy-scripts report §5.3 step 1, `POTATO_HANDOFF.md`, `PORTAL9_SCOPE_AND_HANDOFF.md`, `OPEN_QUESTIONS_FOR_POTATO.md`,
  `PORTAL9_DECISIONS_CHANGELOG.md`, `DECISIONS_TREE.md`); `P9_AUDIT_FINAL_CHANGES.md` header, §1, §4.20's not-final list
  (50) and counts (247 rows), §6, §8; `AUDIT_CHANGELOG.md` (am-13); `AUDIT_TEST_INDEX.md` §38; this entry.
- **Found, not fixed:**
  1. The keeper (`1a29cae1`) rates `p9:price-liquidity` on a drained primary `warn` while another route pool prices, and
     its bond-refresh duty drops a `(0,false)` simulation with no alert (AF-253): a keeper item for a later run.
  2. EURC's TWAP-guard candidate on an approved venue at A16b's head is its old Aero Lite pool at $29,330, under keeper
     B14's default `autoMinUsd` $30,000 (AF-264): the automatic guard may find nothing for EURC on deploy day.
  3. `measure.py` enumerates only Uniswap v3, Aero Lite and the v4 index: Aero's new factory `0x7F83` is invisible to the
     admission table, and nothing measures how many positions make up a pool's liquidity (run A18).
  4. Run A16b needed its own serial RPC client (single-address 2,000-block `eth_getLogs`, ≥ 1.2 s apart) to measure at a
     recent head through the official host; `measure.py`'s own client was not used for that. The deploy-day re-measure
     and the fresh check within a day of the deploy may meet the same limits (run A18 or deploy prep).
  5. `tools/portal9-rehearsal --fresh` still does not move the keeper's `.sqlite` aside (A15's found #1); done by hand.
  6. With EURC on one pool, no test on the committed config exercises a two-pool basket constituent any more
     (`BasketEurcTwoPoolGas` now measures the one-pool route; run A15's two-pool figures stay the record).
  7. `DECISIONS_TREE.md` has no rows for DR-C-107…DR-C-109 (run A12 added none either).
  8. The keeper's own tests and the site selector check were not re-run (nothing in either repo changed in this run);
     nor the fork suites on `arc-forge`.

## 2026-10-28 (am-14) — P9 audit final, run A18: keeper run B14 recorded, Aero's full-launch CL factory as a post-deploy price venue (the tooling, the venue batch, the fork test, the bytecode check, the planned route changes), a concentration rule stopped before it gates, the official host's limits in `rpc.py`, the hand-off tag `portal9-audit-2026-10-28` (AF-269…AF-298)

- **Branch:** `portal9/audit-final-1`, from `f74f4dea` (run A17, tag `portal9-audit-2026-10-27`); `git status` clean at the
  start; not pushed. **The hand-off tag `portal9-audit-2026-10-28`** (annotated, local) on this branch's tip after this
  records commit (its full hash: `git rev-parse portal9-audit-2026-10-28^{}`, and the tag message); no earlier tag moved.
  RPC: `ARC_RPC_URL` exported from `rpc.py`'s `OFFICIAL_ENDPOINTS` (never typed; on each anvil's argv, as run A17, since
  anvil reads its fork URL from no variable); every RPC user serial and one at a time (the run's scratch client and then
  `rpc.py` itself at >= 1 s, `eth_getLogs` at most 2,000 blocks and one address, backoff to 10 min; forge and the forks
  at 25 CU/s). Untouched: the root `SESSION_LOG.md`, `contracts-portal9/src`, `~/argus/p9-af-keeper` (read with `git -C`
  at `1a29cae1`; a clean temporary worktree of it for the rehearsals, removed at the end), `~/argus/p9-af-site`.
- **The hard rule held:** `git diff f74f4dea HEAD -- docs/portal9/deploy` is empty but the runbook (both configs, the
  predicted file, bundles 1–2, the seven canary batches, the fund and claims, the manifest, both anchor sheets, the v4
  index, the rehearsal log); `-- contracts-portal9/src` empty; the generated constants' `priceVenues()` byte-identical.
  The pin re-measure from the cache (fixed head 24,004,120) gave both configs byte-identical after items 2, 4 and 8.
- **Commits:** `10e4e628` (1), `93db7ba0` (2), `6da78ca7` (3), `5b63564d` (4), `78e31916` (5), `481d4925` (6), `8483451b`
  (7), `2c75dd44` (8), and this records commit (9).
- **Item 1 (AF-269…AF-283):** B14's three items and record; ten found-not-fixed; AF-238 DONE; AF-204 and AF-264 updated
  (AF-264 recomputed offline from run A16b's measurements by the keeper's own rule: EURC v4 `0xeb0f…d1ae` $213,364 and
  ARGUS v4 `0xebde…1455` $35,501 chosen `v4Only`, XAUM none); the docs that said the guard venue is hand-set or H23
  optional.
- **Item 2 (AF-284):** `KNOWN_VENUES`, pinned at 28,173,121 (118 requests); 0x7F83 POST_DEPLOY everywhere refused at
  deploy; `measure.py` enumerates it.
- **Item 3 (AF-285):** `venues.py`, `verify_batch.py`'s venue kinds, runbook §6.7; 24 mutants, 24 / 24 killed (A18-9's
  first form was stillborn, an IndentationError: re-anchored to its whole `raise` and killed by the post-check test).
- **Item 4 (AF-286):** the three rules; at the pin EURC v3 (b) 0.48, XAUM (b) 0.993, GBPA (b) 0.0064 and (c) 0.95 fail,
  so by the brief's stop condition the rules are advisory columns, not `eligible`, until M rules on the defaults. A first
  block-weighted (c) let GBPA's dust stretch dilute the share (a fixture showed it): it is liquidity-weighted.
- **Item 5 (AF-287, AF-288):** the fork test at 28,173,121, 4 / 4; the bytecode check (CLPool 24,262, its library
  18,208, the factory 9,494 executable bytes identical; the metadata hash not reproduced).
- **Item 6 (AF-289), item 7 (AF-290):** runbook §6.5's four planned changes with their primaries; the keeper's
  monitor-file entry, checked against the keeper's parser; AF-253 and AF-264 as the next keeper run's items.
- **Item 8 (AF-291):** `rpc.py` serial by default; the head re-measure `measure.py --block 28184551 --no-head` on the
  official host: 18,002 requests in 18,112 s (19:24:28–00:26:20 UTC), no retry; its out-of-band list is AF-254's four.
- **Item 9 (AF-292…AF-294):** the rehearsals (runbook §9 (A18)): plain 00:29–00:33 UTC and native 00:36–00:39 UTC, each
  every step in one attempt (the native run's first fork stopped at its first funding transfer on the host's `-32014`;
  a fresh fork, then the full run); run A17's figures but the clock-dependent canary gas; the regenerated bundles 1–2,
  claims, manifest and predicted file byte-identical; nothing committed from them. An operator slip: restoring the
  `.anvil` set after the plain run, a failed one-liner before the copy let a `git checkout` run first, so the plain run's
  regenerated files were discarded unsaved (its stdout and the figures above were kept; nothing from it was to be
  committed). Checks: build 345 ok (1,475 s solc), `make test` 694 / 694, `make test-fork` 208 / 208, pytests 402 / 64 /
  6 / 18 / 12, check-reqs 119 / 119, audit-index 889 / 0, mutate-check 461, pymutate 296, `make ci` passes (470 s: session-log, build, sizes, test 694 / 694, reqs-strict, audit-index, pytests).
- **Found, not fixed:**
  1. The concentration rule does not gate eligibility (AF-286): M rules on its defaults.
  2. The event scan will read the approved `0x7F83` as an EXTRA venue (AF-295).
  3. `venues.py`'s withdrawal reads the config's quotes only (AF-296).
  4. An Aero Lite upgrade would make its new pools "not eligible" until the pins are re-measured (AF-297).
  5. The published source's metadata hash did not reproduce; the executable code matches (AF-298).
  6. On today's chain every `0x7F83` pool fails rules (a) and (b) (under 7 days old), and EURC's deepest pool there is one
     position at 92% of its in-range liquidity-time: §6.5 step 1's gate will not pass until that changes.
  7. A head re-measure on the official host is a 5-hour job (runbook §3.2); the paid node is still unmeasured.
  8. The keeper's own tests and the site selector check were not re-run (neither repo changed); nor the fork suites on
     `arc-forge`.

## 2026-10-28 (am-15) — P9 audit final, run A19: keeper run B15 recorded, M's concentration rule, Archery v3 read-only, B15's DEX-factory question; no audited path changed (AF-299…AF-329)

- **Branch:** `portal9/audit-final-1`, from `11030c23` (run A18, the tag `portal9-audit-2026-10-28`); `git status` clean
  at the start; not pushed. **No audited path changed**, so `$AUDIT` stays `11030c23` and no tag was made or moved:
  `git diff 11030c23 HEAD -- contracts-portal9/foundry.toml contracts-portal9/src contracts-portal9/script
  contracts-portal9/lib contracts-portal9/remappings.txt tools/portal9-deploy tools/portal9-broadcast tools/deploy-config
  tools/portal9-eventscan` is empty (the `lib` submodules at their recorded commits); only `docs/portal9` changed.
  RPC: `ARC_RPC_URL` exported from `rpc.py`'s `OFFICIAL_ENDPOINTS` (never typed, never on a command line); every read
  through `rpc.py`'s serial client from scratch scripts (at least 1 s apart, `eth_getLogs` at most 2,000 blocks and one
  address, backoff to 10 min), one client at a time; about 8,300 requests. Untouched: the root `SESSION_LOG.md`,
  `~/argus/p9-af-keeper` (read with `git -C` at `ec677d77`), `~/argus/p9-af-site`.
- **Commits:** `b8a043b8` (1), `c9163583` (2), `443a480a` (3), `1445ec0c` (4; committed before item 3 because item 3's
  census was still running), and this records commit (5).
- **Item 1 (AF-299…AF-313):** keeper run B15 at `ec677d77` (`340877e1`, `f0145e80`, `04996e39`): `0x7F83` in the example
  monitor file, `p9:deeper-pool-unapproved` (warn; expected at deploy for EURC's `0x6f57` and possibly cirBTC's `0x86a6`),
  a drained primary critical, `p9:bond-refresh-failed` (critical), the guard's keep floor (3/4 of the bar); 824 / 823 /
  0 / 1 skipped; nine found-not-fixed rows. AF-253, AF-273, AF-290 DONE, AF-274 CLOSED, AF-264 updated. Runbook §6.4,
  §6.5 (step 1, the primary-pool rule, "After §6.7"), §6.7; POTATO_HANDOFF, Q-17.
- **Item 2 (AF-314, AF-315; DR-C-110):** M's rule for every post-deploy route change: (a) 7 days, (b) 7-day harmonic
  minimum >= 0.25x the floor, (c) no position above 80%; advisory columns, no tool change; a failing deploy route shown
  to M. From A18's head: every deploy route passes; EURC's upgrade waits (0x6f57 at 0.92); WETH's `0xad5e` passes (c)
  (0.52) and needs (a), (b) on the day; GBPA waits (0.998; the brief's 95% is the pin figure of its Aero Lite pool).
  Runbook §3.2, §6.4 (the rule and table), §6.5, §6.7; README left as is (AF-315).
- **Item 3 (AF-316…AF-325):** Archery v3 at 28,229,236: a Velodrome Slipstream v1 fork (not Uniswap v3; not
  byte-identical to Aero's build), factory owned by one EOA, no source or audit published; the Uniswap v3 reader reverts
  on it, the Aero Lite reader reads it exactly (state-override `eth_call`; equal to the wei to the Python maths), so the
  registry would accept it as `AERO_LITE_TWAP`; WETH ($193k) and cirBTC ($227k) pools pass M's rule (c 0.63 each, by a
  full census), EURC's ($196k) fails; oracle capped at 659 s. Verdict: a candidate second pool for WETH behind Aero's
  `0xad5e`, band 25, Aero primary; adding it is a later audited run and M's decision.
- **Item 4 (AF-326):** `LineControl.dexFactories` (add-only) feeds only `Token.markPool`; the Zap has its own
  whitelist. Launch-token pools on `0x7F83` cannot be marked until it is listed. Recommended: list it as
  `CL_TICKSPACING` (at deploy by an audited run, or after by a new verified batch kind). Nothing changed.
- **Item 5 (AF-327, AF-328):** checks (§6 "Run A19's checks"): `make ci` passes; the runbook test 6 / 6. Records: §4.22,
  the not-final list (64: M 45, Potato 16, Andrew 3), the counts (308 rows: DONE 224, CLOSED 20, DONE in part 5,
  INPUT 2, WAITING 2, OPEN 55), §6, §8, the changelog (am-15), POTATO_HANDOFF and PORTAL9_SCOPE_AND_HANDOFF run-A19
  blocks, register DR-C-110.
- **Operator slips:** a first `markPool` gas probe sent `eth_call` with 10,000 gas, under the 21,000 intrinsic cost; the
  host's "intrinsic gas too low" answer was backed off as a transient error (2 s to 32 s) until the script was stopped
  and re-run at intrinsic + 10,000 / + 30,000. Item 3's 7-day measurement had no v4 pool, which made `measure.py` fetch
  the week's whole PoolManager log (AF-329).
- **Found, not fixed:**
  1. `measure.py`'s `A18` column applies run A18's stricter defaults (1.0, 0.5), not M's 0.25 / 80%; its README rule 7
     lacks the thresholds (AF-315).
  2. Rule (c) reads 0.0 for a pool whose liquidity predates the week (no information; a census was needed) (AF-315).
  3. `measure.py` scans every PoolManager log when it measures no v4 pool (AF-329).
  4. Archery's oracle cardinality caps its window at 659 s; a 5% move over 600 s costs about $4.6k (AF-322).
  5. Archery publishes no source; its bytecode was not compared with Velodrome's Slipstream source (AF-324).
  6. Archery's two WETH positions sit on its position manager; their holders are unknown and may be one LP (AF-321).
  7. No tool builds a later `addDexFactory` batch, and the list is add-only (AF-326).
  8. Not re-run (nothing they cover changed): `make test-fork`, the rehearsals, the mutation suites, the keeper's tests.

## 2026-10-28 (am-16) — P9 audit final, run A20: Archery v3 declined, `0x7F83` into LineControl's DEX factories after the unpause (step 12.11a); no audited path changed (AF-330…AF-337)

- **Branch:** `portal9/audit-final-1`, from `8ffe5bf9` (run A19); `git status` clean at the start; not pushed. **No
  audited path changed**, so `$AUDIT` stays `11030c23` (the tag `portal9-audit-2026-10-28`) and no tag was made or moved:
  `git diff 11030c23 HEAD -- contracts-portal9/foundry.toml contracts-portal9/src contracts-portal9/script
  contracts-portal9/lib contracts-portal9/remappings.txt tools/portal9-deploy tools/portal9-broadcast tools/deploy-config
  tools/portal9-eventscan` is empty; only `docs/portal9` changed. **No RPC** was read. Untouched: the root
  `SESSION_LOG.md`, `~/argus/p9-af-keeper` (read with `git -C` at `ec677d77`, branch `portal9/audit-final-1-keeper`),
  `~/argus/p9-af-site`.
- **Commits:** `579600d7` (1), `db97392c` (2), and this records commit (3).
- **Item 1 (AF-330; DR-C-111):** M's decision: Archery v3 is not a price venue (EOA owner and fee roles, no source or
  audit, a 659 s oracle so a 5% move over 600 s costs about $4.6k, unknown LPs). Revisit only with all four: matching
  published source (immutables masked), owner and fee roles on a multisig or timelock, a raised cardinality meeting the
  $10,000 target, DR-C-110 passing. WETH on Aero's `0xad5e…` alone. Runbook §6.7 "The venues considered"; AF-322,
  AF-324 CLOSED; the run-A19 Archery lines in both hand-offs annotated.
- **Item 2 (AF-331, AF-332; DR-C-112):** the reads: `addDexFactory(address,VenueKind)` `onlySafe`
  (`ArgusV6LineControl.sol:78-83`), `DexFactoryAdded(address indexed, VenueKind)`, add-only (one kind correction);
  `CL_TICKSPACING` = 2 (`ArgusV6Types.sol:44-49`, config `kindId` 2, `DEX_KIND_ID`, `Portal9ArcConstants.sol:167-172`,
  the keeper's `cl: 2`); `markPool` (`ArgusV6Token.sol:254-297`) permissionless, no time bound, reads the listing at
  the call: **a pool made on `0x7F83` before the listing can be marked after it; the gap does not matter for marking**
  (no stop). The keeper marks automatically for the factories in its `p9.yaml` `dexFactories`, once listed. Runbook:
  step 12.11a (`addDexFactory(0x7F83…, 2)` by hand in the Safe UI, to `.line.LineControl`, selector `0x21a8c1cc`, Safe
  tx nonce 13, `nonce()` 14 after; check `dexFactories` = (`true`, `2`)), §6's six-point signer checklist, the keeper's
  entry; 12.12, 12.13 at 14; §6.2, §6.3 step 5, §6.7, the header; report §5.3 step 11a. AF-305, AF-326 DONE.
- **Item 3 (AF-336, AF-337):** checks (§6 "Run A20's checks"): `make ci` at `db97392c` passes (355 s; 694 / 694, audit-index 889 / 0, pytests 402 / 64 / 6 / 18 / 12); the runbook test 6 / 6
  after each runbook edit. Records: §4.23, the not-final list (63: M 43, Potato 17, Andrew 3), the counts (316 rows:
  DONE 231, CLOSED 22, DONE in part 5, INPUT 2, WAITING 2, OPEN 54), §6, §8, the register (DR-C-111, DR-C-112; contracts
  112 / 60 ★, total 262 / 167 ★), the changelog (am-16), POTATO_HANDOFF and PORTAL9_SCOPE_AND_HANDOFF run-A20 blocks.
- **Operator slip:** item 2's first edit script inserted the AF-331…AF-335 table before an anchor that did not exist yet
  (it was skipped silently while the status edits applied); caught by a grep before the commit and inserted at §4.23's end.
- **Found, not fixed:**
  1. The event scan reports step 12.11a's `0x7F83` as `EXTRA dexFactories` (exit 1) in any range that includes it
     (AF-333; AF-295's class).
  2. `Escrow.claimDividendsFor(pool)` lets anyone push an unmarked pool's accrued dividends into the pool, where a CL or
     v3 pool strands them (AF-334; every unmarked pool, V-A-05's case).
  3. The keeper's production `p9.yaml` `dexFactories` values (the three deploy-time factories with their creation
     blocks, then `0x7F83`) are written nowhere; with none the keeper marks no pool (AF-335; the three creation blocks
     not read, no RPC).
  4. 12.11a is a hand-built Safe transaction: no tool re-derives or verifies it (the checklist is the control; a
     `verify_batch.py` kind would be an audited change).
  5. Pools of the canary tokens on `0x7F83` can exist from 12.3, not only from the unpause; they are marked after
     12.11a like any other (recorded in the runbook).
  6. Not re-run (nothing they cover changed): `make test-fork`, the rehearsals, the mutation suites, the keeper's tests.

## 2026-10-30 (am-17) — P9 audit final, run A21: Andrew's round 7 (T1–T6, R1–R7), step 12.11b, three rehearsals through 12.11a / 12.11b, keeper runs B16 / B16b recorded, the hand-off tag `portal9-audit-2026-10-30` (AF-338…AF-373)

- **Branch:** `portal9/audit-final-1`, from `3dbde45b` (run A20; confirmed after `git fetch`); not pushed. **Audited
  paths changed** (`contracts-portal9/script`, tests, `tools/`), `git diff 3fe7f7b7 HEAD -- contracts-portal9/src`
  empty. Untouched: the root `SESSION_LOG.md`, `~/argus/p9-af-keeper` (read with `git -C` / `git archive` at
  `0f5ee432`), `~/argus/p9-af-site`. No mainnet broadcast; no RPC URL typed on a command line (`ARC_RPC_URL` from
  `rpc.py`'s `OFFICIAL_ENDPOINTS`, exported; on anvil's own argv, as in A17 / A18); the official host serial.
- **Commits (one per item):** R1 `be68c0af`; T1 `b47ed073`; R2 `2e6ae6c9`; T6 `3e1747c0` (+ `a37fafd2`, `5e82de83`
  lint); T2 `0b130358`; T3 `3d3f61dd`; T4 `1c5a4579` (+ `e1ef66c7`, the test that kills A12-26); T5 `80f46d84`; R4
  `a0c49bc2`; R3 `abe20316`; R5 `8326742b`; R7 `58c1884b`; the rehearsals `e38d68b9`; the mutants `d1e19d96`; the audit
  index `8cabeeb5`; and this records commit (R6, runbook §9 (A21), §4.24, §6, §8, this log).
- **T1:** `canary-manifest --drop` moves no nonce: the dropped canary's nonce is consumed by a Safe rejection (CALL to
  the Safe, value 0, data `0x`), the claims batch is rebuilt at its own nonce, the replaced fund / claims files are
  `superseded` and refused by hash, and a drop is refused for an executed nonce (`--rpc-url` reads `nonce()`).
  `verify_batch.py` and `portal9-broadcast` read the manifest's dropped / skipped names. Runbook §6.3 step 5.
- **T2:** each quote's address and decimals pinned to the committed config (`arc_constants.quote_identity_problems`);
  the config's sha256 in the price-pools batch (`meta.portal9ConfigSha256`), the anchor row and `remeasure diff`.
- **T3:** `rpc.py` limits per endpoint: the official host ≥ 1 s apart, ≤ 2,000 blocks, one address, backoff, also when
  reached on fallback. **T4:** `admitted()` read on chain with `--rpc-url`, the source printed. **T5:** rule (c)
  seeds positions live at the window start; (b) and (c) compared unrounded, printed to 4 dp toward the fail. **T6:** the
  scan's and CheckPortal9's `post-unpause` stage (`--after 12.11a|12.11b`): exactly one `DexFactoryAdded` / one
  `PriceVenueSet`; third-party launches and trades listed, not failures (AF-333 DONE).
- **R1:** step 12.11b (`setPriceVenue(0x7F83…, AERO_LITE_TWAP, true)`) at Safe tx nonce 14, `nonce()` 15; 12.11a and
  12.11b in the manifest's plan; DR-C-113. **R2:** `portal9-deploy safe-tx-hash --step` (read-only; the Safe's own
  `domainSeparator` and `getTransactionHash` must agree); Andrew's `0x94d557be…694f` reproduced offline and on the
  rehearsal Safe; 12.11a stays by hand. **R3–R5, R7:** runbook and register (DR-C-114, DR-C-60 retired, AF-230 CLOSED).
- **The nonce table (runbook §3):** 12.2 `nonce()` 3; 12.3 nonces 3–9 → 10; 12.4 at 10 → 11; 12.5–12.7 at 11; 12.8 at
  11 → 12; 12.11 at 12 → 13; 12.11a at 13 → 14; 12.11b at 14 → 15; 12.12 / 12.13 at 15.
- **Rehearsals (runbook §9 (A21)):** plain, native and drop at the pin 23,926,200 with keeper `0f5ee432`; 12.11a
  79,036 gas, 12.11b 104,623 gas in all three; the drop's rejection 52,631 gas at nonce 4; deploy artefacts
  byte-identical to A18's (manifest: `fund.sha256` only). `venues.py evidence` at head 28,709,751: MATCHES.
- **Checks:** `make test` 698 / 698; `make test-fork` 208 / 208; `make ci` passes at `8cabeeb5` (audit-index 906 / 0;
  pytests 433 / 70 / 6 / 18 / 12); `mutate-check` 467, `pymutate --check` 329 valid; new mutants all killed
  (Python 38 / 38 after `e1ef66c7`, Solidity 6 / 6).
- **Tag:** `portal9-audit-2026-10-30`, object `456f351bcb799de85f5d7d4eba322d1f560a7cba` on
  `8cabeeb58ea7f83f965c696b1e3e92e670c5ac6a`; not pushed; no tag moved.
- **Found, not fixed:** keeper `0f5ee432`'s `rehearse-p9` refuses a manifest after a drop (needs consecutive canary
  nonces; AF-369, Potato). Not done: none. Disagreed or interpreted: R4 named `PricePoolSpec`, but the view returns
  `PricePool` (fixed against the ABI); several brief line numbers were off by a few lines; T2's "an approval" read as
  `remeasure approve` / `diff`; `verify` of the venue batch refuses at the pin (no code at `0x7F83` before 27,050,844),
  so the pins were read at the live head.

### Run B16 (keeper `0f5ee432`, copied from `keeper/HANDOFF.md` at that commit)

Andrew's round-7 report (2026-10-28, keeper `ec677d77`), eight items on `portal9/audit-final-1-keeper` from `ec677d77`
(run B15's record). Commits prefixed `Keeper audit-final (run B16)`, one per item, each with a test that fails before
the fix; not pushed. Keeper only; no RPC or network call (fakes and fixtures in every test); no URL on any command
line; no run against mainnet; Node 24 (24.21.0). The root `SESSION_LOG.md` is untouched; `contracts-portal9/` and
`tools/` are untouched; the contracts worktree (`~/argus/p9-af-contracts`, `portal9/audit-final-1` at `3dbde45b`, run
A20) was read with `git -C` and `grep` only (the token factory's CREATE2 prediction, `markPool`, the deploy config's
`admitAtDeploy`). No tag moved or created.

| Item | Commit | Change |
|---|---|---|
| 1 (High: an empty v3 tier aborted the route check) | `0e052d9e` | `StandardLiquidityMonitor.routeCandidates`: an approved venue's pool that cannot be verified or valued (an empty Uniswap v3 pool on an unused fee tier answers `slot0` zero: `twapGuard: zero spot price`, `monitor-liquidity.ts:171-177` through `usdFromSqrtPrice`) is skipped and named (`failed`: pool, venue, kind, tier, error); `prices()` raises **`p9:route-candidate-skipped:<quote>:<pool>`** (warn, a condition of the route check: pool, venue, kind, fee tier, reason). The floor and primary alerts (`p9:price-liquidity`, `p9:price-liquidity-warn`) are committed in their own transaction **before** the primary price is read or the candidates are listed (`monitor.ts` early commit), so nothing later can suppress them; the full commit writes the rest and resolves keys that left. Test: an empty v3 tier next to a drained primary (one-pool XAUM, two-pool cirBTC): the critical fires, the empty pool is named with tier 3000 and its reason, the check completes and the key resolves once the pool is initialised; a later dollar read throwing still leaves the critical. Three older tests that expected an approved candidate's failure to reject the check now assert it is skipped and named. |
| 2 (Medium, AF-334: pools paid before marked) | `68b99660` | **(a)** `P9Planner.poolGate`: before `claimDividendsFor(holder)` on a holder with code (`eth_getCode` at the plan's block), an `eth_call` of `token.markPool(holder)` from the keeper wallet (`markPool` is permissionless: the token checks `factory()`, LineControl's `dexFactories`, the pair and the factory's lookup, `ArgusV6Token.sol:262-297`): a mark that would succeed is planned **instead of** the payment (one target with the factory scan's mark); a holder that reverts the mark but answers `factory()` with a non-zero address is **not paid** and raises **`p9:unmarkable-pool:<token>:<holder>`** (warn); a contract with no `factory()` (a wallet, a Safe) and an account are paid; an RPC failure (not an answer) throws, nobody is paid that pass. Used by the crank's dividend duty and by the holder process (when it observes a P9 job and again at the send's block). **(b)** `module.plan` lists the marks first (before cranks and dividends), every pass. **(c)** one cursor per `dexFactories` entry, never restarted per launch (below). **(d)** 10,000-block windows where the endpoints take them, Arc's official host's serial rules otherwise (below). |
| 3 (Medium: keeper-api could not deliver alerts) | `d4b19f7d` | `deploy/compose.yaml`: keeper-api mounts `/etc/argus-keeper/secrets/webhook.json` at `/secrets/webhook.json` read-only (the webhook file only, no keystore), so the run B13 alert watchdog (`src/processes/api.ts:28`) delivers a frozen or dead crank's alerts. Test: every process under `src/processes` that builds the webhook (api, crank, holder, ledger; found from the source) has a compose service that mounts it read-only at `operations.json.example`'s `webhookFile`. The systemd unit and the single-container Railway service needed no change. |
| 4 (Medium: an unpriceable quote was silent) | `63f886da` | **`p9:quote-unpriced:<quote>`** (critical) whenever `priceUsd` is not ok (or 0), whatever the cause (pools under their floors, or two TWAPs outside the band with every pool deep, which raised nothing before: the route check fell back to the primary's spot, `monitor.ts:831-832`); the spot is context only (`spotUsd`, or `spotError`); committed with the floor alerts, so a primary with no spot cannot hide it. Test: two TWAPs apart on a deep two-pool route (critical, no floor alert), resolved when priced, and an empty primary. |
| 5 (Medium: the Portal 8 cutover) | `0e7fb24d` | **(a)** `p8SendStall`: a P8 crank tick whose every send was refused or dropped (or whose submit threw) is the stall `refused`, not a planned launch (`crank.ts:286-297`), so the preflight cannot say stoppable after every send was refused. **(b)** census caught-up by cursor lag: `caughtUp` counts cursors within `lagBlocks` of the head (`p8HolderLagBlocks`: one round of the census over every group at about two blocks a tick, doubled, at least 120), `atHead` keeps the old count (`p8/reader.ts:204-246`); 900 launches now report caught up. **(c)** `P8Runtime.plan`: the registry cursor (the crank's discovery head) may be within `P8_REGISTRY_HEAD_LAG_BLOCKS` (120) of the planning block either side; completeness stays the `launchCount` at the planning block; holder push mode no longer throws on every tick (`holders/p8.ts:50, :58`). **(d)** `docs/CUTOVER_RUNBOOK.md`: who pushes Portal 8 dividends, phase by phase (below), proof (1) by cursor lag, the preflight's new stall, and step 2's stop proof (below). |
| 6 (Low: a truncated `eth_getLogs` lost holders) | `09105cac` | `holderRescanTick` (`src/modules/holders/rescan.ts`): one launch at a time, one window of its `Transfer` logs a tick (one address per request, the census's span), from its origin up to the regular scan's cursor, launch by launch, then over again; a holder the regular scan never recorded is inserted and raised, **`holders:rescan-added:<module>:<token>`** (warn); a failing window **`holders:rescan-error:<module>`** (warn). Run by the holder process after each P9 holder tick and each P8 census tick. |
| 7 (Low: AR-5) | `dbd58bd8` | `ar5Revert` matches Arc's native USDC's `Error("Blocked address")` (the data and the message alone), `ar5.ts:33-52`. |
| 8 (docs) | `6aca4be6` | `TwapGuardBandError` (and its doc comment, `EXAMPLES.md`): "(EURC, XAUM and ARGUS at deploy; WETH and GBPA once admitted)", as the deploy config (`portal9-deploy-config.json`: EURC, XAUM, ARGUS one pool each, `admitAtDeploy` true; WETH, GBPA false). |
| 9 | (this record) | Checks below. |

**Item 2(c): can a launch token's address be known before Portal 9's deployment block? Yes, so the one-time backfill
applies.** The token factory and the Portal are CREATE2-deployed at addresses the deploy tool predicts from the
published config (`DEPLOY_RUNBOOK.md` stage A: "17 CREATE2 deploys … each address asserted equal to its
prediction"), and a token lands at CREATE2(tokenFactory, `keccak256(abi.encode(portal, launcher, tokenSalt))`,
`keccak256(creationCode ++ abi.encode(name, symbol))`) (`ArgusV6TokenFactory.sol:8-12, 39-45`): a launcher knows its
token's address before it launches, and before the deploy. A Uniswap v3 or Aerodrome CL factory creates a pool for an
address with no code. So a pool of a launch token can predate the deployment block. **Design:** the forward cursor
(`p9_anchors` `factory:<factory>`) starts at max(the factory's creation block, `p9.yaml` `fromBlock`; the deployment
block); each factory created before the deployment gets ONE one-time backfill from its creation block up to the
deployment (`factory-backfill:<factory>`), read only after every forward cursor is at the head (no backfill window is
read while a forward one is behind), and never again. Every `PoolCreated` of the factory is recorded with both tokens
(migration 024, `p9_factory_pools`), so a launch found later already has its candidates (the rows naming it; 006's
rows of the old per-launch scan are read too). A reorganised forward anchor drops that factory's rows since its start
and rescans (`p9-reorg:factory:<factory>`; the backfill is below the deployment and kept). The scan runs in its own
crank loop (`p9-factories`, 1 s), so its spacing never holds up a plan; a failing factory backs off 1 s, doubling, at
most 600 s, and stays in `p9-factory-scan` while it waits. `p9.yaml` `dexFactories` `fromBlock` is each factory's
**creation** block (the example says so; the production values are still AF-335, Potato's).

**Item 2(d): ranges and the official host.** `factoryScanPacing`: whenever an endpoint is `rpc.mainnet.arc.io` (the
pool may fail over to it at any request), the serial rules: 2,000-block windows, one address per `eth_getLogs` (each
request names one factory, no token filter), at least 1 s between the scan's requests (headers and approval reads
included), the backoff above, 8 windows a tick. Otherwise the widest range the pool's endpoints take now
(`logsRangeMax`, `KEEPER_RPC_CAPS` holds), at most 10,000, no spacing. Progress in `keeper_runtime` `p9:factory-scan`
(`behind` per factory and phase).

**Item 2: time to a launch's first markPool candidate, before and after.** The report's own parameters were not
available here, so Andrew's two cases were re-run on a fixed synthetic model (`test/audit-final-b16.test.ts`
`timeToCandidate`; the "before" figures from the same harness run against `ec677d77`'s `factories.ts`): four
configured factories (the three deploy-time ones and `0x7F83`), each created 100,000 blocks (about 14 h) before the
deployment block, the launch's pool created 3,000 blocks after it, the head 5,000 after it, every request (an
`eth_getLogs`, a header, an approval read) one second apart (the official host's serial rule):

| Launches | Before (`ec677d77`): requests (`eth_getLogs`), ticks | ≈ time at 1 s/request | After: requests (`eth_getLogs`), ticks | time |
|---|---|---|---|---|
| 7 | 14,948 (5,824), 104 | about 4.2 h | 28 (8), 1 | 27 s |
| 200 | 415,616 (166,400), 104 | about 4.8 days | 28 (8), 1 | 27 s |

Before, each (factory, launch) pair scanned from the factory's creation block in 1,000-block chunks with two
`eth_getLogs` each (both token orderings), so a tick cost 2 × launches × factories requests and a launch found later
started over; the time grows with the launches and with the blocks since the factory's creation (on Arc's real
factories, created millions of blocks before the deployment, weeks). After, it depends on neither: a pool created
after the deployment is found within the forward windows of the first tick (with 10,000-block windows: one window per
factory, no spacing). The first mark then goes out at that launch's next plan (`module.plan` lists marks first). The
one-time backfill below the deployment costs about ⌈(deployment − creation) / 2,000⌉ windows of three requests per
factory on the official host (25,000,000 blocks: about 10.4 h per factory), a fifth of that at 10,000 blocks, and
starts only once the forward cursors are at the head.

**Item 5(d): who pushes Portal 8 dividends, and the stop proof.** The runbook's §0 item 5 now has a phase table: the
old keeper pushes them through the shadow, the preflight and from `STOP` (its dividend schedule only, C2) until the
GK's census is caught up **by cursor lag** for a full day and proof (2) has passed; then `holderFile` `p8: true`, the
GK's holder wallets from their first clean rotation (proof (3)), and the old keeper's dividend schedule stopped right
after (a short overlap). **Whether the old keeper's crank and dividend sends share a wallet cannot be checked here**
(its code and wallets are not in this repo; C1 and C2 are Potato's). Because its dividend pushes keep running after
`STOP`, a shared wallet's nonce keeps moving, so step 2's proof is now **"no crank transaction since `STOP`"**:
`cutover-compare.ts shadow` prints `stopProof[]` per wallet (`crankSends`: every transaction that is not purely
Portal 8 `claimDividendsFor`, unclassified and reverted ones included; `p8DividendSends`; `sharesCrankAndDividends`;
`stopped`), and every `stopped` must be true; the old "`startNonce` = `endNonce`" rule is struck through and kept for
a wallet that pushes no dividends; a shadow over the 24 h before `STOP` shows whether a wallet shares.

**New config keys.** None. `p9.yaml` `dexFactories` `fromBlock` now means the factory's creation block (the scan
starts its forward cursor at max(it, `deploymentBlock`) and reads below the deployment once). New constants:
`OFFICIAL_SCAN_PACING`, `FACTORY_SCAN_SPAN_MAX`, `FACTORY_SCAN_BACKOFF_MAX_MS`, `P8_HOLDER_LAG_MIN_BLOCKS`,
`P8_REGISTRY_HEAD_LAG_BLOCKS` (120). Migration 024 (`p9_factory_pools`). No new environment variable.

**Alerts (§6).** New: `p9:route-candidate-skipped:<quote>:<pool>` (warn), `p9:unmarkable-pool:<token>:<holder>`
(warn), `p9:quote-unpriced:<quote>` (**critical**), `holders:rescan-added:<module>:<token>` and
`holders:rescan-error:<module>` (warn). Changed: `p9-factory-scan` (per factory, paced, backoff), `p9:ar-5:<target>`
(also "Blocked address"), `p9-reorg:factory:<factory>` (the subject is the factory, no longer factory:token). The §6
header recount: 84 rows, 96 key patterns (B15: 80, 91).

**Runtime and status surface.** `keeper_runtime`: `p9:factory-scan`, `holders:rescan:p9`, `holders:rescan:p8`.
`p9_anchors`: `factory:<factory>`, `factory-backfill:<factory>` (the old `factory:<factory>:<token>` rows are no longer
read or written). `p9_monitor_state` `prices:<quote>` gains `failed`. `/status` `p8Holders` gains `lagBlocks` and
`atHead` (`caughtUp` and `behind` by lag). `cutover-compare.ts shadow` gains `stopProof[]`; the preflight's reasons
can name the stall `refused`. A new crank loop, `p9-factories`. `/healthz` body unchanged.

**Checks (item 9; local; hosted CI still blocked, AF-28).** macOS, Node 24.21.0 (`/opt/homebrew/opt/node@24`), at
`6aca4be6`: `npm run typecheck` clean; `npm test > /tmp/b16-test.log 2>&1` exit 0: **839 tests, 838 pass, 0 fail, 1
skipped** (the real-snapshot import, as before), 90.8 s (run B15: 824, 823 pass, 1 skipped; +15 in
`test/audit-final-b16.test.ts`: item 1 two, item 2 four, items 3, 4, 6, 7 and 8 one each, item 5 four). Every
item's new test fails against the source before its fix (items 2, 5 and 6 at the import of the new
module or export, the others on their assertions; items 1, 3, 4 and 7 were run so). Not re-run this time: `npm run test:a6` (the sender is unchanged),
`handoff-check` in its three modes on the CI fixture (only its unit tests, which pass), Docker (not checked).

**Found, not fixed (for M).**
1. **Fixed in run B16b (`115ffcf3`).** Item 1: `p9:route-candidate-skipped` is a standing warn for every empty fee tier on an approved venue (cirBTC's and XAUM's at deploy) for as long as the pool stays empty: the report asked for a warning; an "empty pool" exemption (or info severity for `slot0` zero) would quiet it. M's call.
2. Item 2(a): a contract holder that answers `factory()` but is not a pool (some smart wallets) is not paid and alerted (`p9:unmarkable-pool`): by the rule asked for; the alert names it.
3. Item 2(a): the gate costs one `eth_getCode` per payable holder per plan (and two `eth_call`s for a holder with code); a gate read that fails (an RPC failure) fails that launch's plan for the pass, as any planner read does.
4. Item 2(c): `p9_factory_pools` keeps every pool the configured factories ever create (all of Arc's Uniswap v3 and Aero CL pools), not only launch pools: bounded by the chain's history, not by config.
5. Item 2(d): the 1 s spacing is the factory scan's own; the keeper's other loops (planning, the monitor, the holder census) are not spaced by it on the official host (the pool's 429 handling applies to them, as before). The official rules apply whenever any endpoint is the official host, even beside a paid node (conservative).
6. Item 2: the 7- and 200-launch figures are this run's synthetic model (the report's parameters were not available here); Andrew's own figures may differ in Δ and factory count, not in the shape (before: ∝ launches × factories × blocks since creation; after: independent of launches).
7. **Fixed in run B16b (`719c11e2`).** Item 5(b): `lagBlocks` assumes about two Arc blocks a 1 s holder tick; a `holders.json` `intervalMs` far above 1 s makes a real round longer than the tolerance (not configurable).
8. Item 5(c): the tolerance applies to the crank's own P8 plans too (they plan at the registry cursor, 0 apart, so nothing changes for them).
9. Item 5(d): whether the old keeper's cranks and dividend pushes share a wallet stays unknown until Potato runs the pre-`STOP` shadow (C1, C2).
10. Item 6: a P8 rescan round over about 14,000 launches at 10,000-block windows and 1,000,000 blocks each takes about 1.4 M ticks (16 days at 1 s): a safety net, found within one round; the rescan's own `eth_getLogs` could be truncated too (the next round repeats it).
11. Item 7: the exact on-chain shape of Arc USDC's blocked-address revert was not measured (no RPC this run): matched by the text "Blocked address" in an `Error(string)` or the message; a custom error with its own selector would not match.
12. **Fixed in run B16b (`1386a3c4`).** Item 8: `scripts/rehearse-p9.ts:102` and `test/rehearse-p9.test.ts:18` still say six quotes are admitted at deploy, GBPA included; the deploy config has GBPA `admitAtDeploy` false. Outside item 8 (the rehearsal binding's counts); not changed.
13. Session log: run B2 (`56a72145`) removed `docs/portal9/SESSION_LOG.md` from this branch (the integration log is the contracts branch's, which run A copies keeper entries into) and runs B3 to B6 noted it "not recreated". This run's instructions asked for a "Run B16" entry there, so it is recreated in its own commit (the record commit's successor), easy to drop if the integration log should stay on the contracts branch only.

### Run B16b (keeper `0f5ee432`, copied from `keeper/HANDOFF.md` at that commit)

Three of run B16's found-not-fixed items (#1, #7, #12), on `portal9/audit-final-1-keeper` from `39b37fe0`. Commits
prefixed `Keeper audit-final (run B16b)`, one per item, each with a test that fails before the fix; not pushed. Keeper
only; no RPC or network call (fakes and fixtures); no URL on any command line; Node 24 (24.21.0). The root
`SESSION_LOG.md` is untouched and `docs/portal9/SESSION_LOG.md` is not recreated (run B2 removed it; B16's recreation
was reverted in `39b37fe0`); `contracts-portal9/` and `tools/` are untouched; the contracts worktree (`3dbde45b`) was
read with `git -C` only. No tag moved or created.

| Item | Commit | Change |
|---|---|---|
| 1 (B16 #1: an empty fee tier was a standing warn) | `115ffcf3` | `StandardLiquidityMonitor.verify` (`monitor-liquidity.ts`) throws `EmptyPoolError` for an approved venue's pool that is uninitialised or empty: v3/CL `slot0` `sqrtPriceX96` zero, or in-range `liquidity()` zero while `observe` reverts (no TWAP history; an `observe` RPC failure never counts); v4 the Slot0 price zero, or in-range liquidity zero (a hookless v4 pool keeps no TWAP). `routeCandidates` lists it in `empty`, not `failed`. `P9Monitor.prices` logs it **once per pool at info level** (`p9: route candidate empty, skipped`: quote, pool, venue, kind, tier, reason; when it first appears in `prices:<quote>` `empty`), raises and keeps **no alert key**, and evaluates it as a normal candidate from the first route check that finds it non-empty. Any other failure (an RPC error, a revert, bad data) stays `p9:route-candidate-skipped` (warn). The floor/primary early commit and `p9:quote-unpriced` are unchanged. The monitor's logger was `nullLogger` in production: `createP9MonitorRuntime(module, input, log)` and the crank passes its logger. Tests: B16 item 1's (the critical fires next to the empty tier; that tier now raises no key, is recorded as empty, and is a candidate once initialised; B16's second item-1 test unchanged, passes) and `B16b item 1`. §6 row updated. |
| 2 (B16 #7: the census lag assumed a 1 s tick) | `719c11e2` | `p8HolderBlocksPerTick(intervalMs, blockMs = ARC_BLOCK_MS (500), measured?)` = ⌈`holders.json` `intervalMs` / block time⌉, or the head's advance measured since the previous holder tick (the `holders:p8` row, if within three intervals) when that is more. `p8HolderLagBlocks(…, blocksPerTick)` = max(120, 60 ticks, two rounds) in those blocks: at 1 s exactly B16's value, at 10 s ten times it; B16's 120-block floor kept. `holderP8Tick` derives it and passes it to `censusHolders`; `/status` `p8Holders` gains `blocksPerTick`. Test `B16b item 2`: 1 s = B16's formula, 10 s = ten times it (900, 14,000, 40,000 launches); the census driven through `holderP8Tick` at 900 launches is caught up at 1 s and 10 s, and 2,000 launches at 60 s (cursors up to 240 blocks behind) where B16's fixed 120 was not. `CUTOVER_RUNBOOK.md` §0 item 5 (proof (1)'s tolerance). The B13 and B14 tests that pin `censusHolders`' options now include `blocksPerTick`. |
| 3 (B16 #12: the rehearsal said six quotes) | `1386a3c4` | The deploy config is `docs/portal9/deploy/portal9-deploy-config.json` at contracts `3dbde45b` (the brief's `tools/deploy-config/portal9-deploy-config.json` does not exist at that commit): `quoteOrder` USDC, EURC, cirBTC, XAUM, WETH, ARGUS, GBPA; WETH and GBPA `admitAtDeploy` false (contracts run A17, M 2026-10-27): **five quotes at deploy plus two baskets, seven canaries**. `scripts/rehearse-p9.ts` already derives the names and count from the config; its comment (`:101-106`) now says five / seven (nine once both are admitted) and names the source. `test/rehearse-p9.test.ts`'s binding fixture mirrors the config, and its counts follow; A12's anvil manifest fixture keeps its own GBPA-admitted config (noted in the file). Test `B16b item 3`. |
| 4 | (this record) | Checks below. |

**Checks.** macOS, Node 24.21.0, at `1386a3c4`: `npm run typecheck` clean; `npm test > /tmp/b16b-test.log 2>&1` exit 0:
**842 tests, 841 pass, 0 fail, 1 skipped** (the real-snapshot import, as before), 93.2 s (run B16: 839 / 838 / 0 / 1;
+3: `B16b item 1` and `B16b item 2` in `test/audit-final-b16.test.ts`, `B16b item 3` in `test/rehearse-p9.test.ts`).
Each new test fails against the source before its fix: items 1 and 3 on their assertions, item 2 at the import of the
new export (`ARC_BLOCK_MS`); B16 item 1's updated test fails before as well. Not re-run: `npm run test:a6`,
`handoff-check` on the CI fixture, Docker.

**No new config keys, no migration, no new alert key.** New: `EmptyPoolError`, `EmptyCandidate`, `ARC_BLOCK_MS`,
`P8_HOLDER_LAG_MIN_TICKS`, `p8HolderBlocksPerTick`; `p9_monitor_state` `prices:<quote>` gains `empty`; `/status`
`p8Holders` gains `blocksPerTick`; the P9 monitor now logs through the crank's logger.

**Found, not fixed (for M).**
1. Item 1: an unapproved venue's empty pool still lands in `unapprovedSkipped` (no alert either way, as before); only the approved-venue case was asked for.
2. Item 1: "empty" for v3/CL with a non-zero price needs `observe` to revert; a pool with TWAP history whose in-range liquidity is now zero is a normal candidate (valued by its balances), as asked. The "once per pool" log is keyed on the route check's stored `empty` list (`p9_monitor_state`, so a restart does not repeat it); a pool that fills and empties again is logged again (by design).
3. Item 2: the floor now scales with the tick (60 ticks): at 1 s it is B16's 120, at the 60 s maximum 7,200 blocks (about an hour of Arc blocks). The brief said "keep B16's floor of 120 blocks"; it is kept as the absolute minimum, but a fixed 120 alone would leave 900 launches at 10 s at 120 (not proportionally larger), so the floor is expressed in ticks. M's call if a tighter tolerance at slow ticks is wanted.
4. Item 2: the measured advance comes from the previous holder tick's `holders:p8` row; one long tick (an RPC stall) widens that tick's tolerance only.
5. Item 3: `HANDOFF.md:206` (the GK-15 timing estimate, "six quotes at deploy plus two baskets; N = 8") and run B12's records still say six / eight; they are records of their dates and were not edited.

## 2026-10-31 — copies for run A22: keeper run B17 and site run C8 (s15)

### Run B17 (keeper `3a5500ec`, copied from `keeper/HANDOFF.md` "Run B17 (2026-10-31)" at that commit)


Contracts run A21's finding **AF-369** (tag `portal9-audit-2026-10-30` = `8cabeeb5`, branch head `9a8bfc5e`), on
`portal9/audit-final-1-keeper` from `0f5ee432`. One fix commit with its tests, then this record; not pushed. The root
`SESSION_LOG.md` is untouched and `docs/portal9/SESSION_LOG.md` is not recreated; `~/argus/p9-af-contracts` was read
with `git -C` only (`tools/portal9-deploy` `canary_manifest`, `nonce_plan`, `post_unpause_steps`, `drop_canary`,
`rejection_batch`; the runbook's 12.3, 12.7, 12.11a/b, §6.3 and §9 (A21) at `9a8bfc5e`). No tag moved or created. No
mainnet broadcast. Node 24.21.0.

| Item | Commit | Change |
|---|---|---|
| AF-369 (a drop stopped 12.7): **fixed** | **`a4d79665`** | `scripts/rehearse-p9.ts` `manifestPopulation` (`:286-366`; the gap walk `:312-326`, the later steps `:327-345`): since A21 (T1) a dropped canary's Safe tx nonce is consumed by a Safe rejection (`rejections`) and no later nonce moves, so the canaries' nonces have a gap there. The plan check now walks the canaries' block from `safeNonceAtBuild` and accepts a nonce only as the next canary in the 12.3 order or as a rejection of a canary listed in `dropped`, at that row's `droppedSafeTxNonce`. **Refused, each with its own message:** any other gap ("cirBTC's Safe tx nonce 6 -> 7 breaks the plan from 3: nonce 5 is neither the next canary nor a dropped canary's rejection"); a rejection naming a canary that is not dropped, or at another nonce than its drop; two rejections for one canary; a rejection outside the canaries' block; a dropped canary without a rejection (the pre-A21 shifted drop, which would let the signed fund batch run again at the shifted claims nonce); a dropped canary still listed among the canaries (already refused, "listed twice"); a `claims.file` listed under `superseded`; `steps["12.7 keeper launches cranked"]` that is not the canaries' count. **fund, claims, unpause, `dexFactory` (12.11a) and `priceVenue` (12.11b) are read from the manifest**, each checked as one Safe transaction at the next nonce (nothing is derived from a canary count), and returned as `safeNonces` (the report's new `safeNoncePlan`). Expected launches are unchanged in shape: the manifest's `canaries` (dropped and skipped are never in it, B12), equal to `counts.canaries`. **Other readers:** `git grep` for the manifest's file name, `PORTAL9_CANARY_MANIFEST`, `safeNonceAtBuild`, `nonceAfter` and `droppedSafeTxNonce` finds only `rehearse-p9.ts` (and its tests and `docs/GK-15_DRIVER.md`, which states no nonce rule): nothing else to fix. |
| Record | (this record) | Below. |

**Tests** (`test/rehearse-p9.test.ts`; the B12 helper `manifest()` now writes the A21 shape: a dropped canary keeps its
place and nonce, a rejection there, the rebuilt claims file at the same nonce, `superseded`, `dexFactory` /
`priceVenue`): `B17 (AF-369): a drop at each of the seven canary positions: …`; `… a skip plus a drop: …` (also two
drops, the last canary among them); `… an unexplained gap, a pre-A21 shifted drop, and a dropped canary still expected
are refused`; `… a rejection without its dropped canary is refused`; `… A21's drop case, EURC dropped at nonce 4: the
rejection there, claims rebuilt at 11, unpause 12, 12.11a 13, 12.11b 14`; `… the driver reads A21's post-drop manifest
and expects its six (it no longer stops at "breaks the plan")` (anvil). Against `0f5ee432`'s source all six fail, the
A21 case with A21's own message ("cirBTC's Safe tx nonce 5 -> 6 breaks the plan from 3"), and so does the updated B12
"dropped canary likewise" test; all pass at `a4d79665`.

**Checks.** At `a4d79665`: `npm run typecheck` clean; `npm test > /tmp/b17-test.log 2>&1` exit 0: **848 tests, 847
pass, 0 fail, 1 skipped** (the real-snapshot import, as before), 91.0 s (B16b: 842 / 841 / 0 / 1; +6, the B17 tests).
Not re-run: `npm run test:a6`, `handoff-check`, Docker.

**A21's drop rehearsal re-run with this keeper (runbook §9 (A21) run 3).** A throwaway worktree
(`git -C ~/argus/p9-af-contracts worktree add --detach /tmp/p9-a21-tag portal9-audit-2026-10-30`, `8cabeeb5`; its five
submodules copied from the contracts worktree at the tag's recorded commits, no network clone); the keeper from
`git archive a4d79665` with `npm ci` in a scratch directory (`REHEARSAL_KEEPER_ROOT`, this repository not used); plain
anvil 1.7.1 forked at **23,926,200** from the official host (its URL from `rpc.py`'s `OFFICIAL_ENDPOINTS`, on anvil's
argv only, as in A17/A18/A21; `--accounts 0 --auto-impersonate --chain-id 5042 --retries 20 --fork-retry-backoff 2000
--compute-units-per-second 25 --hardfork prague`), port 8575; `REHEARSAL_DROP=EURC`, the USDC stand-in, no
`REHEARSAL_CRANK`. 18:10–18:44 UTC. The first two starts stopped at step `usdc` on the host's `-32603 internal error`
for one account read at the pin (intermittent: a direct `cast nonce` at the pin failed once, then answered); the
third ran without a stop. At convergence the chain was snapshotted (`evm_snapshot`, with the Safe-state file and the
manifest): **path B** ran A21's way (`REHEARSAL_CRANK=canary`, then 12.8) to measure the claims; then `evm_revert` and
**path A**, the keeper's driver at 12.7 and every step through `postcheck`. Nothing in the throwaway worktree was
committed; the evidence (keeper report, manifest, rejection record, rebuilt claims, both log sections) was copied out
and the worktree removed (`worktree remove` refuses a tree with submodules: `--force`).

| Step | Gas | `nonce()` after |
|---|---|---|
| stage A / stage B | 17 tx 38,232,544 / 9 tx 5,386,836 | 0 |
| bundle 1 / bundle 2 / signers | 1,937,890 / 2,767,003 / 238,241 | 1 / 2 / 3 |
| `check` | `Portal9 check passed` | 3 |
| 12.2 manifest | 7 canaries, 0 skipped; plan 3–9, fund 10, claims 11, unpause 12, 12.11a 13, 12.11b 14 | 3 |
| 12.3 USDC (nonce 3) | 11,211,643 | 4 |
| 12.3 EURC (nonce 4): **dropped** | `--drop USDC` refused ("its Safe tx nonce 3 has already executed"); `--drop EURC --rpc-url`: no nonce moved, the rejection anchored and verified, the old claims file REFUSED (SUPERSEDED); **the rejection: 52,631**; `isPortal9Launch(EURC canary)` false | 5 |
| 12.3 cirBTC, XAUM, ARGUS (5–7) | 11,258,982; 11,215,316; 11,216,210 | 6–8 |
| 12.3 bUSDC-EURC, bUSDC-ARGUS (8–9) | 11,392,229; 11,391,999 | 9–10 |
| 12.4 fund (nonce 10) | 278,680 (the signed batch, EURC's share included) | 11 |
| 12.5 | 8 × 24 transactions, all status 1 | 11 |
| 12.6 | `CONVERGED 6/6` after 150 blocks (23,926,635); plant skipped (no EURC canary), zero `DEVLOCK` | 11 |
| **12.7 (path A, keeper `a4d79665`)** | **`expectedLaunchesFrom` `manifest`: 6 expected = 6 discovered = `launchCount` 6 = `counts.canaries` 6** (`droppedCanaries` [EURC]; `safeNoncePlan`: canaries 3, 5–9, rejection EURC 4, fund 10, claims 11, unpause 12, 12.11a 13, 12.11b 14); 30 passes; **54 sends, all proved, 0 refused**; 11,472,633 gas (`crankBuy` 6, 2,322,303; `crankLiquidity` 6, 3,855,551; `claimDividendsFor` 6, 1,209,464; `claimCreatorLeg` 6, 1,100,414; `pushTreasury` 6, 794,688; `redeem` 6, 470,472; `distribute` 6, 886,507; `withdraw` 12, 833,234); all five duties proved on each launch | 11 |
| 12.8 claims, the rebuilt file (nonce 11) | **path A 643,696**; path B (after `CanaryPortal9Crank`, 6 tx 4,968,983) **1,117,163** (A21's figure, reproduced) | 12 |
| 12.9 dry-runs | ctoApply / recoverLeg ok on all six; creator of record the Safe | 12 |
| 12.11 unpause (nonce 12) | 60,544 | 13 |
| 12.11a `addDexFactory(0x7F83…, 2)` (nonce 13) | 79,036; SafeTx hash `0x94d557be…694f`, Andrew's vector reproduced; `dexFactories` = (true, 2) | 14 |
| 12.11b `setPriceVenue(0x7F83…, AERO_LITE_TWAP, true)` (nonce 14) | 104,623; SafeTx hash `0x2c657100…3599` = the anchor sheet's; `verify` at the pin REFUSED on the venue's 0-byte code (expected, as A21) | 15 |
| post-unpause | `CheckPortal9` post-unpause **233 / 0**; scan `--stage final` 3 differences (pause, `dexFactories`, `priceVenues`, as A21); **`--stage post-unpause --after 12.11b` CLEAN** | 15 |

**Why the rebuilt claims cost 1,117,163 in A21's drop run and 741,957 in its normal run (and 643,696 here).** Not
the claims file, the tokens or the drop: path B and path A executed the same rebuilt batch at the same nonce on the
same chain state up to 12.7, and differ only in who cranked. `claimCreator()` → `_claimLeg` pays only what is owed,
and `_pay` (`ArgusV6Escrow.sol:556-571`) unlocks the v4 PoolManager to burn and take the escrow's ERC-6909 claim
whenever its ERC-20 balance is short. **Path B** (`CanaryPortal9Crank` only cranks: no `claimCreatorLeg`, no
`redeem`): all six `CreatorClaimed` events pay a non-zero leg (USDC 1,680,000; cirBTC 1,996; XAUM 405,620,561,404,326;
ARGUS 104,688,004,735,453,177,388; bUSDC-EURC 1,680,335,111,489,351,174; bUSDC-ARGUS 1,681,511,923,996,860,856 raw),
each escrow holds 1 wei of its quote, so each claim writes `legDrawn` / `creatorDrawn`, runs a PoolManager unlock with
an ERC-6909 burn (6) and a take (PoolManager → escrow), then the transfer to the Safe: 31 logs, 12 ERC-20 transfers,
≈186,000 gas an escrow. **Path A** (the keeper's `claimCreatorLeg` already paid the Safe and `redeem` moved the
claims to ERC-20 during 12.7): all six `CreatorClaimed` are **0**, no storage write, no unlock, no transfer: 13 logs,
≈107,000 an escrow (the registry's creator-of-record read and `markActive`, the event, the MultiSend). A21's normal run
was keeper-cranked like path A: 741,957 / 7 ≈ 106,000 an escrow, the same per-escrow cost, so **741,957 → 643,696 is
the one escrow fewer, and 643,696 → 1,117,163 is the escrow state the crank left** (≈79,000 an escrow for the unlock,
burn, take, transfers and the zero-to-non-zero writes). The Safe ends with the same USDC either way (1,169,428,610:
path B's claims raise it by 1,680,000, path A's keeper had already paid it). The claimed amounts and the token mix
matter only through whether anything is owed; any non-zero claim costs the unlock path.

**No new config keys, no migration, no new alert key.** New: `SafeNoncePlan`, `CanaryPopulation.safeNonces`, the
report's `safeNoncePlan`.

**Found, not fixed / disagreements.**
1. A manifest without `dexFactory` / `priceVenue` (written before A21: the A12 fixture) is still accepted, the two
   steps simply not checked; both must be present together. The tool's `load_manifest` requires them since A21; making
   the keeper require them would refuse the committed A12 fixture. M's call.
2. A pre-A21 drop (shifted nonces, no rejection) is now refused. That is deliberate (A21's T1: it would re-run the
   signed fund batch), but it means a manifest dropped with an older tool cannot be read by this keeper at all.
3. The keeper checks the rejection's place in the plan, not its file (the record's hash, its single CALL to the Safe):
   that is `verify_batch.py`'s, and the keeper never signs Safe transactions.
4. The runbook's §6.3 and 12.7 rows (`9a8bfc5e`) still say "after a drop, stop and tell M before 12.7 … until a keeper
   run accepts `rejections`, AF-369": a contracts-side edit for the next A run, naming `a4d79665`.
5. The brief's `read -rs ARC_RPC_URL` needs an interactive terminal; as in A13/A14 (and this machine's sessions), the
   official host was taken from `rpc.OFFICIAL_ENDPOINTS` into the environment and onto anvil's argv only. The direct
   probe of the host used `cast` with the URL in `ETH_RPC_URL` (8 requests, 1.5–5 s apart, block 23,926,200 reads);
   four earlier `urllib` requests were answered 403 by the host and not retried.
6. The path-B branch (snapshot, `CanaryPortal9Crank`, claims, revert) was added to measure the claims gas instead of
   inferring it; path A's chain is the reverted one, so path B's transactions are not in its history.

### Run C8 (s15) (site `baa158d0`, copied from `docs/portal9/site/SESSION_LOG_SITE.md` at that commit)

- **(s15) 2026-10-31, run C8: Andrew's rounds 6 and 7** (branch `portal9/audit-final-1-site`, from `f7618e8d` =
  `origin/portal9/audit-final-1-site`). Andrew's round-6 site findings (run 2026-10-24…26 at `8d47e8f3`, frozen site
  code `b3fdee41`; run C7 did not take them in) and his round-7 site items (2026-10-28, at `f7618e8d`), given to this
  run as he wrote them (his reports are not in the repo). Each read at `[SITE]` `b3fdee41` and every contract claim at
  `portal9/audit-final-1` `3fe7f7b7` with `git show` (`src/` unchanged at the tag `portal9-audit-2026-10-30` =
  `8cabeeb5`). Spec only; no PR #144 code, contracts or keeper files edited. No RPC, no network call, no build. One
  commit per group:
  - R6-1 (`7c6371bf`): §7 X20, the transport drops a revert's `data` (`lib/rpc.ts:148-150`; `code` is already kept)
    and the quote is read from `V4TooLittleReceived`; keep `data`, test through the real transport.
  - R6-2 (`f83d04fe`): folded into §7 X11: `alloc()` read as `uint16[5]` (the escrow returns `uint16[4]`), the old
    `Launched`, the Portal 9 branch uncaught in the one `fetch`.
  - R6-3 (`07682241`): §2.1 item 3's quote re-specified, on the server through the paid node, the pool math as the
    fallback, `debug_traceCall` withdrawn (§3.1, §6.2 O6); §7 X21, the relay (calls not requests, an address in
    `eth_getLogs`, no overrides).
  - R6-4 (`d0ad91c8`): §7 X22 (`rpc.arc-scan.org`, the six `arc-scan.org` links), X23 (`arguspad.io`, no `Origin`
    check), X24 (the takeover page), X25 and §1.7 (the latch's gas), X26 (a finite seed bound); X5 takes the
    lock-lane leftovers.
  - R6-5 (`4f6aaec9`): §6.1, an input to the claim signing service (split above Arc's 16,777,216 cap; simulate).
  - R7-1 (`e996e5d6`): §2.5, an approval sends the rest of the deposit (`ArgusV6TakeoverDesk.sol:215-216`); only
    `_refund`'s outcomes are credited; what the takeover page shows; §6.1.
  - R7-2, the header and §6 (this commit): R6-1, R6-3 and R6-2 each have their row; the hand-off tag
    `portal9-audit-2026-10-30` (`8cabeeb5`, `src/` identical to `3fe7f7b7`'s: no ABI, address or selector change; ABIs
    not regenerated); §6.9; §8.
  - `recompute-selectors-c6.py`: 79 checked, 0 not matching.
  - Found wrong: none of Andrew's findings. Not verified here (live measurements, no network): the official RPC's
    "not supported" for `eth_simulateV1` / `debug_traceCall`, the 64 MB response, the ~100,000 latch gas, the claim
    gas figures, a buy filling exactly at its quote. Found, not fixed: the spec's old approval citation `:205-212`
    (corrected to `:194-218`); whether the paid node serves `eth_simulateV1` (OPEN: Potato, §6.2 O6).
  - Logged here; the root `SESSION_LOG.md` is untouched (`make session-log` passes). No tag made or moved. Not pushed.

## 2026-10-31 (am-18) — P9 audit final, run A22: keeper run B17 and site run C8 recorded, the drop rehearsal with the keeper at 12.7, the stale owner lines; docs only (AF-374, AF-375)

- **Branch:** `portal9/audit-final-1`, from `9a8bfc5e` (run A21; `git fetch`, HEAD = `origin/portal9/audit-final-1`);
  the tag `portal9-audit-2026-10-30` → `8cabeeb5` confirmed (tag object `456f351b`). **Docs only:** no audited path
  changed (`contracts-portal9/{foundry.toml,src,script,lib,remappings.txt}`, `tools/portal9-deploy`,
  `tools/portal9-broadcast`, `tools/deploy-config`, `tools/portal9-eventscan`: `git diff --name-only 8cabeeb5 HEAD --`
  them prints nothing). Untouched: the root `SESSION_LOG.md`, `~/argus/p9-af-keeper` (read with `git -C` at
  `3a5500ec`), `~/argus/p9-af-site` (read with `git -C` at `baa158d0`). No RPC, no network call besides the brief's
  `git fetch`; no tag made or moved; not pushed.
- **Commits (one per item):** D1 `c35ce932` (runbook §6.3 step 5 and row 12.7: after a drop 12.7 runs as normal since
  keeper `a4d79665`; a stop kept for anything the driver refuses); D2 `87fadc4f` (runbook §9 (B17): the B17 step table,
  the claims-gas explanation, bundle 2 as observed); D3 `820405f2` (the heads to use now: tag `portal9-audit-2026-10-30`
  (`8cabeeb5`), keeper `3a5500ec`, site spec `baa158d0`: the runbook header and §1 row 16, `POTATO_HANDOFF.md`'s start
  here and (0.5) row 5's scope, the deploy-scripts report's `$AUDIT`); D4 `b9ba6338` (`P9_AUDIT_FINAL_CHANGES.md`
  §4.25: AF-369 DONE; AF-364…AF-368 DONE with their C8 commits `7c6371bf`, `07682241`, `f83d04fe`, `e996e5d6`;
  AF-353…AF-363 confirmed at `3a5500ec`; AF-374, AF-375; §8); D5 `af1d1885` (the external audit is M's, AF-48; CI
  billing is Potato's and the runner M's, AF-46; the identity-signer input counted once in `DECISIONS_TREE.md`, as
  AF-01); D6 (this entry, with the copies above).
- **Not final after run A22: 62 (M 41, Potato 17, Andrew 4)**, from A21's 68 (M 42, Potato 22, Andrew 4) less AF-364…
  AF-367 and AF-369 (Potato) and AF-368 (M). A21's 68 re-derived from §4.23's 63 (M 43, Potato 17, Andrew 3): − AF-333
  (M), − AF-230 (M), + AF-350 (Andrew), + AF-364…AF-367, AF-369 (Potato), + AF-368 (M). All rows: 354 (DONE 269,
  CLOSED 23, DONE in part 5, INPUT 2, WAITING 2, OPEN 53). `DECISIONS_TREE.md`: the register's open entries 9 (M 1,
  Potato 7, the dev team 1), 21 open in all with §6's 12 (M 6, Potato 14, the dev team 1).
- **Checks:** `make -C contracts-portal9 ci` passes at this branch's head after this commit (the tail is in the run's
  report); `tools/deploy-config/test_runbook.py` 6 / 6 after each runbook edit.
- **Interpreted:** D2's bundle-2 range "2.88–2.90M" is (A21)'s three runs, 2,877,709–2,903,971. D3: the §10 cutover
  order names no keeper head to use (only `34f0fa6a`, where the preflight was built), so it is unchanged; the dated
  records (the tag message, §9 sections, the earlier start-here blocks, every "read at" keeper commit) are left as
  written. D4: AF-368 is DONE on the site spec alone because PRD v2.32 R-CTO-5 (`:2103-2105`) already names only
  reject, rejectAll, expire and cancelAll as credited; AF-365's site-spec O6 (whether the paid node serves
  `eth_simulateV1`) stays the site spec's open question for Potato, not a row here. D5: the identity-signer input's
  three counts are DR-OPS-01, DR-OPS-37 and DR-OPS-40 (§4.8 row 1); DR-OPS-40 stays open for §4.8 rows 2–9, so the
  correction removes one open entry; `POTATO_HANDOFF.md` already said Potato fixes billing and M decides the runner, so
  its billing lines are unchanged; the AF-28 owner cells in the earlier §4.x lists are corrected in place (an owner
  attribution, not an event).
- **Found, not fixed:** `DECISIONS_TREE.md` §6's external-auditor row and `handoff/OPEN_QUESTIONS_FOR_POTATO.md:57`
  ("who audits") still predate the tag `portal9-audit-2026-10-30` / M's AF-48 ownership; not in this brief's list.

## 2026-11-02 — copies for run A23: the add-on runs D1, D2, D2b and D3, keeper run B18, site run C9 (s16)

Copied as they stand; the source files win. The add-on's runs from `docs/portal9/addon/SESSION_LOG_ADDON.md` at `da459cd1`, keeper run B18 from `ca2af9d2:keeper/HANDOFF.md`, site run C9 from `5f82d00a:docs/portal9/site/SESSION_LOG_SITE.md`.

### 2026-10-31 — run D1: Uniswap v4 tokens as quote assets, design and proof (no `src` change)

**Branch and starting point**

- `portal9/v4-quote-addon` (worktree `~/argus/p9-v4-addon`), from `portal9/audit-final-1` at `fc966d42`. HEAD
  confirmed `fc966d42` at the start.
- The tag `portal9-audit-2026-10-30` → `8cabeeb5` confirmed.
- Five submodules initialised (forge-std v1.17.0, openzeppelin `5fd1781b`, permit2 `cc56ad0f`, v4-core `59d3ecf5`,
  v4-periphery `03b2d093`).
- Read: AGENTS.md, CLAUDE.md, DR-C-60, DR-C-110, DR-C-113, DR-C-114, and AF-349 / AF-350 (§4.24).

**Goal (M, 2026-10-31).** v4 tokens as Portal 9 quotes through a Safe-registered add-on, no `src` change.
**Deliverable:** `V4_QUOTE_READER_DESIGN.md` (this folder).

**The brief's claims, checked (design doc §1).**

- All correct except two line numbers: `_validatePool` ends at `:587`, not `:590`; the Portal's registry immutable
  is `:105`, not `:107` (already noted in DR-C-114).
- Newly recorded constraint: the Zap has no v4 constituent legs (`ArgusV6Zap.sol:48-51`).

**Fork**

- Plain anvil 1.7.1 forked from Arc at **28,876,000** (head 28,876,190). The official host from
  `rpc.OFFICIAL_ENDPOINTS`, on anvil's argv only; 25 CU/s; port 8590.
- The line deployed by `tools/portal9-rehearsal` (node … check, `RUN_LABEL=D1`):
  - stage A 17 tx, 38,232,544 gas;
  - stage B 9 tx, 5,386,836 gas;
  - bundle 1 / bundle 2 / signers: 1,937,890 / 2,766,875 / 238,241 gas, `nonce()` 3;
  - **CheckPortal9 230 / 0**.
- **Local-only departures** (restored with `git checkout` after; nothing committed under `docs/portal9/deploy/`):
  - the anvil config's top-level `measuredAtBlock` set to the fork block. Stage A refused 23,926,200 as 4,949,808
    blocks old (Tooling D1 I9b), and a head re-measure is about 5 h;
  - three 2026-10 holders topped up with `anvil_setBalance` / `anvil_dealERC20`.
- The first attempt ran past the refused stage A (bundles executed against empty addresses). That anvil was
  discarded and the run repeated on a fresh fork.

**Proof.** `contracts-portal9/test/addon-proto/` (test-only, NOT AUDITED). **5 / 5 pass** on the fork; skipped
without `ADDON_FORK_RPC`. Cold gas against `priceReadGasCap` 150,000:

| Case | Price | Portal path | Bond path | Largest read |
|---|---|---|---|---|
| (a) WETH/USDC hookless v4, only pool | $2,488.94 | 56,583 | 79,523 | 38,039 |
| (b) a Portal 9 launch token's own hooked pool, only pool | $0.000324 | 56,686 | 79,598 | 38,208 |
| (c) a three-part basket [EURC, WETH, Q] | — | 153,995 | 185,001 | 40,330 |
| M1 Safe price | — | 20,759 | 43,705 | 4,204 |

- **(d)** A launch on Q: terms at `priceUsd(Q)`; keeper refresh 62,695 gas; an in-swap `BondLevelUpdated`; then
  `Bonded` at $49,989.
- **(e)** Staleness: `Stale(122, 120)` gives not ok on both paths; new launches on Q and on the basket refuse
  `PriceUnavailable`; existing launches on Q trade both ways with their level untouched; recovery after 10 samples;
  the M3 band refuses outside and passes inside.
- **M2 checks:** no sample inside an unlock; keeper-only; the checked poke refuses a 2% sandwich. Permissionless
  slot-taking moved WETH's 600-s TWAP +10.3% for **$838** in fees.
- **Keeper receipts:** `addFeed` 195,271 gas; storing poke 68,748; no-store poke 42,101.

**Survey**

- **Scan:** 2,437 serial requests on the official host (`rpc.py`: 1 rps, 2,000-block single-address logs, backoff);
  0 refusals.
- **Pools:** 32,140 v4 pools initialised 24,004,121–28,876,000, of which Argus Portal 8 launches 9,553 and Portal 7
  launches 1,739 (one hook each checked by `portal()`), and 15,096 tokens with one hookless pool each against native
  USDC.
- **Top 20 by pool count:** read live at 28,876,000 (about 700 further serial requests, no refusals). Mostly dust;
  `CRCL` $84 and `ASTOCK` are stock-like (issuers unverified, both also on v3).
- **Native counter:** native is USDC on Arc, so a native-counter feed needs a decimals adjustment, not a second hop.

**Manipulation maths** (`manipulation_math.py`, measure.py's `round_cost_usd` copied):

- WETH's v4 pool: a 5% hold for 600 s costs $66–$1,691 (t_arb 600 s to 12 s).
- An Argus token's own pool (no arbitrage, LP fee 0, tax both legs): about notional × taxes. At the fork's $29.3k
  depth with 1% / 1% taxes, doubling the price costs about $243, for any window.

**Recommendation.** M3 (a recorded price inside a Safe band), keeper-only checked pokes. Real assets first; Argus
tokens later, opt-in, with tight bands and the auditor's view on AF-350.

**Commits:** `d2ddc188` (item 1, the prototype), `f4778bd7` (item 2, the evidence and calculators), `6aba39e4`
(item 3, the design doc), `a727d84f` (item 4, lint and fmt; proof re-run 5 / 5), `07fc6d3e` (item 5, the survey),
`2645cedb` (item 6, §7 / §8 from the survey), item 7 (this entry).

**Rules kept**

- **No audited path changed:** `git diff --name-only fc966d42 HEAD -- contracts-portal9/{foundry.toml,src,script,lib,remappings.txt} tools/portal9-deploy tools/portal9-broadcast tools/deploy-config tools/portal9-eventscan`
  prints nothing.
- The root `SESSION_LOG.md` is untouched, and so is `docs/portal9/SESSION_LOG.md`.
- No mainnet broadcast.
- `ARC_RPC_URL` was exported from `rpc.OFFICIAL_ENDPOINTS` and never typed; the anvil fork URL on argv was the one
  exception.
- No tag made or moved; not pushed.
- `forge build -D warnings` is clean.
- `make -C contracts-portal9 ci` **passes** (session-log; build -D warnings; sizes; 72 suites, 698 tests, 0 failed (the 5 add-on fork tests are under `test/*/fork/*`, not run); check-reqs strict PASS; audit index 906 / 0 misses; pytests 433 + 70 + 6 + 18 + 12).

### 2026-11-01 — run D2: the add-on's production contracts (M3 and M1), deploy script and tests

**Branch and starting point.** `portal9/v4-quote-addon` (worktree `~/argus/p9-v4-addon`). `git fetch`, then HEAD and
`origin/portal9/v4-quote-addon` both `ea529f77`. Read: the design doc, the prototypes, this log.

**M's decision (2026-11-01).** Build both M3 (`V4_RECORDED_TWAP`) and M1 (`SAFE_SET_PRICE`). M2 is not built.
**Deliverable:** `contracts-portal9-addon/`, `tools/portal9-addon-deploy`, `ADDON_CONTRACTS.md`.

**Built**

- `ArgusV6V4PriceRecorder`, `ArgusV6V4RecordedTwapReader`, `ArgusV6SafePriceFeed`, `ArgusV6SafePriceReader`: same compiler
  settings as the line.
- The deploy script: CREATE2, predict, simulate, no broadcast path.
- `tools/mutate --project addon`; without the flag the runner still sees only the line's 41 lists and 467 mutants.
- Makefile: `addon-build`, `addon-lint`, `addon-test`, `addon-test-fork`, `addon-predict`, `addon-mutate`. The first three
  follow the line's targets in `make ci`.

**Found, for M (`ADDON_CONTRACTS.md` §1)**

- **The Safe-named hook rule refuses every Portal 7 and Portal 8 hook.** Bits `0x2044` and `0x20CC` both carry a return-delta
  flag. Real hooks, read from `Initialize` logs and confirmed by `portal()`, are refused in fork case (h). Those tokens have
  only M1 unless M and the auditor change the rule. Design §7 now says so.
- **M1's `confirm` returns the asset in the pool id, not 0:** `PriceRead` has no quote address.
- **`setBand(asset, 1, type(uint128).max)` is accepted,** which is M2 by another name. Proposed: a ceiling in
  `verify_batch.py` in the tooling run.
- **D1's settings (12 s, minSamples 10, window 600 s) now refuse** with `WindowTooThin`, because the contract enforces design
  §6.5's own rule. The proposed defaults are 30 s, 150 s, 10, 600 s.

**Fork**

- Plain anvil 1.7.1 forked from Arc at **28,876,000**, the official host on anvil's argv only, 25 CU/s, port 8590.
- The line deployed by `tools/portal9-rehearsal` (node … check, `RUN_LABEL=D2`; `D2-rehearsal-log.txt`): stage A 17 tx,
  38,232,544 gas; bundle 2 2,766,875 gas; signers 238,241 gas; `nonce()` 3; **CheckPortal9 230 / 0**.
- **Local-only departures** (restored with `git checkout` after; the Safe-state file moved out of the tree): the anvil
  config's `measuredAtBlock` set to the fork block; the short holders topped up.
- **A mistake in this run:** the first top-ups passed `anvil_dealERC20`'s arguments in the wrong order, so the rehearsal stopped
  at `fundsafe` (ARGUS balance 0). I corrected the top-ups and resumed from `fundsafe` on the same anvil.
- **Reads on the official host, beyond anvil's own forking:** four `eth_getLogs` of 2,000 blocks on the PoolManager, about
  1.2 s apart, and about 44 `eth_call`s through anvil, 0.5 s apart per pool. **Those calls were not individually spaced ≥ 1 s;**
  only anvil's 25 CU/s limited them. Anvil's log shows no 429 or refusal.

**Tests**

- **Non-fork: 130 / 130,** in 8 suites, also under `FOUNDRY_PROFILE=ci` (5,000 fuzz runs; 512 x 500 invariants).
- **Fork: 14 / 14** (`D2-fork-output.txt`), cases (a) to (h) at the predicted addresses.
- The ring and TWAP are checked against a reference model that integrates each window directly: 3 fuzz tests, 3 invariants.
- **Via-IR caches `block.timestamp` across `vm.warp` in a test.** A failing assertion showed it, so every add-on test uses
  `vm.getBlockTimestamp()` and `vm.getBlockNumber()`.
- **Band in practice:** with a $5,000 buy into Q's pool before the launch, (d)'s in-swap level refresh did not happen; with $200
  it did. That fits a ±30% band refusing, but I did not isolate the cause.

**Gas.** Largest read 44,375 of 150,000 (30%; full ring, cold). Worst bond path 252,508 of the hook's 396,000 (three recorded
constituents on full rings). Table in `ADDON_CONTRACTS.md` §4.

**Mutants.** 191: 189 killed, 0 survived, 2 not killed and recorded (S10 equivalent; D4 a guard only a corrupted file reaches).
The first run's survivors R18 and R80 were test gaps, now closed; six fuzz-only kills got deterministic tests. Unit suites
only. `mutation/SUMMARY.md`.

**Predicted addresses (anvil config).** Recorder `0x8881…9565`, recorded reader `0x61A6…0905`, feed `0xEB3C…222f`, M1 reader
`0x27A5…49D0`. No collision with the line's 18. Same from a clean build and from another checkout path. An earlier committed
copy was stale (a cached build hid a remapping change); the freshness test caught it.

**Not built.** Tooling, keeper, site, runbook (later runs, by M's brief). The fork still uses the rehearsal's USDC stand-in, and
cases (g) and (h) add test liquidity, because those real pools hold none in range at this block.

**Rules kept**

- `git diff --name-only fc966d42 HEAD -- contracts-portal9/{foundry.toml,src,script,lib,remappings.txt} tools/portal9-deploy tools/portal9-broadcast tools/deploy-config tools/portal9-eventscan`
  prints nothing.
- The root `SESSION_LOG.md` is untouched, and so is `docs/portal9/SESSION_LOG.md`.
- No mainnet broadcast. `ARC_RPC_URL` exported from `rpc.OFFICIAL_ENDPOINTS` and never typed, except anvil's fork URL on argv.
- No tag made or moved; not pushed.

### 2026-11-01 — run D2b: the liquidity floor over the window

**Branch and starting point.** `portal9/v4-quote-addon` (worktree `~/argus/p9-v4-addon`). `git fetch`, then HEAD and origin both
`146b746c`. Read: `ADDON_CONTRACTS.md` §1 and §5, the two contracts, D2's entry above.

**M's decisions (2026-11-01).**

1. Portal 7/8 tokens are M1 only. `setNamedHook`'s return-delta refusal stays as built, with no code-hash exception. Whether known
   hook families could later be trusted for M3 is a question for the external auditor, alongside AF-350. Recorded in
   `ADDON_CONTRACTS.md` §1 and design §7/§8.
2. The band-width ceiling goes into `verify_batch.py` in run D3, with no contract change. **My proposal, for M to confirm in D3:**
   `hi / lo` ≤ 4 hookless, ≤ 2 hooked. I did not measure 7-day price ranges; D3 should check the ceilings against them.
3. Fix now: D2's floor read only the latest sample. Built below.

**Built**

- **Recorder.** Each `Observation` gains a Q128 seconds-per-liquidity cumulative, advanced with the tick cumulative using the previous
  sample's liquidity over the elapsed time. It takes a second storage slot. `consult` now returns
  `(meanTick, harmonicMeanLiquidity, latestLiquidity, bandLo, bandHi, nativeCounter)`. It refuses with `LiquidityTooLow` when the latest
  is under the floor, and with the new `WindowLiquidityBelowFloor` when the harmonic mean is.
- **Zero liquidity.** An interval at liquidity 0 adds `dt << 192` in place of dividing by zero. v3's `max(L, 1)` would count it as
  liquidity 1, which is not "below any floor". The scale is what makes it refuse at any floor. The overflow and rounding review is in
  the NatSpec, and the mean is capped at the `uint128` maximum.
- **Reader.** Still a pure view. It applies the route's `minLiquidity` to both the latest and the mean. Applying it to both was my
  choice; the brief named only the feed floor.

**Fork.** The rehearsal line was deployed on anvil at block 28,876,000. Stage A 17 tx, 38,232,544 gas; stage B 9 tx, 5,386,836 gas;
Safe nonce 3; **CheckPortal9 230 / 0** (`D2b-rehearsal-log.txt`). Local-only departures, restored after: the anvil config's
`measuredAtBlock`; the short holders topped up; the Safe-state file moved out of the tree.

**Tests**

- **Non-fork: 164 / 164,** in 9 suites, also under `FOUNDRY_PROFILE=ci`. New: `WindowLiquidity.t.sol` (30), with the one-sample
  spike in a thin window refused, steady liquidity passing, a zero-liquidity sample, and the boundary at exactly the floor. The
  reference model and its invariants now integrate the mean too.
- **Fork: 15 / 15** (`D2b-fork-output.txt`): cases (a) to (h) again, plus (i), liquidity added on the real hookless WETH/USDC pool just
  before a sample and removed after, which the read refuses.
- **Mutants: 216: 214 killed, 0 survived, 2 not killed and recorded** (S10 equivalent; D4 a guard only a corrupted file reaches).
  Unit suites only. `mutation/SUMMARY.md`.

**Gas** (full table with changes: `ADDON_CONTRACTS.md` §4). Worst single read 49,300 of 150,000 (33%, +4,925). `[M3,M3,M3]`:
Portal 199,134 (+14,775), bond path 267,283 (+14,775), which is 67.5% of the hook's 396,000 and leaves 128,717. A storing `pokeChecked`
on fresh slots 71,667 (+24,600), so about 92,600 as a transaction while the ring fills; ring wrapped 38,649, about 60,000 as a
transaction. D2 did not measure the wrapped case.

**Predicted addresses (anvil config), regenerated.** Recorder `0xA3A5e606504b474c735F00f9f0CFFa2Db0C037a2`, recorded reader
`0x78f759D30D942d0707546835268f1E15D29FC893`. Feed `0xEB3C…222f` and M1 reader `0x27A5…49D0` did not move. `addon-config.anvil.json`
holds constructor inputs only, so it did not change. Same file from a clean build and from another path.

**Limits this fix leaves, for M**

- One zero-liquidity interval refuses the whole window at any floor, so the feed pauses for up to the window (600 s or more).
- Recovery lags: after a real drop under the floor, reads refuse for up to nearly a window after depth returns.
- Liquidity spiked at every sample still passes. To do that an attacker must hold the liquidity across each sample, so a mean
  above the floor needs a spiked share of at least `1 − L / floor` of the window. The band still bounds the price.
- A stored bond price still outlives refusals by up to about 10 minutes (D2's note); this run does not change it.

**Mistakes and corrections in this run.** My first rounding note overstated it: below 2^64 a mean within 1 wei under the floor can
pass, and the NatSpec and fuzz test now say so. D2's entry says anvil's 25 CU/s limited its calls; I did not verify how that limit
works and do not rely on it here.

**Rules kept**

- `git diff --name-only fc966d42 HEAD -- contracts-portal9/{foundry.toml,src,script,lib,remappings.txt} tools/portal9-deploy tools/portal9-broadcast tools/deploy-config tools/portal9-eventscan`
  prints nothing.
- The root `SESSION_LOG.md` is untouched, and so is `docs/portal9/SESSION_LOG.md`.
- **Spacing:** every request to the official host went through `rpc_pacer.py`. Its log shows 26 requests, minimum gap 1.051 s, all
  status 200, no refusals, and no `eth_getLogs`. The count is low because anvil's disk cache for this block already held D2's reads.
- `ARC_RPC_URL` came from `rpc.OFFICIAL_ENDPOINTS`, in the pacer's environment only. Anvil's argv held only the loopback pacer.
- No mainnet broadcast. No tag made or moved; not pushed.

### 2026-11-02 — run D3: the deploy tooling for the add-on

**Branch and starting point.** `portal9/v4-quote-addon` (worktree `~/argus/p9-v4-addon`). `git fetch`, then HEAD and origin both
`69613873`. Read: `ADDON_CONTRACTS.md`, design §6.5 and §7, the add-on's sources, `tools/portal9-addon-deploy`, runbook §3.1, §6.4, §6.5, §6.7.

**Built** (one commit per item; each item's tests failed before it, since they name what it adds; details: `ADDON_CONTRACTS.md` §9)

- **T1.** The add-on and its deploy tool in `AUDITED_PATHS`; `tools/portal9-broadcast addon-deploy` under stage A's gates, simulate first, refused before stage B; `BroadcastAddon`; `tools/portal9-addon-deploy predict --production`; the predicted file holds runtime code hashes (the four addresses did not move).
- **T2.** The two kinds and readers; `KNOWN_VENUES` POST_DEPLOY rows from the predicted file; both refused at deploy by the preflight, bundle 1's check and the forge gate.
- **T3.** `addon_batch.py` and `verify_batch.py`'s `addon-<op>` kinds; the floors, the hook rule, the band ceiling, M1's expiry and change limits refused in the tool first; nothing before 12.11b.
- **T4.** `venues.py` for the recorder and feed; `price_pools.py` recorded and M1 routes, with `--admit` for a new asset.
- **T5.** `measure.py --recorded-route`; AF-315 (0.25, 80%); AF-329.
- **T6.** `CheckPortal9` and the event scan's `--after addon`.
- **T7.** The proof below.

**The 7-day ranges and the ceilings (`ADDON_CONTRACTS.md` §9.2; M confirms them).** 633,522 swaps on 6,845 pools, blocks 27,955,031 to 29,147,998 (2026-10-26 to 2026-11-02 UTC). Hi / lo of 600-s means:
WETH's pool 1.139, hookless whole-week pools at most 1.77. **`BAND_CEILING_HOOKLESS` stays 4.** Launch-hook pools with a whole week (no Portal 9 pool exists to measure): median 1.74, 16 of 19 at or under 3,
6 of 19 above 2. **`BAND_CEILING_HOOKED` is 3, not D2b's 2.** I decided this against my own earlier proposal: at 2 a median week has only 1.15 times the room, so a hooked quote would keep pausing. It costs bound: 1.73 times either way instead of 1.41.

**The proof (`ADDON_CONTRACTS.md` §9.5).**

- **The pin, 23,926,200, keeper `3a5500ec`, through 12.11b, then the add-on deployed and M1 for COOL.** Deploy day against the committed `.anvil` set: predicted file, bundles 1 and 2 and claims byte-identical; the manifest equal but `fund.sha256`; 12.11a and 12.11b the same SafeTx hashes. **The seven canary batches and the fund batch are not byte-identical:** they differ in their time- and price-dependent words only, as every earlier run does, and `compare_deploy_day.py` fails on any other word. COOL priced at the Safe's price; `check --after addon` 251 / 0 and 26 / 0; the scan CLEAN.
- **Block 28,876,000, WETH's real pool, 340 half-hourly samples simulated, then the defaults.** Priced at $2,256.15 inside a 3.0 band; `check --after addon` 251 / 0; the scan CLEAN; DR-C-110 passes on `measure.py --recorded-route`. What that cannot show is in §9.5: above all, a still pool, no real week.

**Tests.** 145 new pytest cases: `tools/deploy-config` 567 (from 433), `tools/portal9-eventscan/tests` 81 (from 70). 13 new forge tests. **Mutants:** 169 new, 168 killed, PU7 explained (`mutation/SUMMARY.md`). The nine earlier mutants this run moved were re-pointed and re-run: 9 of 9 killed. **The add-on's fork suite was not re-run:** `contracts-portal9-addon/src` did not change.

**Problems the proof found, fixed before it counted:**

- `venues.py evidence` refused a Safe feed whose planned price was not set yet, which is every first approval. Unit tests with a price set could not see it.
- `CheckPortal9` flagged WETH as "NOT admitted at deploy" after the add-on admitted it. It now allows that at `--after addon` only.
- `measure.py --recorded-route` crashed on its first real call: I had unit-tested its parts and not the whole, so it now has a fake-node test too.
- My first 7-day scan asked for only 40 of the 80 pools' keys per chunk, so most came back without one; `--keys` finds each by a binary search on its price instead.
- `make ci` ran `pytests` before `addon-build`, so on a clean checkout the new tests would have skipped silently. `addon-build` now runs first.
- Mutants found gaps: four predicted-file fields not separately bound (D12-D15), a stale predicted file (D3-10), a second re-add of a feed (D3M-4), the last sample's liquidity (D3M-9), a new asset's address at `verify` (D3-87), the reader's kind in `evidence` (D3-95). Each has a test now.

**Rehearsal departures, local only, restored after:** the pin's anvil runs with the runbook's flags, without D2b's `--gas-limit 30000000` (a Safe transaction with `gas` 30,000,000 stayed pending, with no upstream request and no CPU, under that flag at Prague; I did not find out why). `rehearsal_safe.py` polls by `REHEARSAL_RECEIPT_POLL_S` and `REHEARSAL_RECEIPT_TIMEOUT_S`, defaults as before, because anvil forwards a pending transaction's receipt query to the host and each poll then costs a paced request. The M3 fork: the config's `measuredAtBlock`, topped-up holders, a temp manifest with no canaries.

**Rules kept**

- `git diff --name-only fc966d42 HEAD -- contracts-portal9/src` prints nothing.
- The root `SESSION_LOG.md` and `docs/portal9/SESSION_LOG.md` are untouched.
- No mainnet broadcast. `ARC_RPC_URL` came from `rpc.OFFICIAL_ENDPOINTS`, in the pacer's environment only. Anvil's argv held only the loopback pacer.
- **Spacing:** every request to the official host went through `rpc_pacer.py`: 10,967 requests, minimum gap 1.048 s, `eth_getLogs` of at most 2,000 blocks and one address. 10,966 answered 200. **One answered HTTP 400,** on a body the log could not name a method for; I could not tell which client sent it, and it was passed back as received. The host's `-32014 internal error` stopped three rehearsal starts, on account reads at the pin. I added a resend with a doubling wait to the pacer for that error (logged as `internal-retry`), since rpc.py already treats it so; after that it did not recur (0 resends logged), so the resend is untested on a real error. User-agents untouched.
- No tag made or moved; not pushed.

### Run B18 and its two follow-ups (keeper `ca2af9d2`, copied from `keeper/HANDOFF.md` "Run B18 (2026-11-02)" at that commit)


The keeper's side of the v4 quote add-on (M's decision 2026-11-01; contracts runs D2, D2b, D3 at `da459cd1`, branch
`portal9/v4-quote-addon`, read with `git -C` and its build's `out/` read only), on `portal9/audit-final-1-keeper` from
`3a5500ec`. Commits prefixed `Keeper audit-final (run B18)`, one per item; not pushed. M3 (`V4_RECORDED_TWAP`): a recorder the
keeper feeds, read as a 600 s mean inside a Safe band. M1 (`SAFE_SET_PRICE`): a Safe-set price with an expiry; Portal 7/8
tokens are M1-only. Enabled only after deploy day (after 12.11b). The root `SESSION_LOG.md` is untouched and
`docs/portal9/SESSION_LOG.md` is not recreated; `contracts-portal9/` and `tools/` are untouched; no tag moved or created; no
mainnet broadcast. Node 24.21.0.

| Item | Commit | Change |
|---|---|---|
| 1 (feeding) | `e03e47f8`, follow-up `f65fabbc` | `src/modules/p9/addon.ts`: `AddonDuty` (`:219`), the crank's `p9-addon` loop (1 s; reads nothing while no feed is due, at most 15 s between reads). For each feed, once the head's timestamp reaches the last sample + the recorder's `minSpacing` (read every time, so a Safe `setFeedParams` needs no restart), the tick from the PoolManager's Slot0 at the latest block, then `pokeChecked(asset, tick, maxDevTicks)`. **Never earlier:** a later block's timestamp cannot be smaller, so the send stores. Its own send module `addon`; through the lane, journal, gates, failover and final-gas preflight (`createAddonVerifier`: a `Sampled` log of that asset from the recorder, at the signed gas). **Refused:** `recorder.isKeeper(addon.keeper)` false, read every pass; a closed gate. **A skip:** a refusal before signing (`TickMoved`, `PoolManagerUnlocked`, inside `minSpacing`, named in `lastRefusal`), or an included poke that stored nothing; it retries at the next tick and counts toward `p9:addon-poke-skip-run:<asset>`, not `reverted:` or `silent-noop:` (`recordSkipRun`, the lane's `skipRuns`). The keeper lane is kept from other work while a poke is due. `abi/addon/` vendored from `da459cd1` (`SOURCE.json`); `abi/p9` untouched. |
| 2 (alerts) | `518a0355`, follow-up `f65fabbc` | `src/modules/p9/monitor-addon.ts` `addonPass` (`:93`), one pass per monitor pass, sending or not, before the runner's population check. §6's rows below. `/status` `addon.feeds[]`, `addon.reads[]`. |
| 3 (route monitor) | `c5060bf5` | Reader modes; floors; the guard; below. |
| 4 (validation, examples) | `9253ef40` | `handoff-check` `checkAddon` (`scripts/handoff-check.ts:227`), `AddonConfigError`; the examples; below. |
| 5 (rehearsal) | `256d7883` | `scripts/rehearse-p9.ts --addon` (`runAddonRehearsal` `:625`, `addonBindings` `:580`); proved on a fork, below. `maxDevTicks` default 20, measured. |
| Record | (this record) | §6 rows and recount; `KEEPER_MAX_GAS` row; `config/keeper.env.example` note. |

**New config keys.**

| Where | Key | Default | Rule | Meaning |
|---|---|---|---|---|
| `send.json` | `modules.addon` | absent, so closed | boolean | the feeding duty's switch. Needs `send: true`, KEEPER_SEND=1 and `p9.yaml` CRANK with `send: true`; **`modules.p9` does not apply**, so feeding can run with the cranks off |
| `p9.yaml` `params.addon` | `recorder`, `keeper` | none (the block absent: off) | addresses; `keeper` one of `operations.json` wallets, not a holder or the hub (`handoff-check` refuses both); **a dedicated key is required in production** (role `addon`; `handoff-check` warns on a crank wallet) | the recorder; the one wallet that pokes. **The feeding duty runs on the paid node, not the official host** |
| | `feeds` | none | `all`, or a non-empty list of assets | **The recorder has no list:** `all` reads its `FeedAdded` logs (one address, at most 2,000 blocks a request, 8 windows a tick while behind, once a minute at the head with a 120-block overlap) |
| | `fromBlock` | none | decimal string; required with `all` | the recorder's deployment block |
| | `maxDevTicks` | **20** | 0 to 5,000 | below |
| | `pokeSkipRunAlert` | 10 | 2 to 1,000 | a refused poke retries a second later, so about ten seconds of a moving pool; `crankSkipRunAlert`'s 5 would fire on one busy few seconds |
| `p9MonitorFile` `readers` | `{ "mode": "recorded", "recorder" }`, `{ "mode": "safe", "feed" }` | | an address each; any other key refused | the add-on's two readers |
| `p9MonitorFile` `addon` | `enabled` | true when the block is present | boolean | `false`: validated and unused, and with no `params.addon` no add-on read is spent |
| | `m1Pools` | `{}` | asset → `{ "kind": "v4", "manager", "key" }`; hooks and a native counter allowed | the asset's own pool, for the divergence check |
| | `m1DivergenceWarnBps` | none | 1 to 10,000; required with any pool | M's band; no default, as AF-29. The example's 500 is a placeholder |

**`maxDevTicks` 20, and why.** Too low costs a retry; too high lets a sandwich around the keeper's transaction write a moved
tick. Measured, read-only: PoolManager `Swap` logs of seven real pools, blocks 27,955,031 to 28,385,030 (430,000 blocks, 60.7
hours; `ticks across 2 blocks`, the read-to-inclusion gap). **Only 60.7 hours of the planned week:** the official host's 429s
rose (88 of 498 requests at 1.05 s spacing), so I stopped rather than keep asking, and used what had been answered.

| Pool (D3's table) | Swaps | Moves over 20 ticks in 2 blocks | Over 50 | Share of pokes refused at 20 |
|---|---|---|---|---|
| EURC hookless | 590 | 0 | 0 | 0 |
| cirBTC hookless | 120 | 4 | 1 | about 0.002 % |
| WETH hookless | 187 | 5 | 1 | about 0.002 % |
| ARGUS hookless | 1,667 | 213 | 97 | about 0.1 % |
| ASTOCK hookless | 508 | 337 | 275 | about 0.16 % |
| Portal 8 hook, two pools (no Portal 9 pool exists to measure) | 633, 768 | 55, 581 | 37, 271 | about 0.03 %, 0.27 % |

Share = moves × 2 blocks / 430,000: a poke is refused only if a swap that large lands between its read and its inclusion. At
2,880 pokes a day the worst hookless pool refuses about 4.5 a day, and a refused poke retries a second later, so a run of ten
needs a pool moving past the bound every second for ten seconds. 50 refuses barely less (275 against 337 on the worst pool), so
it buys nothing. **The bound at 20:** about 0.2 %; one sandwiched sample moves a 600 s mean of 20 samples by at most about 0.01 %,
and sandwiching every sample moves it by at most 0.2 %, at a cost each time. Only the band bounds a compromised keeper, which
can pass any value (ADDON_CONTRACTS §3).

**Item 3: what applies to which kind, and why.**

| | M3 (recorded) | M1 (Safe price) |
|---|---|---|
| Floor alerts | Yes: **the lower of the window's harmonic mean and the latest sample**, because `read` refuses when either is under `minLiquidity` (the brief said the harmonic mean; a route floor above the feed's would otherwise miss a drained latest). A `consult` refusal's own figure (`WindowLiquidityBelowFloor`, `LiquidityBelowFloor`); with none (`Stale`, ...), the latest sample | No pool, so none: only expiry |
| Primary rule, `p9:quote-unpriced` | As any pool; the spot context is the live pool's, at 18 decimals on a native counter | Unpriced fires as before and the route check completes clean |
| `p9:deeper-pool`, `-unapproved`, `p9:route-thin` | **Apply.** The recorded pool's dollars are the live pool's in-range notional, the same measure as a v4 candidate. Its own pool is excluded by pool id. A second pool is a real option (the registry cross-checks) | **Do not apply.** A Safe price has no dollars to compare, and adding a pool is moving the quote to another model, the Safe's decision (ADDON_CONTRACTS §5). No candidate is read |
| TWAP guard | **Yes, when a second venue qualifies:** the mean against another market catches a held tick or a price steered inside the band. **With none, no `p9:twap-guard-missing`:** the Safe's band is on chain and a plain TWAP quote has nothing like it, and a launch's own hooked pool is often its only pool, so the warning would stand forever. `/status` `twapGuard[]` `bandBounded: true` says so. | **No second venue.** `p9:addon-m1-divergence` instead: the Safe's price against the asset's own v4 spot, the one market it can be wrong about. Warn only: a thin pool's spot is easily moved, and the Safe's price exists because that pool is not trusted to price |

A mixed route (an M1 pool beside a market pool) applies each column to its own pool. A route of the add-on's kinds whose reader
the file does not bind is a configuration error, as any kind; a host with neither `params.addon` nor a bound reader spends no read.

**Gas and cost: measured on a fork, plain anvil, block 28,876,000, the real WETH/USDC pool `0x0e37…` (`rehearse-p9 --addon`), gasUsed from receipts.**

| A poke | gasUsed | Signed gas limit (estimate × 1.2 margin) | ADDON_CONTRACTS §4 said |
|---|---|---|---|
| While the ring fills (2.1 hours at 30 s) | **95,446** (every one of the 55 reported) | 147,760 | about 92,600 |
| Ring wrapped | **mean 62,065**, min 60,925; one at 78,025 (the first overwrite) | about 95,979 | about 60,000 |

**`KEEPER_MAX_GAS`'s guidance covers it:** the run planned under 3,000,000, and a poke is signed at estimate × margin, never at
the ceiling (a P9 send is). At `KEEPER_MAX_GAS_PRICE_WEI` 125 gwei a poke's balance check is about 0.018 USDC.
**Cost at Arc's price,** read through the pacer at head 29,198,183: base fee 20 gwei, `eth_gasPrice` 20.00115 gwei; 2,880 pokes a day:

| | Gas a day | Cost a day, per asset |
|---|---|---|
| Ring wrapped | 178.7 M | **$3.58** |
| First day (256 filling, then wrapped) | 187.3 M | **$3.75** |

ADDON_CONTRACTS §3 estimated $3.7 and about $5.7 while filling (a rate that lasts 2.1 hours). **Not measured on Arc itself:** the
gas is plain anvil's (`--hardfork prague`) and the price Arc's. A poke that reverts after its simulation is paid (unmeasured; it
needs a swap past the bound inside one block).

**Item 5: the rehearsal.** `node scripts/rehearse-p9.ts --addon RPC ADDON_PREDICTED FEEDS DATABASE OUTPUT POKES [LINE_PREDICTED]`
(`FEEDS`: `all:<recorder's block>` or `asset,asset`. `runAddonRehearsal` also takes the path from `PORTAL9_ADDON_PREDICTED`;
the command line names it). The predicted file is held to the line's rules (the chain, the actors, every address
and runtime hash; with the line's file, the same Safe and Portal), and each contract's code on the fork must hash to its
prediction. **Proved:** plain anvil 1.7.1 through one `rpc_pacer.py` (ARC_RPC_URL in its environment only; anvil's argv loopback),
fork block 28,876,000; 498 host requests, smallest gap 1.05 s, `eth_getLogs` at most 2,000 blocks with one address; 88 answered
429, each waited out. The four contracts by their CREATE2 salts and constructor args from `addon-predicted-addresses.anvil.json`
through `0x4e59…`, **all four runtime hashes MATCH**; by impersonating the Safe: `setKeeper`, `addFeed(WETH, 30, 150, 10, floor)`
(D3's floor), `setBand` (D3's). Then the duty: three runs (30 pokes; about 200 in a run stopped by my own 5 s receipt wait, which had no report, so its gas is not in the table; 40), 273 samples on the feed in all, the ring wrapped:

| Check | Result |
|---|---|
| Every poke | `proved` in the journal, `Sampled` from the recorder |
| A tick straight after each poke | **sent nothing, 70 of 70** in the two reported runs |
| `feeds: all:<block>` | found WETH from the recorder's real `FeedAdded` log |
| A stale tick through the real lane | **refused before signing, no nonce spent;** named `TickMoved(-199106,-198086,20)` from the contract's real revert |
| `consult(WETH, 600)` | mean tick -199,106; harmonic and latest 1,062,904,047,299,574; the band; D3's figures |
| `reader.read` (a direct call: no registry on this fork) | **$2,256.15**, D3's price; with no poke past `maxAge`, the custom error `0x2147b2c0`, `Stale` |
| Past `maxAge` with no poke | `consult` refuses `Stale(153,150)`; **`p9:addon-feed-stale` critical on the real answers;** the next poke resolves it |

**What remains for A23 (not shown here).** The line is not deployed on this fork, so the registry never routes a price: `prices`,
`twapGuard`, `p9:addon-unreadable`, the band edge and M1's alerts ran on fakes, with `reader.read` and the error decoding shown
once by hand above. A23 should, after 12.11b, with `REHEARSAL_ADDON` routes in place, pass `LINE_PREDICTED`, run the P9 monitor
over the real routes (M3 and M1), and run a hooked pool. No swap ran during the fork, so a tick that moves between read and inclusion
(a paid revert) was forced only through the stale-tick case. One feed only, one lane. **It takes a while through the pacer:** a poke
on the fork waits on host reads, 429s included (about a minute a poke at worst here): `--addon` has 10-minute timeouts for that.

**Alerts (§6).** New: `p9:addon-feed-stale:<asset>`, `p9:addon-unreadable:<asset>:<reason>`, `p9:addon-band-edge:<asset>`,
`p9:addon-m1-expiring:<asset>`, `p9:addon-keeper-mismatch`, `p9:addon-poke-skip-run:<asset>`, as the brief; **two more:**
`p9:addon-m1-divergence:<asset>` (item 3) and `p9:addon-unknown-feed:<asset>` (a named asset with no feed would go unfed silently);
`p9:monitor-error:addon` (warn, the pass's RPC failure, by the runner's pattern, not a new row). Recount: 92 rows, 104 key patterns.
**No migration; no new environment variable** beside `PORTAL9_ADDON_PREDICTED` (the rehearsal's).

**Runtime and status surface.** `keeper_runtime`: `p9:addon:<asset>` (the duty), `p9:addon-read:<asset>` (the monitor),
`p9:addon-feeds` (`feeds: all`'s assets and cursor), `p9:addon-poke-skip-run:<asset>`. `p9_monitor_state`: `addon:keys`.
`/status` `addon`; `twapGuard[]` `bandBounded`. A new crank loop, `p9-addon`. `/healthz` unchanged. The journal gains module `addon`.

**Tests.** `test/audit-final-b18.test.ts` (item 1 eleven, item 2 six, item 3 eight, item 4 one, the review's one),
`test/rehearse-p9.test.ts` (item 5 two), `test/examples.test.ts` (the examples, the commented block through the real parser).
Against the source before each item: items 1 to 3 and 5 fail at the import of the new module or export, item 4 on its assertion
(checked for items 1 to 4 by archiving each commit with the final test file). `test/handoff-check.test.ts` and `test/audit-final-b15.test.ts`
each changed one line with item 1 and item 4: the switch list's text and the example's count of pool readers.

**Checks.** At `256d7883` plus this record: `npm run typecheck` clean; `npm test > /tmp/b18-test.log 2>&1` exit 0: **877 tests, 876 pass, 0 fail, 1 skipped** (the real-snapshot import, as before), 91.8 s (B17: 848 / 847 / 0 / 1; +29: 27 in `test/audit-final-b18.test.ts`, 2 in `test/rehearse-p9.test.ts`). `handoff-check` through `checkHandoff` in full and `--post-deploy` on an example-built
host (tests); not re-run: its command line on the CI fixture, `npm run test:a6` (the sender changed only in `#skipRun`'s key and threshold, covered by
`test/journal`, `test/audit-final-b13`), Docker.

**Found, not fixed / for M.**
1. **`p9:addon-feed-stale` is critical at `maxAge` on a feed no quote prices from** (the 7 days of history, §5), as the brief says. It pages for a gap that stops nothing, though DR-C-110 reads the gap later (`routed: false` in the payload). M's call whether that stays critical before a route exists.
2. **Two criticals for one cause on a Stale M3 quote:** `p9:addon-feed-stale` and `p9:addon-unreadable:<asset>:Stale`, plus `p9:quote-unpriced` when alone. As the brief. For M1 I folded `Expired` and `NoPrice` into `p9:addon-m1-expiring` (the brief's "cleared or expired" is that alert).
3. **Critical at `age >= maxAge`, a second before the contract refuses** (`age > maxAge`): "critical at maxAge" as written.
4. **`p9:addon-band-edge` sees only a routed feed:** an unrouted feed has no route to build a price with, and the Safe sets its first band from a measurement anyway.
5. **The brief's "all feeds the recorder lists" has no contract getter**: `all` reads `FeedAdded` logs from `fromBlock`. A removed feed is dropped at its `feed()` read. For the next contract run: an `assets()` view would remove this (not asked; the add-on is unaudited, so it is still cheap).
6. **A poke is sent from one wallet, one nonce at a time.** Round trips of 1 to 2 s against a 30 s slot give about 15 to 30 feeds on one key; more would need a list of keepers (the recorder allows it, this block names one). Not measured. If `addon.keeper` is a working crank wallet, its lane is held for a due poke, which delays cranks by about a second per poke; a dedicated wallet avoids that. M's call; both work.
7. **"Retry next block" is the next loop tick:** 1 s, about two Arc blocks.
8. **The official host's 1 s spacing is not enforced on this duty in production.** Like the keeper's other loops (B16 found #5), it relies on the pool's 429 handling, and only `factoryScanPacing` paces. With the official host as an endpoint, one feed costs a few reads every 15 s and a few a slot. The 429 rate above (18 % at 1.05 s) says a paid node should carry it.
9. **The first-sample gas is D2b's estimate + 3 %** (95,446 against about 92,600), the wrapped 62,065 against about 60,000. Not a discrepancy in the contract; the estimate was scaled from forge's call gas.
10. **`handoff-check` cannot see the Safe's `setKeeper`,** being offline: `p9:addon-keeper-mismatch` does, at the first pass. Likewise a keystore for `addon.keeper`: `keyOnThisHost` in the same alert.
11. **M1's `m1Pools` are per asset by hand:** the monitor cannot find a Portal 7/8 token's hooked pool by itself (the `v4-pools` stream records hookless pools only). An M1 asset with no entry has no divergence check, and `/status` shows `divergence: null`.
12. For the runbook's §6.8 (contracts): after `setKeeper`, `params.addon` and `modules.addon: true` go in before the `addFeed` batch, or the first sample ages; the duty polls, so no restart is needed for `addFeed` itself, but editing `p9.yaml` needs one.

**Follow-up (M's answers, 2026-11-02; commit `0d3bfc4a`).** Found items 1, 5 and 6 are decided. (1) `p9:addon-feed-stale` with no admitted quote on the feed (`routed` false) is a warning at both `maxAge / 2` and `maxAge`; with a route it stays warn, then critical at `maxAge`, and a stale feed goes critical at the first pass after a route appears. (5) No `assets()` view: `feeds: all` stays on the `FeedAdded` logs. (6) **`addon.keeper` must be a dedicated key in production, and the feeding duty runs on the paid node, not the official host.** Every valid keeper used to be a crank wallet, so `operations.json` gains the role `addon`: that lane sends only the pokes, takes no crank work and is topped up like a crank wallet. `handoff-check` (full, `--post-deploy`) warns on stderr, without refusing, when the keeper is a crank wallet. It refuses (`AddonConfigError`, every mode) a holder keeper, which can never feed because the crank opens no lane for it (M, follow-up 2, restoring B18's refusal), and a hub keeper; an `addon` keeper passes. The rehearsal now expects the warning past `maxAge` (no route on the fork), and that one-line assertion was **not re-run on the fork**; the table above is the original run. H2's key count now includes this wallet.

### Run C9 (s16) (site `5f82d00a`, copied from `docs/portal9/site/SESSION_LOG_SITE.md` at that commit)

- **(s16) 2026-11-02, run C9: the v4 quote add-on** (branch `portal9/audit-final-1-site`, from `baa158d0` =
  `origin/portal9/audit-final-1-site`). M's decision of 2026-11-01/02: v4 tokens as quote assets through an add-on the Safe enables
  after deploy day, with no change to the line (`git diff 3fe7f7b7 da459cd1 -- contracts-portal9/src` is empty). Read with `git show`
  at the add-on's `da459cd1` (`portal9/v4-quote-addon`; not audited, nothing deployed), the line's `3fe7f7b7`, `[SITE]` `b3fdee41` and
  the keeper's `ca2af9d2` (Run B18), and from the two finished builds, read only (the add-on's `out/` in `~/argus/p9-v4-addon`, the
  line's in `~/argus/p9-af-contracts`, each checked by source keccak). Docs only, under `docs/portal9/site/`. No RPC, no network
  call, no build; no other worktree edited. One commit per item (§6.10):
  - Item 1 (`133f61e8`): §2.6, §2.6.1, the list from the index and the registry's views, each entry's source by `kind`, every call's
    selector. Item 2 (`e8e8b6af`): §2.6.2, the reason from each entry's own reader, copy. Item 3 (`3b329a4c`): §2.6.3, W1…W4, draft for M.
    Item 4 (`b3f6d0b0`): §2.6.4, the price used and the hash, `TermsChanged`. Item 5 (`49ec7b1c`): §2.6.5, the two-hop route, its quote
    through the real transport, what is refused. Item 6 (`8f2a5133`): §2.6.6, mint and redeem only. Item 7 (`e88dd66f`): §2.6.7, §5,
    `recompute-selectors-c9.py`. Item 8 (`db5d1888`): §2.6.8, the add-on's events, DefiLlama. Item 9 (`58418875`): §2.6.9, proposed.
  - This commit: §7 X27…X33, §6.1, §6.2 O20…O27, §6.10, §0, the header, §8, Appendix A's pointer, Appendix B.7's row.
  - `recompute-selectors-c9.py`: **83 values, 105 checks, 0 not matching** (a planted wrong selector and address each failed it).
    `recompute-selectors-c6.py`: 79 checked, 0 not matching.
  - Found where the brief and the source differ (§6.10): `PartialFill` binds all four orientations; `sell` with `outToken = 0` needs
    no Zap leg (kept off the panel under M's rule, O23); the reason is not in `priceUsd`; the registry has no list view; the manifest
    check is §5's; a new launch's seed and start tick are fixed by the price at launch (W4). Corrected in this run before it was
    final: a Portal line citation that was still `e1fac943`'s.
  - Not verified (no network; O22, O26): the two-hop revert quote on Arc; the reserve's margin with a hooked second hop; Portal 7's
    hook source; what DefiLlama prices.
  - Logged here; the root `SESSION_LOG.md` is untouched and `docs/portal9/SESSION_LOG.md` is not created on this branch. No tag made or
    moved. Not pushed.

## 2026-11-03 (am-19) — P9 audit final, run A23: the v4 quote add-on on the audit branch, M's decisions, the rehearsals, the tag (AF-376…AF-402)

- **Branch:** `portal9/audit-final-1`, from `fc966d42`, fast-forwarded to `da459cd1` (`portal9/v4-quote-addon`). The add-on's runs,
  keeper B18 and site C9 are copied above. `contracts-portal9/src` unchanged (`git diff 3fe7f7b7 HEAD -- contracts-portal9/src` empty).
  No mainnet broadcast; nothing pushed; the keeper and site worktrees read with `git -C` only. Root `SESSION_LOG.md` untouched.
- **Found and fixed:** `make ci` on a clean checkout (`d92e43fa`; the add-on's size gate had seen 0 contracts and the batch tools' tests
  had skipped silently); the dedicated add-on keeper could not be enabled (`cd2da081`).
- **Items:** M's decisions `f7ed399e`; register `6d7ddc90`; runbook §6.8 `0099639f`; rehearsals `6d574156`, runbook §9 (A23); records, hand-off
  docs and tag below. Full record: `audit/P9_AUDIT_FINAL_CHANGES.md` §4.26; checks in §6.
- **The rehearsals:** (A) pin 23,926,200 plain and Arc: through 12.11b, deploy-day comparison clean but the named words, add-on 4 tx
  3,674,598, M1, a launch, 251 / 0, scan CLEAN, `nonce()` 22. (B) block 28,876,000: real WETH/USDC v4 pool and a canary's own hooked pool, the keeper
  feeding, the week **simulated**, M3 routes, a latch, the alerts on real routes, B18's unrun assertion re-run and holding, M1 ↔ M3 live, `nonce()` 28.
- **The host:** 429s throughout. Pacer at 2.5 s, 11,586 requests through the rehearsals, 137 answered 429, each waited out; no user-agent changed.
- **Disclosures (detail in §9 (A23)):** the CLI gates cannot run on a fork, so three named substitutions; `measure` ran after the routes, not before; an M1 price had expired at the first switch, re-done live; the rehearsal keeper is the crank address; the opt-in for Argus tokens on M3 is a rule, not a tool gate; `make test-fork` needed the pacer named `localhost`.
- **Tag:** `portal9-audit-2026-11-03` on `cd2da081`. Existing tags not moved.
- **Not final:** 66 (M 41, Potato 20, Andrew 4, the dev team 1).

## 2026-11-06 — Portal 9 round 8, deploy tooling fixes (branch `fix/r8-tools`, from `arc-chain` `e4a57239`)

- **Items:** T1 and T17 (`b6b6ec03`), T2 (`e345cb76`), T18 tools part (`85175575`), T12 a (`fdb13c0f`), T12 b (`56eadab1`),
  T9 (`13860a79`, `caec3f0b`), T10 (`76c96ea8`), T11 (`b7229b3f`, `a1f9517b`), T12 d (`214792de`), C3 by procedure with two
  two-call ops (`0980d323`), T12 c (`e04dc02b`), mutants (`1c1dc192`). Full record: `audit/round8/FIXES_TOOLS.md`.
- **`$AUDIT`** is `cd2da081` (owner, 2026-11-05: no external audit). This branch changes audited tool paths, so it needs the
  next review round and a new tag before mainnet use.
- No broadcast, no transaction, no RPC URL on a command line, no forge build; `contracts-portal9/src`, `script`, the add-on,
  the keeper and the site untouched. Root `SESSION_LOG.md` untouched. Pushed to `origin fix/r8-tools`; no PR, no merge.

## 2026-11-06: Portal 9 round 8, the v4 quote add-on's fixes (branches `fix/r8-addon`, `fix/r8-addon-tools`)

- **`fix/r8-addon`** (from `arc-chain` `e4a57239`, merged): C1 the recorder's gap rule, measured before (`90bf6508`: 55% of
  the window held, 21.7% high) and after (none); C2 the Safe feed's baseline survives `clearPrice`, one unflagged change per
  block; C4 named hooks refused with a swap callback or no code, pinned by code hash, a dynamic-fee named key refused; T18 D4
  killed, 256 mutants, the 38 new or changed ones run (38 killed); the four predicted addresses and the keeper ABI copies
  regenerated (additions only). Full record: `audit/round8/FIXES_ADDON.md`.
- **`fix/r8-addon-tools`** (from `e4f17cd4`): the add-on's batches read `baselineOf` and model one change per block;
  `DEFAULT_MIN_SAMPLES` 15; the C4 refusals pre-checked; `correct-price` and `stop-price` run end to end. The keeper names
  the new errors and events, and a `GapInWindow` alert says when the quote reads again. New addresses in the keeper's
  rehearsal test and the site spec; the add-on doc's review status per the owner's ruling. Record: `FIXES_TOOLS.md`
  post-merge section and `FIXES_ADDON.md`.
- The round 8 changes await the next review round before mainnet use. No broadcast, no RPC URL; `contracts-portal9/src`
  untouched (tree `1d6915f4`); root `SESSION_LOG.md` untouched. The add-on fork suite was not run (no `ADDON_FORK_RPC`).

## 2026-11-08: Portal 9 round 8, the Migrate rows recorded (branch `docs/r8-migrate-af`, from `arc-chain` `d9d77e3c`)

- Dated status notes in `audit/P9_AUDIT_FINAL_CHANGES.md`, from `fix/r8-migrate` (merged as `d9d77e3c`; record
  `docs/migrate/R8_FIXES.md`): AF-408 CLOSED (C5 accepted by the owner, 2026-11-08), AF-421, AF-422 and AF-423 DONE
  (AF-423 after the owner ruled O13 include, 2026-11-08), AF-426's Migrate part DONE; §4.27's dated note and its counts
  (78 not final); §8.
- O13 recorded in `docs/migrate/ARGUS_MIGRATE_PRD_FINAL_v1.8_2026-11-08.md` (dated notes on O13 and §5 step 2),
  `docs/migrate/R8_FIXES.md` and `tools/migrate-snapshot/README.md`: the runbook flag is `--other-lp include`; the tool
  still refuses a run with no flag. Before any root, the real `other-lp.csv` is compared with M1.1's six ranges.
- Docs only. No code, no broadcast, no RPC. `contracts-portal9/src` and the root `SESSION_LOG.md` untouched.

## 2026-11-09: Portal 9 round 9 signed off, `$AUDIT` re-tagged

- The round 9 re-test (`audit/round9/RETEST.md`) passed at `2b9afc07` and, with its F1 keeper test fix, at
  `903aa7d9`. The owner signed off: annotated tag `portal9-audit-2026-11-08` on
  `903aa7d9d0740c8417dc77215c70939646ebb711`, pushed. Supersedes `portal9-audit-2026-11-03`, not moved.
- Merged after the tag: `retest/round9` (the record) and `fix/r9-keeper-f7` (F7, `audit/round9/FIX_F7.md`: a Portal 8
  buy that fails only on its size is a named plan error, so the cutover preflight is not stoppable). Keeper paths are
  outside `AUDITED_PATHS`; `git diff` of the audited paths against the tag is empty.
- The runbook's Today's values and §1 row 1, and the hand-off's `$AUDIT` lines, name the new tag; row 1 says how to
  create the v1.4.1 Safe now that the Safe UI on Arc makes v1.5.0 only.
- Docs and keeper only. No broadcast. `contracts-portal9/src` (tree `1d6915f4`) and the root `SESSION_LOG.md` untouched.

## 2026-11-09: the admin Safe exists; config addresses filled

- The owner sent the v1.4.1 creation from the local page: Safe `0xcDEa59790333D240bF63e6f65A20C220Bc31112C`, tx
  `0xa47175297b08717ddf77b860051e9318b9df054757204db9a8bb4bf7c2e56e45` (block 30,382,894). Read back: canonical v1.4.1 proxy,
  nonce 0, 4 owners, threshold 3, no module, no guard; `safe_creation.verify_config` passed.
- `portal9-deploy-config.json`: `safe`, `safeCreationTx`, `safeOwners`, `safeThreshold`, `deployer`, `pauser`, `keeper`,
  `buybackWallet` filled. Offline preflight: 7 refusals left (team wallet, canary trader, identity signers and cold
  signer, re-measure, M's approval, the live checks). No broadcast; audited paths untouched.
- `teamWallet` = the admin Safe (owner, 2026-11-09; runbook §1 row 7 allows it): the FeeRouter already splits the treasury
  share, 80% to `buybackWallet` and 20% to `teamWallet`, so the team 20% accrues to the Safe. Offline preflight: 6 refusals.

## 2026-11-10: round 10, the owner Safe is the ops Safe `0xf5A0`, pinned (`fix/opsafe-0xf5a0`)

- **Owner ruling, 2026-11-09; agreed by M (Slabz) on 2026-11-10, as relayed by the owner:** Portal 9's owner Safe is
  the existing 2-of-3 ops Safe `0xf5A088fd51f93f798AD3f11e13B737DeD990eeEB`, used as it is, `buybackWallet` among its
  owners (runbook round 10 note, §1 rows 1 and 2, §3). M also agreed (the same relay) that the identity signers are off
  at deploy (the keyless set at step 9; real signers set by the Safe later); they are filled after the re-measure.
- **Owner ruling, 2026-11-10:** the owner keeps both modules (`0xb4f1…204b`, the attest module; `0x09F3…d7Ca`, the
  quote admission module) with their current keys through the deploy, and rotates or removes them after Portal 9. No
  Safe transaction before the deploy, so `expectedLiveNonce` stays 16. The pin holds no key check for them; the
  preflight's log scan admits their own executions (a site claim) after `reviewedThroughBlock` 30,475,061, and for
  every `SignMsg` it admits it reads the Safe's `signedMessages(hash)`, which must be 0 (no standing signed message).
- **Owner ruling, 2026-11-10: `addresses.teamWallet` = `0xDa7809Cbc5EfbB07b1d602121d32FFCC702D20b8`**, the owner's
  "Main Safe Treasury Fee" Safe (read on Arc 2026-11-10: v1.5.0 proxy, the admin Safe's four owners, threshold 3,
  `nonce()` 0, no module, no guard). It only receives the FeeRouter's 20%; it is not the Portal 8 treasury Safe nor
  `buybackWallet` (DEPLOY-5..8, R-FR-3). It replaces the admin Safe `0xcDEa…112C`. Offline preflight: 5 refusals (cold
  signer, identity signers, the R12b pin, M's approval, no `--rpc-url`), none about it.
- **`rpc.paidNodeHosts`** = `["aged-autumn-lambo.arc-mainnet.quiknode.pro"]`, the owner's QuickNode host (host only; the
  keyed URL never enters the repo). Offline preflight unchanged (5); `rpc.paid_hosts()` reads it.
- **User-Agent (B7, found by p9-deploy-kit):** `tools/portal9-deploy`'s three JSON-RPC requests (`rpc_chain_id`,
  `rpc_safe_nonce`, `rpc_eth_call`), the preflight's `client_version` and `rehearsal_safe.py` sent urllib's default
  agent, which the official host answers with HTTP 403 (measured: 403 without, 200 with rpc.py's agent), so
  `require_arc_rpc` refused `--rpc-url arc` on that host. Each now sends a fixed agent (rpc.py's `USER_AGENT`), as rpc.py
  and the event scan did; `require_arc_rpc`'s host rules unchanged. Tested against a loopback node that refuses the
  default agent; a source check holds every urllib request in the deploy tools to an agent.
- **Read on Arc, 2026-11-10 (read-only, official host):** the canonical v1.4.1 SafeProxy over SafeL2 `0x29fc…C762`,
  `VERSION()` 1.4.1, owners `0x7d61…beE4` (`buybackWallet`), `0x80e5…5C02`, `0x9d8E…44a7`, threshold 2, `nonce()` 16,
  guard and module guard empty, handler `0xfd07…Ec99` (canonical code hash), modules `0xb4f1…204b` then `0x09F3…d7Ca`
  (code hashes `0xe1ae07d1…888e`, `0x455e0058…96bc`), then the sentinel. Its creation transaction `0x78ded945…bd17`
  (block 19,870,284) verifies with `safe_creation.py` unchanged (v1.4.1 factory, SafeToL2Setup, the same three owners
  and threshold 2); the official host answered null for it once before five good reads.
- **Tools (audited paths):** the config's `safePin` (singleton, owners, threshold, handler, modules with code hashes,
  optional per-module key checks, `expectedLiveNonce`, `reviewedThroughBlock`) is honoured only for `PINNED_OPS_SAFE`
  and only while every fact holds live; the deploy's Safe tx k signs at `expectedLiveNonce` + k; `buybackWallet` may
  own that Safe only; before bundle 1 no Safe log after `reviewedThroughBlock` but `SafeReceived` and the pinned
  modules' own executions. Python
  (`safe_pin.py`, the preflight, remeasure, measure, `portal9-deploy`, `portal9-broadcast`) and the forge gate
  (checks 3, 12, 14, `_safePinProblem`, the stages' and the pre-wire check's base). No pin: every decision as before.
- **Config:** `safe`, `safeCreationTx`, `safeOwners` (3), `safeThreshold` 2, and `safePin` with today's values (both
  modules, no key check, `expectedLiveNonce` 16, `reviewedThroughBlock` 30,475,061). `CANARY_BUY_USD` stays 50.
- **Preflight on the new config:** in `audit/round10/RETEST.md` section 7.
- **Re-test:** `docs/portal9/audit/round10/RETEST.md`. A new `$AUDIT` tag is the owner's. No broadcast, no signature.
  The root `SESSION_LOG.md` untouched.
