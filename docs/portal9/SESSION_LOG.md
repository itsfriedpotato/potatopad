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
