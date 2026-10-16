# P9 audit final changes

**What this is.** This file lists every change that takes Portal 9 from the hand-off state to the line that deploys.
It records the final decisions, the answers to open questions, and each change from the current code to the finished
line. Read it as the final spec with the new and changed parts pulled to the front. Spec v2.30 still describes
everything that does not change. The per-run audit history stays in [`AUDIT_CHANGELOG.md`](AUDIT_CHANGELOG.md), and
this file does not replace it.

**Started:** 2026-10-15, by Argus (M). **Status: scope final** (M, 2026-10-16). `R2` as updated 2026-10-15 22:22 UTC is
the last input, every decision is settled (§2), and the code runs start. The external audit follows the code; M
manages it (§6).

## Contents

- [0. Baseline and sources](#0-baseline-and-sources)
- [1. The finished line, in one page](#1-the-finished-line-in-one-page)
- [2. Decisions (settled 2026-10-16)](#2-decisions-settled-2026-10-16)
- [3. Rulings ledger](#3-rulings-ledger)
- [4. Changes from current to final, by area](#4-changes-from-current-to-final-by-area)
- [5. The builder defaults and the dev team's open items: decisions](#5-the-builder-defaults-and-the-dev-teams-open-items-decisions)
- [6. Test results and the external audit](#6-test-results-and-the-external-audit)
- [7. How a code run uses this file](#7-how-a-code-run-uses-this-file)
- [8. Change log of this file](#8-change-log-of-this-file)

---

## 0. Baseline and sources

**Baseline (what "current" means everywhere below).**

| Part | Branch | Commit | Note |
|---|---|---|---|
| Contracts, tooling, docs | `portal9/vesting-vault` (PR #151) | tag `portal9-audit-2026-10-14` = `e1fac943` | `cfd928f6` follows the tag and changes docs only (session log (aj-3)) |
| Keeper | `portal9/keeper-followup` (PR #152) | `f2c99fbc` | |
| Site spec | `portal9/site-spec` (PR #153) | `7c226ee8` | `docs/portal9/site/SITE_SPEC_FOR_POTATO.md` |
| Spec | `docs/portal9/ARGUS_PORTAL9_PRD_FINAL_v2.30_2026-10-12.md` | — | The finished line's spec will be v2.31 (row AF-80) |

**Sources.**

- **`R2`**: "Portal 9 implementation review, round 2: what needs attention", by Andrew (lead researcher, Argus). It is
  dated 2026-10-14, its rulings are dated 2026-10-15, and it was read from its claude.ai page on 2026-10-15. Items are
  cited by their numbers: `R2 J1` … `R2 J9`, plus the build and test table (`R2 runs`).
  - Its evidence files are not in this repo: `Portal 9/impl/review2/R2-1…R2-6`, the eight review tests in
    `Portal 9/impl/review2/tests/`, `OWNER_RULINGS_2026-10-08.md`, the run logs
    (`Portal 9/impl/review2/vps-logs-2026-10-15.tgz`, RPC URL redacted) and the Slither report
    (`slither-0.11.6-curated-2026-10-15.json`). Row AF-47 asks Andrew for them.
- **`RV1`**: [`inbox/PORTAL9_IMPL_REVIEW_DECISIONS_2026-10-08.md`](../inbox/PORTAL9_IMPL_REVIEW_DECISIONS_2026-10-08.md),
  the round-1 review as the repo holds it. According to `R2 J1`, this is the copy from before the walkthrough, with no
  rulings filled in.
- **Register**: [`DECISIONS_REGISTER.md`](../DECISIONS_REGISTER.md) (`DR-…` IDs). **Spec**: v2.30 (§ numbers).
- **Line numbers**: all are at `e1fac943` unless a row says otherwise. A code run re-reads each one before it edits.

**Standing rules.**

1. **No `src/` changes** (M, 2026-10-15: "no changes unless needed"). Every row below is tests, scripts, tooling,
   keeper, site spec, config or docs. If a row can't be done without a contract change, the run stops that row and
   reports it; a contract change gets its own row with the reason, and the audit tag stops matching from that commit
   on.
2. **Official Arc endpoints only, and the product name is "Argus"** (standing rules restated in `R2 J1`, S1–S4).
3. **Never edit the root `SESSION_LOG.md`.** Log runs in `docs/portal9/SESSION_LOG.md` (`CLAUDE.md`).

**Status values.**

| Status | Meaning | Does a code run implement it? |
|---|---|---|
| **RULED** | M ruled it, with the date | Yes |
| **CONFIRMED** | Was PROPOSED; M confirmed it, with the date | Yes |
| **PROPOSED** | The dev team's proposed decision and reason, for M to confirm | No. It is skipped until CONFIRMED |
| **OPEN** | Needs M's decision (none left since 2026-10-16) | No |
| **INPUT** | Needs a value from Potato, M or Andrew (an address, a file); added last, at deploy prep (M, 2026-10-16) | Only the parts that don't need the value |
| **WAITING** | Waiting on the external audit, which follows the code (§6) | No |
| **DONE** | Done, with the commit | — |
| **CLOSED** | No change needed, with the evidence | — |

---

## 1. The finished line, in one page

What Portal 9 looks like at deploy once every RULED and CONFIRMED row is done, as far as it differs from the
hand-off.

- **Contracts.** Unchanged from the audit tag unless §6 says otherwise. Bytecode sizes match the hand-off (`R2 runs`):
  Portal 21,234, PartsFactory 22,930 (margin 1,646), VestingVault 5,460. All four contract Lows (`R2 J8`) are recorded
  as accepted, with reasons, and none is coded (AF-60…AF-63).
- **Identity signers.** The 2-of-3 signer keys are held by **independent services**, not option A. GOV-02 stays
  "reduced and accepted", on an independent 2-of-3 set (AF-01).
- **Day-1 price routes.** EURC and ARGUS each price from one TWAP pool, with no v4 cross-check (PRICE-1). This is now
  recorded as M's ruling of 2026-10-15, and the single-source risk is in §15 with its figures (AF-02).
- **Bond badge.** It latches on the next read-capable swap. With the 204,000 reserve, about 11.4% of swaps can read.
  The keeper's bond refresh stays **off** at deploy (M, 2026-10-16; §2 D-1); it can be switched on later with no
  redeploy.
- **Deploy day.**
  - The USDC canary trade and canary crank run from the keeper's driver, not forge.
  - A freshness-extension procedure covers a deploy that runs past 170,000 blocks.
  - The §6.3 canary recovery is rewritten against the current ABI.
  - Every command reads the RPC through the `arc` alias, with no URL in argv.
  - Runbook §8 says launches are paused from construction.

  (AF-10…AF-15)
- **Keeper.**
  - The four Mediums are fixed: basket bond-refresh proof, skipped cranks in degraded mode, the silent holder-gate stop,
    and the under-funded lane band.
  - The Portal 8 failover has a cutover preflight.
  - The endpoints are official only.
  - A monitor-only keeper refuses to start without a webhook.

  (AF-20…AF-28)
- **Site spec.**
  - The seed check is `seed <= maxSeedQuote`, not the exact seed.
  - The Portal is pinned by code hash.
  - The official RPC and explorer are pinned.
  - "Argus" is used everywhere.
  - Every monitor has an owner.
  - The port's missing steps are written.

  (AF-30…AF-39)
- **Build and CI.**
  - The build is reproducible: `R2` rebuilt every predicted address byte for byte.
  - `make build` passes at the deploy head (two one-word test fixes).
  - The I-15 harness records the block-opening tick in every swapping action.
  - One green hosted run per job on a runner big enough for the build.
  - Standard JSON is published.

  (AF-40…AF-47)
- **Documents.**
  - Every option-A passage is rewritten.
  - "Five quotes" becomes seven.
  - The 2026-10-08 rulings are in the repo in full (§3.1).
  - The vault document's four false or incomplete statements are corrected.
  - Spec v2.31 carries all of this.

  (AF-70…AF-82)

---

## 2. Decisions (settled 2026-10-16)

M, 2026-10-16: "the most recent handoff and artifact is going to be the final answer." So `R2`'s rulings stand as
written (D-1, D-2), and every PROPOSED row is CONFIRMED as written (D-3).

### D-1 · Keeper bond refresh at deploy: off (RULED, M, 2026-10-16)

**Ruling: off.** `R2 J3`'s ruling stands: the longer lag is accepted. The analysis below is kept for the record;
the switch can be turned on later with no redeploy.

**Background (`R2 J3`).**

- The bond-read reserve went from 60,000 to 204,000 (DR-C-54, DR-C-90, DR-C-94, DR-C-95). That closed the revert band
  on one- and two-hop Universal Router routes, and `R2`'s two-hop gas sweep confirms the reserve holds.
- The side effect: the hook's bond read now runs only when a swap carries about **542,500** gas (about 435,000 in round
  1). A plain node estimate on a swap due for a refresh is about 425,000, and a 1.25× bot buffer gives about 531,000.
  Neither reaches the read.
- Dune query 8949775 (same 7-day window and method as round 1):

| Measure | Round 1 (≈435,000) | Now (≈542,500) |
|---|---|---|
| Swaps that can run the read | 75.6% | 11.4% |
| Median pool's share | 57.8% | 2.7% |
| Median gap between read-capable swaps | 3 s | 35 s |
| Worst tenth of pools, median gap | 7 s | 266 s |
| Pools with under 10% capable swaps | few | 4,102 of 4,419 |

- **What the bond is.** A flag and an event only; no funds move (spec v2.30 §15, "Live-USD bond (R-MCAP-7)"). The latch
  is permanent. It follows the block-opening price (R-MCAP-7). Argus-site trades carry 804,000 headroom and always
  latch.

**The switch.** The keeper's bond-refresh duty is built, but ships off: p9 module YAML `params.bondRefresh.enabled`,
with `cadenceBlocks` from 1 to 119 (default 100); keeper `HANDOFF.md` Day-one D1 item 1, register DR-K-10, Q-19.

- When it's on, the keeper calls `QuoteRegistry.refreshBondPrice(quote)` for each non-USD quote that has an unbonded
  launch near its level.
- The swap's confirming read then hits a cached price and needs no gas headroom, so the first public swap latches.
- 100 blocks is about 51 s at about 0.508 s per block (DR-D-06).
- For basket quotes the refresh doesn't work today: its proof never matches (AF-20). It needs that fix first, and the
  fix is ruled either way.

| | Keep it off (the ruling as written on `R2`'s page, 2026-10-15) | Turn it on at deploy (`R2`'s recommendation) |
|---|---|---|
| Badge on an active launch | Flips about 35 s after the price crosses (median); minutes on the worst tenth of pools; sooner if an Argus-site trade passes first | Flips on the first public swap after the crossing |
| Cost | None | One small transaction per non-USD quote about every 51 s, only while a launch of that quote is unbonded and near its level (`R2 J3`) |
| Moving parts on deploy day | Fewer | One more keeper duty; its failure falls back to the "off" behaviour, never worse |
| Basket quotes | Same lag | Lag until AF-20 lands (it lands in the same run) |
| Spec text | I-15 and §15 restated with the lag numbers (AF-73) | I-15 and §15 restated: latches on the first swap while the keeper runs, otherwise as "off" |
| Reversible? | Yes: the switch is config, so it can go on any time, no redeploy | Yes: it can go off any time |

**The dev team's recommendation (2026-10-15, not taken): on, at 100 blocks.**

- The round-1 acceptance (I7) rested on 75.6% of swaps reading, and that number no longer holds.
- The bonded badge is the moment creators and traders watch for. Minutes of lag on most pools at launch is a visible
  defect for a cost of about one small transaction a minute per quote near its level.
- No funds are at risk either way, so if you value the smaller deploy-day surface more, keeping it off is defensible
  and can be reversed later.

**M's ruling (2026-10-16): off**, per `R2 J3`.

### D-2 · The four rulings recorded on `R2`'s page (RULED; confirmed by M, 2026-10-16)

`R2` records these as M's rulings of 2026-10-15; M confirmed all four on 2026-10-16.

| # | Ruling | Why keep it | What it costs, or what would make you change it |
|---|---|---|---|
| 1 | **Identity signers held independently** (2-of-3, separate services), not option A (`R2 J1` I4) | Under option A, one compromised service holds two keys and can sign a claim for every identity to any recipient. Claims are immediate and unlimited (up to 50 tokens per claim), and no monitor ships at launch (RV1 D3). Independent services make 2-of-3 mean two breaches, not one. It needs no redeploy (`setSignerSet`). | Running three services instead of two, and a slower claim path. Potato must name the services and supply the keys (AF-01 is INPUT for the addresses). |
| 2 | **PRICE-1 confirmed:** EURC and ARGUS each price from one TWAP, no v4 cross-check (`R2 J2`) | The cross-check let anyone block EURC and ARGUS launches for a while by pushing the v4 pool off the TWAP (RV1 §6). That griefing is free and repeatable. Config only, no bytecode; the Safe can restore a two-pool route later (`setPricePools`). | Each quote has one price source. EURC's pool sits at 1.32× its liquidity floor; moving the ARGUS pool 5% costs about $3,289 at the floor (`R2 J2`). A manipulated TWAP sets start caps and bond levels for every launch on that quote, and nothing on chain catches it. The off-chain guard is AF-29 (CONFIRMED): the keeper alerts on TWAP-versus-spot deviation, with no bytecode change. |
| 3 | **Fix all four deploy-day steps, plus the two stale lines, before deploy** (`R2 J4`) | As written, those steps cannot run (`R2`'s `Review2DeployFreshness` test reproduced two of them). | None. This is a fix, not a trade-off. |
| 4 | **Bond lag accepted, refresh off** (`R2 J3`) | See D-1 | See D-1. Ruled off (M, 2026-10-16). |

### D-3 · The dev team's decisions (CONFIRMED, M, 2026-10-16)

M confirmed every row that was PROPOSED in §4 and §5 as written: AF-16, AF-24, AF-25, AF-27, AF-29, AF-34, the
AF-35 defaults, AF-36, the AF-39 indexing, AF-44, AF-49, AF-60…AF-63 and AF-90…AF-98. Each keeps its reason.

---

## 3. Rulings ledger

### 3.1 M's rulings of 2026-10-08, in full

`R2 J1`: the repo holds the round-1 review page from before the walkthrough ([RV1](../inbox/PORTAL9_IMPL_REVIEW_DECISIONS_2026-10-08.md)),
with the ruling column empty. The ruled version (`P9_IMPL_REVIEW.md`, page version 18) never reached the team. The
code fixes landed, because they were on the fix list from the start, but rulings that were only rulings did not. The
complete table, as `R2 J1` restates it:

| Item | Ruling | What the repo must say or do | Status at `e1fac943` (`R2`) | Row |
|---|---|---|---|---|
| I1 lock vault | Superseded by the lane removal and the vesting vault (M, 2026-10-10) | Nothing further | Done | — |
| I2 quotes | All seven quotes admitted at deploy; no price-impact or trade-count test; pool liquidity is the only admission measure | Correct the two "five quotes" lines | Code done; text open | AF-71 |
| I3 takeover dead end | Accepted risk: a hacked launcher asks the team, and the Safe moves the payee with `recoverLeg` | R-CR-1b says this, not "the follow rules cover the dead ends" | Partly: §0.21 item 3 and DR-C-61 say it; check R-CR-1b's own text | AF-72 |
| I4 identity signers | The three signer keys are held independently (2-of-3, separate services); option A is not the arrangement | Rewrite every option-A passage; withdraw the GOV-02 note from the audit package; fill `identityColdSigner` and `identitySigners` | Open | AF-01, AF-70 |
| I5 price-read floor | 150,000 on chain | — | Done | — |
| I6 Safe creation | Verified in the forge gate | — | Done | — |
| I7 bond latch | Accepted risk on measurement (round 1: 75.6% read-capable, about 1 s). Reopened by `R2 J3` | Restate I-15 and §15 with the numbers D-1 leaves in force | Open | D-1, AF-73 |
| I8 hardenings | All four fixed | Record `correctDexFactoryKind` as option E; "unused" not checked on chain; accepted | Code done; record open | AF-74 |
| I9 deploy tooling | All four fixed | — (what is still wrong around them is `R2 J4`) | Done | AF-10…AF-15 |
| I11 verification | Closed: the Etherscan team takes over verification after a one-time handover of the contracts; it scales | Record in DR-OPS-13; close C21; drop Sourcify from §10 step 5 | Open | AF-75 |
| I11 takeovers | Identity launches cannot be taken over | Spec R-CTO-3 and §3 say so | Code done; text open | AF-76 |
| I11 forfeits | Fix later: the DefiLlama adapter labels forfeits as dividends; on chain they go to the platform | Record as an open reporting item, in that wording | Open | AF-77 |
| I11 testnet, builder defaults | The dev team decides the testnet question and each of the seven builder defaults, each with a written reason | Record each decision in the register | Open | §5 |
| I12 tests and CI | One green hosted run; the round-1 review's tests committed; a real Zap handler; strict coverage in CI; standard JSON published | — | Partly | AF-40…AF-47 |
| I13 spec text | The listed corrections (RV1 §6) | — | Partly | AF-78 |
| I14 read reserve | Fix | — | Done at 204,000 (DR-C-95) | D-1 follows from it |
| K1 keeper duties | Fix all | — | Largely done (`R2 J5`) | AF-20…AF-24 |
| K2 Portal 8 at cutover | Open for the dev team; no owner recommendation | Decide and record | Open | AF-25 |
| K3 keeper hygiene | Open for the dev team | Decide and record | Open | AF-26, AF-27 |
| S1–S4 site | Open for the dev team (official Arc endpoints only; the name is "Argus") | Decide and record | Open | AF-30…AF-39 |

Notes:

- **C21** appears nowhere in this repo. It is a round-1 review item. AF-75 closes it by name and quotes `R2`'s wording.
- **S2–S4 and K3** have "no text anywhere (M to supply)" (spec v2.30 §0.22 C8). This file takes `R2 J5` and `R2 J6`
  as their content, and S1 is "the three off-chain monitors" (§0.22 C8).

### 3.2 M's rulings of 2026-10-15 and 2026-10-16

| # | Ruling | Source | Status | Rows |
|---|---|---|---|---|
| 1 | Identity signers are independent; every missing 2026-10-08 ruling goes into the repo (§3.1) | `R2 J1` | RULED | AF-01, AF-70…AF-78 |
| 2 | PRICE-1 confirmed; record it with this date; add the single-source risk and both figures to §15 | `R2 J2` | RULED | AF-02 |
| 3 | Accept the longer bond lag; the keeper's refresh stays off; restate I-15 and §15; the basket refresh bug is fixed regardless | `R2 J3` | RULED (reopened 2026-10-15; reaffirmed by M, 2026-10-16: off) | D-1, AF-03, AF-20, AF-73 |
| 4 | Fix all four deploy-day steps plus the two stale lines before the deploy | `R2 J4` | RULED | AF-10…AF-15, AF-71 |
| 5 | The four contract Lows go to the dev team: decide each and record the reason | `R2 J8` | RULED; each Low's decision CONFIRMED 2026-10-16 | AF-60…AF-63 |
| 6 | Keeper, site spec, audit record and CI items go to the dev team (owner informed) | `R2 J5`–`J7` | RULED; each decision CONFIRMED 2026-10-16 | §4 |
| 7 | Spec and hand-off text corrections: apply at the next spec bump | `R2 J9` | RULED | AF-70…AF-82 |
| 8 | No `src/` changes unless needed | M, in chat, 2026-10-15 | RULED | §0 rule 1 |
| 9 | Scope final: `R2` (as updated 2026-10-15 22:22 UTC) is the last input; bond refresh off; every PROPOSED row CONFIRMED as written; signer addresses and the other deploy inputs come last (plug and play); the external audit follows the code and M manages it | M, in chat, 2026-10-16 | RULED | §2, §6, §7 |

---

## 4. Changes from current to final, by area

Each row gives the current state, the final state, the files involved, the source and the status. "Fix" rows are
plain corrections with no decision in them; they are RULED under 2026-10-15 rulings 4, 6 or 7 above.

### 4.1 Signers and price routes (owner rulings)

| ID | Current → final | Files | Source | Status |
|---|---|---|---|---|
| AF-01 | **Identity signers.** Option A (one service holds 2 of 3 keys; the third is cold) → **three independent signing services, 2-of-3**. Register: DR-OPS-01 rewritten; DR-D-08 updated, so the check that the hot keys are not Safe owners now covers all three; a new DR-OPS entry records the 2026-10-15 ruling. Fill `identityColdSigner` (now `null`) and `identitySigners` in the deploy config (the anvil config takes test keys). | `docs/portal9/deploy/portal9-deploy-config.json` (`:149`, `:785`), `portal9-deploy-config.anvil.json` (`:158`, `:638`), register | `R2 J1` I4 | RULED · **INPUT** (Potato: the three service addresses, added last; the preflight refuses until `line.identitySigners.signers` holds three addresses and `identityColdSigner` is one of them, `tools/deploy-config/preflight.py:249-326`) → **DONE in part (`16906f6b`, `c54676f7`, `a5c81a89`, `919c1a5c`): the text everywhere (option A withdrawn; DR-OPS-37, DR-OPS-01 rewritten). INPUT remains: the three addresses. DR-D-08's all-three Safe-owner check is ruled but not built (text-only run)** |
| AF-02 | **PRICE-1.** DR-C-60 cites "M, 2026-10-08", which `R2 J2` says was never ruled that day → **DR-C-60 records M's ruling of 2026-10-15**. Spec §15 gains "Single price source for EURC and ARGUS" with the figures (EURC pool at 1.32× its liquidity floor; moving ARGUS's pool 5% costs about $3,289 at the floor) and AF-29's off-chain guard if confirmed. No config change: both already price from one TWAP with band 0 (`R2` cites `script/Portal9ArcConstants.sol:122`, `:125`; DR-C-60: price pools 9 → 7). | register DR-C-60, spec §15, §0.23 | `R2 J2` | RULED → **DONE (`c54676f7`, `a5c81a89`)** |
| AF-03 | **Bond refresh at deploy.** Off as a builder default (DR-K-10, Q-19 "our default") → **off by M's ruling (2026-10-16)**: DR-K-10 records the ruling and the accepted lag; Q-19 answered "Off (M, 2026-10-16)"; the deploy's p9 module YAML leaves `params.bondRefresh` absent or `enabled: false`. | register DR-K-10, `handoff/OPEN_QUESTIONS_FOR_POTATO.md` Q-19 | `R2 J3`; §2 D-1 | RULED → **DONE (`a5c81a89`, `919c1a5c`)**: DR-K-10, Q-19 "Off (M, 2026-10-16)" |

### 4.2 Deploy day: runbook, scripts and tooling (`R2 J4`; ruled "fix all")

| ID | Current → final | Files | Source | Status |
|---|---|---|---|---|
| AF-10 | **USDC canary trade (12.5) and canary crank (12.7).** Both are forge scripts. Arc's USDC at `0x3600…0000` is a view over the precompile at `0x1800…0000`, which revm does not execute, so they cannot broadcast on mainnet; only 12.5 is marked OPEN → **both run from the keeper's driver** (as in the rehearsal), with the runbook steps marked so, and the dry-run no longer requires them through forge. | `contracts-portal9/script/CanaryPortal9.s.sol` (`:759-786`, `:876-894`), `script/Portal9DeployBase.sol` (`:293-322`), `tools/portal9-broadcast`, runbook §3 rows 12.5, 12.7 | `R2 J4` | RULED → **DONE (`eab9113d`) for this repo** (runbook, broadcaster, scripts). The keeper's canary-buy command for the three USDC-moving canaries is not built (keeper branch); the runbook gives a by-hand fallback |
| AF-11 | **Freshness window.** Beyond 170,000 blocks after the measurement, the final checker, the pre-wire check and every canary script refuse, and re-measuring breaks the approval hash; no procedure covers it → **a freshness-extension procedure** in the runbook and the tooling: re-measure, show M the diff, approve the new hash, re-run the preflight. It covers both a deploy paused mid-stage and one paused between stages. | runbook (new §), `tools/deploy-config/measure.py`, `preflight.py`, checker scripts | `R2 J4` | RULED → **DONE (`eab9113d`)** |
| AF-12 | **Canary recovery.** Runbook §6.3 fails at its first command (old `launch` selector and allocation size; nonces off by two; no EURC dev-lock case), and deploy-scripts report §5.3 is stale → **both rewritten against the current ABI** and the nonce plan (`nonce()` 4–11), with a dev-lock case and a dry run on the rehearsal fork. | `docs/portal9/deploy/DEPLOY_RUNBOOK.md` §6.3, `docs/portal9/PORTAL9_DEPLOY_SCRIPTS_REPORT.md` §5.3 | `R2 J4` | RULED → **DONE (`eab9113d`)**; tested on the committed rehearsal batches; **not dry-run on the rehearsal fork** (no Arc RPC in run A) |
| AF-13 | **Paid RPC URL in argv** in both tools and every runbook command → **the `arc` alias** (`contracts-portal9/foundry.toml:88`: `arc = "${ARC_RPC_URL}"`) everywhere; no URL is ever printed. **Also:** `ARC_RPC_URL` is trusted whatever its host → it must be an official Arc host or the paid node's host pinned in the config, otherwise the tool refuses. Remove the thirdweb and drpc comment lines at `foundry.toml:84-87`. | `tools/portal9-deploy`, `tools/portal9-broadcast`, `tools/deploy-config/rpc.py`, runbook commands, `foundry.toml` | `R2 J4`; standing rule | RULED → **DONE (`eab9113d`)**; `rpc.paidNodeHosts` is a new input (empty) |
| AF-14 | **Runbook §8.** The "After stage B, before bundle 1" row says `launchesPaused = false` → launches are **paused from construction**; the row and its recovery are restated. | runbook §8 | `R2 J4`, `R2 J9` | RULED → **DONE (`eab9113d`)** |
| AF-15 | **The deploy's own tests** for AF-10…AF-14: the freshness gate refuses at 170,001 blocks and passes after an extension; no runbook command contains `http`. | `tools/deploy-config/test_*.py`, `test/` | from AF-10…AF-14 | RULED → **DONE (`eab9113d`)** |
| AF-16 | **Substituted Safe bundle (DR-D-39).** `verify_batch` accepts timing-dependent fields within (0, 2 × live seed] for `maxSeedQuote` and (0, 1.5 × $50 at the live price] for the dev-lock opening buy, so a substituted bundle inside those ranges passes → **proposed: tighten both to 1.10× the live value**, print the live values on the anchor sheet for the signers to compare out of band, and keep the 7-day deadline bound. Reason: the ranges exist for price movement between building and signing, and a few minutes of drift rarely exceeds 10%; if it does, AF-12's rebuild covers it. | `tools/deploy-config/verify_batch.py`, DR-D-39 | `R2 J7` | CONFIRMED (2026-10-16) → **DONE (`eab9113d`)** |
| AF-17 | **Rehearsal script on Linux.** `tools/portal9-rehearsal` assumes macOS's `TMPDIR` (unset on Linux, so `R2`'s first run stopped at stage A), and a second run in the same checkout refuses until the previous Safe-state file is removed → **default `TMPDIR` when unset, and a `--fresh` flag (or a clear refusal message naming the file)** so a re-run works. | `tools/portal9-rehearsal` | `R2 runs` (2026-10-15) | RULED (fix; I9 tooling) → **DONE (`eab9113d`)** |

### 4.3 Keeper (`R2 J5`; `f2c99fbc`)

| ID | Current → final | Files | Source | Status |
|---|---|---|---|---|
| AF-20 | **Basket bond refresh never proves.** The proof expects an event naming the basket, but the registry emits one per constituent, so it's refused every cadence (`p9:refusing`) → **the proof accepts the per-constituent events for every constituent of that basket**, with a test on the basket case. | keeper p9 bond-refresh duty | `R2 J5` M-1; ruled "fixed regardless" (`R2 J3`) | RULED |
| AF-21 | **Degraded mode pays for skipped cranks.** On `eth_call`, a crank the executor would skip (BUCKET or ROOM) is sent anyway, because the no-op backoff ignores receipts that carry a skip reason → **receipts with a skip reason count as no-ops for the backoff.** | keeper crank backoff | `R2 J5` | RULED (fix) |
| AF-22 | **Silent holder-gate stop.** With the holder policy's `p9` true and `send.json` holders off, no Portal 9 dividend push is sent and nothing alerts → **the keeper refuses that combination at startup** (and on a config reload), with a critical alert. | keeper holder policy, `send.json` validation | `R2 J5` | RULED (fix) |
| AF-23 | **Under-funded lane band.** A lane funded between one send and floor-plus-one-send stays under-funded with no alert → **a warning in that band**, repeated like wallet-low. | keeper funding monitor | `R2 J5` | RULED (fix) |
| AF-24 | **Monitor-only keeper without a webhook.** It runs, and its alerts go nowhere; disclosure D-1's last sentence ("Argus monitors…") holds only under five operating conditions the code does not require together → **every mode refuses to start without a valid webhook** (a sending crank already does, G-8), and the five conditions go into the handoff check, which fails if any is missing. | keeper startup, `scripts/handoff-check.ts`, `DISCLOSURES.md` D-1 | `R2 J5` | CONFIRMED (2026-10-16) — reason: the disclosure promises monitoring, so the code should guarantee its preconditions rather than the text hedging them → **Disclosure side DONE (`16906f6b`)**; the keeper side is on `portal9/audit-final-1-keeper` (`441e3814`) |
| AF-25 | **K2: Portal 8 failover at cutover.** "Team decision" in the runbook, the hand-off and DR-K-10, with no preflight → **proposed: the new keeper's Portal 8 failover crank is on at cutover, and a cutover preflight refuses to mark the old keeper stoppable until the new keeper reports the P8 module live (not `module-gated`) for a full pass.** Reason: stopping the old keeper with the failover off leaves Portal 8 launches uncranked with no alert (RV1 §4, I10 cutover). | keeper cutover preflight, runbook, DR-K-10 | `R2 J5`; K2 | CONFIRMED (2026-10-16) → **Runbook text DONE (`eab9113d`, runbook §10)**; the preflight is on the keeper branch (`34f0fa6a`) |
| AF-26 | **K3: keeper endpoints.** `keeper.env.example`, `probe.ts` and `finality-probe.ts` are byte-identical to round 1 (thirdweb, arc-scan.org, arc.drpc.org; URLs in argv and printed) → **official Arc endpoints only; URLs read from env, never argv, never printed.** | `keeper/config/keeper.env.example`, `probe.ts`, `finality-probe.ts` | `R2 J5`; K3; standing rule | RULED (standing rule) |
| AF-27 | **K3: one launch per pass.** → **proposed: accept for day 1 and record it as a builder default with the bound** (at most one launch's crank per pass; the pass interval sets the worst-case catch-up), and revisit once there are N concurrent launches. Reason: it's a throughput limit, not a correctness one, and it would be a keeper change late in the cycle. | register (new DR-K) | `R2 J5`; K3 | CONFIRMED (2026-10-16) · the dev team supplies the bound from the keeper's pass interval |
| AF-28 | **Keeper CI.** No run since the billing block → one green hosted run of the keeper suite at the deploy head. | keeper CI | `R2 J5` | RULED (I12) |
| AF-29 | **PRICE-1 guard (new).** → **proposed: the keeper alerts (warning, then critical) when an EURC or ARGUS TWAP read differs from that quote's spot price on a second venue by more than a set band.** Off chain only; no bytecode. Reason: PRICE-1 removed the on-chain cross-check, and this catches a manipulated TWAP before more launches price from it. The pauser can then `pause()` new launches. | keeper p9 monitor | from AF-02 | CONFIRMED (2026-10-16) · the band is to be set from the deploy measurements |

### 4.4 Site spec (`R2 J6`; `7c226ee8`; S1–S4)

| ID | Current → final | Files | Source | Status |
|---|---|---|---|---|
| AF-30 | **Seed check.** §3.1 and B.1 port PR #144's exact-seed fingerprint, so EURC, WETH and basket launches are refused at send, while the contract needs only `seed <= maxSeedQuote` → **the site checks `seed <= maxSeedQuote`** (`ark-web/lib/portal9Authorization.ts:83-85` vs `ArgusV6LaunchMath.sol:186-187`, `:254-256`). | `docs/portal9/site/SITE_SPEC_FOR_POTATO.md` §3.1, `APPENDIX_B_PR144_LOGIC.md` B.1 | `R2 J6` | RULED (fix) |
| AF-31 | **Portal address.** An environment copy is checked only against the Portal's own wiring → **pinned by the manifest address plus the Portal's code hash**, checked at startup. | site spec §5 | `R2 J6` | RULED (fix) |
| AF-32 | **Endpoints (S2).** No official RPC or explorer is pinned; the index RPC is "paid or keyed"; PR #144 files carry `arc-scan.org` and `arc.drpc.org` → **pin the official Arc RPC and explorer; the index RPC is the paid node; drop `rpc.arc-scan.org` and `arc.drpc.org` everywhere.** | site spec §5, §6, DR-OPS-28 | `R2 J1`, `J6`; standing rule | RULED (standing rule) |
| AF-33 | **Name (S3).** "ArgusPad" remains in the staged DefiLlama and GeckoTerminal texts → **"Argus"**. | site integrations texts | `R2 J6`; standing rule | RULED (standing rule) |
| AF-34 | **Monitors (S1, the three off-chain monitors).** The spec omits what the keeper already alerts on (low pool liquidity, CTO inactivity, every claim); the claim monitor sends no alerts; the cold-key flag and signer-log reconciliation have no owner; a first claim to a fresh recipient is rated "info" → **proposed:** (a) the spec lists the keeper's alerts as the alerting path; (b) the claim monitor alerts through the keeper's webhook; (c) the owner of the cold-key flag and of signer-log reconciliation is whoever runs the three independent signing services (AF-01); (d) a first claim to a fresh recipient is a **warning**, and several in one hour (from several identities) is **critical**. Reason: an identity drain looks exactly like a burst of first claims to fresh recipients (RV1 D3). | site spec §3.3, §3.4, keeper claim alert | `R2 J6` | CONFIRMED (2026-10-16) |
| AF-35 | **Steps missing from the port (S4):** the Permit2 approval step and the "zap first" step for basket seeds; defaults for `maxSeedQuote` and `maxLaunchFee`; the trade path, mapped in Appendix B → **written into the spec.** Proposed defaults: `maxSeedQuote` = live seed × 1.02 (2% headroom for price movement between signing and sending); `maxLaunchFee` = the on-chain launch fee at signing, exactly. | site spec §3, Appendix B | `R2 J6` | Text: RULED (fix) · defaults: CONFIRMED (2026-10-16) |
| AF-36 | **`minTokensOut`.** It is still 0 even with a dev lock (DR-S-27 Funds L2) → **the opening buy's `minTokensOut` is its quote less the site's slippage**, with or without a dev lock. Reason: a zero minimum on a creator's own opening buy is a free sandwich. | site spec, DR-S-27 | `R2 J6`, `R2 J1` I11 | CONFIRMED (2026-10-16) |
| AF-37 | **Two hops on aggregators.** The two-hop guarantee (DR-C-95) can't be enforced on aggregator routes → **the spec says so, and the site routes trades on launch pools itself** (one or two hops, `PORTAL9_ZAP_MIN_GAS` 2,300,000 on every Zap call). | site spec §1.7 | `R2 J6` | RULED (fix) |
| AF-38 | **Disclosures.** Disclosure D-1's publication gate dropped `pending == 0`, and `DISCLOSURES.md:38` contradicts line 30 (`:30` says the protocol-fee range is verified through 25,673,989; `:38` says everything from 24,730,314 to head is unverified) → **the `pending == 0` condition is restored, and `:38` restates the unverified range as 25,673,990 → head.** | `docs/portal9/DISCLOSURES.md`, site spec | `R2 J6` | RULED (fix) → **`DISCLOSURES.md` side DONE (`16906f6b`)**; the site spec side is on `portal9/audit-final-1-site` |
| AF-39 | **Head and indexing.** The spec says "finalized head", but the code reads latest − 32. Transfer and Swap are not indexed (DR-S-06), so the CTO payee-buy evidence (R-CTO-7) is missing, and the spec doesn't say so → **the spec states latest − 32**, and **proposed: index ERC-20 Transfer and PoolManager Swap for launch tokens and pools.** Reason: the CTO monitor needs them (DR-S-23 reads them itself today). | site spec, DR-S-06 | `R2 J6`, `J9`; I11 default | Text: RULED (fix) · indexing: CONFIRMED (2026-10-16) |

### 4.5 Build, tests, CI and the audit record (`R2 J7`, `R2 runs`)

| ID | Current → final | Files | Source | Status |
|---|---|---|---|---|
| AF-40 | **`make build` fails at the tag.** The Makefile builds with `-D warnings`, and two test functions could be `view` → **mark both `view`**, so `make ci`, `make ci-fork` and `make fullline-invariants` pass their first step. | `contracts-portal9/test/p4b/fork/ArgusV6P4bAttacks.t.sol:658` (`_assertStartShare`), `test/vault/ArgusV6VestingVaultInvariant.t.sol:166` (`invariant_V1_V3_V4_locksAndTotalsAgree`) | `R2 J7`, `R2 runs` | RULED (fix) → **DONE (`963890e6`)**: the two `view` fixes, a third the compiler then reported, and 67 forge-lint annotations `-D warnings` also failed on |
| AF-41 | **I-15 harness defect.** `invariant_I_15_bondNeverFalse` fails at the ci profile (512 × 500). The handler records the block-opening tick only inside its own swap action, not in the Zap action, so it counts a correct latch as false. `R2` replayed it, and the contract behaved per R-MCAP-7 → **record the opening tick in every handler action that swaps a launch's pool**, and commit a regression that reproduces `R2`'s counterexample, written from `R2 runs`' description (Andrew's `Review2I15Replay` replaces it if AF-47 brings it). | full-line invariant handler | `R2 runs` | RULED (fix) → **DONE (`963890e6`)** |
| AF-42 | **Zap handler.** It's real, but nothing asserts it ran → **assert a non-zero Zap call count** at the end of each invariant run. | full-line invariant suite | `R2 J7` | RULED (fix; I12) → **DONE (`963890e6`)** |
| AF-43 | **Round-1 review tests.** The F1 band test is missing, and so is the 10:90 fairness case → **add both.** Three are moot after the lane removal and four have equivalents; record that mapping in `AUDIT_TEST_INDEX.md`. | `test/`, `docs/portal9/audit/AUDIT_TEST_INDEX.md` | `R2 J7` | RULED (I12) → **DONE (`963890e6`, `f1d6f3e6`)**; the 10:90 fork tests compiled, not run (no Arc RPC in run A) |
| AF-44 | **Requirement coverage.** `check-reqs --strict` passes 119/119, but one citation per requirement is enough, so amended rows pass on old tests, and the `correctDexFactoryKind` tests don't cite R-LC-3 → **proposed: a requirement amended in v2.29 or later must be cited by at least one test dated at or after its amendment**, and the `correctDexFactoryKind` tests cite R-LC-3. Reason: this closes the "amended row passes on an old test" gap without re-citing every test. | `tools/check-reqs`, tests | `R2 J7` | CONFIRMED (2026-10-16) → **DONE (`963890e6`, `c54676f7`)** |
| AF-45 | **Vault gas.** `R2 J7` called the "worst" figures in `PORTAL9_VESTING_VAULT.md` §8.2 warm. **`R2`'s cold run (2026-10-15) measured every call isolated: worst case 13,144,669 (100% lock) and 13,124,891 (50% lock), "the hand-off's figures exactly"; the caveat is withdrawn.** → **No change**; §8.2 stands. | — | `R2 J7`, `R2 runs` | **CLOSED** (no change needed; `R2`, 2026-10-15) |
| AF-46 | **CI and reproducibility.** There's been no green hosted run since 2026-10-06; the 856-test figure is a local per-file run (which doesn't deny warnings); standard JSON is unpublished. The build needs 31.5 GB resident plus about 19 GB swap and 1 h 45 min single-threaded (round 1: 53 min, 23.5 GB), so no hosted 16 GB runner can build it → **one green hosted run per job at the deploy head; standard JSON for the deploy commit published with the release.** The runner is **M's decision** (a spend): a self-hosted runner or a large hosted runner of at least 64 GB. | `.github/workflows`, `contracts-portal9/Makefile` (`stdjson`) | `R2 J7`; RV1 I12 | RULED (I12) · runner: **INPUT** (M) → **DONE except the runner (`963890e6`)**: the workflow is ready for a large or self-hosted runner; `make stdjson-bundle` and the `stdjson` job publish the standard JSON. The runner stays INPUT (M) |
| AF-47 | **`R2`'s targeted tests.** Seven named in `R2 runs` (vault adversarial, dev-lock portal, wire vault slot, deploy freshness, two-hop gas sweep, Zap sell band, I-15 replay); the updated page says **"the eight review tests"** are in `Portal 9/impl/review2/tests/`, so one is unnamed → **ask Andrew for all eight, and commit them as regressions** (each with the outcome `R2` reports). Ask for the evidence files R2-1…R2-6, the run logs and the Slither report too. | `test/review2/` (new) | `R2 runs` | **INPUT** (Andrew) |
| AF-48 | **Audit record.** 64 round-2 and re-audit findings are all "Fixed-pending-verify" (all fixed except RA-C-1, accepted), and the re-audit's own fix commit `618640bb` was never reviewed → **WAITING:** the external audit (after the code; M manages it) verifies or reopens each, and reviews `618640bb`; the statuses then move in `AUDIT_CHANGELOG.md`. | `docs/portal9/audit/AUDIT_CHANGELOG.md` | `R2 J7` | WAITING |
| AF-49 | **Slither reentrancy coverage.** Slither 0.11.6's reentrancy analysis exceeds Python's recursion limit on this code base, so its reentrancy detectors did not run; `R2`'s curated run (28 other detectors, 533 contracts) gave 125 results, none a real defect (`R2 runs`) → **proposed: run the reentrancy detectors alone with a raised recursion limit (or per contract on `src/`), and if they still can't run, state the gap in `AUDIT_PACKAGE_DRAFT.md` for the external auditor.** Reason: reentrancy is the one class the static pass skipped; the vault's guard is covered by tests (`R2`'s vault adversarial test: "re-entrant deposit stopped only by the guard"). | `docs/portal9/audit/AUDIT_PACKAGE_DRAFT.md` | `R2 runs` | CONFIRMED (2026-10-16) → **DONE (`f1d6f3e6`)**: the detectors run on `src/` at the default recursion limit; 27 results, no defect |

### 4.6 Contract Lows (`R2 J8`; each is the dev team's decision, recorded with a reason; no `src/` change)

| ID | Low | Decision | Reason | Status |
|---|---|---|---|---|
| AF-60 | **Zap sell revert band (RA-C-1).** A Zap sell on a refresh-due launch reverts when its gas limit is within about one read's cost below its full cost, even with a working registry. §15 and I-16 say it reverts only when the registry uses its whole stipend. | **Accept (as already ruled, DR-C-95); correct §15 and I-16 to the real condition.** | The site's 2,300,000-gas floor covers every first-party Zap call. `R2`'s `Review2ZapSellBand` did not reproduce the band with a working registry over 241 limits, one-leg and three-leg. The text, not the risk, is what's wrong. | CONFIRMED (2026-10-16) → **DONE (`16906f6b`, `c54676f7`, `a5c81a89`)** |
| AF-61 | **`wire` vault slot.** `wire` doesn't check the vault against the PoolManager, PositionManager, FeeRouter or the Portal (`src/libraries/ArgusV6LaunchMath.sol:325-343`). A match makes every launch fail and needs a redeploy; only the off-chain checker catches it. | **Accept on chain; enforce off chain.** The forge gate and the pre-wire check refuse a vault address equal to any of the four. Add a deploy test with the vault at each excluded address. | No `src/` change (rule 1). The vault is deployed in stage A by CREATE2 at a predicted address, so a collision can only come from a wrong config, which the gate refuses before `wire`. | CONFIRMED (2026-10-16) → **DONE (`eab9113d`)** |
| AF-62 | **Double-entry-point token in the vault.** `lockedTotal` is keyed per address, but the balance is shared, so the Safe could sweep locked tokens through the second address (`src/ArgusV6VestingVault.sol:84`, `:183-189`). | **Accept as Info (Safe-gated, by the owner's rule); document it** in vault doc §5.2 and spec §15, and in the "Lock tokens for any token" UI copy. | Only the Safe can sweep. Launch tokens are Portal 9 ERC-20s with one entry point; the case is third-party tokens locked through "Lock tokens" (site spec §2.4). | CONFIRMED (2026-10-16) → **DONE (`16906f6b`, `c54676f7`)**; the UI copy is the site window's |
| AF-63 | **Rebase and reflection yield on a locked token** becomes surplus the Safe can sweep; no document says so. | **Accept; document it** in the vault doc's surplus list, §15, and the "Lock tokens" UI copy. | Same reach as AF-62: only third-party tokens, and only the Safe can move it. | CONFIRMED (2026-10-16) → **DONE (`16906f6b`, `c54676f7`)**; the UI copy is the site window's |

The first review's I1 guards are now moot: the vault path has no external call that can fail silently (`R2 J8`).
Nothing to do.

### 4.7 Spec and document text (`R2 J9`; ruled "apply at the next spec bump")

| ID | Current → final | Files | Status |
|---|---|---|---|
| AF-70 | **Option-A passages → independent services** in: spec §0, §0.19 item 11, §1 item 11, R-ID-3, §8.2, §13 ID1, §14 GOV-02, §15; register DR-OPS-01, DR-D-08 and the Top 10 list; runbook §1 row 9; `POTATO_HANDOFF.md` item 7; `handoff/PORTAL9_SCOPE_AND_HANDOFF.md` lines 121, 526, 672, 723; `handoff/PORTAL9_DECISIONS_CHANGELOG.md` top-ten item 3; `handoff/OPEN_QUESTIONS_FOR_POTATO.md` Q-14 (its default becomes "independent services"). **Withdraw the GOV-02 note from `audit/AUDIT_PACKAGE_DRAFT.md`**: GOV-02 stays "reduced and accepted" on an independent 2-of-3 set. `R2` counts about thirty places; the run finds them all (grep "option A", "2 of 3", "two of the three"), including comments and refusal messages in `tools/deploy-config/preflight.py` and `measure.py` (text only: the cold-key check itself stays). | spec v2.31 and every file named | RULED → **DONE (`16906f6b`, `c54676f7`, `a5c81a89`, `919c1a5c`)** |
| AF-71 | **"Five quotes" → seven quotes:** `DECISIONS_REGISTER.md:174` and `PORTAL9_DEPLOY_SCRIPTS_REPORT.md:17`. Historical spec copies (v2.24, v2.28) stay as written. | register, deploy-scripts report | RULED → **DONE (`16906f6b`, `a5c81a89`)** |
| AF-72 | **R-CR-1b** states the accepted risk: a hacked launcher asks the team, and the Safe moves the payee with `recoverLeg` (already in §0.21 item 3 and DR-C-61; check the requirement's own text). | spec v2.31 R-CR-1b | RULED → **DONE (`c54676f7`)** |
| AF-73 | **I-15 and §15 restated.** They say swaps under about 542,500 gas never latch; in the code they latch whenever the shared price is fresh → the latch condition (any swap latches while the shared price is fresh; otherwise only a read-capable swap of about 542,500 gas or more) and the accepted lag with refresh off (11.4% of swaps read-capable; 35 s median gap on an active pool, 266 s in the worst tenth; latching on the next read-capable swap, including every Argus-site trade). | spec v2.31 I-15, §15, R-MCAP-7 | RULED → **DONE (`c54676f7`)** |
| AF-74 | **I8:** `correctDexFactoryKind` recorded as option E; "unused" is not checked on chain; accepted. | register (new DR-C), spec §0.23 | RULED → **DONE (`a5c81a89`)**: DR-C-96 |
| AF-75 | **I11 verification:** DR-OPS-13 records that the Etherscan team takes over verification after a one-time handover; close C21 (the round-1 item, quoted from `R2`); drop Sourcify from §10 step 5. | register DR-OPS-13, spec §10 | RULED → **DONE (`a5c81a89`)**: DR-OPS-13; Sourcify was already dropped from §10 step 5 in v2.29 |
| AF-76 | **I11 takeovers:** spec R-CTO-3 and §3 say identity launches cannot be taken over. | spec v2.31 | RULED → **Already at HEAD: no change** (spec v2.29 R-CTO-3 and §3, Delta D1 I11, already say identity launches cannot be taken over) |
| AF-77 | **I11 forfeits:** recorded as an open reporting item: "Fix later: the DefiLlama adapter labels forfeits as dividends; on chain they go to the platform." DR-S-24 updated. | register DR-S-24, spec §15 | RULED → **DONE (`c54676f7`, `a5c81a89`)** |
| AF-78 | **§0.22 I8c** is called both MOOT (line 761) and "Still OPEN (M)" (line 773) → MOOT (M, 2026-10-12; DR-C-87), and the OPEN clause is struck. | spec v2.31 | RULED → **DONE (`c54676f7`)** |
| AF-79 | **Vault doc (`handoff/PORTAL9_VESTING_VAULT.md`):** §3.1 line 347 "the last tranche carries all the rounding dust" → each tranche is the floor or the ceiling of `amount / count`, and the releases sum exactly to `amount` (tranche 4 also carries one unit in the worked example); §5.2 "never a locked wei" → true except for double-entry-point tokens (AF-62); the surplus list gains rebase and reflection yield (AF-63). (§8.2 stands: AF-45 closed.) | vault doc | RULED → **DONE (`16906f6b`)** |
| AF-80 | **Spec v2.31.** A new `ARGUS_PORTAL9_PRD_FINAL_v2.31_<date>.md` with §0.23 "Audit final changes", which links each row of this file it applies. v2.30 stays as written. | `docs/portal9/` | RULED → **DONE (`c54676f7`)**: `ARGUS_PORTAL9_PRD_FINAL_v2.31_2026-10-16.md` |
| AF-81 | **Hand-off docs refreshed** for every row above, and the scope doc's §2.2 line 187 ("the docs-only correction commit … is local": `cfd928f6` is pushed). | `docs/portal9/handoff/*.md` | RULED → **DONE (`919c1a5c`, `16906f6b`)** |
| AF-82 | **Register entries** for every RULED and CONFIRMED row that changes a decision: new IDs continue from DR-C-95, DR-D-41, DR-K-16, DR-S-33 and DR-OPS-36. | register | RULED → **DONE (`a5c81a89`)** |

---

## 5. The builder defaults and the dev team's open items: decisions

The I11 ruling: "The dev team decides the testnet question and each of the seven builder defaults, each with a written
reason." **All rows below are CONFIRMED (M, 2026-10-16)** except AF-96, which stays INPUT; each becomes a register
entry (AF-82).

| ID | Item (register) | Current | Decision | Reason |
|---|---|---|---|---|
| AF-90 | **Testnet first** (DR-D-23) | The anvil-fork rehearsal stands in for a testnet; the scripts refuse any chain except 5042 | **No public testnet run; confirm DR-D-23.** The full anvil rehearsal at the deploy head, with the real keeper, is the gate. | The rehearsal runs against forked mainnet state (the real pools, PoolManager and quotes), which a testnet cannot reproduce. A testnet would also need the scripts to allow another chain ID. `R2`'s full anvil rehearsal is in §6. → **DONE (`c54676f7`, `a5c81a89`)** |
| AF-91 | **Unpinned deploy values** (DR-D-05) | Windows, floors, `minCrankRaw` and basket units are pinned nowhere; M's diff review is the control; DEPLOY-17 pins the TWAP minimum (600 s) and the 150,000 floor | **Pin bounds, not values:** every measured value must fall within a stated band of its last approved value, or the preflight refuses and M approves the change explicitly. | Values must move with each re-measure (AF-11), but a gross error (a decimal slip) should fail in code, not depend on review. → **DONE (`eab9113d`)** |
| AF-92 | **Canary buys with zero minimum output** (DR-D-20) | Trade buys: the quote less 1% since (u). The canary launches' opening buys (non-dev-lock): `minTokensOut` 0 (DR-D-39 (B)) | **Done for trade buys. Opening buys: the quote less 1%, like the trades.** | Same exposure as AF-36. The canary is the Safe's own money. → **Already at HEAD: no change** (only the EURC dev-lock canary has an opening buy, and its `minTokensOut` is the quote less 1% since V5; DR-D-20 notes it, `a5c81a89`) |
| AF-93 | **The ~15 deploy-tooling Lows** (DR-D-24) | Logged, not fixed | **Fix the three that bind inputs** (bundle files hash-bound to the predicted file; the checker refuses zero baskets; the forge gate refuses stand-ins); **accept the rest, each with its line in DR-D-24.** | Those three are the ones where a wrong input passes silently; the rest fail closed or are bounded (DR-D-24's own reason). → **DONE (`eab9113d`)** |
| AF-94 | **Transfer and Swap not indexed** (DR-S-06) | Not indexed | As AF-39: **index them.** | R-CTO-7 needs them. |
| AF-95 | **The site's zero-minimum opening buy, CSP, HSTS, `npm audit` High** (DR-S-27) | Logged | **Fix all four:** minimum out per AF-36; CSP without `unsafe-inline` (nonces); HSTS on; remove the unwired WalletConnect dependency that carries `ws`. | Each fix is small, and the site is Potato's port, so it starts clean rather than inheriting known Lows. |
| AF-96 | **Treasury key holders unrecorded** (DR-OPS-05) | Potato input | **INPUT, Potato:** record who holds the Portal 1–7 treasury EOA key and each of the Portal 8 Safe's four owner keys, before step 1. | It's a fact only Potato has. |
| AF-97 | **One bearer token for three surfaces** (DR-OPS-27) | `PORTAL9_CLAIM_MONITOR_TOKEN` gates the anomalies JSON, the operator page and service health | **Three tokens**, one per surface; service health may be public with no detail. | One leaked token currently exposes all three. |
| AF-98 | **DR-C-40 and DR-C-19** (builder constants and names, tagged M, never reviewed one by one) | — | **Accept them as reviewed by the internal audit and audit round 2.** | RV1 D8 recommended this. → **DONE (`a5c81a89`)** |

---

## 6. Test results and the external audit

`R2`'s runs are complete. The external audit runs after these code changes, and M manages it (2026-10-16); if it
needs changes, they get rows here.

**`R2`'s remaining runs, completed 2026-10-15 22:22 UTC** (`R2 runs`):

| Run | Result | Rows it changes |
|---|---|---|
| Predicted addresses, recomputed from `R2`'s build (the rehearsal's predict step) | Identical to the committed `portal9-predicted-addresses.anvil.json` for all 17 line contracts and the Portal: the bytecode `R2` built is byte for byte the team's | None (confirms the build is reproducible) |
| ci-profile fuzz, non-fork suite (fuzz 5,000) | 68 suites, 659 of 660 pass; the one failure is the I-15 harness artefact | AF-41 |
| Cold gas, dev-lock launch, every call isolated | Worst case 13,144,669 (100% lock), 13,124,891 (50%): the hand-off's figures exactly; "warm" caveat withdrawn | AF-45 closed; AF-79 narrowed |
| Mutation testing, every list the hand-off cites | 0 survivors: vault 57 of 57 (1 equivalent), dev lock 16 of 16, canary dev lock 12 of 12, executor 31 of 31, bond reserve 2 of 2, the two vault-handler lists 1 of 1 each; matches the team's record | None |
| Full deploy rehearsal, local Arc fork at block 23,926,200 (`tools/portal9-rehearsal all`, canary crank via the forge script) | All 23 steps pass. USDC stand-in; stand-in Safe created and verified (canonical factory, no setup delegatecall, 2 owners, threshold 2); stage A 16 transactions, 35,569,391 gas; stage B 9 transactions, 5,589,369 gas; bundles 1 and 2; signer set; checker; nine canary launches, 76,575,723 gas, including the EURC dev lock (lock id 1, about 9.418 million tokens, first unlock one day later); five trade rounds; the planted-lock check; convergence 9 of 9; cranks 9 of 9, 7,621,646 gas; claims; dry-runs; the final unpause. Safe nonce 15 at the end, as the hand-off records | AF-17 (two script fixes); supports AF-90. It used the USDC stand-in, so it does not test AF-10's mainnet case |
| Slither 0.11.6 | Reentrancy detectors could not run (recursion limit). Curated run of 28 detectors over 533 contracts: 125 results, none a real defect. The four "High" items: three mappings reported as uninitialised (mappings never are) and the Zap's `transferFrom` from payer (the Zap itself or the caller; verified in round 1). Mediums: intentional strict equalities, the two tick-spacing floor/ceiling helpers, and the `tx.origin` snipe list already in the risk list. The rest are Lows and Informational (timestamps, shadowed locals, unchecked returns on view probes) | AF-49 |

**From the external audit (after the code):**

| Item | Result | Rows it changes |
|---|---|---|
| The 64 round-2 and re-audit findings, verified or reopened (AF-48) | — | — |
| Review of the re-audit fix commit `618640bb` | — | — |
| Anything that requires a `src/` change (rule 1) | None so far | — |

**Known results so far** (`R2 runs`, 2026-10-15; clean Ubuntu 24.04, Foundry 1.7.1, the tag with its pinned
submodules):

| Run | Result |
|---|---|
| `forge build -D warnings` | Fails (AF-40); 1 h 45 min; 31.5 GB plus about 19 GB swap |
| `forge build --sizes` | Every contract under the limit; matches the hand-off |
| `make test` | 68 suites, 660 tests, all pass, 7.5 min |
| `make test-fork` | 26 suites, 196 tests, all pass, 9 min |
| Full-line invariants (ci profile, 512 × 500) | 20 of 21 pass; I-15 fails, a harness defect (AF-41) |
| `check-reqs --strict` | 119 of 119 |
| `audit-index --strict` | 730 references, 0 misses |
| Tool unit tests | eventscan 61, crank replay 6, check-reqs 13 pass; deploy-config 250 pass, 6 errors from the Windows shell and encoding |
| `make mutate-check` | 40 lists, 448 mutants, all valid |
| `R2`'s targeted tests | As in AF-47. One reviewer expectation was refuted: a 1-wei opening buy reverts inside the pool before the vault, so `locked == 0` can't be reached through the Portal |

---

## 7. How a code run uses this file

**The scope is final and the code runs start** (M, 2026-10-16). The 2026-10-15 hold is lifted.

1. Work on a new branch off the latest `portal9/vesting-vault` (never on the tag).
2. Implement every row whose status is **RULED** or **CONFIRMED**, and the parts of **INPUT** rows that don't need the
   value. Skip **WAITING** and the value-dependent parts of **INPUT** (none is PROPOSED or OPEN any more).
3. Before editing at a cited line, re-read it. Line numbers are at `e1fac943`.
4. When a row is finished, set its status to **DONE (`<commit>`)**. Don't delete rows or rewrite their history; add to
   them.
5. Log the run in `docs/portal9/SESSION_LOG.md` and add an entry to `AUDIT_CHANGELOG.md`. Never touch the root
   `SESSION_LOG.md`.
6. Stop and report if a row would need a `src/` change.

---

## 8. Change log of this file

| Date | Change |
|---|---|
| 2026-10-15 | Started from `R2` (Andrew's round-2 review) and M's rulings of 2026-10-15; M's request: "take everything that he suggested (within reason)", "no changes [to src/] unless needed". D-1 (bond refresh) reopened at M's request. |
| 2026-10-15 | M: hold the code runs until the full audit is in and this file holds the whole scope (§7). |
| 2026-10-16 | `R2` updated with its remaining six runs (2026-10-15 22:22 UTC): §6 filled; AF-45 closed (cold gas matches the hand-off); AF-79 narrowed; AF-17 (rehearsal script) and AF-49 (Slither reentrancy gap) added; AF-47 now eight tests plus logs and the Slither report. No new findings or rulings on the page; J3 there still reads "refresh off" (D-1 stays OPEN). |
| 2026-10-16 | Scope final (M): `R2` is the last input; D-1 RULED off; every PROPOSED row CONFIRMED as written; the hold on code runs lifted; deploy inputs (signer addresses, treasury key holders) come last; the external audit follows the code. AF-01 notes the preflight's refusal; AF-41's regression no longer waits on AF-47; AF-70 includes the tools' option-A text. |
| 2026-10-16 | Run A (`portal9/audit-final-1`, session (al)): every RULED / CONFIRMED row of this repository set to DONE with its commits (`963890e6`, `f1d6f3e6`, `eab9113d`, `16906f6b`, `c54676f7`, `a5c81a89`, `919c1a5c`); AF-76 and AF-92 were already at HEAD (no change); AF-01's addresses, AF-46's runner, AF-47, AF-48 and AF-96 stay as they were; keeper and site rows are run B's and the site window's. No `src/` change. |
