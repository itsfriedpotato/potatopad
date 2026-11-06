# Argus Portal 9: decisions register

- **Date:** 2026-10-07 (session (l); spec citations repointed to v2.27 in session (m); M's 2026-10-07 answers recorded in session (n); the basket cap measurement, spec v2.28, and the site's (l) resolutions recorded in session (o); M's confirmation of the runbook §6.3 rebuild as a tool-first exception recorded in session (p): DR-D-01, DR-D-21; **2026-10-10, session (u): M's rulings through 2026-10-10 (Delta D1, Tooling D1), spec v2.29 §0.21**; **2026-10-12, session (aa): the vesting vault and the partial dev lock, spec v2.30 §0.22**; **2026-10-13, session (ag): audit round 2's contracts and tooling findings, M's triage**; **2026-10-14, session (aj): M's final rulings (DR-C-95, the keeper and site re-audits), the hand-off window**). **Written on:** `codex/argus-portal9-integration` (PR #143); session (u) on `portal9/spec-v2.29`; session (aa) on `portal9/vesting-vault`. Docs only.
- **What this is.** Every decision taken during the build that changes, adds to, or fills a gap in the PRD (spec
  v2.26, `docs/portal9/ARGUS_PORTAL9_PRD_FINAL_v2.26_2026-10-06.md`; since (m) the spec was v2.27, whose §0.19 writes
  the recorded decisions below into the requirement body; since (o) it is v2.28,
  `docs/portal9/ARGUS_PORTAL9_PRD_FINAL_v2.28_2026-10-07.md`, which adds §0.20, the basket cap measurement; since (u) it is v2.29,
  `docs/portal9/ARGUS_PORTAL9_PRD_FINAL_v2.29_2026-10-10.md`, which adds §0.21, the owner rulings through 2026-10-10; since (aa) it is v2.30, `docs/portal9/ARGUS_PORTAL9_PRD_FINAL_v2.30_2026-10-12.md`, which adds §0.22, the vesting vault), across PR #143 (contracts, deploy tooling,
  audit), PR #144 (site, indexers, claim monitor, integrations) and PR #142 (Global Keeper). It exists so **Potato can
  review what was decided and change anything he disagrees with**. Each entry says how to change it.
- **Where this file and a cited file differ, the cited file wins.** Report the difference.
- **Nothing here is a new decision**, with these labelled exceptions: the keeper cutover plan (DR-OPS-20), which M
  stated in session (l)'s prompt, and **M's 2026-10-07 answers recorded in session (n)** (spec v2.27 §0.19 "M's
  answers" 1–10): DR-C-50, DR-D-01, DR-D-21, DR-K-12, DR-OPS-01, DR-OPS-03, DR-OPS-20, DR-OPS-21 and DR-OPS-31 are
  updated, and DR-S-29 and DR-OPS-32 are new; and **M's 2026-10-07 basket-cap rulings recorded in session (o)** (spec
  v2.28 §0.20): DR-C-51 (the cap stays 3) and DR-C-52 (a griefed route is a worst-case launch) are new, DR-C-53 (F1)
  is new and open for Potato, and DR-C-08 and DR-C-46 are updated; and **M's 2026-10-07 confirmation recorded in session (p)**: runbook §6.3's rebuild is a tool-first exception (DR-D-01, DR-D-21 updated); and **M's rulings of 2026-10-07…10 recorded in session (u)** (spec v2.29 §0.21; code in `docs/portal9/DELTA_D1.md` and `docs/portal9/TOOLING_D1.md`): DR-C-54…DR-C-64, DR-D-25…DR-D-30, DR-K-13 and DR-OPS-33 are new (DR-C-63, I7 accepted, and DR-C-64, the lock lane's removal pending redesign, are M's 2026-10-10 rulings recorded in (u)'s second commit); DR-C-08, DR-C-10, DR-C-29, DR-C-35, DR-C-36, DR-C-38, DR-C-40, DR-C-48, DR-C-53 (closed), DR-D-02, DR-D-06, DR-D-11, DR-D-20, DR-K-02, DR-OPS-01, DR-OPS-04, DR-OPS-10, DR-OPS-11, DR-OPS-13 and DR-OPS-20 are updated; and **M's rulings on the vesting vault recorded in session (aa)** (spec v2.30 §0.22: the 2026-10-10 design decisions, G1–G3c, E1–E20 as recorded in session (x) on 2026-10-11, and the 2026-10-12 canary token ruling): DR-C-65…DR-C-89, DR-D-31, DR-S-30, DR-OPS-34 and DR-OPS-35 are new (DR-OPS-35 is a builder choice, **B**); DR-C-35, DR-C-36, DR-C-63, DR-C-64 and DR-OPS-04 are updated; Top 10 row 10 is replaced. DR-C-68…DR-C-71 (G2, G3, G3b, G3c) have no text in the repo: M supplies it; and **M's triage of audit round 2 (2026-10-13, final) recorded in session (ag)** (`docs/portal9/audit/round2/CONTRACTS_TOOLING_FINDINGS.md`): DR-C-91…DR-C-94 and DR-D-32…DR-D-37 are new (DR-C-94, R2-C-2, is OPEN: measured below the 20% rule, a `src/` change, stopped); DR-C-18, DR-C-34, DR-C-35, DR-D-03, DR-D-05, DR-D-23 and DR-D-31 carry a dated stale-text note; and **M's rulings on the re-audit (2026-10-13, final) recorded in session (ai)** (`docs/portal9/audit/round2/REAUDIT_CONTRACTS_TOOLING.md`): DR-C-95 and DR-D-38…DR-D-41 are new (DR-C-95, RA-C-1, is OPEN: the ruled reserve computed 1,010,000, above the 350,000 stop, no `src/` change); DR-C-94, DR-D-35 and DR-D-36 carry a dated stale-text note; and **M's final rulings of 2026-10-13 / 14 recorded in session (aj)** (the hand-off window): DR-C-95 is decided (option D, ruled 2026-10-13; Zap buys and RA-T-4, 2026-10-14); DR-K-14…DR-K-16, DR-S-32 and DR-S-33 are new (the keeper re-audit fixes at keeper `f2c99fbc`, M's acceptance of the `module-gated` behaviour with all sending stopped, and the site spec's re-audit fixes at `d5ea6a6d` / `7c226ee8`). and **M's rulings of 2026-10-15 / 16, the P9 audit final changes (`R2`; `audit/P9_AUDIT_FINAL_CHANGES.md`), recorded in session (al)
on `portal9/audit-final-1`**: DR-C-96…DR-C-100, DR-D-42…DR-D-46, DR-K-17…DR-K-20, DR-S-34…DR-S-38 and DR-OPS-37…DR-OPS-39
are new; DR-OPS-01 is rewritten (identity signers: three independent services); DR-D-08, DR-C-60, DR-K-10, DR-OPS-13,
DR-S-24, DR-D-05, DR-D-20, DR-D-23, DR-D-24, DR-D-39, DR-D-21, DR-C-19, DR-C-40, DR-C-63, DR-S-06, DR-S-27, DR-OPS-27,
DR-OPS-28 and the Top 10 are updated; and **M's rulings of 2026-10-17 and the dev team's of 2026-10-17 (M informed), recorded in
session (al-2) on `portal9/audit-final-1`** (run A2: the reconcile with the keeper runs B, B2, B3 and the site runs C,
C2): DR-D-47, DR-K-21…DR-K-23 and DR-OPS-40 are new; DR-D-08, DR-D-43, DR-K-10, DR-K-17…DR-K-20, DR-S-06, DR-S-27,
DR-S-29, DR-S-34, DR-OPS-27, DR-OPS-28, DR-OPS-37 and DR-OPS-39 are updated; and **audit round 3 (`R3`) and M's rulings of 2026-10-16…19, recorded in session (am) on `portal9/audit-final-1`** (run A5; spec v2.32 §0.24): DR-C-101…DR-C-105, DR-D-48 and DR-OPS-41 are new (J10 = DL25, J11 = DL26, the takeover fee, the dust, the Zap, the extension after bundle 1, dRPC); DR-D-11, DR-S-02 and DR-OPS-13 (AF-106, C21) are updated; and **M's ruling of 2026-10-19 on run A5b's finding 1, recorded in session (am-2) on `portal9/audit-final-1`** (run A5c; spec v2.32 §0.24, AF-121): DR-C-106 is new (`Launched` names the launcher); DR-C-102 is updated; and **M's rulings of 2026-10-25 on Portal 9's price routes after run A11, recorded in session (am-9) on `portal9/audit-final-1`** (run A12; `audit/P9_AUDIT_FINAL_CHANGES.md` §4.16): DR-C-107 (WETH is not admitted at deploy; Tooling D1 I2 reversed for WETH only) and DR-C-108 (EURC prices from two TWAP pools, band 25; PRICE-1 reversed for EURC only) are new; DR-C-60 and DR-OPS-10 carry a dated note; and **M's rulings of 2026-10-27 on Portal 9's price routes after Aero's full launch, recorded in session (am-13) on `portal9/audit-final-1`** (run A17; `audit/P9_AUDIT_FINAL_CHANGES.md` §4.20): DR-C-109 (GBPA is not admitted at deploy, and EURC prices from its Uniswap v3 fee-500 pool alone, band 0) is new; DR-C-60, DR-C-107, DR-C-108, DR-OPS-10 and the Top 10 row 8 carry a dated note; and **M's ruling of 2026-10-27 on run A18's concentration columns, recorded in session (am-15) on `portal9/audit-final-1`** (run A19; `audit/P9_AUDIT_FINAL_CHANGES.md` §4.22): DR-C-110 (the concentration rule for every post-deploy route change) is new; and **M's decision of 2026-10-28 on Archery v3, recorded in session (am-16) on `portal9/audit-final-1`** (run A20; `audit/P9_AUDIT_FINAL_CHANGES.md` §4.23): DR-C-111 (Archery v3 is not approved as a price venue; the conditions to revisit it) and DR-C-112 (Aero's `0x7F83` into LineControl's DEX factories by one Safe transaction right after the unpause, runbook step 12.11a) are new; and **M's decisions of 2026-10-30 and Andrew's round 7, recorded in session (am-17) on `portal9/audit-final-1`** (run A21; `audit/P9_AUDIT_FINAL_CHANGES.md` §4.24): DR-C-113 (Aero's `0x7F83` approved as a price venue on deploy day, runbook step 12.11b) and DR-C-114 (no `src/` change before deploy; no v4-only quote at launch) are new; DR-C-60's EURC / ARGUS route rule is retired; DR-D-23 records AF-230 (no testnet deploy; do not fund the faucet address). Entries marked **OPEN (owner)** are decisions not yet taken.

## How to read an entry

Each entry: **ID · title**, then a tag line **who · how to change · ★ if worth Potato's review**, then decision,
record, alternatives, reason, risk accepted, and where it lives.

**Who decided**
- **M**: M's ruling (owner).
- **M✓B**: the builder proposed or built it; M confirmed it ("Confirmed", "Accepted as built", "OK").
- **B**: builder default the spec left open; **not reviewed by M**. These are the first place to look.
- **P**: Potato's decision, recorded by M.
- **OPEN**: no decision yet; listed because something already depends on it.

**How to change it**
- **SAFE**: a Safe transaction on the deployed line. No redeploy.
- **CFG**: a config or environment value. Before the deploy: `docs/portal9/deploy/portal9-deploy-config.json`, then
  re-measure, M's diff approval and the preflight (runbook §1 row 15, §2). Site and keeper: a Railway variable and a
  service redeploy.
- **CODE**: off-chain code (tools, site, keeper) plus a re-review.
- **REDEPLOY**: contract source (`contracts-portal9/src/`). Before the deploy: code change, re-audit (G-IA delta and
  the external audit), regenerated predictions and rehearsal. After the deploy: a new Portal 9 line; the deployed one is
  immutable.
- **SCRIPT**: `contracts-portal9/script/` plus re-audit of the deploy tooling.
- **DOC**: a runbook or procedure edit.
- **SPEC**: a spec edit only (wording).

**Citations.** Line numbers are at these heads:
- `SPEC` = `docs/portal9/ARGUS_PORTAL9_PRD_FINAL_v2.28_2026-10-07.md` (since (o); every `SPEC:` line was remapped
  from v2.27 by a line diff, as (m) did from v2.26; where a cited passage was rewritten the line is its new start); `RB` = `docs/portal9/deploy/DEPLOY_RUNBOOK.md`;
  `ACL` = `docs/portal9/audit/AUDIT_CHANGELOG.md`; `src/`, `script/` = `contracts-portal9/src/`, `contracts-portal9/script/`.
  **Session (u):** `SPEC:` line numbers were **not** remapped to v2.29; every `SPEC:NNN` still points into the v2.28
  file, which stays in the repository unchanged. Entries added or updated in (u) cite v2.29 by section (`§0.21` and
  the requirement names), and `DELTA_D1` / `TOOLING_D1` = `docs/portal9/DELTA_D1.md` / `docs/portal9/TOOLING_D1.md`.
  **Session (aa):** entries added or updated cite v2.30 by section (`§0.22` and the requirement names); `V5.md` = `docs/portal9/V5.md`; "(x)", "(y)", "(z)" = `docs/portal9/SESSION_LOG.md` entries.
  All on `codex/argus-portal9-integration` at `9cf4d29d`, except `SPEC:` and `RB:` line numbers, which session (n)
  remapped by a line diff to its own commit (the one that adds runbook §6.3 and M's answers to spec §0.19), and `SPEC:`
  numbers, which session (o) remapped to v2.28.
- `[SITE]` = `codex/argus-portal9-site` at local `306a0c6b` (pushed head `30443d23`; the local branch is ahead, see
  `POTATO_HANDOFF.md` (a)). While this register was written, the site branch moved to `325b878e` (session (k) part 2:
  the log-leak fix, DR-S-28); it touches no other entry here. Paths from the repository root.
- `[KFIX]` = `codex/argus-gk5-handoff-fixes` at `b821d65c` (fast-forwards #142's `3d9ed679`). `HO` = `[KFIX]`
  `keeper/HANDOFF.md`; `AS2` = `[KFIX]` `keeper/AUDIT_STEP2_2026-10-06.md`.
- `PR144k` = the site PR body as of push (k) part 2 (`outputs/argus/PR144_BODY_2026-10-07k.md`, line numbers as of
  2026-10-07 09:55; M's machine; the same text
  is on GitHub PR #144 once M pushes it). `GKPRD` = `outputs/ARGUS_GLOBAL_KEEPER_PRD_v1_2026-10-01.md` (M's machine).
  `decisions.md` = `control/decisions.md` (M's machine). Ask M for copies.

## Counts (measured)

Counted from this file's entry headings (`grep -c '^#### DR-'` per area) and ledger rows (`grep -c '^| L-C-'`):

| Area | Entries | ★ worth review |
|---|---|---|
| contracts | 115 | 63 |
| deploy tooling | 48 | 31 |
| site | 38 | 26 |
| keeper | 23 | 18 |
| ops | 41 | 32 |
| **total** | **265** | **170** |

**Recounted in run A17 (2026-10-27, session (am-13)):** contracts 109 / 57 ★ and the total 259 / 164 ★ (the index rows
and the `#### DR-C-` headings agree); the table said 106 / 54 after run A12, which added DR-C-107 and DR-C-108 to the
index and the who-counts but not here; DR-C-109 is run A17's. **Run A19 (2026-10-27, session (am-15)):** DR-C-110 (M's
concentration rule) makes contracts 110 / 58 ★ and the total 260 / 165 ★. **Run A20 (2026-10-28, session (am-16)):**
DR-C-111 (Archery v3 declined) and DR-C-112 (`0x7F83` into `dexFactories` at step 12.11a) make contracts 112 / 60 ★
and the total 262 / 167 ★. **Run A21 (2026-10-30, session (am-17)):** DR-C-113 (`0x7F83` approved as a price venue at
step 12.11b) and DR-C-114 (no v4-only quote at launch; no `src/` change before deploy) make contracts 114 / 62 ★ and the total
264 / 169 ★; DR-C-60's EURC / ARGUS rule is retired (an update, not a new entry). **Run A23 (2026-11-02, session (am-19)):** DR-C-115 (the v4 quote add-on) makes contracts 115 / 63 ★ and the total 265 / 170 ★; DR-C-110 and DR-C-114 updated (not new entries).

Plus 22 contract confirmation ledger rows (L-C-01…L-C-22), each grouping one or more confirmed answers.
By who decided (the index's Who column, after run A23, session (am-19), 2026-11-02): M 205, B 22, M / B 13, M✓B 21, OPEN 1, P 2, M✓B / M 1 (1 new, M: DR-C-115). After run A21, session (am-17), 2026-10-30: M 204, B 22, M / B 13, M✓B 21, OPEN 1, P 2, M✓B / M 1 (2 new, M: DR-C-113, DR-C-114). After run A20, session (am-16), 2026-10-28: M 202, B 22, M / B 13, M✓B 21, OPEN 1, P 2, M✓B / M 1 (2 new, M: DR-C-111, DR-C-112). After run A19, session (am-15), 2026-10-27: M 200, B 22, M / B 13, M✓B 21, OPEN 1, P 2, M✓B / M 1 (1 new, M: DR-C-110). After run A17, session (am-13), 2026-10-27: M 199, B 22, M / B 13, M✓B 21, OPEN 1, P 2, M✓B / M 1 (1 new, M: DR-C-109). After run A12, session (am-9), 2026-10-25: M 198, B 22, M / B 13, M✓B 21, OPEN 1, P 2, M✓B / M 1 (2 new, M: DR-C-107, DR-C-108). After run A5c, session (am-2), 2026-10-19: M 196, B 22, M / B 13, M✓B 21, OPEN 1, P 2, M✓B / M 1 (1 new, M: DR-C-106). After run A5, session (am), 2026-10-19: M 195, B 22, M / B 13, M✓B 21, OPEN 1, P 2, M✓B / M 1 (7 new, M: DR-C-101…DR-C-105, DR-D-48, DR-OPS-41, audit round 3's rulings). After run A2, session (al-2), 2026-10-17: M 188, B 22, M / B 13, M✓B 21,
OPEN 1, P 2, M✓B / M 1 (5 new: DR-D-47 and DR-OPS-40, M; DR-K-21 and DR-K-22, M / B: M's rulings with the dev team's
follow-ups; DR-K-23, B: the dev team's dispositions, M informed). After the P9 audit final changes, session (al), 2026-10-16: M 186, B 21,
M / B 11, M✓B 21, OPEN 1, P 2, M✓B / M 1 (22 new: 6 M, the rulings; 16 M✓B, the dev team's decisions M confirmed
as written on 2026-10-16). After the hand-off window, session (aj), 2026-10-14: M 180, B 21, M / B 11,
M✓B 5, OPEN 1, P 2, M✓B / M 1 (DR-C-95 OPEN → M; DR-K-14…DR-K-16, DR-S-32, DR-S-33 new, M). After the re-audit window, session (ai), 2026-10-13: M 174, B 21, M / B 11,
M✓B 5, OPEN 2, P 2, M✓B / M 1 (DR-D-38, DR-D-40, DR-D-41 new, M; DR-D-39 new, M / B; DR-C-95 new, OPEN). After the
R2-C-2 window, session (ah), 2026-10-13: M 171, B 21, M / B 10,
M✓B 5, OPEN 1, P 2, M✓B / M 1 (DR-C-94 OPEN → M: 204,000; DR-C-90 updated). After audit round 2's fixes, session (ag), 2026-10-13: M 170, B 21, M / B 10,
M✓B 5, OPEN 2, P 2, M✓B / M 1 (DR-C-91…DR-C-93 and DR-D-32…DR-D-34, DR-D-37 new, M; DR-D-35, DR-D-36 new, M / B;
DR-C-94 new, OPEN). After session (ac), 2026-10-12: M 163, B 21, M / B 8, M✓B 5, OPEN 1, P 2, M✓B / M 1 (DR-C-90, DR-S-31, DR-OPS-36 new, M; DR-K-13 OPEN → M). After the 10-08 backlog window: M 159, B 21, M / B 8, M✓B 5, OPEN 2, P 2, M✓B / M 1 (G2–G3c's texts supplied: 4 "M (text OPEN)" → M; DR-OPS-35 B → M✓B). After (aa): M 155, B 22, M / B 8, M✓B 4, M (text OPEN) 4, OPEN 2, P 2, M✓B / M 1 (after (u): M 131, B 21, M / B 8, M✓B 4, OPEN 2, P 2, M✓B / M 1).

Sources swept, and what each gave (each answered question counts once, under the first place it was recorded):
- spec §0.1–§0.18 (v2.13–v2.26 answer tables, v2.28 lines 40–452), plus the v2.9–v2.12 answers, which exist only as inline
  "v2.9:" … "v2.12:" tags in the requirement body (Appendix A, `SPEC:2611-2614`, lists them); DEC-1…DEC-8
  (`SPEC:2263-2270`); §15 entries added during the build;
- the builder-named surface (`SPEC:19-21`; the "New names" sections of the phase reports, DR-C-19);
- `docs/portal9/audit/`: `IA*_FINDINGS.md`, `IA_R*_REPORT.md`, `IA_V_C2_REPORT.md` § IA-V-C3, `PRE_HANDOFF_DELTA_2026-10-06.md`
  §3, `AUDIT_CHANGELOG.md` (h)–(k);
- `RB` (all of it), `docs/portal9/PORTAL9_DEPLOY_CONFIG_PROPOSAL.md` and `PORTAL9_DEPLOY_SCRIPTS_REPORT.md` (every
  question in both is answered in spec §0.10 and §0.12, so they add no rows of their own);
- `decisions.md` lines 81–83 (the 3 Portal 9 build-time entries; all already here; 84–85 predate the build; lines as
  of (m), after the seven (j)/(k) rulings were added above them at 74–80);
- `[KFIX]` `HO` §A, §0, the Potato checklist and rows H1–H24 / P9-H1–H5; `AS2` §8–§10; `GKPRD` §13 O1–O10; the #142
  PR bodies;
- `[SITE]` `ark-web/DEPLOYING.md`, `ark-web/integrations/README.md`, `ark-web/tools/portal9-claims/README.md`,
  `ark-web/tools/portal9-cto-monitor/README.md`, the site audit report, `ark-web/SESSION_LOG.md`, and the 11 #144 PR
  bodies.

Rows deliberately **not** registered (they change no product behaviour): test-file renames, README history rows, base
commits, branch housekeeping, mutation run sizes, and Appendix A restatements (spec §0.9 R11c Q5–Q6 and R10c Q1, Q2,
Q4; §0.11 Q3–Q5, Q7, Q8, Q10, Q12; §0.12 R14 Q2–Q6, R15b Q1–Q3, Q6, Q7, Q10, R17 Q2–Q4, Q8; §0.13 R16b Q1–Q5, R18
Q4; §0.14 R16a Q2, Q4, Q5, Q7, Q8, R17c Q3, Q4, Q6–Q8; §0.15 R16d Q2–Q4; §0.16 IA-0 Q1–Q11 and the Info rows; §0.6
"Docs"). They are listed here so the sweep can be checked.

## Inconsistencies found while building this register

Not fixed here (the spec is frozen at v2.26 and the other branches are read-only for this session). For the next spec
bump or the owning branch. **Update (m), 2026-10-07:** spec v2.27 §0.19 fixes the spec-side items (1–6) and lists
item 8 as question Q-27-1; item 9 was done in `control/decisions.md`; items 7, 10, 11 and 12 stay flagged for their
owners. **Update (n), 2026-10-07:** M answered Q-27-1 (item 8 resolved) and confirmed Q-27-3 (item 5); item 12's
runbook is now committed on the keeper branch. **Update (o), 2026-10-07:** items 7 and 11 are resolved on the site
branch by site session (l) (`[SITE]` `0ccfbe40`, its session log; `2a9b75f2`, session (m), on top). **Totals: 12
items, 11 closed** (1–6 fixed in v2.27; 7 and 11 resolved by site (l); 8 and 12 resolved; 9 done), **1 open** (10, tools).

1. **Stale price-read gas cap.** `SPEC:55` (§0 item 7) still says 120,000 per pool (v2.10). v2.11 C23 replaced it:
   default 150,000, Safe-settable 120,000–500,000 (`SPEC:1262-1271`; `src/ArgusV6QuoteRegistry.sol:36-40`). DR-C-08. **Fixed in v2.27 §0.19** (item 12).
2. **Stale open question.** `SPEC:1939` (§8.1) still says "USDC/ARGUS Zap **buys** are an open question for M
   (§0.18)". §0.18 item 4 closed it (no buy limitation, `SPEC:430`, `SPEC:452`). DR-C-48. **Fixed in v2.27 §0.19** (item 13).
3. **Stale §13 row.** `SPEC:2287` (§13 E3b) says the burn-then-take fork test "is still needed"; §0 item 9 (`SPEC:57`)
   says it passed. **Fixed in v2.27 §0.19** (item 1).
4. **Option A versus the spec's signer text.** **Resolved (al), 2026-10-16:** M ruled the signers independent
   (2026-10-15; DR-OPS-01 rewritten, DR-OPS-37); spec v2.31 restates every option-A passage (AF-70). History: `SPEC:2339` (§15) says "**Two** compromised signers can drain every
   identity balance". Under option A one compromised service holds two signers. The full list of passages option A
   departs from is in DR-OPS-01. **Fixed in v2.27 §0.19** (items 11 and 14).
5. **Built but not in the spec.** P1b Q-B8 (the escrow binds the CreatorRegistry and IdentityClaims) and Q-B12 (the
   callback flag in transient storage) were "built as described" (`docs/portal9/PORTAL9_P1B_REPORT.md:279-297`) with no
   spec trace. DR-C-50. **Fixed in v2.27 §0.19** (item 16, recorded as built; confirmed by M 2026-10-07, Q-27-3).
6. **IA2 Q7** ("the opening-buy recipient is inflow for the rest of the launch transaction", recorded "for the
   post-verify bump") has no explicit text in spec v2.25 or v2.26. The behaviour is covered generically by §15's
   "deny-by-default consequence" (`SPEC:2412-2414`); only the explicit note is missing. DR-C-34. **Fixed in v2.27 §0.19** (item 15).
7. **The site's operator preview does not echo payout, identity or recipient** (site audit Funds I1, logged Low), while
   spec §0.16 IA1 Q4 (`SPEC:382`) made "the site shows the decoded launch details before it asks for a
   `launchWithPermit` signature" an off-chain requirement. DR-S-21. **RESOLVED by site session (l)** on
   `codex/argus-portal9-site` (`0ccfbe40` records it; `2a9b75f2` is on top): the decoded launch preview gates every launch
   signature (code in `c1edcb33`, round fixes `a0fdc5ca`, `90407810`; Funds I1 marked fixed in the site audit).
8. **Keeper versus spec §8.4.** `GKPRD` §7.4 says it replaces Portal 9 spec §8.4; spec §8.4 calls itself the interim
   keeper. The keeper departs from §8.4 on gas limit (`SPEC:1987`), preflight method (`SPEC:1997`) and keys
   (`SPEC:1992`). DR-K-01, DR-K-02, DR-OPS-23, DR-K-12. **Resolved (M, 2026-10-07, Q-27-1):** the Global Keeper PRD
   governs; §8.4 is the interim Portal 9 coverage it supersedes where they differ (a note at §8.4's head).
9. **`control/decisions.md` lacks** M's (j) rulings 1–5 (2026-10-06), the (k) tool-first rule and the CTO-monitor
   follow-up ruling (2026-10-07). **Done (m):** added to `control/decisions.md` (M's machine; the root repo is not
   committed by agents).
10. **`tools/portal9-deploy:103-104`** still says "The forge gate does not compare these to constants"; untrue since
    `50f0ccbe` added `_requireArcPins` (DR-D-04). **Still open (tools)**; not spec.
11. **Site doc drift** (`[SITE]`): `ark-web/tools/portal9-claims/README.md:45` says the login limiter keys on "the last
    x-forwarded-for entry", but the code is hop-aware (`ark-web/lib/portal9ClaimSession.ts:114`);
    `ark-web/tools/portal9-cto-monitor/README.md:3` still says "DEFERRED (h)" and not "follow-up PR (2026-10-07)";
    `ark-web/DEPLOYING.md:101-102` says `restartPolicyType` ALWAYS where `ark-web/railway.json:8` says ON_FAILURE.
    **RESOLVED by site session (l)** on `codex/argus-portal9-site` (`0ccfbe40` records it, Part 3; `2a9b75f2` on top):
    the claims README and comment describe the hop-aware key, the CTO-monitor README says "follow-up PR", and
    `railway.json`'s ON_FAILURE is kept as the truth with `DEPLOYING.md` corrected (code in `c1edcb33`).
12. **The keeper cutover plan ("shadow, then Global-only") is in no committed file** under that name; `GKPRD` §10–§11
    has phase-exit criteria for Portals 6/7, and uncommitted cutover code and a missing `CUTOVER_RUNBOOK.md` sit in the
    keeper worktree (DR-OPS-20). **Resolved (n):** `keeper/docs/CUTOVER_RUNBOOK.md` is committed on
    `codex/argus-gk5-handoff-fixes` at `c683d1e3`, on GitHub since #142's head `2da61d50` merged it (read (o) with
    `git ls-remote`); M's rulings on it are in DR-OPS-20 / DR-OPS-21.
## Top 10 for Potato to review

Chosen as the most consequential, or the cheapest to change now (a Safe call or a config value before the deploy).

| # | ID | Decision | Why review it | How to change |
|---|---|---|---|---|
| 1 | DR-OPS-01, DR-OPS-37 | **Identity signers: three independent signing services, 2-of-3** (M, 2026-10-15; option A withdrawn, AF-01). Was: option A, one service holding 2 of the 3 keys | One breach no longer signs a claim; GOV-02 stays reduced and accepted on the independent set. Open: Potato names the three services and supplies their addresses (added last) | Safe `setSignerSet` (no redeploy) |
| 2 | DR-C-01, DR-C-02 | **80/20 FeeRouter split**, Safe-adjustable 0–100% at any time; the 80% leg goes to a **hot EOA** (the ARGUS dev wallet) | Where 80% of platform revenue lands; the Safe can move the split instantly | Safe `setBuybackBps`, `setWallets` |
| 3 | DR-C-03 | **Treasury (platform) share 30%**, Safe-adjustable 0–70%, new launches only | Sets the creator / platform economics of every launch | Safe `setTreasuryBps` (the 70% ceiling is REDEPLOY) |
| 4 | DR-C-53 | **Closed (u): M ruled I5, the 150,000 floor is enforced on chain (DR-C-08).** Was: **F1 (open; Potato decides, Q-28-1)**: at `priceReadGasCap` = 120,000 a griefed read can make the basket and quote bond write run out of gas, so `bondPriceUsd` reverts and loses that call's progress; interim rule: the Safe keeps the cap ≥ 150,000 | The only open contract decision before deploy: fix it (a QuoteRegistry change, a re-audit delta) or deploy as audited under the interim rule. At today's cap of 3 the revert band (≤ 315,000 stipend) is below the hook's 600,000, so hook-driven refreshes are not affected | REDEPLOY (the fix, before deploy); the interim rule is a Safe-operations rule (runbook §3) |
| 5 | DR-D-01, DR-D-02 | **Tool-first rule**: the deploy tooling is the only supported path; J-R2-SC (Medium) accepted instead of fixed | Potato runs the deploy; the control is procedural, not code | DOC now; a `script/` fix needs a re-audit |
| 6 | DR-K-01 | **O-15**: the keeper signs every Portal 9 send at `KEEPER_MAX_GAS` | Drives how much every keeper lane must hold; departs from spec §8.4; "charged on gas used" unmeasured on Arc | Keeper code + re-audit |
| 7 | DR-OPS-18, DR-K-02 | **QuickNode Enterprise** as the RPC, and `eth_simulateV1` as the keeper's mandatory preflight | If QuickNode does not serve `eth_simulateV1`, Portal 9 cranking does not run | Enable the method or add an endpoint (CFG); a fallback is keeper code |
| 8 | DR-OPS-09, DR-OPS-10, DR-OPS-11 | **Deploy config**: liquidity floors at 25% of the 7-day median L; ~~five quotes (XAUM, GBPA left out)~~ ~~**seven quotes** (all admitted at deploy since Tooling D1 I2, M's I2 ruling; AF-71)~~ ~~**six quotes at deploy** (run A12, 2026-10-25: WETH admitted later, DR-C-107; noted 2026-10-26, run A14)~~ **five quotes at deploy** (run A17, 2026-10-27: GBPA admitted later too, and EURC on its v3 pool alone, DR-C-109); re-measured values bounded by bands (AF-91, DR-D-05); TWAP windows; `minCrankRaw` $1 | Decides which quotes can launch and when launches pause on a drained pool | CFG before deploy; Safe calls after |
| 9 | DR-OPS-20, DR-OPS-21, DR-K-18 | **Keeper cutover**: shadow first, then Global-only; the shadow is 72 h as three 24 h windows with at least one restart; Portal 8 enabled in the Global Keeper's crank and holder paths before the old keeper stops (M, 2026-10-07); **AF-25 (CONFIRMED 2026-10-16): the P8 failover crank on at cutover, and the old keeper stoppable only after the cutover preflight saw the P8 module live for a full pass** (runbook §10). **Run A15 (2026-10-26; M, following round-6 O1): "stoppable" is the old keeper's cranks; its Portal 8 dividend pushes keep running until the keeper's holder census is proved** (DR-OPS-20's run-A15 note; keeper run B13) | The runbook (`keeper/docs/CUTOVER_RUNBOOK.md`, `[KFIX]` `c683d1e3`) is on #142 since `2da61d50` (read (o)); if the Portal 8 step is skipped, stopping the old keeper stops Portal 8's cranks and dividend claims | DOC |
| 10 | DR-C-81, DR-C-66, DR-OPS-34 | **(aa) The partial dev lock and its fixed beneficiary**; the Safe **holds** its canary dev-lock tokens (M, 2026-10-12; was: under the sell-back rule, a gap open). Was: DR-C-35, DR-OPS-04 ("one lock vault", superseded) | What launchers can lock and for whom, forever | REDEPLOY (the lock); DOC (the canary tokens) |

Next in line: DR-S-22, DR-S-23 (CTO monitor deferred and "buy monitor" dropped; in the Top 10 until (o), moved down
when DR-C-53 joined, because the follow-up PR already owns them and nothing changes before deploy), DR-D-07 (teamWallet may be the Safe; the native-dust stipend is unmeasured), DR-D-06 (config freshness
170,000 blocks, checked at the preflight only), DR-S-15 (no relayer in v1), DR-C-48 (USDC/ARGUS Zap sells deliver two
assets), DR-OPS-31 (the existing `argus-keeper` service's start command, a Potato input), DR-S-29 (cold-key claims are not flagged until the follow-up PR), DR-C-23 (storage change flagged for
Potato), and every **B** entry in the index (builder defaults M never reviewed).

# Full register by area
## Contracts (PR #143, `contracts-portal9/src/`)

### Fees, revenue and Safe economics

#### DR-C-01 · 80/20 FeeRouter split, Safe-adjustable 0–100%
**M** · SAFE · ★
- **Decision.** The FeeRouter splits every distribution by `buybackBps`: default 8,000 (80% buyback, 20% team). The
  Safe sets it instantly with `setBuybackBps(x)`, 0–10,000; the bound was **not narrowed** (v2.10). `distribute` and
  `withdraw` are permissionless; the legs are independent.
- **Recorded.** `SPEC:649` (§1 item 10); R-FR-2 / R-FR-3 `SPEC:1620-1628`; `SPEC:58` (§0 item 10, v2.10); deploy value
  pinned at 8,000 (`RB:72`).
- **Alternatives.** Narrow the bound (the spec allowed engineering to, `SPEC:1627`). **Reason.** "The Safe already
  controls both wallets" (`SPEC:58`). **Risk accepted.** The Safe can send 100% to either leg, instantly.
- **Lives in.** `src/ArgusV6FeeRouter.sol:40` (default), `:178` (`setBuybackBps`, `onlySafe`).

#### DR-C-02 · buybackWallet is the existing ARGUS dev wallet, a hot EOA
**M** · SAFE · ★
- **Decision.** The 80% leg goes to the existing ARGUS dev wallet, a hot EOA. It must not be the deployer or a Safe
  owner (PH-6).
- **Recorded.** `SPEC:1629`; `RB:64`; `ACL:141` (PH-6).
- **Alternatives.** Not recorded. **Reason.** Buybacks are done by hand from that wallet. **Risk accepted.** 80% of
  platform revenue accrues to a hot key until the Safe calls `setWallets`.
- **Lives in.** `addresses.buybackWallet` in the deploy config; FeeRouter constructor and bundle 1 `setWallets`.
  After deploy: Safe `setWallets(buyback, team)` (`src/ArgusV6FeeRouter.sol`, R-FR-3).

#### DR-C-03 · Platform (treasury) share 30%, Safe-adjustable 0–70%, new launches only
**M** · SAFE · ★
- **Decision.** `treasuryBps` default 3,000; Safe-only, instant, `0 ≤ x ≤ 7,000`; the Portal snapshots it into each
  launch, so a change applies to **new launches only**.
- **Recorded.** `SPEC:645` (§1 item 6); R-LC-2 `SPEC:1189`; deploy value pinned at 3,000 (`RB:72`).
- **Alternatives / reason.** Not recorded (scope ruling before the build). **Risk accepted.** Platform revenue per
  launch is lower than Portal 8's (spec §15).
- **Lives in.** `src/ArgusV6LineControl.sol:14` (`MAX_TREASURY_BPS` 7,000), `:25` (default), `:53`
  (`setTreasuryBps`); read into the launch terms at `src/ArgusV6Portal.sol:356` and stored per launch in
  `src/ArgusV6Escrow.sol:70` (`SPEC:1190`). The bound itself is REDEPLOY.

#### DR-C-04 · Launch fee 0 at deploy
**M** · SAFE
- **Decision.** `launchFee` = 0. The preflight refuses any other value; a fee needs M's spec ruling first.
- **Recorded.** `RB:72`; spec §10 step 4.
- **Lives in.** `line.launchFee`; `src/ArgusV6LineControl.sol:60` (`setLaunchFee`). Changing it after deploy is SAFE.

#### DR-C-05 · V6 surcharge cap omits Portal 8's base fee
**M✓B** · REDEPLOY · ★
- **Decision.** V6's anti-snipe surcharge cap omits Portal 8's `BASE_FEE_BPS`, so in second 0 the V6 surcharge can be
  up to 100 bps larger than Portal 8's.
- **Recorded.** `SPEC:258` (§0.11 Q9(a)). **Reason.** No base fee exists in V6 (§1 item 1). **Risk accepted.** Snipers
  in second 0 pay up to 1% more than on Portal 8. **Lives in.** `src/ArgusV6TaxHook.sol` (R-HOOK-5).

### Pricing and quotes

#### DR-C-06 · Price venue kinds are open; the Safe registers a kind with its reader
**M** · SAFE · ★
- **Decision.** Venue kinds are not a fixed enum: the Safe registers a kind together with its audited reader, which
  confirms pools and reads prices. Supersedes v2.9's separate fixed enum.
- **Recorded.** `SPEC:1228-1234` (v2.10). **Alternatives.** A fixed enum (v2.9, `SPEC:1227`). **Reason.** "Be ready for
  any venue, e.g. where tokenized stocks trade." **Risk accepted.** A malicious or buggy reader the Safe registers
  prices quotes. **Lives in.** `src/ArgusV6QuoteRegistry.sol` (`setPriceReader` / `setPriceVenue`).

#### DR-C-07 · Quote symbol check is exact bytes; lookalikes allowed
**M** · REDEPLOY · ★
- **Decision.** The reserved-symbol check is exact and case-sensitive; `usdc`, `USDC.e` or Unicode lookalikes are
  allowed (as memes).
- **Recorded.** `SPEC:788` (v2.10). **Alternatives.** A normalised match. **Risk accepted.** Ticker impersonation of
  quote assets. **Lives in.** `src/ArgusV6QuoteRegistry.sol` (`isQuoteSymbol`); the refusal is
  `src/ArgusV6Portal.sol:444` (`SymbolIsQuoteSymbol`).

#### DR-C-08 · Price-read gas cap 150,000 per pool, Safe-settable 150,000–500,000 (floor 120,000 until Delta D1)
**M** · SAFE (inside the range) / REDEPLOY (the floor)
- **(u) Update.** M, 2026-10-08 (I5): `MIN_PRICE_READ_GAS_CAP` is **150,000**, enforced on chain; the Safe range is
  [150,000, 500,000]. Closes F1 (DR-C-53). The tooling pins it too (DEPLOY-17, DR-D-29). `DELTA_D1` row 1 (`b35efce1`);
  spec v2.29 §0.21 item 1a, R-QR-3.
- **Decision.** Default 150,000 per pool read plus 10,000 overhead, with a `gasleft()` guard; the Safe sets it within
  ~~[120,000, 500,000]~~ (v2.28; [150,000, 500,000] since (u)). Replaces v2.10's fixed 120,000 (printed at `SPEC:55` until v2.27, which marks it superseded; inconsistency 1).
- **Recorded.** `SPEC:1262-1271` (v2.11, dev review C23). **Alternatives.** Fixed 120,000; 80,000; ~85,000.
  **Reason.** A griefer can enlarge a pool's history for ~$28; measured worst 92,116 after that. **Risk accepted.** A
  high cap the Safe sets costs launch gas. **v2.28:** at the 120,000 floor a griefed read can starve the bond write
  (F1, DR-C-53); interim rule: the Safe keeps the cap ≥ 150,000 (runbook §3).
- **Lives in.** `src/ArgusV6QuoteRegistry.sol:36-40`.

#### DR-C-09 · Two-pool pricing rule; USDC-paired pools only; v4 per-read liquidity check
**M** · REDEPLOY
- **Decision.** Two TWAP pools return their mean; TWAP plus a v4 cross-check returns the TWAP. Every price pool pairs
  with USDC `0x3600…`; native-keyed pools are refused. A v4 pool is checked per read (in-range liquidity ≥
  `minLiquidity`, `twapWindow` 0). v4 pools are registered by full PoolKey with `hooks == 0`.
- **Recorded.** `SPEC:1246-1252` (v2.10), `SPEC:1241`, `:1196-1197` (v2.9). IA1 Q3: the two-pool band is a sanity
  check, not a manipulation defence (`SPEC:381`).
- **Lives in.** `src/ArgusV6QuoteRegistry.sol`, the price readers.

#### DR-C-10 · A route holds at most one current-price pool
**M** · REDEPLOY
- **Decision.** `setPricePools` reverts if a quote's route has more than one current-price-only pool, so two v4 spot
  prices cannot outvote the TWAP.
- **Recorded.** `SPEC:364` (IA1-002, Low, fixed). **Lives in.** `src/ArgusV6QuoteRegistry.sol:356` (`TooManyCurrentPricePools`).
- **(u)** Since PRICE-1 no day-1 route has a v4 pool at all (DR-C-60).

#### DR-C-11 · Withdrawn venue stops new registrations only; revocation is reversible
**M** · SAFE · ★
- **Decision.** Withdrawing a venue stops new pool registrations; existing pools keep pricing until the Safe re-points
  them. `setRevoked(quote, bool)` is reversible and never touches existing launches. Add-only setters emit only the new
  value.
- **Recorded.** `SPEC:1220-1222`, `:1145-1147` (v2.10). **Alternatives.** Cascade removal; one-way revoke. **Risk
  accepted.** A withdrawn venue's pools keep pricing until re-pointed.
- **Lives in.** `src/ArgusV6QuoteRegistry.sol:282` (`setRevoked`).

#### DR-C-12 · Instant price-pool changes and one shared bond price per quote (DEC-7, DEC-8)
**M** · SAFE · ★
- **Decision.** One shared bond price per quote from its primary pool; price-pool changes are instant and clear the
  shared bond price. Admission is instant.
- **Recorded.** `SPEC:2269-2270` (decided v2.6, before the build; listed because §0.10 Q2–Q3 rely on instant admission).
- **Risk accepted.** An instant source change can move every launch on that quote toward its bond (spec §15).
- **Lives in.** `src/ArgusV6QuoteRegistry.sol` (`setPricePools`).

### Launch, Portal and build

#### DR-C-13 · One-signature launch: EIP-3009 for USDC, Permit2 witness for others; Permit2 ships in v1
**M** · REDEPLOY
- **Decision.** The launch signature commits to a fingerprint of the launch details. USDC signs only EIP-3009
  `receiveWithAuthorization` with nonce = launch digest; no `permit`, no standing-approval fallback. Non-USDC quotes
  sign one Permit2 witness transfer. **The Permit2 path ships in v1** (closes the builder's call open since v2.11);
  plain `launch()` stays.
- **Recorded.** `SPEC:56` (§0 item 8), `SPEC:886-904` (v2.11, dev review C22), `SPEC:429` (§0.18 item 3, M,
  2026-10-06). Deadline, maximum and witness details: `SPEC:137-142`, `:143` (Q-R8-1…6, 11, confirmed).
- **Alternatives.** `permit` or an allowance fallback; shipping without Permit2 (non-USDC through plain `launch()`).
  **Reason.** A third-party submitter could otherwise change the launch details. **Risk accepted.** At
  `block.timestamp == p.deadline` the permit path refuses one second earlier than plain `launch` (Q-R8-1).
- **Lives in.** `src/libraries/ArgusV6LaunchMath.sol`, `src/interfaces/IArgusV6Portal.sol` (`permitWitnessTransferFrom`).

#### DR-C-14 · Deployer is an explicit constructor argument
**M** · REDEPLOY
- **Decision.** Every contract with a one-shot setter takes `deployer` as a constructor argument (deploys go through the
  CREATE2 deployer `0x4e59…956c`, so `msg.sender` is that contract).
- **Recorded.** `SPEC:88` (Q-D1). **Lives in.** Portal, the factories, CreatorRegistry, TakeoverDesk, lane executor,
  IdentityClaims constructors.

#### DR-C-15 · Compiler and build settings frozen line-wide
**M** · REDEPLOY
- **Decision.** via-IR line-wide: solc 0.8.26, EVM cancun, `via_ir = true`, optimizer 200 runs, CBOR metadata kept;
  set once (P1d-2) and frozen; any change needs M's sign-off. IA3-003: `auto_detect_remappings = false`, every
  remapping declared (M signed off; every address moved).
- **Recorded.** `SPEC:89` (§0.5 "Compiler"), `SPEC:2157-2158` (§10 step 5), `SPEC:365` (IA3-003).
- **Alternatives.** Legacy pipeline. **Reason.** Legacy cannot fit `launchWithPermit` (448 bytes of margin); exact-match
  Etherscan verification. **Lives in.** `contracts-portal9/foundry.toml`.

#### DR-C-16 · Launch gas: target ≤ 12M typical, hard limits 12.5M typical and 15M worst
**M** · REDEPLOY
- **Decision.** Typical launch target ≤ 12,000,000, hard limit ≤ 12,500,000 (`TARGET EXCEEDED` reported above 12M);
  worst case ≤ 15,000,000 and ≤ 50% of Arc's block gas limit; if over, the snipe-list cap drops from 25 to 15 first. A
  10-leg `SPLIT` launch counts as typical.
- **Recorded.** `SPEC:90` (Q-D7), `SPEC:215` (R11c Q2), `SPEC:412` (§0.17: IA-M2 typical 12,016,053, 16,053 over the
  target and 483,947 under the hard limit; worst 13,162,923).
- **Risk accepted.** The typical launch is measured **above the 12M target**, inside the hard limit.
- **Lives in.** `src/ArgusV6Portal.sol:109` (`MAX_SNIPE` 25); gas gates in the test suite (§9.2).

#### DR-C-17 · ArgusV6LaunchMath stays a deployed, linked library; PartsFactory not split
**M** · REDEPLOY
- **Decision.** The library stays deployed and linked under via-IR (keeps ≥ 1,500 bytes of Portal margin for audit
  fixes); deployed via CREATE2 just before the Portal. PartsFactory splits only if its margin falls below 1,000 bytes.
  The lane executor stays one contract (no F5 split).
- **Recorded.** `SPEC:91-92` (Q-D8, PartsFactory), `SPEC:53` (§0 item 5). Deploy procedure: DR-D-16.

#### DR-C-18 · Launch parts are reserved line-wide; wiring cross-check widened
**M** · REDEPLOY
- **Decision.** Every Portal 9 launch's token, hook, escrow and locker are reserved for every launch (`isLaunchPart`):
  launch A's escrow can never be launch B's payee, snipe entry, opening-buy recipient or CTO applicant. "Every basket" =
  `basketFactory.isBasket(addr)` for every basket ever created. `wire` cross-checks the P2–P4 getters,
  `laneExecutor.lockVault()`, non-zero BasketFactory and Zap, and `isBasket(address(0)) == false`.
- **(Audit round 2, 2026-10-13) Stale.** Since the lane removal `wire` reads no `laneExecutor.lockVault()` (removed);
  slot 7 is `vestingVault`, checked non-zero and distinct (E14), pinned by DEPLOY-16 after the wire and by the
  pre-wire check before it (DR-D-33).
- **Recorded.** `SPEC:99` (Q-D10), `SPEC:93` (Q-D2), `SPEC:94` (Q-D3), `SPEC:143` (Q-R8-7).
- **Lives in.** `src/ArgusV6Portal.sol:140` (`isLaunchPart`).

#### DR-C-19 · Builder-named functions, events and errors become spec once merged
**M** · SPEC · ★
- **Decision.** Where the spec names nothing, the builder names it in the phase and lists every new name in the phase
  PR; once merged, the names are part of the spec.
- **Recorded.** `SPEC:19-21` (v2.9). The lists: `docs/portal9/PORTAL9_P0_REPORT.md` §5 (line 177), `PORTAL9_P1A_REPORT.md`
  §8 (384), `PORTAL9_P1A_FIXES.md` §2 (68) and C23 (168), `PORTAL9_P1B_REPORT.md` §7 (225), `PORTAL9_P1B_FIXES.md` §3
  (81), `PORTAL9_P1C_REPORT.md` §7 (238), `PORTAL9_P1D1_REPORT.md` §6 (239), `PORTAL9_P1D2_REPORT.md` §10 (516),
  `PORTAL9_P2A_REPORT.md` §6 (182), `PORTAL9_P2B_REPORT.md` §5 (121), `PORTAL9_BASKETS_REPORT.md` §10 (252),
  `PORTAL9_P3_REPORT.md` §9 (253), `PORTAL9_P4A_REPORT.md` §6 (209), `PORTAL9_P4B_REPORT.md` §10 (355),
  `PORTAL9_P4C_REPORT.md` §2.2 (63) and §6 (293). Roughly 1,000 backticked names in total (a proxy count).
- **Alternatives.** Names fixed by the spec up front (P0 offered this, `PORTAL9_P0_REPORT.md:308`). **Risk accepted.**
  The only review of these names was each phase PR's own.
- **Notable renames:** `apply` → `applyForTakeover` (reserved word), errors `LaunchExpired` / `PayeeStillActive`, the
  `feeBounds()` view (`SPEC:1558`, `:696`, `:847`; v2.9).
- **Update (P9 audit final changes, session (al), 2026-10-16; AF-98, CONFIRMED): accepted as reviewed by the internal audit and audit round 2**
  (RV1 D8's recommendation); no per-name review pending.

#### DR-C-20 · Off-chain MUSTs are excluded from the contract requirement check
**M** · CODE · ★
- **Decision.** R-QR-4b, R-ID-11, R-CTO-7, R-CTO-8 and R-BSK-8 are tagged OFF-CHAIN and excluded from the contract
  repository's requirement check.
- **Recorded.** `SPEC:2215-2217` (v2.9). **Risk accepted.** No CI checks these MUSTs; the site and keeper owners must.
  Today R-ID-11 (signer-log reconciliation) and R-CTO-7 (payee-buy check) are **not built** (DR-S-08, DR-S-22).

### Tokens, escrow and dividends

#### DR-C-21 · ESCROW-03 fixed: the token excludes its own address from dividends
**M** · REDEPLOY
- **Decision.** `ArgusV6Token`'s constructor also excludes `address(this)`; tokens sent to the token earn nothing. The
  init code stays constants-only, so vanity grinding is unchanged in kind (the grinder uses the new init-code hash).
- **Recorded.** `SPEC:251` (§0.11 Q2). **Lives in.** `src/ArgusV6Token.sol` (R-TOK-1, R-TOK-4).

#### DR-C-22 · Flash-loan dividend fix: inflow from excluded addresses is deny-by-default
**M** · REDEPLOY · ★
- **Decision.** Tokens transferred out of any excluded address are ineligible for accrual in the same transaction
  (tracked in transient storage); the inflow list is deduped per account per transaction with **no cap**.
- **Recorded.** `SPEC:359` (IA2-003, High), `SPEC:413` (§0.17). **Alternatives.** Pools only (the first version);
  flags 2 and 3 as different policies. **Reason.** A trader could keep up to 66% of its own trade's dividend slice.
- **Risk accepted.** Tokens received from any excluded address earn nothing on later accruals in the same transaction;
  an uncapped inflow list costs ~2,232 gas per holder (spec §15 V-A-03, `SPEC:2405-2408`). The Portal 8 differential records it
  as an intended difference.
- **Lives in.** `src/ArgusV6Token.sol`.

#### DR-C-23 · Storage change on `ArgusV6Token.isExcluded` (bool → uint8), flagged for Potato
**M** · REDEPLOY · ★
- **Decision.** `isExcluded`'s backing mapping changed from `bool` to `uint8 _exclusion` (same slot, same ABI). A
  direct storage read returns 1 or 2, not `true`. M accepted it and flagged it for Potato's off-chain review.
- **Recorded.** `docs/portal9/audit/IA_R2_REPORT.md` §10 Q6 and M's answers (`:292-296`). Not in spec v2.26 or v2.27.
- **Risk accepted.** Off-chain tools that read the slot directly (not through the getter) misread it.

#### DR-C-24 · Identity carry per identity; donation share to the router; zero claims succeed
**M** · REDEPLOY
- **Decision.** Identity carry is kept per identity (`identityCarry[key]`); a donation's dividend share and flooring /
  dust surplus go to the router; the hook never accrues on a zero or dust fee; a zero-owed dividend claim returns 0 and
  emits; `pushTreasury` with nothing owed emits `TreasuryPushed(0,0)`.
- **Recorded.** `SPEC:1129-1131` (Q-B4), `:1059-1063` (Q-B7, FQ-B4), `:876-877` (Q-B6), `:1051-1052` (Q-B9), `:1009-1010`
  (Q-B10); all v2.11–v2.12. **Reason.** Holders cannot reach the surplus; the keeper verifies actions by event.

#### DR-C-25 · Closed-epoch payee is Safe-recoverable
**M** · REDEPLOY · ★
- **Decision.** A closed epoch's payee leg can be recovered by the Safe (`recoverClosedLeg`); a closed-epoch claim is
  not CTO activity.
- **Recorded.** `SPEC:1132-1136`, `:1294-1295` (v2.11 Q-B5, Q-B3). **Alternatives.** Leave the old balance stranded.
  **Risk accepted.** A new Safe power over an old leg's balance.
- **Lives in.** `src/ArgusV6CreatorRegistry.sol`, `src/ArgusV6Escrow.sol` (`recoverClosedLeg`).

#### DR-C-26 · HOOK-11 clamp edge accepted
**M** · REDEPLOY
- **Decision.** When `reclassified > fee`, the clamped excess stays in the escrow and is also counted in
  `totalReclassifiedRaw`, so `receipts()` can over-count by that excess (whole wei).
- **Recorded.** `SPEC:277` (R15b Q4); spec §15. **Reason.** Reaching it needs ~1e11 carry retirements; I-3 already
  allows flooring dust. A test pins the bound; the auditor is told.

### Hook, lanes, crank and lock

#### DR-C-27 · Donations refused by the hook; the locker settles both signs
**M** · REDEPLOY
- **Decision.** `HOOK_FLAGS` gains `BEFORE_DONATE` (0x28CC → 0x28EC) and `beforeDonate` reverts; the locker settles a
  debt and returns a credit to the escrow's LIQUIDITY lane; `LiquidityAdded` reports principal actually added.
- **Recorded.** `SPEC:358` (IA1-001 = IA3-001, Critical), `SPEC:414` (§0.17). **Lives in.** `src/ArgusV6Portal.sol:113`,
  `src/ArgusV6TaxHook.sol:72`, `src/ArgusV6Locker.sol`.

#### DR-C-28 · Crank numbers final
**M** · REDEPLOY
- **Decision.** `MAX_STEP` 10, `MAX_MOVE` 100, `K` 10, `MIN_FILL_BPS` 5,000, `minCrankRaw` ~$1, bucket `CAP` θ/2 per
  1,200 blocks, one level per group. Re-measured at P5/P6; any change is M's. Option C (DEC-1) itself is decided.
- **Recorded.** `SPEC:61` (§0 item 12), `SPEC:177`, `SPEC:194` (Q-C9), `SPEC:2263` (DEC-1).
- **Lives in.** `src/libraries/ArgusV6Fees.sol:23-34`. `minCrankRaw` per quote is CFG / SAFE (DR-OPS-11).

#### DR-C-29 · One bucket level per group; the griefer property stated as measured
**M** · REDEPLOY · ★
- **(u)** Spec v2.29 (I13 corrections, §0.21 item 7) strikes §6.14's leftover "one bucket per launch" lines and
  restates I-12: no crank executes below `MIN_FILL_BPS` of `min(full, fairQ)`.
- **Decision.** Each group (BUY, LIQUIDITY) has its own bucket level: `cap_g = CAP × share_g`, refilled at `cap_g /
  BUCKET_WINDOW` per block; a sub-floor group counts 0. M kept this rule (option (a)) and accepted the 1-tick griefer
  property **as measured**: the R10 griefer test stays as an expected-fail tracker. D2 (freezing a sub-floor group's
  level) was not adopted.
- **Recorded.** `SPEC:173` (Q-B2 / F-1), `SPEC:186` (Q-C1); supersedes Q-1 (`SPEC:120`); Q-2 stands, extended by Q-B1.
- **Alternatives.** One shared level with fair-share measurement (Q-1); D2. **Reason.** D2 shrinks the active group's
  cap while the other is dormant. **Risk accepted.** A griefer can delay a crank as measured (§6.14).

#### DR-C-30 · Attack acceptance thresholds
**M** · SPEC
- **Decision.** All skips ≤ 12% of replayed cranks; DUST + RATE + BUCKET ≤ 1%; launches the bucket ever slows by more
  than 10 minutes ≤ 5% of launches with lane income; no ceiling on a bucket wait's length (the keeper alert covers
  it); the attack acceptance line is "first profit ≥ `BUCKET_WINDOW` with the gate on".
- **Recorded.** `SPEC:174` (Q-B3), `SPEC:187-188` (Q-C2, Q-C3). Pacing of ~1 BUY crank per 545–600 blocks at 1%/1% with
  a deep backlog is accepted (`SPEC:175`, `:190`).

#### DR-C-31 · The liquidity gate is the only JIT defence
**M** · REDEPLOY
- **Decision.** R-HOOK-12's liquidity gate stays the only JIT defence; CAP is not resized from the buy tax.
- **Recorded.** `SPEC:176` (Q-B6). **Reason.** `MAX_MOVE` 50 starves LIQUIDITY.

#### DR-C-32 · Liquidity swap share computed at the planned post-swap price
**M** · REDEPLOY
- **Decision.** The liquidity swap share uses the price the swap is planned to reach (at most the bound); the residue
  carry stays as a backstop; unpaired quote is refunded.
- **Recorded.** `SPEC:123` (Q-4). **Lives in.** `src/ArgusV6LaneExecutor.sol`.

#### DR-C-33 · Blocklisted escrow: cranks revert, no executor change
**M** · REDEPLOY · ★
- **Decision.** A launch whose escrow the quote issuer blocklisted cannot pay any lane; its executed cranks revert
  inside `drawBudget` (not a skip). No executor change; the keeper simulates and never sends them. Arc's WETH also
  checks Circle's USDC blocklist, so this extends to WETH launches.
- **Recorded.** `SPEC:268` (R14 Q1), `SPEC:304` (R18 Q2); spec §15 (AR-5). **Risk accepted.** That launch's lanes
  freeze.

#### DR-C-34 · Opening-buy recipient is inflow for the rest of the launch transaction
**M** · SPEC · ★
- **Decision.** Recorded "for the post-verify bump; no code": the opening-buy recipient counts as inflow for the rest of
  the launch transaction.
- **Recorded.** `docs/portal9/audit/IA_R2_REPORT.md` §10 Q7 (answer at `:295`). **Not found** in spec v2.25 / v2.26
  (inconsistency 6); covered generically by `SPEC:2412-2414`. **Written in v2.27** §15 (§0.19 item 15). **Risk accepted.** Today nothing runs after the opening swap; a future same-transaction swap would
  not pay that recipient.
- **(Audit round 2, 2026-10-13) Stale wording.** Since V5 `devLock` runs after the opening swap; it only moves tokens
  from the excluded Portal to the vault, so the risk is unchanged.

#### DR-C-35 · Permissionless `retryLock`; one lock vault for Portal 9's life
**M** · REDEPLOY · ★
- **Decision.** A permissionless `retryLock(token)` offers `lockPending` under the same gas guard. The vault is an
  executor constructor immutable and a token whose `vault()` differs is refused: **one vault for Portal 9's life**;
  replacing it means a new executor **and a new Portal**.
- **Recorded.** `SPEC:124` (Q-5), `SPEC:126` (Q-7). **Risk accepted.** A vault bug cannot be fixed by the Safe.
- **OPEN (owner), (u):** the lock vault is being redesigned as an in-house vesting vault (schedule and redirect rules
  pending); this entry is not re-decided (spec v2.29 §0.21).
- **PENDING REDESIGN (owner, 2026-10-10):** superseded: the lock lane is being removed and the vault re-scoped to an
  optional dev-supply lock at launch (DR-C-64).
- **Lives in.** `src/ArgusV6LaneExecutor.sol:210`. (Audit round 2, 2026-10-13: removed code; the lock lane went with `077f682`.)
- **(aa) Superseded.** `retryLock` and the executor's vault are gone (lane removal, `077f682`); the vesting vault is a stage-A singleton the Portal wires (DR-D-31). "One vault for the line's life" still holds in effect: the vault is immutable and wired once, but no executor depends on it.

#### DR-C-36 · Audit proceeds on the placeholder vault interface; the vault is a scoped delta review
**M** · REDEPLOY · ★
- **Decision.** Portal 9 codes against a placeholder `IArgusLockVault` (Redbullish builds the vault; if not, this line
  builds it to the same interface). P5 and P6 proceed without the vault; the vault, the executor's lock leg and any
  interface change are a scoped delta review before G5. Before deploy, an interface change means a new executor build
  only. IA3-008 (`_lock` reverts if the deposit raises the executor's token balance) is carried to that review.
- **Recorded.** `SPEC:44` (§0 item 1, DEC-4 `SPEC:2266`), `SPEC:255` (§0.11 Q6), `SPEC:373` (IA3-008). Deploy gate:
  DR-OPS-04. **Risk accepted.** The lock leg is unaudited against the real vault until that review.
- **OPEN (owner), (u):** the vault is being redesigned in house; "Redbullish builds the vault" is not current, and
  the interface questions are not re-decided (spec v2.29 §0.21).
- **PENDING REDESIGN (owner, 2026-10-10):** superseded: the lock lane is being removed and the vault re-scoped to an
  optional dev-supply lock at launch (DR-C-64).
- **(aa) Superseded.** No placeholder or external interface remains (G1, DR-C-67); the vault is in the line's audit scope; IA3-008 was closed by removal (v2.29).

### Takeover desk (CTO) and creator registry

#### DR-C-37 · Desk bounds: 10 pending applications per token; setter bounds
**M** · SAFE (inside bounds) / REDEPLOY (the bounds) · ★
- **Decision.** At most 10 unresolved applications per token (`MAX_PENDING_PER_TOKEN`). Setter bounds:
  `inactivityWindow` 3–30 days (the default is the floor, so the Safe can only lengthen it); `minAge` 0–7 days; `lapse`
  ≥ `minAge` + 1 day and ≤ 60 days; `holdBps` 100–2,000; `burnBps` ≤ `holdBps`; `fee` ≤ 5,000 USDC.
- **Recorded.** `SPEC:109` (Q-P2B-1), `SPEC:111` (Q-P2B-3), `SPEC:161` (Q-P3-9).
- **Lives in.** `src/ArgusV6TakeoverDesk.sol:44`, setters `:113-144`. The desk is a permanent singleton.

#### DR-C-38 · A 10% holder can block a CTO by re-applying
**M** · REDEPLOY · ★
- **Decision.** Intended ("nobody wins", R-CTO-4); added to §15. **(u):** the §15 entry was in fact missing; spec
  v2.29 adds it ("Contest griefing": a griefer pays one extra 10% deposit per round; the Safe resolves with a batched
  reject + approve; §0.21 item 7).
- **Recorded.** `SPEC:378` (IA2 Q4). **Risk accepted.** A large holder can stall a takeover indefinitely.

#### DR-C-39 · A callable creator-of-record contract keeps its launch safe from takeover
**M** · REDEPLOY · ★
- **Decision.** A contract creator of record that anyone can call makes its launch takeover-proof; accepted under
  §15.17 ("the creator chose that contract").
- **Recorded.** `SPEC:377` (IA2 U-2, Q5).

#### DR-C-40 · DEC-2 sub-defaults built as written
**M** · REDEPLOY · ★
- **Decision.** The creator of record's buys do not count as activity; it follows a recovery of its own address; a CTO
  hands it to the winner; on identity launches only the identity's claims count; no Safe setter. "Changeable on
  request."
- **Recorded.** `SPEC:69` (§0 item 15), `SPEC:2264` (DEC-2). **Risk accepted.** These defaults were never reviewed one
  by one. **(u):** "no Safe setter" leaves the non-payee creator-of-record dead end, accepted by M (I3, DR-C-61).
- **Update (P9 audit final changes, session (al), 2026-10-16; AF-98, CONFIRMED): accepted as reviewed by the internal audit and audit round 2**
  (RV1 D8's recommendation).

#### DR-C-41 · Payout request binds the expected wallet
**M** · REDEPLOY
- **Decision.** `approvePayoutRequest(token, leg, expectedWallet)` reverts unless the pending request's wallet equals it.
- **Recorded.** `SPEC:361` (IA2-001, Medium). A request is valid through `requestedAt + 7 days` inclusive (`SPEC:1351`,
  v2.12 Q-P2A-9).

### Identity claims

#### DR-C-42 · Signer set empty at deploy; 2 ≤ threshold ≤ n ≤ 7; required before the final unpause
**M** · SAFE
- **Decision.** The signer set is empty at deploy; the Safe's `setSignerSet` (3 signers, threshold 2) enables claims;
  the checker requires the set before the final `unpause`. Exactly `threshold` signatures; more are refused. Never
  1-of-n.
- **Recorded.** `SPEC:158` (Q-P3-6), `SPEC:157` (Q-P3-5), `SPEC:372` (IA3-006), `SPEC:1476`. Who holds the keys:
  DR-OPS-01. **Lives in.** `src/ArgusV6IdentityClaims.sol:72` (`MIN_THRESHOLD` 2), `:148` (`setSignerSet`).

#### DR-C-43 · Carry moves by claim right; `migrateTokens` Safe-only; `bind` refuses a migrated key
**M** · REDEPLOY
- **Decision.** FQ-B1 carry moves by claim right inside IdentityClaims (the migrated-to key claims everything the old
  key could; the old key never claims again); no escrow entry. `migrateTokens` stays Safe-only. The CreatorRegistry's
  `bind` refuses an IDENTITY config whose key has migrated away (`IdentityMigrated`). `MAX_CARRIED_FROM` = 4.
- **Recorded.** `SPEC:153-155` (Q-P3-1…3), `SPEC:163`. Supersedes v2.12 FQ-B1's escrow entry (`SPEC:1522-1526`).
- **Lives in.** `src/ArgusV6IdentityClaims.sol:76`, `:301`.

#### DR-C-44 · No Portal pre-check for a migrated-away identity key
**M** · REDEPLOY · ★
- **Decision.** The Portal does not check for a migrated-away key (Portal bytes; margin 1,809). The site reads
  `migratedTo(key)` and simulates every launch.
- **Recorded.** `SPEC:214` (R11c Q1); spec §15. **Risk accepted.** A key migrated between simulation and inclusion
  burns the sender's ~10.3M gas.

#### DR-C-45 · `MAX_TOKENS_PER_CLAIM` 50
**M** · REDEPLOY
- **Decision.** 50 tokens per claim (8.73M gas legacy; ≤ 15M ceiling under via-IR).
- **Recorded.** `SPEC:162` (Q-P3-10), `SPEC:217` (R11c Q4). **Lives in.** `src/ArgusV6IdentityClaims.sol:70`.

### Baskets and the Zap

#### DR-C-46 · Baskets are fixed-quantity; at most 3 constituents
**M** · REDEPLOY
- **Decision.** Fixed quantities (the value split drifts; no oracle, no rebalancing). `MAX_CONSTITUENTS` = 3.
- **Recorded.** `SPEC:68` (§0 item 14, v2.14), `SPEC:208`, `SPEC:540` (§0.20, v2.28). **Reason (measured, v2.28, DR-C-51).** A
  griefed one-call basket bond refresh needs 480,000 gas at 3, 622,500 at 4 and 767,500 at 5 against the hook's
  600,000 stipend. The earlier "~420k griefed at 4" was a model; P2b's table (+197k at 3, 258k at 4) used live routes
  only. **Lives in.** `src/factories/ArgusV6BasketFactory.sol:26`.

#### DR-C-47 · `setBasketFactory` is Safe-only and one-shot; only the FeeRouter's is validated
**M✓B** (one-shot, accepted as built) / **M** (IA2-002 validation) · REDEPLOY
- **Decision.** The QuoteRegistry and the FeeRouter learn the BasketFactory through Safe-only, one-shot
  `setBasketFactory`. **Only the FeeRouter's setter** also requires code and a successful `isBasket(address(0)) ==
  false` probe (IA2-002); the QuoteRegistry's checks non-zero and one-shot only, so a wrong value there is caught by the
  checker only (`script/CheckPortal9.s.sol:196-199` compares it with the line's BasketFactory); `wire`'s probe
  (`src/ArgusV6Portal.sol:248`) tests the address handed to `wire`, not the QuoteRegistry's stored value.
- **Recorded.** `SPEC:200` (R12 Q1), `SPEC:362` (IA2-002). **Lives in.** `src/ArgusV6FeeRouter.sol:167`,
  `src/ArgusV6QuoteRegistry.sol:229`.

#### DR-C-48 · No v4 constituent legs in v1; USDC/ARGUS Zap sells deliver constituents; Zap buys not limited
**M** · REDEPLOY (a new Zap; the Zap is replaceable) · ★
- **Decision.** No v4 constituent legs in v1: a USDC/ARGUS basket's Zap **sell** delivers the constituents instead of
  USDC, and the site says so. **Q-26-1 closed:** there is no separate Zap **buy** limitation.
- **Recorded.** `SPEC:205` (R12 Q6), `SPEC:376` (IA2 U-1), `SPEC:430` and `SPEC:452` (§0.18 item 4, Q-26-1). Stale text
  at `SPEC:1939` until v2.27 (inconsistency 2; fixed, §0.19 item 13). **Reason.** v4 legs are a later Zap; the Zap holds nothing and has no launch-side
  role. **Risk accepted.** Sellers of USDC/ARGUS launches receive two assets. **(u):** spec v2.29 §15 states the cause:
  ARGUS taxes transfers through its own v3 pool, which is on the Zap whitelist.

#### DR-C-49 · Zap trust and stray tokens; no fallback for a blocklisted router
**M** · REDEPLOY
- **Decision.** The Zap trusts the caller's pool key; a launch token sent to the Zap outside a zap is the sender's loss
  (the next zap returns it to its caller); a router blocklisted by a constituent keeps the basket tokens and retries,
  with no fallback to splitting. In a Zap sell the seller's tokens settle from the seller inside the Zap's unlock.
- **Recorded.** `SPEC:206` (R12 Q7), `SPEC:320` (R16a Q6), `SPEC:204` (R12 Q5), `SPEC:360` (IA2-004).

#### DR-C-50 · Built but not in the spec: escrow binds IdentityClaims; transient callback flag
**M✓B** (confirmed by M 2026-10-07, Q-27-3) · SPEC · ★
- **Decision.** P1b Q-B8 (the escrow binds the CreatorRegistry and also IdentityClaims) and Q-B12 (the callback flag in
  transient storage) were built as described.
- **Recorded.** `docs/portal9/PORTAL9_P1B_REPORT.md:279-297`; no spec text until v2.27, which records both as built (§5 step 7, R-ESC-2;
  §0.19 item 16; inconsistency 5). **Confirmed by M, 2026-10-07** (Q-27-3; §0.19 answer 7).
- **Lives in.** `src/ArgusV6Escrow.sol:56` (transient flag).

#### DR-C-51 · The basket cap stays 3 (measured griefed); the path to 4 is written down
**M** · REDEPLOY · ★
- **Decision.** M, 2026-10-07: `MAX_CONSTITUENTS` stays 3 for this line. 3 is the largest cap whose griefed basket
  bond refresh completes in one call inside the hook's 600,000 stipend (`src/ArgusV6TaxHook.sol:96`): 480,000 needed at
  3, 622,500 at 4, 767,500 at 5. Worst-case launch (griefed): 14,071,594 / 14,425,197 / 14,773,036 at 3 / 4 / 5.
- **Recorded.** `SPEC:540` (§0.20 item 1, the measured table and "Path to 4"), `SPEC:208` (§0.8 cap row);
  `docs/portal9/reports/BASKET_CAP_MEASUREMENT_2026-10-07.md`.
- **Alternatives.** **4** (for a future portal): the factory constant (`src/factories/ArgusV6BasketFactory.sol:26`);
  the Safe bundle's sizing (`script/Portal9SafeBundle.s.sol:276`, `nb * 4`, overflows above 3); the test pin
  (`test/p2b/ArgusV6Baskets.t.sol:270`); mutant BF3 (`tools/mutate/mutants/basket.json:81-86`); the keeper rehearsal
  (`[KFIX]` `keeper/scripts/rehearse-p9.ts:94-98`, exactly 2 constituents); and either a ruling that a griefed refresh
  may take 2 swaps or `BOND_READ_GAS` ≥ ~640,000 with the site headroom at ~700,000. **5**: also
  `ArgusV6Basket.MAX_SLOTS = 5` (`_c4` / `_u4`, `_part`), and the worst-case launch is then 226,964 under 15M.
- **Reason.** At 4 and 5 griefed constituents a site-limit swap does not refresh the level; the second swap does.
  **Risk accepted.** None new.
- **Lives in.** `src/factories/ArgusV6BasketFactory.sol:26`. **How to change.** Before deploy: the code changes above
  plus a re-audit delta (`setBasketFactory` is one-shot, so after deploy only a new line).

#### DR-C-52 · A griefed price route counts as a worst-case launch, live routes as typical
**M** · SPEC · ★
- **Decision.** M, 2026-10-07 (F2): a launch on a quote whose price route is griefed is held to the worst-case limit
  (≤ 15M); a launch on live routes is typical (≤ 12.5M, target 12M).
- **Recorded.** `SPEC:562` (§0.20 item 3), `SPEC:598`, `SPEC:2083` (§9.2). Measured at 3 constituents: griefed typical
  shape 12,924,710; griefed worst case 14,071,594; live typical 12,265,628.
- **Alternatives.** Hold griefed routes to 12.5M: today's line fails it even at 2 constituents (12,577,680).
  **Reason.** A griefed route is an attack state, not a typical launch. **Risk accepted.** A launch on a griefed quote
  costs up to ~14.1M gas at today's cap, under 15M and 50% of Arc's 30M block. Related: DR-C-16.

#### DR-C-53 · F1: the price-read guard reserves no gas for the bond write (closed (u): on-chain 150,000 floor)
**M** (2026-10-08, I5; was OPEN, Potato decides) · REDEPLOY · ★
- **(u) Closed.** M ruled I5: `MIN_PRICE_READ_GAS_CAP` = 150,000, enforced on chain (DR-C-08), so the 120,000 band can
  no longer be set; no revert was measured at 150,000. Option (a) (the guard fix) was not taken. `DELTA_D1` row 1;
  spec v2.29 §0.20, §0.21 item 1a, §13 Q-28-1. The text below is kept for history.
- **Finding.** The `_read` guard (`src/ArgusV6QuoteRegistry.sol:537-541`) gives the reader the whole cap but reserves
  nothing for `_refreshBond`'s `SSTORE` (`:506`) and event (`:507`). At `priceReadGasCap` = 120,000 a griefed read uses
  nearly all of it, the write runs out of gas, and `bondPriceUsd` reverts, losing every constituent refreshed earlier in
  that call: §0.8 R12 Q4's "progress is kept" (Q-BSK-4) is false in that band. At 3 constituents the band is a stipend of
  315,000 or less, below the hook's 600,000, so hook-driven refreshes are not affected at today's cap; I-16 holds. No
  reverts at 150,000 or 500,000.
- **Interim rule.** The Safe keeps `priceReadGasCap` ≥ 150,000 (`RB` §3, "Price-read gas cap"). The config sets 150,000
  (`docs/portal9/deploy/portal9-deploy-config.json:343`); no tool checks a floor today (proposed for the next tools
  change, not applied).
- **Options.** (a) Fix before deploy: reserve the post-read write in the `_read` guard, or check `gasleft()` before the
  `SSTORE` in `_refreshBond` (`:499-509`) and return `ok = false` (a QuoteRegistry change, a re-audit delta). (b) Deploy
  as audited under the interim rule.
- **Recorded.** `SPEC:563` (§0.20 item 4), `SPEC:603`, `SPEC:623` (Q-28-1), `SPEC:1321` (R-QR-7), `SPEC:2296` (§13);
  the report §0 F1.
- **Lives in.** `src/ArgusV6QuoteRegistry.sol:499-509`, `:537-541`.

### Delta D1 and owner rulings through 2026-10-10 (session (u), spec v2.29 §0.21)

#### DR-C-54 · Hook bond-read reserve 186,000 (I14)
**M** · REDEPLOY · ★
- **Decision.** M, 2026-10-08: `BOND_READ_RESERVE` 60,000 → 186,000 (measured worst tail after a real bond read
  154,884, an EURC sell through the Universal Router on the Arc fork, + 20%). A swap below ~522,500 (buy) / ~525,000
  (sell) gas skips the bond read (was ~390,000); a registry handing back only the reserve never reverts the swap.
- **Recorded.** `DELTA_D1` row 2 and "I14" (`7c1b5a3c`); spec v2.29 §0.21 item 1b, R-MCAP-7, I-16.
- **Follow-up.** The site's `PORTAL9_BOND_READ_HEADROOM` becomes 786,000 (site branch). Latch timing: DR-C-63.
- **C10 (M, 2026-10-12): 187,000.** Re-measured over 24 CREATE2 layouts × both token orderings: worst tail 155,214
  (token = currency1; 154,884 as currency0) + 20% = 186,257 → 187,000 (`3339d39f`); headroom 787,000; the latching
  threshold ~525,000 for buy and sell.
- **R2-C-2 (M, 2026-10-13): 204,000** (DR-C-94, `b41aa913`): the worst two-hop tail 169,752 + 20% = 203,703 →
  204,000; headroom 804,000; the latching threshold ~542,500 for buy and sell.
- **Lives in.** `src/ArgusV6TaxHook.sol:97-105`.

#### DR-C-55 · `wire` requires its ten addresses to be distinct (I8a)
**M** · REDEPLOY
- **Decision.** `Portal.wire` reverts `DuplicateWiredAddress(addr)` unless the ten wired addresses are pairwise
  distinct. Spec v2.29 also states what `wire` checks and what only the off-chain checker covers (R-POR-11).
- **Recorded.** `DELTA_D1` row 3 (`a4348c84`); spec v2.29 §0.21 items 1c, 7. **Lives in.** `src/ArgusV6Portal.sol:222-242`.

#### DR-C-56 · Checked cast on the seed and opening buy (I8b)
**M** · REDEPLOY
- **Decision.** `-int256(amountIn)` → `-SafeCast.toInt256(amountIn)`; an earlier rejection on the permit paths is
  acceptable, provided no reachable path emits a false `OpeningBuy.quoteIn` (M, 2026-10-09; tested).
- **Recorded.** `DELTA_D1` row 4, "I8b detail" (`c47c17b7`); spec v2.29 R-POR-5. **Lives in.** `src/ArgusV6Portal.sol:648-651`.

#### DR-C-57 · One Safe correction of a DEX factory's venue kind (I8d, option E)
**M** · SAFE (the correction) / REDEPLOY (the rule) · ★
- **Decision.** M, 2026-10-09: `LineControl.correctDexFactoryKind`, Safe-only, once per added factory, a different
  kind only, no usage flag, no Token / TokenFactory change, no wiring.
- **Reason (M).** A wrong kind makes every `markPool` through the factory revert, so it was never used; "unused" holds
  automatically. **Alternatives.** A usage flag set on the first `markPool` (session (r): needs new wiring).
- **Recorded.** `DELTA_D1` row 5 (`e0bfeecb`); spec v2.29 R-LC-3, §7. **Lives in.** `src/ArgusV6LineControl.sol:85-99`.

#### DR-C-58 · LineControl paused at construction (I9)
**M** · REDEPLOY
- **Decision.** The constructor sets `launchesPaused = true` (event by the CREATE2 deployer); the Safe bundle's
  `pause()` is kept as a no-op.
- **Recorded.** `DELTA_D1` row 6 (`2903b1d8`); `TOOLING_D1` item 6; spec v2.29 R-LC-1, §5 step 0, §10 step 3.

#### DR-C-59 · IDENTITY launches cannot be taken over, by the current payout mode (I11)
**M** · REDEPLOY · ★
- **Decision.** M, 2026-10-08/09: `applyForTakeover` reverts `IdentityLaunchNotTakeoverEligible` when
  `identityKeyOf(token) != 0`. Reassigned to WALLET: normal rules. With any identity claim the launch can never leave
  IDENTITY, so it can never be taken over. Replaces v2.28's "identity launches are eligible".
- **Recorded.** `DELTA_D1` row 7 (`f5a8913a`); spec v2.29 §3, R-CTO-3. **Follow-up.** The site should not offer
  "apply for takeover" on an IDENTITY launch (site branch).

#### DR-C-60 · ~~EURC and ARGUS TWAP-only;~~ never a v4 route next to two TWAPs (PRICE-1) · **EURC / ARGUS rule RETIRED (run A21)**
**M** · CFG (before deploy) / SAFE (`setPricePools`, after) · ★
- **Decision.** M, 2026-10-08: EURC and ARGUS price from one TWAP pool each, band 0; their v4 spot pools are removed
  (price pools 9 → 7). Rule: never add a v4 route next to two TWAPs. This **resolves** the exposure of anyone
  refusing EURC / ARGUS launches through the v4 cross-check (not accepted as a risk).
- **Recorded.** `TOOLING_D1` item 8 (`adcd894`); `RB` §1 "Price sources"; spec v2.29 R-QR-3, R-QR-4.
- **Update (P9 audit final changes, session (al), 2026-10-16; AF-02, `R2 J2`): **the ruling is M's of 2026-10-15** (confirmed 2026-10-16), not
  "M, 2026-10-08": `R2 J2` found it was never ruled that day. Unchanged: EURC and ARGUS each price from one TWAP pool
  with band 0 (`script/Portal9ArcConstants.sol:122`, `:125`; price pools 9 → 7); no config change. **The single-source
  risk, in spec v2.31 §15:** EURC's pool sits at 1.32× its liquidity floor; moving ARGUS's pool 5% costs about $3,289 at
  the floor; a manipulated TWAP sets start caps and bond levels for every launch on that quote, and nothing on chain
  catches it. The off-chain guard is DR-K-20 (AF-29). The Safe can restore a two-pool route (`setPricePools`).
- **Update (run A12, session (am-9), 2026-10-25; M's ruling of 2026-10-25): reversed for EURC only, DR-C-108.** EURC
  prices from two TWAP pools (the Aero Lite pool primary, the Uniswap v3 fee-500 pool, band 25 bps); ARGUS stays
  TWAP-only. The rule "never a v4 route next to two TWAPs" is unchanged and is now checked by `verify_batch.py` on
  every price-pools batch (runbook §6.5).
- **Update (run A17, session (am-13), 2026-10-27; M's ruling of 2026-10-27): EURC is TWAP-only again, DR-C-109**, on
  the Uniswap v3 fee-500 pool alone (band 0; the Aero Lite pool drained to Aero's new factory). PRICE-1 and "never a v4
  route next to two TWAPs" stand. The one-pool quotes at deploy are XAUM, ARGUS and EURC (GBPA and WETH once admitted).
- **Retired (run A21, session (am-17), 2026-10-30; Andrew's round 7, R5): the EURC and ARGUS route rule.** EURC and
  ARGUS have no route rule of their own any more: **every quote follows the general route rules** (1 to 3 pools, the
  primary a TWAP, at most one v4 pool, never a v4 pool next to two TWAPs, every TWAP window >= 600 s, band 0 for one
  pool and in (0, 10,000] for more, M's concentration rule DR-C-110 for every post-deploy change). Their routes at
  deploy are unchanged (each one TWAP pool, band 0: the config, not this rule). **Register only, no tool change**: no
  tool ever encoded an EURC- or ARGUS-specific rule (`verify_batch.py` `pool_rule_problems` and `price_pools.py` apply
  the general rules to every quote).

#### DR-C-61 · The non-payee creator-of-record dead end is accepted (I3)
**M** · SPEC · ★
- **Decision.** R-CR-1b's follow rules do **not** cover a creator of record that is not a payee; it can keep the
  launch CTO-proof. Accepted; §15's entry stays. Remedy: on request, the Safe moves the payee with `recoverLeg`.
- **Recorded.** Spec v2.29 §0.21 item 3, R-CR-1b, §15. Related: DR-C-40.

#### DR-C-62 · FEES-7 and FEES-4 accepted as Low / Info and skipped
**M** · —
- **Decision.** M, 2026-10-07: no change. **Recorded.** Spec v2.29 §0.21 item 5, §15.

#### DR-C-63 · I7: bond-latch timing accepted as a risk; no `confirmBond()`
**M** (2026-10-10; was OPEN) · SPEC · ★
- **Decision.** M, 2026-10-10: accepted risk, no `confirmBond()`. After DR-C-54 the bond read only runs on swaps sent
  with a gas limit of about 525,000 or more (about 542,500 since DR-C-94's 204,000 reserve); node-estimate wallets and bots no longer latch, so on launches traded
  mostly outside the Argus site the bonded badge can lag well beyond one refresh interval. The Argus site's swaps
  carry enough gas to latch.
- **Risk accepted.** The badge lags; the bond is a flag and an event only, no funds move.
- **Alternatives.** Add `confirmBond()` (a REDEPLOY). **Recorded.** Spec v2.29 §0.21 item 8, R-MCAP-7, §9.1 I-15,
  §13 I7, §15 "Live-USD bond".
- **(aa) G11 / I7 "option B" (M, final).** Recorded against this ruling; what "option B" names is not defined in the repo, so M confirms the mapping (spec v2.30 §0.22 A).
- **(10-08 backlog window, 2026-10-12) Mapping confirmed.** M's 2026-10-11 handoff (§4–§5, supplied in chat): "G11 / I7
  (M, 10-10): option B = accept the bond-latch lag; no `confirmBond()` (its read needs ≥ ~525k gas)." Option B is this
  ruling.
- **Update (P9 audit final changes, session (al), 2026-10-16; AF-73, AF-03; D-1 RULED off, M 2026-10-16): restated with `R2 J3`'s numbers.** Any
  public swap latches while the shared bond price is fresh; otherwise only a read-capable swap (about 542,500 gas)
  runs the read. With the keeper's refresh off: 11.4% of swaps read-capable (round 1: 75.6%), a 35 s median gap on an
  active pool, 266 s in the worst tenth; every Argus-site trade latches. Spec v2.31 I-15, §15, R-MCAP-7; DR-K-10.

#### DR-C-64 · The lock lane is removed; the vault becomes an optional dev-supply lock (done: v2.29 lane, v2.30 vault)
**M** (2026-10-10; design pending) · REDEPLOY · ★
- **Decision.** M, 2026-10-10: the lock lane is removed from Portal 9 (buyback-and-lock dropped; burn, LP and holder /
  creator distributions stay). The lock vault is re-scoped to an **optional dev-supply lock at launch** (per-launch
  schedule within limits; beneficiary fixed forever per lock). A design doc follows on another branch.
- **Recorded.** Spec v2.29 §0.21 item 9; a "PENDING REDESIGN (owner, 2026-10-10)" note at the top of each lock-lane /
  R-LV-1 / DEC-4 section. The lane sections are not rewritten yet. Supersedes the "in-house vesting vault" note in
  DR-C-35, DR-C-36 and DR-OPS-04.
- **(aa) Done.** The lane removal landed in v2.29 (§0.21 item 10; `LANE_REMOVAL.md`) and the vault in v2.30 (§0.22): `ArgusV6VestingVault` with the optional partial dev lock (DR-C-65…DR-C-89, DR-D-31). No longer pending.

### Vesting vault and the dev lock (session (aa), spec v2.30 §0.22)

M's rulings on the vault: the 2026-10-10 design decisions, G1–G3c, and E1–E20 as recorded in session (x) (2026-10-11; E15, E17 and E19 recorded here). E15 is DR-D-31, E19 DR-S-30; the canary token ruling is DR-OPS-34. **10-08 backlog window (2026-10-12):** the texts and dates of G1, G2, G3, G3b, G3c and G11 are from M's Yoga → Mac Mini handoff of 2026-10-11 (§4–§5), supplied by M in chat; the Yoga originals did not reach the repo (`docs/portal9/inbox/` empty).

#### DR-C-65 · Vault scope: an optional dev-supply lock at launch, and a general-purpose vesting vault
**M** (2026-10-10, design decisions 2 and 4) · REDEPLOY · ★
- **Decision.** The vault locks dev supply at launch, optionally, inside the one-signature launch, the launcher picking the schedule within limits (type (a) one unlock, type (b) equal tranches, optionally after a cliff). Anyone can lock any ERC-20 later under the same rules; the launch-time dev lock is one user of it.
- **Recorded.** Spec v2.30 §0.22 A2; §6.13 (R-VV-1…R-VV-13); `VAULT_AND_LANE_REMOVAL_DESIGN.md` header. **Lives in.** `src/ArgusV6VestingVault.sol` (`6d553f4`).

#### DR-C-66 · A lock's beneficiary is fixed forever at lock time
**M** (2026-10-10, design decision 3) · REDEPLOY · ★
- **Decision.** The beneficiary defaults to the locker; the locker may name another wallet at lock time; after that it never changes: no transfer, no redirect, no admin override. A later, separate lock may name anyone.
- **Risk accepted.** A lost or blocklisted beneficiary strands its lock (DR-C-75).
- **Recorded.** Spec v2.30 §0.22 A3; R-VV-2; §15 "Fixed beneficiary".

#### DR-C-67 · G1: this line builds the vault; Redbullish out
**M** (2026-10-09; the date from M's 2026-10-11 handoff, supplied 2026-10-12; was "not in the repo's records") · REDEPLOY · ★
- **Decision.** M, 2026-10-09: "build the vesting vault ourselves (Redbullish out). Unlock = a vesting contract
  finishing: all at once, or in intervals" (the two unlock shapes are R-VV-3's type (a) and type (b)). No external vault and no external interface: the vault is `ArgusV6VestingVault`, built, tested and audited with the line. R-LV-1 is removed.
- **Recorded.** Spec v2.30 §0.22 A (G1); §0.1 item 1; §6.13; §12; §13 DEC-4. Supersedes DR-C-35's and DR-C-36's "Redbullish builds the vault" and DR-OPS-04's external input.

#### DR-C-68 · G2: the beneficiary is named at lock time; default the wallet that locked
**M** (2026-10-09) · REDEPLOY
- **Decision.** M, 2026-10-09: "the beneficiary is named at lock time; default = the wallet that locked." Text supplied
  by M on 2026-10-12 (M's Yoga → Mac Mini handoff of 2026-10-11, §4–§5, given in chat; the Yoga originals did not reach
  the repo's inbox). It matches what is built: R-VV-2 (in the vault's own `lock`, beneficiary zero = `msg.sender`) and,
  for the dev lock, E3 (default `openingBuyRecipient`; DR-C-66, DR-C-74).
- **Recorded.** Spec v2.30 §0.22 A (G2). Was "text not in the repo, M to supply" ((aa)).

#### DR-C-69 · G3: locks are tied to the wallet that locked them, never re-resolved to the creator
**M** (2026-10-09) · REDEPLOY
- **Decision.** M, 2026-10-09: "locks are tied to the wallet that locked them, never re-resolved to the creator." Text
  supplied by M on 2026-10-12 (the 2026-10-11 handoff, §4–§5, in chat). It matches what is built: a lock records its
  depositor and beneficiary at lock time and the vault has no path that looks up or redirects to a token's creator
  (R-VV-2; no transfer, redirect or admin override, DR-C-66).
- **Recorded.** Spec v2.30 §0.22 A (G3). Was "text not in the repo, M to supply" ((aa)).

#### DR-C-70 · G3b: the schedule is chosen per launch, within limits
**M** (2026-10-10) · REDEPLOY
- **Decision.** M, 2026-10-10: "the schedule is chosen per launch, within limits." Text supplied by M on 2026-10-12
  (the 2026-10-11 handoff, §4–§5, in chat). It matches what is built: `LaunchParams.devLock` carries the schedule
  (E10, DR-C-81) and the vault alone judges it against E8's limits (R-VV-3, DR-C-79).
- **Recorded.** Spec v2.30 §0.22 A (G3b). Was "text not in the repo, M to supply" ((aa)).

#### DR-C-71 · G3c: each lock's beneficiary is fixed forever; a later lock can name a different wallet
**M** (2026-10-10) · REDEPLOY
- **Decision.** M, 2026-10-10: "each lock's beneficiary is fixed forever; a later lock can name a different wallet."
  Text supplied by M on 2026-10-12 (the 2026-10-11 handoff, §4–§5, in chat). The same ruling as design decision 3
  (DR-C-66, R-VV-2) and E5 (no top-up: every lock is a new id).
- **Recorded.** Spec v2.30 §0.22 A (G3c). Was "text not in the repo, M to supply" ((aa)).

#### DR-C-72 · E1: a Portal size pass first, measured (R-POR-12's margin)
**M** (2026-10-11, (x)) · REDEPLOY · ★
- **Decision.** Win the bytes back before the dev lock rather than accept a smaller audit-fix margin. V0 moved `checkWiring`, `validatePayout` and `emitLaunched` into `ArgusV6LaunchMath` (DELEGATECALL, zero behavior change): Portal 22,646 → 20,592; after V2's dev lock 21,234, **2,766 under the 24,000 gate** (≥ 1,500 again). Launch gas +6,104 typical, +30,256 / +30,264 worst (plain / permit).
- **Recorded.** Spec v2.30 §0.22 A (E1), R-POR-12; `SESSION_LOG.md` (x); `4181b9f`.

#### DR-C-73 · E2: no dividends while locked; the vault is in every launch's exclusion set
**M** (2026-10-11, (x)) · REDEPLOY
- **Decision.** The vault takes the tenth wiring slot, so it is excluded at §5 step 6, bound as the token's `vault` and reserved. Locked tokens earn nothing and leave `eligibleSupply`, raising every other holder's share. No code change.
- **Recorded.** Spec v2.30 §0.22 A (E2), R-VV-12, R-TOK-4.

#### DR-C-74 · E3: the dev lock's beneficiary is `openingBuyRecipient`; in the vault's own `lock`, zero = `msg.sender`
**M** (2026-10-11, (x)) · REDEPLOY
- **Decision.** The beneficiary is the already-validated, already-signed opening-buy recipient; the site pre-fills the launcher's wallet, editable before signing.
- **Recorded.** Spec v2.30 §0.22 A (E3), R-VV-2, R-VV-13.

#### DR-C-75 · E4: a fixed beneficiary that becomes unusable is accepted, and disclosed
**M** (2026-10-11, (x)) · SPEC · ★
- **Decision.** Lost keys, or a token that blocklists the beneficiary (e.g. a USDC lock): the tokens can never be released to anyone. No redirect (decision 3). The site discloses it before signing.
- **Risk accepted.** Stranded locks.
- **Recorded.** Spec v2.30 §0.22 A (E4); §15 "Fixed beneficiary".

#### DR-C-76 · E5: no top-up; every lock is a new id
**M** (2026-10-11, (x)) · REDEPLOY
- **Decision.** Each `lock` creates a new id with its own amount and schedule; the per-lock rounding stays exact.
- **Recorded.** Spec v2.30 §0.22 A (E5), R-VV-2.

#### DR-C-77 · E6: no extend
**M** (2026-10-11, (x)) · REDEPLOY
- **Decision.** A schedule never moves. Extend-only could be added later only by a new vault.
- **Recorded.** Spec v2.30 §0.22 A (E6), R-VV-2.

#### DR-C-78 · E7: anyone may release; it always pays the fixed beneficiary
**M** (2026-10-11, (x)) · REDEPLOY · ★
- **Decision.** `release` and `releaseMany` are permissionless; the caller chooses only when.
- **Risk accepted.** A beneficiary can receive a tranche at a time it did not choose.
- **Recorded.** Spec v2.30 §0.22 A (E7), R-VV-5, R-VV-6, §15.

#### DR-C-79 · E8: the schedule limits
**M** (2026-10-11, (x)) · REDEPLOY · ★
- **Decision.** First tranche ≥ 1 day; last tranche 7 days…1,825 days; type (b) interval 1–365 days; count 1–260; `count == 1` ⇔ `interval == 0`; amount ≥ count. Constants of the immutable vault, one set for every user; `CheckPortal9` pins them as literals (DEPLOY-16).
- **Recorded.** Spec v2.30 §0.22 A (E8), R-VV-3; `V5.md` §2.4.

#### DR-C-80 · E9: no schedule pre-check in the Portal (variant 1c)
**M** (2026-10-11, (x)) · REDEPLOY · ★
- **Decision.** The vault alone judges the schedule, inside the launch; the site pre-checks with `checkSchedule`. Saves Portal bytes (design §D.1).
- **Risk accepted.** A malformed schedule reverts the launch after the deploys and swaps (gas, never funds).
- **Recorded.** Spec v2.30 §0.22 A (E9), §5 step 3, §15 "Late schedule refusal".

#### DR-C-81 · E10 OVERRIDDEN: a partial dev lock
**M** (2026-10-11, (x)) · REDEPLOY · ★
- **Decision.** Not "all of the opening-buy output" (the recommendation): `DevLock {lockBps, firstUnlockAfter, interval, count}`; locked = floor(out × lockBps / 10,000) goes into the vault for `openingBuyRecipient`; the rest goes to that recipient liquid. `count == 0` = no lock; `BadDevLock`, `DevLockWithoutBuy`.
- **Recorded.** Spec v2.30 §0.22 A (E10), §5 step 12, R-POR-2, R-VV-13; (x); `81ff841`. **Lives in.** `src/types/ArgusV6Types.sol` (`DevLock`), `src/libraries/ArgusV6LaunchMath.sol` (`devLock`).

#### DR-C-82 · E11: the schedule is relative to inclusion, recorded as absolute
**M** (2026-10-11, (x)) · REDEPLOY
- **Decision.** `firstUnlockAfter` counts from `block.timestamp`, so a launch mined late keeps its full lock; `Locked` carries the absolute `firstUnlock`.
- **Recorded.** Spec v2.30 §0.22 A (E11), R-VV-2.

#### DR-C-83 · E12 AMENDED: `OpeningBuy` unchanged by a dev lock
**M** (2026-10-11, (x)) · REDEPLOY · ★
- **Decision.** Not "recipient = the vault" (the recommendation): `OpeningBuy` keeps recipient = `openingBuyRecipient` and tokensOut = the full output; the vault's `Locked` (depositor the Portal) carries the locked part. Indexers read both.
- **Recorded.** Spec v2.30 §0.22 A (E12), R-POR-9, R-VV-10, R-VV-13.

#### DR-C-84 · E13: no on-chain per-token lock index; a paginated per-beneficiary index
**M** (2026-10-11, (x)) · REDEPLOY
- **Decision.** A launch's dev lock is found from its transaction's `Locked`; `lockedTotal(token)` gives the aggregate; `locksOf` is paginated (spam-safe).
- **Recorded.** Spec v2.30 §0.22 A (E13), R-VV-9.

#### DR-C-85 · E14: no on-chain identity check of the vault in `wire`; the checker pins it
**M** (2026-10-11, (x)) · SCRIPT
- **Decision.** `wire` checks slot 7 as non-zero and distinct only. `CheckPortal9._checkVault` (DEPLOY-16) pins the runtime code hash (this build's vault with the Safe), `sweeper() == Safe`, the six limits and the Portal's slot 7; each check fails alone in `test_deployScripts_checkerPinsTheVestingVault`.
- **Recorded.** Spec v2.30 §0.22 A (E14), R-POR-11; `V5.md` §2.4; `b10654b`.

#### DR-C-86 · E16: `bucketState` returns a 4-tuple
**M** (2026-10-11, (x)) · REDEPLOY
- **Decision.** `(levelBuy, levelLiq, bucketBlock, cap)`, `lockPending` dropped; the keeper's p9 ABI is regenerated anyway. Done in the lane removal.
- **Recorded.** Spec v2.30 §0.22 A (E16); `LANE_REMOVAL.md` §1; `077f682`.

#### DR-C-87 · E17: DELTA_D1's I1 is moot; I8c is moot
**M** (ruling final; verdict recorded 2026-10-12; I1 moot confirmed by M, 2026-10-12; I8c moot confirmed by M, 2026-10-12) · — · ★
- **Decision.** I1 ("vault guards"): moot on the repo's evidence. The only vault guards the line had were the executor's lock-path guards (`LOCK_VAULT_GAS`, `LOCK_VAULT_RESERVE`, `InsufficientGasForVault`, the gas-capped `try deposit`, `lockPending` / `retryLock`, `_auth`'s vault clause), all deleted in `077f682`; no executor → vault call remains. I8c: **OPEN (M)**: the repo holds only its name, so it cannot be shown moot; M supplies the text, the dev team checks it against the vault.
- **I1 confirmed (M, 2026-10-12, final).** M: I1 is MOOT; I1 = the lane executor's vault guards, all deleted with the
  lane in `077f682` (the evidence above). No longer "M confirms on reading".
- **I8c, this window.** Still OPEN (M): the 10-08 implementation review, which M named as a possible source of its text,
  did not reach the repo (`docs/portal9/inbox/` was empty on 2026-10-12), and no other file defines it.
- **I8c, session (ac) (2026-10-12).** The review is now in the repo (`audit/yoga-sources/`). It never writes "I8c": its
  §3 has four "I8" rows, three of which Delta D1 lettered (I8a `wire` distinctness, I8b the checked cast, I8d the
  factory-kind correction). The only unlettered I8 content is the vault rewrite's guards (a has-code check on the
  executor's `lockVault_`, a low-level call, a saturating subtraction for `locked`), so I8c is most likely those: a
  reading by elimination. On that reading it is **moot**: the executor's lock path is deleted (`077f682`), the vault has no
  external input or has-code check (E14, E15; DEPLOY-16 pins it), and the one vault call is inside the launch, which a
  failure reverts (R-VV-13). Still **OPEN (M) only to confirm the reading** (`audit/RECONCILE_1008.md` §4).
- **I8c confirmed (M, 2026-10-12, final): MOOT.** M confirmed the reading by elimination: I8c = the 10-08 review §3
  vault rewrite's guards, moot because the executor's lock path is deleted (`077f682`). Nothing is built; no test
  changes. DR-C-87 has no open part left.
- **Recorded.** Spec v2.30 §0.22 A (E17) and "E17: I1 and I8c"; `DELTA_D1.md` "NOT in this delta".

#### DR-C-88 · E18: `PortalWiring.lockVault` renamed `vestingVault`, same position (slot 7)
**M** (2026-10-11, (x)) · REDEPLOY
- **Decision.** Keeps the ten-address wiring, `DuplicateWiredAddress`, the exclusion list and `isReserved` unchanged in shape.
- **Recorded.** Spec v2.30 §0.22 A (E18), R-POR-11; `81ff841`.

#### DR-C-89 · E20: the vault's name is `ArgusV6VestingVault`
**M** (2026-10-11, (x)) · REDEPLOY
- **Decision.** This line's naming; its event topic0s differ from Portal 8's sink by design (R-VV-10).
- **Recorded.** Spec v2.30 §0.22 A (E20).

#### DR-C-90 · C10: the hook's bond-read reserve 187,000 (re-measured over address layouts)
**M** (2026-10-12, final: "re-measure and bump") · REDEPLOY · ★
- **Superseded value (2026-10-13).** The value is **204,000** since DR-C-94 (R2-C-2, M, 2026-10-13: `b41aa913`); the
  headroom 804,000, the read threshold ~542,500. C10's layout measurement (below) was re-run at 204,000 (session (ah)):
  unchanged, 154,884 / 155,214 in every layout; it stays the single-hop regression, the 20% rule unchanged.
- **Decision.** `ArgusV6TaxHook.BOND_READ_RESERVE` 186,000 → **187,000** (`3339d39f`). The tail after a real bond read
  moves with the deployed addresses: measured over 24 CREATE2 layouts with the token on each side of the quote
  (`BondLatchGasSweep` `tailLayouts_*`), it is 154,884 with the token as currency0 and 155,214 as currency1, the same in
  every layout (nothing else in the address moves it). 155,214 × 1.2 = 186,257, rounded up to the next 1,000.
- **Consequences.** Runtime sizes unchanged; the hook's and HookFactory's bytecode change (new hook init code hash:
  regeneration window). The site headroom `BOND_READ_GAS + BOND_READ_RESERVE` = **787,000** (was 786,000; site port).
  A swap below ~525,000 gas (buy and sell) skips the read. The 20% rule in the test is unchanged.
- **Recorded.** Spec v2.30 §0.22 A (C10) and D (C10); DR-C-54; `DELTA_D1.md` I14; change log row C10.

#### DR-C-91 · R2-C-1: `releaseMany` is all-or-nothing against planted locks (accepted in the contract)
**M** (2026-10-13, audit round 2 triage, decision 3: accepted in the contract) · REDEPLOY (to change) · ★
- **Decision.** No `src/` change. A stranger can lock a token that reverts on transfer out for any beneficiary
  (R-VV-2), and `releaseMany(locksOf(beneficiary))` then reverts for that beneficiary; `release(id)` per lock still
  pays, and no locked wei is at risk.
- **Reason.** The vault is permissionless by design (DR-C-78: anyone may lock and release); consumers (site, keeper)
  release lock by lock, or batch only locks they recognise, and show only Portal-deposited locks (the launch
  transaction's `Locked` with depositor = the Portal) as dev locks.
- **Alternatives.** A per-id `try this.releaseOne(id)` in `releaseMany` (bytes and complexity; a redeploy).
- **Recorded.** `docs/portal9/audit/round2/CONTRACTS_TOOLING_FINDINGS.md` R2-C-1 (Accepted); spec v2.30 §6.13 R-VV-6 note (audit round 2); `AUDIT_CHANGELOG.md` R2-C-1;
  tested as accepted by `ArgusV6VestingVaultAdversarialInvariantTest` (a frozen token's payable lock reverts the batch).

#### DR-C-92 · R2-C-4: a lock naming a launch's creator can be forged; the per-beneficiary index can be spammed (Info)
**M** (2026-10-13, audit round 2 triage: accepted Info) · REDEPLOY (to change)
- **Decision.** No change. `Locked.depositor` is the only field that marks the Portal's dev lock, and it is not
  stored in `Lock`; `locksOf` pagination keeps spam harmless on chain (R-VV-9). The site and keeper key the dev-lock
  badge on the launch transaction's `Locked` with depositor = the Portal (E13), never on `locksOf(creator)`; the
  deploy tooling does the same since R2-T-1 / R2-T-2 (DR-D-32).
- **Recorded.** `docs/portal9/audit/round2/CONTRACTS_TOOLING_FINDINGS.md` R2-C-4 (Accepted); `AUDIT_CHANGELOG.md` R2-C-4.

#### DR-C-93 · R2-C-5: `correctDexFactoryKind`'s premise holds for single-shape factories only (Info)
**M** (2026-10-13, audit round 2 triage: accepted Info) · REDEPLOY (the NatSpec)
- **Decision.** No change (the NatSpec is `src/`, frozen for the audited line). `IArgusV6LineControl.sol:69-73` says a
  wrong kind "makes every `markPool` through it revert"; that holds for a factory implementing one lookup shape. A
  factory answering two shapes (`getPair` and `getPool`) could have marked pools under the wrong kind. The Safe can
  already add any factory, so this grants no new power.
- **Recorded.** `docs/portal9/audit/round2/CONTRACTS_TOOLING_FINDINGS.md` R2-C-5 (Accepted); `AUDIT_CHANGELOG.md` R2-C-5.

#### DR-C-94 · R2-C-2: the bond-read reserve 204,000; I-16 covers single-hop and two-hop routes; 3+ hops accepted
**M** (2026-10-13, final: option A; was OPEN) · REDEPLOY · ★
- **Measured (2026-10-13, audit round 2).** The C10 method (`BondLatchGasSweep._tailAt`: a REAL read, the registry
  handing back reserve + keep, the hook's reserve patched to 60,000 for the measurement) on two-hop Universal Router
  routes through the Portal 9 pool and Arc's USDC/EURC v4 pool (fee 500, spacing 10), both token orderings, gas limits
  450k–1.2M, on the pinned fork (23,926,200). **Worst: 169,752** (the Portal 9 pool FIRST: a sell token → EURC → USDC,
  token = currency1, at 450k; 169,423 with token = currency0). The Portal 9 pool LAST (a buy USDC → EURC → token):
  worst 146,644. The single-hop worst (C10) is 155,214. 187,000 covered 169,752 by 10.2%, below the 20% rule.
- **Decision.** M, 2026-10-13 (final): option A. `ArgusV6TaxHook.BOND_READ_RESERVE` 187,000 → **204,000** (`b41aa913`;
  169,752 × 1.2 = 203,703, rounded up to the thousand). The I-16 guarantee (the reserve covers the tail after the hook
  by ≥ 20%) covers **single-hop and two-hop** Universal Router routes through a Portal 9 pool, the Portal 9 pool first
  or last, both token orderings. **Three or more hops are NOT guaranteed:** an accepted limit (such a swap can revert
  when the registry uses its whole stipend; no loss of funds).
- **Measured at 204,000 (session (ah)).** Two-hop regression tests `BondReadMultiHop` (`7aad7604`; the margin read from
  the contract): worst 169,752, margin 20.17%; Portal 9 pool last 146,644 (39.1%). C10's 24 layouts × both orderings
  re-run: 155,214, unchanged (31.4%). **Three-hop** (token → EURC → USDC → ARGUS on Arc's USDC/ARGUS v4 pool, fee 9,850,
  spacing 99; the Portal 9 pool first, token = currency1; logged, not asserted): worst **223,732** at 500k (no measurable
  read at 450k), 19,732 above the reserve. Read threshold (2,500 grid) ~542,500 buy and sell (was ~525,000); headroom
  `BOND_READ_GAS + BOND_READ_RESERVE` = **804,000** (was 787,000). Mutants `bondreserve` BR1 (187,000) and BR2 (203,000)
  each killed alone.
- **Consequences.** A REDEPLOY: the hook's and HookFactory's bytecode change (runtime sizes unchanged), so the hook init
  code hash, hook salts, `.anvil` predictions, bundles and anchors were regenerated (session (ah)). The site's
  `PORTAL9_BOND_READ_HEADROOM` becomes 804,000 and the keeper / site-spec texts follow (a later window; the hits are
  listed in session log (ah)).
- **Alternatives.** Keep 187,000 and narrow I-16 to single-hop and Portal-9-last routes (option B, not chosen).
- **Recorded.** `docs/portal9/audit/round2/CONTRACTS_TOOLING_FINDINGS.md` R2-C-2; spec v2.30 §0.22 A / D (C10), I-16,
  R-MCAP-7, §15; `AUDIT_CHANGELOG.md` R2-C-2; the measurement patch `docs/portal9/audit/round2/R2-C-2_multihop_tail_measurement.patch`
  (now the committed `BondReadMultiHop`); session logs (ag), (ah); DR-C-90.
- **Stale-text note (2026-10-13, re-audit RA-C-1, session (ai)).** The Zap's sells are NOT covered at 204,000. They were
  measured with every other first-party path, and the ruled extension computed 1,010,000 and STOPPED. DR-C-95 is OPEN;
  204,000 stands meanwhile. **Update (2026-10-14, session (aj)):** DR-C-95 decided (M, 2026-10-13, option D): 204,000
  stays; this entry's coverage (one and two hops) is the guarantee; every Zap sell is an accepted limit.

#### DR-C-95 · RA-C-1: the reserve stays 204,000 (option D): UR one and two hops guaranteed; 3+ hops and every Zap sell accepted; every Zap call ≥ 2,300,000 gas
**M** (2026-10-13, final: option D; Zap buys and RA-T-4 2026-10-14, final; was OPEN) · REDEPLOY (to change; nothing changed) · ★
- **Decision (M, 2026-10-13, final: option D).** `ArgusV6TaxHook.BOND_READ_RESERVE` **stays 204,000** (no `src/`
  change; DR-C-94 stands).
  - **Guaranteed by ≥ 20% (I-16):** Universal Router routes of one and two hops through a Portal 9 pool.
  - **Accepted limits** (that swap may revert when the price registry uses its whole stipend; never a loss of funds):
    Universal Router routes of three or more hops, and every Zap sell.
  - **Site rule:** every Zap call is sent with a gas limit of at least **2,300,000**; Universal Router routes through a
    Portal 9 pool use at most two hops (site spec §0, §1.7; DR-S-33).
- **Zap buys (M, 2026-10-14, final).** The measured need, 198,995 (three legs), is covered at 204,000 but **without**
  the 20% margin (204,000 / 198,995 = 1.025): recorded as a **thin-margin case**. The site's 2,300,000 floor applies to
  every Zap call, buys included (site spec `7c226ee8`).
- **RA-T-4 (M, 2026-10-14, final): closed by the measurement below.** The two-hop route needs **160,038** by the
  direct (completion) method, a **27%** margin at 204,000 (204,000 / 160,038 = 1.275).
- **Why option D.** Covering every Zap sell by the 20% rule computes 1,010,000, above M's own 350,000 stop (below).
  The Zap's sells are made safe off chain, by the gas floor, instead.
- **Options (recorded, session log (ai) "For M"):** (a) a reserve above 350,000 (1,010,000); (b) cover UR routes up
  to three hops plus the Zap's constituent sells and buys (284,000) and accept the Zap's sells with legs; (c) a design
  change beyond the constant; **D (chosen)**: keep 204,000, accept the Zap's sells and 3+ hop routes, and floor the gas
  of every Zap call on the site.

- **M's ruling (2026-10-13, option A) and its stop conditions.**
  - The ruling: `BOND_READ_RESERVE` = ceil(worst tail × 1.2), rounded up to the next 1,000, covering every first-party
    swap path and Universal Router routes up to three hops; four or more hops are an accepted limit.
  - Stop if the value is above 350,000, if a keeper send at its real gas limit would no longer read, or if a first-party
    path would fail at a limit someone would send.
- **Measured (session (ai), 2026-10-13; pinned fork 23,926,200).** Record: `docs/portal9/audit/round2/
  RA-C-1_first_party_tail_measurement.md`; tests: `RA-C-1_first_party_tail_measurement.patch` (measure-only, not in
  the tree).
  - Which paths read: only public-class swaps (the Zap, Universal Router routes). The Portal's seed and opening buy, the
    executor, the escrow and the FeeRouter never read.
  - Method: per gas limit, the smallest reserve at which the call completes while the registry uses everything it is
    given, both when the read fails (out of gas, so EIP-2929 warm-ups roll back) and behind a real read. The committed
    keep-bisection under-measures the Zap: the failed read leaves the legs cold, and the capped stipend leaves the hook
    holding more than the reserve.
  - **Worst: 841,554**, the Zap's sell paying USDC through three real Arc legs [EURC, WETH, ARGUS], the read failing, at
    1,250,000 (wallet estimate 1,245,155).
  - The other paths: 1-leg Zap sell 442,841; the Zap's sell delivering the constituents 236,029; 3-leg Zap buy 198,995;
    UR three hops 213,906; two hops 160,038; one hop 147,052; basket routes 129,257.
- **Computed value: 1,010,000.** Stop 1 holds, so there is no `src/` change: `BOND_READ_RESERVE` stays 204,000 (DR-C-94).
- **The other stop conditions do not hold at 1,010,000.**
  - Keeper `86d03f21`'s sends at `KEEPER_MAX_GAS` 3,000,000: the cranks complete and never read; `refreshBond` passes
    the full 600,000 stipend and reads.
  - The worst Zap sell completes at all 71 limits from its estimate to 3M against a burning registry. At 204,000 it
    fails at 40 of them.
  - Launches (opening buy, with and without the dev lock) complete at 1.0–2.5 × their estimate and never read.
- **What M had to decide (session (ai), before the ruling):**
  - (a) accept a value above 350,000 (the read threshold and the site's headroom rise to ~1.4M / 1.61M);
  - (b) cover UR routes up to three hops plus the Zap's constituent sells and buys (236,029 → 284,000), and accept the
    Zap's sells with legs as a limit with their own site headroom;
  - (c) a design change beyond the constant.
- **Recorded.** `docs/portal9/audit/round2/REAUDIT_CONTRACTS_TOOLING.md` RA-C-1 and RA-T-4 (Disposition); `8de7c67a`;
  `AUDIT_CHANGELOG.md` RA-C-1, RA-T-4; spec v2.30 §0.22 D (C10), I-16, §15; M's rulings of 2026-10-14 (session log
  (aj)); the site's side: DR-S-33.

#### DR-C-96 · I8: `correctDexFactoryKind` is option E; "unused" is not checked on chain (accepted)
**M (2026-10-08, I8; recorded 2026-10-16, AF-74)** · CODE (none: as built)
- **Decision.** `LineControl.correctDexFactoryKind(factory, newKind)` (Safe-only, an added factory only, a different kind only, once per factory) is the I8 hardening of record, option E. The ruling's "only while unused" is **not** checked on chain: a factory whose stored kind is wrong makes every `markPool` through it revert, so it cannot have been used. Accepted.
- **Recorded.** M's I8 ruling of 2026-10-08 (`R2 J1`, `audit/P9_AUDIT_FINAL_CHANGES.md` §3.1); spec v2.29 §0.21 item 1e, v2.31 §0.23 AF-74; `DELTA_D1.md` row 5; tests `test_DeltaD1_I8d_*` (now citing R-LC-3, AF-44). `audit/P9_AUDIT_FINAL_CHANGES.md`; session (al), 2026-10-16, `portal9/audit-final-1`.
- **Reason.** The stored kind fixes the factory lookup; a usage flag would add state and a Token / TokenFactory change for a case that cannot arise.

#### DR-C-97 · RA-C-1 restated: a Zap sell can revert in a gas band, even with a working registry (accepted)
**M✓B (CONFIRMED 2026-10-16, AF-60)** · DOC
- **Decision.** Accept, as ruled in DR-C-95; spec v2.31 §15 and I-16 state the real condition: a Zap sell on a refresh-due launch can revert when its gas limit lies within about one bond read's cost below its full cost, even with a working registry, not only when the registry uses its whole stipend.
- **Recorded.** `R2 J8`; `audit/P9_AUDIT_FINAL_CHANGES.md` §4.6; spec v2.31 I-16, §15; audit package §11. `audit/P9_AUDIT_FINAL_CHANGES.md`; session (al), 2026-10-16, `portal9/audit-final-1`.
- **Reason.** The site's 2,300,000-gas floor covers every first-party Zap call; `R2`'s `Review2ZapSellBand` did not reproduce the band with a working registry over 241 limits. The text, not the risk, was wrong. No funds are ever lost.

#### DR-C-98 · `wire`'s vault slot is not checked against the PoolManager, PositionManager, FeeRouter or Portal: enforced off chain
**M✓B (CONFIRMED 2026-10-16, AF-61)** · SCRIPT
- **Decision.** Accept on chain (no `src/` change); stage B (`DeployPortal9Portal._beforeBroadcast`, `_requireVaultDistinct`) and the pre-wire check (`CheckPortal9PreWire._runPreWire`) refuse a vault at any of the four (`test/deploy/StageBPreWireGates.t.sol::test_AF_61_*`).
- **Recorded.** `R2 J8` (`src/libraries/ArgusV6LaunchMath.sol:325-343`); `eab9113d`. `audit/P9_AUDIT_FINAL_CHANGES.md`; session (al), 2026-10-16, `portal9/audit-final-1`.
- **Reason.** A match makes every launch fail and needs a redeploy. The vault is a stage-A CREATE2 contract at a predicted address, so a collision can only come from a wrong config, which the gates refuse before `wire`.

#### DR-C-99 · A double-entry-point token's locked balance is sweepable through its second address (accepted as Info)
**M✓B (CONFIRMED 2026-10-16, AF-62)** · DOC
- **Decision.** Accept as Info (Safe-gated, by the owner's rule); documented in the vault doc §5.2, spec v2.31 §15 and the site's "Lock tokens for any token" copy.
- **Recorded.** `R2 J8` (`src/ArgusV6VestingVault.sol:84`, `:183-189`); `16906f6b`. `audit/P9_AUDIT_FINAL_CHANGES.md`; session (al), 2026-10-16, `portal9/audit-final-1`.
- **Reason.** Only the Safe can sweep. Launch tokens are Portal 9 ERC-20s with one entry point; the case is third-party tokens locked through "Lock tokens".

#### DR-C-100 · Rebase and reflection yield on a locked token becomes sweepable surplus (accepted)
**M✓B (CONFIRMED 2026-10-16, AF-63)** · DOC
- **Decision.** Accept; documented in the vault doc's surplus list and §6, spec v2.31 §15 and the "Lock tokens" copy.
- **Recorded.** `R2 J8`; `16906f6b`. `audit/P9_AUDIT_FINAL_CHANGES.md`; session (al), 2026-10-16, `portal9/audit-final-1`.
- **Reason.** The same reach as DR-C-99: third-party tokens only, and only the Safe can move it.

### Audit round 3 (`R3`; session (am), spec v2.32 §0.24)

#### DR-C-101 · J10 (DL25): the opening buy may cross the bond
**M (RULED 2026-10-17, J10; R3 recommendations confirmed 2026-10-19; AF-100)** · REDEPLOY · ★
- **Decision.** `_buys` (§5 step 12) no longer refuses an opening buy that leaves the pool tick at or past the bond
  (`BundleCrossedTheBond` and its `getSlot0` read deleted); `minTokensOut` (`Slippage`) stays, and the opening buy stays
  OPENING (taxed, surcharge-exempt). R-POR-5's first sentence and AR-3 are struck. **The latch follows R-HOOK-7 as
  written** (the dev team, 2026-10-19), measured: the launch never latches; a public swap later in the launch block
  does not either (the block opened at the start tick); the next block's first public-class swap latches.
- **Recorded.** `R3` J10; `audit/P9_AUDIT_FINAL_CHANGES.md` §4.10; spec v2.32 §0.24; session (am), 2026-10-19, `portal9/audit-final-1`; `test/p1d/ArgusV6Portal.t.sol` (`test_R_POR_5_R_MCAP_6_openingBuyMayCrossTheBond`,
  `test_J10_openingBuyPastTheBondLatchesOnTheNextBlocksFirstPublicSwap`, `test_R_POR_5_devLockOpeningBuyPastTheBond`).
- **Reason.** The bond check refused a creator's own large opening buy for no protection anyone needed: the bond is a
  badge, and the buyer is protected by `minTokensOut`.

#### DR-C-102 · J11 (DL26): a contract launcher names its creator of record
**M (RULED 2026-10-17, J11; SPLIT and IDENTITY 2026-10-19; AF-101) · the dev team (the address key, 2026-10-19;
AF-120; M may veto)** · REDEPLOY · ★
- **Decision.** On plain `launch`, a contract launcher (`msg.sender.code.length != 0 || msg.sender != tx.origin`, a
  constructor call included) of a WALLET launch makes `payout.wallet` the creator of record ~~and the key of the
  predicted token, escrow, locker and hook~~; a zero wallet or a SPLIT launch reverts `ContractLauncherWithoutWallet()` before
  anything moves; an IDENTITY launch (the directed-launch rule) keeps the launcher. The payer stays `msg.sender`. EOA
  launchers and `launchWithPermit` (the signer) are unchanged. ~~`tools/mine-hook-salt` resolves the creator the same
  way.~~ **Two roles (AF-120, run A5b):** the **address key** (`_predict`, the factories' deploy and predict calls,
  the hook's init code; the views' first argument, `launcher`) is always the caller of `launch`, or the permit signer;
  the **creator of record** (`CreatorRegistry.bind`, `Launched.creator`, every creator-keyed read) is as above. For an
  EOA and on `launchWithPermit` the two are the same address, as before. `tools/mine-hook-salt` takes `--launcher`.
- **Recorded.** `R3` J11; `audit/P9_AUDIT_FINAL_CHANGES.md` §4.10; spec v2.32 §0.24; session (am), 2026-10-19, `portal9/audit-final-1`; `test/integration/ArgusV6Integration.t.sol` (`test_AF101_…`, four tests: the registry's
  creator of record, the launcher's claim not counted, a CTO approved past the launcher's daily claims); AF-120:
  session (am-1), run A5b, `test_AF120_…` (four tests: a hijack of an EOA's and of a contract's launch lands elsewhere
  and the victim's launch then succeeds; a migrator's addresses keyed on it with W the creator of record; EOA and
  permit addresses by the R-FAC-2 formula), mutant P21f.
- **Reason.** A contract launcher (a launchpad, a factory, a smart wallet driven by someone else) became the creator
  of record and could keep a launch CTO-proof, or be an inert one, while the person behind the launch had no claim.
  ~~**Risk noted (run A5):** the creator is no longer always the caller, so a third party can launch from a contract with
  someone's wallet as payout and the same salts, taking that wallet's predicted addresses (it pays the launch, and the
  wallet is the payee); see the session (am) record.~~ **Closed by AF-120:** that address hijack (an EOA's addresses
  too, with the attacker's taxes, snipe list and opening buy, the victim's launch then reverting `TokenSaltUsed`) is
  gone: naming a wallet makes it the creator of record, never the owner of its addresses. **Still open after AF-120
  (run A5b's finding 1), closed by DR-C-106 (AF-121):** the creator of record can name anyone, so `Launched.creator`
  and the registry could make a launch look like a victim's; `Launched` now also names the launcher.

#### DR-C-103 · A rejected takeover application's fee goes to the router
**M (RULED 2026-10-18; AF-102)** · REDEPLOY · ★
- **Decision.** `reject` and `rejectAll` refund the deposit and credit the fee to `routerFeesOwed` (paid by
  `withdrawRouterFees`); `expire` and `cancelAll` refund both; `approve` is unchanged. R-CTO-5: "the deposit, plus the
  fee unless the application was rejected".
- **Recorded.** `R3`; `audit/P9_AUDIT_FINAL_CHANGES.md` §4.10; spec v2.32 §0.24; session (am), 2026-10-19, `portal9/audit-final-1`; the desk's unit, integration and invariant tests (`invariant_R_CTO_5_routerOwedApprovedAndRejectedFees`).
- **Reason.** Contest griefing (§15) was free but for a locked deposit: a griefer now pays 250 USDC per round.

#### DR-C-104 · Dust sells in second 0 (accepted)
**M (RULED 2026-10-18: accepted; AF-104)** · DOC
- **Decision.** No code change. The tax rounds up and the surcharge rounds down, so a sell in the surcharge window
  whose gross quote is under 100 base units can pay more than 9,900 bps of its gross, up to all of it; a sell whose
  rounded-up tax would take its whole gross reverts. Recorded in R-HOOK-5.
- **Recorded.** `R3` (`ArgusV6FeeMath.sol:39`, `ArgusV6TaxHook.sol:607-611`); `audit/P9_AUDIT_FINAL_CHANGES.md` §4.10; spec v2.32 §0.24; session (am), 2026-10-19, `portal9/audit-final-1`; `test_R_HOOK_5_dustSellInSecondZero`.
- **Reason.** Dust only: the seller of under 100 base units loses at most those units.

#### DR-C-105 · The Zap: the amount error, and the whitelist policy
**M (RULED 2026-10-18; AF-103, AF-105)** · REDEPLOY (the error) / SAFE (the policy)
- **Decision.** A launch-leg amount above int256's maximum reverts `SafeCastOverflowedUintToInt`, not `ZeroAmount`.
  A whitelisted pool is paid whatever its callback asks, so it can take up to the call's slack (the header said only
  a leg's `minOut` could fail); **the Safe whitelists standard Uniswap v3 and Aero Lite pools only**, each confirmed
  against its factory (runbook, spec §7).
- **Recorded.** `R3` (`src/ArgusV6Zap.sol:181`); `audit/P9_AUDIT_FINAL_CHANGES.md` §4.10; spec v2.32 §0.24; session (am), 2026-10-19, `portal9/audit-final-1`; `test_AF103_launchLegAboveInt256MaxIsSafeCastError`.
- **Reason.** A correct error, and a whitelist rule that matches what a whitelisted pool can do.

#### DR-C-106 · `Launched` names the launcher
**M (RULED 2026-10-19, run A5b's finding 1; AF-121)** · REDEPLOY · ★
- **Decision.** `Launched` ends with `address launcher`: the address key (`Ctx.launcher`), `msg.sender` on `launch`,
  the signer on `launchWithPermit`. Unindexed (`token`, `creator`, `quote` already take the three indexed slots);
  every earlier field keeps its order and data offset. `creator` stays the creator of record (R-CR-1b). New topic0
  `0x9ad211c1348d630e40d203775284d9a4f7fb8a8fd5afc7395c3525bbcd210c73` (was `0xbeab4017…dc24a4c`); 20 data words.
  Off-chain: "launched by" reads `launcher`; `creator` is the creator of record only. With it, AF-122: the types'
  stale `keccak(portal, creator, tokenSalt)` comments name the launcher (they move every importing contract's
  metadata, applied now since nothing is deployed).
- **Recorded.** Run A5b's finding 1; M's ruling, 2026-10-19; `audit/P9_AUDIT_FINAL_CHANGES.md` §4.10 (AF-121, AF-122);
  spec v2.32 §0.24, §5 step 13, R-POR-9, R-CR-1b; session (am-2), run A5c, `portal9/audit-final-1`;
  `test/integration/ArgusV6Integration.t.sol` (`test_AF121_…`: the topic0, an EOA launch, a contract's WALLET launch, a
  permit launch, an impersonation launch), mutant P21g; `tools/portal9-eventscan` (a canary naming the Safe as
  creator that the Safe did not launch is reported), `tools/deploy-config/launch_verify.py`.
- **Alternatives.** Leave `Launched` as it was and let indexers read the transaction's sender (wrong for a contract
  launcher driven by an EOA, and for a relayed permit launch); index `launcher` (no free slot: it would drop `quote`'s
  index); a separate event (one more log per launch, and two events to join).
- **Reason.** Since AF-101 / AF-120 a contract can launch naming any address as creator of record (a victim, a famous
  address), and `Launched.creator` and the registry then name that address; no event said who actually launched.
- **Risk accepted.** `creator` alone still names whoever the launcher chose; indexers and the site must show
  `launcher` for "launched by".

#### DR-C-107 · WETH is not admitted at deploy; the Safe admits it later (I2 reversed for WETH only)
**M (RULED 2026-10-25, run A12; run A11's readings)** · CFG (before deploy) / SAFE (`admitQuote` + `setPricePools`, after; runbook §6.4) · ★
- **Decision.** WETH stays a known quote in the deploy config (`quotes.WETH`, its one route pool measured) with
  `admitAtDeploy` false and a `notAdmittedReason`; bundle 1 sends no `admitQuote` or `setPricePools` for it, and there
  is no WETH canary. Six quotes are admitted at deploy, eight canaries launch. **The Safe admits WETH later** when a
  read-only re-measure shows its pool passes R-QR-4 with at least 1.5x headroom: one Safe batch, `admitQuote(WETH, …)`
  then `setPricePools(WETH, …)`, built from the re-measured temp config by `tools/deploy-config/price_pools.py bundle
  --quote WETH --admit`, verified by `verify_batch.py` (kind "price pools"), then a post-execution check (runbook §6.4).
  Reverses Tooling D1 I2's "all seven at deploy" for WETH only; XAUM and GBPA stay admitted.
- **Reason.** Run A11 (read-only, head 27,832,504, 2026-10-25): WETH's only pool, the Aero Lite WETH/USDC pool
  `0x6F302dECb49fB30B2D2c609BDD16e04e7Dd096FC`, sat at 0.743x its committed liquidity floor, so `priceUsd(WETH)` was not
  ok (R-QR-3's floor pauses the quote), and no second WETH/USDC pool qualified on any venue (the factory enumeration).
  An admitted quote that cannot price would have refused the canary build (and, before run A12, lost every canary
  file: `CanaryPortal9.s.sol` wrote none). No basket uses WETH (the standard baskets are USDC/EURC and USDC/ARGUS).
- **Recorded.** `audit/P9_AUDIT_FINAL_CHANGES.md` §4.16 (AF-176, AF-177); `tools/deploy-config/measure.py`
  `NOT_AT_DEPLOY`; the committed configs (`quotes.WETH.admitAtDeploy` false, `notAdmittedReason`); the generated
  `script/Portal9ArcConstants.sol` (`Quote("WETH", …, false, false, 0, 0)`); `CheckPortal9` (the admitted count is the
  config's, never a constant); runbook header, §1 row 17 and "Price sources", §3 (bundle 1: 29 calls; the nonce plan
  from 12.3), §6.4; the deploy-scripts report §5.3; spec v2.32 R-QR-4's pool table (amended in place); DR-OPS-10 (dated
  note); `test_arc_constants.py`, `test_measure.py`, `ArgusV6DeployConfig.t.sol`, `ArgusV6DeployScripts.t.sol`.
- **Alternatives.** Admit WETH at deploy and let the quote pause itself under its floor (the canary build then fails,
  or, with the skip, launches no WETH canary; the first public WETH launch would wait on the pool anyway); lower WETH's
  floor (a measured value M approved, and the pool was below it: the floor is doing its job); find a second WETH/USDC
  pool (none qualifies, run A11).
- **Risk accepted.** None new: WETH launches wait for the admission; nothing on chain changes until the Safe acts.
- **How to change it.** Before the deploy: `measure.py` `NOT_AT_DEPLOY` and a re-measure (an audited path: a new
  `$AUDIT`). After it: runbook §6.4 (a Safe batch); the deploy-time config is history and is not rewritten.
- **Update (run A17, session (am-13), 2026-10-27): GBPA joins WETH, DR-C-109.** Five quotes at deploy, seven canaries;
  "XAUM and GBPA stay admitted" above holds for XAUM only. WETH's best pool is now on Aero's new factory `0x7F83…`
  (run A16b), so its admission also waits for that venue's approval (run A18; runbook §6.4).

#### DR-C-108 · EURC prices from two TWAP pools, band 25 bps (PRICE-1 reversed for EURC only)
**M (RULED 2026-10-25, run A12; run A11's readings)** · CFG (before deploy) / SAFE (`setPricePools`, after; runbook §6.5) · ★
- **Decision.** EURC's route is the Aero Lite EURC/USDC pool `0xbe080aC37ad1305DFCc9521F5e6F68CFDc41B7fa` (primary)
  **and** the Uniswap v3 fee-500 EURC/USDC pool `0x6fd5F2fb831940DcD61A98c5B3aCB7D8C6f3bFc1` (`UNI_V3_FACTORY.getPool(EURC,
  USDC, 500)`), `maxDeviationBps` 25 (R-QR-3's two-TWAP mean, within 0.25%). ARGUS stays TWAP-only (one pool, band 0).
  The rule "never a v4 route next to two TWAPs" (DR-C-60) is unchanged. The line still has 7 price pools at deploy (EURC
  2, cirBTC 2, ARGUS, XAUM, GBPA 1 each; WETH's one pool configured, not set: DR-C-107).
- **Reason.** Run A11: EURC's Aero pool sat at 1.146x its floor (DR-C-60 recorded 1.32x at the pin: thin and falling);
  the v3 fee-500 pool had $76k balances, passed admission, and agreed with the Aero pool within 9 bps at most over 7
  days. The v3 pool existed at the pin block 23,926,200 with cardinality 1,000 and a 999 s window ceiling, so the
  committed config carries both pools measured at the pin, re-approved by M (AF-91's bands: a new value is accepted
  explicitly). A second TWAP halves the single-source risk DR-C-60 recorded (spec v2.31 §15) and lets the quote keep
  pricing when one pool pauses under its floor only if both agree; it is not a v4 cross-check.
- **Recorded.** `audit/P9_AUDIT_FINAL_CHANGES.md` §4.16 (AF-178); `measure.py` `ROUTES["EURC"]`; the committed configs
  (`quotes.EURC.pricePools` two entries, `maxDeviationBps` 25); the generated `script/Portal9ArcConstants.sol`
  (`pricePools()`, `Quote("EURC", …, 25)`); runbook §1 "Price sources", §3 bundle 1; the deploy-scripts report §5.3;
  spec v2.32 R-QR-4's pool table (amended in place); `test_arc_constants.py`, `test_measure.py`,
  `ArgusV6DeployConfig.t.sol`; the `.anvil` set regenerated with EURC on two pools.
- **Alternatives.** Keep EURC TWAP-only and admit it later like WETH (its pool still priced: 1.146x); replace the Aero
  pool with the v3 pool (the Aero pool is the deeper, longer-lived one, and the Zap whitelist's EURC pool); a v4
  cross-check beside the Aero pool (PRICE-1's exposure).
- **Risk accepted.** A 25 bps band between two thin pools can refuse an EURC launch during a divergence (the two agreed
  within 9 bps over 7 days); the keeper's DR-K-20 guard still watches the primary against a second venue.
- **How to change it.** Before the deploy: `measure.py` `ROUTES` and a re-measure (a new `$AUDIT`). After it: runbook
  §6.5 (a Safe `setPricePools` batch built by `price_pools.py`, verified by `verify_batch.py`; the tooling follows in a
  PR).
- **Superseded (run A17, session (am-13), 2026-10-27; M's ruling of 2026-10-27): DR-C-109.** EURC prices from the
  Uniswap v3 fee-500 pool alone, band 0; the Aero Lite pool is no longer a route pool. The text above is history.

#### DR-C-109 · GBPA is not admitted at deploy, and EURC prices from its Uniswap v3 pool alone (after Aero's full launch)
**M (RULED 2026-10-27, run A17; runs A16 / A16b's readings)** · CFG (before deploy) / SAFE (`admitQuote` + `setPricePools`, `setPricePools`, `setPriceVenue` after; runbook §6.4, §6.5) · ★
- **Decision.** (1) **GBPA out at deploy**, in DR-C-107's shape: `quotes.GBPA` stays a known quote (its Aero Lite pool
  measured) with `admitAtDeploy` false and a `notAdmittedReason`; bundle 1 sends no call for it and there is no GBPA
  canary; the Safe admits it later (runbook §6.4). GBPA has no basket. (2) **EURC on v3 alone:** EURC's route is the
  Uniswap v3 fee-500 EURC/USDC pool `0x6fd5F2fb831940DcD61A98c5B3aCB7D8C6f3bFc1` only, `maxDeviationBps` 0; the Aero
  Lite pool `0xbe080aC37ad1305DFCc9521F5e6F68CFDc41B7fa` is no longer a route pool (DR-C-108 superseded). EURC is a
  one-pool quote, covered by the keeper's TWAP guard (DR-K-20; it picks its own second venue for a one-pool quote since
  keeper run B14). Five quotes at deploy (USDC, EURC, cirBTC, XAUM, ARGUS), two baskets, seven canaries, bundle 1 27
  calls; the line has **5 price pools** at deploy (cirBTC 2, EURC, XAUM, ARGUS 1 each). Also ruled the same day:
  cirBTC unchanged (its primary is its v3 pool); ARGUS's price-driven values accepted by M on deploy day; v4 stays out
  of every route (PRICE-1, DR-C-60); Aero's new CL factory `0x7F83235643181E440433400a027618Cd50879751` is approved
  later, by a Safe batch after deploy, with its tooling built in run A18 before the external audit; nothing in run A17
  approves it or adds a pool on it.
- **Reason.** Aero fully launched on Arc on 2026-10-21 with a new CL factory (Slipstream v1.1.0; approved in Aero's V3
  FactoryRegistry `0xCe44907DC45D3BFa3f5f6035B0e6E8B22D780A42` beside Aero Lite, the same 3-of-7 Safe owner and voter;
  `clFactory` in dromos-labs/metadex-slipstream-public `deployment-addresses/cl-arc.json`), and LPs are leaving Aero Lite.
  Run A16b (read-only, head 28,070,266, 2026-10-27): GBPA's route pool held about $17 (0.000263x its floor), so
  `priceUsd(GBPA)` is not ok; its new pool on `0x7F83` (about $161k) is one manager-run position re-minted every few
  blocks with only dust before block 27,957,486 (harmonic liquidity 0.107x the floor over 840 s, 0.0017x over 86,400 s;
  a 7-day median not meaningful before about 2026-11-02). EURC's primary, the Aero Lite pool, was at 0.044x its floor
  ($29k) while the v3 pool held 17.4x ($97k): the registry still priced EURC (it skips a pool under its floor), but its
  bond refresh reads `pricePools[0]` only (`ArgusV6QuoteRegistry._refreshBond`), so EURC's bond refresh and
  bUSDC-EURC's basket bond failed.
- **Recorded.** `audit/P9_AUDIT_FINAL_CHANGES.md` §4.20 (AF-249, AF-250); `measure.py` `NOT_AT_DEPLOY["GBPA"]`,
  `ROUTES["EURC"]`; both committed configs re-measured at the pin (EURC: price 1.1258002, `minCrankRaw` 888258, window
  960 s, floor 517,077,775,894; bUSDC-EURC 444129; the Zap whitelist's EURC pool is now the v3 pool, the constituent's
  primary); the generated `script/Portal9ArcConstants.sol`; runbook header, §1 "Price sources", §3, §6.4, §6.5; the
  deploy-scripts report; spec v2.32 R-QR-4's table and §10 step 4 (amended in place); the hand-off documents.
- **Alternatives.** Keep the two-pool EURC route and re-order it (v3 primary, Aero second): the Aero pool is draining
  and under R-QR-4's $30,000, so it would soon add nothing but a band refusal; add the `0x7F83` pools now (not an
  approved venue; no tooling until A18; GBPA's pool has no usable history); admit GBPA and let it pause (the canary build
  refuses an unpriced quote).
- **Risk accepted.** EURC is single-source at deploy (as in PRICE-1, DR-C-60): a manipulated v3 TWAP sets start caps
  and bond levels for EURC launches; the keeper's TWAP guard is the off-chain watch. At the pin the v3 pool was the
  thinner (moving it 5% over its 960 s window cost about $1,129 at the 7-day minimum; flagged), at run A16b's head it is
  the deeper.
- **How to change it.** Before the deploy: `measure.py` and a re-measure (an audited path: a new `$AUDIT`). After it:
  runbook §6.4 (GBPA's admission) and §6.5 (EURC's pools), each a Safe batch built by `price_pools.py` and verified by
  `verify_batch.py`; a pool on `0x7F83` needs the venue approved first (run A18).

#### DR-C-110 · M's concentration rule for every post-deploy route change (advisory columns, no tool change)
**M (RULED 2026-10-27, run A19; run A18's columns, AF-286)** · DOC (runbook §3.2, §6.4, §6.5, §6.7) / SAFE (every later `setPricePools` and admission) · ★
- **Decision.** For every route change after the deploy (an admission, a pool added, replaced or re-ordered), each pool
  of the proposed route must pass: **(a)** at least 7 days of history in the pool; **(b)** the 7-day minimum of the
  window's harmonic liquidity at least **0.25x** the proposed floor; **(c)** no single position above **80%** of the
  pool's in-range liquidity. A pool failing any of them is not proposed. **At the deploy**, a deploy route that fails
  one is shown to M, who decides: never a silent refusal. `measure.py`'s three columns from run A18 (`7d`, `hmin/fl`,
  `top pos`) **stay advisory**: they do not gate `eligible`, and no tool changes.
- **Reason.** Run A16b found GBPA's new pool to be one manager-run position burned and re-minted every few blocks: a
  pool that passes the floor rule (25% of the 7-day median, capped at the window's harmonic liquidity) while its
  liquidity is one LP's to withdraw. Run A18 built the three measures and found at its literal thresholds (b at 1.0x,
  c at 50%) that the committed EURC and XAUM deploy routes failed (b) at the pin, a transient drain and a floor equal to
  the harmonic liquidity; 0.25x keeps the protection against near-zero stretches without failing them. 80% flags the
  cycled single-position pattern (GBPA 0.95 to 0.998, EURC's `0x7F83` pool 0.92) and passes the healthy pools (0.0 to
  0.52).
- **What it says today** (run A18's head, 28,184,551): every deploy route passes; EURC's two-pool upgrade (runbook §6.5
  step 1) waits until its `0x7F83` pool has no LP over 80%; WETH's admission on `0xad5e…` passes (c) and needs (a) and
  (b) on the day; GBPA waits (runbook §6.4's table).
- **Update (run A23, 2026-11-02; DR-C-115).** For a **recorded route** (`V4_RECORDED_TWAP`) the rule reads: **(a)** 7 days of
  the recorder's own samples, not of the pool's history; **(b)** the 0.25x on the recorder's sampled harmonic liquidity;
  **(c)** the 80% with a Portal 9 launch's locker position exempt (the launch's own liquidity, burned, is not an LP who can
  leave). A Safe price route (`SAFE_SET_PRICE`) has no pool, so the rule does not apply to it. `measure.py
  --recorded-route` prints the three, with M's 0.25 and 80% as its pass and fail (run D3 T5, AF-315). The columns stay advisory
  and `eligible` is not gated, as above; a recorded route has no 7-day pass until its feed has run 7 days.
- **Recorded.** `audit/P9_AUDIT_FINAL_CHANGES.md` §4.22 (AF-314; AF-286 ruled); runbook §3.2, §6.4 (the rule and the
  table), §6.5 (step 2, "After §6.7"), §6.7 step 6.
- **Alternatives.** Gate `eligible` on the rule (an audited tool change, and at deploy a silent refusal M ruled out);
  run A18's defaults (1.0x, 50%), which fail two healthy deploy routes; no rule (GBPA's pattern admitted).
- **Risk accepted.** (c) is a lower bound (liquidity minted before the week is unattributed; NPM positions sharing a
  range merge), so it flags the cycled pattern and cannot prove a pool is not concentrated; the tool's own `A18` pass /
  fail column applies the stricter defaults until the next audited change puts M's thresholds in `measure.py` and its
  README (AF-315): operators read the values.
- **How to change it.** M's ruling; the thresholds in `measure.py` and README rule 7 by an audited change (a new `$AUDIT`).

#### DR-C-111 · Archery v3 is not approved as a price venue (and when M revisits it)
**M (DECIDED 2026-10-28, run A20; run A19's read-only check, AF-316…AF-325)** · DOC (runbook §6.7) / SAFE (no `setPriceVenue` for Archery) · ★
- **Decision.** Archery v3's CL factory `0xc481038c013fe96f38ce7a2dc417b2b1b78b16a4` is **not approved** as a price
  venue: no `KNOWN_VENUES` entry, no `setPriceVenue` batch, no Archery pool in any route, no keeper monitor-file entry.
  **WETH is admitted after the deploy on Aero's `0xad5e…` alone** (runbook §6.4; §6.5 "After §6.7" row 3, band 0).
- **Reason (M).** One EOA owns the factory and both fee-manager roles; Archery publishes no source and no audit, so its
  bytecode cannot be checked against source as Aero's was (run A18 item 5, AF-261); its oracle reaches only 659 s, so
  a 5% move over 600 s costs about $4.6k, under the $10,000 target (AF-322); its WETH positions' holders are unknown.
- **Revisit only if all of these hold:** (1) published source that matches the deployed bytecode (immutables masked);
  (2) the factory's owner and both fee roles moved to a multisig or a timelock; (3) the oracle cardinality raised so the
  window's 5%-move cost meets `TARGET_COST_USD` ($10,000); (4) M's concentration rule (DR-C-110) passing on the day.
  Then AF-324's list (an audited change: pins, `venues.py evidence`, a fork test, the bytecode check, the §6.7 batch, the
  keeper's entry) and M's decision.
- **Recorded.** `audit/P9_AUDIT_FINAL_CHANGES.md` §4.23 (AF-330; AF-322, AF-324 closed; AF-323 annotated); runbook §6.7
  ("The venues considered"); `POTATO_HANDOFF.md`, `handoff/PORTAL9_SCOPE_AND_HANDOFF.md`.
- **Alternatives.** Approve it as WETH's second pool, `[0xad5e… primary, Archery 0x072c…]` band 25 (run A19's
  candidate, AF-323): a second WETH source and a WETH guard (AF-312), against the trust and oracle reasons above.
- **Risk accepted.** WETH has one route pool after its admission (a one-pool quote, as XAUM, ARGUS and EURC at deploy):
  a drained `0xad5e…` stops WETH pricing until §6.5 replaces it; the keeper's guard for WETH falls to an unmeasured v4
  pool or none (AF-312).
- **How to change it.** M's decision, once the four conditions hold; then an audited run.

#### DR-C-112 · Aero's `0x7F83` into LineControl's DEX factories by one Safe transaction right after the unpause
**M (DECIDED 2026-10-28, run A20; run A19 item 4, AF-326; B15 found #2, AF-305)** · DOC (runbook §3 step 12.11a, §6; report §5.3 step 11a) / SAFE (one `addDexFactory`) · ★
- **Decision.** Aero's full-launch CL factory `0x7F83235643181E440433400a027618Cd50879751` goes into
  `LineControl.dexFactories` by **one** Safe transaction right after 12.11's unpause:
  `LineControl.addDexFactory(0x7F83…, 2)` (`2` = `VenueKind.CL_TICKSPACING`), made by hand in the Safe UI as step 9's
  `setSignerSet` is, at Safe tx nonce 13 (`unpause.nonceAfter`; `nonce()` 14 after). **Not in bundle 1**, so the
  deploy, the manifest and the nonce plan up to the unpause stay as they are (no audited path changes).
- **Reason.** Liquidity is moving from Aero Lite to `0x7F83` (runs A16, A16b); launch-token pools on it cannot be
  excluded from dividends until it is listed (`markPool` reads only this list, R-TOK-5). Run A20's reads: `markPool` is
  permissionless with no time bound, so a pool created on `0x7F83` before the listing can be marked once it is listed
  (the gap does not block marking); its dividends until the mark are forfeited to the router at the mark (AF-331).
- **Recorded.** `audit/P9_AUDIT_FINAL_CHANGES.md` §4.23 (AF-331…AF-336; AF-326, AF-305 DONE); runbook header, §3
  (12.11a; 12.12 and 12.13 at `nonce()` 14), §6 (the step, its six-point signer checklist, the gap, the keeper's
  entry), §6.2, §6.3 step 5, §6.7; `PORTAL9_DEPLOY_SCRIPTS_REPORT.md` §5.3 step 11a.
- **Alternatives.** List it in bundle 1 (an audited change to the config, the generated constants and the gate, a new
  `$AUDIT`); a new `verify_batch.py` kind after deploy (AF-326's other option; an audited tool change); leave it
  unlisted (launch-token pools on Aero's main venue stay eligible holders).
- **Risk accepted.** A hand-built Safe transaction (no tool re-derives it): the checklist (target, selector, both
  arguments decoded, the factory's code hash against `KNOWN_VENUES`, Aero's own listing) is the control. The listing
  cannot be removed (the kind can be corrected once). The event scan reports it as `EXTRA dexFactories` after the
  deploy (AF-333). An unmarked pool's dividends can be pushed into the pool by anyone before the mark (AF-334).
- **How to change it.** M's decision; moving it into bundle 1 is an audited run.
- **Run A21 (2026-10-30; Andrew's round 7, R2).** A seventh checklist point: the step's SafeTx hash, computed by the
  read-only `tools/portal9-deploy safe-tx-hash --step 12.11a` from the canary manifest's nonce and the Safe's live
  domain (checked against the Safe's own `getTransactionHash`), sent to every signer out of band; a signer signs only if
  the hardware wallet shows it (the same point for 12.11b, DR-C-113). Point 6 reads the manifest's
  `unpause.nonceAfter`, not 13. **12.11a stays by hand:** Andrew notes a verified batch kind (`verify_batch.py`
  re-deriving `addDexFactory`) can follow in a later audited run; not built now.

#### DR-C-115 · The v4 quote add-on: M3 and M1, enabled by the Safe only after 12.11b
**M (DECIDED 2026-11-01 and 2026-11-02; runs D1, D2, D2b, D3, keeper B18, site C9; recorded in run A23)** · DOC / SAFE / TOOL / KEEPER · ★
- **Decision.** Uniswap v4 tokens become quote assets through an add-on the Safe enables after deploy day, with no change to
  the line (`git diff 3fe7f7b7 HEAD -- contracts-portal9/src` is empty). Two models, both built; model M2 (recorded with no
  band) is not, and the reader enforces that:

  | | **M3** | **M1** |
  |---|---|---|
  | Price | A keeper-fed recorded v4 price, read as a mean over the route's window, accepted only inside a band the Safe sets | A USD price the Safe sets, with an expiry |
  | Kind (`setPriceReader`) | `V4_RECORDED_TWAP` | `SAFE_SET_PRICE` |
  | Venue (`setPriceVenue`), the route's `factory` | `ArgusV6V4PriceRecorder` | `ArgusV6SafePriceFeed` |
  | Reader | `ArgusV6V4RecordedTwapReader` | `ArgusV6SafePriceReader` |
  | For | Real assets on v4 pools with USDC; an Argus token only by the opt-in below | Argus tokens at launch; Portal 7/8 tokens always |

  A quote moves between the two with `setPricePools`; that changes `priceSourceHash` and existing launches keep trading.
- **Parameter defaults.** `minSpacing` 30 s, `maxAge` 150 s, `minSamples` 10, window 600 s (`addon_batch.py` `DEFAULT_*`); the
  keeper's `maxDevTicks` 20 (measured, keeper run B18). A config may choose others inside the contracts' bounds.
- **Band ceilings on `hi / lo` (M, 2026-11-02).** **4 on a hookless key, 2 on a hooked key**, run D3's 3 for hooked not taken
  (`addon_batch.py` `BAND_CEILING_*`; a wider band takes an edit, a diff and a new audit binding, no config can).
- **DR-C-110 as amended for recorded routes.** (a) 7 days of recorder samples; (b) on sampled liquidity; (c) exempting a Portal 9
  locker's position.
- **The keeper.** A **dedicated add-on keeper key, role `addon`** in `operations.json`: that lane only pokes and takes no crank
  work (keeper run B18's follow-ups; `handoff-check` warns on a crank wallet, and refuses a holder or the hub). **The feeding
  duty runs on the paid node,** not the official host.
- **Enabling only after 12.11b,** never on deploy day: deploy day and every nonce in the canary manifest are unchanged, and
  `verify_batch.py` refuses an add-on batch at a nonce inside the deploy's plan. Runbook §6.8.
- **Argus tokens use M1 at launch; M3 only opt-in per token, after the external auditor's view (AF-350).** A rule held by the
  signers and this register: the tools accept a Portal 9 launch's own TaxHook, as the contract does.
- **Portal 7/8 tokens are M1-only** (M, 2026-11-01): their hooks carry a return-delta flag, which `setNamedHook` refuses, and
  `addon_batch.py` refuses the two families by their bits.
- **Site O21: no native-USDC counter leg in the site's trade path for now;** the recorder's native-counter feeds stay supported
  as prices. **Site O23: no Zap sell for a basket with a v4-only constituent for now,** though `sell` with `outToken = 0` works on
  chain (site spec §2.6.5, §2.6.6, §6.2).
- **Reason.** DR-C-114: no `src/` change, so a v4-only asset can never price through the line's own kinds. The registry's venue
  kinds were left open for this (DR-C-06). A hooked pool's price is cheap to hold (design §5.2: doubling a launch token's price
  at the fork's depth costs about $243, for any window), so its band is the whole bound: M chose the tighter ceiling over uptime.
- **Recorded.** `addon/V4_QUOTE_READER_DESIGN.md`; `addon/ADDON_CONTRACTS.md` §1, §1a, §3, §9; `audit/P9_AUDIT_FINAL_CHANGES.md` §4.26;
  runbook §6.8; keeper `ca2af9d2:keeper/HANDOFF.md` "Run B18"; site `5f82d00a:docs/portal9/site/SITE_SPEC_FOR_POTATO.md` §2.6.
- **Alternatives.** M2, keeper-fed with no band (ruled out); a hook-free, Safe-only list (M1 alone: no live price for real assets);
  a new line (DR-C-114); run D3's hooked ceiling of 3 (more uptime, a 1.73x bound instead of 1.41x).
- **Risk accepted.** **The add-on is not yet externally audited** (AF-48's scope now includes it). A keeper outage stops a recorded
  quote's new launches within `maxAge`. At a ceiling of 2, measured launch-hook pools' weeks (6 of 19) do not fit, so such a token
  pauses or needs a band reset inside the week. A stored bond price outlives a refusal by about 10 minutes (`ADDON_CONTRACTS.md` §2.3).
- **How to change it.** The ceilings: an edit to `addon_batch.py` and a new audit binding. The defaults: the batch's config inside the
  bounds. M3 for an Argus token: after AF-350, the Safe's §6.8 sequence. Portal 7/8 on M3: the auditor's view, then a contract change.
  The site's O21 and O23: M, then the site.

#### DR-C-114 · No `src/` change before deploy; an asset whose only pool is a Uniswap v4 pool cannot be a quote at launch
**M (DECIDED 2026-10-30, run A21; Andrew's round 7, R5)** · SPEC / REDEPLOY (to lift) · ★
- **Decision.** No `src/` change before deploy. **At launch, an asset whose only pool is a Uniswap v4 pool cannot be a
  quote**, every Argus-launched token included (its pools carry Portal 9's hook): the registry refuses a current-price
  (v4) pool as the primary, `PrimaryMustBeTwap` (`contracts-portal9/src/ArgusV6QuoteRegistry.sol:356`), and any v4 pool
  with a hook, `V4PoolHasHook` (`:563`). The registry is immutable in `ArgusV6Portal` (`:105`; the brief's `:107`),
  `ArgusV6TaxHook` (`:118`) and `ArgusV6BasketFactory` (`factories/ArgusV6BasketFactory.sol:30`), so lifting it in `src`
  means a new line (a redeploy).
- **The post-launch path to evaluate (not designed; not part of this deploy).** A new, separately audited price reader
  registered with `setPriceReader` (`ArgusV6QuoteRegistry.sol:313`, Safe-only), plus a contract that records a v4
  pool's price history (the TaxHook keeps none). **Two things need the auditor's explicit view:** that path sidesteps
  the intent of the hooked-pool rule (`V4PoolHasHook`), and a token priced from its own Argus pool risks circular
  pricing (its launches' start caps and bond levels read a price its own trading sets).
- **Reason.** No `src/` change this close to deploy; the rule is the audited line's.
- **Recorded.** `audit/P9_AUDIT_FINAL_CHANGES.md` §4.24.
- **Risk accepted.** v4-only assets (every Argus token) cannot be launch quotes in v1.
- **How to change it.** A new reader and price-history contract, separately audited, then M's decision; or a new line.
- **Update (run A23, 2026-11-02; DR-C-115).** The limitation stands for the line: the registry still refuses a v4 pool as a
  primary and a hooked v4 pool, and `src/` is unchanged. **The add-on (DR-C-115) is how v4 quotes come in,** through the venue
  kinds the Safe can already register (DR-C-06), after 12.11b. "Not designed" above is overtaken: run D1 designed it, runs
  D2 / D2b / D3 built it, and the auditor's two questions are AF-350, extended.

#### DR-C-113 · Aero's `0x7F83` approved as a price venue on deploy day, step 12.11b
**M (DECIDED 2026-10-30, run A21; Andrew's round 7, R1)** · DOC (runbook §3 step 12.11b, §6, §6.7; report §5.3 step 11b) / SAFE (one `setPriceVenue`) / TOOL (the canary manifest's plan) · ★
- **Decision.** Runbook §6.7's procedure runs on deploy day as **step 12.11b**, right after 12.11a and before 12.12:
  `QuoteRegistry.setPriceVenue(0x7F83235643181E440433400a027618Cd50879751, bytes32("AERO_LITE_TWAP"), true)`, built by
  `venues.py bundle` and checked by `verify_batch.py`, at Safe tx nonce 14 (`nonce()` 15 after); 12.12 and 12.13 run at
  `nonce()` 15. **It approves the venue only: no route changes on deploy day** (EURC, cirBTC, WETH and GBPA stay on
  §6.5's gated sequence and M's concentration rule, DR-C-110). 12.11a and 12.11b are in the canary manifest's nonce plan
  (`dexFactory`, `priceVenue`), so every tool and check reads their nonces from it; nothing is hard-coded.
- **Reason.** Liquidity has moved to `0x7F83` (runs A16, A16b, A18); the keeper's `p9:deeper-pool-unapproved` alerts
  for EURC's and cirBTC's `0x7F83` pools stay open until the venue is approved, and every later route change on it
  needs the approval first. The approval itself moves no route, so M's concentration rule gates the route changes, not
  this step. The evidence (the pins, Aero's own listing, the bytecode check) is run A18's and is re-read on the day.
- **Recorded.** `audit/P9_AUDIT_FINAL_CHANGES.md` §4.24; runbook header, §3 (12.11b; 12.12 and 12.13 at `nonce()` 15),
  §6 (the step, its checklist, the keeper note), §6.2, §6.7 ("on deploy day as 12.11b");
  `PORTAL9_DEPLOY_SCRIPTS_REPORT.md` §5.3 step 11b; `tools/portal9-deploy` (the manifest's `dexFactory` and
  `priceVenue`); `verify_batch.py` (the venue batch verifies at the manifest's nonce only).
- **Alternatives.** Approve after the deploy on M's later decision (§6.7 as written in run A18); approve in bundle 1
  (refused by the tooling: a post-deploy venue is never in bundle 1, run A18 item 2).
- **Risk accepted.** One more Safe transaction between the unpause and the sell-back (no route moves, so no price
  changes); the keeper's alerts resolve on its own (no keeper change).
- **How to change it.** M's decision before the deploy (drop step 12.11b: the manifest's plan ends at 12.11a).

### Contracts: confirmations ledger

Rows where M confirmed the builder's as-built behaviour ("Confirmed", "Accepted as built"). For each: **who M✓B**,
**alternatives not recorded**, **reason: as built**, **risk: none stated**, **change REDEPLOY**, **review: no**
unless marked ★.

| L-ID | Q | Confirmed behaviour | Recorded |
|---|---|---|---|
| L-C-01 | Q-D4 | Bond tick rounds toward the start; an opening buy may be refused up to one spacing (~2%) early | `SPEC:95` |
| L-C-02 | Q-D5, Q-D6 | Steps 0–3 in order, then `HookMismatch` / `SeedTooExpensive`; seed dust to `0x…dEaD` | `SPEC:96-97` |
| L-C-03 | Q-D9 | The latch's confirming read uses the refresh's `interval − 1` maxAge (119 blocks near the bond) | `SPEC:98` |
| L-C-04 | Q-D11, Q-D12 | No separate "executor wired" check; a registered price reader stays reserved forever | `SPEC:100-101` |
| L-C-05 | Escrow views, `positionId` | `IArgusV6Escrow` declares `token`, `quote`, `laneExecutor`, `laneBudget`; `launches(token)` carries `positionId` | `SPEC:102-103` |
| L-C-06 | Q-P2B-2 | Refund events widened to `RefundCredited` / `RefundWithdrawn(applicant, asset, amount)` | `SPEC:110` |
| L-C-07 | Q-P2B-4…6 | `routerFeesOwed` credited in `approve`, permissionless `withdrawRouterFees`; the returned half pushed in `approve`; `approve` resolves only the approved application | `SPEC:112-114`; `src/ArgusV6TakeoverDesk.sol:269` |
| L-C-08 | Q-3, Q-6 | BUY pacing recorded; `Cranked.refTick` in pool orientation | `SPEC:122`, `:123` |
| L-C-09 | Q-R8-1…7, 11 | Permit digest deadline semantics; Permit2 signs a maximum; witness struct; `bytes` EIP-3009 signature (ERC-1271 can launch); no digest view; `collect` re-decodes calldata; no opening-buy residue check | `SPEC:137-143`, `:143` |
| L-C-10 | Q-P3-4…14 (not 6, 9, 10) | `claimedFrom` set only by the current identity; provider id = ASCII left-aligned `bytes32`; `emergencySweepIdentity`; one bad token reverts a claim; zero-amount claim emits and counts; one unlock per claim | `SPEC:156-166` |
| L-C-11 | Q-B1, Q-B4 | Level and both budgets read at the call's start; ~1 BUY crank per ~545 blocks is the designed pacing | `SPEC:172`, `:173` |
| L-C-12 | Q-C4…C8 | `bucketQ == 0` skips; each `cap_g` rounds down; cuts stored only on execution; views `bucketLevelsNow` / `bucketState` | `SPEC:189-193` |
| L-C-13 | R11b Q1, Q2 | Migrated-key check in `bind` only; both error names kept | `SPEC:183-184` |
| L-C-14 | R12 Q2…Q4 | A revoked constituent stops new launches on its basket; a basket's `minCrankRaw` $1 at admission; partial basket bond read writes no basket price | `SPEC:201-203` |
| L-C-15 | R10c Q5 | P1d fixture `minCrankRaw` 1 raw unit; integration fixtures ~$1 | `SPEC:224` |
| L-C-16 | v2.10 | No share multiplier; add-only setters emit only the new value | `SPEC:1336-1337`, `:1133-1134` |
| L-C-17 | v2.11 Q-B1, Q-B2, Q-B11 | Token learns its Portal from `TokenFactory.portal()`; `bindHook` takes LineControl; the locker grants no approvals | `SPEC:1038-1039`, `:983-985`, `:1074-1076` |
| L-C-18 | v2.12 Q-C1…C6 | A snipe-listed origin is a public trader after 3 s; dust-floor over-count accepted; bond refresh at `interval − 1`; "within 4×" = 13,863 ticks; `refreshBond()` never latches; initial refTick keyed on `sender == portal` | `SPEC:955-969`, `:2381-2386` |
| L-C-19 | v2.12 FQ-B3, Q-P2A-1…11 | Closed-epoch self-claims are not activity; migrate restarts the CTO window; recovery moves neither `lastActive` nor the creator of record; `identityKey` uses `abi.encode`; a replacement that is already a leg is refused; `ctoApply` refuses a reserved winner; stray payout fields refused; `payeesOf` empty on IDENTITY launches | `SPEC:1346-1351`, `:1320-1322`, `:1345-1351`, `:1366-1367` |
| L-C-20 | §0.16 Infos | `isReserved(token, 0)` false for a non-launch; TWAP rounding documented; IA2 event flag, missing events, `migrateIdentity` check fixed; dust bound and shared heartbeat nonce documented | `SPEC:366-370` |
| L-C-21 | IA3 Q7 | `VenueKind.ALGEBRA` allowed as a later Safe addition | `SPEC:380` |
| L-C-22 | §0.2 items 6, 9, 11 | Reference tick 430 gas via-IR; burn-then-take passes on Arc's PoolManager; `heartbeatBySig` (ERC-1271) ships | `SPEC:54`, `:55`, `:58` |
## Deploy tooling (PR #143, `contracts-portal9/script/`, `tools/portal9-deploy`, `tools/deploy-config/`)

#### DR-D-01 · The deploy tooling is the only supported path (tool-first rule)
**M** · DOC · ★
- **Decision.** Never run the forge deploy, bundle or canary scripts directly; always go through
  `tools/portal9-deploy`, whose subcommands run their gates first. The only direct `forge script` runs allowed are those
  the tool has no subcommand for: stage A and B (simulate, then broadcast; stage A only after `safe-creation` printed
  `Safe creation verified`), `CanaryPortal9Trade`, `CanaryPortal9Crank` and the read-only `CanaryPortal9Status` (only after `bundle --rpc-url …
  --safe-nonce 3` and Safe steps 12.3–12.4), each in
  §3's order with inputs unchanged from step 3. `CanaryPortal9Claim` only if M says so. Overrides §4 and §5.3 of the
  deploy-scripts report where they differ; the anvil rehearsal is exempt.
- **Recorded.** M, 2026-10-07: `RB:14-29` and §3 (`RB:133-163`); `ACL:246-254` (entry (k)); commit `9cf4d29d`.
  **This reading confirmed by M, 2026-10-07 (n)** (spec v2.27 §0.19 answer 2): stages A and B, `CanaryPortal9Trade`,
  `CanaryPortal9Crank` and `CanaryPortal9Status` stay direct forge runs in the runbook's order; everything else goes
  through the tool. Runbook §6.3's step 3 (DR-D-21) is a hand-built batch; **M confirmed it as an exception to this
  rule, 2026-10-07 (p)**: it needs no go from M first (§6.3's stop-and-tell-M conditions unchanged).
- **Alternatives.** Fix J-R2-SC and the canary Low in `script/` (DR-D-02, DR-D-03). **Reason.** Covers both without a
  `script/` change after G-IA. **Risk accepted.** A procedural control: nothing in code stops a direct forge run.
- **Lives in.** The runbook; the gates it relies on are in `tools/portal9-deploy` (`require_predictions_current`,
  `safe-creation`, `check`, `bundle`).

#### DR-D-02 · J-R2-SC accepted: forge never verifies `safeCreationTx` (superseded (u): the forge gate verifies it, I6)
**M** · SCRIPT · ★
- **(u) Superseded.** M, 2026-10-08/10 (I6): the forge gate now verifies the Safe's creation (the receipt and its
  logs: canonical factory, `ProxyCreation(safe)`), accepting `setup.to` = zero or the version's canonical
  `SafeToL2Setup` only (pinned address and code hash). `TOOLING_D1` item 2 (`d418484`); spec v2.29 §0.21 item 2f,
  §10 step 1. The risk below no longer applies to a direct forge run; kept for history.
- **Decision.** Logged, not fixed. Forge checks `safeCreationTx` is non-zero; only `safe_creation.py` verifies it.
  Status "Accepted (M ruling, no §15 entry)".
- **Recorded.** `ACL:176` (row J-R2-SC), `ACL:246-248`; `RB:23-25`. M, 2026-10-07.
- **Alternatives.** Forge reads the creation transaction with `vm.rpc` and re-checks it; or forge requires an
  attestation hash printed by `safe_creation.py` (PR #143 body (j), question 1). **Reason.** Pre-existing; covered by
  DR-D-01. **Risk accepted (Medium).** A direct forge run accepts a Safe whose creation hid a module through setup's
  delegatecall.
- **Lives in.** `script/Portal9DeployBase.sol` (non-zero check only).

#### DR-D-03 · Canary path trusts the predicted line on a direct forge run
**M** · SCRIPT · ★
- **Decision.** Logged, not fixed. `_requirePredictedMatches` checks chain, deployer, Safe and lock vault, but not the
  Portal.
- **(Audit round 2, 2026-10-13) Stale wording; extended.** Since V5 `_requirePredictedMatches` checks chain, deployer,
  Safe and that no `.lockVault` key exists. R2-T-3 (DR-D-33): before stage B the predictions are recomputed and the
  line and vault checked on chain, and every canary step through `portal9-broadcast` recomputes the predictions.
- **Recorded.** `ACL:256-259` (entry (k), correcting (j)'s wording); `RB:26-29`.
- **Risk accepted.** On the Safe path: the seed approvals and canary-fund amounts, bounded by what the Safe holds. On a
  direct `CanaryPortal9Trade`: the trader's balances of the canary quotes, USDC gas included. `bundle` re-predicts first.

#### DR-D-04 · The forge gate pins Arc's known values from one source
**M** · SCRIPT · ★
- **Decision.** `script/Portal9ArcConstants.sol` is generated from `tools/deploy-config/arc_constants.py`
  (`--write-sol` / `--check-sol`; drift fails `make ci`). `_requireArcPins` runs at every forge entry point: chain id
  5042, PoolManager, PositionManager, Universal Router, USDC (both config fields), the CREATE2 deployer, the ARGUS
  exception and the canonical `safeChecks` rows; the canary takes PERMIT2 from the generated file. After review,
  `_requireMeasuredPins` (bundle and canary) pins the measured quote, pool, venue, basket and Zap fields plus
  `launchFee` 0 and `treasuryBps` 3,000; `_requireLineIsPredicted` (bundle) requires the predicted line to equal this
  config's CREATE2 predictions.
- **Recorded.** M, 2026-10-06 (j) ruling 1: `ACL:169`, `:173`, `:175`, `:270-275`; `RB:87-106`; commits `50f0ccbe`,
  `77e8f3b3`, `f39d6f95`, `dd6e3509`, `0d9884a9`.
- **Alternatives.** Python-only pins (before (j); pre-handoff Low 11). **Reason.** A config edited after the Python
  check, or a direct forge run, would otherwise reach the chain.
- **Lives in.** `script/Portal9ArcConstants.sol`; `tools/deploy-config/arc_constants.py`; `script/Portal9DeployBase.sol`.
- **How to change.** An Arc address change: edit `arc_constants.py`, `--write-sol`, a spec ruling and a new `$AUDIT`
  (`RB:104-106`).

#### DR-D-05 · Measured values are not pinned; M's diff review is the control
**B** (within ruling 1) · CFG · ★
- **Decision.** TWAP windows, liquidity floors, `minCrankRaw` and basket unit amounts change with each re-measure and
  are pinned nowhere (the price-read gas cap, a fixed 150,000 default written by `measure.py`, is also unpinned); M approves them in the re-measure diff.
- **Recorded.** `RB:95-97`. **Risk accepted.** A wrong value M approves goes on chain unchecked by code.
- **(Audit round 2, 2026-10-13) Partly stale.** DEPLOY-17 pins the TWAP window minimum (600 s) and the price-read gas
  cap floor (150,000) (DR-D-29).
- **Lives in.** `docs/portal9/deploy/portal9-deploy-config.json`, written by `tools/deploy-config/measure.py`.
- **Update (P9 audit final changes, session (al), 2026-10-16; AF-91, CONFIRMED by M): pin bounds, not values.** Every measured value the deploy
  pins (each price pool's `twapWindow` within 2× and `minLiquidity` within 4×, each quote's `minCrankRaw` and each basket
  unit within 2×, `priceReadGasCap` exact) must fall within its band of the last approved value, or the approval
  refuses until M accepts that change explicitly (`tools/deploy-config/remeasure.py approve --accept PATH`); the
  preflight refuses an approval file that breaks the bands. Reason: values move with each re-measure (AF-11), but a gross
  error (a decimal slip) now fails in code, not only in M's review. Runbook §3.2; `test_remeasure.py`.

#### DR-D-06 · Config freshness: `measuredAtBlock` at most 170,000 blocks old
**M** · CFG (lower only) / CODE (raise) · ★
- **Decision.** Live, `measuredAtBlock` may be at most 170,000 blocks below the RPC head (~24 h at ~0.508 s); an
  optional `measuredAtBlockMaxAge` (1–170,000) may only lower it. The re-measure, M's approval and the preflight must
  fall within one day, and the preflight is re-run immediately before stage A.
- **Recorded.** M, 2026-10-06 (j) ruling 3: `RB:73`; `ACL:170`, `:276-277`. **Alternatives.** No bound ((i) Low 15
  asked M for a number, `outputs/argus/PR143_BODY_2026-10-06i.md:79`). **Reason.** Stale floors and windows.
- **Risk accepted.** ~~Freshness is checked **only at the preflight**, not by the forge gate: stage A run days later is
  not caught by code (`ACL:285`, logged Low).~~ **(u):** M ruled I9b: the forge gate refuses
  `block.number − measuredAtBlock` > 170,000 (`Portal9DeployBase._requireFresh`; `TOOLING_D1` item 4). Note: the
  rehearsal config's pin is old, so an anvil rehearsal of today's head refuses until re-measured.
- **Lives in.** `tools/deploy-config/preflight.py`.

#### DR-D-07 · teamWallet may equal the Safe
**M** · CFG (before stage A) / SAFE (`setWallets`, after) · ★
- **Decision.** The 20% leg's wallet is a new team treasury and may be the Safe itself; then anyone can call
  `FeeRouter.withdraw(TEAM, token)` to pay the Safe. The preflight still refuses `teamWallet == buybackWallet`.
- **Recorded.** M, 2026-10-06 (j) ruling 2: `RB:65`; `ACL:170`, `:276`. **Alternatives.** (i) Low 14: "no written rule
  forbids it; M's call" (`outputs/argus/PR143_BODY_2026-10-06i.md:78`). **Reason.** Not recorded; the Safe was always
  admitted (`ACL:276`).
- **Risk accepted.** Native dust goes through `sweepNativeDust` with a 100,000-gas stipend that was **not measured
  against a Safe proxy**.

#### DR-D-08 · The cold identity key is checked; the two hot keys are not compared to the Safe owners
**M** (cold key) / **B** (hot keys) · CODE · ★
- **Decision.** `addresses.identityColdSigner` is required, is one of the three signers, and is never the deployer,
  pauser, keeper, canary trader, a `hotKeys` entry, `buybackWallet` or `teamWallet` (offline), nor any Safe owner
  (live). A Safe signer person may hold it as a separate key. The **two hot signer keys are not compared** to the Safe's
  owners and are not `hotKeys`.
- **Recorded.** M, 2026-10-06 (j) ruling 4: `RB:67`; `ACL:170`, `:278`. Hot keys: `RB:67` ("The two hot signer keys are
  not compared to the Safe's owners").
- **Risk accepted.** A Safe owner could also hold a hot signing key; this follows from option A and was not ruled on
  separately.
- **Lives in.** `tools/deploy-config/preflight.py`; `tools/deploy-config/measure.py`.
- **Update (P9 audit final changes, session (al), 2026-10-16; AF-01): ruled that the check that the hot keys are not Safe owners covers all three
  signer keys** (independent services: no signer key is a Safe owner key). **Not built in run A** (AF-01 was text only
  there): today the preflight compares only `identityColdSigner` with the Safe's owners (live) and the forge gate the
  `hotKeys` / canary / keeper keys; extending the live check to every `line.identitySigners.signers` entry is a
  tooling change still to make (listed in session (al)).
- **Update (P9 audit final changes, session (al-2), 2026-10-17; AF-04, M's ruling of 2026-10-17): built.** `preflight.py` refuses any of
  the three `line.identitySigners.signers` that is a Safe owner (offline: `addresses.safeOwners`; live: the Safe's
  `getOwners`), the deployer, the pauser or any other role address (every address in `addresses.*`, `hotKeys` and
  `safeOwners` entries included). The cold key's (j) rule is unchanged; "the two hot signer keys are not compared" and
  the risk accepted above no longer hold. `5e61ffe3`; `test_preflight.py` `AF04SignerKeys`; runbook §1 row 9.

#### DR-D-09 · Role separation for keeper, canary trader and deployer
**M** (owner exclusions, IA-R3c) / **B** (≠ deployer, (i) Low 14) · CODE
- **Decision.** The keeper and canary trader must not equal the deployer (checked in the preflight only, not by the
  forge gate); the deploy key signs stages A and B only; pauser, `hotKeys`, canary trader and keeper are never Safe
  owners.
- **Recorded.** `RB:60`, `RB:69-70`; `ACL:310` ((i) Low 14); `docs/portal9/audit/IA_R3_REPORT.md:294`, `:468`, `:668`
  (M's IA-R3b/c answers). **Lives in.** `tools/deploy-config/preflight.py`; `script/Portal9DeployBase.sol` (owner checks).

#### DR-D-10 · Audit binding: the tool runs only at the audited commit
**B** · CODE
- **Decision.** With the production config, the tool refuses unless `AUDIT` is a full 40-hex hash and the checkout
  equals it in `contracts-portal9/{foundry.toml,src,script,lib}`, the tool and `tools/deploy-config`.
- **Recorded.** `RB:74`; `docs/portal9/audit/PRE_HANDOFF_DELTA_2026-10-06.md` (PH-2). **Risk accepted.** Guards
  against accidents only; anyone with write access can defeat it (Low 18, logged).

#### DR-D-11 · RPC rules for the deploy
**M** (two independent RPC scans, `SPEC:416`) / **B** (the rest) · CODE
- **Decision.** A paid RPC (`ARC_RPC_URL`) plus a second, independent one (`ARC_RPC_URL_2`) for the two event scans;
  neither may be loopback or a local dev node; both must answer chain 5042; a LAN node (M's own) is allowed; RPC URLs
  are never stored in the config.
- **Recorded.** `RB:66`. **Risk accepted.** A LAN node is trusted for chain state.
- **(u) Update.** M, 2026-10-08 (I9a): **official RPCs only** in the tooling (`ARC_RPC_URL`, `rpc.mainnet.arc.io`,
  `rpc.drpc.mainnet.arc.io`; no rotation on HTTP 429); no paid key in committed files (DEPLOY-9, DR-D-30).
  `TOOLING_D1` item 3; spec v2.29 §10 step 5. Where this conflicts with the LAN-node clause above, the official-only
  rule is the later ruling.
- **(am) Update.** M, 2026-10-16 (AF-107, DR-OPS-41): **dRPC retired**: ~~`rpc.drpc.mainnet.arc.io`~~ leaves the list;
  the official endpoint is `rpc.mainnet.arc.io`, and the two RPCs are the paid node (its host pinned in
  `rpc.paidNodeHosts`) and `rpc.mainnet.arc.io`.

#### DR-D-12 · Safe checks fail closed; IA3-005 accepted without a measured pre-fix red
**M** · SCRIPT
- **Decision.** `_requireReady` and the checker require: `getOwners` succeeds; threshold ≥ 2; deploy key not an owner;
  no module; no guard; the proxy's singleton is a canonical Safe (v1.4.1 or v1.5.0); fallback handler zero or
  canonical. M accepts IA3-005 as verified although its flipped PoCs have no measured pre-fix failure.
- **Recorded.** `SPEC:363` (IA3-005), `SPEC:432` (§0.18 item 6), `SPEC:416` (§0.17: creation verification, nonce,
  two RPC scans mandatory); v1.5.0 and the fallback-handler rule are M's IA-R3b/c answers
  (`docs/portal9/audit/IA_R3_REPORT.md:283`, `:292-293`).
- **Lives in.** `script/Portal9DeployBase.sol` (`_requireReady`), `tools/deploy-config/safe_creation.py`.

#### DR-D-13 · Null addresses refuse; canary roles refuse only at the canary
**M** · CFG
- **Decision.** The Safe, pauser, deployer, wallets and lock vault stay null in the JSON until supplied; the scripts
  refuse while any required address is null or has no code where code is required. A null `canaryTrader` or `keeper`
  refuses only at the canary.
- **Recorded.** `SPEC:238` (R12b Q6), `SPEC:342` (R17d Q3).

#### DR-D-14 · Every off-chain consumer takes addresses from the predicted file
**M** (Zap) / **B** (extension to every address) · DOC
- **Decision.** The Zap address comes from `docs/portal9/deploy/portal9-predicted-addresses.json` `.line.Zap`, never
  hardcoded; this applies to the site, keeper, indexer, deploy and canary tooling. The runbook extends the rule to every
  line address. The anvil copy is never a source for an Arc consumer.
- **Recorded.** `SPEC:433` (§0.18 item 7, M, 2026-10-06); runbook extension `RB:222-223`.

#### DR-D-15 · Bundle structure
**M** · SCRIPT
- **Decision.** `LineControl.pause()` is bundle 1's first transaction; providers come from the constructor and the
  explicit default setters stay; bundles follow the Safe Transaction Builder schema with a sidecar `.md`; the Safe
  funds bundle 2's basket test transfers from the treasury (returned in the same transaction); no vanity salts for the
  singletons.
- **Recorded.** `SPEC:284-288`, `:288` (R17 Q1–Q4, Q6, Q8).

#### DR-D-16 · Linked Portal build; Etherscan inputs generated, not committed
**M** · SCRIPT
- **Decision.** Two builds: the line from the plain build, the Portal from the `--libraries` build with the library's
  CREATE2 address, so Etherscan's recompile matches byte for byte. Etherscan inputs are generated by
  `tools/portal9-deploy etherscan --verify` at the audit tag and at P7, never committed. No verification service
  (DR-OPS-13).
- **Recorded.** `SPEC:144` (Q-R8-10), `SPEC:287` (R17 Q5), `SPEC:292` (R17 Q12).

#### DR-D-17 · Canary order: one Safe transaction per canary launch
**M** · SCRIPT
- **Decision.** Each canary launch is one Safe transaction `unpause` → `launch` (the Safe is the creator and pays the
  seed) → `pause`, so the line is never publicly open before the canary passes; trades, cranks and claims run while
  paused; after the canary the Safe unpauses for good.
- **Recorded.** `SPEC:303` (R18 Q1). **Reason.** A paused line refuses launches; seven launches cannot share one transaction (~10.7M gas each
  against Arc's 30M block).

#### DR-D-18 · Canary seed tolerance 5% and allowance reset
**M** · CFG (env) · ★
- **Decision.** `CANARY_SEED_TOLERANCE_BPS` default 500; each canary batch ends with `approve(Portal, 0)`; batches
  expire 7 days from generation.
- **Recorded.** `SPEC:323-325` (R17c Q1–Q3). **Reason.** Mainnet signing takes hours; the seed is one cent.
- **Lives in.** `script/CanaryPortal9.s.sol:77`.

#### DR-D-19 · Canary roles and funding
**M** · CFG · ★
- **Decision.** At P7 the keeper is the production keeper wallet and the canary trader is a team wallet M names; the
  Safe funds the trader in its own Safe transaction (`portal9-safe-bundle-canary-fund.json`); each buy is $50 at the
  live price (~$2,800 across the canary, mostly recovered by selling back); the trader pays its gas from its USDC.
- **Recorded.** `SPEC:305` (R18 Q3), `SPEC:327` (R17c Q5), `SPEC:340-341` (R17d Q1–Q2).

#### DR-D-20 · Canary buys use `amountOutMinimum` 0 (superseded (u): quote less 1%)
**B** (logged Low); superseded by **M** (DEPLOY-11, 2026-10-08) · SCRIPT · ★
- **(u)** The canary buy's minimum-out is now the quote less 1% (`CanaryPortal9.s.sol` `_quoteBuy`, `_minOut`;
  `TOOLING_D1` item 12). The text below is kept for history.
- **Decision.** Not fixed (a `script/` change).
- **Recorded.** `docs/portal9/audit/PRE_HANDOFF_DELTA_2026-10-06.md` §3 (Low 10). **Risk accepted.** A sandwich loss
  bounded by the canary buys (~$2,800 total).
- **Update (P9 audit final changes, session (al), 2026-10-16; AF-92, CONFIRMED): no change needed.** The canary's trade buys take the quote less 1%
  since (u); the only canary opening buy, the EURC dev-lock canary's, takes the dry run's output less 1% since V5;
  every other canary has no opening buy (`openingBuyQuote` 0), so its `minTokensOut` of 0 bounds nothing.

#### DR-D-21 · A reverted canary batch: 12.2 while `nonce()` is 3; after a launch, the runbook §6.3 procedure
**M** · DOC · ★
- **Decision.** Regenerate with step 12.2 only while no canary has launched. **After a launch (M, 2026-10-07, (n);
  spec v2.27 §0.19 answer 3): runbook §6.3.** The line is paused, `nonce()` = 3 + the canaries executed; check the
  state and the cause (live seed above `maxSeedQuote`, or the deadline passed, with the terms hash unchanged); then
  either re-execute the signed batch once the seed is back within it, or rebuild **that one batch** from its own file
  with only the price words changed (`maxSeedQuote`, a basket's mint and constituent approvals, the deadline if
  needed) and re-sign it at the same nonce (step 3: a tool-first exception, confirmed by M 2026-10-07 (p)). Stop and tell M on any other state, cause or difference, a second revert,
  or a trader short of a canary quote at 12.5.
- **Why a rebuild and not 12.2.** `CanaryPortal9SafeBundles` refuses the whole run once any canary is launched
  (`script/CanaryPortal9.s.sol:465`); a `script/` change is out of scope after G-IA.
- **Recorded.** `RB` §6.3, §6 and §8 ("A canary batch reverts"); `ACL:253-254` (the earlier rule). **Confirmed by M,
  2026-10-07 (p):** the rebuild (step 3), a hand-built Safe batch made outside `tools/portal9-deploy` by a helper script
  written into the runbook (docs; not audited), is an exception to the tool-first rule and needs no go from M first;
  §6.3's stop-and-tell-M conditions are unchanged. **Risk.** The controls are the
  script's refusals, a printout of every changed word, a balance check covering the later batches, and two-person and
  signer checks against the original `.md`. The canary-fund batch is not rebuilt, so a quote that fell further than
  its margin still stops at 12.5.
- **Update (P9 audit final changes, session (al), 2026-10-16; AF-12): runbook §6.3 is rewritten against the current ABI** (`Portal.launch` =
  `0x5c093a86`, `uint16[4]` allocation, Safe tx nonces 3–11, the canary-fund at 12 and the claims at 13) with the EURC
  dev-lock case (its approve is `maxSeedQuote + openingBuyQuote`; a `Slippage()` revert is a stop); its script is tested on
  the committed rehearsal batches (`tools/deploy-config/test_runbook.py`); not yet dry-run on the rehearsal fork.

#### DR-D-22 · Change control during the deploy
**M** · DOC · ★
- **Decision.** From step 3 on, the same checkout, config and predicted file throughout. A change before stage A (a
  re-measure after a freshness refusal included) restarts from step 1; a change after a stage A or B broadcast is a stop
  (tell M).
- **Recorded.** `RB:148-158`; `ACL:251-252`. **Risk accepted.** Contracts deployed before such a change are orphaned.

#### DR-D-23 · Rehearsal on a local Arc fork, re-run before mainnet, with the real keeper
**M** (rehearsal rulings) / **B** (keeper commit not pinned) · CODE · ★
- **Decision.** §10 step 0 is a local anvil-fork rehearsal (a public testnet only if Arc testnet has Uniswap v4 and
  price pools); it uses a mock lock vault and a real Safe v1.4.1 proxy with `approveHash` owners; it is **mandatory to
  re-run** against the P7 re-measured config at the deploy head. Ruling 5: the rehearsal drives the real keeper at the
  crank step. The keeper commit is not pinned (whatever is checked out at `$REHEARSAL_KEEPER_ROOT` runs).
- **Recorded.** `SPEC:289`, `:289`, `:306`, `:326-327`; `RB:702-725`; `ACL:293-296`.
- **Risk accepted.** The keeper's identity recovery, CTO lifecycle, hosted restart and 7-day operation were not
  demonstrated.
- **Update (run A21, session (am-17), 2026-10-30; M's decision, AF-230): no testnet deploy.** Andrew's optional request
  (testnet USDC from Circle's faucet for a live testnet deployment) is declined: the anvil-fork rehearsals stand. Andrew
  reports that the key of the faucet address `0x850eC4f50Ce67b8FBaD09c3B48Da1d187840B6E9` no longer exists: **do not
  fund it** (anything sent there is lost).
- **(Audit round 2, 2026-10-13) Stale.** No mock lock vault since V5: the rehearsal deploys the real vault in stage A,
  and 12.7 runs the keeper's own driver ((ae), (ag)).
- **Update (P9 audit final changes, session (al), 2026-10-16; AF-90, CONFIRMED): no public testnet run; DR-D-23 confirmed.** The full anvil
  rehearsal at the deploy head, with the real keeper, is the gate: it runs against forked mainnet state (the real pools,
  PoolManager and quotes), which a testnet cannot reproduce, and a testnet would need the scripts to admit another chain
  id. Spec v2.31 §10 step 0.

#### DR-D-24 · Logged deploy-tooling Lows
**B** · SCRIPT / CODE · ★ (skim)
- **Decision.** Logged, not fixed: (h) Lows 1–7, 9, 14 (rest: signer = hot key, by design under option A), 16, 18, 19 (e.g. bundle files not hash-bound to the predicted
  file; the checker accepts zero baskets; the forge gate does not refuse stand-ins); (i) round-3 Lows (predicted file
  read without the duplicate-key hook; `etherscan` trusts the predicted file; traceback on a missing config); (j) Lows
  (`MultiSendCallOnly` literal; stage B trusts the predicted line; venue order exact in forge, any order in Python).
- **Recorded.** `docs/portal9/audit/PRE_HANDOFF_DELTA_2026-10-06.md` §3; `ACL:282-285`, `:313-317`.
- **Reason.** Each needs a `script/` change after G-IA; each fails closed or is bounded.
- **Update (P9 audit final changes, session (al), 2026-10-16; AF-93, CONFIRMED): the three Lows that bind inputs are fixed;** the rest are
  accepted, each with its line here. Fixed (`eab9113d`): (h) Low 5, every bundle file carries the sha256 of the predicted
  file it was built from (`meta.portal9PredictedSha256`) and `verify_batch` refuses another; (h) Low 9, the checker refuses
  zero baskets (and an extra one) once bundle 2 can have run (expected Safe nonce ≥ 2); (h) Low 3, the forge gate
  refuses a stand-in role address before any production broadcast (`_requireNoStandIns`). Accepted, each fail-closed or
  bounded (this entry's reason): (h) Lows 1, 2, 4, 6, 7, 14, 16, 18, 19; (i) round-3 Lows (the predicted file read
  without the duplicate-key hook; `etherscan` trusts the predicted file; a traceback on a missing config); (j) Lows
  (the `MultiSendCallOnly` literal; stage B trusts the predicted line, now with the AF-61 vault check; venue order exact
  in forge, any order in Python).

#### DR-D-25 · Verify-batch tool and anchor sheet; owners and threshold from the config (DEPLOY-1..4)
**M** · CODE · ★
- **Decision.** M, 2026-10-08/10: `tools/deploy-config/verify_batch.py` decodes every argument, refuses calls to the
  Safe and non-zero gas fields, checks the anchor sheet; the expected owners and threshold come from the config
  (`addresses.safeOwners`, `safeThreshold`; null refuses, pending Potato); signers compare out of band.
- **Recorded.** `TOOLING_D1` item 9 (`029fcd6`); spec v2.29 §10 step 4. **Pending.** The anchor sheet is empty until
  the predictions are regenerated.

#### DR-D-26 · The Portal 8 treasury Safe is never team or buyback (DEPLOY-5..8); the add-on check is open
**M** (the add-on check: OPEN, pending Potato) · CODE · ★
- **Decision.** `0x1D79DF4e…767f` is refused as `teamWallet` or `buybackWallet` (preflight and forge gate).
  `addresses.treasuryAddOn` is null; no check reads it until Potato supplies the full address and type (module or guard).
- **Recorded.** `TOOLING_D1` item 10 (`f489e1a`), "Open items"; spec v2.29 R-FR-3, §10 step 4.

#### DR-D-27 · Broadcasting through `tools/portal9-broadcast` (DEPLOY-10..15)
**M** · CODE · ★
- **Decision.** M, 2026-10-08: hardware wallet or keystore only; the approved config hash
  (`portal9-deploy-config.approval.json`, null until M approves); explicit gas limits on every send; canary min-out =
  quote less 1% (DR-D-20); no `CANARY_*` / `_standIns` in production; the keeper is stopped during step 12.7.
- **Recorded.** `TOOLING_D1` item 12 (`fb2f551`); spec v2.29 §10 steps 5–6. **Risk.** A hand-typed
  `forge script --private-key` is not detectable on chain; the runbook forbids it.

#### DR-D-28 · Stage B is re-runnable (I9c)
**M** · SCRIPT
- **Decision.** Each one-shot is skipped when it holds this config's value, refused when it holds another.
- **Recorded.** `TOOLING_D1` item 5 (`a029de8`); spec v2.29 §10 step 2.

#### DR-D-29 · The price-read cap and TWAP windows are pinned (DEPLOY-17)
**M** · SCRIPT / CODE
- **Decision.** The preflight and `_requireMeasuredPins` refuse `priceReadGasCap` < 150,000 and any pool that is not a
  TWAP with a window ≥ 600 s. **Recorded.** `TOOLING_D1` item 7 (`0304971`); spec v2.29 R-QR-3, §10 step 4.

#### DR-D-30 · No paid RPC key in committed reports or config (DEPLOY-9)
**M** · CODE
- **Decision.** Logs and the committed report print hosts only. **Recorded.** `TOOLING_D1` item 11 (`af82179`).

#### DR-D-31 · E15: the vault is deployed in stage A by CREATE2 with the Safe; `N_LINE` 17; the `lockVault` input removed
**M** (final; not listed in (x); built in V5) · SCRIPT · ★
- **Decision.** Stage A deploys `ArgusV6VestingVault` 4th, constructor `(addresses.safe)`, salt `keccak256("argus.portal9.v1:VestingVault")`; `N_LINE` 16 → 17 (every site in `V5.md` §2.2); the Portal's wiring slot 7 is the stage-A vault. The external `lockVault` input is gone from the config, preflight, measure, the loader and the predicted file; a stale key or file is refused. DEPLOY-16 is the vault's code-hash pin (DR-C-85).
- **Risk accepted.** The committed `.anvil` predicted file still names `lockVault` and is refused until the regeneration window.
- **Recorded.** Spec v2.30 §0.22 A (E15), §10 step 3 item 4; `V5.md` §2.1–§2.3; `b10654b`.
- **(Audit round 2, 2026-10-13) Done.** The `.anvil` predicted file has had no `lockVault` key since `91e262cc`.

#### DR-D-32 · R2-T-1 / R2-T-2: only a Portal-deposited lock is the canary's dev lock (eventscan, CanaryPortal9Status)
**M** (2026-10-13, audit round 2 triage) · CODE / SCRIPT · ★
- **Decision.** The vault is permissionless, so a lock proves nothing by its token or beneficiary. The event scan
  compares only a `Locked` whose depositor is the Portal (none before the canary; then exactly the EURC canary's: token,
  beneficiary = the Safe, amount, interval, count and `firstUnlock` = its block's timestamp + 1 day); every other
  `Locked` is third-party activity, listed and printed, never a difference. `CanaryPortal9Status` reads the vault's
  `Locked` logs in the launch block (the hook's `launchBlock`) and takes the one the Portal deposited, with the canary's
  schedule from the launch; two Portal-deposited locks refuse; other locks of the token for the Safe are counted
  (`PORTAL9_CANARY_OTHER_LOCKS`).
- **Risk accepted.** The status script's `vm.eth_getLogs` of the launch block is a single read (a 429 reverts it; rerun).
- **Recorded.** `docs/portal9/audit/round2/CONTRACTS_TOOLING_FINDINGS.md` R2-T-1, R2-T-2; `d1722963`, `3bd6362a`; runbook 12.6, 12.11.2.

#### DR-D-33 · R2-T-3: the line and the vault are checked before stage B's irreversible wire
**M** (2026-10-13, audit round 2 triage) · SCRIPT / CODE · ★
- **Decision.** `tools/portal9-deploy prewire --rpc-url` (run by `portal9-broadcast stage-b` and the rehearsal's stage
  B): the predicted file equals the predictions recomputed now (line and Portal, as `bundle`), and
  `CheckPortal9PreWire` (plain build, read-only) requires each of the 17 line addresses to equal this build's
  re-prediction from the config, with code, and the vault to be this build's `ArgusV6VestingVault(Safe)` (DEPLOY-16's
  code hash and sweeper). Stage B itself checks the vault slot (code, `sweeper() == Safe`, runtime equal to its build's
  vault but for the CBOR tail). Every canary step through `portal9-broadcast` recomputes the predictions.
- **Risk accepted.** A hand-typed stage B runs only its own vault check (the linked build cannot re-predict the line).
- **Recorded.** `docs/portal9/audit/round2/CONTRACTS_TOOLING_FINDINGS.md` R2-T-3; `45b8eae6`; runbook §4 and step 3b; DR-D-03.

#### DR-D-34 · R2-T-6: the DEPLOY-15 approval stays a hash file approved by M's commit; the broadcaster is audit-bound
**M** (2026-10-13, audit round 2 triage, decision 1) · CODE (the binding) / procedural (the approval) · ★
- **Decision.** `portal9-deploy-config.approval.json` stays an unsigned hash file beside the config; what makes it M's
  approval is **procedural**: the file's sha256 lands only in a commit M makes or approves, and the operator deploys a
  checkout equal to that commit. `tools/portal9-broadcast` (the only tool that sends or signs) joins `AUDITED_PATHS`.
- **Risk accepted.** Someone with write access to the operator's checkout who edits both the config and the approval
  file passes every gate; the clean-clone rule (runbook §5.3 step 1) and M's commit are the control.
- **Recorded.** `docs/portal9/audit/round2/CONTRACTS_TOOLING_FINDINGS.md` R2-T-6; `45b8eae6`; DR-D-27.

#### DR-D-35 · R2-T-7: `verify_batch` binds every call's target and value and the MultiSend; `verify` needs the chain
**M** (2026-10-13, audit round 2 triage) / **B** (the offline choice) · CODE · ★
- **Decision.** Every call's `to` is the predicted line or Portal, a config quote, a basket constituent or pinned
  infrastructure (create2Deployer, poolManager, positionManager, universalRouter, argusFeeOnTransferException), or, read
  on chain, a basket of the line's BasketFactory or a Portal 9 launch's escrow; every `value` is 0 (no batch kind sends
  value); the MultiSendCallOnly is the canonical `0x9641d764…` (the hidden override is refused) with runtime code hash
  `0xecd5bd14…9939` (read from Arc 2026-10-13); every target has code. **The choice (B): `verify` refuses without
  `--rpc-url`**; `anchors` runs offline only for batches whose every target is static.
- **Recorded.** `docs/portal9/audit/round2/CONTRACTS_TOOLING_FINDINGS.md` R2-T-7; `15297222`; runbook §3.1 step 4.
- **Stale-text note (2026-10-13, re-audit RA-T-2).** Targets and values only: arguments were not bound. Since
  `618640bb` every argument is (DR-D-39), and the canary, fund and claims bundles' `anchors` need `--rpc-url`.

#### DR-D-36 · R2-T-8: `_standIns` skips DEPLOY-15 only on a verified local anvil tied to the run
**M** (2026-10-13, audit round 2 triage) / **B** (the tie) · SCRIPT · ★
- **Decision.** A rehearsal config skips DEPLOY-15 and DEPLOY-12's production rules only when `REHEARSAL_RPC` is
  `http://127.0.0.1:<port>[/]` (tools/portal9-rehearsal's own rule), that node answers `web3_clientVersion` `anvil/…`,
  and its `blockhash(block.number − 1)` (an `eth_call` probe) equals the fork's: the node forge runs against. The RPC's
  own `anvil/` answer no longer suffices. `tools/portal9-rehearsal` exports `REHEARSAL_RPC`.
- **Risk accepted.** A deliberately built proxy that relays reads to a freshly forked local anvil and sends to Arc.
- **Recorded.** `docs/portal9/audit/round2/CONTRACTS_TOOLING_FINDINGS.md` R2-T-8; `45b8eae6`; DR-D-27.
- **Stale-text note (2026-10-13, re-audit RA-T-1).** The tie proves that both endpoints see the same chain, not that the
  chain is a local fork ("the node forge runs against" above is wrong): DR-D-38 (accepted).

#### DR-D-37 · R2-T-4, R2-T-5, R2-T-9, R2-T-10: endpoint, redaction and event-scan hardening; the Info notes
**M** (2026-10-13, audit round 2 triage) · CODE
- **Decision.** R2-T-4: loopback is a real IP literal in 127.0.0.0/8 or ::1 (no DNS name, no `localhost`, no short or
  mapped form); official endpoints match exactly. R2-T-5: every URL in every error path of `portal9-deploy` and in
  `portal9-broadcast`'s forge output is reduced to scheme://host[:port]/…. R2-T-9: the scan refuses an endpoint whose
  head is below `--to-block`, cross-checks each chunk across endpoints (a strict-subset answer is refused), re-reads an
  empty chunk after re-checking the head, and checks the canary lock's `firstUnlock` against its block. R2-T-10: a
  non-list `eth_getLogs` answer exits 2 (fixed); the other notes are accepted Info: `safe_creation` treats a missing
  receipt `transactionHash` / tx `chainId` as OK (only a field-omitting RPC exploits it); the `$TMPDIR` RPC cache is
  trusted on read; preflight calls `client_version` on a refused `--rpc-url-2`; no head-timestamp staleness check; the
  rehearsal and production broadcast records share `broadcast/*/5042/`; no code-hash pin on the CREATE2 factory
  (harmless by CREATE2 semantics).
- **Recorded.** `docs/portal9/audit/round2/CONTRACTS_TOOLING_FINDINGS.md` R2-T-4, R2-T-5, R2-T-9, R2-T-10; `15297222`, `45b8eae6`, `d1722963`.

#### DR-D-38 · RA-T-1: the rehearsal guard's block-hash tie proves the same chain, not a local fork (accepted)
**M** (2026-10-13, re-audit ruling 2) · SCRIPT · ★
- **Decision.** Accepted.
  - A loopback proxy that answers `anvil/` and relays everything else to Arc passes `_requireLocalRehearsal`: both
    block hashes are Arc's. The attacker must already be on the deploying machine, where any local proxy can fake any
    check.
  - `tools/portal9-broadcast` refuses `_standIns` configs, and `_requireArcPins` still forces Arc's addresses.
  - The NatSpec, the refusal ("the REHEARSAL_RPC endpoint does not see the chain this script runs against"), the test
    and the rehearsal's comment now say what the tie proves. DR-D-36's "the node forge runs against" was wrong.
- **Recorded.** `docs/portal9/audit/round2/REAUDIT_CONTRACTS_TOOLING.md` RA-T-1; `618640bb`; DR-D-36.

#### DR-D-39 · RA-T-2: `verify_batch` binds every call's arguments
**M** (2026-10-13, re-audit ruling 3: fixed) / **B** (the allowed sets) · CODE · ★
- **Decision.** In `anchors` and in `verify`, after the target / value checks, every argument is either re-derived or
  inside a stated set:
  - **configure, baskets:** re-derived from the config and the predicted file (`Portal9Bundles`' rules in Python), byte
    for byte.
  - **claims:** each canary's escrow `Portal.predictEscrow(Safe, the canary parts salt)` on chain, byte for byte.
  - **a canary:** the exact call sequence (basket prelude from `amountsFor(maxSeedQuote)`, approve(Portal, maxSeedQuote
    + opening buy), unpause, launch, pause, approve(Portal, 0)).
    - Exact: the script's constants (name, symbol, taxes, alloc, dev-lock terms); the salts; the Safe as payout,
      creator and opening-buy recipient; no snipe list; launch fee 0; the terms hash (`Portal.previewTerms`); the hook
      salt (the first mined for `Portal.hookInitCodeHash`).
    - **(B) the timing-dependent fields:** `maxSeedQuote` in (0, 2 × the live seed]; the dev-lock canary's opening buy
      in (0, 1.5 × $50 at the live price] and `minTokensOut` > 0 (0 / 0 / 0 on the others); the deadline in (now, now
      + 7 days].
  - **fund:** the tokens in the generator's first-use order, each `transfer(addresses.canaryTrader, x)`, with **(B)**
    x in (0, 1.5 × the canary buys' need at the live price]: the amounts follow the price at generation, so they are
    bounded, not re-derived.
  - An unknown bundle name is refused, and the canary, fund and claims bundles need `--rpc-url` (`anchors` too).
- **Recorded.** `docs/portal9/audit/round2/REAUDIT_CONTRACTS_TOOLING.md` RA-T-2; `618640bb`; DR-D-35; runbook §3.1.
- **Update (P9 audit final changes, session (al), 2026-10-16; AF-16, CONFIRMED): the two timing-dependent bounds are tightened to 1.10× the live
  value:** `maxSeedQuote` in (0, 1.10 × the live seed] (was 2 ×) and the dev-lock canary's opening buy in (0, 1.10 × $50
  at the live price] (was 1.5 ×); the anchor sheet carries each canary's live values (`liveValues`) for the signers to
  compare out of band; the 7-day deadline bound is kept. Reason: the ranges exist for price movement between building
  and signing, and minutes of drift rarely exceed 10%; beyond it the batch is rebuilt (runbook §6.3).
- **Note (AF-86 item 8, independent review, 2026-10-17): the effective margin is about 4.5%, not 10%.** The generator
  already writes `maxSeedQuote` as the seed plus 5% (`CanaryPortal9.s.sol` `_withTol(seed, _tolBps())`,
  `CANARY_SEED_TOLERANCE_BPS` 500), so `1.05 × seed at generation ≤ 1.10 × live seed` holds only while the live seed
  is at least 105 / 110 of the seed at generation: `verify_batch` refuses once the live seed has **fallen** by about
  4.5% (1 − 105/110 = 4.55%) between generation and verification. (A rise passes `verify_batch`; the launch itself
  then reverts once the live seed is above `maxSeedQuote`, 5% over the seed at generation.) The bound is unchanged (M's AF-16 ruling); a refusal at that point means the batch is rebuilt (runbook
  §6.3), which `verify_batch` now accepts by its " (rebuilt, runbook 6.3)" name (AF-86 item 7).

#### DR-D-40 · RA-T-3, RA-T-5, RA-T-6, RA-T-9, RA-T-10, RA-T-11: loopback, guard tests, redaction, audit binding, the pre-wire nonce
**M** (2026-10-13, re-audit ruling 3: fixed) · CODE
- **RA-T-3.** A loopback RPC is accepted only for a config with `_standIns`: `rpc.endpoint_allowed(url, rehearsal)`,
  and every tool passes the flag from its config (`verify_batch`, the eventscan, `safe_creation`, `portal9-deploy`'s
  clients). The preflight and `portal9-broadcast` take the production config only, so they always refuse it.
- **RA-T-5.** Each listed gap has a test and a mutant killed alone:
  - stage B's call of the vault check (`_beforeBroadcast`);
  - the pre-wire run (`_runPreWire`);
  - the rehearsal fetch path (`_localRehearsalProblem`);
  - `_devLockOf`'s RPC half (`_blockLogs`) and `_otherLocksOf`'s token filter;
  - `dynamic_target`'s escrow identity and dirty bits;
  - the vault invariant's adversarial coverage and measured `releaseMany` deltas;
  - `block_timestamp`'s number check;
  - the broadcaster's guarded run and scrubbed echo;
  - `_withoutMetadata`'s tail check.
- **RA-T-6.** A bracketed IPv6 URL is redacted.
- **RA-T-9.** `tools/portal9-eventscan` is in `AUDITED_PATHS`.
- **RA-T-10.** The broadcaster decodes forge's output with replacement.
- **RA-T-11.** `prewire --safe-nonce N` (default 0) as `check` does, and `stage-b`'s `--safe-nonce` reaches it. Stage B
  itself (`DeployPortal9Portal`) still expects 0 (IA-F3b).
- **Recorded.** `docs/portal9/audit/round2/REAUDIT_CONTRACTS_TOOLING.md`; `618640bb`; runbook §5.3.

#### DR-D-41 · RA-T-7, RA-T-8: the status line's lock walk and the scan's cross-check coverage (accepted Info)
**M** (2026-10-13, re-audit ruling 3: accepted, docs) · DOC
- **RA-T-7.** `_otherLocksOf` walks every lock of the Safe (pages of 200) for an informational count. Spam locks (~198k
  gas each) make `CanaryPortal9Status` slower, never wrong; accepted.
- **RA-T-8.** With drpc refusing 1,000-block `eth_getLogs`, each chunk is halved for it until served (more requests),
  and an endpoint that gives up on a chunk leaves that chunk on one answer, with a log line. No correct scan is refused;
  the cross-check's coverage can shrink under rate limits; accepted. The runbook asks to read `crossChecked` / `chunks`
  in the report.
- **Recorded.** `docs/portal9/audit/round2/REAUDIT_CONTRACTS_TOOLING.md` RA-T-7, RA-T-8; runbook §5.3.

#### DR-D-42 · check-reqs: an amended requirement needs a test dated at or after its amendment
**M✓B (CONFIRMED 2026-10-16, AF-44)** · CODE (tooling)
- **Decision.** A requirement whose text changed in spec v2.29 or later must be cited by at least one test dated at or after its last amendment; a citation is dated by the highest spec version its citing text names (offline, right on a shallow clone). `make ci`'s `reqs-strict` enforces it; 28 / 28 at v2.31. The `correctDexFactoryKind` tests cite R-LC-3.
- **Recorded.** `R2 J7`; `tools/check-reqs`, `tools/check-reqs-tests` (5 new tests); `963890e6`, `c54676f7`. `audit/P9_AUDIT_FINAL_CHANGES.md`; session (al), 2026-10-16, `portal9/audit-final-1`.
- **Reason.** Closes "an amended row passes on an old test" without re-citing every test.

#### DR-D-43 · The USDC canary buys (12.5) and the canary cranks (12.7) run from the keeper's driver, not forge
**M (RULED 2026-10-15, `R2 J4`: fix all; AF-10)** · SCRIPT / DOC · ★
- **Decision.** On Arc, `CanaryPortal9Trade` buys only the canaries whose buy moves no Arc USDC and lists the others (`PORTAL9_CANARY_KEEPER_BUY`: USDC, bUSDC-EURC, bUSDC-ARGUS) for the keeper's driver; `CanaryPortal9Crank` and `tools/portal9-broadcast canary-crank` refuse a production config: 12.7 is the production keeper's own cranking (the keeper is not stopped; DEPLOY-14 retired).
- **Recorded.** `R2 J4`; runbook 12.5, 12.7, §3.0; deploy-scripts report §5.3; `eab9113d`. `audit/P9_AUDIT_FINAL_CHANGES.md`; session (al), 2026-10-16, `portal9/audit-final-1`.
- **Reason.** Arc's USDC is a view over the 0x1800 precompile, which revm does not execute: forge's gas dry run (DEPLOY-10) cannot simulate any step that moves it, so those steps could not broadcast on mainnet. **Run A15 (2026-10-26; round-6 R6):** PLAIN Foundry's revm; Circle's Arc Foundry (v0.8.0-2) runs the precompile, and the rehearsal's `REHEARSAL_USDC=native` mode proved 12.5 on an `arc-anvil` fork (runbook §9 (A15)); the deploy tools pin plain Foundry 1.7.1, so the decision stands.
- ~~**Open.** The keeper's canary-buy command for the three USDC-moving canaries is not built (the keeper rows did not include it); until it is, the runbook's by-hand `cast` fallback (§6.1 B in the buy direction) applies.~~ **Closed by AF-18 (M, 2026-10-17; DR-D-47):** the three are bought by `tools/portal9-broadcast canary-trade-usdc` (cast), not the keeper; the by-hand fallback is gone from runbook 12.5.

#### DR-D-44 · Freshness extension: a deploy past 170,000 blocks re-measures, M approves again, the preflight re-runs
**M (RULED 2026-10-15, AF-11)** · DOC / CODE (tooling) · ★
- **Decision.** Runbook §3.2: `remeasure.py freshness` shows the margin; past it (or before a long step), re-measure at the head, `remeasure.py diff` for M, `remeasure.py approve` (the new sha256 and values, AF-91's bands), the preflight; where the deploy stands (before stage A, between stages, mid-stage, after a canary) decides what is re-run.
- **Recorded.** `R2 J4`; `tools/deploy-config/remeasure.py`, `test_remeasure.py` (refused at 170,001, passes after an extension, AF-15); `eab9113d`. `audit/P9_AUDIT_FINAL_CHANGES.md`; session (al), 2026-10-16, `portal9/audit-final-1`.
- **Reason.** Beyond the window every gate refuses and the approval hash breaks; nothing covered it.

#### DR-D-45 · No RPC URL on a command line; `ARC_RPC_URL` only on an official or pinned host
**M (RULED 2026-10-15, AF-13; the official-endpoints rule)** · CODE (tooling) / DOC · ★
- **Decision.** Every tool takes `--rpc-url arc` / `arc2` (from `ARC_RPC_URL` / `ARC_RPC_URL_2`), never a URL; forge's command line gets the alias (`foundry.toml` `arc`); every runbook command uses it (shell setup with `FOUNDRY_CONFIG`). `ARC_RPC_URL` is refused unless its host is an official Arc host or in the config's `rpc.paidNodeHosts` (a deploy input, empty today). The thirdweb / drpc comment left `foundry.toml`.
- **Recorded.** `R2 J4`; `tools/deploy-config/rpc.py` and every tool; `test_rpc.py`, `test_runbook.py`; `eab9113d`. `audit/P9_AUDIT_FINAL_CHANGES.md`; session (al), 2026-10-16, `portal9/audit-final-1`.
- **Reason.** argv is readable by every process and lands in shell history; and a trusted-whatever-host `ARC_RPC_URL` broke the official-endpoints rule.

#### DR-D-46 · Slither's reentrancy detectors run on `src/` (27 results, no defect)
**M✓B (CONFIRMED 2026-10-16, AF-49)** · DOC
- **Decision.** Run the six reentrancy detectors on `src/` alone (a scratch project with the line's compiler settings): they complete at Python's default recursion limit (the recursion failure was in the test tree); 5 Medium and 22 Low results, each classified as no defect (guarded entry points, single-caller paths, line-contract callees). The command and the table are in the audit package §10 for the external auditor.
- **Recorded.** `R2 runs`; `AUDIT_PACKAGE_DRAFT.md` §10; `f1d6f3e6`. `audit/P9_AUDIT_FINAL_CHANGES.md`; session (al), 2026-10-16, `portal9/audit-final-1`.
- **Reason.** Reentrancy was the one class the static pass had skipped.

#### DR-D-47 · The USDC canary buys (12.5) from `tools/portal9-broadcast canary-trade-usdc`, cast against the node
**M (RULED 2026-10-17, AF-18)** · CODE (tooling) / DOC · ★
- **Decision.** The three canaries whose buy moves Arc USDC (the USDC launch, bUSDC-EURC and bUSDC-ARGUS, whose basket mint moves USDC) are bought by `canary-trade-usdc`, which sends exactly those buys with `cast` against the real node (which runs the 0x1800 precompile): the same 8 rounds one block apart, the same $50 buy at the live `priceUsd`, the same minimum out (the Universal Router's exact fill, read with an impossible minimum as `V4TooLittleReceived`, less 1%, never zero; DEPLOY-11), DEPLOY-13's wallet rule (hardware wallet or keystore), DEPLOY-15's approved-config hash and every gate of `canary-trade`, `--rpc-url arc` on every cast command line (no URL in argv, AF-13), and each send's gas limit `cast estimate` × 130% + 25,000 (DEPLOY-10). The forge path (`canary-trade`) keeps the other six canaries. The set it reads on chain must equal the config's (the USDC quote and each config basket with a USDC constituent).
- **Recorded.** M, 2026-10-17; `tools/portal9-broadcast`, `test_portal9_broadcast.py` (`AF18UsdcCanaryBuys`, 13 tests: a fake cast node, the encoder against cast's own, the mirrored constants read back from the forge scripts); runbook 12.5 (b); `70f53284`. `audit/P9_AUDIT_FINAL_CHANGES.md`; session (al-2), 2026-10-17, `portal9/audit-final-1`.
- **Reason.** Forge cannot broadcast a buy that moves Arc USDC on mainnet (revm cannot run the precompile, DR-D-43), and a by-hand `cast` recipe repeated 24 times on deploy day loses the forge path's guarantees. **Run A15 (2026-10-26; round-6 R6):** plain Foundry's; Arc Foundry's runs it (DR-D-43's run-A15 note); `canary-trade-usdc`'s own code was run on an `arc-anvil` fork for the first time in run A15 (runbook §9 (A15)).
- **Not run.** Against Arc (no `ARC_RPC_URL` in run A2): its first real use is the deploy, after the rehearsal at the deploy head. **Run A15 (2026-10-26):** its code (`run_usdc_buys`: the `--simulate` dry run, then 24 buys, 3 canaries × 8 rounds, every receipt status 1) ran for the first time against a node that executes Arc's USDC precompile, Circle's Arc Foundry anvil forked at the rehearsal block, with the stand-in removed (runbook §9 (A15)); the CLI entry point's production-only gates (the approved config, the wallet flag, an official host) were not exercised and remain deploy day's.

#### DR-D-48 · The freshness extension after bundle 1: `measuredAtBlock` only
**M (R3 recommendation, confirmed 2026-10-19; AF-110)** · CODE (tooling) / DOC · ★
- **Decision.** Once the Safe's `nonce()` is at least 1 (bundle 1 wrote the measured values on chain), the freshness
  extension is `remeasure.py extend` (only `measuredAtBlock` moves, byte for byte) and `approve --extension` (every
  pinned value exactly the previous approval's); a full re-measure is refused as an extension, and the preflight refuses
  an extension approval whose values moved. Before bundle 1 the full re-measure (DR-D-42's procedure) stays. Also in
  run A5's tooling: `canary-trade-usdc --simulate` is the deploy-day dry run (AF-109); runbook §6.3's script bounds its
  words (AF-111); the `stdjson` job exports `AUDIT` (AF-108).
- **Recorded.** `R3`; `audit/P9_AUDIT_FINAL_CHANGES.md` §4.10; spec v2.32 §0.24; session (am), 2026-10-19, `portal9/audit-final-1`; `test_remeasure.py` (`AF110ExtensionAfterBundle1`; `AF110RehearsalFork` needs `ARC_RPC_URL`:
  not run in run A5); runbook §3.2.
- **Reason.** After bundle 1 the checker compares chain and config value by value, so re-measured values would make it
  refuse, and only new Safe transactions could undo that.

## Site (PR #144, `ark-web/`)

Paths are `[SITE]` at `306a0c6b` unless marked. `PR144k:N` is the site PR body (k), line N; `SL` =
`[SITE]` `ark-web/SESSION_LOG.md`; `CLM` = `[SITE]` `ark-web/tools/portal9-claims/README.md`.

### Indexes

#### DR-S-01 · Q1: a halted index is cleared only by the halt-clear tool
**M** · CODE · ★
- **Decision.** `npm run index:portal9-halt-clear -- --index … --reason … --confirm` reads the anchor three times on each
  endpoint, refuses unless the anchor is ≥ 32 blocks deep on chain 5042, writes an audit row in the same transaction and
  never moves a cursor; any other result keeps the halt (exit 3) and the fix is a rebuild.
- **Recorded.** M, 2026-10-06 (d): `PR144k:613-628`; `SL:439-443`. **Alternatives.** Rebuild only.
- **Risk accepted.** Halt-clear does not require the second endpoint; the operator name is self-asserted (site audit §4
  IX-L6). **Lives in.** `ark-web/tools/portal9-indexer/halt-clear.ts`.

#### DR-S-02 · Q2: optional second endpoint before an index halts
**M** · CFG · ★
- **Decision.** `PORTAL9_INDEX_CONFIRM_RPC_URL`, off by default, must differ from the primary; consulted only when the
  anchor changed; it withholds a halt only if it still has the stored hash and its head is within 32 blocks; otherwise
  the index halts.
- **Recorded.** M, 2026-10-06 (d): `PR144k:630-637`; `ark-web/tools/portal9-indexer/endpoints.ts`. **Reason.** A
  non-canonical chain-5042 endpoint could otherwise halt an index. **Risk accepted.** Off by default
  (`ark-web/DEPLOYING.md:236`: "optional but recommended"). Potato should set it in production.
- **(am) Update.** dRPC is retired (M, 2026-10-16; DR-OPS-41): the second endpoint is never `rpc.drpc.mainnet.arc.io`;
  under the official-endpoints rule it is `rpc.mainnet.arc.io` or the pinned paid node, whichever the primary is not
  (site spec AF-118, run C5).
- **(am-6) Update (run A8, 2026-10-21; site run C7, `a55e0c02`, P9 audit final AF-158).** With the paid node as the
  index primary, the second endpoint is **`rpc.mainnet.arc.io`** (the allowlisted endpoint the primary is not; #144
  refuses one equal to the primary), set as #144's own `PORTAL9_INDEX_CONFIRM_RPC_URL` (site spec §5, run C7
  `60d05ad3`). Run C5's reading "the DR-S-02 second endpoint is the paid node" is withdrawn in the site spec.

#### DR-S-03 · Q3: the events API stays public, with caps
**M** · CFG · ★
- **Decision.** `/api/portal9/events` stays public; one filter is required; the block span (`PORTAL9_EVENTS_API_MAX_BLOCKS`,
  default 50,000, ceiling 1,000,000) and page size (`PORTAL9_EVENTS_API_MAX_LIMIT`, default 100, ceiling 1,000) are
  capped; over-cap 400, misconfigured cap 503; responses `public, max-age=10`. It stays public although every
  claim-monitor finding can be recomputed from it (M, (g); `CLM:77-83`): the data is public on chain.
- **Recorded.** M, 2026-10-06 (d): `PR144k:639-662`. Whether M set the default numbers or the builder did: not
  recorded. **Risk accepted.** A halt can take up to 10 s to show behind a CDN (IX-L9).

#### DR-S-04 · Readers refuse a stale index
**B** · CFG
- **Decision.** Index-backed readers answer 503 when the index is older than `PORTAL9_INDEX_MAX_AGE_SECONDS` (default 900,
  60–86,400).
- **Recorded.** `ark-web/lib/portal9IndexHalt.ts:51-53`. **Risk accepted.** Pages 503 during a long catch-up.

#### DR-S-05 · A reorg behind the checkpoint halts the index; no rewind
**B** · CODE · ★
- **Decision.** A reorg behind the checkpoint halts durably; a lagging endpoint, wrong chain or stale commit never
  halts and never moves a cursor back. Recovery is DR-S-01 or a rebuild.
- **Recorded.** Site PR body (c) (`outputs/argus/PR144_BODY_2026-10-06c.md:45-46`). **Risk accepted.** Operator toil.

#### DR-S-06 · "Every Portal 9 event" = the 106 events the Portal 9 contracts emit
**B** (stated as a reading under "PRD conflicts: none new"; not confirmed by M) · CODE · ★
- **Decision.** Spec §8.5's "every Portal 9 event" is read as the contracts' own 106 events; ERC-20 Transfer / Approval
  and PoolManager Swap / Initialize are not indexed.
- **Recorded.** Site PR body (c) (`outputs/argus/PR144_BODY_2026-10-06c.md:19`, `:40-42`, `:95`).
- **Risk accepted.** The CTO payee-buy rule (R-CTO-7) needs Transfer and Swap; the CTO monitor design (DR-S-23) reads
  them itself. **Lives in.** `ark-web/lib/portal9EventCatalog.ts`.
- **Update (P9 audit final changes, session (al), 2026-10-16; AF-39, AF-94, CONFIRMED):** the site indexes ERC-20 Transfer and PoolManager Swap
  for launch tokens and pools (DR-S-37), on `portal9/audit-final-1-site`.
- **Update (session (al-2), 2026-10-17):** done on the site branch `portal9/audit-final-1-site`, `f16dec3f` (site spec §3.5,
  §3.2).

### Identity claims and the claim monitor

#### DR-S-07 · Claim states; Claimable is the live `owedTo`
**M** · CODE
- **Decision.** States: Claimable, Claimed, Dust claim, Never claimed; no "pending" (v2.4 removed the queue). Claimable
  is the live `owedTo` at the pinned finalized block, batched 50 tokens (≤ 100 calls) per multicall, cached
  `PORTAL9_CLAIMS_OWED_CACHE_MS` (default 10 s, ceiling 15 s).
- **Recorded.** M, 2026-10-06 (e): `SL:499-500`; `PR144k:534-549` (three states; "Dust claim" was added in (g),
  DR-S-14); batching `ark-web/lib/portal9IdentityOwedBatch.ts:80-94`. **Alternatives.** Pending as unsubmitted
  signatures; an event-derived estimate.

#### DR-S-08 · Signer services are out of scope for #144; signer-log reconciliation disabled
**M** · CODE · ★
- **Decision.** The site builds only the read model, the monitor, the API and the UI. The signer-log slot exists but is
  off (`PORTAL9_SIGNER_LOG_SOURCE` null; rule `signer-log-unmatched` disabled).
- **Recorded.** M, 2026-10-06 (e): `SL:498`; `PR144k:532`; `ark-web/lib/portal9SignerLogs.ts:9`, `:34-35`.
- **Alternatives.** Build the signers here. **Reason.** Who runs the signers is open (spec §13 ID1).
- **Risk accepted.** R-ID-11 (compare every claim with the signer logs) is unmet until the signers exist.

#### DR-S-09 · The claim monitor is event-only and sends no alerts
**M** · CODE · ★
- **Decision.** A rule set over the event index (claim without signer setup, claim without identity setup, amount
  mismatch, payment without claim, duplicate claim, change near claim, large claim opt-in, signer-log-unmatched off).
  The site sends no alerts; an external poller reads `GET /api/portal9/claims/anomalies` and advances to
  `judged.throughBlock`.
- **Recorded.** M, 2026-10-06 (e): `SL:501-504`; `PR144k:561-580`; `ark-web/lib/portal9ClaimMonitor.ts:168-178`.
- **Alternatives.** Wait for the signers; a webhook / Slack / Telegram target. **Risk accepted.** Nobody is alerted
  until Potato stands up the poller. Who runs the monitor is still open (spec §13 ID1, `SPEC:2281`; `SPEC:46`).

#### DR-S-10 · Large-claim threshold keyed by quote token, off unless set
**M** · CFG · ★
- **Decision.** `PORTAL9_CLAIM_LARGE_THRESHOLD_QUOTE_<quote>=<raw units>`; no USD figure; the old name is a
  configuration error (503).
- **Recorded.** M, 2026-10-06 (f): `CLM:34`; `ark-web/lib/portal9ClaimMonitor.ts:205-206`; `PR144k:471-474`.
- **Reason.** `Claimed.amount` is in quote units and R-ID-6 removed price reads. **Risk accepted.** Silent until
  Potato sets thresholds.

#### DR-S-11 · Change-near-claim window 600,000 blocks
**M** · CFG
- **Decision.** Default 600,000 blocks (~3.53 days at 0.5079 s; still 3 days at 0.432 s); cap 1,000,000.
- **Recorded.** M, 2026-10-06 (f): `ark-web/lib/portal9ClaimMonitor.ts:203-204`; `CLM:35`; `PR144k:476-481`.
- **Alternatives.** 7,200 blocks (~1 h); 520,000. **Reason.** Covers R-ID-7's 3-day reassign notice (`reassign`
  has no request event, so the rule sees the execution). **Risk accepted.** More medium findings.
- **Lives in.** `PORTAL9_CLAIM_CHANGE_WINDOW_BLOCKS`.

#### DR-S-12 · Monitor access: bearer token; JSON is bearer-only
**M** · CFG / CODE · ★
- **Decision.** The anomalies JSON needs `Authorization: Bearer <PORTAL9_CLAIM_MONITOR_TOKEN>` (≥ 32 printable
  characters, constant-time compare; unset or short 503, wrong 401; `private, max-age=10`). A session cookie never
  authorizes the JSON; no alias route.
- **Recorded.** M, 2026-10-06 (f) and (h): `CLM:33`, `:61-63`; `ark-web/integrations/README.md:26`; `PR144k:482-489`.
- **Alternatives.** Public; page flag only; cookie on the JSON. **Risk accepted.** The gate is not secrecy: the data is
  public (DR-S-03). The same token also gates the operator page and service health (DR-OPS-27).

#### DR-S-13 · Operator login: httpOnly cookie; limiter never locks out; page off by default
**M** · CFG / CODE · ★
- **Decision.** `POST /portal9/claims/monitor/login` exchanges the token for `__Secure-portal9_claim_monitor`
  (HttpOnly, Secure, SameSite=Strict, 8 h, HMAC keyed by the token, so rotating the token ends every session); Origin
  required (`PORTAL9_CLAIM_MONITOR_ORIGIN` when a proxy rewrites Host). Login failures are counted after the token
  compare (> 5 per caller or 30 global per 60 s → 429), so nobody can be locked out. The page is a 404 unless
  `PORTAL9_CLAIM_MONITOR_PAGE=1`; noindex, unlinked.
- **Recorded.** M, 2026-10-06 (g) cookie, (h) limiter, (e) page flag: `CLM:40-75`; `PR144k:303-317`;
  `ark-web/DEPLOYING.md:180`.
- **Alternatives.** HTTP Basic; proxy-only; limiting before the compare. **Reason.** Browsers send no bearer header on
  navigation; any block before the compare lets a spoofed caller lock the operator out.
- **Risk accepted.** No per-session revocation; no slowdown on guessing, so the token must be random (`openssl rand
  -hex 32`).

#### DR-S-14 · "Claimed" = the contract's `claimedFrom`
**M** · CODE
- **Decision.** Claimed = `IdentityClaims.claimedFrom(token)` read live at the `owedTo` block, when the key is the
  token's current identity or a key it inherited; a paid claim without the bit is "Dust claim (reassign still
  possible)". Keys that are not the current identity show "as a former identity" (M confirmed the wording, (h));
  zero-amount claims stay in history but never show Claimed; the identity read fails closed for the whole page if any
  token has no escrow or `minCrankRaw` 0 (builder, logged Low); `/api/portal9/claims/identity` stays public.
- **Recorded.** M, 2026-10-06 (g): `CLM:85-114`; `ark-web/lib/portal9ClaimMonitor.ts:126-131`, `:156-160`;
  `PR144k:330-345`. **Alternatives.** "Paid > 0" = Claimed (the earlier ruling, superseded). **Reason.** Amount > 0
  showed Claimed while the Safe could still reassign.

### Trading and launch UI

#### DR-S-15 · No relayer in v1
**M** · CODE · ★
- **Decision.** Argus runs no relayer, gas sponsor or submission service; users' wallets send every launch, trade,
  claim and approval. `launchWithPermit` stays callable by any address (a contract property). The spec passages that
  mention relayers are flagged, not rewritten.
- **Recorded.** `SPEC:428` and `SPEC:435-446` (§0.18 item 2, M, 2026-10-06); site PR body (b)
  (`outputs/argus/PR144_BODY_2026-10-06b.md:51-52`). **Alternatives.** A relayer later ("on Potato's list").

#### DR-S-16 · Gas figures are estimates; estimate after the typed-data signature
**M** · CODE
- **Decision.** The UI labels every pre-inclusion gas, gas-price and fee figure as an estimate; only the receipt is
  final. The launch gas estimate runs after the gas-free typed-data signature and before the transaction signature.
- **Recorded.** `SPEC:427` (§0.18 item 1); site PR body (b) (`outputs/argus/PR144_BODY_2026-10-06b.md:50`).
- **Reason.** A pre-signature estimate cannot reach the step-9 bind (the authorization is consumed in `collect`).

#### DR-S-17 · Trading UI: slippage 0.1–10% (default 1%), 60 s quote life
**M✓B** · CODE · ★
- **Decision.** Router path for single-asset launches, the Zap for basket launches, simulate before signing, slippage
  0.1–10% (default 1%), 60 s quote life, tax / surcharge behaviours shown, the R12 Q6 sell copy.
- **Recorded.** `SPEC:431` (§0.18 item 5); builder choice in (b), kept by M in (c)
  (`outputs/argus/PR144_BODY_2026-10-06c.md:58`); `ark-web/lib/portal9Trade.ts:50-53`.
- **Risk accepted.** None stated. Not configurable: constants in code.

#### DR-S-18 · Zap address from configuration pinned to the manifest
**M** · CFG · ★
- **Decision.** `NEXT_PUBLIC_PORTAL9_ZAP_ADDRESS` is a copy of `.line.Zap` (DR-D-14); the site checks the wiring with
  `isReserved` and the Zap's `poolManager` and `basketFactory`; the event index checks the Portal's `Wired` event.
- **Recorded.** M, 2026-10-06 (c): `PR144k:666-669`; `ark-web/DEPLOYING.md:176`. **Alternatives.** A Portal getter in
  a later line. **Risk accepted.** The FeeRouter address would also pass the check (an exact-approval prompt, then a
  failed simulation, no loss; Funds L1).

#### DR-S-19 · Trading builder defaults
**B** · CODE
- **Decision.** No exact-out buy or sell; exact approvals only (Permit2 allowance expires after 30 min); deadline from
  chain time; 660k gas headroom on unbonded non-USD launches; Zap pools decoded by the venue kind registered in the
  QuoteRegistry, unsupported kinds refused per pool.
- **Recorded.** Site PR body (b) (`outputs/argus/PR144_BODY_2026-10-06b.md:16`, `:30-31`) and (f) (`PR144k:441-455`);
  `ark-web/lib/portal9Trade.ts:388`.

#### DR-S-20 · Feature flags default off
**B** · CFG · ★
- **Decision.** `PORTAL9_LAUNCH_ENABLED`, `PORTAL9_TRADING_ENABLED` (exactly "1"), `PORTAL9_CLAIMS_ENABLED`,
  `PORTAL9_CLAIM_MONITOR_PAGE`: default off, read per request on the server; `NEXT_PUBLIC_PORTAL9_*` read at request
  time, no build argument. None is a security boundary.
- **Recorded.** `PR144k:675-686`; `ark-web/DEPLOYING.md:160-180`. **Risk accepted.** The launch and claims switches
  affect page loads only (OPS-L3).

#### DR-S-21 · The site shows the decoded launch details before a permit signature
**M** (requirement) · CODE · ★
- **Decision.** §8 gains an off-chain requirement: before it asks for a `launchWithPermit` signature, the site shows
  the decoded launch details (the wallet sees only an opaque nonce or witness).
- **Recorded.** `SPEC:382` (IA1 Q4). **Conflict.** The site audit's logged Low Funds I1 says the preview does not echo
  payout, identity or recipient (`ark-web/PORTAL9_SITE_PRE_HANDOFF_AUDIT_2026-10-06.md`, §4). Inconsistency 7.
- **RESOLVED by site session (l)** (`[SITE]` `0ccfbe40` records it; `2a9b75f2` on top): the decoded launch preview
  shows payout, identity and recipient and gates every `launchWithPermit` signature (code `c1edcb33`, round fixes
  `a0fdc5ca`, `90407810`); Funds I1 marked fixed.

### CTO monitor

#### DR-S-22 · CTO monitor deferred to a follow-up PR
**M** · CODE · ★
- **Decision.** Not built in #144; it ships in a follow-up PR. Building starts when M answers three spec questions:
  the inactivity window, who sends the 3-day notice, and whether IDENTITY launches are included.
- **Recorded.** M, 2026-10-06 (h) "DEFERRED" (`ark-web/tools/portal9-cto-monitor/README.md:3`); M, 2026-10-07 follow-up
  PR (`ACL:255`). **Risk accepted.** No CTO monitoring at launch: the R-CTO-7 payee-buy check does not exist.

#### DR-S-23 · CTO monitor design decided; "buy monitor" dropped
**M** · CODE · ★
- **Decision.** Ingestion by two array filters (ERC-20 Transfer and PoolManager Swap), chunked when a provider caps the
  array; output a page plus JSON behind `PORTAL9_CLAIM_MONITOR_TOKEN`, JSON bearer-only. **"Buy monitor" is dropped as
  a separate feature**: the payee-buy rule (R-CTO-7) lives inside the CTO monitor.
- **Recorded.** M, 2026-10-06 (h): `ark-web/tools/portal9-cto-monitor/README.md:5-11`.
- **Alternatives.** A Transfer filter plus a receipt per hit; per-launch filters; a large-buy feed. **Reason.** ~+120
  `eth_getLogs` an hour, flat in the number of launches; "buy monitor" was undefined in the spec. **Risk accepted.** No
  large-buy feed; provider array caps unmeasured.

### Integrations

#### DR-S-24 · DefiLlama: forfeits stay under holder dividends
**M** · CODE
- **Decision.** Pool forfeits (`PoolMarked.forfeitRaw`) stay under holder dividends (accrual basis); retired carry dust
  is not re-booked.
- **Recorded.** M, 2026-10-06: `ark-web/integrations/README.md:23`. **Alternatives.** A negative-adjusted line.
  **Risk accepted.** The holders line overstates and revenue understates if a pair is marked late.
- **Update (P9 audit final changes, session (al), 2026-10-16; AF-77; M's I11 ruling, as `R2 J1` restates it): an open reporting item: "Fix later:
  the DefiLlama adapter labels forfeits as dividends; on chain they go to the platform."** Reporting only; spec v2.31
  §15 and §8.

#### DR-S-25 · DefiLlama: the 80% buyback leg is ProtocolRevenue
**M** · CODE
- **Decision.** The buyback leg stays `ProtocolRevenue`, not `HoldersRevenue`, until buybacks are an on-chain mechanism.
- **Recorded.** M, 2026-10-06: `ark-web/integrations/README.md:24`. **Reason.** Buybacks are manual, from a plain wallet
  (DR-C-02).

#### DR-S-26 · Integrations: basket valuation; local only; GeckoTerminal unverified
**M** (submission, GeckoTerminal) / **B** (valuation) · CODE
- **Decision.** Basket quotes reported in constituents at `unitAmounts / 1e18`, rounded down like `redeem` (builder).
  Nothing is submitted; submission is M's call after deploy; Portal 9 addresses stay null until the mainnet manifest
  exists. GeckoTerminal coverage of Arc: "unverified; M to check"; no external contact.
- **Recorded.** `ark-web/integrations/README.md:5`, `:27`, `:58-60`.

### Site risks accepted or open

#### DR-S-27 · Residual site Lows logged, not fixed
**B** · CODE · ★
- **Decision.** Logged: opening-buy `minTokensOut` defaults to 0 (Funds L2); USDC trades reserve no gas (L3); the
  creator signs an opaque digest (I1, see DR-S-21); public index routes have no rate limit (API-L3); CSP
  `script-src 'unsafe-inline'`, no HSTS; `npm audit` 1 High (`ws` under the unwired WalletConnect).
- **Recorded.** `ark-web/PORTAL9_SITE_PRE_HANDOFF_AUDIT_2026-10-06.md` §4. Not shown to M one by one (as far as the
  record shows).
- **Update (P9 audit final changes, session (al), 2026-10-16; AF-36, AF-95, CONFIRMED): the four site Lows are fixed** (the opening buy's
  minimum out, DR-S-36; CSP without `unsafe-inline`; HSTS on; the unwired WalletConnect dependency carrying `ws`
  removed): DR-S-38, on `portal9/audit-final-1-site`.
- **Update (session (al-2), 2026-10-17):** done on the site branch `portal9/audit-final-1-site`, `44f4a2dc` (site spec §2.1,
  §3.6, Appendix B.5).

#### DR-S-28 · No server log line or error response carries a secret
**M** · CODE · ★
- **Decision.** M answered the (k) questions: fix now. One helper (`ark-web/lib/serverLog.ts`) prints a fixed message
  plus the error class; every route that logged whole errors uses it; a guard test pins it; the five `tmp-*.mts` files
  are deleted and ignored. Fixed in `[SITE]` `325b878e` (after this register's `[SITE]` pin `306a0c6b`).
- **Recorded.** `PR144k:12-58` ("New in this push (k, part 2)"), `PR144k:101-103`.
- **Risk accepted (logged Lows).** Provider error text still passes through plain Errors; a `user:pass@`
  `ARC_RPC_URL` would reach Next's own logger through an uncaught server-component error.
- **Was open for M** (`PR144k:52-54`): drop the `NEXT_PUBLIC_ARC_RPC_URL` server fallback and reject a `user:pass@`
  `ARC_RPC_URL` at startup; add `.env` and `.env.production` to `.gitignore`. **RESOLVED by site session (l)** on
  `codex/argus-portal9-site` (`0ccfbe40` records it, Part 1; `2a9b75f2` on top): no server fallback to
  `NEXT_PUBLIC_ARC_RPC_URL`; credentialed or malformed RPC URLs refused at start (`lib/serverRpcEnv.ts`); `.env` and
  `.env.*` ignored (code `c1edcb33`, round fixes `a0fdc5ca`, `90407810`).

#### DR-S-29 · A claim signed with the cold identity key is an anomaly; the claim monitor must flag it
**M** · CODE · ★
- **Decision.** M, 2026-10-07 (Q-27-5; spec v2.27 §0.19 answer 9, R-ID-11): under option A the cold third key
  (`addresses.identityColdSigner`) never signs in normal operation, so any `Claimed` whose signatures include it is
  an anomaly and the claim monitor must flag it.
- **Open build item.** Flagging needs the signers recovered from each claim's calldata (`claim(c, sigs)`, recovered
  against `claimDigest(c)`; `src/ArgusV6IdentityClaims.sol:180`, `:345`) in the site's claim monitor
  (`[SITE]` `ark-web/lib/portal9ClaimMonitor.ts`). The monitor is event-only today (DR-S-09) and signer-log
  reconciliation is disabled (DR-S-08). **Deferred to the follow-up PR with the CTO monitor** (DR-S-22).
- **Risk accepted until then.** Nothing flags a cold-key claim; its other anomaly rules still run. Who runs the
  monitor is still open (spec §13 ID1).
- **How to change.** CODE in the follow-up PR.
- **Restated for three independent services (session (al-2), 2026-10-17; AF-84; M's I4 ruling, AF-01).** Option A is withdrawn, but the
  rule stands: one of the three signing services holds the backup key (`addresses.identityColdSigner`, one of
  `line.identitySigners.signers`), which **does not sign in normal operation**; the other two services sign every
  claim. Any `Claimed` whose recovered signers include the cold key is an anomaly the claim monitor flags
  (`cold-key-claim`, site spec §3.3). Owner of the flag: whoever runs the three services (AF-34 (c), DR-S-34). The
  build is still the follow-up PR's; which key is the cold one is a deploy input (DR-OPS-40). With independent services a
  cold-key claim means the backup service signed: either a breach of that service or a recovery in progress.

### Vesting vault UI (session (aa))

#### DR-S-30 · E19: what the site shows for the vault
**M** (final; not listed in (x)) · CODE · ★
- **Decision.** (a) The launch form: a "Lock my opening buy" toggle, type (a) date or type (b) cliff + interval + count, the beneficiary field (pre-filled, with the "fixed forever" warning) and a live preview from `checkSchedule` / `vestedAt`. (b) The token page: a **"Dev supply locked"** badge (amount, % of supply, next unlock, schedule) from the launch's `Locked` and `getLock` / `releasable`; never called a burn. (c) The beneficiary's locks (`locksOf`) and a Release button. (d) "Lock tokens" for any token, with the `exclusionStatus` warning for non-Portal-9 tokens.
- **Status.** Not built: the site is PR #144. **Recorded.** Spec v2.30 §0.22 A (E19); design E19.
  **G5 (2026-10-12):** delivered as part of the site spec for Potato (DR-S-31).

#### DR-S-31 · G5: the site is a spec for Potato
**M** (2026-10-12, final) · DOC · ★
- **Decision.** The site is a SPEC for Potato: the `ark-web` UI is frozen; the portable logic and the dev-lock /
  lane-removal changes go into a spec that Potato ports into `arguspad` (Potato owns the site there: Potato,
  2026-10-09 Q1). The spec is written in the site window on branch `portal9/site-spec`, not on this branch.
- **Recorded.** Spec v2.30 §0.22 A (G5); `POTATO_HANDOFF.md` (0.5) row 13; tree §6.

#### DR-S-32 · RA-S-1…RA-S-5: the site spec's re-audit corrections
**M** (2026-10-13, keeper / site re-audit ruling 4) · DOC
- **Decision.** All five fixed in the site spec:
  - RA-S-1: X17's fix names the launch companion indexer, which must read the vault's `Locked` log from the launch
    receipt (address = vault, topic0 = `Locked`, topic2 = token, `depositor` = the Portal).
  - RA-S-2: D-1's last sentence is published only while the keeper's `/status` `c9` shows `watching: true`, a Portal 8
    source and a complete census, re-checked on each keeper P9 / P8 config change.
  - RA-S-3: Appendix A's `NothingToRelease` message branches on `getLock`.
  - RA-S-4: §5 states 54 distinct values, 55 checks.
  - RA-S-5: the ~542,500 latch threshold is for a single hop; the headroom rule covers two hops.
- **Recorded.** `origin/portal9/keeper-followup` @ `f2c99fbc`: `REAUDIT_KEEPER_SITE.md` RA-S-1…RA-S-5 (Disposition); `origin/portal9/site-spec` @ `d5ea6a6d` (the Zap-buy wording `7c226ee8`): `docs/portal9/site/SITE_SPEC_FOR_POTATO.md`
  §1.7, §4, §5, §6.1, §6.4, §7 X17; `APPENDIX_A_ERRORS.md` A.2.

#### DR-S-33 · DR-C-95 on the site: every Zap call ≥ 2,300,000 gas (buys included); Universal Router routes ≤ 2 hops
**M** (2026-10-13, option D; Zap buys 2026-10-14, final) · CODE (the port) / CFG (the value) · ★
- **Decision.** The site sends every Zap call, sells and buys, with gas = `max(estimate × 12/10 + headroom,
  PORTAL9_ZAP_MIN_GAS)`, `PORTAL9_ZAP_MIN_GAS` = **2,300,000** (a named value; refused, never sent lower, if the launch
  gas ceiling is below it). Universal Router routes through a Portal 9 pool use at most two hops (the pool first or
  last). The contract side is DR-C-95.
- **Why.** At 204,000 the worst Zap sell (three legs, paying USDC) reverts at 40 of 71 gas limits between its estimate
  and 3,000,000 when the registry burns its stipend; 2,300,000 is where it completes. Buys (198,995) are covered
  without the 20% margin, so the floor covers them too (M, 2026-10-14).
- **Alternatives.** Not recorded at the time: floor sells only (the site spec's wording until `7c226ee8`).
- **Recorded.** `origin/portal9/site-spec` @ `d5ea6a6d` (the Zap-buy wording `7c226ee8`): `SITE_SPEC_FOR_POTATO.md` §0, §1.7, §5, §6.1, §6.2 O3, §6.4, §7 X8; `APPENDIX_B_PR144_LOGIC.md`
  B.1, B.6; register DR-C-95.

#### DR-S-34 · The three off-chain monitors: the keeper's alerts are the alerting path; claim alerts through the webhook; owners named
**M✓B (CONFIRMED 2026-10-16, AF-34)** · DOC / CODE (keeper) · ★
- **Decision.** (a) The site spec lists the keeper's alerts (low pool liquidity, CTO inactivity, every claim) as the alerting path; (b) the claim monitor alerts through the keeper's webhook; (c) whoever runs the three independent signing services owns the cold-key flag and the signer-log reconciliation; (d) a first claim to a fresh recipient is a warning, three identities claiming to fresh recipients within an hour is critical.
- **Recorded.** `R2 J6`, S1; site branch; keeper `8cf5f409`. `audit/P9_AUDIT_FINAL_CHANGES.md`; session (al), 2026-10-16, `portal9/audit-final-1`.
- **Reason.** An identity drain looks exactly like a burst of first claims to fresh recipients (RV1 D3).
- **Update (session (al-2), 2026-10-17):** the burst count is 3 (M, 2026-10-17; site `aef29082`; keeper `8cf5f409`,
  `IDENTITY_BURST_IDENTITIES = 3`, `IDENTITY_BURST_WINDOW_S = 3_600`). Done: site `d4c6622e` ((a)–(d)), `aef29082`;
  keeper `8cf5f409` ((b), (d)). **Accepted as is (the dev team, 2026-10-17):** the keeper treats a recipient as fresh
  unless a claim the keeper recorded paid it, while the site spec also counts earlier indexed `Claimed` and
  `IdentityPaid`; the keeper's fresh set contains the port's, so the keeper raises at least every alert the port does.

#### DR-S-35 · The port's defaults: `maxSeedQuote` = live seed × 1.02; `maxLaunchFee` = the on-chain fee at signing
**M✓B (CONFIRMED 2026-10-16, AF-35)** · CODE (site) · ★
- **Decision.** The site spec writes in the Permit2 approval step, the "zap first" step for basket seeds and the trade path (Appendix B), with these defaults.
- **Recorded.** `R2 J6`, S4; site branch. `audit/P9_AUDIT_FINAL_CHANGES.md`; session (al), 2026-10-16, `portal9/audit-final-1`.
- **Reason.** 2% headroom covers price movement between signing and sending; the launch fee is exact.

#### DR-S-36 · The opening buy's `minTokensOut` is its quote less the site's slippage, with or without a dev lock
**M✓B (CONFIRMED 2026-10-16, AF-36)** · CODE (site) · ★
- **Decision.** Never 0 (was 0 even with a dev lock, DR-S-27 Funds L2).
- **Recorded.** `R2 J6`, `R2 J1` I11; site branch. `audit/P9_AUDIT_FINAL_CHANGES.md`; session (al), 2026-10-16, `portal9/audit-final-1`.
- **Reason.** A zero minimum on a creator's own opening buy is a free sandwich.

#### DR-S-37 · The site's head is latest − 32; ERC-20 Transfer and PoolManager Swap are indexed
**M✓B (CONFIRMED 2026-10-16, AF-39, AF-94)** · CODE (site)
- **Decision.** The spec states latest − 32 (not "finalized"); the indexer adds Transfer and Swap for launch tokens and pools.
- **Recorded.** `R2 J6`, `J9`; DR-S-06; site branch. `audit/P9_AUDIT_FINAL_CHANGES.md`; session (al), 2026-10-16, `portal9/audit-final-1`.
- **Reason.** The CTO monitor needs them (R-CTO-7; DR-S-23 reads them itself today).

#### DR-S-38 · The site's four logged Lows are fixed
**M✓B (CONFIRMED 2026-10-16, AF-95)** · CODE (site)
- **Decision.** Minimum out per DR-S-36; CSP without `unsafe-inline` (nonces); HSTS on; the unwired WalletConnect dependency that carries `ws` removed.
- **Recorded.** DR-S-27; site branch. `audit/P9_AUDIT_FINAL_CHANGES.md`; session (al), 2026-10-16, `portal9/audit-final-1`.
- **Reason.** Each fix is small, and the port starts clean rather than inheriting known Lows.

## Keeper (PR #142, `keeper/`)

`HO` and `AS2` are at `[KFIX]` `b821d65c`. Spec §8.4 (the interim keeper, `SPEC:1969-2003`) is the PRD text the
keeper fills or departs from.

#### DR-K-01 · O-15: sign every Portal 9 send at `KEEPER_MAX_GAS`
**M** · CODE (behaviour) / CFG (value) · ★
- **Decision.** Keep signing P9 sends at exactly `KEEPER_MAX_GAS`, not at estimate × margin.
- **Recorded.** M, 2026-10-06 (h): `HO:371-379` (§A item 1); `AS2:398` (O-15 is the audit's optimisation ID, not a
  Global Keeper PRD open item), `AS2:696`.
- **Alternatives.** Estimate × margin (~1.3 × 100k per send instead of 3M). **Reason.** Arc charges gas used, not the
  limit; the bond refresh needs headroom (the site's Arc-fork e2e: estimate × 1.2 gave no `BondLevelUpdated`, +660k
  did). **Risk accepted.** Each lane must hold `KEEPER_MAX_GAS` × gas price per send (0.0825 USDC at market, 0.375 at
  the 125 gwei ceiling); "charged on gas used" was not measured on an Arc receipt (`HO:375-376`).
- **Departs from** spec §8.4 "planned gas plus a margin" (`SPEC:1987`).
- **Lives in.** `keeper/src/core/sender/index.ts`; env `KEEPER_MAX_GAS`.

#### DR-K-02 · `eth_simulateV1` at the exact signed gas is the mandatory P9 preflight
**B** (no M ruling found) · CODE · ★
- **Decision.** No `eth_call` fallback; with no endpoint serving `eth_simulateV1`, P9 stops with a critical
  `rpc:simulate-unsupported`; no per-method routing (an endpoint answering -32601 is skipped for that method).
- **Recorded.** `HO:176-189`; `[KFIX]` `keeper/src/core/rpc/pool.ts:1126-1132`; audit fix D-3 (`AS2`).
- **Alternatives.** Enable the method on QuickNode, or append a second endpoint that serves it (`HO:176-189`).
  **Reason.** Verifies completion at the exact signed ceiling. **Risk accepted.** If QuickNode lacks it, P9 does not run;
  a non -32601 error reads as "serving" and P9 fails per launch (`HO:168`).
- **Departs from** spec §8.4 "simulate every crank with `eth_call`" (`SPEC:1997`).
- **(u)** The acceptance rule for an `eth_call` fallback against §8.4 is **OPEN (owner)** (DR-K-13).

#### DR-K-03 · The 4th reorg recovery of one subject within 60 min is refused
**M** · CODE · ★
- **Decision.** A critical `p9-reorg-loop:*`; kind `discovery` stops P9 discovery, planning and sending for every launch
  (monitors and in-flight settlement continue). "Accepted by design."
- **Recorded.** M, 2026-10-06 (h): `HO:387-389`, `HO:278`; `AS2:700`. The alert-outlives-cause gap (H-2) was fixed by the
  builder on 2026-10-07 (`keeper/scripts/reorg-alert-clear.ts`), not ruled on by M.
- **Reason.** Four real reorgs an hour on Arc is unexpected; the usual cause is endpoints on different forks. **Risk
  accepted.** One flapping endpoint can halt all of P9 for up to about an hour.
- **Lives in.** `keeper/src/modules/p9/reorg.ts` (`REORG_RECOVERY_LIMIT` 3, window 3,600,000 ms); no env knob.

#### DR-K-04 · Reorg quarantine (H22a, H22c) and how it is cleared
**M** · CODE · ★
- **Decision.** A reorg that replaces or removes a launch quarantines that one launch (P6/P7 by H22a; P9 by H22c, under
  the same reorg rate limit); nothing is deleted; a critical alert names the index and "both hashes" = the keccak-256 of
  the old and new launch records; the operator clear is keyless. Bulk clear files one verified request per launch
  (`--all [--portal]` skips launches with a pending request; a `--token` list is all-or-nothing). A P9 record changed in place clears only with
  `--ack-record-change` (bound to the new record's keccak, single launch, refused in bulk and for P6/P7).
- **Recorded.** M, 2026-10-06 (b), (c), (d): `HO:575-578`, `:587-597`, `:602-612`; L-R2-1 and bulk behaviour `HO:838`.
- **Alternatives.** Delete the launch's state; block-hash pairs (impossible: P6/P7 records no per-position block hash).
- **Risk accepted.** A divergent fork's read can quarantine with no rate limit on the P6/P7 path (L-R2-1); the operator
  inspects two records by hand.
- **Lives in.** `keeper/src/core/registry/quarantine.ts`, `keeper/src/modules/p9/quarantine.ts`,
  `keeper/scripts/registry-quarantine.ts`.

#### DR-K-05 · H14: the mempool-conflict check is best-effort
**M** · CODE · ★
- **Decision.** When the endpoint does not serve the `pending` tag the check is skipped (`pending: null`); the
  capability flag and deferral on transient errors wait until H14 is measured on Potato's endpoint.
- **Recorded.** M, 2026-10-06: `HO:579-581`. **Risk accepted.** A transient failure is not distinguished from an
  unserved tag, so the foreign-pending guard can be silently skipped.

#### DR-K-06 · Finalized-block pin deferred until the paid endpoint is measured
**M** · CODE · ★
- **Decision.** The finalized tag is measured and shown, not used; the pin is built only after Potato's endpoint is
  measured.
- **Recorded.** M, 2026-10-06 (c): `HO:594`; `AS2:637`. **Risk accepted.** Reorg recovery fires on endpoint faults a pin
  would bench.

#### DR-K-07 · Gas price ceiling and fee bump
**B** · CFG / CODE · ★
- **Decision.** Ceiling 3–5× the measured market (75–125 gwei); legacy type-0 transactions; +15% fee bump. H15/H16 are
  code defaults awaiting measurement.
- **Recorded.** `HO:120`; audit K-1 (`HO:639-641`). **Risk accepted.** A ceiling below market sends nothing, by design.
- **Lives in.** env `KEEPER_MAX_GAS_PRICE_WEI`; `keeper/src/core/sender/index.ts` (`bumpPct: 115`).

#### DR-K-08 · Step-3b results accepted as they are
**M** · CODE
- **Decision.** Accepted: a 300-item burst drains in 79.1 s (target ≤ 60 s); steady RSS above 300 MiB in chaos runs (peak
  379 MiB); average gas per action +22–51% at 50 launches (per-call minimum unchanged within 12 gas).
- **Recorded.** M, 2026-10-06 (h): `HO:380-386` (§A item 2); `AS2:697-699`. **Reason.** 60 s was a stretch target; the
  host has 24 GB; more first-time storage writes. **Risk accepted.** Memory growth measured only up to 150 launches.

#### DR-K-09 · Keeper behaviour the spec relies on
**M** · CODE
- **Decision.** The keeper simulates every crank and never sends one that would revert (a blocklisted escrow, DR-C-33);
  it alerts when a bucket backlog exceeds the θ/2-equivalent of depth; it does **not** alert when LIQUIDITY skips ROOM
  after a room-bound BUY in the same block.
- **Recorded.** `SPEC:268` (R14 Q1), `SPEC:175` (Q-B4), `SPEC:222` (R10c Q3).

#### DR-K-10 · Portal 8 failover crank off; optional P9 bond refresh off
**B** (P8 per the keeper PRD's O5 recommendation) · CFG · ★
- **Decision.** Both off by default; the team decides (H12, open).
- **Recorded.** `HO:534` (H12), `:864`; `GKPRD:478` (O5). **Lives in.** `p8.yaml` `params.failover.enabled`, `send.json`.
- **Update (P9 audit final changes, session (al), 2026-10-16; AF-03, AF-25): **the bond refresh is OFF at deploy by M's ruling (2026-10-16, per
  `R2 J3`; §2 D-1)**, no longer a builder default: the longer badge lag is accepted (spec v2.31 I-15, §15: 11.4% of swaps
  read-capable, 35 s median gap, 266 s in the worst tenth). The deploy's p9 module YAML leaves `params.bondRefresh`
  absent or `enabled: false`; switching it on later is config only (Q-19 answered "Off (M, 2026-10-16)"). The basket
  refresh's proof is fixed anyway (AF-20, keeper `2ea22531`). **The Portal 8 failover at cutover is decided** (no
  longer "team decision"): on, with the cutover preflight (DR-K-18, AF-25).
- **Update (session (al-2), 2026-10-17; the keeper runs B, B2, B3 on `portal9/audit-final-1-keeper`):** the basket proof fix is
  `2ea22531` (AF-20). At cutover, the failover is configured from runbook §B step 0: `p8.yaml` `mode: CRANK`,
  `send: true`, `params.failover.enabled: true` with a non-empty `teamDecision` and `floors`; `send.json` `p8: true`;
  `KEEPER_SEND=1` (DR-K-18, `34f0fa6a`). The bond refresh stays off: `p9.yaml` `params.bondRefresh` absent or
  `enabled: false`, no keeper default changed in runs B, B2 or B3. Once the keeper sends, the hand-off check that
  applies is `handoff-check --post-deploy` (DR-K-21).

#### DR-K-11 · Logged keeper Lows
**B** · CODE
- **Decision.** Logged, not fixed: R6 (no retry on "header not found" in the same call), R2-3, R2-4, the R2-2 sibling,
  R1-L7 and R2-L4 (hand-off fixes); A-4 not met (receipts hidden 60 s).
- **Recorded.** `AS2` §9 (`:629-638`); `HO` §B.1; A-4: `AS2:547`, `:671`.

#### DR-K-12 · Which document governs the keeper
**M** (2026-10-07, Q-27-1) · SPEC · ★
- **Decision.** **The Global Keeper PRD governs the Portal 9 keeper; spec §8.4 is the interim Portal 9 coverage, which
  the PRD supersedes where they differ** (M, 2026-10-07). So DR-K-01 (gas limit), DR-K-02 (`eth_simulateV1`
  preflight) and DR-OPS-23 (16 keys) stand over §8.4's text.
- **Recorded.** `GKPRD` line 384 (§7.4: it replaces §8.4); spec v2.27 §0.19 answer 5 and the note at §8.4's head
  (session (n)). Inconsistency 8, resolved.

#### DR-K-13 · The keeper's `eth_call` fallback versus spec §8.4: degraded mode only
**M** (2026-10-12, final) · CODE · ★
- **Decision.** The `eth_call` fallback to the mandatory `eth_simulateV1` preflight (DR-K-02) is allowed **only as a
  degraded mode with a critical alert, never as normal operation**, as built in PR #145 (`1000dcd2` "Keeper D1:
  eth_call fallback for unsupported eth_simulateV1 + alerts", `b0e5c962` "back off silent no-ops while the eth_call
  fallback is active").
- **Was.** OPEN (owner): the acceptance rule against §8.4's "simulate every crank with `eth_call`" (spec v2.29 §0.21).
- **Recorded.** Spec v2.30 §0.22 A (K13), §0.21, §8.4, §8.4b, §13 K-FB.

#### DR-K-14 · RA-K-1: a nonce waiting behind a closed module gate raises `module-gated` per nonce; only an explicit `false` cancels
**M** (2026-10-13, keeper re-audit ruling 2) · CODE · ★
- **Decision.** Only `"<module>": false` in `send.json` cancels a module's pending nonce (R2-K-5, kept). Every nonce
  waiting behind a gate closed any other way (the key removed, an invalid file, a module config not `CRANK`, the P8
  live gate, hub top-ups off, the holder policy) raises `module-gated:<chain>:<wallet>:<nonce>`: warn on the first tick,
  **critical** once it has waited the lane's stale window (`dropMs` × (`maxRebroadcasts` + 2), 2 min at the defaults),
  naming the module and the reason; resolved when the nonce resolves. A cancel the lane has already decided on
  (quarantined, superseded, switched off) follows the global switch only.
- **Why.** RA-K-1 (Medium): such a nonce waited forever and the lane took no new work for any module, with no alert.
- **Alternatives.** Not recorded at the time: cancel on every closed gate (rejected by R2-K-5's "explicit OFF only").
- **Recorded.** `origin/portal9/keeper-followup` @ `f2c99fbc`: `docs/portal9/audit/round2/REAUDIT_KEEPER_SITE.md` RA-K-1 (Disposition); `keeper/HANDOFF.md`
  "Re-audit fixes" (the table of changes that leave a lane waiting) and the alert catalogue row `module-gated`;
  `9b63da7a`; `keeper/test/reaudit-ra-k.test.ts`.

#### DR-K-15 · `module-gated` also goes critical when ALL sending is stopped (`"send": false` or `KEEPER_SEND=0`): accepted as built
**M** (2026-10-14, final) · CODE · ★
- **Decision.** Accepted as built and documented. With `"send": false` in `send.json`, or `KEEPER_SEND=0`, a nonce
  already pending waits (a decided cancel waits too: nothing signs) and raises `module-gated:…` with the reason
  "send.json send is not true" / "KEEPER_SEND is off", critical after the stale window.
- **Consequence.** An operator who stops all sending while nonces are pending gets one critical alert per pending
  nonce after ~2 minutes. It is expected, not a fault; it resolves when sending resumes and the nonce resolves.
- **Alternatives.** Not recorded at the time: exempt the global switch from `module-gated` (silence while stopped).
- **Recorded.** `origin/portal9/keeper-followup` @ `f2c99fbc`: `keeper/HANDOFF.md` "Re-audit fixes", the row `"send": false`, or `KEEPER_SEND=0`; M's ruling
  3 of 2026-10-14 (session log (aj)).

#### DR-K-16 · RA-K-2…RA-K-5: C9 watch off is critical; wrong Portal 8 params are critical; unknown-pool updates pruned; the head refresh throttled
**M** (2026-10-13, keeper re-audit ruling 3) · CODE
- **Decision.**
  - RA-K-2: with the P9 module OFF the C9 watch is off; that is the critical condition `c9:not-watching` (`/status`
    `c9.alert`).
  - RA-K-5: `c9:p8-unwatched` (critical) also when `p8.yaml`'s portal has no code, or when the census scanned to the
    head and found no launch.
  - RA-K-3: kept updates on unknown pools are pruned by age (1,209,600 blocks, once the Portal 8 census is complete)
    and a hard cap (10,000, newest kept); counts on `/status` `c9.unknownPoolUpdatesPruned`.
  - RA-K-4: the head refresh never runs on a `-32005` answer, is single-flight per endpoint and runs at most once per
    second per endpoint.
- **Recorded.** `origin/portal9/keeper-followup` @ `f2c99fbc`: `REAUDIT_KEEPER_SITE.md` RA-K-2…RA-K-5 (Disposition); `keeper/HANDOFF.md` "Re-audit fixes";
  `0aa8924c` (RA-K-2, -3, -5), `4d9bb5af` (RA-K-4); `keeper/test/c9-protocol-fee.test.ts`, `keeper/test/keep-34.test.ts`.

#### DR-K-17 · A keeper crank of any mode needs a valid alert webhook; the hand-off check requires disclosure D-1's five conditions
**M✓B (CONFIRMED 2026-10-16, AF-24)** · CODE (keeper) · ★
- **Decision.** Every crank mode refuses to start without a valid webhook (G-8 widened from SEND=1); `scripts/handoff-check.ts` fails, naming each, unless D-1's five operating conditions hold (webhook, P9 module on, the P9 deployment bound, a valid monitor policy, a Portal 8 source). `DISCLOSURES.md` D-1 states them.
- **Recorded.** `R2 J5`; keeper branch `portal9/audit-final-1-keeper` `441e3814`; `DISCLOSURES.md` D-1 (`16906f6b`). `audit/P9_AUDIT_FINAL_CHANGES.md`; session (al), 2026-10-16, `portal9/audit-final-1`.
- **Reason.** The disclosure promises monitoring, so the code guarantees its preconditions rather than the text hedging them.
- **Update (session (al-2), 2026-10-17; AF-24, AF-24b, AF-24c):** D-1's five conditions, by the names the check prints:
  `webhook` (a valid `operations.json` `webhookFile`), `p9-module-on` (`p9.yaml` `mode: MONITOR` or `CRANK`),
  `p9-deployment` (the P9 params bind the deployment: portal, line addresses, `deploymentBlock`, `floorRaw`),
  `p9-monitor` (`p9MonitorFile` set and valid), `p8-source` (`p8.yaml`, any mode, with `params.portal` and
  `params.fromBlock`). `handoff-check.ts` has three modes (DR-K-21): `--pre-deploy` checks `webhook` and `p8-source`
  and lists the other three as deferred (`c7d2804e`); the full mode checks all five and refuses any sending config;
  `--post-deploy` checks all five and accepts a sending config (`738fc15a`).

#### DR-K-18 · Portal 8 failover crank on at cutover; the old keeper stoppable only after the cutover preflight
**M✓B (CONFIRMED 2026-10-16, AF-25)** · CODE (keeper) / DOC · ★
- **Decision.** At cutover the new keeper's P8 failover crank is on, and `cutover-compare.ts preflight` says `oldKeeperStoppable: true` only after the P8 module was live (not `module-gated`) for a full pass. Runbook §10 gives the order.
- **Recorded.** `R2 J5`, K2; keeper `34f0fa6a`; runbook §10 (`eab9113d`). `audit/P9_AUDIT_FINAL_CHANGES.md`; session (al), 2026-10-16, `portal9/audit-final-1`.
- **Reason.** Stopping the old keeper with the failover off leaves Portal 8 launches uncranked with no alert (RV1 §4, I10 cutover).
- **Update (session (al-2), 2026-10-17; AF-25, keeper `34f0fa6a`):** `node /app/scripts/cutover-compare.ts preflight` prints
  `oldKeeperStoppable: true` and exits 0 only when the crank's P8 record (`keeper_runtime` `p8:cutover-pass`) is under
  120 s old, the P8 send gate (`p8LiveGate` and `send.json` `p8`) has been open with the registry complete while every
  known Portal 8 launch was planned once in a row (a full pass: one launch per 1 s P8 tick), and no `module-gated`
  alert is firing for a P8 nonce. During runbook §B step 0 both keepers crank Portal 8 with separate keys, so some P8
  sends are no-ops.

#### DR-K-19 · One launch per pass on day 1, with its bound
**M✓B (CONFIRMED 2026-10-16, AF-27)** · CFG (none: as built)
- **Decision.** Accepted for day 1 as a builder default: every launch is planned within 4·N planning passes, worst-case catch-up B(N) = 4·N·(1 s + t_pass); day 1's nine canaries: about 73 s at t_pass 1.03 s, about 372 s at 9.32 s. Revisit when B(N) passes the bucket window (1,200 blocks ≈ 610 s): N ≈ 75 at 1.03 s, ≈ 14 at 9.32 s.
- **Recorded.** `R2 J5`, K3; keeper `keeper/HANDOFF.md` "P9 audit final: keeper rows" (the bound from the pass interval). `audit/P9_AUDIT_FINAL_CHANGES.md`; session (al), 2026-10-16, `portal9/audit-final-1`.
- **Reason.** A throughput limit, not a correctness one; changing it is a keeper change late in the cycle.
- **Update (session (al-2), 2026-10-17; AF-27, keeper `47031d72`, `keeper/HANDOFF.md` "P9 audit final: keeper rows"):** the bound's
  terms: the P9 job plans one launch per pass and waits 1 s after each (`runCrank` `p9` interval 1,000 ms); every 4th
  planning pass is a round-robin pass that advances one launch (C-2), the others take the oldest dirty mark; so every
  launch is planned within 4·N planning passes and **B(N) = 4·N·(1 s + t_pass)**. Passes skipped because every crank
  lane is busy (O-6) do not count. t_pass from soak step 1 (`soak/REPORT_2026-10-06.md` M2): median 1.03 s at 0 ms
  RPC latency, 9.32 s at 150 ms (the conservative figure; Multicall3 batching, O-4, should make live passes faster; not
  re-measured). Read the live t_pass from the `p9-plan` log line spacing after deploy. Only the planning is serial:
  each plan sends one action per idle lane (C-4).

#### DR-K-20 · PRICE-1's off-chain guard: the keeper alerts on an EURC or ARGUS TWAP that differs from a second venue's spot
**M✓B (CONFIRMED 2026-10-16, AF-29)** · CODE (keeper) / CFG · ★
- **Decision.** `p9:twap-deviation:<quote>`: warning above `twapGuard.band.warnBps`, critical above `criticalBps`; the band has no default and is set from the deploy measurements; an unguarded single-source quote raises `p9:twap-guard-missing`. Off chain only; the pauser can `pause()` new launches.
- **Recorded.** From AF-02 (DR-C-60); keeper `e83704c1`. `audit/P9_AUDIT_FINAL_CHANGES.md`; session (al), 2026-10-16, `portal9/audit-final-1`.
- **Reason.** PRICE-1 removed the on-chain cross-check; this catches a manipulated TWAP before more launches price from it.
- **Update (session (al-2), 2026-10-17; AF-29, keeper `e83704c1`):** the keys, in the P9 monitor file (`p9MonitorFile`):
  `twapGuard: { band: { warnBps, criticalBps }, venues: { "<quote>": { kind: "v3", pool } | { kind: "v4", manager,
  key: { currency0, currency1, fee, tickSpacing, hooks } } } }`. `band` has no default and is required once `venues`
  names a quote (refused at startup, `config-invalid:p9MonitorFile`); 0 < `warnBps` ≤ `criticalBps` ≤ 10,000 basis
  points of the spot; the venue's other side must be a registry USD quote. Alerts: `p9:twap-deviation:<quote>` (warn,
  then critical); `p9:twap-guard-missing:<quote>` (warn) for a single-source quote with no venue. The venues and the
  band are deploy inputs, set from the deploy measurements (DR-OPS-40).
- **Update (2026-10-27, run A18, AF-269; keeper run B14 `f880b531`, M 2026-10-26):** the keeper picks each one-pool quote's second venue itself, admitted at deploy or later, from the route monitor's verified candidates on venues the registry approves (`priceVenues`): at least `twapGuard.autoMinUsd` (default $30,000), agreeing with the route's primary within `warnBps` (100 bps with no band), v3/CL with a usable oracle before spot-priced v3/CL before v4 (flagged `v4Only`), the deepest within the class, with hysteresis; `twapGuard.venues` is an optional manual pin that wins. The band stays a deploy-day measurement with no default; `handoff-check --post-deploy` refuses without it (`TwapGuardBandError`). So the deploy input is the band (DR-OPS-40); the choices at A16b's head are in `audit/P9_AUDIT_FINAL_CHANGES.md` AF-264.

#### DR-K-21 · The hand-off check's three modes: `--pre-deploy`, full, `--post-deploy`
**M / B** (AF-24b: M, 2026-10-17; AF-24c: the dev team, 2026-10-17, M informed) · CODE (keeper) · ★
- **Decision.** `scripts/handoff-check.ts` (usage `[--pre-deploy | --post-deploy]`):
  - **`--pre-deploy`** (AF-24b, `c7d2804e`): every other check as before, but of D-1's five conditions only `webhook`
    and `p8-source`; `p9-module-on`, `p9-deployment` and `p9-monitor` are listed "deferred until deploy". It refuses once
    `p9.yaml` is `MONITOR` or `CRANK` (AF-24c, `738fc15a`: "run handoff-check --post-deploy"). The hand-off's steps
    0.4, 3.1 and 3.2 use it.
  - **full** (unchanged): every check and all five conditions; it refuses `KEEPER_SEND=1`, a module's `send: true` and
    any `send.json` switch that is true.
  - **`--post-deploy`** (AF-24c, `738fc15a`): every check of the full mode, all five conditions, without the refusals
    that require sending off (`send.json` must still be well formed); the hand-off's step 3.6, after Portal 9 deploys.
  - The CI `image` job runs the full mode against its fixture and, since `12da2158` (AF-26c (c)), `--pre-deploy`
    against a pre-deploy fixture (no `p9.yaml`) and against the fixture itself (refused with AF-24c's message).
- **Recorded.** keeper branch `portal9/audit-final-1-keeper`: `keeper/HANDOFF.md` "Run B2", "Run B3"; `c7d2804e`,
  `738fc15a`, `12da2158`; records `552fc3ef`, `6941a652`. `audit/P9_AUDIT_FINAL_CHANGES.md` AF-24b, AF-24c; session (al-2), 2026-10-17.
- **Reason.** Since AF-24 the full check could pass only after Portal 9 deploys, and it refuses a sending host, which
  the keeper is by then (P6/P7 after the 72 h run; P8 failover on at cutover).
- **Open (QUEUED, DR-K-23 #1).** Between step 3.5 (sending on) and Portal 9's deploy no mode accepts the live config.

#### DR-K-22 · The keeper's official-host allowlist (startup, evidence scripts, probes); official hosts printed by name
**M / B** (AF-26b: M, 2026-10-17; AF-26c: the dev team, 2026-10-17, M informed) · CODE (keeper) / CFG · ★
- **Decision.** Every `KEEPER_RPC_URLS` host must be `rpc.mainnet.arc.io`, `rpc.drpc.mainnet.arc.io`, a host in
  `operations.json` `rpc.paidNodeHosts` (new key, host names only; absent = `[]`), or a loopback IP literal (never
  `localhost`). The crank, the holder and the ledger refuse before any RPC request (critical
  `config-invalid:rpcHosts`, naming `endpoint[i]` and the host, never the URL), and `handoff-check` refuses the same
  (`f989f13d`). `gk4-prices.ts`, `gk4-fork.ts` and `census.ts` have no built-in endpoint and take `KEEPER_RPC_URLS`
  only, on the same list, no URL on argv (`b11d498b`; exception: `gk4-fork.ts` passes each endpoint on anvil's own
  argv, as anvil 1.7.1 reads no fork URL from the environment, kept out of every log). `probe.ts`, `finality-probe.ts`
  and `cutover-compare.ts shadow` apply the same list (`e5955943`). A bare official endpoint is printed by name
  (`https://rpc.mainnet.arc.io`), not `[redacted]`; every other URL stays scrubbed (`e5955943`).
- **Deploy input.** `rpc.paidNodeHosts` must hold the QuickNode host before the new keeper's first start on Railway,
  or it refuses to start (DR-OPS-40).
- **Recorded.** keeper branch: `keeper/HANDOFF.md` "Run B2", "Run B3"; `f989f13d`, `b11d498b`, `e5955943`;
  `test/audit-final-b2.test.ts`, `test/audit-final-b3.test.ts`. `audit/P9_AUDIT_FINAL_CHANGES.md` AF-26b, AF-26c;
  session (al-2), 2026-10-17.
- **Reason.** The deploy tooling's AF-13 rule (DR-D-45) for the keeper: official Arc endpoints only, the paid node
  only on a pinned host.

#### DR-K-23 · Keeper residuals from run B3: three accepted, three queued
**B** (the dev team, 2026-10-17; M informed) · CODE (keeper) / DOC · ★
- **Decision.** Run B3's six findings (`keeper/HANDOFF.md` "Run B3", "Found, not fixed"):
  - **#3 accepted:** a paid URL with a path prints `https://<host>/…` (host visible, key scrubbed). A host name is not
    a secret; keys in URL paths stay scrubbed.
  - **#4 accepted (Low):** `cutover-compare.ts` writes its report and failure message without `scrub()`; no URL reaches
    them, no secret leaks.
  - **#5 accepted (Low):** `allowedRpcUrls` prints the operations-file error with its path; not a secret.
  - **#1 QUEUED:** between step 3.5 (sending on) and Portal 9's deploy, no `handoff-check` mode accepts the live config.
  - **#2 QUEUED:** step 3.5 does not name `KEEPER_HOLDER_KEYSTORES` and `KEEPER_HOLDER_PASSWORD_FILE`, which a sending
    service needs (it refuses to start the holder without them).
  - **#6 QUEUED:** the alert catalogue's "Restore" step (5) runs the full mode, which fails before Portal 9 deploys,
    and `keeper/README.md` line 8 still names the full mode for the pre-start check (now `--pre-deploy`).
  The queued three go to the next keeper pass, after the heavy test run.
- **Recorded.** `audit/P9_AUDIT_FINAL_CHANGES.md` AF-28b; session (al-2), 2026-10-17.

## Ops (deploy operations, infrastructure, process)

#### DR-OPS-01 · Identity signers: three independent signing services, 2-of-3 (option A withdrawn; AF-01, AF-70)
**M** · SAFE (`setSignerSet`, no redeploy) · ★
- **Decision.** `IdentityClaims` stays as audited (`MIN_THRESHOLD` 2): production set 3 signers, threshold 2. Potato's
  **one** signing service holds **2 of the 3** keys; the **third is held cold** as the backup, in
  `addresses.identityColdSigner`, and is **never a Safe owner key** (a Safe signer person may hold it as a separate
  key). The Safe can rotate the keys or split them across independent services later.
- **Recorded.** M, 2026-10-06: `RB:67` (§1 row 9); `decisions.md:81`; `docs/portal9/SESSION_LOG.md` (i); cold-key
  checks: (j) ruling 4 (DR-D-08). **Who asked.** Potato asked to remove the 2-of-3; M kept the contract and chose
  option A (as stated in M's prompt for session (l); no earlier file records Potato's request).
- **Alternatives.** Remove 2-of-3 (a contract change: below `MIN_THRESHOLD`, a redeploy and re-audit); the spec's three
  independent signers.
- **Reason.** One service to run instead of three, without touching the audited contract.
- **Risk accepted.** **Until the keys are split, one compromised signing service can sign any identity claim**, and
  claims pay out immediately with no limit. GOV-02 was accepted on a 2-of-3 **independent** set: the external auditor
  must be told. **M, 2026-10-07 (Q-27-4): Potato commissions the external audit; this register and the hand-off
  tell him about option A, and the audit package's GOV-02 text carries a note on it** (its text: `POTATO_HANDOFF.md` (d)). A claim signed with the cold
  key is an anomaly the claim monitor must flag (DR-S-29; not built yet).
- **G4 (OPEN, Potato; 10-08 backlog window, 2026-10-12).** M's 2026-10-11 handoff (§4–§5, supplied in chat) records
  that M ruled I4 on 2026-10-08 "signers held separately, independent 2-of-3", and that Potato answered on 2026-10-09
  that the identity add-on "auto-verifies (signs the 2 of 3)", which conflicts. **That 2026-10-08 ruling is not in the
  repo** (session (ac): nor in the original 10-08 review, now in `audit/yoga-sources/`, whose D3 (I4) is a recommendation,
  "Potato either splits the keys across independent services, or the monitor ships. Don't unpause with neither", with
  "M's call" empty); this entry still records option A (one service, 2 of 3) as written, under review since v2.29. Questions for
  Potato: one process / host or two; does the add-on sign blindly or check; who holds each key (P4). Blocks: the signer
  docs, `identityColdSigner`, the GOV-02 note, the unpause criteria (split keys or the R-ID-11 monitor live), the ID-2
  expiry. Not changed here: M's I4 text and its effect on this entry are M's to record.
- **Spec passages it departed from** (aligned in spec v2.27, §0.19 items 11 and 14; listed at their `SPEC` (v2.28) lines): §1 item 11 "no single hot key … 2-of-3
  independent signer set" (`SPEC:650`); R-ID-3 "each signer runs on independent infrastructure … no single server
  breach can forge a claim" and "protects against … compromise of up to one signer" (`SPEC:1478-1490`); §8.2 "three
  independent signers … separate cloud account with its own KMS key" (`SPEC:1943-1950`); §13 ID1 "DECIDED: 2-of-3
  independent signers" (`SPEC:2281`); §14 **GOV-02** "reduced and accepted: a 2-of-3 signer set" (`SPEC:2302`); §0.11
  Q1, the audit package's GOV-02 framing (`SPEC:250`); §15 "**two** compromised signers can drain every identity
  balance" and "mitigations kept: 2-of-3 independent signers" (`SPEC:2339`, `:2246`); also §0 items 3 and 18 and §12
  (`SPEC:46`, `:75`, `:2127`, `:2148`).
- **How to change.** Safe `setSignerSet(signers, threshold)` on IdentityClaims (`src/ArgusV6IdentityClaims.sol:148`):
  replace the two hot keys with keys held by independent services, or rotate. No redeploy.
- **OPEN (owner), (u):** the arrangement (option A versus independent keys), GOV-02's treatment, the
  `identityColdSigner` input and the R-ID-11 monitor scope are under review (spec v2.29 §0.21). This entry is not
  re-decided. Related new rule: DR-OPS-33 (rotate before any unpause after an incident).
- **Update (P9 audit final changes, session (al), 2026-10-16; AF-01, AF-70): REWRITTEN.** **M's I4 ruling, as `R2 J1` restates it (RULED 2026-10-15,
  confirmed 2026-10-16): the three signer keys are held independently, by three separate signing services (2-of-3);
  option A is not the arrangement.** Everything above under "Decision", "Reason", "Risk accepted" and "G4" describes
  the withdrawn option A and is kept for history. Now: `IdentityClaims` unchanged (`MIN_THRESHOLD` 2, set 3, threshold
  2); one key per service on separate infrastructure, so 2-of-3 means two breaches; one of the three is the backup key
  that does not sign in normal operation (`addresses.identityColdSigner`; R-ID-11 flags a claim it signs). **GOV-02
  stays "reduced and accepted" on an independent 2-of-3 set; the audit package's option-A note is withdrawn.** Inputs,
  added last (M, 2026-10-16): Potato names the three services and supplies their addresses (`line.identitySigners.signers`,
  `identityColdSigner`; the preflight refuses until both are filled). The OPEN (owner) note above is closed. Record:
  DR-OPS-37; spec v2.31 §0.23, R-ID-3, §8.2, §13 ID1, §14, §15; runbook §1 row 9.

#### DR-OPS-02 · The X / GitHub verification in front of the signing service is Potato's
**M** · — · ★
- **Decision.** Off-chain, details pending; nothing in the repository checks it. Who runs the claim monitor is still open
  (spec §13 ID1).
- **Recorded.** M, 2026-10-06: `RB:78-80`; `decisions.md:81`. **Risk accepted.** Identity correctness rests on that
  add-on.

#### DR-OPS-03 · Portal 1–8 treasury forwarding is post-deploy
**M✓B** (the (g) runbook's procedure; confirmed by M 2026-10-07, Q-27-2) · DOC · ★
- **Decision.** Forwarding the Portal 1–8 treasuries into the FeeRouter (A4) is a post-deploy step after 12.11, not a
  deploy step and not an unpause gate; the preflight does not check its inputs. ERC-6909 claims move by
  `PoolManager.transfer(FeeRouter, …)`, then `redeem` and `distribute` (valid only on the shared PoolManager).
- **Recorded.** `RB:567-573`, `RB:620-646`; `ACL:366-367`. **Reason.** Spec §10 does not list it. **Risk accepted.**
  Fees from the old portals accrue unforwarded until someone acts. **Spec v2.27** writes it into §8.4 and §11
  (§0.19 item 5) as the runbook's procedure; **confirmed by M, 2026-10-07** (Q-27-2): after the final unpause, not a
  deploy gate.

#### DR-OPS-04 · No deploy without the lock vault
**M** · — · ★
- **Decision.** The lock vault (Redbullish, R-LV-1) is deployed and verified before Portal 9; its interface is checked
  by hand.
- **Recorded.** `SPEC:44`; `RB:68`. See DR-C-35, DR-C-36.
- **OPEN (owner), (u):** the vault is being redesigned as an in-house vesting vault; the vault-dependent pins
  (DEPLOY-16, the canary's `Locked` assertion, eventscan's `LockDeferred`) are pending (`TOOLING_D1` "Pending").
- **PENDING REDESIGN (owner, 2026-10-10):** superseded: the lock lane is being removed and the vault re-scoped to an
  optional dev-supply lock at launch (DR-C-64).
- **(aa) Superseded.** The vault is deployed in stage A with the line (DR-D-31); runbook §1 row 10 is removed; the vault-dependent pins are done (DEPLOY-16, the dev-lock canary, `LockDeferred` gone).

#### DR-OPS-05 · Treasury key holders are Potato inputs
**B** · — · ★
- **Decision.** Who holds the Portal 1–7 treasury EOA's key, and which person holds each of the Portal 8 treasury Safe's
  4 owner keys (3-of-4), are deploy inputs; neither is recorded.
- **Recorded.** `RB:76` (§1 row 18).

#### DR-OPS-06 · Canary sell-back by hand, to the 12.1 funder
**M** · DOC · ★
- **Decision.** After the canary the trader sells its canary tokens by hand (site panel or `cast`) and returns every
  remaining balance to the wallet that funded step 12.1; the return loop stops unless exactly one funder appears in the
  12.1 Transfer logs and it equals the treasury.
- **Recorded.** `SPEC:343` (R17d Q4); M, 2026-10-06 (g) by hand and (i) the funder: `RB:300-302`, `:341-378`;
  `decisions.md:82`. **Risk accepted.** Manual error; the rehearsal does not run the sell-back ((g) proved it on a
  separate fork). **Spec v2.27** §10 step 6 (§0.19 item 2).

#### DR-OPS-07 · Sell-back parameters
**B** · DOC · ★
- **Decision.** For way B (`cast`): 1% minimum-out below the simulated fill and a 1,800 s deadline (way A uses the site
  preview's minimum, `RB:306-309`); in both ways `GAS_RESERVE` 5 USDC left on the trader,
  returned last by hand.
- **Recorded.** `RB:325-388`. **Risk accepted.** Up to 1% slippage per sell.

#### DR-OPS-08 · The trade panel's sell path is driven once by hand after deploy
**M** · DOC · ★
- **Decision.** The site e2e tests are accepted as evidence for the panel's sell path; Potato drives it once live (step
  12.13). It is not a gate for the unpause.
- **Recorded.** M, 2026-10-06: `RB:401-405` (§6.2); `decisions.md:82`. **Spec v2.27** §10 step 6 (§0.19 item 10).

#### DR-OPS-09 · Liquidity floors: 25% of the 7-day median L for every pool
**M** · CFG (before deploy) / SAFE (after) · ★
- **Decision.** `minLiquidity` = 25% of the pool's 7-day time-weighted median L, never above the harmonic-mean L over
  the window (v4: never above current L); one rule for every pool. A drained pool pauses new launches on its quote.
- **Recorded.** `SPEC:233` (R12b Q1). **Alternatives.** 25% of the minimum (missed the EURC and GBPA drains).
  **Risk accepted.** EURC's floor has the least headroom (~1.3× current L at the pin).

#### DR-OPS-10 · ~~Five quotes at deploy; XAUM and GBPA not admitted~~ ~~Seven quotes at deploy (u)~~ ~~Six quotes at deploy (run A12, 2026-10-25: WETH admitted later, DR-C-107; noted 2026-10-26, run A14)~~ Five quotes at deploy (run A17, 2026-10-27: WETH and GBPA admitted later, DR-C-107, DR-C-109)
**M** · CFG (before deploy) / SAFE (after) · ★
- **(u) Superseded.** M, 2026-10-07 (I2): **all seven quotes are admitted at deploy** (XAUM and GBPA too); the $10k
  window test and the trade-count test are removed; the only admission test is price-pool liquidity of $30k–$50k.
  `TOOLING_D1` item 1 (`434e12d`); spec v2.29 §0.10 Q2/Q3 (struck), §0.21 item 2a, R-QR-4. The text below is history.
- **Decision.** The line admits USDC, EURC, cirBTC, WETH and ARGUS. XAUM and GBPA are not admitted; the Safe admits each
  later once a re-measure passes the $10k test (GBPA also needs cardinality ≥ 2,161).
- **Recorded.** `SPEC:234-235`, `SPEC:242`. **Reason.** XAUM: a 5% hold costs ~$214–$863 over the longest window;
  GBPA: thin trading, an 8.6 h drain in the measured week.

#### DR-OPS-11 · TWAP windows, `minCrankRaw` and the window test
**M** · CFG (before deploy) / SAFE (after) · ★
- **Decision.** Windows WETH 600 s, EURC 600 s, cirBTC 600 s (both pools), ARGUS 1,200 s; v4 cross-check pools 0;
  `minCrankRaw` $1 per quote at the measuring block, rounded up; the window test keeps a 5% reference move and a $10,000
  target. All re-measured at P7 with the same rules.
- **Recorded.** `SPEC:237`, `SPEC:239`; `SPEC:59` (§0 item 10b).
- **(u) Update.** The window test no longer gates admission (I2; `measure.py` still proposes windows from the $10k
  target and flags misses, advisory only). PRICE-1: EURC and ARGUS have no v4 pool (DR-C-60). XAUM 960 s and GBPA
  840 s keep their measured windows; every window ≥ 600 s is pinned (DEPLOY-17, DR-D-29).

#### DR-OPS-12 · Standard baskets USDC/EURC and USDC/ARGUS, $1 unit
**M** · SAFE
- **Decision.** Standard basket unit $1 at creation (0.5 + 0.5 of each constituent's value); v1 standard baskets are
  USDC/EURC and USDC/ARGUS only.
- **Recorded.** `SPEC:236` (R12b Q4).

#### DR-OPS-13 · No verification service; Etherscan by hand (DEC-6)
**M** · —
- **Decision.** The team submits the Portal 9 contracts to Etherscan by hand; Etherscan's similarity verification covers
  each launch; a keeper module stays a future option; the reproducible build stays a MUST.
- **Recorded.** `SPEC:67` (§0 item 13, v2.12), `SPEC:2268`.
- **(u) Method.** M: **the Etherscan team handles verification after a one-time manual handover** of the inputs
  (`tools/portal9-deploy etherscan` / `etherscan-launch`). Sourcify is dropped from spec §10 step 5. Spec v2.29
  §0.21 item 4, §8.4c.
- **Update (P9 audit final changes, session (al), 2026-10-16; AF-75; M's I11 ruling of 2026-10-08, as `R2 J1` restates it):** "Closed: the
  Etherscan team takes over verification after a one-time handover of the contracts; it scales." The team submits the
  inputs by hand once (runbook §5); after that handover the Etherscan team verifies. **C21** ~~(the round-1 review's
  verification item, which appears nowhere else in this repo)~~ is **closed** by this ruling. **AF-106 (`R3`, run A5,
  2026-10-19):** C21 is item 21 of the spec v2.8 review (2026-10-02), "Verification: the requirements are not written", closed 2026-10-08 with the Etherscan handover ruling. Sourcify was dropped from
  spec §10 step 5 in v2.29.

#### DR-OPS-14 · X and GitHub at launch; other providers later (DEC-5)
**M** · SAFE
- **Decision.** Launch is X + GitHub; Instagram, Facebook and TikTok are added by the Safe after their app reviews, with
  no contract change.
- **Recorded.** `SPEC:70`, `SPEC:2267`.

#### DR-OPS-15 · Portal 8's attest module must be disabled now
**M** · SAFE (Portal 8 Safe) · ★
- **Decision.** The Portal 8 admin Safe disables module `0xb4f1…204b` and removes the hot owner (O1, O7). Still open.
- **Recorded.** `SPEC:76` (§0 item 17).

#### DR-OPS-16 · The root `SESSION_LOG.md` is frozen
**M** · CODE
- **Decision.** Never modify the root `SESSION_LOG.md` again; log in `docs/portal9/SESSION_LOG.md` (#143) and
  `ark-web/SESSION_LOG.md` (#144). `make ci`'s first target fails unless the root file equals blob `90ece721`.
- **Recorded.** M, 2026-10-06: `CLAUDE.md`, `AGENTS.md`; `decisions.md:83`; `[SITE]` `ark-web/integrations/README.md:25`.
- **Reason.** Every change to it made PR #144 conflict, and GitHub then ran no CI.

#### DR-OPS-17 · CI shape
**M** · CODE · ★
- **Decision.** `make ci` runs without the fork suites; `make ci-fork` needs `ARC_RPC_URL` and fails without it; every
  Arc fork test reads `ARC_RPC_URL` only; the gate job and the full-line invariant job (512 × 500) run in parallel and
  become required checks after their first green runs; the fork job fails when the secret is missing (except PRs from
  forks). The runner needs ≥ 16 GB (`PORTAL9_RUNNER`). GitHub CI is not part of the G-IA verdict.
- **Recorded.** `SPEC:278` (R15b Q5), `SPEC:281` (R15b Q8), `SPEC:336` (R16d Q1), `SPEC:344` (R17d Q5), `SPEC:371`
  (IA3-004); runner `.github/workflows/portal9.yml:20`, `:68`; verdict scope `docs/portal9/audit/IA_V_C2_REPORT.md:274`.

#### DR-OPS-18 · QuickNode Enterprise is the production RPC
**P** · CFG · ★
- **Decision.** QuickNode (Enterprise plan), first in `KEEPER_RPC_URLS`. Closes keeper PRD O1.
- **Recorded.** Potato, recorded by M, 2026-10-06: `HO:14-15`. **Risk accepted.** Unmeasured: the probe (`HO` step 2)
  is the first measurement; whether `eth_simulateV1` is served decides DR-K-02.

#### DR-OPS-19 · Railway with 24 GB as the keeper host
**P** · CFG
- **Decision.** Railway, ample memory (24 GB).
- **Recorded.** Potato, recorded by M, 2026-10-06: `HO:14-15`. **Alternatives.** Keeper PRD §9: any VPS, 2 GB.
  **Risk accepted.** Nothing has run on Railway yet (`HO:11`).

#### DR-OPS-20 · Keeper cutover: shadow first, then Global-only
**M** (stated 2026-10-07 in session (l)'s prompt; rulings on the runbook 2026-10-07 (n); decoupled (u)) · DOC · ★
- **(u) Decoupled from the Portal 9 launch (M).** At the Portal 9 launch the Global Keeper runs **Portal 9 only**; the
  old keepers keep **Portals 6–8 and the treasury `split()`**. The cutover below is a later, separate step and does not
  gate the launch. Spec v2.29 §0.21 item 6, §8.4, §11.
- **Decision.** The Global Keeper (GK) first runs in shadow at `KEEPER_SEND=0` beside the old keeper, then takes over
  alone ("Global-only"). M owns the cutover decision. **M's rulings (2026-10-07, (n); spec v2.27 §0.19 answer 10):**
  1. **Shadow length 72 h, run as three 24 h comparison windows, with at least one GK restart inside them.** This
     satisfies keeper HANDOFF H10 (DR-OPS-21) and settles the runbook's "conflict to settle (M)" and its input C3.
  2. **Portal 8 must be enabled in the GK's crank and holder paths before the old keeper stops (H12): a hard step**, not
     a team option. The crank duties need `p8.yaml` `mode: CRANK`, `send: true`, failover enabled with a team
     decision and floors, and `send.json` `modules.p8: true`; dividend claims need the holder process as well
     (`holderFile` with a P8 entry, holder-role wallets and keystores, `modules.holders: true`) and `KEEPER_SEND=1`.
     **Run A15 (2026-10-26; M's decision of 2026-10-26, following Andrew's round-6 O1; keeper run B13 items 3 and 11,
     found #12):** item 2 is narrowed to the **crank** path: the old keeper's **cranks** stop only after the cutover
     preflight (AF-25 / DR-K-18, unchanged; set-based since B13 `7b032c76`); **its Portal 8 dividend pushes keep
     running after the crank cutover** (its dividend schedule kept, or its service kept for them alone: C2 names it
     apart from its cranks) **until the Global Keeper's holder path can find every Portal 8 holder and is proved.**
     Before B13 the holder's one-launch-one-page walk could not converge (about 68 days, and falling behind about 12×
     faster than it scanned at Portal 8's launch rate); B13 `e1001068` gives it a batched, bounded census
     (`P8Reader.censusHolders`, `/status` `p8Holders`). The proof before `holderFile` `p8: true` with
     `modules.holders: true` (keeper `docs/CUTOVER_RUNBOOK.md` §0 item 5, `eff39bfd`): `p8Holders.behind` 0 and
     `caughtUp` = `launches` for a full day while launches keep being found; a 24 h window of the old keeper's
     `claimDividendsFor` recipients within the keeper's `holders` rows; one holder planner pass at
     `modules.holders: false`. Stopping the old keeper's dividend pushes before that proof leaves Portal 8 holders
     unpaid. `audit/P9_AUDIT_FINAL_CHANGES.md` AF-210, AF-243.
- **Recorded.** `[KFIX]` `keeper/docs/CUTOVER_RUNBOOK.md` at `c683d1e3` (committed on `codex/argus-gk5-handoff-fixes`,
  6 commits ahead of `3d9ed679`; on GitHub since #142's head `2da61d50` merged it, read (o)): §A.1 (the 24 h window and the H10 conflict, lines
  69-84), §0 item 5 (H12, lines 42-59), §B (the sequence: stop the old keeper, confirm nothing in flight, switch the
  GK on), §C (acceptance window), §D (rollback), §E (Portal 9: the GK is its only keeper; nothing to shadow). `HO`
  H10, H12 and §D row C3 (at `c683d1e3`: lines 603, 605, 618). `GKPRD` §10–§11 (phase exits, `GKPRD:441-456`).
- **Risk.** If the Portal 8 step is skipped, stopping the old keeper stops Portal 8's cranks and dividend claims. The
  runbook's own limits stand (its §F: QuickNode historical state and a real shadow run are unmeasured). **Run A15
  (2026-10-26):** the dividend part of that risk is why the pushes stay with the old keeper until the census is proved
  (the note above).
- **How to change.** DOC (the runbook); the Portal 8 enablement is CFG on the GK service.

#### DR-OPS-21 · 72 h `KEEPER_SEND=0` run before `KEEPER_SEND=1`
**M** · CFG · ★
- **Decision.** A 72 h dry run with restarts, compared with the old keeper, before sending. **M, 2026-10-07 (n):** run
  as the cutover runbook's three 24 h shadow windows, all three passing, with at least one GK restart (a redeploy)
  inside them (DR-OPS-20).
- **Recorded.** `HO:234`, `:722`; `GKPRD:441`; `[KFIX]` `keeper/docs/CUTOVER_RUNBOOK.md` §A.1–§A.2 at `c683d1e3` (what
  each window must show: the comparison criteria, `crankGaps` / `crankIntervals` as the restart evidence). **Risk.**
  A restart outside the windows does not count.

#### DR-OPS-22 · Keeper volume bootstrap mode
**B** · CODE
- **Decision.** `KEEPER_BOOTSTRAP` present (any value): nothing runs and SEND is forced to 0; only deleting the variable
  leaves the mode.
- **Recorded.** `HO:20-62`. **Alternatives.** A `sleep infinity` workaround (withdrawn). **Reason.** A fresh volume has
  no shell.

#### DR-OPS-23 · Keeper signing lanes: 16 keys, not one
**M** (GK-2, defaults from R-SND-1) · CFG · ★
- **Decision.** 12 crank, 2 holder and 2 spare P9 keys, created on Potato's side; holder keys disjoint; no legacy or Mac
  key; no raw key in any variable.
- **Recorded.** `HO:744` (row H2). **Departs from** spec §8.4 "one signing key per service" (`SPEC:1992`).
- **Risk accepted.** On Railway, file modes stand in for a read-only secret mount (`HO:83`).

#### DR-OPS-24 · Keeper alerting: webhook required, kill switch, dead-man monitor
**B** · CFG · ★
- **Decision.** Sending needs a webhook (G-8); `send.json` is read on every signature as the kill switch; an external
  dead-man monitor on a separate channel (H23) notifies after 60 s and pages after 5 min.
- **Recorded.** `HO:240-264`, `:750`.
- **Update (2026-10-27, run A18, AF-238 / AF-271; M, 2026-10-26):** the external dead-man monitor (H23) is **required before `KEEPER_SEND=1`**, beside the api process's alert watchdog (keeper run B13), which cannot page when the whole service, its host or the webhook channel is down: keeper `11475196` (HANDOFF step 3.5's last bullet, step 4, §D H23; `docs/CUTOVER_RUNBOOK.md` §0 item 1, §B step 3; `handoff-check` prints a reminder line on stderr). The monitor itself stays Potato's input to prove (AF-280); runbook 12.7 and §10 step 1.

#### DR-OPS-25 · Keeper operator scripts in the image; the Docker check in CI
**M** (first five) / **B** (2026-10-07 additions) · CODE
- **Decision.** `handoff-check`, `lane-resume`, `registry-quarantine`, `probe`, `finality-probe` ship in the image
  (M, approved as built 2026-10-06 (c), listed with the (d) rulings); `help`, `reorg-alert-clear`, `store-backup`, `store-restore` were added by the builder on
  2026-10-07. The Docker check moved to the CI job `image`; `test` and `image` are to be required checks.
- **Recorded.** `HO:598-599`, `:613-615`, `:445-447`; required checks `HO:138-139`.

#### DR-OPS-26 · OPS-M2: the four index runners run inside `argus-web`
**M** · CFG · ★
- **Decision.** The launch, executor, companion and event index runners run under a supervisor beside `next start` in
  `argus-web`, on one volume at `/data` (`PORTAL9_INDEX_DB_PATH=/data/portal9-index.sqlite`); `railway.json` runs
  `start.sh`, which starts the supervisor only when `PORTAL9_SERVICE_INDEXERS` is set; if the web server exits the
  container exits 1.
- **Recorded.** M, 2026-10-06 (j): `[SITE]` `ark-web/DEPLOYING.md:188-217`; `ark-web/railway.json:5`;
  `ark-web/tools/portal9-service/start.sh`. **Alternatives.** A shared store instead of SQLite. **Reason.** A Railway
  volume attaches to one service and allows no replicas. **Risk accepted.** Seconds of downtime per redeploy; no
  replicas; not yet run on Railway.

#### DR-OPS-27 · Supervisor and Railway defaults for the site
**B** · CFG · ★
- **Decision.** Pass interval 60 s (5–3,600, at most a third of the max age); backoff 5 s doubling to 300 s; run timeout
  600 s; shutdown grace 10 s; 100 pages per pass; status file in `/tmp`. A malformed indexer setting starts the site
  alone and reports `configError` (it does not exit). Railway's healthcheck stays `/`; `GET
  /api/portal9/service-health` uses the same `PORTAL9_CLAIM_MONITOR_TOKEN` bearer and returns 200 only when every
  index is healthy. `RAILWAY_DEPLOYMENT_DRAINING_SECONDS=15`; the manifest as one variable; the image runs as root.
- **Recorded.** `[SITE]` `ark-web/tools/portal9-service/config.ts`; `ark-web/DEPLOYING.md:208-276`.
- **Risk accepted.** One token gates the anomalies JSON, the operator page and service health; indexes can stop silently
  unless Potato alerts on the health route; root image (OPS-L4).
- **Update (P9 audit final changes, session (al), 2026-10-16; AF-97, CONFIRMED): three bearer tokens, one per surface** (DR-OPS-39).
- **Update (session (al-2), 2026-10-17; AF-97 extended by M, 2026-10-17):** five tokens, one per surface: DR-OPS-39. The
  service-health risk above stands (Potato alerts on the route).

#### DR-OPS-28 · Site sizing and the index RPC
**B** · CFG · ★
- **Decision.** Plan 1 GB for `argus-web` (161 MB idle, ~600 MB worst, measured on a laptop); `PORTAL9_INDEX_RPC_URL`
  must be a paid or keyed endpoint (free endpoints refuse or rate-limit the 9,000-block pages). Never delete the index
  database in place: point `PORTAL9_INDEX_DB_PATH` at a new file, then delete the old one.
- **Recorded.** `[SITE]` `ark-web/DEPLOYING.md:284-319` ((k), measured 2026-10-07).
- **Update (P9 audit final changes, session (al), 2026-10-16; AF-32, RULED; standing rule): the site pins the official Arc RPC and explorer;
  the index RPC is the paid node; `rpc.arc-scan.org` and `arc.drpc.org` are dropped everywhere** (site branch).
- **Update (session (al-2), 2026-10-17):** done on the site branch, `db5c4cb0`; **the explorer is `arc.etherscan.io`** (M,
  2026-10-17; site `441743c1`, site spec §6.2 O19), matching the verification ruling (DR-OPS-13).

#### DR-OPS-29 · Proxy hops for the per-caller limiter
**M** (listed under M's answers in (j)) / **B** (the default 1) · CFG · ★
- **Decision.** The limiter keys on the `X-Forwarded-For` entry `PORTAL9_TRUSTED_PROXY_HOPS` from the right (1–5,
  default 1; an invalid value is read as 1). Raised only on the staging probe's evidence; `GET /api/portal9/caller-key`
  answers only with `PORTAL9_DEBUG_CALLER_KEY=1` and the bearer (turn it off after the probe).
- **Recorded.** `[SITE]` `ark-web/lib/apiGuard.ts:77-91`; `ark-web/DEPLOYING.md:324-385`; `PR144k:142-145`.
- **Reason.** 1 never lets a client pick its own key. **Risk accepted.** With an extra internal hop, all visitors share
  one allowance until measured. The staging probe has not run.

#### DR-OPS-30 · R3-M4 accepted: several IPv4 addresses can fill the global page cap
**B** (marked "Accepted"; no M ruling text found) · CODE · ★
- **Decision.** Page limits 300 global / 60 per IP per window; IPv6 keyed by /64.
- **Recorded.** `[SITE]` `ark-web/PORTAL9_SITE_PRE_HANDOFF_AUDIT_2026-10-06.md:77`; `ark-web/lib/portal9PageGuard.ts`.
- **Reason.** Inherent to capping the RPC bill. **Risk accepted.** A determined client can make pages "busy" for all.

#### DR-OPS-31 · The existing `argus-keeper` Railway service's start command
**OPEN** (a Potato input: M, 2026-10-07) · CFG · ★
- **Decision.** **A Potato input** (M, 2026-10-07, (n)): Potato confirms the start command the service runs, as the
  hand-off asks (`POTATO_HANDOFF.md` (b) item 5). `argus-keeper` is ark-web's fills indexer, **not** the Global Keeper (`[SITE]`
  `ark-web/DEPLOYING.md:38`). `railway.json`'s `startCommand` overrides the image's CMD, so a service using it runs `next
  start`, never the keeper branch of `container-entrypoint.sh`; #144's `start.sh` keeps that for `SERVICE_ROLE=keeper`.
  Routing it to the entrypoint would turn on production keeper writes: M's decision.
- **Recorded.** `PR144k:173`; `[SITE]` `ark-web/tools/portal9-service/start.sh:10-18`; `POTATO_HANDOFF.md` (b) item 5.

#### DR-OPS-32 · PR #143 is merged with a merge commit, not a squash
**M** (a recommendation to Potato, who merges) · DOC · ★
- **Decision.** M, 2026-10-07 (n): recommend merging #143 into `arc-chain` with a merge commit. #144 carries merge
  commits of #143's branch; a squash would leave #144, retargeted to `arc-chain`, re-carrying #143's diff and likely
  conflicting.
- **Recorded.** `POTATO_HANDOFF.md` (a) "Merge method"; spec v2.27 §0.19 answer 1. **How to change.** Potato merges;
  the choice is his at merge time.

#### DR-OPS-33 · ID-2: rotate the identity signer set before any unpause after an incident
**M** · DOC · ★
- **Decision.** Runbook rule: after an incident, the Safe rotates the signer set (`setSignerSet`) before any unpause.
- **Recorded.** Spec v2.29 §0.21 item 6, R-ID-3, §8.2. The runbook text is to follow in the next runbook edit (not
  changed in (u)).

#### DR-OPS-34 · The Safe holds its EURC canary dev-lock tokens (no sell-back, no code)
**M** (2026-10-12; replaces M's earlier same-day ruling) · DOC · ★
- **Decision.** M, 2026-10-12 (final): **the Safe HOLDS its EURC canary dev-lock tokens**: the liquid half, and every
  tranche as it is released to it (anyone may release; it always pays the Safe). No sell-back for them and no code; what
  the treasury does with them later is outside the runbook.
- **Superseded.** ~~The Safe's EURC canary tokens (the canary dev lock: half liquid to the Safe, half locked for the Safe in 7 daily tranches) follow the existing canary sell-back rule: the liquid half when that rule runs, and each tranche as it vests and is released to the Safe (anyone may release; it always pays the Safe).~~ ~~**OPEN (owner M; code the dev team).** The rule as written (runbook §6.1) is one by-hand step at 12.12 from the canary trader's own wallet, returning to the 12.1 funder. It has no Safe path (a Safe batch must also pass `verify_batch.py` and the anchor sheet), no step for tranches that vest after 12.12, and does not say where the Safe's proceeds go. Code needed later: a Safe-batch builder for the sell (Permit2 / Universal Router approvals, a DEPLOY-11 minimum from a quote, `approve(…, 0)`), anchors and `verify_batch` coverage, a per-tranche release step; and M's ruling on the proceeds.~~
  **The gap is closed by this ruling, not by code:** nothing is sold, so no Safe batch, anchor rows, `verify_batch`
  coverage, per-tranche step or proceeds destination is needed. The canary trader's own sell-back (12.12, DR-OPS-06) is
  unchanged.
- **Recorded.** Spec v2.30 §0.22 A (N1), D (C3); spec §10 step 6; runbook §6.1, 12.12.

#### DR-OPS-35 · The EURC canary carries the dev lock; 12.1 funds its opening buy before 12.2
**M✓B** (2026-10-12: M's ruling on the builder's V5 choice; V5, design §F.2 V5; EURC because forge cannot simulate an Arc USDC transfer: **plain Foundry's forge; Arc Foundry's can, run A15, 2026-10-26, round-6 R6; the choice stands**) · DOC
- **Decision.** One canary (EURC, the second) makes a $50 opening buy at the live price with `DevLock(5,000, 1 day, 1 day, 7)`; its DEPLOY-11 minimum comes from a reverted dry run, so the Safe must hold the EURC seed and the opening buy when 12.2 generates the bundles. The final event scan expects exactly one `Locked`; 12.6 prints `PORTAL9_CANARY_DEVLOCK`.
- **Recorded.** Spec v2.30 §0.22 B (V5), §10 step 6; `V5.md` §2.6; runbook 12.1, 12.2, 12.6, 12.11; `b10654b`.

#### DR-OPS-36 · C9: the live Uniswap v4 protocol fee is disclosed and monitored
**M** (2026-10-12, final) · DOC · ★
- **Decision.** DISCLOSE + MONITOR. Spec §15 states that the protocol fee is enabled on Arc, with the facts (controller
  `0x2f2bd3F43880b9644211f16d861b0672aaB23782` since block 24,430,314; fees up to 1,000 pips per direction on Arc
  pools; the measured effect on a Portal 9 pool). The plain-language text for the site and the launch docs is
  `DISCLOSURES.md` D-1. Monitoring owner: the keeper (an alert on any `ProtocolFeeUpdated` for a Portal 9 or Portal 8
  pool; built in the keeper window).
- **Rescan.** One try of `rpc.drpc.mainnet.arc.io` for 24,730,314 → head (2026-10-12, session (ac)): refused, HTTP 400
  "ranges over 10000 blocks are not supported on free plan" (head 25,633,073). That range stays **unverified**.
- **Recorded.** Spec v2.30 §0.22 A (C9) and D (C9), §8.4b, §15; runbook §6.2 row 2; `POTATO_HANDOFF.md`.
#### DR-OPS-37 · Identity signers: three independent signing services, 2-of-3 (option A withdrawn)
**M (RULED 2026-10-15, confirmed 2026-10-16; AF-01)** · SAFE (`setSignerSet`, no redeploy) · ★
- **Decision.** The three signer keys are held by three separate signing services, one key each (M's I4 ruling of 2026-10-08, restated in `R2 J1`). GOV-02 stays "reduced and accepted" on an independent 2-of-3 set; the audit package's option-A note is withdrawn. The addresses are inputs added last (Potato).
- **Recorded.** `R2 J1` I4; `audit/P9_AUDIT_FINAL_CHANGES.md` §2 D-2, §3.1; DR-OPS-01 (rewritten), DR-D-08; spec v2.31; runbook §1 row 9. `audit/P9_AUDIT_FINAL_CHANGES.md`; session (al), 2026-10-16, `portal9/audit-final-1`.
- **Reason.** Under option A one compromised service holds two keys and can sign a claim for every identity to any recipient, claims are immediate and unlimited, and no monitor ships at launch (RV1 D3). Independent services make 2-of-3 mean two breaches.
- **Cost.** Three services instead of one, and a slower claim path. **Open:** the three services and their addresses (Potato; DR-OPS-40). ~~the Safe-owner check over all three keys (DR-D-08, not built)~~ **Built: AF-04, `5e61ffe3` (DR-D-08).**

#### DR-OPS-38 · CI: one green hosted run per job at the deploy head; the workflow ready for a large or self-hosted runner; standard JSON published
**M (RULED, I12; AF-46) · runner OPEN (M)** · CFG (workflow) / spend · ★
- **Decision.** The workflow takes its runner from `vars.PORTAL9_RUNNER`, its timeouts from `vars.PORTAL9_TIMEOUT_MINUTES` (default 240), skips swap on ≥ 60 GB or without passwordless sudo, and publishes the standard JSON of a dispatched commit (`make stdjson-bundle`, the `stdjson` job). **The runner is M's decision** (a spend): a self-hosted runner or a hosted one of at least 64 GB.
- **Recorded.** `R2 J7`, RV1 I12; `.github/workflows/portal9.yml`, `.github/scripts/portal9-ci.sh`, `contracts-portal9/Makefile`; `963890e6`. `audit/P9_AUDIT_FINAL_CHANGES.md`; session (al), 2026-10-16, `portal9/audit-final-1`.
- **Reason.** `R2`'s cold build needed 31.5 GB resident plus about 19 GB of swap and 1 h 45 min: no 16 GB hosted runner builds it.

#### DR-OPS-39 · One bearer token per surface: three (claim anomalies JSON, operator page, service health), extended to five
**M✓B (CONFIRMED 2026-10-16, AF-97)** · CFG (site)
- **Decision.** One token per surface; service health may be public with no detail.
- **Recorded.** DR-OPS-27; site branch. `audit/P9_AUDIT_FINAL_CHANGES.md`; session (al), 2026-10-16, `portal9/audit-final-1`.
- **Reason.** One leaked token exposed all three.
- **Update (session (al-2), 2026-10-17; AF-97 extended by M, 2026-10-17; site `42ec4999`, `8fced06c`):** five surfaces, five
  distinct tokens of ≥ 32 characters each: `PORTAL9_CLAIM_ANOMALIES_TOKEN` (anomalies JSON),
  `PORTAL9_CLAIM_OPERATOR_TOKEN` (operator page), `PORTAL9_SERVICE_HEALTH_TOKEN` (service health; may be public, status
  code only), `PORTAL9_CALLER_KEY_DEBUG_TOKEN` (the caller-key route, DR-OPS-29) and `PORTAL9_CTO_MONITOR_TOKEN` (the
  CTO monitor's JSON, DR-S-23). A surface whose token is unset or short answers 503, never another token's.
  `PORTAL9_CLAIM_MONITOR_TOKEN` is retired. PR #144's planned CTO operator page has no token yet: it gets its own
  when the CTO monitor (site spec §6.2 O11) is built.

#### DR-OPS-40 · The deploy inputs added last: who supplies each, where it goes, what refuses until it is filled
**M (RULED 2026-10-16: "plug and play"; listed 2026-10-17, AF-85)** · CFG · ★
- **Decision.** Nine values are added last, at deploy prep; the code and documents are built around them, and each
  but the treasury key holders (a runbook step, §1 row 18) has a tool or service that refuses until it is filled: the three identity signer addresses, `identityColdSigner` among them (Potato); the treasury key
  holders (AF-96, Potato); the Safe's address and owners (Potato); the deploy config's `rpc.paidNodeHosts` (M); the
  keeper's `operations.json` `rpc.paidNodeHosts` with the QuickNode host (M); the keeper holder's
  `KEEPER_HOLDER_KEYSTORES` and password file (needed only when the keeper's `operations.json` sets `holderFile`;
  see the update below); the Portal code hash the site pins (after deploy); the AF-29
  `twapGuard` ~~venues and~~ bands (from the deploy measurements; **run A18, 2026-10-27, AF-269: since keeper run B14 the keeper picks the venues itself, so the input is the band; a venue is an optional manual pin**); the five site bearer tokens (Potato).
- **Recorded.** `audit/P9_AUDIT_FINAL_CHANGES.md` §4.8 (each input's file and key, and what refuses); runbook §1;
  `keeper/HANDOFF.md` "Run B2", "Run B3"; site spec §5, §3.7. session (al-2), 2026-10-17.
- **Reason.** One list for the deploy-prep checklist, so no input is found missing by a refusal on deploy day.
- **Corrected 2026-10-21 (run A7, AF-142; `audit/P9_AUDIT_FINAL_CHANGES.md` §4.8 rows 4–6).** (1) **The paid node's
  host:** Potato gives M the QuickNode host (host only, no key), and M fills it in both places: the deploy config's
  `rpc.paidNodeHosts` (before M approves the re-measured config: it is part of the approved sha256) and the keeper's
  `operations.json` `rpc.paidNodeHosts` (before the new keeper's first start on Railway); "(M)" above means M fills
  them, from Potato's host (runbook §1 row 8). (2) **The holder keystores:** the service starts the holder only when
  `operations.json` sets `holderFile`, so the keystores and password file are needed only then; only
  `handoff-check --post-deploy` required them on every sending host, which keeper run B8 fixes (pending B8:
  `portal9/audit-final-1-keeper` `cccbc33e`, not yet reconciled).

#### DR-OPS-41 · dRPC retired: the allowlist is `rpc.mainnet.arc.io` plus the pinned paid node
**M (RULED 2026-10-16; AF-107)** · CODE (tooling) / CFG · ★
- **Decision.** `rpc.drpc.mainnet.arc.io` is no longer an official endpoint: the tooling's allowlist is
  `rpc.mainnet.arc.io` plus the config's `rpc.paidNodeHosts`; both deploy configs' `rpc.endpoints` hold
  `rpc.mainnet.arc.io` only; the second, independent RPC for the event scans is the paid node (`ARC_RPC_URL` /
  `ARC_RPC_URL_2`). Spec v2.31's I9a text is kept as struck history in v2.32 (§0.21 item 2c, §10 step 5). The keeper
  (run B6, AF-114) and the site spec (run C5, AF-118) do the same on their branches.
- **Recorded.** M, 2026-10-16; `R3`; `audit/P9_AUDIT_FINAL_CHANGES.md` §4.10; spec v2.32 §0.24; session (am), 2026-10-19, `portal9/audit-final-1`; `tools/deploy-config/test_rpc.py` (`test_AF_107_drpc_is_retired`).
- **Reason.** M retired it; its free plan also refused 1,000-block `eth_getLogs` ranges (measured 2026-10-10).

## Index

| ID | Area | Decision | Who | Change | Review |
|---|---|---|---|---|---|
| DR-C-01 | contracts | 80/20 FeeRouter split, Safe-adjustable 0–100% | M | SAFE | ★ |
| DR-C-02 | contracts | buybackWallet is the existing ARGUS dev wallet, a hot EOA | M | SAFE | ★ |
| DR-C-03 | contracts | Platform (treasury) share 30%, Safe-adjustable 0–70%, new launches only | M | SAFE | ★ |
| DR-C-04 | contracts | Launch fee 0 at deploy | M | SAFE |  |
| DR-C-05 | contracts | V6 surcharge cap omits Portal 8's base fee | M✓B | REDEPLOY | ★ |
| DR-C-06 | contracts | Price venue kinds are open; the Safe registers a kind with its reader | M | SAFE | ★ |
| DR-C-07 | contracts | Quote symbol check is exact bytes; lookalikes allowed | M | REDEPLOY | ★ |
| DR-C-08 | contracts | Price-read gas cap 150,000 per pool, Safe-settable 150,000–500,000 (floor on chain since Delta D1 I5) | M | SAFE / REDEPLOY (the floor) |  |
| DR-C-09 | contracts | Two-pool pricing rule; USDC-paired pools only; v4 per-read liquidity check | M | REDEPLOY |  |
| DR-C-10 | contracts | A route holds at most one current-price pool | M | REDEPLOY |  |
| DR-C-11 | contracts | Withdrawn venue stops new registrations only; revocation is reversible | M | SAFE | ★ |
| DR-C-12 | contracts | Instant price-pool changes and one shared bond price per quote (DEC-7, DEC-8) | M | SAFE | ★ |
| DR-C-13 | contracts | One-signature launch: EIP-3009 for USDC, Permit2 witness for others; Permit2 ships in v1 | M | REDEPLOY |  |
| DR-C-14 | contracts | Deployer is an explicit constructor argument | M | REDEPLOY |  |
| DR-C-15 | contracts | Compiler and build settings frozen line-wide | M | REDEPLOY |  |
| DR-C-16 | contracts | Launch gas: target ≤ 12M typical, hard limits 12.5M typical and 15M worst | M | REDEPLOY |  |
| DR-C-17 | contracts | ArgusV6LaunchMath stays a deployed, linked library; PartsFactory not split | M | REDEPLOY |  |
| DR-C-18 | contracts | Launch parts are reserved line-wide; wiring cross-check widened | M | REDEPLOY |  |
| DR-C-19 | contracts | Builder-named functions, events and errors become spec once merged | M | SPEC | ★ |
| DR-C-20 | contracts | Off-chain MUSTs are excluded from the contract requirement check | M | CODE | ★ |
| DR-C-21 | contracts | ESCROW-03 fixed: the token excludes its own address from dividends | M | REDEPLOY |  |
| DR-C-22 | contracts | Flash-loan dividend fix: inflow from excluded addresses is deny-by-default | M | REDEPLOY | ★ |
| DR-C-23 | contracts | Storage change on `ArgusV6Token.isExcluded` (bool → uint8), flagged for Potato | M | REDEPLOY | ★ |
| DR-C-24 | contracts | Identity carry per identity; donation share to the router; zero claims succeed | M | REDEPLOY |  |
| DR-C-25 | contracts | Closed-epoch payee is Safe-recoverable | M | REDEPLOY | ★ |
| DR-C-26 | contracts | HOOK-11 clamp edge accepted | M | REDEPLOY |  |
| DR-C-27 | contracts | Donations refused by the hook; the locker settles both signs | M | REDEPLOY |  |
| DR-C-28 | contracts | Crank numbers final | M | REDEPLOY |  |
| DR-C-29 | contracts | One bucket level per group; the griefer property stated as measured | M | REDEPLOY | ★ |
| DR-C-30 | contracts | Attack acceptance thresholds | M | SPEC |  |
| DR-C-31 | contracts | The liquidity gate is the only JIT defence | M | REDEPLOY |  |
| DR-C-32 | contracts | Liquidity swap share computed at the planned post-swap price | M | REDEPLOY |  |
| DR-C-33 | contracts | Blocklisted escrow: cranks revert, no executor change | M | REDEPLOY | ★ |
| DR-C-34 | contracts | Opening-buy recipient is inflow for the rest of the launch transaction | M | SPEC | ★ |
| DR-C-35 | contracts | Permissionless `retryLock`; one lock vault for Portal 9's life | M | REDEPLOY | ★ |
| DR-C-36 | contracts | Audit proceeds on the placeholder vault interface; the vault is a scoped delta review | M | REDEPLOY | ★ |
| DR-C-37 | contracts | Desk bounds: 10 pending applications per token; setter bounds | M | SAFE (inside bounds) / REDEPLOY (the bounds) | ★ |
| DR-C-38 | contracts | A 10% holder can block a CTO by re-applying | M | REDEPLOY | ★ |
| DR-C-39 | contracts | A callable creator-of-record contract keeps its launch safe from takeover | M | REDEPLOY | ★ |
| DR-C-40 | contracts | DEC-2 sub-defaults built as written | M | REDEPLOY | ★ |
| DR-C-41 | contracts | Payout request binds the expected wallet | M | REDEPLOY |  |
| DR-C-42 | contracts | Signer set empty at deploy; 2 ≤ threshold ≤ n ≤ 7; required before the final unpause | M | SAFE |  |
| DR-C-43 | contracts | Carry moves by claim right; `migrateTokens` Safe-only; `bind` refuses a migrated key | M | REDEPLOY |  |
| DR-C-44 | contracts | No Portal pre-check for a migrated-away identity key | M | REDEPLOY | ★ |
| DR-C-45 | contracts | `MAX_TOKENS_PER_CLAIM` 50 | M | REDEPLOY |  |
| DR-C-46 | contracts | Baskets are fixed-quantity; at most 3 constituents | M | REDEPLOY |  |
| DR-C-47 | contracts | `setBasketFactory` is Safe-only and one-shot; only the FeeRouter's is validated | M✓B / M | REDEPLOY |  |
| DR-C-48 | contracts | No v4 constituent legs in v1; USDC/ARGUS Zap sells deliver constituents; Zap buys not limited | M | REDEPLOY (a new Zap; the Zap is replaceable) | ★ |
| DR-C-49 | contracts | Zap trust and stray tokens; no fallback for a blocklisted router | M | REDEPLOY |  |
| DR-C-50 | contracts | Built but not in the spec: escrow binds IdentityClaims; transient callback flag (confirmed, Q-27-3) | M✓B | SPEC | ★ |
| DR-C-51 | contracts | The basket cap stays 3 (measured griefed); the path to 4 is written down | M | REDEPLOY | ★ |
| DR-C-52 | contracts | A griefed price route counts as a worst-case launch, live routes as typical | M | SPEC | ★ |
| DR-C-53 | contracts | F1: the price-read guard reserves no gas for the bond write (closed (u) by the on-chain 150,000 floor, I5) | M | REDEPLOY | ★ |
| DR-C-54 | contracts | Hook bond-read reserve 186,000 (I14) | M | REDEPLOY | ★ |
| DR-C-55 | contracts | `wire` requires its ten addresses to be distinct (I8a) | M | REDEPLOY |  |
| DR-C-56 | contracts | Checked cast on the seed and opening buy (I8b) | M | REDEPLOY |  |
| DR-C-57 | contracts | One Safe correction of a DEX factory's venue kind (I8d, option E) | M | SAFE (the correction) / REDEPLOY (the rule) | ★ |
| DR-C-58 | contracts | LineControl paused at construction (I9) | M | REDEPLOY |  |
| DR-C-59 | contracts | IDENTITY launches cannot be taken over, by the current payout mode (I11) | M | REDEPLOY | ★ |
| DR-C-60 | contracts | EURC and ARGUS TWAP-only; never a v4 route next to two TWAPs (PRICE-1) | M | CFG / SAFE | ★ |
| DR-C-61 | contracts | The non-payee creator-of-record dead end is accepted (I3) | M | SPEC | ★ |
| DR-C-62 | contracts | FEES-7 and FEES-4 accepted as Low / Info and skipped | M | — |  |
| DR-C-63 | contracts | I7: bond-latch timing accepted as a risk; no `confirmBond()` | M | SPEC | ★ |
| DR-C-64 | contracts | The lock lane is removed; the vault becomes an optional dev-supply lock (done: v2.29 lane, v2.30 vault) | M | REDEPLOY | ★ |
| DR-C-65 | contracts | Vault scope: an optional dev-supply lock at launch, and a general-purpose vesting vault | M | REDEPLOY | ★ |
| DR-C-66 | contracts | A lock's beneficiary is fixed forever at lock time | M | REDEPLOY | ★ |
| DR-C-67 | contracts | G1: this line builds the vault; Redbullish out | M | REDEPLOY | ★ |
| DR-C-68 | contracts | G2: the beneficiary is named at lock time; default the wallet that locked | M | REDEPLOY |  |
| DR-C-69 | contracts | G3: locks are tied to the wallet that locked them, never re-resolved to the creator | M | REDEPLOY |  |
| DR-C-70 | contracts | G3b: the schedule is chosen per launch, within limits | M | REDEPLOY |  |
| DR-C-71 | contracts | G3c: each lock's beneficiary is fixed forever; a later lock can name a different wallet | M | REDEPLOY |  |
| DR-C-72 | contracts | E1: a Portal size pass first, measured (R-POR-12's margin) | M | REDEPLOY | ★ |
| DR-C-73 | contracts | E2: no dividends while locked; the vault is in every launch's exclusion set | M | REDEPLOY |  |
| DR-C-74 | contracts | E3: the dev lock's beneficiary is `openingBuyRecipient`; in the vault's own `lock`, zero = `msg.sender` | M | REDEPLOY |  |
| DR-C-75 | contracts | E4: a fixed beneficiary that becomes unusable is accepted, and disclosed | M | SPEC | ★ |
| DR-C-76 | contracts | E5: no top-up; every lock is a new id | M | REDEPLOY |  |
| DR-C-77 | contracts | E6: no extend | M | REDEPLOY |  |
| DR-C-78 | contracts | E7: anyone may release; it always pays the fixed beneficiary | M | REDEPLOY | ★ |
| DR-C-79 | contracts | E8: the schedule limits | M | REDEPLOY | ★ |
| DR-C-80 | contracts | E9: no schedule pre-check in the Portal (variant 1c) | M | REDEPLOY | ★ |
| DR-C-81 | contracts | E10 OVERRIDDEN: a partial dev lock | M | REDEPLOY | ★ |
| DR-C-82 | contracts | E11: the schedule is relative to inclusion, recorded as absolute | M | REDEPLOY |  |
| DR-C-83 | contracts | E12 AMENDED: `OpeningBuy` unchanged by a dev lock | M | REDEPLOY | ★ |
| DR-C-84 | contracts | E13: no on-chain per-token lock index; a paginated per-beneficiary index | M | REDEPLOY |  |
| DR-C-85 | contracts | E14: no on-chain identity check of the vault in `wire`; the checker pins it | M | SCRIPT |  |
| DR-C-86 | contracts | E16: `bucketState` returns a 4-tuple | M | REDEPLOY |  |
| DR-C-87 | contracts | E17: DELTA_D1's I1 is moot; I8c is moot | M | — | ★ |
| DR-C-88 | contracts | E18: `PortalWiring.lockVault` renamed `vestingVault`, same position (slot 7) | M | REDEPLOY |  |
| DR-C-89 | contracts | E20: the vault's name is `ArgusV6VestingVault` | M | REDEPLOY |  |
| DR-C-90 | contracts | C10: the hook's bond-read reserve 187,000 (re-measured over address layouts; 204,000 since DR-C-94) | M | REDEPLOY | ★ |
| DR-C-91 | contracts | R2-C-1: `releaseMany` is all-or-nothing against planted locks (accepted in the contract) | M | REDEPLOY | ★ |
| DR-C-92 | contracts | R2-C-4: forgeable creator locks; spammable per-beneficiary index (Info, accepted) | M | REDEPLOY |  |
| DR-C-93 | contracts | R2-C-5: `correctDexFactoryKind`'s premise holds for single-shape factories (Info, accepted) | M | REDEPLOY |  |
| DR-C-94 | contracts | R2-C-2: the bond-read reserve 204,000; I-16 covers single- and two-hop routes; 3+ hops accepted | M | REDEPLOY | ★ |
| DR-C-95 | contracts | RA-C-1: the reserve stays 204,000 (option D): UR one and two hops guaranteed; 3+ hops and every Zap sell accepted; every Zap call ≥ 2,300,000 gas (Zap buys thin-margin; RA-T-4 closed) | M | REDEPLOY | ★ |
| DR-C-96 | contracts | I8: `correctDexFactoryKind` is option E; "unused" not checked on chain (accepted) | M | CODE |  |
| DR-C-97 | contracts | RA-C-1 restated: a Zap sell can revert in a gas band, even with a working registry (accepted) | M✓B | DOC |  |
| DR-C-98 | contracts | `wire`'s vault slot vs the PoolManager / PositionManager / FeeRouter / Portal: enforced off chain | M✓B | SCRIPT |  |
| DR-C-99 | contracts | Double-entry-point token in the vault: sweepable through its second address (accepted Info) | M✓B | DOC |  |
| DR-C-100 | contracts | Rebase / reflection yield on a locked token is sweepable surplus (accepted) | M✓B | DOC |  |
| DR-C-101 | contracts | J10 (DL25): the opening buy may cross the bond; latches on the next block's first public swap | M | REDEPLOY | ★ |
| DR-C-102 | contracts | J11 (DL26): a contract launcher's creator of record is its WALLET payout wallet (SPLIT refused, IDENTITY unchanged); the addresses stay keyed on the launcher (AF-120) | M; the dev team (AF-120) | REDEPLOY | ★ |
| DR-C-103 | contracts | A rejected takeover application's fee goes to the router | M | REDEPLOY | ★ |
| DR-C-104 | contracts | Dust sells in second 0 can pay up to their whole gross (accepted) | M | DOC |  |
| DR-C-105 | contracts | The Zap's amount error; the whitelist holds standard Uniswap v3 and Aero Lite pools only | M | REDEPLOY / SAFE |  |
| DR-C-106 | contracts | `Launched` names the launcher (`address launcher`, unindexed, last); the types' comments name the launcher (AF-121, AF-122) | M | REDEPLOY | ★ |
| DR-C-107 | contracts | WETH is not admitted at deploy (its pool at 0.743x its floor, run A11); the Safe admits it later, runbook §6.4 (I2 reversed for WETH only; AF-176, AF-177) | M | CFG / SAFE | ★ |
| DR-C-108 | contracts | EURC prices from two TWAP pools (Aero Lite primary, Uniswap v3 fee 500), band 25 bps (PRICE-1 reversed for EURC only; AF-178; superseded by DR-C-109) | M | CFG / SAFE | ★ |
| DR-C-109 | contracts | GBPA is not admitted at deploy, and EURC prices from its Uniswap v3 fee-500 pool alone, band 0, after Aero's full launch (runs A16 / A16b; AF-249, AF-250) | M | CFG / SAFE | ★ |
| DR-C-110 | contracts | M's concentration rule for every post-deploy route change: (a) 7 days of history, (b) 7-day harmonic minimum >= 0.25x the floor, (c) no position above 80% of in-range liquidity; advisory columns, no tool change; a failing deploy route shown to M (AF-314) | M | DOC / SAFE | ★ |
| DR-C-111 | contracts | Archery v3 is not approved as a price venue (one EOA owns the factory and fee roles, no source or audit, a 659 s oracle under the $10,000 cost target, unknown LPs); revisit only with matching published source, a multisig or timelock owner, a raised cardinality and DR-C-110 passing; WETH on Aero's `0xad5e…` alone (AF-330) | M | DOC / SAFE | ★ |
| DR-C-112 | contracts | Aero's `0x7F83` into `LineControl.dexFactories`: one Safe transaction by hand right after the unpause, `addDexFactory(0x7F83…, 2)` at nonce 13 (`nonce()` 14), not in bundle 1; a six-point signer checklist (runbook 12.11a; AF-332) | M | DOC / SAFE | ★ |
| DR-C-115 | contracts | The v4 quote add-on, enabled by the Safe only after 12.11b: M3 (`V4_RECORDED_TWAP`, recorder and reader, a Safe band) and M1 (`SAFE_SET_PRICE`, feed and reader, an expiry); defaults 30 s / 150 s / 10 / 600 s, `maxDevTicks` 20; band ceilings 4 hookless, 2 hooked; DR-C-110 amended for recorded routes; a dedicated `addon` keeper key, feeding on the paid node; Argus tokens M1 at launch and M3 opt-in after AF-350; Portal 7/8 M1-only; site O21, O23 | M | DOC / SAFE / TOOL / KEEPER | ★ |
| DR-C-114 | contracts | No `src/` change before deploy; an asset whose only pool is a Uniswap v4 pool (every Argus-launched token) cannot be a quote at launch (`PrimaryMustBeTwap`, `V4PoolHasHook`; the registry immutable in the Portal, the TaxHook, the BasketFactory); the post-launch path (a new audited reader and a v4 price-history contract) to evaluate, with the auditor's view on the hooked-pool rule and circular pricing (Andrew's round 7, R5); run A23: the limitation stands for the line, DR-C-115 is how v4 quotes come in | M | SPEC / REDEPLOY | ★ |
| DR-C-113 | contracts | Aero's `0x7F83` approved as an `AERO_LITE_TWAP` price venue on deploy day, step 12.11b (§6.7's procedure, `venues.py` + `verify_batch.py`) at nonce 14 (`nonce()` 15), the venue only, no route change; 12.11a and 12.11b in the canary manifest's plan (Andrew's round 7, R1) | M | DOC / SAFE / TOOL | ★ |
| DR-D-01 | deploy tooling | The deploy tooling is the only supported path (tool-first rule) | M | DOC | ★ |
| DR-D-02 | deploy tooling | J-R2-SC accepted: forge never verifies `safeCreationTx` (superseded (u): I6, the forge gate verifies it) | M | SCRIPT | ★ |
| DR-D-03 | deploy tooling | Canary path trusts the predicted line on a direct forge run | M | SCRIPT | ★ |
| DR-D-04 | deploy tooling | The forge gate pins Arc's known values from one source | M | SCRIPT | ★ |
| DR-D-05 | deploy tooling | Measured values are not pinned; M's diff review is the control | B | CFG | ★ |
| DR-D-06 | deploy tooling | Config freshness: `measuredAtBlock` at most 170,000 blocks old (in the forge gate since (u), I9b) | M | CFG (lower only) / CODE (raise) | ★ |
| DR-D-07 | deploy tooling | teamWallet may equal the Safe | M | CFG (before stage A) / SAFE (`setWallets`, after) | ★ |
| DR-D-08 | deploy tooling | The cold identity key is checked; the two hot keys are not compared to the Safe owners | M / B | CODE | ★ |
| DR-D-09 | deploy tooling | Role separation for keeper, canary trader and deployer | M / B | CODE |  |
| DR-D-10 | deploy tooling | Audit binding: the tool runs only at the audited commit | B | CODE |  |
| DR-D-11 | deploy tooling | RPC rules for the deploy (official RPCs only since (u), I9a) | M / B | CODE |  |
| DR-D-12 | deploy tooling | Safe checks fail closed; IA3-005 accepted without a measured pre-fix red | M | SCRIPT |  |
| DR-D-13 | deploy tooling | Null addresses refuse; canary roles refuse only at the canary | M | CFG |  |
| DR-D-14 | deploy tooling | Every off-chain consumer takes addresses from the predicted file | M / B | DOC |  |
| DR-D-15 | deploy tooling | Bundle structure | M | SCRIPT |  |
| DR-D-16 | deploy tooling | Linked Portal build; Etherscan inputs generated, not committed | M | SCRIPT |  |
| DR-D-17 | deploy tooling | Canary order: one Safe transaction per canary launch | M | SCRIPT |  |
| DR-D-18 | deploy tooling | Canary seed tolerance 5% and allowance reset | M | CFG (env) | ★ |
| DR-D-19 | deploy tooling | Canary roles and funding | M | CFG | ★ |
| DR-D-20 | deploy tooling | Canary buys use `amountOutMinimum` 0 (superseded (u): quote less 1%, DEPLOY-11) | B | SCRIPT | ★ |
| DR-D-21 | deploy tooling | A reverted canary batch: 12.2 while `nonce()` is 3; after a launch, the runbook §6.3 procedure | M | DOC | ★ |
| DR-D-22 | deploy tooling | Change control during the deploy | M | DOC | ★ |
| DR-D-23 | deploy tooling | Rehearsal on a local Arc fork, re-run before mainnet, with the real keeper | M / B | CODE | ★ |
| DR-D-24 | deploy tooling | Logged deploy-tooling Lows | B | SCRIPT / CODE | ★ |
| DR-D-25 | deploy tooling | Verify-batch tool and anchor sheet; owners and threshold from the config (DEPLOY-1..4) | M | CODE | ★ |
| DR-D-26 | deploy tooling | The Portal 8 treasury Safe is never team or buyback (DEPLOY-5..8); the add-on check is open | M | CODE | ★ |
| DR-D-27 | deploy tooling | Broadcasting through `tools/portal9-broadcast` (DEPLOY-10..15) | M | CODE | ★ |
| DR-D-28 | deploy tooling | Stage B is re-runnable (I9c) | M | SCRIPT |  |
| DR-D-29 | deploy tooling | The price-read cap and TWAP windows are pinned (DEPLOY-17) | M | SCRIPT / CODE |  |
| DR-D-30 | deploy tooling | No paid RPC key in committed reports or config (DEPLOY-9) | M | CODE |  |
| DR-D-31 | deploy tooling | E15: the vault is deployed in stage A by CREATE2 with the Safe; `N_LINE` 17; the `lockVault` input removed | M | SCRIPT | ★ |
| DR-D-32 | deploy tooling | R2-T-1 / R2-T-2: only a Portal-deposited lock is the canary's dev lock | M | CODE / SCRIPT | ★ |
| DR-D-33 | deploy tooling | R2-T-3: the line and the vault checked before stage B's wire (`prewire`) | M | SCRIPT / CODE | ★ |
| DR-D-34 | deploy tooling | R2-T-6: the DEPLOY-15 approval stays a hash file approved by M's commit; broadcaster audit-bound | M | CODE | ★ |
| DR-D-35 | deploy tooling | R2-T-7: `verify_batch` binds targets, values and the MultiSend; `verify` needs `--rpc-url` | M / B | CODE | ★ |
| DR-D-36 | deploy tooling | R2-T-8: `_standIns` skips DEPLOY-15 only on a verified local anvil tied to the run | M / B | SCRIPT | ★ |
| DR-D-37 | deploy tooling | R2-T-4, R2-T-5, R2-T-9, R2-T-10: endpoint, redaction and scan hardening; Info notes | M | CODE |  |
| DR-D-38 | deploy tooling | RA-T-1: the block-hash tie proves the same chain, not a local fork (accepted) | M | SCRIPT | ★ |
| DR-D-39 | deploy tooling | RA-T-2: `verify_batch` binds every argument (re-derived, or bounded where timing-dependent) | M / B | CODE | ★ |
| DR-D-40 | deploy tooling | RA-T-3, 5, 6, 9, 10, 11: loopback, guard tests, IPv6 redaction, eventscan audit-bound, decode, pre-wire nonce | M | CODE |  |
| DR-D-41 | deploy tooling | RA-T-7, RA-T-8: the status lock walk and the scan's cross-check coverage (accepted Info) | M | DOC |  |
| DR-D-42 | deploy tooling | check-reqs: an amended requirement needs a test dated at or after its amendment | M✓B | CODE |  |
| DR-D-43 | deploy tooling | USDC canary buys (12.5) and canary cranks (12.7) from the keeper's driver, not forge | M | SCRIPT / DOC | ★ |
| DR-D-44 | deploy tooling | Freshness extension past 170,000 blocks: re-measure, M's approval, the preflight | M | DOC / CODE | ★ |
| DR-D-45 | deploy tooling | No RPC URL on a command line (`--rpc-url arc`); `ARC_RPC_URL` only on an official or pinned host | M | CODE / DOC | ★ |
| DR-D-46 | deploy tooling | Slither's reentrancy detectors on `src/`: 27 results, no defect | M✓B | DOC |  |
| DR-D-47 | deploy tooling | The USDC canary buys from `canary-trade-usdc` (cast), not forge | M | CODE / DOC | ★ |
| DR-D-48 | deploy tooling | The freshness extension after bundle 1 moves `measuredAtBlock` only | M | CODE / DOC | ★ |
| DR-S-01 | site | Q1: a halted index is cleared only by the halt-clear tool | M | CODE | ★ |
| DR-S-02 | site | Q2: optional second endpoint before an index halts | M | CFG | ★ |
| DR-S-03 | site | Q3: the events API stays public, with caps | M | CFG | ★ |
| DR-S-04 | site | Readers refuse a stale index | B | CFG |  |
| DR-S-05 | site | A reorg behind the checkpoint halts the index; no rewind | B | CODE | ★ |
| DR-S-06 | site | "Every Portal 9 event" = the 106 events the Portal 9 contracts emit | B | CODE | ★ |
| DR-S-07 | site | Claim states; Claimable is the live `owedTo` | M | CODE |  |
| DR-S-08 | site | Signer services are out of scope for #144; signer-log reconciliation disabled | M | CODE | ★ |
| DR-S-09 | site | The claim monitor is event-only and sends no alerts | M | CODE | ★ |
| DR-S-10 | site | Large-claim threshold keyed by quote token, off unless set | M | CFG | ★ |
| DR-S-11 | site | Change-near-claim window 600,000 blocks | M | CFG |  |
| DR-S-12 | site | Monitor access: bearer token; JSON is bearer-only | M | CFG / CODE | ★ |
| DR-S-13 | site | Operator login: httpOnly cookie; limiter never locks out; page off by default | M | CFG / CODE | ★ |
| DR-S-14 | site | "Claimed" = the contract's `claimedFrom` | M | CODE |  |
| DR-S-15 | site | No relayer in v1 | M | CODE | ★ |
| DR-S-16 | site | Gas figures are estimates; estimate after the typed-data signature | M | CODE |  |
| DR-S-17 | site | Trading UI: slippage 0.1–10% (default 1%), 60 s quote life | M✓B | CODE | ★ |
| DR-S-18 | site | Zap address from configuration pinned to the manifest | M | CFG | ★ |
| DR-S-19 | site | Trading builder defaults | B | CODE |  |
| DR-S-20 | site | Feature flags default off | B | CFG | ★ |
| DR-S-21 | site | The site shows the decoded launch details before a permit signature | M | CODE | ★ |
| DR-S-22 | site | CTO monitor deferred to a follow-up PR | M | CODE | ★ |
| DR-S-23 | site | CTO monitor design decided; "buy monitor" dropped | M | CODE | ★ |
| DR-S-24 | site | DefiLlama: forfeits stay under holder dividends | M | CODE |  |
| DR-S-25 | site | DefiLlama: the 80% buyback leg is ProtocolRevenue | M | CODE |  |
| DR-S-26 | site | Integrations: basket valuation; local only; GeckoTerminal unverified | M / B | CODE |  |
| DR-S-27 | site | Residual site Lows logged, not fixed | B | CODE | ★ |
| DR-S-28 | site | No server log line or error response carries a secret | M | CODE | ★ |
| DR-S-29 | site | A claim signed with the cold identity key (one of three independent services' keys) is an anomaly; the claim monitor must flag it (deferred build item) | M | CODE | ★ |
| DR-S-30 | site | E19: what the site shows for the vault | M | CODE | ★ |
| DR-S-31 | site | G5: the site is a spec for Potato | M | DOC | ★ |
| DR-S-32 | site | RA-S-1…RA-S-5: the site spec's re-audit corrections | M | DOC |  |
| DR-S-33 | site | DR-C-95 on the site: every Zap call ≥ 2,300,000 gas (buys included); UR routes ≤ 2 hops | M | CODE / CFG | ★ |
| DR-S-34 | site | The three off-chain monitors: the keeper's alerts are the path; claim alerts via the webhook; owners named | M✓B | DOC / CODE | ★ |
| DR-S-35 | site | Port defaults: `maxSeedQuote` = live seed × 1.02; `maxLaunchFee` exact | M✓B | CODE | ★ |
| DR-S-36 | site | Opening buy `minTokensOut` = quote less slippage, with or without a dev lock | M✓B | CODE | ★ |
| DR-S-37 | site | Head latest − 32; Transfer and Swap indexed | M✓B | CODE |  |
| DR-S-38 | site | The site's four logged Lows fixed (min out, CSP, HSTS, `ws`) | M✓B | CODE |  |
| DR-K-01 | keeper | O-15: sign every Portal 9 send at `KEEPER_MAX_GAS` | M | CODE (behaviour) / CFG (value) | ★ |
| DR-K-02 | keeper | `eth_simulateV1` at the exact signed gas is the mandatory P9 preflight | B | CODE | ★ |
| DR-K-03 | keeper | The 4th reorg recovery of one subject within 60 min is refused | M | CODE | ★ |
| DR-K-04 | keeper | Reorg quarantine (H22a, H22c) and how it is cleared | M | CODE | ★ |
| DR-K-05 | keeper | H14: the mempool-conflict check is best-effort | M | CODE | ★ |
| DR-K-06 | keeper | Finalized-block pin deferred until the paid endpoint is measured | M | CODE | ★ |
| DR-K-07 | keeper | Gas price ceiling and fee bump | B | CFG / CODE | ★ |
| DR-K-08 | keeper | Step-3b results accepted as they are | M | CODE |  |
| DR-K-09 | keeper | Keeper behaviour the spec relies on | M | CODE |  |
| DR-K-10 | keeper | Portal 8 failover crank off; optional P9 bond refresh off | B | CFG | ★ |
| DR-K-11 | keeper | Logged keeper Lows | B | CODE |  |
| DR-K-12 | keeper | Which document governs the keeper: the Global Keeper PRD (Q-27-1) | M | SPEC | ★ |
| DR-K-13 | keeper | The keeper's `eth_call` fallback versus spec §8.4: degraded mode only | M | CODE | ★ |
| DR-K-14 | keeper | RA-K-1: a nonce waiting behind a closed module gate raises `module-gated` per nonce; only an explicit `false` cancels | M | CODE | ★ |
| DR-K-15 | keeper | `module-gated` also goes critical when all sending is stopped: accepted as built | M | CODE | ★ |
| DR-K-16 | keeper | RA-K-2…RA-K-5: C9 off critical; wrong P8 params critical; unknown-pool updates pruned; head refresh throttled | M | CODE |  |
| DR-K-17 | keeper | Every crank mode needs a webhook; handoff-check requires D-1's five conditions | M✓B | CODE | ★ |
| DR-K-18 | keeper | P8 failover on at cutover; old keeper stoppable only after the cutover preflight | M✓B | CODE / DOC | ★ |
| DR-K-19 | keeper | One launch per pass on day 1, bound B(N) = 4·N·(1 s + t_pass) | M✓B | CFG |  |
| DR-K-20 | keeper | PRICE-1 guard: TWAP vs second-venue spot deviation alerts | M✓B | CODE / CFG | ★ |
| DR-K-21 | keeper | handoff-check modes: `--pre-deploy`, full, `--post-deploy` | M / B | CODE | ★ |
| DR-K-22 | keeper | Official-host allowlist (startup, evidence scripts, probes); `rpc.paidNodeHosts` | M / B | CODE / CFG | ★ |
| DR-K-23 | keeper | Run B3's residuals: three accepted, three queued | B | CODE / DOC | ★ |
| DR-OPS-01 | ops | Identity signers: three independent services, 2-of-3 (rewritten (al); was option A) | M | SAFE (`setSignerSet`, no redeploy) | ★ |
| DR-OPS-02 | ops | The X / GitHub verification in front of the signing service is Potato's | M | — | ★ |
| DR-OPS-03 | ops | Portal 1–8 treasury forwarding is post-deploy (confirmed, Q-27-2) | M✓B | DOC | ★ |
| DR-OPS-04 | ops | No deploy without the lock vault | M | — | ★ |
| DR-OPS-05 | ops | Treasury key holders are Potato inputs | B | — | ★ |
| DR-OPS-06 | ops | Canary sell-back by hand, to the 12.1 funder | M | DOC | ★ |
| DR-OPS-07 | ops | Sell-back parameters | B | DOC | ★ |
| DR-OPS-08 | ops | The trade panel's sell path is driven once by hand after deploy | M | DOC | ★ |
| DR-OPS-09 | ops | Liquidity floors: 25% of the 7-day median L for every pool | M | CFG (before deploy) / SAFE (after) | ★ |
| DR-OPS-10 | ops | ~~Five quotes at deploy; XAUM and GBPA not admitted~~ ~~Seven quotes at deploy~~ Six quotes at deploy (run A12: WETH admitted later, DR-C-107); liquidity is the only admission test (u, I2) | M | CFG / SAFE | ★ |
| DR-OPS-11 | ops | TWAP windows, `minCrankRaw` and the window test (the window test no longer gates admission, (u)) | M | CFG (before deploy) / SAFE (after) | ★ |
| DR-OPS-12 | ops | Standard baskets USDC/EURC and USDC/ARGUS, $1 unit | M | SAFE |  |
| DR-OPS-13 | ops | No verification service; the Etherscan team verifies after a one-time manual handover; no Sourcify (DEC-6; (u)) | M | — |  |
| DR-OPS-14 | ops | X and GitHub at launch; other providers later (DEC-5) | M | SAFE |  |
| DR-OPS-15 | ops | Portal 8's attest module must be disabled now | M | SAFE (Portal 8 Safe) | ★ |
| DR-OPS-16 | ops | The root `SESSION_LOG.md` is frozen | M | CODE |  |
| DR-OPS-17 | ops | CI shape | M | CODE | ★ |
| DR-OPS-18 | ops | QuickNode Enterprise is the production RPC | P | CFG | ★ |
| DR-OPS-19 | ops | Railway with 24 GB as the keeper host | P | CFG |  |
| DR-OPS-20 | ops | Keeper cutover: shadow first (72 h as three 24 h windows), Portal 8 enabled in the GK first, then Global-only; decoupled from the Portal 9 launch (u) | M | DOC | ★ |
| DR-OPS-21 | ops | 72 h `KEEPER_SEND=0` run before `KEEPER_SEND=1` | M | CFG | ★ |
| DR-OPS-22 | ops | Keeper volume bootstrap mode | B | CODE |  |
| DR-OPS-23 | ops | Keeper signing lanes: 16 keys, not one | M | CFG | ★ |
| DR-OPS-24 | ops | Keeper alerting: webhook required, kill switch, dead-man monitor | B | CFG | ★ |
| DR-OPS-25 | ops | Keeper operator scripts in the image; the Docker check in CI | M / B | CODE |  |
| DR-OPS-26 | ops | OPS-M2: the four index runners run inside `argus-web` | M | CFG | ★ |
| DR-OPS-27 | ops | Supervisor and Railway defaults for the site | B | CFG | ★ |
| DR-OPS-28 | ops | Site sizing and the index RPC | B | CFG | ★ |
| DR-OPS-29 | ops | Proxy hops for the per-caller limiter | M / B | CFG | ★ |
| DR-OPS-30 | ops | R3-M4 accepted: several IPv4 addresses can fill the global page cap | B | CODE | ★ |
| DR-OPS-31 | ops | The existing `argus-keeper` Railway service's start command (a Potato input) | OPEN | CFG | ★ |
| DR-OPS-32 | ops | PR #143 is merged with a merge commit, not a squash (recommendation) | M | DOC | ★ |
| DR-OPS-33 | ops | ID-2: rotate the identity signer set before any unpause after an incident | M | DOC | ★ |
| DR-OPS-34 | ops | The Safe holds its EURC canary dev-lock tokens (no sell-back, no code) | M | DOC | ★ |
| DR-OPS-35 | ops | The EURC canary carries the dev lock; 12.1 funds its opening buy before 12.2 | M✓B | DOC |  |
| DR-OPS-36 | ops | C9: the live Uniswap v4 protocol fee is disclosed and monitored | M | DOC | ★ |
| DR-OPS-37 | ops | Identity signers: three independent signing services, 2-of-3 (option A withdrawn) | M | SAFE | ★ |
| DR-OPS-38 | ops | CI ready for a large / self-hosted runner; standard JSON published; the runner is M's decision | M | CFG | ★ |
| DR-OPS-39 | ops | One bearer token per surface (five since 2026-10-17) | M✓B | CFG |  |
| DR-OPS-40 | ops | The deploy inputs added last, each with its file and its refusal | M | CFG | ★ |
| DR-OPS-41 | ops | dRPC retired: `rpc.mainnet.arc.io` plus the pinned paid node | M | CODE / CFG | ★ |

Ledger rows L-C-01…L-C-22: see "Contracts: confirmations ledger" (who M✓B, change REDEPLOY, review no).
