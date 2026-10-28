# P9 audit final changes

**What this is.** This file lists every change that takes Portal 9 from the hand-off state to the line that deploys.
It records the final decisions, the answers to open questions, and each change from the current code to the finished
line. Read it as the final spec with the new and changed parts pulled to the front. Spec v2.30 still describes
everything that does not change. The per-run audit history stays in [`AUDIT_CHANGELOG.md`](AUDIT_CHANGELOG.md), and
this file does not replace it.

**Started:** 2026-10-15, by Argus (M). **Status: scope final** (M, 2026-10-16). `R2` as updated 2026-10-15 22:22 UTC is
the last input, every decision is settled (§2), and the code runs start. The external audit follows the code; M
manages it (§6). **Closed by run A6 (2026-10-19, session (am-3)):** every row has its final status, and the rows still
open or waiting have owners (§4.11); the audit tag is `portal9-audit-2026-10-19`. **Run A7 (2026-10-21, session
(am-5))** corrected the hand-off documents' stale lines and gave the mutation runner its skip-fork mode (§4.12); no
`src/` or `script/` change, so the tag still matches the line's code. **Run A8 (2026-10-21, session (am-6))** reconciled
keeper run B8 (`09850bac`) and site run C7 (`f7618e8d`) (§4.13, AF-145…AF-164), cleared run A7's leftovers, and made
the hand-off tag `portal9-audit-2026-10-21`; again no `src/` or `script/` change. **Run A9 (2026-10-21, session
(am-7))** reconciled keeper run B9 (`379218e2`; AF-160, AF-162, AF-164 DONE; its residuals AF-169…AF-172) (§4.14) and
re-made the hand-off tag on its tip; again no `src/` or `script/` change. **Run A10 (2026-10-21, session (am-8))**
corrected the last stale lines before the hand-off (§4.15, AF-173…AF-175: the tag's status, the external audit's scope,
`$AUDIT`'s form); docs only, no audited path changed, no tag moved. **Run A12 (2026-10-25, session (am-9))** acted on
M's price-route rulings (§4.16, AF-176…AF-183: WETH out at deploy, EURC's second TWAP pool, the factory enumeration,
the canary manifest); `script/` and `tools/deploy-config` changed, `src/` did not. **Run A13 (2026-10-25, session
(am-10))** reconciled keeper runs B11 and B12 (`14a9c77d`), gave the manifest its `chainId` and `safe`, rehearsed with
the final keeper and made the hand-off tag `portal9-audit-2026-10-25` (§4.17, AF-184…AF-201). **Run A14 (2026-10-26,
session (am-11))** fixed the preflight after bundle 1 (`--safe-nonce`, AF-202: the freshness extension could never pass
it), corrected the stale lines a hand-off review found (AF-203…AF-206), re-ran every check and the rehearsal (AF-207)
and made the hand-off tag `portal9-audit-2026-10-26` (§4.18, AF-202…AF-208); `tools/deploy-config` changed, `src/` and
`script/` did not. **Run A15 (2026-10-26, session (am-12))** records Andrew's round-6 test pass (AF-209…AF-230) and
keeper run B13 (`bbade053`; AF-231…AF-244), adds his runbook rules, rehearses the native-USDC canary path on Circle's Arc
Foundry and re-checks the two-pool EURC basket's gas (§4.19); **no audited path changed**, so `$AUDIT` stays the commit
tagged `portal9-audit-2026-10-26` and no tag is made or moved. **Run A17 (2026-10-27, session (am-13))** acts on M's
rulings after Aero's full launch on Arc (read-only runs A16 / A16b): GBPA out at deploy, EURC on its Uniswap v3 pool alone,
the runbook after the move, both rehearsals and the checks, and the hand-off tag `portal9-audit-2026-10-27` (§4.20,
AF-249…AF-268); `script/`, `tools/deploy-config`, `tools/portal9-broadcast` and the eventscan's tests changed, `src/`
did not, so the new tag is the new `$AUDIT`. **Run A18 (2026-10-27/28, session (am-14))** records keeper run B14 and builds
and proves the post-deploy path for Aero's full-launch CL factory `0x7F83` (the known-venue tooling, the venue batch, the
fork test, the bytecode check, the planned route changes), a concentration rule (stopped before it gates), the official
host's limits in `rpc.py`, and the hand-off tag `portal9-audit-2026-10-28` (§4.21, AF-269…AF-298); **the deploy did not change**
(every committed deploy artefact and `src/` identical to `f74f4dea`'s); `script/`, `tools/deploy-config` and the tests
changed, so the new tag is the new `$AUDIT`.

## Contents

- [0. Baseline and sources](#0-baseline-and-sources)
- [1. The finished line, in one page](#1-the-finished-line-in-one-page)
- [2. Decisions (settled 2026-10-16)](#2-decisions-settled-2026-10-16)
- [3. Rulings ledger](#3-rulings-ledger)
- [4. Changes from current to final, by area](#4-changes-from-current-to-final-by-area)
  - [4.8 Deploy inputs (AF-85)](#48-deploy-inputs-af-85)
  - [4.9 Independent review fixes (AF-86, 2026-10-17)](#49-independent-review-fixes-af-86-2026-10-17)
  - [4.10 Audit round 3 (R3)](#410-audit-round-3-r3)
  - [4.11 Run A6: the final statuses and the residuals (2026-10-19)](#411-run-a6-the-final-statuses-and-the-residuals-2026-10-19)
  - [4.12 Run A7: stale documents and the mutation runner's fork skip (2026-10-21)](#412-run-a7-stale-documents-and-the-mutation-runners-fork-skip-2026-10-21)
  - [4.13 Run A8: keeper run B8, site run C7 and the hand-off tag (2026-10-21)](#413-run-a8-keeper-run-b8-site-run-c7-and-the-hand-off-tag-2026-10-21)
  - [4.14 Run A9: keeper run B9 and the re-made hand-off tag (2026-10-21)](#414-run-a9-keeper-run-b9-and-the-re-made-hand-off-tag-2026-10-21)
  - [4.15 Run A10: the last stale lines before the hand-off (2026-10-21)](#415-run-a10-the-last-stale-lines-before-the-hand-off-2026-10-21)
  - [4.16 Run A12: Portal 9's price routes after run A11 (2026-10-25)](#416-run-a12-portal-9s-price-routes-after-run-a11-2026-10-25)
  - [4.17 Run A13: keeper runs B11 and B12 reconciled, the manifest's chain and Safe, the hand-off tag (2026-10-25)](#417-run-a13-keeper-runs-b11-and-b12-reconciled-the-manifests-chain-and-safe-the-hand-off-tag-2026-10-25)
  - [4.18 Run A14: the preflight after bundle 1, the stale hand-off lines, the hand-off tag (2026-10-26)](#418-run-a14-the-preflight-after-bundle-1-the-stale-hand-off-lines-the-hand-off-tag-2026-10-26)
  - [4.19 Run A15: Andrew's round 6, keeper run B13, Arc Foundry, the two-pool EURC basket's gas (2026-10-26)](#419-run-a15-andrews-round-6-keeper-run-b13-arc-foundry-the-two-pool-eurc-baskets-gas-2026-10-26)
  - [4.20 Run A17: GBPA out and EURC on v3 after Aero's full launch, the rehearsals, the hand-off tag (2026-10-27)](#420-run-a17-gbpa-out-and-eurc-on-v3-after-aeros-full-launch-the-rehearsals-the-hand-off-tag-2026-10-27)
  - [4.21 Run A18: keeper run B14, Aero's new factory as a post-deploy price venue, the official host's limits (2026-10-27)](#421-run-a18-keeper-run-b14-aeros-new-factory-as-a-post-deploy-price-venue-the-official-hosts-limits-2026-10-27)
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
| **DONE** | Done, with the commit (and its branch, when not `portal9/audit-final-1`) | — |
| **DONE in part** | The parts named are done, with their commits; the rest has its own status | — |
| **QUEUED** | Decided, and queued for a named later pass (not this run) | Not until that pass |
| **CLOSED** | No change needed, with the evidence | — |

---

## 1. The finished line, in one page

What Portal 9 looks like at deploy once every RULED and CONFIRMED row is done, as far as it differs from the
hand-off.

- **Contracts.** ~~Unchanged from the audit tag unless §6 says otherwise. Bytecode sizes match the hand-off (`R2 runs`):
  Portal 21,234, PartsFactory 22,930 (margin 1,646), VestingVault 5,460.~~ **Since audit round 3 (§4.10, AF-100…AF-103)
  the Portal, the TakeoverDesk and the Zap differ from the audit tag** (and, since AF-120, the TokenFactory and
  PartsFactory's parameter names; since AF-121, `Launched` and LaunchMath; since AF-122, the metadata of every
  importer of `ArgusV6Types.sol`). Sizes (run A5c): Portal 21,254 (run A5b 21,225, run A5 21,208; margin 2,746 to the 24,000 gate), LaunchMath 13,070,
  PartsFactory 22,930 (margin 1,646 to EIP-170, 1,070 to the line's 24,000 gate), TakeoverDesk 9,856, Zap 7,891, VestingVault 5,460. All four contract Lows (`R2 J8`) are recorded
  as accepted, with reasons, and none is coded (AF-60…AF-63).
- **Identity signers.** The 2-of-3 signer keys are held by **independent services**, not option A. GOV-02 stays
  "reduced and accepted", on an independent 2-of-3 set (AF-01).
- **Day-1 price routes.** ~~EURC and ARGUS each price from one TWAP pool, with no v4 cross-check (PRICE-1).~~ **Run A12
  (M, 2026-10-25): EURC prices from two TWAP pools (Aero Lite primary, Uniswap v3 fee 500, band 25; PRICE-1 reversed
  for EURC only, DR-C-108); ARGUS stays TWAP-only; WETH is not admitted at deploy (its pool under its floor at run
  A11's head; the Safe admits it later, runbook §6.4; I2 reversed for WETH only, DR-C-107): six quotes at deploy,
  eight canaries.** PRICE-1 is recorded as M's ruling of 2026-10-15, and the single-source risk is in §15 with its
  figures (AF-02).
- **Bond badge.** It latches on the next read-capable swap. With the 204,000 reserve, about 11.4% of swaps can read.
  The keeper's bond refresh stays **off** at deploy (M, 2026-10-16; §2 D-1); it can be switched on later with no
  redeploy.
- **Deploy day.**
  - The USDC canary buys run from `tools/portal9-broadcast canary-trade-usdc` (cast, AF-18), and the canary crank from
    the keeper's driver; neither from forge.
  - A freshness-extension procedure covers a deploy that runs past 170,000 blocks.
  - The §6.3 canary recovery is rewritten against the current ABI.
  - Every command reads the RPC through the `arc` alias, with no URL in argv.
  - Runbook §8 says launches are paused from construction.
  - Since run A12 (§4.16): the canary set and every Safe nonce from 12.3 on come from the canary manifest
    `tools/portal9-deploy bundle` writes (eight canaries at nonces 3–10, the fund at 11, the claims at 12, the unpause
    at 13); a quote that cannot price at 12.2 refuses the build unless named in `--skip-unpriced`; a drained canary
    is dropped with the nonces shifted (§6.3); `measure.py` enumerates every QUOTE/USDC pool of the three venues and
    prints an admission table; runbook §6.4 admits WETH later and §6.5 adds or replaces a price pool
    (`price_pools.py`, `verify_batch.py`'s pool rules).

  (AF-10…AF-15, AF-18; AF-176…AF-182)
- **Keeper.**
  - The four Mediums are fixed: basket bond-refresh proof, skipped cranks in degraded mode, the silent holder-gate stop,
    and the under-funded lane band.
  - The Portal 8 failover has a cutover preflight.
  - The endpoints are official only.
  - A monitor-only keeper refuses to start without a webhook.
  - The hand-off check has three modes (`--pre-deploy`, full, `--post-deploy`), and the keeper takes only official
    Arc hosts or the pinned paid node.

  - Since audit round 3 (`R3`): both images ship `rpc-env.ts`, dRPC is retired, the webhook host is pinned and the
    endpoints are deduplicated (run B6); the keeper is synced to the final build: ABIs vendored at `45f3f996`,
    `Launched` decoded with its `launcher`, and the rehearsal checks every canary's `Launched.launcher` is the Safe
    (run B7, `e84f5648`).
  - Since run B8 (`09850bac`, §4.13): `handoff-check` checks the holder only with `holderFile`, every URL in a log
    line is reduced to scheme and host (AF-129), keystores compared by realpath, the identity rollback and the P8
    settling state fixed, compose gives each role only its own secrets, and every config file has a checked example.
  - Since run B9 (`379218e2`, §4.14): every `handoff-check` refusal is named (`<Name>: <reason>`, AF-160), the identity
    rollback recomputes a claim's severity and re-keys a holding burst (AF-162), and `docs/RAILWAY.md` names the
    ledger's systemd unit (AF-164).

  (AF-20…AF-29, AF-24b, AF-24c, AF-26b, AF-26c; run B3's residuals: AF-28b; `R3`: AF-113…AF-116)
- **Site spec.**
  - The seed check is `seed <= maxSeedQuote`, not the exact seed.
  - The Portal is pinned by code hash.
  - The official RPC and explorer are pinned.
  - "Argus" is used everywhere.
  - Every monitor has an owner.
  - The port's missing steps are written.

  - Since audit round 3: the spec source is v2.32, dRPC is retired, J10's latch, J11's two roles, the takeover fee on
    a rejection (run C5); selectors and topics from the final build, every prediction on the address key, and
    "Launched by" is `Launched.launcher` (run C6, `8d47e8f3`).
  - Since run C7 (`f7618e8d`, §4.13): every ABI from the deployed commit's build, every value in full, chain ID and
    the Universal Router in the main spec, every input named, and the DR-S-02 second endpoint is `rpc.mainnet.arc.io`
    while the paid node is the index primary.

  (AF-30…AF-39; `R3`: AF-117…AF-119)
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
- **The audit tag.** ~~`portal9-audit-2026-10-19` on this branch's tip after run A6b (local, not pushed then; on `origin` since 2026-10-20, corrected in run A9, §4.11; re-made there
  after run A6b's AF-136 fix, in `script/` only), with keeper `e84f5648`, site spec `8d47e8f3` and spec v2.32; `src/`
  is `45f3f996`'s. It supersedes `portal9-audit-2026-10-14` (`e1fac943`, not moved). What stays open or waiting is
  §4.11 (AF-123, AF-125…AF-135, and six earlier rows).~~ **Since run A8 (2026-10-21): the hand-off tag
  `portal9-audit-2026-10-21`**, re-made by run A9 (2026-10-21) on this branch's tip after run A9's records, `67caa621` (~~local, not
  pushed~~ **corrected 2026-10-21 (run A10):** on `origin`, tag object `3253f21f` → `67caa621`; run A8's local tag on
  `f3a4db60` was deleted and made again), with keeper ~~`09850bac` (run B8)~~
  **`379218e2` (run B9)**, site spec `f7618e8d` (run C7) and spec v2.32. `contracts-portal9/src` and `script` are
  identical to `portal9-audit-2026-10-19` (`3fe7f7b7`; `src/` = `45f3f996`'s), so the bytecode and every predicted
  address are unchanged. It supersedes `portal9-audit-2026-10-19` (on `origin` since 2026-10-20), which is not moved (nor
  `portal9-audit-2026-10-14`). What stays open or waiting: ~~§4.13's list (22 rows)~~ §4.14's list (21 rows, with
  owners).
  **Run A13 (2026-10-25, session (am-10)): the hand-off tag is `portal9-audit-2026-10-25`** (annotated, local, not
  pushed), on this branch's tip after run A13's records commit (the tag message gives its hash), with keeper
  **`14a9c77d`** (run B12), site spec `f7618e8d` (run C7) and spec v2.32. `contracts-portal9/src` is identical to
  `portal9-audit-2026-10-19`'s (`3fe7f7b7`), so the bytecode and every predicted address are unchanged; **`script/`
  and `tools/deploy-config` changed in runs A12 and A13** (and `tools/portal9-deploy`), so the external audit's scope is
  the tree at this tag (AF-48, AF-174, AF-201). It supersedes `portal9-audit-2026-10-21` (`67caa621`, on `origin`),
  which is not moved (nor `-10-19`, `-10-14`). What stays open or waiting: §4.17's list (27 rows, with owners).
  **Run A18 (2026-10-28, session (am-14)): the hand-off tag is `portal9-audit-2026-10-28`** (annotated, local, not pushed), on this
  branch's tip after run A18's records commit (`git rev-parse portal9-audit-2026-10-28^{}`; the tag message and the session log
  (am-14)); keeper `1a29cae1`, site spec `f7618e8d`, spec v2.32; `src/` identical to `3fe7f7b7`'s, every deploy artefact to
  `f74f4dea`'s; `script/` (the generated constants' `postDeployVenues()`), `tools/deploy-config` and the tests changed.
  **Run A17 (2026-10-27, session (am-13)): the hand-off tag is `portal9-audit-2026-10-27`** (annotated, local, not
  pushed), on this branch's tip after run A17's records commit (its full hash: `git rev-parse
  portal9-audit-2026-10-27^{}`, the tag message and the session log (am-13); it cannot be written into the tagged
  commit itself), with keeper **`1a29cae1`** (run B14), site spec `f7618e8d` (run C7) and spec v2.32. `contracts-portal9/src`
  is identical to `portal9-audit-2026-10-19`'s (`3fe7f7b7`), so the bytecode and every predicted address are
  unchanged; **`script/`, `tools/deploy-config`, `tools/portal9-broadcast` and `tools/portal9-eventscan`'s tests changed
  since `portal9-audit-2026-10-26`** (§4.20), so `$AUDIT` and the external audit's scope are the tree at this tag (AF-48).
  It supersedes `portal9-audit-2026-10-26` (`cc6a2b41`, on `origin`), which is not moved. What stays open or waiting:
  §4.20's list (50 rows, with owners).
  **Run A15 (2026-10-26, session (am-12)): the tag is unchanged** (no audited path changed, §4.19); `git ls-remote` on 2026-10-26 showed `portal9-audit-2026-10-25` (`6f486d99` → `95c04a77`) and `portal9-audit-2026-10-26` (`7c1533f2` → `cc6a2b41`) **on `origin`** (pushed after run A14 recorded them as local). The final keeper is `bbade053` (run B13, §4.19), the tag's message names `14a9c77d`.
  **Run A14 (2026-10-26, session (am-11)): the hand-off tag is `portal9-audit-2026-10-26`** (annotated, local, not
  pushed), on this branch's tip after run A14's records commit (its full hash: `git rev-parse
  portal9-audit-2026-10-26^{}`, the tag message and the session log (am-11); it cannot be written into the tagged
  commit itself), with keeper **`14a9c77d`** (run B12), site spec `f7618e8d` (run C7) and spec v2.32.
  `contracts-portal9/src` is identical to `portal9-audit-2026-10-19`'s (`3fe7f7b7`), so the bytecode and every
  predicted address are unchanged; since `portal9-audit-2026-10-25` the paths that changed are `tools/deploy-config`
  (the preflight, AF-202), `tools/portal9-broadcast` (text only, AF-203) and the documents, so the external audit's
  scope is the tree at this tag (AF-48, AF-174, AF-208). It supersedes `portal9-audit-2026-10-25` (local), which is
  not moved (nor `-10-21`, `-10-19`, `-10-14`). What stays open or waiting: §4.18's list (29 rows, with owners).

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
| K2 Portal 8 at cutover | Open for the dev team; no owner recommendation | Decide and record | Open | AF-25  | CONFIRMED (2026-10-16) → **DONE: runbook text `eab9113d` (runbook §10); the preflight `34f0fa6a` (`portal9/audit-final-1-keeper`): `cutover-compare.ts preflight` says `oldKeeperStoppable: true` only after a full live P8 pass** |
| K3 keeper hygiene | Open for the dev team | Decide and record | Open | AF-26, AF-27 |
| S1–S4 site | Open for the dev team (official Arc endpoints only; the name is "Argus") | Decide and record | Open | AF-30…AF-39 |

Notes:

- **C21** ~~appears nowhere in this repo. It is a round-1 review item.~~ is item 21 of the spec v2.8 review (2026-10-02), "Verification: the requirements are not written", closed 2026-10-08 with the Etherscan handover ruling (AF-106, `R3`). AF-75 closes it by name and quotes `R2`'s wording.
- **S2–S4 and K3** have "no text anywhere (M to supply)" (spec v2.30 §0.22 C8). This file takes `R2 J5` and `R2 J6`
  as their content, and S1 is "the three off-chain monitors" (§0.22 C8).

### 3.2 M's rulings of 2026-10-15, 2026-10-16 and 2026-10-17, and the dev team's of 2026-10-17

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
| 10 | **M's rulings of 2026-10-17:** the USDC canary buys get their own tool (`tools/portal9-broadcast canary-trade-usdc`, cast, the forge path's rules); the fresh-recipient burst count is 3; the explorer is `arc.etherscan.io`; the extra fixes AF-04 (the preflight checks all three signer keys), AF-24b (`handoff-check --pre-deploy`), AF-26b (the keeper's official-host allowlist) and AF-97 extended to five surfaces; and the records AF-83…AF-85 | M, 2026-10-17 (the briefs of runs A2, B2 and C2) | RULED | AF-18, AF-34, AF-32, AF-04, AF-24b, AF-26b, AF-97, AF-83…AF-85 |
| 11 | **The dev team's rulings on run B2's findings and run B3's residuals** (M informed): AF-24c (`--post-deploy`; `--pre-deploy` refused once P9 is on), AF-26c (the probes' host check; official hosts printed by name; CI runs `--pre-deploy`), AF-28b (run B3's six findings: three accepted, three queued); and AF-34's fresh-recipient difference accepted as is | the dev team, 2026-10-17 | DECIDED (dev team; M informed) | AF-24c, AF-26c, AF-28b, AF-34 |
| 12 | **The dev team's rulings carried by keeper runs B4 / B5 and site runs C3 / C4** (M informed): (a) **every high anomaly pages as critical**: each high claim-monitor rule, `cold-key-claim` included (a claim signed with the cold key is treated as a likely compromise), is posted to the webhook as `critical`, never `warn` (site `020b0a25`); (b) **the site's burst rule equals the keeper's two-way window**: `fresh-recipient-burst` is any 3,600 s window of block time holding fresh claims from 3+ distinct identities, whichever order they are recorded in, found by looking both ways over [t − 3,600, t + 3,600] from each fresh claim, as the keeper's `IDENTITY_BURST_*` (keeper `849dc8d1`; site `6750c798`); (c) **AF-22 on a reload**: the holder / P9 conflict no longer closes the crank's P9 gate; P9 keeps cranking, the dividend pushes stay stopped and the critical `holder-p9-gate-off` is raised on every alert pass; the startup refusal stays (keeper `d668ed73`; this supersedes the AF-22 row's "and on a config reload"); (d) **the severity scale**: low < medium < high < critical, critical used by `fresh-recipient-burst` only, `fresh-recipient-claim` medium; on the webhook low → `info`, medium → `warn`, high and critical → `critical` (site `c07ffc8d`) | the dev team, 2026-10-17 (the briefs of runs B4 and C3 / C4) | DECIDED (dev team; M informed) → **DONE on the keeper and site branches** | AF-22, AF-34, AF-86 (K-B4), (S-C3), (S-C4) |

---

## 4. Changes from current to final, by area

Each row gives the current state, the final state, the files involved, the source and the status. "Fix" rows are
plain corrections with no decision in them; they are RULED under 2026-10-15 rulings 4, 6 or 7 above.

### 4.1 Signers and price routes (owner rulings)

| ID | Current → final | Files | Source | Status |
|---|---|---|---|---|
| AF-01 | **Identity signers.** Option A (one service holds 2 of 3 keys; the third is cold) → **three independent signing services, 2-of-3**. Register: DR-OPS-01 rewritten; DR-D-08 updated, so the check that the hot keys are not Safe owners now covers all three; a new DR-OPS entry records the 2026-10-15 ruling. Fill `identityColdSigner` (now `null`) and `identitySigners` in the deploy config (the anvil config takes test keys). | `docs/portal9/deploy/portal9-deploy-config.json` (`:149`, `:785`), `portal9-deploy-config.anvil.json` (`:158`, `:638`), register | `R2 J1` I4 | RULED · **INPUT** (Potato: the three service addresses, added last; the preflight refuses until `line.identitySigners.signers` holds three addresses and `identityColdSigner` is one of them, `tools/deploy-config/preflight.py:249-326`) → **DONE in part (`16906f6b`, `c54676f7`, `a5c81a89`, `919c1a5c`): the text everywhere (option A withdrawn; DR-OPS-37, DR-OPS-01 rewritten). INPUT remains: the three addresses. DR-D-08's all-three Safe-owner check is ruled but not built (text-only run)** **AF-04 (run A2, `5e61ffe3`): DR-D-08's check over all three keys is built.** |
| AF-02 | **PRICE-1.** DR-C-60 cites "M, 2026-10-08", which `R2 J2` says was never ruled that day → **DR-C-60 records M's ruling of 2026-10-15**. Spec §15 gains "Single price source for EURC and ARGUS" with the figures (EURC pool at 1.32× its liquidity floor; moving ARGUS's pool 5% costs about $3,289 at the floor) and AF-29's off-chain guard if confirmed. No config change: both already price from one TWAP with band 0 (`R2` cites `script/Portal9ArcConstants.sol:122`, `:125`; DR-C-60: price pools 9 → 7). | register DR-C-60, spec §15, §0.23 | `R2 J2` | RULED → **DONE (`c54676f7`, `a5c81a89`)** |
| AF-03 | **Bond refresh at deploy.** Off as a builder default (DR-K-10, Q-19 "our default") → **off by M's ruling (2026-10-16)**: DR-K-10 records the ruling and the accepted lag; Q-19 answered "Off (M, 2026-10-16)"; the deploy's p9 module YAML leaves `params.bondRefresh` absent or `enabled: false`. | register DR-K-10, `handoff/OPEN_QUESTIONS_FOR_POTATO.md` Q-19 | `R2 J3`; §2 D-1 | RULED → **DONE (`a5c81a89`, `919c1a5c`)**: DR-K-10, Q-19 "Off (M, 2026-10-16)" |
| AF-04 | **Signer keys versus Safe owners.** DR-D-08 (run A) ruled that no signer key is a Safe owner, for all three keys, but the preflight compared only `identityColdSigner` with the Safe's owners, and the other two keys only with the seven required role addresses → **`tools/deploy-config/preflight.py` refuses any of the three `line.identitySigners.signers` that is a Safe owner (offline: `addresses.safeOwners`; live: the Safe's `getOwners`), the deployer, the pauser or another role address** (every address in `addresses.*`, `hotKeys` included), with tests. | `tools/deploy-config/preflight.py`, `test_preflight.py` (`AF04SignerKeys`), runbook §1 row 9, register DR-D-08 | M, 2026-10-17 (§3.2 row 10); from AF-01 | RULED (2026-10-17) → **DONE (`5e61ffe3`)** |

### 4.2 Deploy day: runbook, scripts and tooling (`R2 J4`; ruled "fix all")

| ID | Current → final | Files | Source | Status |
|---|---|---|---|---|
| AF-10 | **USDC canary trade (12.5) and canary crank (12.7).** Both are forge scripts. Arc's USDC at `0x3600…0000` is a view over the precompile at `0x1800…0000`, which revm does not execute, so they cannot broadcast on mainnet; only 12.5 is marked OPEN → **both run from the keeper's driver** (as in the rehearsal), with the runbook steps marked so, and the dry-run no longer requires them through forge. | `contracts-portal9/script/CanaryPortal9.s.sol` (`:759-786`, `:876-894`), `script/Portal9DeployBase.sol` (`:293-322`), `tools/portal9-broadcast`, runbook §3 rows 12.5, 12.7 | `R2 J4` | RULED → **DONE (`eab9113d`) for this repo** (runbook, broadcaster, scripts). The keeper's canary-buy command for the three USDC-moving canaries is not built (keeper branch); the runbook gives a by-hand fallback **Superseded for the three USDC buys by AF-18 (`70f53284`): `tools/portal9-broadcast canary-trade-usdc`; the by-hand fallback is gone from runbook 12.5.** The cranks (12.7) stay with the keeper's driver. |
| AF-11 | **Freshness window.** Beyond 170,000 blocks after the measurement, the final checker, the pre-wire check and every canary script refuse, and re-measuring breaks the approval hash; no procedure covers it → **a freshness-extension procedure** in the runbook and the tooling: re-measure, show M the diff, approve the new hash, re-run the preflight. It covers both a deploy paused mid-stage and one paused between stages. | runbook (new §), `tools/deploy-config/measure.py`, `preflight.py`, checker scripts | `R2 J4` | RULED → **DONE (`eab9113d`)** |
| AF-12 | **Canary recovery.** Runbook §6.3 fails at its first command (old `launch` selector and allocation size; nonces off by two; no EURC dev-lock case), and deploy-scripts report §5.3 is stale → **both rewritten against the current ABI** and the nonce plan (`nonce()` 4–11), with a dev-lock case and a dry run on the rehearsal fork. | `docs/portal9/deploy/DEPLOY_RUNBOOK.md` §6.3, `docs/portal9/PORTAL9_DEPLOY_SCRIPTS_REPORT.md` §5.3 | `R2 J4` | RULED → **DONE (`eab9113d`)**; tested on the committed rehearsal batches; **not dry-run on the rehearsal fork** (no Arc RPC in run A) |
| AF-13 | **Paid RPC URL in argv** in both tools and every runbook command → **the `arc` alias** (`contracts-portal9/foundry.toml:88`: `arc = "${ARC_RPC_URL}"`) everywhere; no URL is ever printed. **Also:** `ARC_RPC_URL` is trusted whatever its host → it must be an official Arc host or the paid node's host pinned in the config, otherwise the tool refuses. Remove the thirdweb and drpc comment lines at `foundry.toml:84-87`. | `tools/portal9-deploy`, `tools/portal9-broadcast`, `tools/deploy-config/rpc.py`, runbook commands, `foundry.toml` | `R2 J4`; standing rule | RULED → **DONE (`eab9113d`)**; `rpc.paidNodeHosts` is a new input (empty) |
| AF-14 | **Runbook §8.** The "After stage B, before bundle 1" row says `launchesPaused = false` → launches are **paused from construction**; the row and its recovery are restated. | runbook §8 | `R2 J4`, `R2 J9` | RULED → **DONE (`eab9113d`)** |
| AF-15 | **The deploy's own tests** for AF-10…AF-14: the freshness gate refuses at 170,001 blocks and passes after an extension; no runbook command contains `http`. | `tools/deploy-config/test_*.py`, `test/` | from AF-10…AF-14 | RULED → **DONE (`eab9113d`)** |
| AF-16 | **Substituted Safe bundle (DR-D-39).** `verify_batch` accepts timing-dependent fields within (0, 2 × live seed] for `maxSeedQuote` and (0, 1.5 × $50 at the live price] for the dev-lock opening buy, so a substituted bundle inside those ranges passes → **proposed: tighten both to 1.10× the live value**, print the live values on the anchor sheet for the signers to compare out of band, and keep the 7-day deadline bound. Reason: the ranges exist for price movement between building and signing, and a few minutes of drift rarely exceeds 10%; if it does, AF-12's rebuild covers it. **Effective margin (AF-86 item 8, 2026-10-17):** the generator's `maxSeedQuote` is already the seed plus 5% (`CanaryPortal9.s.sol` `_withTol`, `CANARY_SEED_TOLERANCE_BPS` 500), so the 1.10× bound refuses once the live seed has fallen about 4.5% (1 − 105/110) since generation, not 10%; the bound is unchanged (DR-D-39 note). | `tools/deploy-config/verify_batch.py`, DR-D-39 | `R2 J7` | CONFIRMED (2026-10-16) → **DONE (`eab9113d`)** |
| AF-17 | **Rehearsal script on Linux.** `tools/portal9-rehearsal` assumes macOS's `TMPDIR` (unset on Linux, so `R2`'s first run stopped at stage A), and a second run in the same checkout refuses until the previous Safe-state file is removed → **default `TMPDIR` when unset, and a `--fresh` flag (or a clear refusal message naming the file)** so a re-run works. | `tools/portal9-rehearsal` | `R2 runs` (2026-10-15) | RULED (fix; I9 tooling) → **DONE (`eab9113d`)** |
| AF-18 | **USDC canary buys.** Three canaries' buys move USDC (the USDC launch and the two USDC baskets, whose mint moves USDC), so forge can't send them on mainnet (AF-10), and run A left a by-hand `cast` recipe → **`tools/portal9-broadcast canary-trade-usdc`** sends exactly those buys with `cast` against the real node: the same 8 rounds, one block apart; the same minimum out (the router's exact fill, read as `V4TooLittleReceived`, less 1%, never zero); the wrapper's signing rule (`--ledger`, `--trezor` or `--account` only; no raw key in the environment); the approved-config hash and every gate of `canary-trade`; `--rpc-url arc` on every cast command line (no URL in argv); each send's gas limit `cast estimate` × 130% + 25,000. The forge path stays for the other six. Runbook 12.5 (b) uses it; `--simulate` prints the plan; a stop names the round and canary to resume at. | `tools/portal9-broadcast`, `tools/deploy-config/test_portal9_broadcast.py` (`AF18UsdcCanaryBuys`, 13 tests), runbook 12.5 (b), deploy-scripts report §5.3, register DR-D-47 | M, 2026-10-17 (§3.2 row 10); from AF-10 | RULED (2026-10-17) → **DONE (`70f53284`)**; not run against Arc (no `ARC_RPC_URL`): first real use at the deploy, after the rehearsal. **Run A15 (2026-10-26):** its code ran end to end for the first time on a node that executes Arc's USDC precompile (Circle's Arc Foundry anvil forked at the rehearsal block, the stand-in removed): the dry run, then 24 buys, 3 canaries × 8 rounds, every receipt status 1 (runbook §9 (A15), AF-245); the CLI's production-only gates and the wallet flag stay deploy day's |

### 4.3 Keeper (`R2 J5`; `f2c99fbc`)

| ID | Current → final | Files | Source | Status |
|---|---|---|---|---|
| AF-20 | **Basket bond refresh never proves.** The proof expects an event naming the basket, but the registry emits one per constituent, so it's refused every cadence (`p9:refusing`) → **the proof accepts the per-constituent events for every constituent of that basket**, with a test on the basket case. | keeper p9 bond-refresh duty | `R2 J5` M-1; ruled "fixed regardless" (`R2 J3`) | RULED → **DONE (`2ea22531`, `portal9/audit-final-1-keeper`)** |
| AF-21 | **Degraded mode pays for skipped cranks.** On `eth_call`, a crank the executor would skip (BUCKET or ROOM) is sent anyway, because the no-op backoff ignores receipts that carry a skip reason → **receipts with a skip reason count as no-ops for the backoff.** | keeper crank backoff | `R2 J5` | RULED (fix) → **DONE (`782943d5`, `portal9/audit-final-1-keeper`)** |
| AF-22 | **Silent holder-gate stop.** With the holder policy's `p9` true and `send.json` holders off, no Portal 9 dividend push is sent and nothing alerts → **the keeper refuses that combination at startup** ~~(and on a config reload)~~, with a critical alert; **on a config reload P9 keeps cranking, the dividend pushes stay stopped and the critical `holder-p9-gate-off` is raised every alert pass (the dev team, 2026-10-17, §3.2 row 12 (c); keeper `d668ed73`)**. | keeper holder policy, `send.json` validation | `R2 J5` | RULED (fix) → **DONE (`b24c0ac5`, `portal9/audit-final-1-keeper`)** |
| AF-23 | **Under-funded lane band.** A lane funded between one send and floor-plus-one-send stays under-funded with no alert → **a warning in that band**, repeated like wallet-low. | keeper funding monitor | `R2 J5` | RULED (fix) → **DONE (`998c1b39`, `portal9/audit-final-1-keeper`)** |
| AF-24 | **Monitor-only keeper without a webhook.** It runs, and its alerts go nowhere; disclosure D-1's last sentence ("Argus monitors…") holds only under five operating conditions the code does not require together → **every mode refuses to start without a valid webhook** (a sending crank already does, G-8), and the five conditions go into the handoff check, which fails if any is missing. | keeper startup, `scripts/handoff-check.ts`, `DISCLOSURES.md` D-1 | `R2 J5` | CONFIRMED (2026-10-16) — reason: the disclosure promises monitoring, so the code should guarantee its preconditions rather than the text hedging them → **DONE: disclosure side `16906f6b`; keeper side `441e3814` (`portal9/audit-final-1-keeper`; record `47031d72`): every crank mode refuses without a valid webhook, and `handoff-check` names each missing condition of D-1's five (`webhook`, `p9-module-on`, `p9-deployment`, `p9-monitor`, `p8-source`)**; extended by AF-24b and AF-24c |
| AF-24b | **`handoff-check` before Portal 9 deploys.** Since AF-24 the full check fails until Portal 9 is deployed and configured (`p9-module-on`, `p9-deployment` and `p9-monitor` need its addresses), so the hand-off's pre-start check could not pass → **`handoff-check.ts --pre-deploy`**: every other check as before, of D-1's five only `webhook` and `p8-source`, the other three listed "deferred until deploy"; hand-off steps 0.4, 3.1 and 3.2 use it, and a new step 3.6 runs the full check after Portal 9 deploys. | keeper `scripts/handoff-check.ts`, `keeper/HANDOFF.md`, register DR-K-21 | M, 2026-10-17 (§3.2 row 10) | RULED (2026-10-17) → **DONE (`c7d2804e`, `portal9/audit-final-1-keeper`; record `552fc3ef`)** |
| AF-24c | **`handoff-check` on a sending host** (run B2 findings 1 and 6: the full mode refuses `KEEPER_SEND=1` and any send switch, and by Portal 9's deploy the keeper may already send; `--pre-deploy` ignored a P9 module already on) → **`--post-deploy`**: every check of the full mode, all five D-1 conditions, without the refusals that require sending off (`send.json` still well formed); step 3.6 uses it. **`--pre-deploy` refuses once `p9.yaml` is `MONITOR` or `CRANK`** ("run handoff-check --post-deploy (AF-24c)"). | keeper `scripts/handoff-check.ts`, `test/handoff-check.test.ts`, `keeper/HANDOFF.md` steps 3.1, 3.2, 3.6 and two alert-catalogue rows, register DR-K-21 | run B2's findings; the dev team, 2026-10-17, M informed (§3.2 row 11) | DECIDED (dev team, 2026-10-17) → **DONE (`738fc15a`, `portal9/audit-final-1-keeper`; record `6941a652`)** |
| AF-25 | **K2: Portal 8 failover at cutover.** "Team decision" in the runbook, the hand-off and DR-K-10, with no preflight → **proposed: the new keeper's Portal 8 failover crank is on at cutover, and a cutover preflight refuses to mark the old keeper stoppable until the new keeper reports the P8 module live (not `module-gated`) for a full pass.** Reason: stopping the old keeper with the failover off leaves Portal 8 launches uncranked with no alert (RV1 §4, I10 cutover). | keeper cutover preflight, runbook, DR-K-10 | `R2 J5`; K2 | CONFIRMED (2026-10-16) → **Runbook text DONE (`eab9113d`, runbook §10)**; the preflight is on the keeper branch (`34f0fa6a`) |
| AF-26 | **K3: keeper endpoints.** `keeper.env.example`, `probe.ts` and `finality-probe.ts` are byte-identical to round 1 (thirdweb, arc-scan.org, arc.drpc.org; URLs in argv and printed) → **official Arc endpoints only; URLs read from env, never argv, never printed.** | `keeper/config/keeper.env.example`, `probe.ts`, `finality-probe.ts` | `R2 J5`; K3; standing rule | RULED (standing rule) → **DONE (`fccbb177`, `920b0329`, `portal9/audit-final-1-keeper`)**; extended by AF-26b and AF-26c |
| AF-26b | **The keeper's official hosts at startup and in its evidence scripts.** AF-26 fixed the env example and the probes, but the keeper itself took any `KEEPER_RPC_URLS` host, and `gk4-prices.ts`, `gk4-fork.ts` and `census.ts` defaulted to thirdweb → (b) **an official-host allowlist at startup** (the deploy tooling's AF-13 rule): every `KEEPER_RPC_URLS` host is `rpc.mainnet.arc.io`, `rpc.drpc.mainnet.arc.io`, a host in the new `operations.json` key `rpc.paidNodeHosts` (absent = `[]`), or a loopback IP literal; the crank, holder and ledger refuse before any RPC request (critical `config-invalid:rpcHosts`, naming the host, never the URL), and `handoff-check` refuses the same; (a) **the three evidence scripts** take endpoints from `KEEPER_RPC_URLS` only, on the same list, no URL on argv (one exception: `gk4-fork.ts` passes each endpoint on anvil's own argv, since anvil 1.7.1 reads no fork URL from the environment; kept out of every log). | keeper `src/` startup, `scripts/rpc-env.ts`, `gk4-prices.ts`, `gk4-fork.ts`, `census.ts`, `test/audit-final-b2.test.ts`, CI `image` job, register DR-K-22 | M, 2026-10-17 (§3.2 row 10) | RULED (2026-10-17) → **DONE (`f989f13d` (b), `b11d498b` (a), `portal9/audit-final-1-keeper`; record `552fc3ef`)**; `rpc.paidNodeHosts` is a deploy input (§4.8) |
| AF-26c | **The probes and the printing** (run B2 findings 2, 3 and 5) → (a) **the probes' host check:** `probe.ts`, `finality-probe.ts` and `cutover-compare.ts shadow` take `KEEPER_RPC_URLS` through `allowedRpcUrls` (official, `rpc.paidNodeHosts`, loopback IP), refused before any request; `shadow` now registers its URLs as secrets; (b) **official hosts printed by name:** a bare official endpoint (`https://rpc.mainnet.arc.io`, no path, key or port) is not registered as a secret, so it prints by name instead of `[redacted]`; a paid-node URL and any URL with a path or key stay scrubbed; (c) **CI runs `--pre-deploy`:** the `image` job runs it against a pre-deploy fixture and checks AF-24c's refusal against the fixture itself. | keeper `scripts/probe.ts`, `finality-probe.ts`, `cutover-compare.ts`, `scripts/rpc-env.ts`, `test/audit-final-b3.test.ts`, `.github/workflows/keeper.yml`, register DR-K-22 | run B2's findings; the dev team, 2026-10-17, M informed (§3.2 row 11) | DECIDED (dev team, 2026-10-17) → **DONE (`e5955943` (a), (b); `12da2158` (c); `portal9/audit-final-1-keeper`; record `6941a652`)** |
| AF-27 | **K3: one launch per pass.** → **proposed: accept for day 1 and record it as a builder default with the bound** (at most one launch's crank per pass; the pass interval sets the worst-case catch-up), and revisit once there are N concurrent launches. Reason: it's a throughput limit, not a correctness one, and it would be a keeper change late in the cycle. | register (new DR-K) | `R2 J5`; K3 | CONFIRMED (2026-10-16) · the dev team supplies the bound from the keeper's pass interval → **DONE (`47031d72`, `portal9/audit-final-1-keeper`: no code change; the bound B(N) = 4·N·(1 s + t_pass), about 73 s for day 1's nine canaries at t_pass 1.03 s, about 372 s at 9.32 s; revisit near N ≈ 75 / ≈ 14; register DR-K-19)** |
| AF-28 | **Keeper CI.** No run since the billing block → one green hosted run of the keeper suite at the deploy head. | keeper CI | `R2 J5` | RULED (I12) → **DONE in part:** the keeper suite green locally at each run's head (`portal9/audit-final-1-keeper`; macOS, Node 24.21.0): run B `920b0329` 673 tests, 672 pass, 0 fail, 1 skipped; run B2 `56a72145` 681, 680 pass; run B3 `12da2158` 689, 688 pass, 0 fail, 1 skipped (the real-snapshot import), plus `test:a6` 1/1 and the 100-kill SIGKILL store test 1/1. **The hosted run is not done**: hosted CI is blocked (billing) and waits on the runner (AF-46, INPUT M); the `image` job was replayed without Docker |
| AF-28b | **Keeper residuals from run B3** (its six findings, `keeper/HANDOFF.md` "Run B3", "Found, not fixed") → dispositions (the dev team, 2026-10-17): **#3 accepted:** a paid URL with a path prints `https://<host>/…`: a host name isn't a secret, and keys in URL paths stay scrubbed. **#4 accepted (Low):** `cutover-compare.ts` writes its report and failure message without `scrub()`; no URL reaches them, no secret leaks. **#5 accepted (Low):** `allowedRpcUrls` prints the operations-file error with its path; not a secret. **#1 QUEUED:** between step 3.5 (sending on) and Portal 9's deploy no `handoff-check` mode accepts the live config. **#2 QUEUED:** step 3.5 doesn't name the holder keystores (`KEEPER_HOLDER_KEYSTORES`, `KEEPER_HOLDER_PASSWORD_FILE`), which a sending service needs. **#6 QUEUED:** the alert catalogue's "Restore" step (5) still runs the full mode (fails before Portal 9 deploys), and `keeper/README.md` line 8 still names the full mode for the pre-start check (now `--pre-deploy`). | keeper (the next pass); register DR-K-23 | run B3; the dev team, 2026-10-17, M informed (§3.2 row 11) | DECIDED (dev team, 2026-10-17) → #3, #4, #5 **CLOSED** (accepted); ~~#1, #2, #6 **QUEUED** for the next keeper pass, after the heavy test run~~ → **DONE by keeper run B4 item 11 (`fbb58631`, `portal9/audit-final-1-keeper`; row AF-86 (K-B4)): `--pre-deploy` accepts a sending host (#1), step 3.5 names the holder keystores (#2), the Restore step and `keeper/README.md` name the right checks (#6)** (run A6's reconcile) |
| AF-29 | **PRICE-1 guard (new).** → **proposed: the keeper alerts (warning, then critical) when an EURC or ARGUS TWAP read differs from that quote's spot price on a second venue by more than a set band.** Off chain only; no bytecode. Reason: PRICE-1 removed the on-chain cross-check, and this catches a manipulated TWAP before more launches price from it. The pauser can then `pause()` new launches. | keeper p9 monitor | from AF-02 | CONFIRMED (2026-10-16) · the band is to be set from the deploy measurements → **DONE (`e83704c1`, `portal9/audit-final-1-keeper`): `twapGuard` in the P9 monitor file, the band required with no default; the venues and band values are INPUT (§4.8)** |

### 4.4 Site spec (`R2 J6`; `7c226ee8`; S1–S4)

| ID | Current → final | Files | Source | Status |
|---|---|---|---|---|
| AF-30 | **Seed check.** §3.1 and B.1 port PR #144's exact-seed fingerprint, so EURC, WETH and basket launches are refused at send, while the contract needs only `seed <= maxSeedQuote` → **the site checks `seed <= maxSeedQuote`** (`ark-web/lib/portal9Authorization.ts:83-85` vs `ArgusV6LaunchMath.sol:186-187`, `:254-256`). | `docs/portal9/site/SITE_SPEC_FOR_POTATO.md` §3.1, `APPENDIX_B_PR144_LOGIC.md` B.1 | `R2 J6` | RULED (fix) → **DONE (`7f711446`, `portal9/audit-final-1-site`)** |
| AF-31 | **Portal address.** An environment copy is checked only against the Portal's own wiring → **pinned by the manifest address plus the Portal's code hash**, checked at startup. | site spec §5 | `R2 J6` | RULED (fix) → **DONE (`ed5350c8`, `portal9/audit-final-1-site`)**; the pinned hash is INPUT after deploy (§4.8) |
| AF-32 | **Endpoints (S2).** No official RPC or explorer is pinned; the index RPC is "paid or keyed"; PR #144 files carry `arc-scan.org` and `arc.drpc.org` → **pin the official Arc RPC and explorer; the index RPC is the paid node; drop `rpc.arc-scan.org` and `arc.drpc.org` everywhere.** | site spec §5, §6, DR-OPS-28 | `R2 J1`, `J6`; standing rule | RULED (standing rule) → **DONE (`db5c4cb0`, `portal9/audit-final-1-site`); the explorer decided: `arc.etherscan.io` (M, 2026-10-17; `441743c1`, site spec §6.2 O19)** |
| AF-33 | **Name (S3).** "ArgusPad" remains in the staged DefiLlama and GeckoTerminal texts → **"Argus"**. | site integrations texts | `R2 J6`; standing rule | RULED (standing rule) → **DONE (`a58a5a17`, `portal9/audit-final-1-site`)** |
| AF-34 | **Monitors (S1, the three off-chain monitors).** The spec omits what the keeper already alerts on (low pool liquidity, CTO inactivity, every claim); the claim monitor sends no alerts; the cold-key flag and signer-log reconciliation have no owner; a first claim to a fresh recipient is rated "info" → **proposed:** (a) the spec lists the keeper's alerts as the alerting path; (b) the claim monitor alerts through the keeper's webhook; (c) the owner of the cold-key flag and of signer-log reconciliation is whoever runs the three independent signing services (AF-01); (d) a first claim to a fresh recipient is a **warning**, and several in one hour (from several identities) is **critical**. Reason: an identity drain looks exactly like a burst of first claims to fresh recipients (RV1 D3). | site spec §3.3, §3.4, keeper claim alert | `R2 J6` | CONFIRMED (2026-10-16) → **DONE: (a) the keeper's alerts as the alerting path, site `d4c6622e`; (b) claim alerts through the keeper's webhook, site `d4c6622e` and keeper `8cf5f409` (`portal9/audit-final-1-keeper`); (c) the owners, site `d4c6622e`; (d) a fresh recipient warns, 3 or more identities within an hour of block time are critical (the count ruled by M, 2026-10-17), site `d4c6622e`, `aef29082`, keeper `8cf5f409` (`IDENTITY_BURST_IDENTITIES = 3`, `IDENTITY_BURST_WINDOW_S = 3_600`); site rows on `portal9/audit-final-1-site`.** **Accepted as is (the dev team, 2026-10-17):** the keeper treats a recipient as fresh unless a claim the keeper recorded paid it, while the spec also counts earlier `Claimed` and `IdentityPaid`; so the keeper raises at least every alert the port does |
| AF-35 | **Steps missing from the port (S4):** the Permit2 approval step and the "zap first" step for basket seeds; defaults for `maxSeedQuote` and `maxLaunchFee`; the trade path, mapped in Appendix B → **written into the spec.** Proposed defaults: `maxSeedQuote` = live seed × 1.02 (2% headroom for price movement between signing and sending); `maxLaunchFee` = the on-chain launch fee at signing, exactly. | site spec §3, Appendix B | `R2 J6` | Text: RULED (fix) · defaults: CONFIRMED (2026-10-16) → **DONE (`579b4790`, `portal9/audit-final-1-site`)** |
| AF-36 | **`minTokensOut`.** It is still 0 even with a dev lock (DR-S-27 Funds L2) → **the opening buy's `minTokensOut` is its quote less the site's slippage**, with or without a dev lock. Reason: a zero minimum on a creator's own opening buy is a free sandwich. | site spec, DR-S-27 | `R2 J6`, `R2 J1` I11 | CONFIRMED (2026-10-16) → **DONE (`44f4a2dc`, `portal9/audit-final-1-site`)** |
| AF-37 | **Two hops on aggregators.** The two-hop guarantee (DR-C-95) can't be enforced on aggregator routes → **the spec says so, and the site routes trades on launch pools itself** (one or two hops, `PORTAL9_ZAP_MIN_GAS` 2,300,000 on every Zap call). | site spec §1.7 | `R2 J6` | RULED (fix) → **DONE (`1b33a551`, `portal9/audit-final-1-site`)** |
| AF-38 | **Disclosures.** Disclosure D-1's publication gate dropped `pending == 0`, and `DISCLOSURES.md:38` contradicts line 30 (`:30` says the protocol-fee range is verified through 25,673,989; `:38` says everything from 24,730,314 to head is unverified) → **the `pending == 0` condition is restored, and `:38` restates the unverified range as 25,673,990 → head.** | `docs/portal9/DISCLOSURES.md`, site spec | `R2 J6` | RULED (fix) → **DONE: `DISCLOSURES.md` side `16906f6b`; site spec side `059fa50e` (`portal9/audit-final-1-site`): D-1's publication gate restores `pending == 0`** |
| AF-39 | **Head and indexing.** The spec says "finalized head", but the code reads latest − 32. Transfer and Swap are not indexed (DR-S-06), so the CTO payee-buy evidence (R-CTO-7) is missing, and the spec doesn't say so → **the spec states latest − 32**, and **proposed: index ERC-20 Transfer and PoolManager Swap for launch tokens and pools.** Reason: the CTO monitor needs them (DR-S-23 reads them itself today). | site spec, DR-S-06 | `R2 J6`, `J9`; I11 default | Text: RULED (fix) · indexing: CONFIRMED (2026-10-16) → **DONE (`f16dec3f`, `portal9/audit-final-1-site`)** |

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
| AF-47 | **`R2`'s targeted tests.** Seven named in `R2 runs` (vault adversarial, dev-lock portal, wire vault slot, deploy freshness, two-hop gas sweep, Zap sell band, I-15 replay); the updated page says **"the eight review tests"** are in `Portal 9/impl/review2/tests/`, so one is unnamed → **ask Andrew for all eight, and commit them as regressions** (each with the outcome `R2` reports). Ask for the evidence files R2-1…R2-6, the run logs and the Slither report too. | `test/review2/` (new) | `R2 runs` | **INPUT** (Andrew). **Run A15 (2026-10-26):** none of his evidence is committed, from `R2` or from round 6 (§4.19, AF-209): no `test/review2/`, no round-6 test, log, fixture or report in this tree, on any branch or in the keeper and site worktrees (searched for the round's names and his tests' names); the only "Andrew" in the tests is the I-15 replay rebuilt from his description (AF-41) and the P4b replay's comparison with his `crank_replay_2026-10-01` package. Still INPUT: round 6's 25 native-USDC tests, 12 fuzzing campaigns, Halmos proofs, 42 + 2 gas tests, 28 economic fork tests, the keeper's 23 runs and the site's 27 groups, with the `R2` set |
| AF-48 | **Audit record.** 64 round-2 and re-audit findings are all "Fixed-pending-verify" (all fixed except RA-C-1, accepted), and the re-audit's own fix commit `618640bb` was never reviewed → **WAITING:** the external audit (after the code; M manages it) verifies or reopens each, and reviews `618640bb`; the statuses then move in `AUDIT_CHANGELOG.md`. **Scope (run A10, 2026-10-21; AF-174):** the hand-off tag `portal9-audit-2026-10-21` (`67caa621`), not `portal9-audit-2026-10-19`: `tools/portal9-deploy` binds `$AUDIT` to `AUDITED_PATHS` (~~`tools/portal9-deploy:282-284`~~ `:307-309` at run A14's head, 2026-10-26), which include `tools/portal9-deploy`, `tools/portal9-broadcast`, `tools/deploy-config` and `tools/portal9-eventscan`, and three of those changed after `3fe7f7b7` (run A8, `71b22b5d`, `d6b6a83e`; `tools/portal9-broadcast` did not). So the audit signs off the tree at `67caa621`: `contracts-portal9/src` and `script`, byte-identical to `3fe7f7b7`'s, plus the other audited paths (`foundry.toml`, `lib` and the four tools paths). **Scope (run A13, 2026-10-25; AF-201):** the tree at **`portal9-audit-2026-10-25`** (the tag message gives its commit): `src/` still `3fe7f7b7`'s, **`script/`, `tools/deploy-config` and `tools/portal9-deploy` changed in runs A12 and A13** (`5fe844f6`…`31e0c4fd`), `tools/portal9-broadcast` and `tools/portal9-eventscan` in run A12. **Scope (run A14, 2026-10-26; AF-208):** the tree at **`portal9-audit-2026-10-26`** (`git rev-parse portal9-audit-2026-10-26^{}`): `src/` and `script/` as at `portal9-audit-2026-10-25`, `tools/deploy-config` (the preflight's `--safe-nonce`, AF-202) and `tools/portal9-broadcast` (text only, AF-203) changed since | `docs/portal9/audit/AUDIT_CHANGELOG.md` | `R2 J7` | WAITING |
| AF-49 | **Slither reentrancy coverage.** Slither 0.11.6's reentrancy analysis exceeds Python's recursion limit on this code base, so its reentrancy detectors did not run; `R2`'s curated run (28 other detectors, 533 contracts) gave 125 results, none a real defect (`R2 runs`) → **proposed: run the reentrancy detectors alone with a raised recursion limit (or per contract on `src/`), and if they still can't run, state the gap in `AUDIT_PACKAGE_DRAFT.md` for the external auditor.** Reason: reentrancy is the one class the static pass skipped; the vault's guard is covered by tests (`R2`'s vault adversarial test: "re-entrant deposit stopped only by the guard"). | `docs/portal9/audit/AUDIT_PACKAGE_DRAFT.md` | `R2 runs` | CONFIRMED (2026-10-16) → **DONE (`f1d6f3e6`)**: the detectors run on `src/` at the default recursion limit; 27 results, no defect |

### 4.6 Contract Lows (`R2 J8`; each is the dev team's decision, recorded with a reason; no `src/` change)

| ID | Low | Decision | Reason | Status |
|---|---|---|---|---|
| AF-60 | **Zap sell revert band (RA-C-1).** A Zap sell on a refresh-due launch reverts when its gas limit is within about one read's cost below its full cost, even with a working registry. §15 and I-16 say it reverts only when the registry uses its whole stipend. | **Accept (as already ruled, DR-C-95); correct §15 and I-16 to the real condition.** | The site's 2,300,000-gas floor covers every first-party Zap call. `R2`'s `Review2ZapSellBand` did not reproduce the band with a working registry over 241 limits, one-leg and three-leg. The text, not the risk, is what's wrong. | CONFIRMED (2026-10-16) → **DONE (`16906f6b`, `c54676f7`, `a5c81a89`)** |
| AF-61 | **`wire` vault slot.** `wire` doesn't check the vault against the PoolManager, PositionManager, FeeRouter or the Portal (`src/libraries/ArgusV6LaunchMath.sol:325-343`). A match makes every launch fail and needs a redeploy; only the off-chain checker catches it. | **Accept on chain; enforce off chain.** The forge gate and the pre-wire check refuse a vault address equal to any of the four. Add a deploy test with the vault at each excluded address. | No `src/` change (rule 1). The vault is deployed in stage A by CREATE2 at a predicted address, so a collision can only come from a wrong config, which the gate refuses before `wire`. | CONFIRMED (2026-10-16) → **DONE (`eab9113d`)** |
| AF-62 | **Double-entry-point token in the vault.** `lockedTotal` is keyed per address, but the balance is shared, so the Safe could sweep locked tokens through the second address (`src/ArgusV6VestingVault.sol:84`, `:183-189`). | **Accept as Info (Safe-gated, by the owner's rule); document it** in vault doc §5.2 and spec §15, and in the "Lock tokens for any token" UI copy. | Only the Safe can sweep. Launch tokens are Portal 9 ERC-20s with one entry point; the case is third-party tokens locked through "Lock tokens" (site spec §2.4). | CONFIRMED (2026-10-16) → **DONE (`16906f6b`, `c54676f7`); the "Lock tokens" UI copy `7777ef49` (`portal9/audit-final-1-site`)** |
| AF-63 | **Rebase and reflection yield on a locked token** becomes surplus the Safe can sweep; no document says so. | **Accept; document it** in the vault doc's surplus list, §15, and the "Lock tokens" UI copy. | Same reach as AF-62: only third-party tokens, and only the Safe can move it. | CONFIRMED (2026-10-16) → **DONE (`16906f6b`, `c54676f7`); the "Lock tokens" UI copy `7777ef49` (`portal9/audit-final-1-site`)** |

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
| AF-75 | **I11 verification:** DR-OPS-13 records that the Etherscan team takes over verification after a one-time handover; close C21 ~~(the round-1 item, quoted from `R2`)~~ (item 21 of the spec v2.8 review (2026-10-02), "Verification: the requirements are not written", closed 2026-10-08 with the Etherscan handover ruling; AF-106); drop Sourcify from §10 step 5. | register DR-OPS-13, spec §10 | RULED → **DONE (`a5c81a89`)**: DR-OPS-13; Sourcify was already dropped from §10 step 5 in v2.29 |
| AF-76 | **I11 takeovers:** spec R-CTO-3 and §3 say identity launches cannot be taken over. | spec v2.31 | RULED → **Already at HEAD: no change** (spec v2.29 R-CTO-3 and §3, Delta D1 I11, already say identity launches cannot be taken over) |
| AF-77 | **I11 forfeits:** recorded as an open reporting item: "Fix later: the DefiLlama adapter labels forfeits as dividends; on chain they go to the platform." DR-S-24 updated. | register DR-S-24, spec §15 | RULED → **DONE (`c54676f7`, `a5c81a89`)** |
| AF-78 | **§0.22 I8c** is called both MOOT (line 761) and "Still OPEN (M)" (line 773) → MOOT (M, 2026-10-12; DR-C-87), and the OPEN clause is struck. | spec v2.31 | RULED → **DONE (`c54676f7`)** |
| AF-79 | **Vault doc (`handoff/PORTAL9_VESTING_VAULT.md`):** §3.1 line 347 "the last tranche carries all the rounding dust" → each tranche is the floor or the ceiling of `amount / count`, and the releases sum exactly to `amount` (tranche 4 also carries one unit in the worked example); §5.2 "never a locked wei" → true except for double-entry-point tokens (AF-62); the surplus list gains rebase and reflection yield (AF-63). (§8.2 stands: AF-45 closed.) | vault doc | RULED → **DONE (`16906f6b`)** |
| AF-80 | **Spec v2.31.** A new `ARGUS_PORTAL9_PRD_FINAL_v2.31_<date>.md` with §0.23 "Audit final changes", which links each row of this file it applies. v2.30 stays as written. | `docs/portal9/` | RULED → **DONE (`c54676f7`)**: `ARGUS_PORTAL9_PRD_FINAL_v2.31_2026-10-16.md` |
| AF-81 | **Hand-off docs refreshed** for every row above, and the scope doc's §2.2 line 187 ("the docs-only correction commit … is local": `cfd928f6` is pushed). | `docs/portal9/handoff/*.md` | RULED → **DONE (`919c1a5c`, `16906f6b`)** |
| AF-82 | **Register entries** for every RULED and CONFIRMED row that changes a decision: new IDs continue from DR-C-95, DR-D-41, DR-K-16, DR-S-33 and DR-OPS-36. | register | RULED → **DONE (`a5c81a89`)** |
| AF-83 | **The R-ID-3 recovery test** (`test_R_ID_3_compromisedServiceRecovery`) still modelled option A (one service holding two keys) → **three independent services, two must be breached**: service A alone breached is one signature (`WrongSignatureCount(1, 2)`), nothing moves; only a second, separate breach (B) gives the attacker two keys; the recovery replaces the two breached services' keys while paused, service C's key stays. Test only; the name is kept (index row B1008-9). | `contracts-portal9/test/p3/ArgusV6IdentityClaims.t.sol` | RULED (M, 2026-10-17) → **DONE (`e2fd5e7d`; comment follow-up `85750818`)**: 26 / 26 |
| AF-84 | **DR-S-29** says "under option A the cold third key never signs in normal operation" → **restated for three independent services:** one of the three services holds the backup key (`identityColdSigner`), which does not sign in normal operation; a claim it signs is an anomaly the claim monitor flags; owned by whoever runs the services (AF-34 (c)). | register DR-S-29 | RULED (M, 2026-10-17) → **DONE (`08318a59`)** |
| AF-85 | **Deploy inputs.** The values added last (M, 2026-10-16: "plug and play") are named row by row but nowhere together → **one list** (§4.8): who supplies each, its file and key, and what refuses until it is filled. | this file §4.8, register DR-OPS-40 | RULED (M, 2026-10-17) → **DONE (this file; `08318a59`)** |


### 4.8 Deploy inputs (AF-85)

Every value added last, at deploy prep (M, 2026-10-16: "plug and play"). Each is built for and checked; none is
invented here. "Refuses" names the tool or service that stops until the value is filled.

| # | Input | Who supplies it | File and key | What refuses until it is filled | Rows |
|---|---|---|---|---|---|
| 1 | **The three identity signer addresses**, `identityColdSigner` being one of them | Potato (the three independent signing services) | `docs/portal9/deploy/portal9-deploy-config.json`: `line.identitySigners.signers` (3, strictly ascending) and `addresses.identityColdSigner` (one of the three: the backup key, DR-S-29). `measure.py --write` resets `signers` to `[]`: re-enter them after every re-measure (runbook §3.2) | the preflight, offline (`signers has 0 address(es), not 3`; `addresses.identityColdSigner is null`; AF-04's role and Safe-owner checks) and live (no signer a Safe owner); the deploy checker (`tools/portal9-deploy check`: `IdentityClaims.signers()` equals the config's three, after the Safe's `setSignerSet`, §5.3 step 9). The site's cold-key flag needs to know which is the cold key | AF-01, AF-04, AF-84 |
| 2 | **The treasury key holders** | Potato | no config key: runbook §1 row 18 (who holds the Portal 1–7 treasury EOA's key, and which person holds each of the Portal 8 treasury Safe's four owner keys), recorded in the deploy session log | nothing in code (§7 is a post-deploy step; the preflight does not check it); runbook §1 row 18 asks for it before step 1 | AF-96, DR-OPS-05 |
| 3 | **The Safe's address and owners** | Potato | the config: `addresses.safe`, `addresses.safeCreationTx`, `addresses.safeOwners`, `addresses.safeThreshold` | the preflight (null; live: code, proxy hash, `VERSION()`, threshold ≥ 2, owners and threshold equal the config, no operational or signer key an owner, `nonce()` 0, the creation transaction); every forge entry point (`_requireNonNull`: the Safe and its creation transaction); `tools/portal9-deploy safe-creation`; `verify_batch.py` (DEPLOY-1..4: "addresses.safeOwners / addresses.safeThreshold are null") | runbook §1 rows 1–2; AF-04 |
| 4 | **The deploy config's `rpc.paidNodeHosts`** (the paid node's host) | ~~M~~ **Corrected 2026-10-21 (run A7, AF-142):** **Potato gives M the QuickNode host; M fills it here and in row 5** (runbook §1 row 8) | the config: `rpc.paidNodeHosts` (host names only; `[]` today). Part of the approved sha256: fill it before M approves the config | every tool's `--rpc-url arc` refuses an `ARC_RPC_URL` whose host is neither an official Arc host nor listed (`tools/deploy-config/rpc.py` `endpoint_allowed`; the broadcaster, `portal9-deploy`, the preflight, `remeasure.py`) | AF-13 |
| 5 | **The keeper's `operations.json` `rpc.paidNodeHosts`**: the QuickNode host | ~~M~~ **Corrected 2026-10-21 (run A7, AF-142):** **Potato gives M the host (the same one as row 4); M fills it** | keeper `operations.json` (`KEEPER_OPERATIONS_FILE`, on `/state`): `rpc.paidNodeHosts` (host only). Railway's `KEEPER_RPC_URLS` has QuickNode first, so it must hold that host **before the new keeper's first start on Railway** | the keeper refuses to start (crank, holder and ledger, before any RPC request: critical `config-invalid:rpcHosts`), and `handoff-check` refuses the same (run B2, `f989f13d`); the probes and evidence scripts refuse that host too (AF-26c) | AF-26b |
| 6 | **The keeper holder's `KEEPER_HOLDER_KEYSTORES` and password file** | Potato (the keeper host, `keeper/HANDOFF.md` §0 volume bootstrap) | Railway variables `KEEPER_HOLDER_KEYSTORES` (the holder lane keystores, e.g. `/state/keys/holder01`, disjoint from the crank's) and `KEEPER_HOLDER_PASSWORD_FILE` (`/state/secrets/holder-keystore-password`) | ~~a sending service (`KEEPER_SEND=1`) always starts the holder, which refuses without them ("Sending holder service requires KEEPER_HOLDER_KEYSTORES", `src/core/supervisor/environment.ts:38`); so `handoff-check --post-deploy` refuses such a host (run B3 finding 2).~~ **Corrected 2026-10-21 (run A7, AF-142):** **the service starts the holder only when `operations.json` sets `holderFile`** (`keeper/src/processes/service.ts`), and only then does a sending holder (`KEEPER_SEND=1`) refuse without them ("Sending holder service requires KEEPER_HOLDER_KEYSTORES"). Only `handoff-check --post-deploy` required the keystores on every sending host, `holderFile` or not; **keeper run B8 fixes that** (it builds the holder environment only when `holderFile` is set). ~~**Pending B8:** its item 1 is on `portal9/audit-final-1-keeper` (`cccbc33e`, head `317b6a6c`), not yet reconciled into this file.~~ **Done by keeper run B8 (`cccbc33e`; reconciled in run A8, AF-145):** `handoff-check` builds and checks the holder environment only when `operations.json` sets `holderFile`, so a sending host with no `holderFile` and no holder keystores passes every mode; with a `holderFile` it refuses as `OperatorConfigError: holderFile is set, so the service starts the holder, which refuses: HolderEnvironmentError: Sending holder service requires KEEPER_HOLDER_KEYSTORES`. The keystores are needed only when `holderFile` is set and sending. ~~Step 3.5 does not name them yet (AF-28b #2, QUEUED)~~ Step 3.5 names them since keeper run B4 (`fbb58631`; AF-28b #2 DONE) | AF-28b |
| 7 | **The Portal code hash the site pins** (after deploy) | Potato (the site port), from the deployed Portal once the deploy checker has passed | the site's config (site spec §5; the spec names no variable): `keccak256` of the deployed Portal's runtime code (it carries the constructor's immutables, so it is taken from the chain, not from a build) | the site refuses to start, at startup and on every config reload, unless the code at the manifest's `.portal` hashes to it | AF-31 |
| 8 | **The AF-29 `twapGuard` venues and the `warnBps` / `criticalBps` bands** (**updated 2026-10-27, run A18, AF-269:** since keeper run B14 (`f880b531`) the keeper picks each one-pool quote's second venue itself, so the deploy-day input is the band; a `twapGuard.venues` entry is an optional manual pin that wins; `handoff-check --post-deploy` refuses without the band, `TwapGuardBandError`) | set from the deploy measurements (the keeper's Portal 9 monitor policy, Q-17) | keeper P9 monitor file (`p9MonitorFile`): `twapGuard.venues` (~~EURC's and ARGUS's second venue~~ **corrected 2026-10-26 (run A14, AF-204): the one-pool quotes' second venue, XAUM, ARGUS and GBPA, WETH once admitted; EURC has two pools since run A12**: a v3 pool, or a v4 key) and `twapGuard.band.warnBps`, `band.criticalBps` (0 < warn ≤ critical ≤ 10,000 basis points of the spot) | the keeper refuses to start (`config-invalid:p9MonitorFile`) when a venue is named without a band; with no venue it starts and raises `p9:twap-guard-missing:<quote>` (warn) for each single-source quote | AF-29 |
| 9 | **The five site bearer tokens** | Potato | the site's environment: `PORTAL9_CLAIM_ANOMALIES_TOKEN`, `PORTAL9_CLAIM_OPERATOR_TOKEN`, `PORTAL9_SERVICE_HEALTH_TOKEN`, `PORTAL9_CALLER_KEY_DEBUG_TOKEN`, `PORTAL9_CTO_MONITOR_TOKEN` (distinct secrets, ≥ 32 characters each; run C2 `8fced06c`) | each surface answers 503 while its token is unset or too short, never falling back to another token (unauthenticated service health still answers its status code only); the CTO monitor's token is needed once that monitor is built | AF-97 |

Other inputs stay where they are: the role addresses and wallets of runbook §1 (preflight), the AF-46 runner (M) and
AF-47's files (Andrew).

### 4.9 Independent review fixes (AF-86, 2026-10-17)

| ID | Current → final | Files | Status |
|---|---|---|---|
| AF-86 | **Independent review fixes (2026-10-17).** The independent review of `portal9/audit-final-1` at `2e9e5ad3` (M's brief for run A3): two blockers, five should-fix items and eight nits, all fixed in run A3 (session (al-3)), each with its tests; no `src/` change. The items are the rows AF-86 (1)…(15) below. The keeper and site review fixes are on their own branches, in parallel: keeper run **B4** (`keeper/HANDOFF.md` "Run B4", `portal9/audit-final-1-keeper`) and site run **C3** (`docs/portal9/site/SESSION_LOG_SITE.md` (s9), `portal9/audit-final-1-site`); ~~cited by section, their commits not awaited here~~ **their commits, and run B4's follow-up B5 and run C3's follow-up C4, are the rows AF-86 (K-B4), (K-B5), (S-C3) and (S-C4) below (run A4, read from the branches); the dev team's rulings they carry are §3.2 row 12**. Run A4's own items are (16)…(19). | below | RULED (M, 2026-10-17) → **DONE (this repository: items 1–19; keeper: runs B4, B5; site: runs C3, C4)** |
| AF-86 (1) | **Blocker: the approval's sha256 without "0x".** `remeasure.approve` wrote `sha256` (and `previous.sha256`) as bare hex; forge's `_requireApprovedConfig` reads it with `_hash(json, ".sha256")`, and `vm.parseJson` decodes only a 0x-prefixed hex string as 32 bytes, so stages A and B, canary-trade and canary-claim would all have refused on deploy day → written `"0x" + sha256`; `approval_problems` (the preflight) and `portal9-broadcast`'s `approved_sha256` refuse any other form; `approve-hash` prints the 0x form. Forge test: an approval written by `remeasure.approve` passes `_requireApprovedConfig` (`_approvalPath()`, virtual, so the test points the gate at it); the bare form fails with "config .sha256 is not null or a 32-byte hash". | `tools/deploy-config/remeasure.py`, `tools/portal9-broadcast`, `script/Portal9DeployBase.sol` (`_approvalPath`), `test/deploy/AuditFinalGates.t.sol`, `test/deploy/fixtures/af86-approval/` | **DONE (`3e2f0435`)** |
| AF-86 (2) | **Blocker: solc's macOS path in `tools/portal9-deploy`**, so the `stdjson` job failed on Linux → `PORTAL9_SOLC` if set, else the first existing of `~/.svm/0.8.26/solc-0.8.26` and the macOS svm path; refused unless `solc --version` is `0.8.26+commit.8a97fa7a`. The `stdjson` job's own timeout: `vars.PORTAL9_STDJSON_TIMEOUT_MINUTES`, default 420. | `tools/portal9-deploy`, `.github/workflows/portal9.yml` | **DONE (`e22d05c7`)** |
| AF-86 (3) | **`make mutate-check` failed:** `ra-t5-prewire-run` PR1–PR3 matched no source since `_runPreWire` gained AF-61's vault check → PR1–PR3 re-anchored to the new text; **PR5** deletes the pre-wire run's `_requireVaultDistinct` and **SB2** (`ra-t5-stageb`) stage B's; the gate job runs `make mutate-check` before its build, so a stale list cannot pass unseen. | `tools/mutate/mutants/ra-t5-prewire-run.json`, `ra-t5-stageb.json`, `.github/workflows/portal9.yml` | **DONE (`00c1030d`)** |
| AF-86 (4) | **`canary-trade-usdc` lost its resume point** on a stop waiting for the next block or on a non-`Stopped` error after a send → every stop prints the STOP line and resume point; `usdc_main` says "STOP after N buys"; `Node.send` reads `cast nonce <trader>` before each send and on a failure: a moved nonce says the transaction MAY BE MINED, and a failed swap's resume point is the next canary. | `tools/portal9-broadcast` | **DONE (`45806629`)** |
| AF-86 (5) | **A resumed basket canary minted again** → it reads the trader's basket balance and mints only the shortfall, approving `amountsFor(shortfall, true)`. | `tools/portal9-broadcast` | **DONE (`45806629`)** |
| AF-86 (6) | **`canary-trade-usdc` ran fewer gates than forge's trade path** → before the first send, in Python: the measurement's freshness (AF-11: head − `measuredAtBlock` ≤ `max_measure_age(cfg)`, and `measuredAtBlock` not above the head), the preflight's offline problems (stand-ins, AF-93) and the Safe's `nonce()` 13 (`--safe-nonce`); no forge script against mainnet (forge cannot read Arc USDC). Runbook 12.5's "every gate" now lists them. | `tools/portal9-broadcast`, runbook 12.5, §3.0 | **DONE (`45806629`)** |
| AF-86 (7) | **`verify_batch`'s `NAME_RE` refused a batch rebuilt by runbook §6.3** (" (rebuilt, runbook 6.3)") → that suffix accepted; the batch keeps its kind and the AF-16 checks; runbook §6.3's wording follows. | `tools/deploy-config/verify_batch.py`, runbook §6.3 | **DONE (`40791553`)** |
| AF-86 (8) | **AF-16's effective margin** documented: the generator's `maxSeedQuote` is the seed plus 5%, so the 1.10× bound refuses after about a 4.5% fall in the live seed; the bound unchanged. | register DR-D-39, the AF-16 row | **DONE (`30a62c82`)** |
| AF-86 (9) | **`rpc.env_host_allowed`** requires https unless the host is a loopback IP literal. | `tools/deploy-config/rpc.py` | **DONE (`5eeb970c`)** |
| AF-86 (10) | **The preflight read the default approval whatever `--config` named** → it reads `<config>.approval.json` beside the config (`remeasure.approval_for`), and refuses a production config with none; remeasure's `approve` / `check` default to it. | `tools/deploy-config/preflight.py`, `remeasure.py` | **DONE (`5eeb970c`)** |
| AF-86 (11) | **The unused `--keeper-stopped` flag** (DEPLOY-14, retired by AF-10) → **removed** (the choice: removed, not kept as a no-op); passing it exits 2. | `tools/portal9-broadcast`, runbook §3.0 | **DONE (`45806629`)** |
| AF-86 (12) | **Hardware-wallet prompts without context** → `canary-trade-usdc` prints `<name>: sending <what> to <to>` before each send. | `tools/portal9-broadcast` | **DONE (`45806629`)** |
| AF-86 (13) | **`test_R_ID_3_oneIndependentServiceCannotSignAlone`** also signs a claim with the rotated-out key (beside a current one) and asserts `BadSignature` at its index. | `test/p3/ArgusV6IdentityClaims.t.sol` | **DONE (`ce9e4cd4`)** |
| AF-86 (14) | **The AF-42 comment said 30 targeted functions;** `selectors()` lists 28 → corrected, with the probabilities ((27/28)^450 < 7.9e-8). | `test/fullline/ArgusV6FullLineInvariant.t.sol` | **DONE (`13c8371e`)** |
| AF-86 (15) | **Run A2's leftovers:** `CanaryPortal9.s.sol`'s comments on "the keeper's driver" and `PORTAL9_CANARY_KEEPER_BUY` (the buys are `canary-trade-usdc`'s, AF-18; comments only); DR-OPS-01's heading (option A → three independent services); `DECISIONS_TREE.md` §6's count line (recounted: 28 rows, 18 open; 25 with the register's 7). | `script/CanaryPortal9.s.sol`, register, `DECISIONS_TREE.md` | **DONE (`d085c2a0`)** |
| AF-86 (16) | **`canary-trade-usdc`'s nonce reads** (run A4 item 1): `Node.nonce()` is `cast nonce --block pending <trader>`, read before each send and on any failure (a failed `cast estimate` too), so a send broadcast but not yet mined says MAY BE MINED, never "not sent"; the STOP line names a maybe-mined approval or mint (wait for it, then resume at the same canary); `run_usdc_buys` checks the Safe's `nonce()` (13, or `--safe-nonce`) before every round, not only round 1. Runbook 12.5 follows. | `tools/portal9-broadcast`, runbook 12.5, `tools/deploy-config/test_portal9_broadcast.py` | **DONE (`fa7ec6d5`)** |
| AF-86 (17) | **The preflight reports an approval whose sha256 is not the config's** (run A4 item 2): for a production config `preflight.py` compares the approval's `sha256` with `"0x" + sha256(config)` (`remeasure.approval_sha256`) and reports an offline problem when they differ, null included; `approval_problems` compared only the pinned values. Runbook §3.2 follows. | `tools/deploy-config/preflight.py`, runbook §3.2, `test_remeasure.py` (`ApprovalHash`) | **DONE (`9cba1013`)** |
| AF-86 (18) | **Mutants for `canary-trade-usdc`'s Python gates** (run A4 item 3): new list `deploytools-af86` (AB1…AB11: AF-11's freshness check, the AF-93 stand-in check, the Safe-nonce check before round 1 and every round, the shortfall mint, the pending-nonce read); `deploytools-ra` RA9, RA11, RA12, RC9 and RC10 re-anchored to `verify_batch.py` since AF-16 (`eab9113d`), intent unchanged. Run A4's pymutate: all 16 killed, each alone (session (al-4)). | `tools/mutate/py-mutants/deploytools-af86.json`, `deploytools-ra.json` | **DONE (`30462ab9`)** |
| AF-86 (19) | **The hand-off decisions change log's DR-OPS-01 heading** (run A4 item 4; item 15 fixed the register only): `docs/portal9/handoff/PORTAL9_DECISIONS_CHANGELOG.md` now reads "three independent signing services, 2-of-3", the option-A text struck through. | `docs/portal9/handoff/PORTAL9_DECISIONS_CHANGELOG.md` | **DONE (`a3d62add`)** |
| AF-86 (K-B4) | **Keeper, run B4** (`portal9/audit-final-1-keeper`, `keeper/HANDOFF.md` "Run B4 (2026-10-17)", from `6941a652`): item 1 (AF-26b, blocker) `gk4-fork` gives anvil one bare official endpoint, a failed anvil spawn prints no URL `fc2cdce7`; 2 (AF-25) the cutover preflight needs a plan within 120 s and crank wallets able to send `6ef4bfaf`; 3 (AF-34 (d)) the burst window looks both ways, one critical `p9:identity-burst:<firstTs>` per burst `849dc8d1`; 4 (AF-22) on a reload P9 keeps cranking and `holder-p9-gate-off` alerts every pass (the dev team's ruling, §3.2 row 12) `d668ed73`; 5 (AF-24) the holder and ledger refuse to start without a valid webhook `9829cc02`; 6 (AF-29) the crank builds its webhook first and delivers alerts before rethrowing a startup refusal `a9fcb887`; 7 (AF-26b) `verify-census` reads `KEEPER_RPC_URLS` on the allowlist and records `endpointLabel`, scrubbed `9478f80c`; 8 (AF-26c) `allowedRpcUrls` requires https, http only to a loopback IP literal `7dac1f21`; 9 (AF-28) the two exact-stderr spawns run with `NODE_NO_WARNINGS=1` `12b094e4`; 10 (AF-20) a USD-only basket schedules its next bond check `d4d42133`; 11 (AF-24c, B3 queue #1, #2, #6) `--pre-deploy` accepts a sending host, step 3.5, Restore and README name the right checks `fbb58631`; the record and the `p9:identity-burst` catalogue row `594e6212`. Tests (the keeper's record): `npm test` 701, 700 pass, 1 skipped. | keeper (`keeper/`) | **DONE (`fc2cdce7`, `6ef4bfaf`, `849dc8d1`, `d668ed73`, `9829cc02`, `a9fcb887`, `9478f80c`, `7dac1f21`, `12b094e4`, `d4d42133`, `fbb58631`, `594e6212`)** |
| AF-86 (K-B5) | **Keeper, run B5** (same branch, "Run B5 (2026-10-17)", from `594e6212`; run B4's found list): item 1 (AF-24, B4 #2) compose mounts the webhook file read-only for `keeper-ledger` `0ea6b955`; 2 (AF-24c, B4 #4) the first-host draft runs `handoff-check --pre-deploy` before Portal 9 deploys and `--post-deploy` after `c9ebd4fa`; 3 (AF-25, B4 #1) a tick whose only crank lane is settling the keeper's own P8 send keeps the streak `89b85e20`; 4 (AF-34 (d), B4 #3) a rollback recomputes the `p9:identity-burst` alert naming orphaned claims `48ca3524`; 5 (AF-26b, B4 #5) `verify-census` prints any uncaught error as its scrubbed message only, exit 1 `e7d1eb9c`; 6 (R2-K-14, B4 #7) a failed anvil spawn removes its temporary HOME at once `65c0dfa2`; the record `292a819b`; the follow-up (B5 found #4): `docs/CUTOVER_RUNBOOK.md`'s preflight paragraph names the B4 and B5 rules `c10cc6c6` (the branch head). Tests (the keeper's record): `npm test` 707, 706 pass, 1 skipped. | keeper (`keeper/`) | **DONE (`0ea6b955`, `c9ebd4fa`, `89b85e20`, `48ca3524`, `e7d1eb9c`, `65c0dfa2`, `292a819b`; follow-up `c10cc6c6`)** |
| AF-86 (S-C3) | **Site spec, run C3** (`portal9/audit-final-1-site`, `docs/portal9/site/SESSION_LOG_SITE.md` (s9), from `38f03c10`; spec and appendices only): items 1–2 (AF-39, AF-94) `Swap` in its own query, `Transfer` by launch-token address in chunks of 500 `41296e0c`; 3, 4, 23 (AF-36) the opening-buy quote by `eth_simulateV1`, `minTokensOut` 0 only with no opening buy `8532a261`; 5 (AF-30) USDC keeps PR #144's seed and fee equality at send `f827fd7b`; 6, 21 (AF-34 (b)) the site's server-only copy of the keeper's webhook file `3a01e096`; 7, 8 (AF-34 (a)) `p9:identity:*` severities and run B4's burst alert `040f4e48`; 9, 24 (AF-34 (d)) the severity scale and its webhook mapping (§3.2 row 12) `c07ffc8d`; 10–12 (AF-97) service health's public status code, the CTO operator page's token, token comparison `b2867287`; 17 O18 lists the five tokens `df1e3272`; 13, 26 (AF-95) CSP per request with a fresh nonce, HSTS `184c30bd`; 14, 20 (AF-31) `.portal.address`, the Portal's hash from the chain `47d1b8d0`; 15 (AF-32) the RPC host allowlist `3690ed74`; 18 `46100968`; 16 (Appendix B) `535894c9`; 19 (AF-39) no finalized tag in the indexer `1a0f2ef5`; 22 (AF-35) the order defaults and `Basket.amountsFor(amount, true)` `2b911cd7`; 25 M's rulings of 2026-10-17 cited `01cf8a02`; 27 (AF-62, AF-63) `Portal.isPortal9Launch(token)` `3f86a0f4`; the record and §8 link check `fd6a8730`. | site spec (`docs/portal9/site/`) | **DONE (`41296e0c` … `fd6a8730`, 18 commits)** |
| AF-86 (S-C4) | **Site spec, run C4** (same branch, (s10), from `fd6a8730`): the burst alert cited at keeper `849dc8d1`; AF-86 cited to this section; every high anomaly, `cold-key-claim` included, pages as critical (§3.2 row 12) `020b0a25`; the follow-up ((s11)): `fresh-recipient-burst` is the keeper's rule since `849dc8d1`, any 3,600 s window looked for both ways (§3.2 row 12) `6750c798` (the branch head). | site spec (`docs/portal9/site/`) | **DONE (`020b0a25`; follow-up `6750c798`)** |

### 4.10 Audit round 3 (R3)

**Source: `R3`**, Andrew's heavy pass, round 3 (2026-10-17 / 18), and M's rulings recorded on it: J10 and J11
(2026-10-17); the takeover fee, the dust sells and the Zap legs (2026-10-18); dRPC retired (2026-10-16). **M confirmed
on 2026-10-19: take every R3 recommendation.** `R3`'s page is not in this repository; the rows cite its items as run
A5's brief does. **The no-`src/` rule (§0 rule 1) ends for AF-100…AF-103 only** (M, 2026-10-19), **and for AF-120**
(run A5b, the dev team's fix of run A5's finding 1, 2026-10-19; M may veto), **and for AF-121 and AF-122** (run A5c,
M's ruling on run A5b's finding 1, 2026-10-19); every other standing
rule holds, and the audit tag `portal9-audit-2026-10-14` stops matching the line from AF-100's commit on (a new tag
is run A6's). The dev team's ruling on AF-100's latch (2026-10-19): it follows R-HOOK-7 as written.

| ID | Current → final | Files | Source | Status |
|---|---|---|---|---|
| AF-100 | **J10 (DL25): the opening buy may cross the bond.** `_buys` (§5 step 12) reverted `BundleCrossedTheBond` when the pool tick after the opening buy was at or past the bond → **the check and its `getSlot0` read are deleted**; `Slippage` (`minTokensOut`) stays, and so does the OPENING class (taxed, surcharge-exempt). The error leaves the interface; the Portal's refusal-order header says so. **The latch, measured** (R-HOOK-7 as written, the dev team 2026-10-19): the launch never latches (seed and opening buy are not public-class); a public swap later in the launch block does not either (the latch compares the block-opening tick, and the launch block opened at the start tick); the first public-class swap of the next block latches, at that block's opening tick (past the bond), on a priced quote (the shared bond price read) and on USDC. Spec: R-POR-5's first sentence and AR-3 struck. | `src/ArgusV6Portal.sol`, `src/interfaces/IArgusV6Portal.sol`, `test/p1d/ArgusV6Portal.t.sol` (`test_R_POR_5_R_MCAP_6_openingBuyMayCrossTheBond`, `test_J10_openingBuyPastTheBondLatchesOnTheNextBlocksFirstPublicSwap`, `test_R_POR_5_devLockOpeningBuyPastTheBond`), mutant P21 retired | `R3` J10; M 2026-10-17 | RULED → **DONE (`c3981e95` (`src`, tests); spec `f906ad04`; register DR-C-101 `479635e7`)** |
| AF-101 | **J11 (DL26): a contract launcher names its creator of record.** `launch` made `msg.sender` the creator of record and the key of the predicted token, escrow, locker and hook, whoever it was → **a contract launcher** (`msg.sender.code.length != 0 \|\| msg.sender != tx.origin`, so a constructor-time call counts) **of a WALLET launch names `payout.wallet`** (`PayoutConfig.wallet`, the creator-fee recipient R3 calls `payoutAddress`): a zero wallet, and a SPLIT (no single wallet), revert `ContractLauncherWithoutWallet()` before anything moves; the wallet becomes the creator of record ~~and the key of `_predict` (`predictToken`, `predictEscrow`, `predictLocker`, the hook's init code)~~. **Two roles since AF-120 (run A5b):** the **creator of record** (`CreatorRegistry.bind`, `Launched.creator`, every creator-keyed read) is the wallet; the **address key** (`_predict`, the factories' deploy and predict calls, the hook's init code) stays the launcher, `msg.sender`. **IDENTITY launches (the directed-launch rule) keep the launcher** (M, 2026-10-19: no claim path there). The payer stays `msg.sender`; EOA launchers and `launchWithPermit` (the signer) are unchanged. ~~The off-chain predictor `tools/mine-hook-salt` resolves the creator by the same rule (`--launcher`, `--contract-launcher`, `--payout-mode`, `--payout-wallet`).~~ (AF-120: it takes `--launcher`, the address key.) The canaries are unchanged: the Safe is a contract launcher whose payout wallet is the Safe. Spec: R-CR-1b, R-POR-2. | `src/ArgusV6Portal.sol`, `src/interfaces/IArgusV6Portal.sol`, `test/integration/ArgusV6Integration.t.sol` (`AF101…`, four tests), `test/p1d/ArgusV6PortalWiring.t.sol` (EOA pranks), `tools/mine-hook-salt`, `tools/deploy-config/test_mine_hook_salt.py`, mutants P21b…P21e | `R3` J11; M 2026-10-17; M 2026-10-19 (SPLIT and IDENTITY) | RULED → **DONE (`be84bdbb` (`src`, tests, `tools/mine-hook-salt`); spec `f906ad04`; register DR-C-102 `479635e7`)** |
| AF-102 | **The takeover fee on a rejection.** `_refund` credited the deposit and the fee for every outcome → **REJECTED (`reject`, `rejectAll`): the deposit to the applicant, the fee to the router (`routerFeesOwed`, paid by `withdrawRouterFees`)**; EXPIRED and CANCELLED: both to the applicant, as before; `approve` unchanged (5% burnt, 5% returned, the fee to the router). The header and interface comments follow. Spec: R-CTO-5 ("the deposit, plus the fee unless the application was rejected"); §15 "Contest griefing": a griefer now pays 250 USDC per round. | `src/ArgusV6TakeoverDesk.sol`, `src/interfaces/IArgusV6TakeoverDesk.sol`, `test/p2b/ArgusV6TakeoverDesk.t.sol`, `ArgusV6TakeoverDeskIntegration.t.sol`, `ArgusV6TakeoverDeskInvariant.t.sol` (`invariant_R_CTO_5_routerOwedApprovedAndRejectedFees`), `test/integration/ArgusV6Integration.t.sol`, `test/fullline/FullLineInvariantHandler.sol`; mutants D6 (re-anchored), D6b, D6c | `R3`; M 2026-10-18 | RULED → **DONE (`d30d1d1e`; spec `f906ad04`; register DR-C-103 `479635e7`)** |
| AF-103 | **Zap amounts above int256's maximum** (`R3` cosmetic, `src/ArgusV6Zap.sol:181`): `_swapLaunch` reverted `ZeroAmount()` → **`SafeCastOverflowedUintToInt(amount)`** (the checked cast, as the Portal's D1 I8b), the signed amount carried into the callback. The header's "a bad pool can only fail a leg's `minOut`" → a whitelisted pool is paid whatever its callback asks, so it can take up to the call's slack. | `src/ArgusV6Zap.sol`, `test/p2b/ArgusV6Zap.t.sol` (`test_AF103_launchLegAboveInt256MaxIsSafeCastError`), mutant Z-AF103 | `R3`; M 2026-10-18 | RULED → **DONE (`bf45a47a`; register DR-C-105 `479635e7`)** |
| AF-104 | **Dust sells in second 0** (`ArgusV6FeeMath.sol:39` with `ArgusV6TaxHook.sol:607-611`): the tax on a sell's quote output rounds up and the surcharge rounds down, so a sell whose gross is under 100 base units can pay more than R-HOOK-5's 9,900 bps, up to all of it, never more; a sell whose rounded-up tax would take its whole gross reverts → **an accepted risk, no code change**, recorded in R-HOOK-5 and shown by a test. | spec R-HOOK-5, `test/p1d/ArgusV6Portal.t.sol` (`test_R_HOOK_5_dustSellInSecondZero`) | `R3`; M 2026-10-18 | RULED → **DONE (`b3982be3` (the test); spec R-HOOK-5 `f906ad04`; register DR-C-104 `479635e7`)** |
| AF-105 | **The Zap whitelist policy.** The runbook named no rule for the pools the Safe whitelists → **standard Uniswap v3 and Aero Lite pools only** (each confirmed against its factory), because a whitelisted pool can take up to the call's slack (AF-103). | runbook, register | `R3`; M 2026-10-18 | RULED → **DONE (`29089c6a` (runbook); spec §7 `f906ad04`; register DR-C-105 `479635e7`)** |
| AF-106 | **C21's wording.** AF-75 and DR-OPS-13 called C21 "the round-1 item" → **C21 is item 21 of the spec v2.8 review (2026-10-02), "Verification: the requirements are not written", closed 2026-10-08 with the Etherscan handover ruling.** | this file (AF-75, §3.1 note), register DR-OPS-13 | `R3` | RULED → **DONE (`546ff088`)** |
| AF-107 | **dRPC retired** (M, 2026-10-16): `rpc.drpc.mainnet.arc.io` was an official endpoint → **removed** from `tools/deploy-config/rpc.py`'s allowlist (the allowlist is `rpc.mainnet.arc.io` plus the pinned `rpc.paidNodeHosts`), both deploy configs' `rpc.endpoints`, the replay tools' fallbacks, the runbook, the tool READMEs; the second RPC for the event scans is the paid node; spec v2.31 I9a (`:653`, `:2764`) kept as struck history in v2.32; register DR-D-11, DR-S-02 and §0.21 item 2c's record. | `tools/deploy-config/rpc.py`, `measure.py`, `README.md`, tests (`test_rpc.py` `test_AF_107_drpc_is_retired`, `test_preflight.py`, `test_remeasure.py`, `test_eventscan.py`), `tools/p4b-crank-replay`, `tools/p8diff`, `tools/portal9-eventscan`, both deploy configs, runbook §1 row 8 | M 2026-10-16; `R3` | RULED → **DONE (`d82c841c`, `52a045c9` (`foundry.toml`'s comment); spec `f906ad04`; register DR-OPS-41, DR-D-11, DR-S-02 `479635e7`)** |
| AF-108 | **The `stdjson` job could not pass on GitHub**: `make stdjson-bundle` runs `tools/portal9-deploy` on the production config, which refuses without `AUDIT` (PH-2) → **the step exports `AUDIT: ${{ github.sha }}`**, the dispatched commit's full hash. | `.github/workflows/portal9.yml`, `tools/deploy-config/test_stdjson.py` (`AF108WorkflowExportsAudit`) | `R3` | RULED → **DONE (`13155653`)** |
| AF-109 | **A deploy-day mainnet dry run for `canary-trade-usdc`.** `--simulate` printed the plan → **every read of a round on the real node, nothing sent**: the price and the buy, the balances, a `cast estimate` of every approval, each basket's mint as an `eth_call` under the trader's overridden constituent allowances (slot probed; `SKIPPED` when not a plain mapping), and the fill read under the trader's overridden Permit2 allowance (slot-1 mapping). Runbook 12.5. | `tools/portal9-broadcast`, `tools/deploy-config/test_portal9_broadcast.py` (`AF_109`), runbook 12.5 | `R3` | RULED → **DONE (`2de0473c`, `be43191b` (pymutate AB9 re-anchored); first real use on deploy day (no `ARC_RPC_URL` in run A5))**. **Run A15 (2026-10-26):** the dry run read all three USDC-moving canaries on an Arc Foundry fork (the live price, the buy, each basket's mint as an overridden `eth_call`, each approval's estimate, the exact fill and the minimum out; nothing sent), then the real buys followed: runbook §9 (A15), AF-245 |
| AF-110 | **The freshness extension after bundle 1**: a full re-measure after bundle 1 moves values the chain already holds, and the checker (`CheckPortal9`: `minCrankRaw`, each pool's `twapWindow` and `minLiquidity`) then refuses → **an extension mode**: `remeasure.py extend` (refused while the Safe's `nonce()` is 0) moves only `measuredAtBlock`, byte for byte; `approve --extension` records M's approval of the new hash only if every pinned value is exactly the previous approval's; the preflight refuses an extension approval whose values moved. Runbook §3.2. The rehearsal-fork test runs only with `ARC_RPC_URL`. | `tools/deploy-config/remeasure.py`, `test_remeasure.py` (`AF110ExtensionAfterBundle1`, `AF110RehearsalFork`), runbook §3.2, register DR-D-48 | `R3` | RULED → **DONE (`250cf1fb`; register DR-D-48 `479635e7`; the rehearsal-fork test not run (no `ARC_RPC_URL`): Andrew's round 4)** **→ the rehearsal-fork test run by run A6 with `ARC_RPC_URL` (official host): `AF110RehearsalFork.test_extension_on_the_rehearsal_fork` **passes** (2 / 2; a first attempt skipped, "anvil did not start": the endpoint answered `-32603 internal error` to one of anvil's ten genesis account reads)** |
| AF-111 | **Runbook §6.3's recovery script** wrote any integer → **asserts `0 < NEW_MAX < 2**256` (and `NEW_MAX + openingBuyQuote`), each `NEW_NEEDS` amount the same, and `NEW_DEADLINE` in the future**; nothing is written on a refusal. | runbook §6.3, `tools/deploy-config/test_runbook.py` (`test_AF_111_…`) | `R3` | RULED → **DONE (`686712d9`)** |
| AF-112 | **Everything derived from the build** (the bytecode changed: AF-100…AF-103): the predicted-addresses files, the rehearsal anvil config, the committed canary bundles, the code hashes the checker pins, and the deploy-scripts report's figures, regenerated; `forge build --sizes` with the margins. | `docs/portal9/deploy/*.anvil.*`, `PORTAL9_DEPLOY_SCRIPTS_REPORT.md` | from AF-100…AF-103 | RULED → **DONE in part (`6c748904`)**: the sizes and margins and the predictions recomputed from the build (deploy-scripts report §10); **the committed rehearsal set (`.anvil` predictions, bundles, canary bundles, anchors, log) is not regenerated**: its canary bundles need a fork (no `ARC_RPC_URL`), and a partial regeneration fails `verify_batch`; the next full rehearsal regenerates it (round 4 / run A6). The checker pins no code hash in a file (DEPLOY-16 builds the vault's at run time). **→ DONE (run A6, `3135b845`):** a full `tools/portal9-rehearsal --fresh all` of `45f3f996`'s build on a fresh Arc fork at 23,926,200, the keeper's driver at `e84f5648` (every step passed; runbook §9 (A6)); committed: the `.anvil` predictions (equal to report §12), bundles 1–2, the eleven canary bundles and sidecars, both SafeTx anchor sheets (each anchor equals the digest the Safe executed), the keeper fixture, the log section and `launch_verify.py`'s fixture (AF-124) |
| AF-113…AF-116 | **Keeper, run B6** (`portal9/audit-final-1-keeper`, R3's keeper items): AF-113 (R3 High) both images ship `scripts/rpc-env.ts` `9179ac26`; AF-114 dRPC retired in the keeper `4ba6bf3a` (follow-up `96527d89`); AF-115 before cutover `7bf1c8cb`; AF-116 endpoints deduplicated, strict `KEEPER_RPC_CAPS`, and the rest `c9b7fd7f` (read from the branch at `c9b7fd7f` by run A5). **Run A6's reconcile** (read from the branch at its head `e84f5648`, every commit confirmed an ancestor): run B6's record `765185f3` (`keeper/HANDOFF.md` "Run B6 (2026-10-19)"; `npm test` 728, 727 pass, 1 skipped; the image test not run in Docker). **Run B7** (`keeper/HANDOFF.md` "Run B7 (2026-10-19)", from `765185f3`; the keeper synced to this branch's `45f3f996`): item 1 `abi/p9` re-vendored at `45f3f996` (`vendor-p9.ts` takes the commit as a required argument; `PINS.json` still 486 pins: `Launched` `0xbeab4017…` removed, `0x9ad211c1…` added) `d0c40dff`; 2a (AF-121) `decodeLaunch` strict 20-word decode with `launcher` `3575536b`; 2b (J11, AF-101, AF-120) `rehearse-p9.ts` `checkLaunchedBy`: every canary's `Launched.launcher` is the Safe `3676926f`; 2c (J10, AF-100) no keeper check assumes the bond from the tick `8a17c08e`; 2d (AF-101) `ContractLauncherWithoutWallet()` decoded `3e802f65`; 2e (AF-102) a rejection's fee goes to the router's withdrawal `12285ce3`; 3 #2 (B6 #2) migration 021, an older crank receipt never shortens a hold `891f3809`; 3 #3 (B6 #3) alert payloads scrubbed before they are stored `ffbfa863`; the record `e84f5648` (the branch head). Tests (the keeper's record, at `ffbfa863`): `npm test` 736, 735 pass, 0 fail, 1 skipped; run A6's re-run at `e84f5648`: §6. Run B7's found-not-fixed items are rows AF-127…AF-131 | keeper | `R3` | **DONE (run B6: `9179ac26`, `4ba6bf3a`, `96527d89`, `7bf1c8cb`, `c9b7fd7f`, record `765185f3`; run B7: `d0c40dff`, `3575536b`, `3676926f`, `8a17c08e`, `3e802f65`, `12285ce3`, `891f3809`, `ffbfa863`, record `e84f5648`; all on `portal9/audit-final-1-keeper`)** |
| AF-117…AF-119 | **Site spec, run C5** (`portal9/audit-final-1-site`): AF-117 the spec source bound to v2.32 `12806445`; AF-118 dRPC retired `9898cdc3`; AF-119 (a) J10 `c53c4de6`, (b) J11 `5c3ca55b`, (c) the takeover fee `541ad089`; the record `22c02650` (read from the branch at `22c02650` by run A5). Run C6 takes A5's names: the field `payout.wallet`, the error `ContractLauncherWithoutWallet()`, a contract launcher's SPLIT refused and its IDENTITY launch unchanged. **Run A6's reconcile** (read from the branch at its head `8d47e8f3`, every commit confirmed an ancestor): **run C6** (site spec §6.7, `SESSION_LOG_SITE.md` (s13), from `22c02650`; the site spec synced to this branch's `45f3f996`): item 1 selectors and topics recomputed from the build (`Launched` `0x9ad211c1…210c73`, `ContractLauncherWithoutWallet()` `0x2be2bdbd`, `BundleCrossedTheBond` removed) `7b4b7ff3`; 2 J10's latch (never inside the launch block) `d512b766`; 3 every prediction on the address key (AF-120) `6bd0be01`; 4 "Launched by" is `Launched.launcher` (AF-121) `63a98a72`; 5 each send simulated through its own entry point `14ad86d0`; 6 the takeover fee on a rejection (AF-102) `79df35c1`; 7 the spec bound to `ARGUS_PORTAL9_PRD_FINAL_v2.32_2026-10-19.md` `a1889bbc`; 8 §5 against the deploy-scripts report §12 `91634b36`; 9 the branch-wide grep `9bc748db`; the record `8d47e8f3` (the branch head). Run C6's found-not-fixed "the vendored keeper ABIs at `e8faa2af` predate AF-121" is **closed by run B7** (`d0c40dff`: the keeper's ABIs are vendored at `45f3f996`). Its other residuals, and the copy approvals, are rows AF-132…AF-135 | site spec | `R3` | **DONE (run C5: `12806445`, `9898cdc3`, `c53c4de6`, `5c3ca55b`, `541ad089`, record `22c02650`; run C6: `7b4b7ff3`, `d512b766`, `6bd0be01`, `63a98a72`, `14ad86d0`, `79df35c1`, `a1889bbc`, `91634b36`, `9bc748db`, record `8d47e8f3`; all on `portal9/audit-final-1-site`)**. **Run A8 (AF-118 / DR-S-02):** site run C7 (`a55e0c02`, AF-158) corrected the DR-S-02 second endpoint: with the paid node as the index primary it is **`rpc.mainnet.arc.io`** (the allowlisted endpoint the primary is not; #144 refuses one equal to the primary), not "the paid node" as run C5 (s12) had it; register DR-S-02 (am-6) |
| AF-120 | **J11 address key: the caller, not the payout wallet (A5 finding 1).** Since AF-101 a contract launcher's CREATE2 addresses (token, escrow, locker, and the hook through `hookInitCodeHash`) were keyed on `payout.wallet`, so anyone could `launch` from a contract naming a victim's wallet (an EOA's too), with the victim's salts, name and symbol, take the victim's announced addresses with its own taxes, snipe list and opening buy, and make the victim's launch revert `TokenSaltUsed` → **the two roles AF-101 merged are separate**: the **address key** (`Ctx.launcher`: `_predict`, the factories' deploy and predict calls, the hook's init code) is always the caller of `launch`, or the signer on `launchWithPermit`; the **creator of record** (`Ctx.creator`: `CreatorRegistry.bind`, `Launched.creator`, every creator-keyed read) stays as J11 ruled. `ContractLauncherWithoutWallet()` and IDENTITY unchanged; EOA and permit addresses unchanged (key = creator for them). The views and the factories name their first argument `launcher` (NatSpec: the address key); `tools/mine-hook-salt --launcher` (`--creator` its old name; AF-101's `--contract-launcher`, `--payout-mode`, `--payout-wallet` refused). Mutant P21f (the wallet key again): **KILLED** by hand in a scratch copy (5 of the 8 AF-101 / AF-120 tests fail; the runner refuses the portal list without `ARC_RPC_URL`). Spec: R-CR-1b, R-POR-10, §5 steps 4, 5, 9. | `src/ArgusV6Portal.sol`, `src/factories/ArgusV6{Token,Parts}Factory.sol`, `src/interfaces/IArgusV6{Portal,Factories}.sol`, `test/integration/ArgusV6Integration.t.sol` (`AF120…`, four tests; two AF-101 tests mine for the launcher), `script/{MineHookSalt.s,HookSaltMiner,CanaryPortal9.s}.sol`, `tools/mine-hook-salt`, `tools/deploy-config/test_mine_hook_salt.py`, mutant P21f; the deploy-scripts report §11 | run A5 finding 1; the dev team 2026-10-19 (M may veto) | **DONE (`6e6ce852` (`src`, tests, tools, mutant), `80d3c884` (the types comments reverted); spec `742bd557`; register DR-C-102 `7085e7c4`; hand-off `c6459ef5`; report §11 `09481f84`)**. **Synced (run A6's reconcile):** keeper run B7, no keeper prediction to re-key (it calls none of the renamed views; ABIs vendored at `45f3f996`, `d0c40dff`); site run C6, every prediction on the address key `6bd0be01` (PR #144's miner still says `creator`: AF-133) |
| AF-121 | **`Launched` names the launcher (A5b finding 1).** Since AF-120 a contract launcher's creator of record is its `payout.wallet`, any address it names, while the address key is the caller; so anyone can launch from its own contract naming a victim (or a famous address) as creator of record, and `Launched.creator` and the registry then name the victim; no event said who launched → **`Launched` ends with `address launcher`** (`Ctx.launcher`: `msg.sender` on `launch`, the signer on `launchWithPermit`), emitted by `ArgusV6LaunchMath.emitLaunched`. Unindexed: `token`, `creator`, `quote` hold the three indexed slots; every earlier field keeps its order and data offset (20 data words). New topic0 `0x9ad211c1348d630e40d203775284d9a4f7fb8a8fd5afc7395c3525bbcd210c73` (was `0xbeab4017…dc24a4c`). Off chain: `tools/portal9-eventscan` records `launcher` and, at `--stage final`, reports a launch naming the Safe as creator that the Safe did not launch; `launch_verify.py` decodes it; `portal9-deploy`'s launch index carries it; the keeper and site syncs take the signature from the deploy-scripts report §12. Mutant P21g (the creator in `launcher`'s place): **KILLED** by hand in a scratch copy (2 of 7: the contract WALLET and impersonation tests). Spec: R-POR-9, R-CR-1b, §5 step 13. | `src/interfaces/IArgusV6Portal.sol`, `src/libraries/ArgusV6LaunchMath.sol`, `src/ArgusV6Portal.sol`, `test/integration/ArgusV6Integration.t.sol` (`AF121…`, five tests), `test/p1d/ArgusV6Portal.t.sol`, `test/p1d/ArgusV6PortalPermit.t.sol`, `tools/portal9-eventscan`, `tools/deploy-config/{launch_verify,test_launch_verify}.py`, `tools/portal9-deploy`, mutant P21g; the deploy-scripts report §12 | run A5b finding 1; M 2026-10-19 | **DONE (`b9c0bb52` (`src`, tests, mutant), `24f0c12d` (tools); spec `64008ba9`; register DR-C-106 `b85d16b2`; hand-off `f4fb6c38`; report §12 `aefed700`)**. **Synced (run A6's reconcile):** keeper run B7, the strict 20-word decoder `3575536b` and `checkLaunchedBy` `3676926f`; site run C6, topic0 `7b4b7ff3` and "Launched by" `63a98a72`. Run A6's rehearsal: §6 and AF-112 |
| AF-122 | **`ArgusV6Types.sol`'s stale comments.** `LaunchParams.tokenSalt` said `keccak(portal, creator, tokenSalt)` and `PermitData.signer` "the creator of record" after AF-120 made the launcher the key; run A5b held the edit back (`80d3c884`) because with `bytecode_hash = "ipfs"` it moves every importing contract → applied: `keccak(portal, launcher, tokenSalt)`, the signer the creator of record and the address key. Comments only; it moves every predicted address but the VestingVault's (the deploy-scripts report §12). | `src/types/ArgusV6Types.sol` | M 2026-10-19 (run A5c brief) | **DONE (`8edc146f`; report §12 `aefed700`)**. **Synced (run A6's reconcile):** site run C6, §5 checked against report §12, every prediction moved but the VestingVault's `91634b36`; nothing in the keeper keys on an address |


### 4.11 Run A6: the final statuses and the residuals (2026-10-19)

**Run A6** (`portal9/audit-final-1`, session (am-3)) closes this file. The keeper and site rows were read from their
branches at their heads, keeper `portal9/audit-final-1-keeper` **`e84f5648`** (run B7) and site
`portal9/audit-final-1-site` **`8d47e8f3`** (run C6); every commit the rows cite was confirmed an ancestor of its
branch's head (`git merge-base --is-ancestor`), none missing. The audit tag of this state is
**`portal9-audit-2026-10-19`** (~~local, not pushed~~; re-made on run A6b's tip after the AF-136 fix); it supersedes `portal9-audit-2026-10-14` (`e1fac943`, not moved).
**Corrected 2026-10-21 (run A9):** `portal9-audit-2026-10-19` is on `origin` (tag object `15dc369a` → `3fe7f7b7`, pushed 2026-10-20; `git ls-remote --tags origin "portal9-audit-*"`), not moved; "local, not pushed" was true at run A6b and stale from 2026-10-20 (run A7's records repeated it).
`contracts-portal9/src/` is byte-identical to `45f3f996` (`git diff 45f3f996 HEAD -- contracts-portal9/src` is empty),
so the predicted addresses of the deploy-scripts report §12 stand.

**Every row's final status** (AF-01…AF-122: 101 rows; AF-86's 23 sub-rows count as AF-86; AF-113…AF-116 and
AF-117…AF-119 count as 4 and 3; the unused numbers AF-05…AF-09, AF-19, AF-50…AF-59, AF-64…AF-69, AF-87…AF-89 and
AF-99 were never assigned):

| Final status | Rows | Count |
|---|---|---|
| **DONE** | AF-02, AF-03, AF-04, AF-10…AF-18, AF-20…AF-27 (with AF-24b, AF-24c, AF-26b, AF-26c), AF-28b, AF-29…AF-44, AF-49, AF-60…AF-63, AF-70…AF-75, AF-77…AF-86, AF-90, AF-91, AF-93…AF-95, AF-97, AF-98, AF-100…AF-122 | 92 |
| **CLOSED** (no change needed) | AF-45 (cold gas matches); AF-76 and AF-92 (already at HEAD) | 3 |
| **DONE in part** (the rest INPUT) | AF-01, AF-28, AF-46 | 3 |
| **INPUT** | AF-47, AF-96 | 2 |
| **WAITING** | AF-48 | 1 |

The DONE rows with a deploy input (§4.8: AF-29's venues and bands, AF-31's code hash, AF-97's tokens) or a first real
use on deploy day (AF-12's dry run on a fork, AF-18 and AF-109 against the real node) stay DONE; their inputs are in
§4.8.

**Every row that is not DONE, CLOSED, RULED or CONFIRMED**, with its owner (the new rows below are listed in their
table):

| Row | Status | Owner | Reason |
|---|---|---|---|
| AF-01 | DONE in part · INPUT | Potato | The three independent signing services' addresses (`line.identitySigners.signers`, `identityColdSigner`), added last; the preflight refuses until they are filled (§4.8 #1) |
| AF-28 | DONE in part · INPUT | M | One green hosted run of the keeper suite: hosted CI is blocked (billing) and waits on AF-46's runner; local runs are green (run A6: §6; run A8: keeper `09850bac`, 745 tests, §6). Since keeper run B8 (`33054a3e`, AF-152) the keeper workflow also runs on pull requests into `portal9/**` |
| AF-46 | DONE in part · INPUT | M | The runner for the hosted contract jobs (a spend: self-hosted, or hosted with at least 64 GB) |
| AF-47 | INPUT | Andrew | `R2`'s eight review tests, the evidence files R2-1…R2-6, the run logs and the Slither report |
| AF-48 | WAITING | M (manages the external audit) | The external audit verifies or reopens the 64 round-2 and re-audit findings, reviews `618640bb` and the round-3 `src/` changes (AF-100…AF-103, AF-120…AF-122) |
| AF-96 | INPUT | Potato | Who holds the Portal 1–7 treasury key and each Portal 8 Safe owner key (§4.8 #2) |
| AF-123, AF-125…AF-135 | OPEN or WAITING | below | The residuals of runs A5c, B7, C6 and A6 (AF-124 and AF-137 are DONE in run A6, AF-136 in run A6b; AF-123 DONE in part in run A7, its full run WAITING; **AF-129 DONE by keeper run B8, reconciled in run A8**). Run A8's list of every row not final, with the B8 residuals AF-160…AF-164: §4.13; **run A9's (21 rows; AF-160, AF-162, AF-164 DONE by keeper run B9, the B9 residuals AF-169…AF-172) and the counts after it: §4.14** |

**The residuals (new rows).** From the last three runs' found-not-fixed lists (contracts run A5c, session (am-2);
keeper run B7, `keeper/HANDOFF.md` "Run B7", "Found, not fixed"; site run C6, `SESSION_LOG_SITE.md` (s13), site spec
§6.7, §7 X19) and run A6's own. **OPEN** needs its owner's decision or action; **WAITING** waits on a named later pass.
No row needs a `src/` change.

| ID | Residual | Source | Status | Owner |
|---|---|---|---|---|
| AF-123 | **The mutation runner cannot skip a list's fork suites**, so the portal list (P21b…P21g) cannot run without `ARC_RPC_URL`; P21f and P21g were each killed by hand in a scratch copy (AF-120, AF-121). Round 4: run the portal list through the runner with `ARC_RPC_URL` on a machine with the memory for it, or M adds a skip-fork option. **Run A7 (session (am-5)) added the skip-fork option (AF-143, `cca71b78`):** `mutate.py --no-fork` runs a list against its non-fork suites only, without `ARC_RPC_URL`, names every skipped suite, and calls a mutant that only the skipped suites could kill UNDECIDED, never SURVIVED. **P21f and P21g are KILLED through the runner** that way with no `ARC_RPC_URL` (portal list, `test/p1d/fork/ArgusV6P1dFork.t.sol` skipped; 7 and 2 failing tests) | run A5c (am-2) found #5; run A5b found #3 | WAITING → **DONE in part (`cca71b78`)**: the skip-fork option and the two kills by the runner. WAITING: the full portal list (P21b…P21g) with `ARC_RPC_URL`, fork suite included. **Run A15 (2026-10-26):** Andrew's round-6 report (§4.19, AF-209) names 12 fuzzing campaigns, Halmos, Slither and the gas and economic suites, but **does not mention the fork-backed mutation run** (the portal list through the runner with `ARC_RPC_URL`), so the WAITING part stands | Andrew's round 4 (the full run) · still waiting after round 6 |
| AF-124 | **`launch_verify.py`'s fixture waits for a rehearsal** (reshaped twice: `_four_lane`, `_with_launcher`). **Run A6 regenerated it** from the rehearsal's USDC canary (20-word `Launched` with `launcher`, block 23,926,996) and removed both reshaping helpers: `test_launch_verify` 23 / 23 | run A5c (am-2) found #3 | WAITING → **DONE (`3135b845`)** | Andrew's round 4 → done by run A6 |
| AF-125 | **Any edit to a shared source moves the predicted addresses**, a comment included (`bytecode_hash = "ipfs"`: AF-122's comment moved 17 of 18), so every prediction, bundle, anchor sheet and the `.anvil` rehearsal set would regenerate. **The `src/` freeze holds until the deploy**: any later `src/` edit needs M's ruling, a row here, and a re-run of run A6's regeneration | run A5c (am-2) found #7; run A5b found #5 | OPEN (a standing rule until deploy) | M |
| AF-126 | **`tools/portal9-deploy predict` needs a filled config** (`addresses.safe`, `addresses.safeCreationTx`; forge reads only under `docs/portal9`): the production predictions exist only once the Safe is created (§4.8 #3); run A5c's report §12 used a filled copy of the anvil config, deleted after | run A5c (am-2) Predictions | OPEN | Potato (the Safe, §4.8 #3) |
| AF-127 | **The keeper's P9 launch table stores neither the creator nor the launcher**: `p9_launches` is filled from the Portal's `launches(token)` record, which carries neither; both are only in the decoded event, the soak's `LaunchInfo` and the rehearsal report. Storing them needs a `Launched` log scan in discovery, with reorg handling | keeper run B7 found #1 | OPEN | M |
| AF-128 | **The bond-refresh duty skips an unbonded launch past the band**: `BOND_NEAR_TICKS` is symmetric, so a launch whose reference tick is past the bond by more than the band is not refreshed; J10 makes that state reachable in the launch block. The duty ships **OFF** (D-1), so this matters only if it is turned on | keeper run B7 found #3 | OPEN (only if the refresh is switched on) | M |
| AF-129 | **An unregistered URL can still reach a log line**: `ffbfa863` reduces URLs in alert payloads only; log lines keep the logger's rules, so an unregistered URL with a key in its path can be logged. Alert rows stored before `ffbfa863` are not rewritten. **Keeper run B8 fixed it (`ba59bd2c`, AF-147):** the logger reduces every URL in a log line (message and every field, any depth) to scheme and host (`safeUrl`), registered or not, after its three existing rules; `withoutUrls` moved to `core/log`, so log lines and stored alert payloads follow one rule; a `file:` URL (a stack frame's path: no host, no key) is kept in both (AF-161). No migration: alert rows from before `ffbfa863` exist only in test and rehearsal stores (the keeper was never deployed) | keeper run B7 found #5 | OPEN → **DONE (`ba59bd2c`, `portal9/audit-final-1-keeper`)** | M → done by keeper run B8 |
| AF-130 | **The keeper's Docker image test was not run**: `keeper/deploy/image-test.sh` (both Dockerfiles, `deploy/image-check.mts`) needs a Docker daemon, which this Mac lacks (runs B to B7); the same check ran in `npm test` on staged trees. **Run B8 adds to it (B8 found #2):** its compose change (`6d85b79d`, AF-149: `keeper-crank` and `keeper-holder` get only their own `secrets/crank` or `secrets/holder`, an empty tmpfs over `/config/secrets` inside a read-only bind mount) is **untested under Docker too**: checked by the compose test only, `docker compose config` not rendered, `deploy/image-test.sh` not run (no Docker daemon). A compose host would move its keystores into `secrets/crank/` and `secrets/holder/` and update `keeper.env`'s paths (none exists: the keeper was never deployed) | keeper runs B6, B7, B8 | WAITING. **Run A15 (2026-10-26):** Andrew's round 6 ran the keeper "an hour inside the Docker image" **at `e84f5648`** (run B7's head), which predates B8's compose-secrets change (`6d85b79d`): it proves the image, not the compose layout. Keeper run B13 (`bbade053`, 2026-10-26) could not run Docker either (the daemon not running on that Mac; its found #11), so **the compose part stays open**; the image part is covered by round 6 at `e84f5648` for the Dockerfiles as they were then | Andrew's round 4 (or the CI `image` job once hosted CI runs, AF-28); the compose layout under Docker still untested |
| AF-131 | **An older EXECUTED crank receipt is ignored too**, beyond the ask (B6 #2 was the skip-reason receipt): it is older evidence than a hold decided from fresher views; a same-block receipt still applies. Accepted by the dev team | keeper run B7 found #4 | OPEN (accepted as is; M may veto) | M |
| AF-132 | **The site branch's pre-A5 copies**: `portal9/audit-final-1-site`'s copies of the contracts and of `tools/portal9-eventscan` predate run A5 (spec-only branch); they are replaced by this branch's at the merge, never ported from the site branch | site run C6 (s13); site spec §8 | OPEN (at the merge) | Potato |
| AF-133 | **PR #144's hook-salt miner names the address key `creator`** (`ark-web/lib/hookSalt/hook-salt-miner.mjs:219`, "the wallet that will send `launch()`"); it is the address key (the sender of `launch` or the permit signer, never the payout wallet; AF-120); rename it in the port (`tools/mine-hook-salt --launcher`) | site run C6; site spec §7 X19 | OPEN | Potato |
| AF-134 | **An ERC-1271 signer with a SPLIT payout takes the fallback quote**: the plain `launch` from a contract signer reverts `ContractLauncherWithoutWallet` (J11 applies to `launch` only) while its `launchWithPermit` is allowed, so the site's opening-buy quote for that case uses the spec's fallback, never a changed payout; the send itself is simulated through `launchWithPermit` | site run C6 (item 5, `14ad86d0`); site spec §2.1 (the opening-buy quote) | OPEN (the port implements the fallback) | Potato |
| AF-135 | **The new site copy is a draft**: every UI string the site spec marks **draft** (15 places; runs C5 and C6 added the "Launched by" / "Creator of record" pair (§1.9) and the contract-wallet launch text (§2.1)) needs Potato's approval, and M's for anything that is a disclosure (`DISCLOSURES.md`) | site runs C5, C6; site spec §0 ("Draft UI copy is marked **draft**") | OPEN | Potato (M for disclosures) |
| AF-136 | **The rehearsal's block-hash probe refuses when `blockhash(n − 1)` starts with `0xEF`** (found by run A6): `Portal9DeployBase._requireLocalRehearsal` runs `_blockhashProbe` (init code that returns the 32-byte hash as contract code) through `eth_call`, and EIP-3541 refuses returned code beginning with `0xEF` (`CreateContractStartingWithEF`), so a gated forge step on a rehearsal fork fails about 1 time in 256; run A6's first attempt stopped at `canary-bUSDC-ARGUS` on it (`blockhash(23,926,279)` = `0xeff72301…`). Rehearsal only (the gate runs for a `_standIns` config); a fresh fork passes. Fix (tooling, `script/`): return the hash after a leading zero byte (or by `RETURN` of 33 bytes) and decode from offset 1. Not changed in run A6 (it would move no address, but no tooling change was in the brief). **Run A6b (session (am-4)) fixed it (`9e28c23e`):** the probe returns `0x00 ‖ blockhash(n)` (PUSH1 1 MSTORE, RETURN 33 bytes), and `_localRehearsalProblem` ties only a 33-byte answer whose first byte is zero, the hash read from offset 1; the rest of the gate unchanged. Tests `test_AF_136_aHashStartingWithEFPassesTheGate` (an `0xEF…` hash set by `vm.setBlockhash`: the old probe's CREATE fails, the new one passes the gate) and `test_AF_136_aWrongHashIsStillRefused`; mutants RG11 (the leading byte removed), RF5, RF6 new, RG9, RF1, RF2 re-pointed, all killed. `script/` and `test/` only: no address moves, the `.anvil` set re-rehearsed unchanged (runbook §9 (A6b)) | run A6 | OPEN → **DONE (`9e28c23e`)** | M → done by run A6b |
| AF-137 | **A full `forge build -D warnings` failed** (found by run A6): a forced build of all 341 files stopped on Warning (2018), `test/integration/ArgusV6Integration.t.sol:853`, the AF-121 helper `_launched` can be `view` (forge-std's `getRecordedLogs` is `view`); run A5c added it (`b9c0bb52`), and its "build ok" was incremental, which does not re-report a cached file's warning, so the hosted gate on a clean checkout would have failed `make ci`'s first build step → **`view`**; test only, no address moves. The full rebuild then passes (341 files, 1,357 s, peak 9.97 GB) | run A6 | **DONE (`594ca5c6`)** | — |

### 4.12 Run A7: stale documents and the mutation runner's fork skip (2026-10-21)

**Run A7** (`portal9/audit-final-1`, session (am-5); M's run-A7 brief, 2026-10-21) corrected the hand-off documents'
lines that contradicted the final state, each in place with a dated "Corrected 2026-10-21 (run A7)" note where the
document keeps a history, and closed the tooling part of AF-123. **No `src/` or `script/` change** (`git diff 3fe7f7b7
HEAD -- contracts-portal9/src contracts-portal9/script` empty), so no address moves and the audit tag
`portal9-audit-2026-10-19` (not moved, not re-made) still matches the line's code. No RPC was used.

| ID | Current → final | Files | Source | Status |
|---|---|---|---|---|
| AF-138 | **The deploy runbook's stale lines.** The header named `codex/argus-portal9-integration` and spec v2.26; §1 row 5 ~42M deploy-key gas; row 8 had Potato fill `rpc.paidNodeHosts`; row 17 R17d's ~$2,940 (seven canaries); §2 "13 offline / 14 live" (before the `safeOwners` / `safeThreshold`, approval and AF-04 checks); steps 4–5 the V5 gas; the price-read cap at config `:343`; §3.2 AF-110's fork test "not run"; §5 "17: the 16 `line.*`", 28 / 28 launch parts, Sourcify; §6.3 "not yet dry-run on the fork" → **the final state**: `portal9/audit-final-1`, spec v2.32, the tag; **43,619,380 gas measured** (stage A 38,232,544 + stage B 5,386,836, runs A6 / A6b) and ~50M with a 15% margin; Potato gives M the QuickNode host and M fills the deploy config and the keeper's `operations.json` (§4.8 rows 4–5); **~$3,780** for the nine canaries' buys (9 × 8 × $50 + 500 bps, from the committed `portal9-safe-bundle-canary-fund.anvil.md`), the exact totals from the production canary-fund bundle after 12.2; bundle 2's amounts from `portal9-safe-bundle-baskets.md` after the re-measure (the known-values note, step 7); **15 problems offline** (re-run in run A7; the live count not re-measured; the anvil config 21); steps 4–5 the final gas; `:327`; AF-110 2 / 2 in run A6; 18 contracts, 36 / 36 parts (§9 (A6)), no Sourcify (AF-75); §6.3 dry-run on the fork in `R3`'s B2 pass (nine bundles read, three rebuilt) | `docs/portal9/deploy/DEPLOY_RUNBOOK.md` | run A7 brief, item 1 | **DONE (`6fb86a54`)** |
| AF-139 | **The deploy-scripts report:** bundle 1 "27 transactions" (§1, §3.3, §5.3 step 6, §6), the deploy key ~41.1M gas for 25 transactions (§1, §5.1), hot keys filled by M (§5.1) → **31 calls** (Tooling D1 I2; R17's list and gas kept, marked), the measured 43,619,380 gas for 26 transactions (~50M with the margin), hot keys a Potato input (runbook §1 row 13) | `docs/portal9/PORTAL9_DEPLOY_SCRIPTS_REPORT.md` | run A7 brief, item 2 | **DONE (`0050ed12`)** |
| AF-140 | **The hand-off:** the CI runner "≥ 16 GB" ((b) item 2, and `.github/workflows/portal9.yml:19-20`'s comment); freshness "checked at the preflight only" ((b) item 9); the (0.5) table's K2 OPEN and every row's status from 2026-10-12 → **self-hosted, or hosted with at least 64 GB** (AF-46; the workflow change is a comment only); **the preflight and the forge gate's `_requireFresh`**; a status column for every (0.5) row: K2 decided (AF-25; M, 2026-10-16), S1 and S2–S4 covered by the site rows (AF-32…AF-35), the auditor WAITING with M (AF-48), the rest as `DECISIONS_TREE.md` §6. `DECISIONS_TREE.md` §6's K2, S1 and S2–S4 / K3 rows and its count follow (15 open) | `docs/portal9/POTATO_HANDOFF.md`, `docs/portal9/DECISIONS_TREE.md`, `.github/workflows/portal9.yml` (comment) | run A7 brief, item 3 | **DONE (`1defac3c`)** |
| AF-141 | **Spec v2.32:** §0.21 row 2j (`:660`) and §10 step 6 (`:2856`) said the keeper is stopped during step 12.7; §13 ID1 (`:2960`) led with v2.27's option-A text → **the keeper is not stopped** (AF-10; runbook 12.7, §3.0 item 6); **ID1 states the independent-services decision** (AF-01, AF-70), option A struck; a §0.24 note lists both. The file name and version are kept | `docs/portal9/ARGUS_PORTAL9_PRD_FINAL_v2.32_2026-10-19.md` | run A7 brief, item 4 | **DONE (`6eeb3124`)** |
| AF-142 | **§4.8 and DR-OPS-40:** rows 4–5 and DR-OPS-40 had M supply the paid node's host; row 6 said a sending service always starts the holder → **Potato gives M the QuickNode host and M fills both files**; row 6: the service starts the holder only with `holderFile`, and only `handoff-check --post-deploy` needed the keystores regardless, which keeper run B8 fixes: ~~**pending B8** (its item 1 is `cccbc33e` on `portal9/audit-final-1-keeper`, head `317b6a6c`, not yet reconciled here)~~ **done by B8 `cccbc33e`, reconciled in run A8** (§4.8 row 6, AF-145) | this file §4.8, `docs/portal9/DECISIONS_REGISTER.md` DR-OPS-40 | run A7 brief, item 5 | **DONE (`953fe225`)**; row 6's fix itself is keeper run B8's (`cccbc33e`, AF-145, DONE) |
| AF-143 | **AF-123's tooling part: the mutation runner cannot skip a list's fork suites** → **`tools/mutate/mutate.py --no-fork`**: each list's `/fork/` suites dropped from the `--match-path` glob and `ARC_RPC_URL` removed from forge's environment (the refusal without `ARC_RPC_URL` is lifted for that run only); the log, `results.json` (`skippedForkSuites`), the summary and the final lines name every skipped suite; a mutant the non-fork tests do not kill is **UNDECIDED**, never SURVIVED, out of the score's denominator, and the run exits 1; a list of fork suites only is reported as not run. Without `--no-fork` nothing changes. 12 unit tests (`tools/mutate/test_mutate.py`, `AUDIT_TEST_INDEX.md` §32). **Proofs:** portal P21f and P21g with `--no-fork` and no `ARC_RPC_URL`: **both KILLED** (7 and 2 failing tests; `test/p1d/fork/ArgusV6P1dFork.t.sol` named as skipped; baseline 92 / 92; 387 s). The default path: the runner at `3fe7f7b7` and the new one give the same verdicts and glob on `feerouter` R1, R2 (§6, run A7's checks); no live run with `ARC_RPC_URL` | `tools/mutate/mutate.py`, `tools/mutate/test_mutate.py` | AF-123; run A7 brief, item 6 | **DONE (`cca71b78`)** |
| AF-144 | **`deploy.requiredAddresses`** (production config `:849-855`) lists 5 addresses; the preflight requires 7 (`REQUIRED_ADDRESSES`, `preflight.py:71`, adds `canaryTrader` and `keeper`) → **left, and documented in runbook §2**: no forge script or tool reads the field (`measure.py` writes it from `INPUT_ADDRESSES`, the stage A/B inputs, `:187`, `:911`; `canaryTrader` and `keeper` are its `CANARY_ADDRESSES`; `test_preflight.py` asserts only that it names no `lockVault`). Aligning the config alone would change no prediction, bundle or test, but step 1's mandatory re-measure rewrites the list to 5, and aligning `measure.py` is a tooling change outside run A7 | `docs/portal9/deploy/DEPLOY_RUNBOOK.md` §2 | run A7 brief, item 7 | **DONE (`9ab6d528`)**: documented, not aligned. **Aligned in run A8 (`d6b6a83e`, item 2c):** `measure.py`'s `REQUIRED_ADDRESSES` (`INPUT_ADDRESSES + CANARY_ADDRESSES`, the 7) is what `--write` puts in `deploy.requiredAddresses`, and `preflight.py`'s `REQUIRED_ADDRESSES` is that list, so they cannot drift; both configs carry the 7; test `test_AF_144_required_addresses_are_one_list`; the `.anvil` predictions and bundles 1–2 regenerate byte for byte; runbook §2 updated |

**Left alone on purpose (run A7 brief, item 8):** the `treasuryAddOn` check (it cannot be written until Potato gives
the add-on's full address and type, Q-15; DR-D-26), and the config's `.spec` / `.status` fields (left on purpose, SH
§8).

### 4.13 Run A8: keeper run B8, site run C7 and the hand-off tag (2026-10-21)

**Run A8** (`portal9/audit-final-1`, session (am-6); M's run-A8 brief, 2026-10-21) records the last fix runs of the
keeper and the site spec, clears run A7's leftovers, and makes the hand-off tag. **No `src/` or `script/` change**
(`git diff 3fe7f7b7 HEAD -- contracts-portal9/src contracts-portal9/script` empty), so the bytecode and every predicted
address are unchanged. No RPC was used. The keeper and site rows were read from their worktrees, read only (`git -C`),
at their heads: keeper `portal9/audit-final-1-keeper` **`09850bac`** (run B8, `keeper/HANDOFF.md` "Run B8
(2026-10-21)"; the 11 commits after `e84f5648`) and site `portal9/audit-final-1-site` **`f7618e8d`** (run C7, site spec
§6.8, `SESSION_LOG_SITE.md` (s14); the 7 commits after `8d47e8f3`). Every commit cited below exists and is an ancestor
of its branch's head (`git merge-base --is-ancestor`), none missing.

**Keeper run B8** (from `e84f5648`; keeper only, no RPC, Node 24.21.0; the record `09850bac`). Its checks: `npm run
typecheck` clean, `npm test` 745 tests, 744 pass, 0 fail, 1 skipped (run A8's re-run: §6); `deploy/image-test.sh` not
run (no Docker, AF-130).

| ID | Change | Source | Status |
|---|---|---|---|
| AF-145 | **`handoff-check` and the holder** (B8 item 1): the holder environment is built and checked only when `operations.json` sets `holderFile`, as `src/processes/service.ts` starts the holder only then; a sending host with neither `holderFile` nor holder keystores passes (it printed a bare `handoff check failed: Error`); with a `holderFile` the refusal is `HolderEnvironmentError` (fixed text, no path), shown as an `OperatorConfigError`. Step 3.5, step 6 and B3's finding 2 corrected. Closes §4.8 row 6's "pending B8" (AF-142) | B3 finding 2; AF-142 | **DONE (`cccbc33e`, `portal9/audit-final-1-keeper`)** |
| AF-146 | **`cutover-compare.ts` scrubs its report and its failure message** (`scrub()`, new exported `main`; B3 #4); `allowedRpcUrls` names an unreadable operations file by its error code (`KEEPER_OPERATIONS_FILE cannot be read (ENOENT)`), never its path, and a JSON error by name only (B3 #5) | B3 #4, #5 | **DONE (`317b6a6c`)** |
| AF-147 | **Every URL in a log line reduced to scheme and host** (`safeUrl`), registered or not, in the message and every field at any depth; `withoutUrls` moved from `core/alerts` to `core/log`, one rule for log lines and stored alert payloads; `file:` URLs kept (AF-161) | AF-129 (keeper run B7 found #5) | **DONE (`ba59bd2c`)**; AF-129 DONE |
| AF-148 | **Crank and holder keystores compared by realpath** (a path not yet existing keeps its resolved form), so a symlink to the crank's file or a symlinked directory above it is refused (B6 #1). B6 #5 kept on purpose: Foundry 1.7.1's `cast wallet new` writes no `address` (checked in run B8 with a throwaway key), so address-less keystores are compared by realpath and, once opened, by derived address | B6 #1, #5 | **DONE (`12205d9a`)** |
| AF-149 | **B5's findings:** the identity rollback recomputes a surviving claim's own alert `burst` (claims, identities, `orphanedClaims`, `burst.orphanedAt`), a holding burst's payload `firstTs` is its earliest surviving claim, orphaned claims' alerts get `resolved_at` (B5 #1, #2; `a2f0b1c4`); a P8 tick that planned nothing because every lane was settling our own send records `settling: true`, and the cutover preflight's over-120 s block then names the settling (B5 #3; `bde516c2`); compose gives `keeper-crank` and `keeper-holder` the webhook file and their own `secrets/crank` or `secrets/holder` only, an empty tmpfs hiding `/config/secrets`; `docs/RAILWAY.md` names the `holders` and `ledger` profiles (B5 #5; `6d85b79d`, untested under Docker: AF-130) | B5 #1, #2, #3, #5 | **DONE (`a2f0b1c4`, `bde516c2`, `6d85b79d`)** |
| AF-150 | **Stale keeper docs:** `finality-probe.ts … --first`; the `eth_simulateV1` degraded fallback (`rpc:simulate-fallback`) in the cutover runbook; the raw-key list matches `src/core/signer/env.ts` `RAW_KEY_NAME`; P9-H5 closed (vendored at `45f3f996` by run B7), §0's count 8 DONE / 24 POTATO INPUT; `keeper.env.example` 125 gwei; the shadow length is open item C3 (72 h or 24 h, with reasons) | run B8 brief, item 6 | **DONE (`e7b92200`)** |
| AF-151 | **A checked example for every config file:** `p8.yaml.example`, `p9.yaml.example` (bond refresh off), `p9-monitor.json.example`, the two webhook examples, `holders.json.example`, `ledger.json.example`, `deploy/EXAMPLES.md`; `send.json.example` lists `p8` and `holders`; `operations.json.example` has `rpc.paidNodeHosts`. `test/examples.test.ts` loads each through the real validators and runs `handoff-check` (full and `--post-deploy`) on a host built from them | run B8 brief, item 7 | **DONE (`75e2ac48`)** |
| AF-152 | **Keeper CI on pull requests into `portal9/**`** too (`.github/workflows/keeper.yml`, as `portal9.yml`); hosted CI itself is still blocked (AF-28) | run B8 brief, item 8 | **DONE (`33054a3e`)**; the record `09850bac` |

**Site run C7** (from `8d47e8f3`; spec, appendices and the C6 script only; no RPC, no forge build; against this branch
at `3fe7f7b7`, its build, keeper run B7, the register and spec v2.32). Its check: `recompute-selectors-c6.py` 79
checked, 0 not matching (run A8's re-run: §6).

| ID | Change | Where | Status |
|---|---|---|---|
| AF-153 | **Every ABI from the build of the deployed commit** (today `3fe7f7b7`, `src/` = `45f3f996`'s), never the set vendored at `e8faa2af`; the keeper's re-vendoring at `45f3f996` (B7, `d0c40dff`) named as a copy of the same build; error selectors from the build | header, §5, §6.1, §6.2 O4, Appendix A | **DONE (`feaa3a96`, `portal9/audit-final-1-site`)** |
| AF-154 | **DR-S-06 decided** in §3.5 (M, 2026-10-16; AF-39, AF-94 CONFIRMED; DR-S-37 M✓B), agreeing with O10; the builder reading kept as history | §3.5, §6.2 O10 | **DONE (`2d0d2841`)** |
| AF-155 | **Every shortened value in full** (`OpeningBuy`, `Launched` new and old, the vault's `Locked` topic0s; the vault salt; USDC and Arc's 18-decimal USDC log address; the rehearsal Safe; LaunchMath's three predictions); the script checks each and that no hex value in the three spec files is shortened | §1.1 … Appendix B.6, the script | **DONE (`7eb1232b`)** |
| AF-156 | **Chain ID `5042` and the Universal Router `0x4fcA4a51Ab4F23A7447b3284fBd7D73289A89Fb1`** (`addresses.universalRouter`; the Portal's `universalRouter()`) in the main spec with the PoolManager, USDC and Permit2; the router in B.7's check | §5, Appendix B.7, the script | **DONE (`4cc89d26`)** |
| AF-157 | **Every unnamed input named** (proposed; Potato may rename): `NEXT_PUBLIC_PORTAL9_VESTING_VAULT_ADDRESS`, `PORTAL9_RPC_PAID_NODE_HOSTS`, `PORTAL9_ALERT_WEBHOOK_FILE`, `PORTAL9_CTO_OPERATOR_TOKEN`; the DR-S-02 second endpoint is #144's `PORTAL9_INDEX_CONFIRM_RPC_URL`; #144's ten address variables in full | §5, §3.2, §3.3, §3.7, §6.1, §6.2 O13, O18, §7 X15, B.6 | **DONE (`60d05ad3`)** |
| AF-158 | **The folder against `3fe7f7b7` and v2.32:** the DR-S-02 second endpoint is `rpc.mainnet.arc.io` while the paid node is the primary (not "the paid node"; AF-118 and register DR-S-02 updated in run A8); §3.5's `Launched` with `launcher`; the `.anvil` set regenerated in run A6 (`3135b845`); Arc's own addresses are production values; v2.32 unchanged at `3fe7f7b7`; run C6's grep redone (73 hits, 40 files, each fixed or justified) | §0, §3.5, §5, §6.2 O13, §6.6, §8 | **DONE (`a55e0c02`)** |
| AF-159 | **Run C7's record:** the header, §6.8 (items 1–6 with commits; AF-132…AF-135 named as this spec's residuals, unchanged; the tag `portal9-audit-2026-10-19` = `3fe7f7b7`), `SESSION_LOG_SITE.md` (s14) | header, §6.8 | **DONE (`f7618e8d`)** |

**Run B8's found-not-fixed items** (`keeper/HANDOFF.md` "Run B8", "Found, not fixed"). #2 (compose untested under
Docker) is added to AF-130. #7 (the K-1 audit text in `keeper/HANDOFF.md` §0 still quotes "the example's 200 gwei") is
a record of the finding, left as written: no row. None needs a `src/` change. Run C7 found none of its own.

| ID | Residual | Source | Status | Owner |
|---|---|---|---|---|
| AF-160 | **`handoff-check`'s other refusals that are plain `Error`s** (`first host run must use KEEPER_SEND=0`, `API token file is too short`, `invalid send control file`, …) still print as `handoff check failed: Error`; their messages name no path and could become `OperatorConfigError` (the CI job relies on the SEND=1 refusal naming no cause) | B8 found #1 | ~~OPEN~~ **DONE (`1943a957`, keeper run B9; run A9, §4.14)** | M (keeper) |
| AF-161 | **`file:` URLs are kept**, in log lines and now in stored alert payloads too (run B7 had reduced them there): a stack frame's module path, with no host and no key | B8 found #3 | OPEN (accepted as is by the dev team; M may veto) | M |
| AF-162 | **A per-claim alert raised critical because of a burst stays critical** after its burst is gone (only its payload changes); the burst alert's key keeps its first `firstTs` | B8 found #4 (B5 #1) | ~~OPEN~~ **DONE (`125b7153`, keeper run B9; run A9, §4.14)** | M |
| AF-163 | **`holders.json.example`'s start blocks are `0`** (placeholders: each must cover its portal's tracker history), and `--post-deploy` needs at least one keeper wallet, so the example's empty `wallets[]` passes the full mode and `--pre-deploy` only | B8 found #5 | OPEN (deploy-day values) | Potato |
| AF-164 | **`docs/RAILWAY.md`'s systemd sentence names `argus-keeper@holder` but not `argus-keeper@ledger`** | B8 found #6 | ~~OPEN~~ **DONE (`aa623940`, keeper run B9; run A9, §4.14)** | M (keeper docs) |

**Run A8's own items** (M's run-A8 brief, item 2: run A7's leftovers):

| ID | Change | Files | Status |
|---|---|---|---|
| AF-165 | **`make pytests` runs `../tools/mutate`** (`PYTEST_DIRS`), so `test_mutate.py`'s 12 tests run in `make pytests` and `make ci` (run A7's found #1) | `contracts-portal9/Makefile` | **DONE (`af02f958`)** |
| AF-166 | **No URL on argv in any help text:** `preflight.py`'s docstring showed `--rpc-url "$ARC_RPC_URL"`, which AF-13's tools refuse; now the environment plus `--rpc-url arc --rpc-url-2 arc2`. Also `portal9-deploy`'s, `safe_creation.py`'s, `verify_batch.py`'s and `eventscan.py`'s usage (`--rpc-url URL` → `arc`) and two READMEs (run A7's found #3) | `tools/` | **DONE (`71b22b5d`)** |
| AF-167 | **`DECISIONS_TREE.md` re-checked row by row** against the register and §4.11: 17 rows corrected, the 35 entries added since 2026-10-14 (256), §6 re-checked (12 open: M 5, Potato 7), the counts (run A7's found #4) | `docs/portal9/DECISIONS_TREE.md` | **DONE (`a4945a79`)** |
| AF-168 | **Bundle 1's gas measured:** 2,524,016 for its 31 calls (run A6's committed rehearsal log, the Safe transaction at nonce 1; bundle 2 2,884,576), not R17's 2,008,555 for 27 (run A7's found #5) | the runbook (step 6, §9 (A6)), the deploy-scripts report (§1, §5.3, §6) | **DONE (`36aca614`)** |

**Every row that is not final after run A8** (not DONE, CLOSED, RULED or CONFIRMED), with its owner: 22 rows.
(Superseded by run A9's list, §4.14: AF-160, AF-162 and AF-164 are DONE since keeper run B9.)

| Row | Status | Owner |
|---|---|---|
| AF-01 | DONE in part · INPUT | Potato (the three independent signing services' addresses, §4.8 #1) |
| AF-28 | DONE in part · INPUT | M (one green hosted keeper run; billing, AF-46's runner) |
| AF-46 | DONE in part · INPUT | M (the runner for the hosted contract jobs) |
| AF-47 | INPUT | Andrew (`R2`'s tests, evidence files, logs, Slither report) |
| AF-48 | WAITING | M (manages the external audit) |
| AF-96 | INPUT | Potato (the treasury key holders, §4.8 #2) |
| AF-123 | DONE in part · WAITING | Andrew's round 4 (the full portal list with `ARC_RPC_URL`) |
| AF-125 | OPEN (a standing rule until deploy) | M |
| AF-126 | OPEN | Potato (the Safe, §4.8 #3; then the production predictions) |
| AF-127 | OPEN | M |
| AF-128 | OPEN (only if the bond refresh is switched on) | M |
| AF-130 | WAITING | Andrew's round 4, or the CI `image` job once hosted CI runs (AF-28) |
| AF-131 | OPEN (accepted as is; M may veto) | M |
| AF-132 | OPEN (at the merge) | Potato |
| AF-133 | OPEN | Potato |
| AF-134 | OPEN (the port implements the fallback) | Potato |
| AF-135 | OPEN | Potato (M for disclosures) |
| AF-160 | OPEN | M (keeper) |
| AF-161 | OPEN (accepted as is; M may veto) | M |
| AF-162 | OPEN | M |
| AF-163 | OPEN (deploy-day values) | Potato |
| AF-164 | OPEN | M (keeper docs) |

By owner: M 11 (AF-28, AF-46, AF-48, AF-125, AF-127, AF-128, AF-131, AF-160, AF-161, AF-162, AF-164), Potato 8 (AF-01,
AF-96, AF-126, AF-132, AF-133, AF-134, AF-135, AF-163), Andrew 3 (AF-47, AF-123, AF-130). WAITING or INPUT (for the
tag's message): AF-01, AF-28, AF-46, AF-47, AF-48, AF-96, AF-123, AF-130.

**Every row's status after run A8** (AF-01…AF-168: 147 rows, counted as in §4.11; AF-145…AF-168 are this section's; superseded by run A9's count, §4.14):

| Status | Count | Since run A6's count (§4.11, AF-01…AF-122) |
|---|---|---|
| **DONE** | 122 | 92, + AF-124, AF-129, AF-136, AF-137, AF-138…AF-144, AF-145…AF-159, AF-165…AF-168 |
| **CLOSED** | 3 | unchanged |
| **DONE in part** | 4 | AF-01, AF-28, AF-46, + AF-123 |
| **INPUT** | 2 | unchanged (AF-47, AF-96) |
| **WAITING** | 2 | AF-48, + AF-130 |
| **OPEN** | 14 | AF-125…AF-128, AF-131…AF-135, AF-160…AF-164 |

### 4.14 Run A9: keeper run B9 and the re-made hand-off tag (2026-10-21)

**Run A9** (`portal9/audit-final-1`, session (am-7); M's run-A9 brief, 2026-10-21) records keeper run B9 and re-makes
the hand-off tag `portal9-audit-2026-10-21` on this branch's new tip. **No `src/` or `script/` change** (`git diff
3fe7f7b7 HEAD -- contracts-portal9/src contracts-portal9/script` empty), so the bytecode and every predicted address are
unchanged. No RPC was used. The keeper was read from its worktree, read only (`git -C`), at its head
`portal9/audit-final-1-keeper` **`379218e2`** (run B9, `keeper/HANDOFF.md` "Run B9 (2026-10-21)"; the 4 commits after
`09850bac`: `1943a957`, `125b7153`, `aa623940`, `379218e2`, each an ancestor of the head, none missing). The site is
still at **`f7618e8d`** (run C7; no commit since run A8).

**Keeper run B9** (from `09850bac`; keeper only, no RPC, Node 24.21.0; the record `379218e2`). Its checks: `npm run
typecheck` clean, `npm test` 749 tests, 748 pass, 0 fail, 1 skipped (run A9's re-run: §6); `deploy/image-test.sh` not
run (no Docker, AF-130). It closes three of run B8's residuals (§4.13):

| Row | B9 item | Change | Status |
|---|---|---|---|
| AF-160 | 1 | Every plain `Error` `handoff-check` could surface is a named `OperatorConfigError` subclass (`UsageError`, `WrongChainError`, `SendNotOffError`, `MissingSettingError`, `HostFileError`, `OperationsFileError`, `ApiTokenTooShortError`, `SendControlFileError`, `LedgerPolicyError`, `KeeperConfigError`), printed `handoff check failed: <Name>: <reason>; inspect host config locally`; each reason names the setting, never a path, URL or secret. CI job `image` expects the SEND=1 run's `SendNotOffError: first host run must use KEEPER_SEND=0: KEEPER_SEND is 1` line | **DONE (`1943a957`, `portal9/audit-final-1-keeper`)** |
| AF-162 | 2 | Identity rollback: a surviving claim alert whose burst named an orphaned claim has its burst **and severity** recomputed (`claimSeverity`: `critical` while in a burst, else its own); a burst that still holds is re-keyed to `p9:identity-burst:<earliest surviving claim's time>` (payload `firstTs` too), one that no longer holds resolves | **DONE (`125b7153`)** |
| AF-164 | 3 | `docs/RAILWAY.md`: systemd starts `argus-keeper@holder` (`holderFile`) and `argus-keeper@ledger` (`ledgerFile`); the opening and isolation paragraphs name the ledger child, its environment and its `keeper-ledger` heartbeat | **DONE (`aa623940`)**; the record `379218e2` |

**Run B9's found-not-fixed items** (`keeper/HANDOFF.md` "Run B9", "Found, not fixed"; B9's #2 is two items here, #2
and #3). B9's own #4 (run B8's #2, #3, #5, #7 stand as recorded: AF-130, AF-161, AF-163, no row) adds no row. None
needs a `src/` change.

| ID | Residual | Source | Status | Owner |
|---|---|---|---|---|
| AF-169 | **Historical evidence keeps the bare line** `handoff check failed: Error` (`keeper/HANDOFF.md` §C's `handoff-check` row, `docs/HANDOFF_COMMANDS_2026-10-06h.md`): records of what ran then, left as written | B9 found #1 | **CLOSED** (kept as a record) | — |
| AF-170 | **A burst alert keeps its old key when another alert row already holds the new one** (`p9:identity-burst:<earliest surviving claim's time>`); its payload `firstTs` is updated | B9 found #2 (first part) | OPEN (accepted) | M |
| AF-171 | **No new webhook message when a claim alert drops from `critical`**: by design, the webhook re-sends on escalation only; the lower severity shows in the alert row and `/status` | B9 found #2 (second part) | OPEN (accepted, by design) | M |
| AF-172 | **`KeeperConfigError` prints a YAML parse error's position, not its content** (the `yaml` library's first line, as the loader records it); the refusals already `OperatorConfigError` keep that name | B9 found #3 | **CLOSED** (as intended: no file content in a refusal) | — |

**Every row that is not final after run A9** (not DONE, CLOSED, RULED or CONFIRMED), with its owner: 21 rows (run A8's
22, less AF-160, AF-162, AF-164, plus AF-170, AF-171).

| Row | Status | Owner |
|---|---|---|
| AF-01 | DONE in part · INPUT | Potato (the three independent signing services' addresses, §4.8 #1) |
| AF-28 | DONE in part · INPUT | M (one green hosted keeper run; billing, AF-46's runner) |
| AF-46 | DONE in part · INPUT | M (the runner for the hosted contract jobs) |
| AF-47 | INPUT | Andrew (`R2`'s tests, evidence files, logs, Slither report) |
| AF-48 | WAITING | M (manages the external audit) |
| AF-96 | INPUT | Potato (the treasury key holders, §4.8 #2) |
| AF-123 | DONE in part · WAITING | Andrew's round 4 (the full portal list with `ARC_RPC_URL`) |
| AF-125 | OPEN (a standing rule until deploy) | M |
| AF-126 | OPEN | Potato (the Safe, §4.8 #3; then the production predictions) |
| AF-127 | OPEN | M |
| AF-128 | OPEN (only if the bond refresh is switched on) | M |
| AF-130 | WAITING | Andrew's round 4, or the CI `image` job once hosted CI runs (AF-28) |
| AF-131 | OPEN (accepted as is; M may veto) | M |
| AF-132 | OPEN (at the merge) | Potato |
| AF-133 | OPEN | Potato |
| AF-134 | OPEN (the port implements the fallback) | Potato |
| AF-135 | OPEN | Potato (M for disclosures) |
| AF-161 | OPEN (accepted as is; M may veto) | M |
| AF-163 | OPEN (deploy-day values) | Potato |
| AF-170 | OPEN (accepted) | M |
| AF-171 | OPEN (accepted, by design) | M |

By owner: M 10 (AF-28, AF-46, AF-48, AF-125, AF-127, AF-128, AF-131, AF-161, AF-170, AF-171), Potato 8 (AF-01, AF-96,
AF-126, AF-132, AF-133, AF-134, AF-135, AF-163), Andrew 3 (AF-47, AF-123, AF-130). WAITING or INPUT (for the tag's
message): AF-01, AF-28, AF-46, AF-47, AF-48, AF-96, AF-123, AF-130 (unchanged).

**Every row's status after run A9** (AF-01…AF-172: 151 rows, counted as in §4.11; superseded by run A10's count, §4.15):

| Status | Count | Since run A8's count (§4.13) |
|---|---|---|
| **DONE** | 125 | 122, + AF-160, AF-162, AF-164 |
| **CLOSED** | 5 | 3, + AF-169, AF-172 |
| **DONE in part** | 4 | unchanged (AF-01, AF-28, AF-46, AF-123) |
| **INPUT** | 2 | unchanged (AF-47, AF-96) |
| **WAITING** | 2 | unchanged (AF-48, AF-130) |
| **OPEN** | 13 | 14, − AF-160, AF-162, AF-164, + AF-170, AF-171 |

### 4.15 Run A10: the last stale lines before the hand-off (2026-10-21)

**Run A10** (`portal9/audit-final-1`, session (am-8); M's run-A10 brief, 2026-10-21) corrects three stale statements in
the hand-off documents. **Docs only:** `git diff 67caa621 HEAD` is empty for every `AUDITED_PATHS` entry
(`tools/portal9-deploy:282-284`), so the bytecode, every predicted address and the tooling are unchanged. No tag is made,
moved or deleted; nothing is pushed. No RPC was used.

| ID | Stale statement | Change | Status |
|---|---|---|---|
| AF-173 | **The hand-off tag `portal9-audit-2026-10-21` is "annotated, local, not pushed"** (`POTATO_HANDOFF.md` final heads, `PORTAL9_SCOPE_AND_HANDOFF.md` run-A9 heads, §1). It is on `origin`: tag object `3253f21f` → `67caa621` (`git ls-remote --tags origin "portal9-audit-*"`) | Dated corrections at each line, with the full hash `67caa621fed53c2586a66d9d6df3e415ba30d76e`. Records of what an earlier run saw (run A8's tag on `f3a4db60`, never pushed; `AUDIT_CHANGELOG.md` (am-6), (am-7); the session log) are kept as written | **DONE (`35112cf7`)** |
| AF-174 | **The external audit's scope is `portal9-audit-2026-10-19`** (`POTATO_HANDOFF.md` (0.5) row 5; `DECISIONS_TREE.md` §6, the external auditor's row; `DECISIONS_REGISTER.md` names no scope). `$AUDIT` binds `AUDITED_PATHS`, which include the four tools paths, and `tools/portal9-deploy`, `tools/deploy-config` and `tools/portal9-eventscan` changed after `3fe7f7b7` (run A8, `71b22b5d`, `d6b6a83e`; `tools/portal9-broadcast` did not) | The scope is the tree at `portal9-audit-2026-10-21` (`67caa621`): `contracts-portal9/src` and `script`, byte-identical to `3fe7f7b7`'s, plus the other audited paths; in row 5, AF-48 and `DECISIONS_TREE.md` §6. M's ruling (the audit follows the code, M manages it; 2026-10-16) unchanged. **Run A13:** the scope moves to `portal9-audit-2026-10-25`, whose `script/` and `tools/deploy-config` differ from `3fe7f7b7`'s (AF-201). **Run A14:** to `portal9-audit-2026-10-26` (AF-208) | **DONE (`9ae665ef`)** |
| AF-175 | **`$AUDIT` is "the audited commit"**, with no form (runbook §1 row 16; the deploy-scripts report §5.3 step 1) | It must be the full 40-hex hash: `audit_problems` refuses a tag name, a branch or a short hash (~~`tools/portal9-deploy:305-306`~~ `:330-331` at run A14's head, 2026-10-26). Today's value `67caa621fed53c2586a66d9d6df3e415ba30d76e`, the hand-off tag's commit, subject to the external audit (**run A13:** the commit of `portal9-audit-2026-10-25`, `git rev-parse portal9-audit-2026-10-25^{}`; AF-201; **run A14:** of `portal9-audit-2026-10-26`, AF-208; the runbook's row 16 and this report now say the hash is read with `git rev-parse <tag>^{}`, never written into the tagged commit) | **DONE (`472d5a89`)** |

**Every row that is not final after run A10:** §4.14's list, unchanged (21 rows: M 10, Potato 8, Andrew 3). AF-48 stays
WAITING (M), now with its scope.

**Every row's status after run A10** (AF-01…AF-175: 154 rows, counted as in §4.11):

| Status | Count | Since run A9's count (§4.14) |
|---|---|---|
| **DONE** | 128 | 125, + AF-173, AF-174, AF-175 |
| **CLOSED** | 5 | unchanged |
| **DONE in part** | 4 | unchanged (AF-01, AF-28, AF-46, AF-123) |
| **INPUT** | 2 | unchanged (AF-47, AF-96) |
| **WAITING** | 2 | unchanged (AF-48, AF-130) |
| **OPEN** | 13 | unchanged |

### 4.16 Run A12: Portal 9's price routes after run A11 (2026-10-25)

**Run A12** (`portal9/audit-final-1`, session (am-9); M's run-A12 brief and rulings, 2026-10-25) acts on run A11's
read-only findings (head 27,832,504): WETH's only pool at 0.743x its committed floor, EURC's Aero pool at 1.146x with a
qualifying second pool, a canary build that lost every file when one quote could not price, and `measure.py`'s
division by zero on a cardinality-1 pool. **`contracts-portal9/src` is unchanged** (`git diff 3fe7f7b7 HEAD --
contracts-portal9/src` empty; the 18 predicted addresses stand); **`contracts-portal9/script`, `tools/deploy-config`
and `tools/portal9-deploy` changed**, so the next hand-off tag's audit scope includes them. No tag made, moved or
deleted; nothing pushed; the root `SESSION_LOG.md` untouched. RPC: `ARC_RPC_URL` (the official host) through
`--rpc-url arc` / `rpc.py`; the keeper rehearsed from a clean worktree of `0220297c` (removed at the end).

| ID | Item | Change | Where | Status |
|---|---|---|---|---|
| AF-176 | **WETH out at deploy** (M, 2026-10-25; Tooling D1 I2 reversed for WETH only). Run A11: its only pool at 0.743x its floor, `priceUsd(WETH)` not ok, no second WETH/USDC pool on any venue | `measure.py` `NOT_AT_DEPLOY["WETH"]` with its reason; the config keeps WETH as a known, not-admitted quote (`admitAtDeploy` false, `notAdmittedReason`, its pool measured); six admitted quotes, eight canaries: `CheckPortal9` counts the config's admitted quotes (no constant), `Portal9SafeBundle` / `CanaryPortal9` comments, `ArgusV6DeployConfig.t.sol` (six, WETH not admitted, EURC two pools), `ArgusV6DeployScripts.t.sol` (6 launches, 8 canaries, 6 fund tokens), `test_arc_constants.py`, `test_verify_batch.py` (bundle 1: 29 calls), `test_eventscan.py` (6 quotes, 5 `setPricePools`, WETH `notAdmittedInConfig`), `test_remeasure.py`; the runbook (header, §1 row 17 and "Price sources", §3 rows 6 and 12.2–12.13: Safe tx nonces 3–10, fund 11, claims 12, unpause 13; §5 item 4; §6; §6.1; §6.3), the deploy-scripts report §5.3, the spec v2.32 R-QR-4 table (dated in place), the hand-off documents, `tools/portal9-rehearsal` (no WETH funding, counts from the manifest). No basket uses WETH (USDC/EURC, USDC/ARGUS) | `tools/deploy-config/measure.py`, `script/CheckPortal9.s.sol`, `script/Portal9SafeBundle.s.sol`, the tests, the docs | **DONE (`5fe844f6`)**; register DR-C-107 |
| AF-177 | **The WETH admission procedure** (runbook §6.4): a read-only re-measure on a temp config (the admission table's WETH row eligible, headroom ≥ 1.5, `remeasure.py routes` clean, `diff`), M's decision, ONE Safe batch `admitQuote(WETH, TOKEN, false, minCrankRaw, 0)` + `setPricePools(WETH, [the Aero pool, window, floor], 0)` built from the temp config by **`tools/deploy-config/price_pools.py bundle --quote WETH --admit`** (meta.name `Portal 9 price pools WETH (runbook 6.4)`), anchored and verified by `verify_batch.py` (new kind "price pools": both calls re-derived from `--config`, the registry's rules checked), then the post-execution check (`admitted`, `minCrankRaw`, `pricePools`, `priceUsd` ok) and a keeper pass | runbook §6.4; `tools/deploy-config/price_pools.py` (new), `verify_batch.py` (`pool_rule_problems`, `expected_pricepools`, `NAME_RE`), `test_price_pools.py` | **DONE (`243ecc15`)** |
| AF-178 | **EURC's second pool** (M, 2026-10-25; PRICE-1 reversed for EURC only): the Uniswap v3 fee-500 EURC/USDC pool **`0x6fd5F2fb831940DcD61A98c5B3aCB7D8C6f3bFc1`** (`getPool(EURC, USDC, 500)`; code and cardinality 1,000 at the pin, window ceiling 999 s, so enough history), beside the Aero pool (primary), `maxDeviationBps` 25; never a v4 route next to two TWAPs (checked). Both configs re-measured at the pin 23,926,200 with the fixed head 24,004,120 (the cache was empty: 10,000-block chunks): the diff (`remeasure.py diff`, 65 changed values) is EURC's second pool (window 960 s, floor 517,077,775,894; at the pin $45,957 balances, headroom 15.8, flagged for not reaching $10,000), EURC's price (1125575077889346560 → 1125687641025010880, the two-TWAP mean), `minCrankRaw` (888435 → 888346) and band (0 → 25), WETH's `admitAtDeploy` and `notAdmittedReason`, the EURC-derived bUSDC-EURC unit (444217 → 444173), the flags, the head check's rows for the new pool and `rpc.methods` (the generator's text); every other quote's values unchanged. `arc_constants.py --write-sol` regenerated `script/Portal9ArcConstants.sol` (`Quote("EURC", …, 25)`, `Quote("WETH", …, false, false, 0, 0)`, 8 `pricePools()` rows) | `measure.py` `ROUTES["EURC"]`; `docs/portal9/deploy/portal9-deploy-config.json`, `.anvil.json`; `script/Portal9ArcConstants.sol`; spec v2.32 (the "7 price pools" line amended in place); register DR-C-108; the IA3 fixtures `test/ia/fixtures/j-*-config.json` regenerated from the new config with their single deviations | **DONE (`1f477c6c`, `7af169ad`)** |
| AF-179 | **`measure.py` factory enumeration**: every QUOTE/USDC pool per token quote (Uniswap v3 `getPool` at every fee tier `feeAmountTickSpacing` enables; Aero Lite `getPool` at every `tickSpacings()` value; the hookless v4 pools from the PoolManager's `Initialize` logs in `docs/portal9/deploy/portal9-v4-pools.json` with an incremental cursor from the PoolManager's deployment block 1,948,056), each scored by `measure()` / `propose()`; **the cardinality guard** (cardinality ≤ 1, no initialised observation, a ceiling under the 600 s floor, liquidity or median 0, balances under $30,000: "not eligible", never a crash); the per-quote **admission table** (printed, `admission` in the measurements file); ROUTES unchanged by it, the run fails if a ROUTES pool is not among the live pools; **`LOG_CHUNK` 10,000** (the host's measured range, a commented constant); `remeasure.py routes` warns (never refuses) when a better-qualifying pool exists; `keep_inputs` keeps a rehearsal config's `_standIns` | `measure.py`, `remeasure.py`, `portal9-v4-pools.json`, `test_measure.py`, `test_remeasure.py`, the README | **DONE (`09ce25ec`)** |
| AF-180 | **The canary fallback and the manifest**: `bundle --rpc-url arc --safe-nonce N` refuses, naming the quote, when a canary quote cannot price (before: no canary file at all) unless `--skip-unpriced <QUOTE>` names it (one flag per quote; a listed quote that prices is refused; `PORTAL9_CANARY_SKIP_UNPRICED` set by the tool only); it writes **`portal9-canary-manifest.json`** (the set built with each canary's token, file and Safe tx nonce; `skipped`; `dropped`; the fund, claims and unpause nonces; `steps`: every later step's count and nonce). Every later step reads it: the forge canary scripts (`_quotes` excludes `skipped` and `dropped`: 12.6's N/N, the trades, the claims), `tools/portal9-broadcast` (12.5's default nonce), the rehearsal (`expect_nonce`, the canary count), `verify_batch.py` (a skipped / dropped canary batch is refused; the claims re-derived without it), the eventscan (`--canary-manifest`, default beside the config: no `Launched` expected on them); **since keeper run B12 (`dc11cd59`) the keeper's rehearsal driver too (AF-192), and since run A13 the manifest names its `chainId` and `safe` (AF-198)**. **The drained-quote path** (runbook §6.3 step 5): `canary-manifest --drop <QUOTE> --reason …` shifts every later nonce down by one and rebuilds the claims batch without the dropped escrow (`portal9-safe-bundle-canary-claims.rebuilt.json`, "(rebuilt, runbook 6.3)"); the signed fund batch stands; no config value changes (AF-110); the remaining batches are re-anchored. Tests: `test_portal9_deploy.py` `CanaryManifest`, `test/deploy/CanaryManifest.t.sol`, `test_eventscan.py` `TestCanaryManifest`, `test_price_pools.py` `Manifest`; mutants `deploytools-a12.json` (28) | `script/CanaryPortal9.s.sol`, `tools/portal9-deploy`, `tools/portal9-broadcast`, `tools/portal9-rehearsal`, `tools/portal9-eventscan/eventscan.py`, `verify_batch.py`; runbook §3, §6.3 and its stop table, §8 | **DONE (`817341cb`)** |
| AF-181 | **Adding or replacing a price pool** (runbook §6.5): (1) an alert opens it (`p9:price-liquidity`, `p9:deeper-pool`; the brief's `p9:price-liquidity-warn` and `p9:route-thin` ~~are not emitted by the keeper at `0220297c`: AF-183~~ **exist since keeper run B11 (`3eb75d53`, `9aeb6415`; AF-184, AF-186), and `p9:price-liquidity` is critical when no other pool prices the quote since B12 (`0ec0f851`; AF-190)**); (2) a read-only re-measure with the enumeration on a temp config, recording the block, the admission table and the proposed band; (3) M decides; (4) `price_pools.py bundle --quote <Q>` → ONE `setPricePools` call, verified by `verify_batch.py` (the 1–3 pool rule, the primary a TWAP, at most one v4, never a v4 beside two TWAPs, the window floor, the band rule); (5) the post-execution check and a keeper pass; (6) ROUTES and the generated constants in a follow-up PR. No tool submits a transaction | runbook §6.5 | **DONE (`b0907906`)** |
| AF-182 | **Rehearsal and checks**: `tools/portal9-rehearsal --fresh all` with the clean keeper worktree (`0220297c`), Node 24: `tools/portal9-rehearsal --fresh all` on a fresh anvil 1.7.1 fork of Arc at 23,926,200 with a clean worktree of the keeper at `0220297c` (Node 24.21.0; `git worktree add`, removed after), 3 min 57 s, every step passed in one attempt: bundle 1 29 calls (2,338,555 gas), stage A 17 tx 38,232,544 gas and stage B 9 tx 5,386,836 gas (unchanged), `CheckPortal9` 256 / 0, the manifest 8 canaries (6 quotes + 2 baskets, 0 skipped), eight canary Safe transactions at nonces 3–10 (11.21–11.84M gas), the fund at 11 (6 transfers), `PORTAL9_CANARY_CONVERGED 8/8` after 100 blocks, the keeper's `rehearse-p9` `expectedLaunches` 8 (from the config's admitted quotes and baskets **at `0220297c`; from the manifest since B12, AF-192, AF-200**) = 8 discovered = the manifest's count, 30 passes, 0 refusals, 71 sends all proved, the claims at 12, the unpause at 13 (`nonce()` 14); the `.anvil` set regenerated (the WETH canary files removed, the manifest added, both anchor sheets regenerated against the fork), the predicted file byte-identical (runbook §9 (A12)); the checks in §6 | §6, §9 (A12) of the runbook | **DONE (`71afa269`)** |
| AF-183 | **Report only (keeper `0220297c`, site `f7618e8d`)**: every line that still says seven quotes at deploy, nine canaries, WETH at deploy or EURC on one pool (session log (am-9), the final report). Keeper: `keeper/scripts/rehearse-p9.ts:102` (comment), `keeper/test/rehearse-p9.test.ts:15, :17-18, :26, :33, :63, :139` (nine launches / seven quotes in its fixture and expectations), `keeper/docs/FOLLOWUP_2026-10-12.md:163, :171, :175`, `keeper/docs/GK-15_DRIVER.md:5` (five quotes incl. WETH); the keeper's `rehearse-p9` takes `expectedLaunches` from the config's admitted quotes and baskets, so it agrees with an unskipped manifest without a change (**run A13: the keeper's lines were fixed by B12 item 3, `f4f57519`, and the driver reads the manifest since B12 item 4, `dc11cd59`: AF-191, AF-192; the keeper side is DONE**). Site branch (`f7618e8d`; the monorepo at an older base, so its copies of this branch's files carry the pre-A12 lines): `contracts-portal9/script/CheckPortal9.s.sol:51, :334`; `script/Portal9ArcConstants.sol:123` (WETH admitted); `script/Portal9SafeBundle.s.sol:28`; `test/deploy/fork/ArgusV6DeployConfig.t.sol:28, :283, :306`; `test/deploy/fork/ArgusV6DeployScripts.t.sol:270, :723, :742, :768, :832, :834, :850, :852`; `docs/portal9/deploy/DEPLOY_RUNBOOK.md:116, :188, :189, :192, :196, :449, :515`; `docs/portal9/deploy/portal9-deploy-config.json:2` ("All seven quotes are admitted"); `docs/portal9/deploy/portal9-safe-bundle-canary-WETH.anvil.json`, `.md` (a WETH canary); `docs/portal9/POTATO_HANDOFF.md:54`; `docs/portal9/TOOLING_D1.md:12, :14, :31-32, :73`; `docs/portal9/V5.md:141`; `docs/portal9/DECISIONS_REGISTER.md:715, :1709, :1711, :1987, :2100`; `docs/portal9/DECISIONS_TREE.md:141, :317`; `docs/portal9/audit/AUDIT_CHANGELOG.md:223, :225`; `docs/portal9/audit/AUDIT_PACKAGE_DRAFT.md:207`; `tools/deploy-config/measure.py:148, :153, :856`; `tools/deploy-config/README.md:125, :127`; `tools/portal9-deploy:43`; `tools/portal9-eventscan/tests/test_eventscan.py:644, :655`; `tools/portal9-rehearsal:64, :262, :343, :407`; the spec copies v2.29 and v2.30 (11 lines each; v2.31 and v2.32 are not on that branch). The site spec itself (`docs/portal9/site/*.md`) pins none of the four (only `SITE_SPEC_FOR_POTATO.md:777` mentions a WETH seed; **re-checked in run A13 at `f7618e8d`, still the site tip: a grep for seven / nine / eight / six quotes or canaries, Safe tx nonces, `maxDeviation`, two TWAP pools, the fee-500 pool finds nothing in `docs/portal9/site/*.md` but that line and `APPENDIX_B_PR144_LOGIC.md:42`'s unrelated "eight rules"**). Not edited here (their branches) | — | ~~**OPEN** (keeper: M / the dev team; site: Potato)~~ **DONE in part (keeper: B12 `f4f57519`, `dc11cd59`; run A13) · OPEN (site: Potato)** |

**Every row that is not final after run A12:** §4.14's 21 rows plus AF-183 (report only: the keeper's and the site's
stale count lines; keeper M / the dev team, site Potato): 22 (M 11, Potato 9, Andrew 3). AF-48 stays WAITING (M), its
scope now the next hand-off tag (`script/` and `tools/deploy-config` changed in run A12).

**Every row's status after run A12** (AF-01…AF-183: 162 rows, counted as in §4.11):

| Status | Count | Since run A10's count (§4.15) |
|---|---|---|
| **DONE** | 135 | 128, + AF-176…AF-182 |
| **CLOSED** | 5 | unchanged |
| **DONE in part** | 4 | unchanged (AF-01, AF-28, AF-46, AF-123) |
| **INPUT** | 2 | unchanged (AF-47, AF-96) |
| **WAITING** | 2 | unchanged (AF-48, AF-130) |
| **OPEN** | 14 | 13, + AF-183 |


### 4.17 Run A13: keeper runs B11 and B12 reconciled, the manifest's chain and Safe, the hand-off tag (2026-10-25)

**Run A13** (`portal9/audit-final-1`, session (am-10); M's run-A13 brief, 2026-10-25) closes out the price-route work:
it reconciles keeper runs B11 and B12 (`portal9/audit-final-1-keeper` at **`14a9c77d`**, read with `git -C`; the twelve
commits named below all exist there; `keeper/HANDOFF.md` "Run B11 (2026-10-25)" and "Run B12 (2026-10-25)"), gives the
canary manifest the `chainId` and `safe` keeper run B12 asked for (its found #7), fixes the runbook lines B12 found
stale (#8), rehearses with the final keeper, and makes the hand-off tag **`portal9-audit-2026-10-25`** on this
branch's tip (local, not pushed). **`contracts-portal9/src` is unchanged** (`git diff 3fe7f7b7 HEAD --
contracts-portal9/src` empty; the 18 predicted addresses stand); `tools/portal9-deploy` changed again (item 1), so the
tag's audit scope is the tree at its commit: `src/` identical to `3fe7f7b7`'s, `script/` and `tools/deploy-config`
as changed by runs A12 and A13. The site tip is still **`f7618e8d`** (run C7). Nothing pushed; no earlier tag moved;
the root `SESSION_LOG.md` untouched; `~/argus/p9-af-keeper` and `~/argus/p9-af-site` read only (the rehearsal used a
clean temporary worktree of the keeper at `14a9c77d`, removed at the end).

**Keeper run B11** (`0220297c` → `382950ed`; the price-route monitoring gaps run A11 found; M's rulings of 2026-10-25 as
context): one commit per item, keeper only, no RPC call in any test.

| ID | Item | Change (the keeper's; `keeper/HANDOFF.md` "Run B11") | Where | Status |
|---|---|---|---|---|
| AF-184 | **`p9:price-liquidity-warn:<quote>:<pool>`** (warn): active while a route pool's measured liquidity is under `warnRatio` × its `minLiquidity`, beside the floor alert; `warnRatio` from the monitor file, default 1.5, refused unless above 1 and at most 100 | B11 item 1 (A11 (a)) | **DONE (keeper `3eb75d53`)** |
| AF-185 | **Candidates on every configured venue:** for a quote with no registered pool of the same kind, every configured factory's QUOTE/USD pool at every configured tier, for every USD quote the registry admitted (the cursored `quotes` stream of `QuoteAdmitted` logs), each candidate bound to its venue kind's reader (a missing or wrong-mode binding is a configuration error, never a skip); `priceFactories` gains `{ "kind": "v4", "manager" }`: the PoolManager's hookless pools from its `Initialize` logs (`v4-pools:<manager>` stream, bounded backfill, a hooked pool never recorded). New `src/modules/p9/monitor-route.ts` | B11 item 2 (A11 (b), (c), (e)) | **DONE (keeper `c06397f7`)** |
| AF-186 | **Pools compared in dollars:** a v3/CL pool by its TVL, a v4 pool by its in-range notional (±2 %, 198 ticks each way), both at the route's primary price; `p9:deeper-pool:<quote>:<pool>` keeps its key (dollars, any approved venue, v4 included); new **`p9:route-thin:<quote>`** (warn): fewer than 3 route pools and a candidate over `routeThinUsd` (default 30000) in price agreement with the primary within the quote's `maxDeviationBps` (band 0: the `twapGuard` band's `warnBps`, else 100 bps) | B11 item 3 (A11 (d)) | **DONE (keeper `9aeb6415`)** |
| AF-187 | **Every admitted non-USD token quote's route is checked, launched or not** (a revoked quote left alone; no router read for an unlaunched quote), at most every `routeCheckBlocks` blocks (default 600, about 5 min), keyed on the quote's last `prices:<quote>` block so a failed check is retried next pass; a launched quote's TWAP guard still runs every pass | B11 item 4 (A11 (f)) | **DONE (keeper `b004d36e`)** |
| AF-188 | **The monitor file's keys and the example:** `warnRatio`, `routeThinUsd`, `routeCheckBlocks`, the v4 manager venue; `deploy/p9-monitor.json.example` with the production `priceFactories` (v3 `0xf0db…3918` tiers 100/500/3000/10000, CL `0xb89D…1d03` spacings 1/10/50/100/200/2000, v4 manager `0x8366…0951`); `deploy/EXAMPLES.md`; §6's Portal 9 alert table (the new keys `p9:price-liquidity-warn`, `p9:route-thin`, `p9:monitor-error:quotes`, `p9:monitor-error:v4-pools:<manager>`; each asks the operator to open runbook §6.5: the Safe decides, the keeper never sends). Checks at `382950ed`: typecheck clean, `npm test` 760 / 759 / 1 skipped, `test:a6` 1/1, `handoff-check` in three modes | B11 item 5; the B11 record `382950ed` | **DONE (keeper `030c283f`, `382950ed`)** |

**Keeper run B12** (`382950ed` → `14a9c77d`; four follow-ups from B11 and run A12):

| ID | Item | Change (the keeper's; `keeper/HANDOFF.md` "Run B12") | Where | Status |
|---|---|---|---|---|
| AF-189 | **v4 pools that predate Portal 9:** each v4 `priceFactories` entry takes `v4FromBlock` (default **1,948,056**, the PoolManager's first block on Arc, `V4_POOL_MANAGER_FIRST_BLOCK`; the source checked against seven contracts-ark files, none disagreeing); the `v4-pools:<manager>` stream starts there; the backfill stays bounded (at most 8 chunks per pass; a chunk the monitor's 1,000 blocks unless the RPC pool's effective `eth_getLogs` range allows more, at most 10,000), the cursor committed per chunk; `/status` `v4Pools[]` shows `cursor`, `remainingBlocks`, `caughtUp`, `passesLeft`; the example carries `"v4FromBlock": "1948056"`. **The first backfill: about 3,230 passes (about 27 h at the 30 s pass cadence) at the default 1,000-block chunk, about 324 at a 10,000-block range (about 2.7 h)**, from an estimated head of about 27.8 M; ~~it should run during the keeper's `SEND=0` shadow period, before deploy day~~ (AF-197; the hand-off documents). **Corrected 2026-10-26 (run A14, AF-205):** it cannot run before deploy day (the monitor exists only with `p9.yaml` not `OFF`, which `handoff-check --pre-deploy` refuses); it starts when Portal 9 goes to `MONITOR` right after stage B: AF-197 | B12 item 1 (B11 found #4) | **DONE (keeper `be0953e0`)** |
| AF-190 | **The floor alert's severity:** `p9:price-liquidity:<quote>:<pool>` keeps its key and is **critical** when no other route pool of the quote is above its own floor (the registry then refuses to price the quote), **warn** while another still prices it; escalates and de-escalates with the other pools | B12 item 2 (B11 found #1) | **DONE (keeper `0ec0f851`)** |
| AF-191 | **Six quotes and eight canaries in the keeper** (AF-183's keeper side): `scripts/rehearse-p9.ts:101-102`, `test/rehearse-p9.test.ts` (six admitted quotes plus two baskets, WETH present but not admitted; a seven-quote binding still gives nine), `HANDOFF.md:119`, `:205-206`, §6's header recount, `docs/GK-14_REPORT.md:29`; dated notes in `docs/FOLLOWUP_2026-10-12.md`, `docs/GK-15_DRIVER.md`, `docs/POTATO_HOST_HANDOFF_DRAFT.md` | B12 item 3 (B11 item 8) | **DONE (keeper `f4f57519`)** |
| AF-192 | **The rehearsal driver reads the canary manifest:** `scripts/rehearse-p9.ts` takes the launches to expect from `portal9-canary-manifest<variant>.json` when one exists (`canaryManifestPath`: an optional eighth CLI argument, else `PORTAL9_CANARY_MANIFEST`, which `tools/portal9-rehearsal` exports, else the sibling of the predicted file; a named manifest that is missing refuses, a missing sibling means none) and from the config's admitted quotes and baskets only then (`configPopulation`); `manifestPopulation` matches this branch's writer (`canary_manifest`, `nonce_plan`, `drop_canary`, `load_manifest`) field for field and refuses a manifest of another chain, Safe or config (`chainId` / `safe` when present, the quotes' addresses, the names, the nonce plan, the counts); on chain the launched tokens must be exactly the manifest's; the report records `expectedLaunchesFrom`, `canaryManifest`, `canaries`, `skippedCanaries`, `droppedCanaries`. Checks at `dc11cd59`: typecheck clean, `npm test` **776 / 775 / 1 skipped**, `test:a6` 1/1, `handoff-check` in three modes | B12 item 4 (run A12's found #2); the B12 records `432ded6b`, `14a9c77d` | **DONE (keeper `dc11cd59`)** |

**Keeper runs B11 and B12, found and not fixed** (M's decisions; each a keeper change if M wants it):

| ID | Finding | What it means | Where | Status |
|---|---|---|---|---|
| AF-193 | **A v4 pool's "in-range notional" assumes its in-range liquidity spans the whole ±2 % window** (`V4_DEPTH_TICKS` 198): a narrower position is overstated, never understated; TVL (v3/CL) and depth (v4) are different measures by construction, as run A11's brief specified | A v4 candidate can look deeper than it is for `p9:deeper-pool` / `p9:route-thin`; both alerts only ask M to look, and runbook §6.5's re-measure scores the pool again before any Safe decision | B11 found #2 | **OPEN** (M: accept as is, or a keeper change to read the position's actual range) |
| AF-194 | **The price-agreement band when `maxDeviationBps` is 0** (a single-source quote, PRICE-1): the `twapGuard` band's `warnBps` is used when configured, else `ROUTE_AGREEMENT_FLOOR_BPS` (100 bps); without the fallback EURC's fee-500 pool could never have qualified | A route-thin candidate for a band-0 quote is judged at 100 bps unless the monitor file says otherwise; EURC now has band 25 (DR-C-108), so ~~today only ARGUS is band 0~~ **corrected 2026-10-26 (run A14, AF-204): the committed config has XAUM, ARGUS and GBPA each on one pool with `maxDeviationBps` 0 (WETH too, once admitted), so three deploy-time quotes take the fallback** | B11 found #3 | **OPEN** (M: keep the fallback, or set `twapGuard` bands per quote in the monitor file) |
| AF-195 | **A v4 pool against the native currency (address 0) is not a candidate**: the USD set is the registry's `isUsd` quotes, and a candidate's venue must be approved in the registry (`priceVenues`) | No route can be proposed through a native-currency v4 pool; approving a venue is itself a Safe decision, and Arc's native currency is USDC, whose ERC-20 face `0x3600…` is a registry quote | B11 found #5 | **OPEN** (M: accept by design, or ask for native-pair candidates mapped to the USDC quote) |
| AF-196 | **An unlaunched quote's TWAP guard runs with its route check** (at most every `routeCheckBlocks`, default 600 blocks), not every pass; a launched quote's runs every pass as before | A band breach on a quote with no launch is seen within about 5 min, not 30 s; nothing trades on it until it launches | B11 found #7 (the brief's #6) | **OPEN** (M: accept, or lower `routeCheckBlocks`) |
| AF-197 | **The v4 backfill:** its pass count (about 3,230 at the default chunk, about 324 at a 10,000-block range) rests on an estimated head (no RPC call in B12), and **the route alerts do not say the backfill is incomplete** (`/status` `v4Pools[].caughtUp` does): a `p9:deeper-pool` or `p9:route-thin` for a pool initialised late in the range appears when the backfill reaches it | ~~Run the backfill during the keeper's `SEND=0` shadow period, before deploy day, and read `passesLeft` in `/status`; the hand-off documents say so (item 6)~~ **Corrected 2026-10-26 (run A14, AF-205):** it cannot run in the `SEND=0` shadow before deploy day: the backfill runs inside the Portal 9 monitor (keeper `src/modules/p9/monitor-runner.ts:36`, the `v4-pools:<manager>` target), monitors exist only when `p9.yaml` is not `OFF` (`src/processes/crank.ts:89-95`), the P9 runtime needs the deployed addresses, and `handoff-check --pre-deploy` refuses `p9.yaml` `MONITOR` / `CRANK` (`scripts/handoff-check.ts:216-219`; all read at `14a9c77d`). **It starts when Portal 9 goes to `MONITOR` right after stage B** (runbook §10): at a 10,000-block `eth_getLogs` range (about 324 passes, about 2.7 h) it can finish before 12.7; at the default 1,000-block chunk (about 3,230 passes, about 27 h) the route alerts are incomplete until it does (`/status` `v4Pools[].caughtUp`, `passesLeft`); `KEEPER_RPC_CAPS` can only lower the range. The hand-off documents corrected (`POTATO_HANDOFF.md`, `PORTAL9_SCOPE_AND_HANDOFF.md`, AF-189, AF-201) | B12 found #1, #2 | **OPEN** (M / the keeper's operator: the `MONITOR` step's range, 10,000 blocks if the RPC pool allows it, so the backfill finishes before 12.7; a keeper change if the alerts should carry `caughtUp`) |

**This run's own items** (contracts, tooling, docs):

| ID | Item | Change | Where | Status |
|---|---|---|---|---|
| AF-198 | **The canary manifest names its chain and Safe** (keeper run B12 found #7): `canary_manifest` writes `chainId` and `safe` from the config (`manifest_identity`: a positive integer and a non-zero address, never typed or defaulted; the production config holds null until the Safe exists, so no manifest before it); `bundle --rpc-url` checks them against the RPC's `eth_chainId` and every canary batch's `chainId` / `createdFromSafeAddress` before writing (`manifest_identity_problems`, refused by name); `load_manifest(path, cfg)` requires both keys and refuses a manifest whose `chainId` or `safe` is not the config's (case-insensitive), so an A12 manifest without them is refused; `canary-manifest --drop` keeps them; `print_plan` shows them. The keeper's driver at `14a9c77d` already checks both when present (`manifestPopulation`): its test file passes 12 / 12 in the clean worktree, and the rehearsal's report (AF-200) is its acceptance of the regenerated `.anvil` manifest. Tests: `test_portal9_deploy.py` `CanaryManifest` `test_A13_*` (5, one added with the regenerated set); mutants `deploytools-a13.json` (8). Runbook header and 12.2 row | `tools/portal9-deploy`, `test_portal9_deploy.py`, `tools/mutate/py-mutants/deploytools-a13.json`, the runbook | **DONE (`141ac79f`; the regenerated `.anvil` manifest in AF-200's commit)** |
| AF-199 | **Runbook lines that predate keeper run B12** (its found #8): §6.3's "Before 12.7, tell the keeper's operator" lines (the skipped-quote path and step 5's dropped-canary path) and the 12.7 row said the keeper's `rehearse-p9` takes its expected launches from the config's admitted quotes and baskets; since B12 (`dc11cd59`) it takes them from the manifest and refuses a manifest of another chain, Safe or config. The old text struck through, the new dated; `AUDIT_CHANGELOG.md` (am-9)'s AF-183 paragraph carries the dated note; runbook §9 (A12)'s record of the `0220297c` driver is kept as written | runbook §3 row 12.7, §6.3; `AUDIT_CHANGELOG.md` (am-9) | **DONE (`a4464b38`)** |
| AF-200 | **Rehearsal with the final keeper** (runbook §9 (A13)): `tools/portal9-rehearsal --fresh all` on a fresh anvil 1.7.1 fork of Arc at 23,926,200 with a clean temporary worktree of the keeper at `14a9c77d` (Node 24.21.0; `git worktree add`, `npm ci`, removed after). Two attempts: the first stopped at step `usdc` on the official host's `-32603 internal error` at the fork's first account fetch (anvil stopped, its state removed); the second (01:50–01:54 UTC, 3 min 53 s) passed every step: stage A 17 tx 38,232,544 gas, stage B 9 tx 5,386,836 gas (unchanged), `CheckPortal9` 256 / 0, the manifest 8 canaries (6 quotes + 2 baskets, 0 skipped) **with `chainId` 5042 and `safe` `0xa9bf…95c5`**, eight canary Safe transactions at nonces 3–10 (11.21–11.84 M gas), the fund at 11, 240 trades, `PORTAL9_CANARY_CONVERGED 8/8` after 100 blocks, **the keeper's driver `expectedLaunchesFrom` `manifest`, 8 expected = 8 discovered, 30 passes, 0 refusals, 71 sends all proved** (all five duties on each launch), the claims at 12, the unpause at 13 (`nonce()` 14). Committed: the manifest (the two fields; nothing else changed), the keeper report (the driver's population fields), the log. Not committed: the regenerated canary and fund batches and sidecars, which differed from A12's only in fork-time values (the launch deadline, the price-dependent amounts the fork's clock moves, the terms hash, hence the checksums), so A12's files, both anchor sheets and `test_runbook.py`'s pin stand; the anvil config restored (the run writes the created Safe into it); the predicted file byte-identical | runbook §9 (A13); `portal9-canary-manifest.anvil.json`, `portal9-keeper-rehearsal.anvil.json`, `portal9-rehearsal-log.anvil.txt` | **DONE (`31e0c4fd`)** |
| AF-201 | **The hand-off tag `portal9-audit-2026-10-25`** (annotated, local, not pushed) on this branch's tip after run A13's records commit (the tag message gives the hash; `git rev-parse portal9-audit-2026-10-25^{}`): contracts head = that commit, keeper `14a9c77d` (run B12), site `f7618e8d` (run C7), spec v2.32, changelog (am-10); `contracts-portal9/src` identical to `3fe7f7b7`'s (`portal9-audit-2026-10-19`), **`script/` and `tools/deploy-config` changed (runs A12, A13)**, so its audit scope includes them; it supersedes `portal9-audit-2026-10-21` (on `origin`, not moved; nor `-10-19`, `-10-14`); the rows still WAITING, INPUT or OPEN with owners are in its message. The hand-off documents (`POTATO_HANDOFF.md`, `PORTAL9_SCOPE_AND_HANDOFF.md`, the three documents that name the tag, `DECISIONS_TREE.md` §6, the deploy-scripts report's `$AUDIT`, §1 here, AF-48 / AF-174 / AF-175) name the new heads and the tag, and **the keeper's first v4 backfill** (about 3,230 passes, about 27 h, at the default 1,000-block chunk; about 324 at a 10,000-block range; ~~to run during the keeper's `SEND=0` shadow period, before deploy day~~ **corrected 2026-10-26 (run A14, AF-205): it starts when Portal 9 goes to `MONITOR` after stage B; AF-197**: AF-189, AF-197) | the hand-off documents; `AUDIT_CHANGELOG.md` (am-10); `AUDIT_TEST_INDEX.md` §35; the session log (am-10) | **DONE (the records commit, session (am-10))** |

**Every row that is not final after run A13:** §4.14's 21 rows, less nothing, plus AF-183 (now the site's lines only:
Potato) and the five keeper residuals AF-193…AF-197 (M): **27** (M 15, Potato 9, Andrew 3). AF-48 stays WAITING (M), its
scope the tag `portal9-audit-2026-10-25` (AF-201).

| Row | Status | Owner |
|---|---|---|
| AF-01 | DONE in part · INPUT | Potato (the three independent signing services' addresses, §4.8 #1) |
| AF-28 | DONE in part · INPUT | M (one green hosted keeper run; billing, AF-46's runner) |
| AF-46 | DONE in part · INPUT | M (the runner for the hosted contract jobs) |
| AF-47 | INPUT | Andrew (`R2`'s tests, evidence files, logs, Slither report) |
| AF-48 | WAITING | M (manages the external audit; scope: the tree at `portal9-audit-2026-10-25`) |
| AF-96 | INPUT | Potato (the treasury key holders, §4.8 #2) |
| AF-123 | DONE in part · WAITING | Andrew's round 4 (the full portal list with `ARC_RPC_URL`) |
| AF-125 | OPEN (a standing rule until deploy) | M |
| AF-126 | OPEN | Potato (the Safe, §4.8 #3; then the production predictions) |
| AF-127 | OPEN | M |
| AF-128 | OPEN (only if the bond refresh is switched on) | M |
| AF-130 | WAITING | Andrew's round 4, or the CI `image` job once hosted CI runs (AF-28) |
| AF-131 | OPEN (accepted as is; M may veto) | M |
| AF-132 | OPEN (at the merge) | Potato |
| AF-133 | OPEN | Potato |
| AF-134 | OPEN (the port implements the fallback) | Potato |
| AF-135 | OPEN | Potato (M for disclosures) |
| AF-161 | OPEN (accepted as is; M may veto) | M |
| AF-163 | OPEN (deploy-day values) | Potato |
| AF-170 | OPEN (accepted) | M |
| AF-171 | OPEN (accepted, by design) | M |
| AF-183 | DONE in part (keeper) · OPEN (the site's stale count lines) | Potato |
| AF-193 | OPEN (the v4 in-range notional's ±2 % span) | M |
| AF-194 | OPEN (the band fallback at `maxDeviationBps` 0) | M |
| AF-195 | OPEN (no native-currency v4 candidates) | M |
| AF-196 | OPEN (an unlaunched quote's TWAP guard at the route cadence) | M |
| AF-197 | OPEN (the backfill: run it in the `SEND=0` shadow period; the alerts' silence about it) | M / the keeper's operator |

By owner: M 15 (AF-28, AF-46, AF-48, AF-125, AF-127, AF-128, AF-131, AF-161, AF-170, AF-171, AF-193…AF-197), Potato 9
(AF-01, AF-96, AF-126, AF-132, AF-133, AF-134, AF-135, AF-163, AF-183), Andrew 3 (AF-47, AF-123, AF-130). WAITING or INPUT
(for the tag's message): AF-01, AF-28, AF-46, AF-47, AF-48, AF-96, AF-123, AF-130 (unchanged since run A9).

**Every row's status after run A13** (AF-01…AF-201: 180 rows, counted as in §4.11):

| Status | Count | Since run A12's count (§4.16) |
|---|---|---|
| **DONE** | 148 | 135, + AF-184…AF-192, AF-198…AF-201 |
| **CLOSED** | 5 | unchanged |
| **DONE in part** | 5 | 4, + AF-183 (the keeper side done; the site's lines OPEN, Potato) |
| **INPUT** | 2 | unchanged (AF-47, AF-96) |
| **WAITING** | 2 | unchanged (AF-48, AF-130) |
| **OPEN** | 18 | 14, − AF-183, + AF-193…AF-197 |
### 4.18 Run A14: the preflight after bundle 1, the stale hand-off lines, the hand-off tag (2026-10-26)

**Run A14** (`portal9/audit-final-1`, session (am-11); M's run-A14 brief, 2026-10-26) acts on a hand-off review: one
tooling defect (the preflight after bundle 1) and the stale lines the review found, then the new hand-off tag
**`portal9-audit-2026-10-26`** on this branch's tip (local, not pushed; `portal9-audit-2026-10-25` not moved).
**`contracts-portal9/src` is unchanged** (`git diff 3fe7f7b7 HEAD -- contracts-portal9/src` empty; the 18 predicted
addresses stand) and so is `script/`; `tools/deploy-config` changed (item 1) and `tools/portal9-broadcast` in text only
(item 2d), so the tag's audit scope is the tree at its commit. Keeper `14a9c77d` and site `f7618e8d` are unchanged
(read with `git -C`; the rehearsal and the keeper checks used a clean temporary worktree of `14a9c77d`, removed at the
end). RPC: `ARC_RPC_URL` (the official host, taken from `rpc.py`'s `OFFICIAL_ENDPOINTS`, never typed) on anvil's argv and
through `--rpc-url arc`; no broadcast, nothing pushed; the root `SESSION_LOG.md` untouched.

| ID | Item | Change | Where | Status |
|---|---|---|---|---|
| AF-202 | **The preflight after bundle 1** (the defect): runbook §3.2's freshness extension (`remeasure.py extend`, `approve --by M --extension`, then `preflight.py --rpc-url arc --rpc-url-2 arc2`, "PASSED again") could never pass, because `preflight.py` refused any Safe whose `nonce()` was not 0 ("it has executed a transaction before bundle 1 (gate check 15)") with no extension exemption; the AF-110 tests checked only that the freshness refusal went away. **Design:** `--safe-nonce N` (default 0, the meaning of `tools/portal9-deploy check --safe-nonce N`); `expected_safe_nonce(n, approval)` returns the `nonce()` the live check expects: N above 0 **only** when the approval record beside the config (`remeasure.load`, the file `approval_for` names) is an extension approval (`approve --extension` wrote `extension`), else 0 with a refusal by name (a normal approval, no approval, a rehearsal config whose approval DEPLOY-15 skips, an unreadable file, or a negative N); `live_problems(..., safe_nonce)` then requires `nonce() == N` exactly (the mismatch names the resume: read `nonce()` again and pass the live value; the extension approval stands); the nonce-0 message and every other live check are unchanged; the sha256, value-band and extension-value checks still run beside it, so an extension approval of a changed file is still refused. Tests `test_remeasure.py` `A14PreflightSafeNonce` (5): the extension passes at N (through `live_problems` and `main`, the only refusal left the stub's creation transaction); a normal approval at N > 0 is refused and still reports `nonce() is N, not 0`; a live nonce that differs from N (3, 5, 0 against 4); nonce-0 behaviour unchanged (`--safe-nonce 0`, no option, a negative N); no approval, the rehearsal config and an unreadable approval. Mutants `deploytools-a14.json` (7: the live check ignores N, the gate inverted, the gate removed, N passed through with the refusal printed, the negative check, `main` bypassing the gate, no approval letting N through) and `deploytools.json` F17 re-pointed at the new line: **8 / 8 KILLED**. Runbook §3.2 (the block reads N from `nonce()` with `cast`, `--safe-nonce "$N"`; the text), §2; the deploy-scripts report §5.3 step 1; `tools/deploy-config/README.md` (a section). Rehearsed end to end on the fork (AF-207) | `tools/deploy-config/preflight.py`, `test_remeasure.py`, `tools/mutate/py-mutants/deploytools-a14.json`, `deploytools.json`; runbook §2, §3.2; the report; the README | **DONE (`327dd934`)** |
| AF-203 | **The stale lines a hand-off review found** (docs; `tools/portal9-broadcast` text only), old text struck through, the new dated run A14: (a) the runbook header and §1 row 16 name `portal9-audit-2026-10-26` and say the hash is `git rev-parse <tag>^{}` (it cannot be written into the tagged commit); (b) the cites for the 40-hex refusal and `AUDITED_PATHS`: `tools/portal9-deploy:330-331` and `:307-309` at this head (row 16, `POTATO_HANDOFF.md` row 5, `DECISIONS_TREE.md` §6, AF-48, AF-175; by name if they move again); (c) §6.4's last paragraph and §6.5 step 1: the warn-level route alerts exist since keeper run B11 (`3eb75d53`, `9aeb6415`), `p9:price-liquidity` critical when no other route pool prices the quote since B12 (`0ec0f851`), final keeper `14a9c77d`; (d) the 12.5 row's gate list (the manifest's `fund.nonceAfter`, 12) and `tools/portal9-broadcast`'s usage line and `require_safe_nonce` docstring (text only; the default was already the manifest's `fund.nonceAfter`); (e) step 6's bundle-1 gas **2,338,555** for the 29 calls (2,524,016 was run A6's 31); (f) §5 item 4 reads `PORTAL9_SAFE_NONCE` from the manifest's `claims.nonceAfter` (13 with eight canaries); (g) row 17: ~$3,360 for eight by the same rule; (h) the deploy-scripts report §5.3's step bodies and Safe-transaction paragraph at the eight-canary, manifest-driven values (nonces 3–10, fund 11 / 12, claims 12 / 13, unpause 13 / 14; `--safe-nonce 12`, `PORTAL9_SAFE_NONCE` 12, `CONVERGED` N/N = 8/8, `check --safe-nonce 13`), its "kept as written" sentence struck. **The sweep** (seven quotes, nine canaries, WETH at deploy, EURC on one pool, nonces 3–11 / 12 / 13 / 14, `67caa621` / `portal9-audit-2026-10-21` as current, outside struck text and dated records): fixed `AUDIT_PACKAGE_DRAFT.md` step 4, `DECISIONS_TREE.md` and `DECISIONS_REGISTER.md`'s DR-OPS-10 summaries and heading, `REQUIREMENTS.md` R-QR-4's ruling note, the report's fork-test summary line, the runbook header's AF-12 line; the remaining hits are dated rehearsal records (runbook §9 (final) and earlier, `PORTAL9_SCOPE_AND_HANDOFF.md`'s (final) table), phase reports and dated run notes, listed in the session log (am-11) | the runbook, `PORTAL9_DEPLOY_SCRIPTS_REPORT.md`, `POTATO_HANDOFF.md`, `DECISIONS_TREE.md`, `DECISIONS_REGISTER.md`, `REQUIREMENTS.md`, `AUDIT_PACKAGE_DRAFT.md`, `tools/portal9-broadcast` | **DONE (`0174e008`)** |
| AF-204 | **The band-0 quotes and their `twapGuard` venues** (item 2i): AF-194 said "today only ARGUS is band 0"; the committed config has **XAUM, ARGUS and GBPA** each on one pool with `maxDeviationBps` 0 (WETH too, once admitted). §4.8 row 8 and `OPEN_QUESTIONS_FOR_POTATO.md` Q-17 said "EURC's and ARGUS's second venues"; EURC has two TWAP pools since run A12, so the one-pool quotes needing a guard venue are XAUM, ARGUS and GBPA (WETH once admitted). **No repo file names a guard venue for XAUM, GBPA or WETH.** What the committed files hold: no second TWAP pool for any of them (the config lists one route pool each: XAUM v3 `0x5E82…8A52`, ~~GBPA Aero `0x6F30…96FC`, WETH Aero `0x5e93…02AE`~~ **corrected 2026-10-27 (run A17, AF-262): GBPA Aero Lite `0x5e93…02AE`, WETH Aero Lite `0x6F30…96FC`**, ARGUS v3 `0x6A3b…1e02`; run A12's enumeration found every non-route candidate not eligible at the pin: cardinality ≤ 1, dust, or a v4 cross-check); hookless Uniswap v4 QUOTE/USDC pools in `portal9-v4-pools.json` (candidates, no committed depth): **XAUM 16, GBPA 3, WETH 20** (ARGUS 132). Corrections dated in AF-194, §4.8 row 8, Q-17 | AF-194, §4.8 row 8, Q-17 | **OPEN** (M: ~~which venue, if any, guards XAUM, ARGUS, GBPA and later WETH; none added~~ **updated 2026-10-27, run A18, AF-269: the keeper chooses the venue itself since run B14 (`f880b531`), for every one-pool quote, admitted at deploy or later; what is left for M is the band on deploy day (AF-29; `handoff-check --post-deploy` refuses without it) and whether to accept the choices AF-264 computes (EURC and ARGUS v4-only, XAUM none) or pin a venue**) |
| AF-205 | **The v4 backfill's timing** (item 2j): `POTATO_HANDOFF.md`, `PORTAL9_SCOPE_AND_HANDOFF.md`, AF-189, AF-197 and AF-201 said to run the keeper's first v4 backfill in the `SEND=0` shadow before deploy day. It cannot: the backfill runs inside the Portal 9 monitor (keeper `src/modules/p9/monitor-runner.ts:36`, the `v4-pools:<manager>` target), monitors exist only when `p9.yaml` is not `OFF` (`src/processes/crank.ts:89-95`), the P9 runtime needs the deployed addresses, and `handoff-check --pre-deploy` refuses `p9.yaml` `MONITOR` / `CRANK` (`scripts/handoff-check.ts:216-219`; all read at `14a9c77d` with `git -C`). It starts when Portal 9 goes to `MONITOR` right after stage B (runbook §10): at a 10,000-block `eth_getLogs` range (about 324 passes, about 2.7 h) it can finish before 12.7; at the default 1,000-block chunk (about 3,230 passes, about 27 h) the route alerts are incomplete until it does (`/status` `v4Pools[].caughtUp`); `KEEPER_RPC_CAPS` can only lower the range. Dated corrections in the five places; AF-197's status carries it | `POTATO_HANDOFF.md`, `PORTAL9_SCOPE_AND_HANDOFF.md`, AF-189, AF-197, AF-201 | **DONE (`0174e008`)**; the operational item stays AF-197 (OPEN) |
| AF-206 | **The keeper shadow length C3** (item 2k): `DECISIONS_REGISTER.md` DR-OPS-20 item 1 records M's ruling (72 h as three 24 h windows with at least one GK restart); no contracts-branch document still calls C3 open (`POTATO_HANDOFF.md`'s cutover notes and `PORTAL9_DECISIONS_CHANGELOG.md` already carry the 72 h). The keeper's own documents still do: `keeper/HANDOFF.md` §D row C3 ("open (Potato with M)") and `keeper/docs/CUTOVER_RUNBOOK.md` §A.1 ("Open item C3 … neither figure is chosen here") at `14a9c77d`: report only, for a keeper run | the keeper branch | **OPEN** (keeper: M / the dev team; a keeper run records the ruling in HANDOFF §D row C3 and CUTOVER_RUNBOOK §A.1) → **DONE (keeper run B13 `eff39bfd`, 2026-10-26: HANDOFF step 5, step 6, the audit-final row and §D row C3, and the runbook §A.1 carry the 72 h ruling; reconciled in run A15, AF-231)** |
| AF-207 | **The checks and the rehearsal** (item 3; §6 "Run A14's checks", runbook §9 (A14)): `forge build --force -D warnings` 342 files ok (1,468.5 s solc, 1,471 s wall, max resident 9.09 GB); `make test` 71 suites 693 / 693 (269 s); `make ci` passes (401 s; session-log, build, sizes unchanged, test 693 / 693 in 257 s, reqs-strict, audit-index 869 rows 0 misses at `0174e008`, pytests 467: deploy-config 367, eventscan 64, crank replay 6, check-reqs 18, mutate 12); `make test-fork` 26 suites 199 / 199 in the first pass (169 s; `ARC_RPC_URL` the official host); `tools/check-reqs --strict` PASS 119 / 119, 32 / 32; `make audit-index` 874 rows, 0 misses at the records commit; `make mutate-check` 40 lists, 461 mutants; `pymutate --check` 12 lists, **272** mutants (`deploytools-a14.json`'s 7 new); the 8 A14 mutants run: 8 / 8 KILLED; `make session-log` ok (`90ece721`); the keeper in a clean worktree of `14a9c77d` (Node 24.21.0): typecheck clean, `npm test` 776 / 775 / 0 / 1 skipped (90 s); the site's `recompute-selectors-c6.py` against this build's `out/`: 79 checked, 0 not matching; `git diff 3fe7f7b7 HEAD -- contracts-portal9/src` empty, `script/` unchanged since `portal9-audit-2026-10-25`, the 18 predicted addresses byte-identical. **The rehearsal** (runbook §9 (A14)): three attempts on fresh forks, the first two stopped at `usdc` on the official host's `-32603` (the host under bursts), the third at `--compute-units-per-second 25` passed every step in 3 min 51 s (stage A 38,232,544 gas, stage B 5,386,836, `check` 256 / 0, the manifest byte-identical, eight canaries at nonces 3–10, 240 trades, converged 8/8, the keeper's driver 8 = 8, 30 passes, 71 sends proved, claims 12, unpause 13, `nonce()` 14); **then the extension end to end at `nonce()` 14** in a temp copy of the `.anvil` config: `extend` moved `measuredAtBlock` alone, `approve --extension` recorded it, `remeasure check` PASSED, `preflight.py --safe-nonce 14` accepted the option (and refused it by name with a normal approval), the in-process live Safe checks against the fork listed no nonce refusal at 14 and exactly `nonce() is 14, not 0` at 0. Committed from the rehearsal: the log only (the batches, the keeper report and the anvil config differed in fork-time values only; the manifest and predicted file not at all) | §6; runbook §9 (A14); `portal9-rehearsal-log.anvil.txt` | **DONE (`8fb56356`; the checks at `0174e008` and the records commit)** |
| AF-208 | **The hand-off tag `portal9-audit-2026-10-26`** (annotated, local, not pushed) on this branch's tip after run A14's records commit (its hash: `git rev-parse portal9-audit-2026-10-26^{}`, the tag message, the session log (am-11)): contracts head = that commit, keeper `14a9c77d` (run B12), site `f7618e8d` (run C7), spec v2.32, changelog (am-11); `contracts-portal9/src` identical to `3fe7f7b7`'s; the paths changed since `portal9-audit-2026-10-25`: `tools/deploy-config` (AF-202), `tools/portal9-broadcast` (text, AF-203) and the documents; it supersedes `portal9-audit-2026-10-25` (local, not moved; nor `-10-21`, `-10-19`, `-10-14`); the rows still WAITING, INPUT or OPEN with owners in its message. The hand-off documents (`POTATO_HANDOFF.md`, `PORTAL9_SCOPE_AND_HANDOFF.md`, the three documents that name the tag, `DECISIONS_TREE.md` §6, the deploy-scripts report's `$AUDIT`, the runbook header and row 16 (AF-203), §1 here, AF-48 / AF-174 / AF-175) name the new tag | the hand-off documents; `AUDIT_CHANGELOG.md` (am-11); `AUDIT_TEST_INDEX.md` §36; the session log (am-11) | **DONE (the records commit, session (am-11))** |

**Every row that is not final after run A14:** §4.17's 27 rows plus AF-204 (M) and AF-206 (keeper: M / the dev team):
**29** (M 17, Potato 9, Andrew 3). AF-48 stays WAITING (M), its scope the tag `portal9-audit-2026-10-26` (AF-208).

| Row | Status | Owner |
|---|---|---|
| AF-01 | DONE in part · INPUT | Potato (the three independent signing services' addresses, §4.8 #1) |
| AF-28 | DONE in part · INPUT | M (one green hosted keeper run; billing, AF-46's runner) |
| AF-46 | DONE in part · INPUT | M (the runner for the hosted contract jobs) |
| AF-47 | INPUT | Andrew (`R2`'s tests, evidence files, logs, Slither report) |
| AF-48 | WAITING | M (manages the external audit; scope: the tree at `portal9-audit-2026-10-26`) |
| AF-96 | INPUT | Potato (the treasury key holders, §4.8 #2) |
| AF-123 | DONE in part · WAITING | Andrew's round 4 (the full portal list with `ARC_RPC_URL`) |
| AF-125 | OPEN (a standing rule until deploy) | M |
| AF-126 | OPEN | Potato (the Safe, §4.8 #3; then the production predictions) |
| AF-127 | OPEN | M |
| AF-128 | OPEN (only if the bond refresh is switched on) | M |
| AF-130 | WAITING | Andrew's round 4, or the CI `image` job once hosted CI runs (AF-28) |
| AF-131 | OPEN (accepted as is; M may veto) | M |
| AF-132 | OPEN (at the merge) | Potato |
| AF-133 | OPEN | Potato |
| AF-134 | OPEN (the port implements the fallback) | Potato |
| AF-135 | OPEN | Potato (M for disclosures) |
| AF-161 | OPEN (accepted as is; M may veto) | M |
| AF-163 | OPEN (deploy-day values) | Potato |
| AF-170 | OPEN (accepted) | M |
| AF-171 | OPEN (accepted, by design) | M |
| AF-183 | DONE in part (keeper) · OPEN (the site's stale count lines) | Potato |
| AF-193 | OPEN (the v4 in-range notional's ±2 % span) | M |
| AF-194 | OPEN (the band fallback at `maxDeviationBps` 0; three deploy-time quotes take it, AF-204) | M |
| AF-195 | OPEN (no native-currency v4 candidates) | M |
| AF-196 | OPEN (an unlaunched quote's TWAP guard at the route cadence) | M |
| AF-197 | OPEN (the backfill starts at the `MONITOR` step after stage B: the range; the alerts' silence about `caughtUp`) | M / the keeper's operator |
| AF-204 | OPEN (the `twapGuard` venue, if any, for XAUM, ARGUS, GBPA and later WETH) | M |
| AF-206 | OPEN (the keeper's HANDOFF §D row C3 and CUTOVER_RUNBOOK §A.1 still call C3 open) | keeper: M / the dev team |

By owner: M 17 (AF-28, AF-46, AF-48, AF-125, AF-127, AF-128, AF-131, AF-161, AF-170, AF-171, AF-193…AF-197, AF-204, AF-206),
Potato 9 (AF-01, AF-96, AF-126, AF-132, AF-133, AF-134, AF-135, AF-163, AF-183), Andrew 3 (AF-47, AF-123, AF-130). WAITING or
INPUT (for the tag's message): AF-01, AF-28, AF-46, AF-47, AF-48, AF-96, AF-123, AF-130 (unchanged since run A9).

**Every row's status after run A14** (AF-01…AF-208: 187 rows, counted as in §4.11):

| Status | Count | Since run A13's count (§4.17) |
|---|---|---|
| **DONE** | 153 | 148, + AF-202, AF-203, AF-205, AF-207, AF-208 |
| **CLOSED** | 5 | unchanged |
| **DONE in part** | 5 | unchanged |
| **INPUT** | 2 | unchanged (AF-47, AF-96) |
| **WAITING** | 2 | unchanged (AF-48, AF-130) |
| **OPEN** | 20 | 18, + AF-204, AF-206 |

### 4.19 Run A15: Andrew's round 6, keeper run B13, Arc Foundry, the two-pool EURC basket's gas (2026-10-26)

**Run A15** (`portal9/audit-final-1`, session (am-12); M's run-A15 brief, 2026-10-26) records **Andrew's round-6 test
pass** (2026-10-24 to 26) and **keeper run B13** (`bbade053`, read with `git -C ~/argus/p9-af-keeper`; its
`keeper/HANDOFF.md` "Run B13 (2026-10-26)" is the record), adds his runbook rules, rehearses the native-USDC canary path
on **Circle's Arc Foundry** and re-measures the **two-pool EURC basket's gas**. **No audited path changed** (`git diff
cc6a2b41 HEAD --` over `contracts-portal9/foundry.toml`, `src`, `script`, `lib`, `remappings.txt`, `tools/portal9-deploy`,
`tools/portal9-broadcast`, `tools/deploy-config`, `tools/portal9-eventscan` is empty; §6 run A15's checks), so `$AUDIT`
stays the commit tagged `portal9-audit-2026-10-26` (`cc6a2b41`) and no tag is made or moved. Where a round-6 or B13 item
would have needed an audited path, it is reported, not made (AF-211, AF-226). RPC: `ARC_RPC_URL` the official host (from
`rpc.py`'s `OFFICIAL_ENDPOINTS`, never typed), on anvil's argv and through `--rpc-url arc`; no broadcast, nothing pushed;
the root `SESSION_LOG.md` untouched. Commits, one per item, prefixed "Portal 9 audit-final (run A15)": the §8 row.

**Andrew's round-6 report, as he wrote it (AF-209).** Heads: contracts `3fe7f7b7` (the tag `portal9-audit-2026-10-19`),
keeper `e84f5648` (run B7), site spec `8d47e8f3` (run C6), the frozen site code `b3fdee41`; Foundry 1.7.1, Circle's Arc
Foundry v0.8.0-2, Node 24, Echidna 2.2.6, Medusa 1.2.0, Halmos 0.3.1, Slither 0.11.6. **Verdict:** "no contract defect at
any severity, and nothing on this page needs a change to src/, so the freeze holds. The findings are in the site port, the
keeper, the claim signing service and the runbook." **Results:** native USDC, 25 tests, 21 on Arc's real USDC precompile
through Arc Foundry, plus the full rehearsal with the USDC stand-in removed, all pass (22 of 22 steps; 94 of 94 USDC
figures identical to the stand-in run); long campaigns: 12 fuzzing campaigns (Echidna, Medusa, forge invariants at 2,048 ×
1,000, about 43 million calls in the largest), Halmos and exact-integer proofs of the pure maths, Slither 280 results none
real: every property holds, every maths claim settled; scale and gas: 42 contract and 2 keeper tests against Arc's
16,777,216 gas cap per transaction, three shapes exceed it (the basket read cap at 500,000, `KEEPER_MAX_GAS`, the large
multi-key claim); economic gaming: 28 fork tests with the real pools, every attack loses money, no crank reverted, escrow
solvent to 1 raw unit; the keeper at production shape: 23 runs (a 12-hour chaos soak with 75 injected faults, a 3-hour
monitor soak, two cranks racing, backup and restore under load, an hour inside the Docker image, the Portal 8 cutover
against the real Portal 8): no double send, no nonce reuse, chain and journal agree (19,238 = 19,238 and 4,668 = 4,668),
5 of 5 backups exact; site: the frozen site code driven headless through every Portal 9 flow on the fork, 27 test groups:
claims, identity, takeover and launcher paths pass; trading and indexing cannot work as frozen. **What it does not
cover (it predates contracts runs A7–A14's tooling, keeper runs B8–B13 and site run C7):** the canary manifest and the
nonce plan read from it (A12, A13: `chainId` / `safe`), `bundle --skip-unpriced` and `canary-manifest --drop` (A12, §6.3's
drained-quote path), `price_pools.py` and the WETH admission and price-pool batches (A12, §6.4 / §6.5), `preflight.py
--safe-nonce` and the freshness extension end to end (A14), the six-quote eight-canary set and EURC's second TWAP pool
(A12: his rehearsal ran `3fe7f7b7`'s nine-canary seven-quote set and his gas analysis a one-pool EURC), the mutation
runner's `--no-fork` (A7), the keeper's route monitoring, `v4FromBlock` backfill and manifest-driven driver (B11, B12),
the keeper's `KEEPER_MAX_GAS` bound, set-based P8 preflight, holder census, AR-5 decoding, duplicate-crank wait, health
endpoints, lease release, skip runs and alert watchdog (B13, all after his `e84f5648`), the compose secrets layout (B8;
AF-130), and site run C7's ABI set (`f7618e8d`). **None of his evidence is committed** (AF-47). The rows below record each
finding with its owner; the runbook rules are item 3's (AF-211…AF-215, AF-222…AF-229), the Arc Foundry rehearsal item
4's (AF-245, AF-246) and the basket's gas item 5's (AF-247).

| ID | Item | Change | Where | Status |
|---|---|---|---|---|
| AF-209 | **Round 6 recorded** (the paragraph above): heads, tools, verdict, results, what it covers and what it does not, his evidence not committed (AF-47 updated), his report silent on the fork-backed mutation run (AF-123 updated), his Docker hour at `e84f5648` before the compose change (AF-130 updated) | this section; AF-47, AF-123, AF-130 | **DONE (`75a2b635`)** |
| AF-210 | **O1, the Portal 8 cutover:** the "stoppable" verdict covered cranks only; the holder path would take about 68 days to find every Portal 8 holder; a restart mid-pass could make the preflight say stoppable; a launch after the verdict was not covered. **M's decision (2026-10-26, following O1): the old keeper keeps pushing Portal 8 dividends after the crank cutover until the keeper's P8 holder census exists and is proved.** Keeper run B13 fixed the three keeper parts: the set-based preflight (`7b032c76`), the reopen on a new launch and `p8:launch-unplanned` (`a3e0325d`), the batched holder census (`e1001068`: 100 tokens per `eth_getLogs`, windows of the widest span the endpoints take, 8 a tick; before, the one-launch-one-page walk fell behind about 12× faster than it scanned); the decision and the proof before switching the holder path on are in the keeper's `docs/CUTOVER_RUNBOOK.md` §0 item 5 (B13 `eff39bfd`). The contracts-branch documents that still said the keeper takes Portal 8's dividend pushes over at cutover get a dated note in item 2 (AF-231, B13's found #12) | keeper B13; DR-OPS-20, `POTATO_HANDOFF.md`, runbook §10, `PORTAL9_SCOPE_AND_HANDOFF.md` | **DONE (keeper B13; the contracts-branch notes `e57a166e`, AF-243)** |
| AF-211 | **O2, the takeover desk's `approve(address,uint256)`** has ERC-20 `approve`'s selector (`0x095ea7b3`), so a Safe or wallet screen may show "approve spender for amount" with the token as the spender and the application number as the amount; the call is correct and Safe-only. **Runbook §3.1 (item 3a):** a call to the TakeoverDesk's `approve` decodes like a token approve; the signer checks the target is the TakeoverDesk (the predicted file's `line.TakeoverDesk`) and reads the arguments as (token, application id). **`verify_batch.py` would print it misleadingly (measured, run A15):** its ABI index is keyed by selector and the first artifact wins, so `0x095ea7b3` decodes as `approve(address,uint256)` with the inputs named `spender` and `value` (from `ArgusV6Basket`'s ERC-20 ABI; its `contracts` list names `ArgusV6TakeoverDesk` among seven), and a desk `approve(EURC, 7)` prints `{'spender': <EURC>, 'value': 7}`. No deploy batch calls the desk (configure, baskets, canaries, fund, claims), so no committed sheet is affected; a later CTO batch verified with it would be. `tools/deploy-config` is an audited path: **reported, not changed**; a rename of the desk's function waits for any future contract change (round 6) | runbook §3.1; `tools/deploy-config/verify_batch.py` (report only) | **DONE (`b5f7d3fe`)**; the tool's print **reported** (M: a `tools/deploy-config` change moves `$AUDIT`) |
| AF-212 | **O3 / R1, the price-read gas cap with a three-constituent basket:** stay at or below about 350,000 while any three-constituent basket is admitted; above it a public swap cannot refresh the basket's bond level inside the hook's budget (`BOND_READ_GAS` 600,000 after the 204,000 reserve; each read needs `cap × 64 / 63 + 10,000` left), so sparsely traded basket launches never latch the badge, and at the 500,000 maximum the worst launch shape exceeds Arc's cap. **Today:** 150,000 and two two-constituent baskets: met. **Runbook (item 3b):** the rule where the Safe changes the cap (§3's cap paragraph) and in §6.5's procedure when a basket's constituents change; the bond-refresh ruling (D-1, off) stays. **Measured for the two-pool EURC basket in item 5 (AF-247)** | runbook §3 (the cap), §6.5; AF-247 | **DONE (`b5f7d3fe`)**; the two-pool EURC basket's figures **AF-247 (`f6955738`)**: 150,000 is enough for it |
| AF-213 | **O4, a Circle-blocklisted wallet** cannot withdraw its takeover deposit or its dividends until unblocked, and nothing can move them for it; after unblocking everything was paid in full. **A disclosure line (item 3d):** `DISCLOSURES.md` D-2 (the text for the site and the launch docs, with the facts: Arc's USDC blocklist reverts a `transfer` or `transferFrom` whose sender or recipient is blocklisted, docs.arc.io; AR-5 in the spec's risk register; the keeper's `p9:ar-5` alert, B13 `ea1caab6`) | `DISCLOSURES.md` D-2; `OPEN_QUESTIONS_FOR_POTATO.md` §6 (the site shows it) | **DONE (`b5f7d3fe`)**; the site copy **Potato** (Q-29), the publication **M** |
| AF-214 | **O5, a launch fee above zero with a blocklisted fee router** stops every launch (the fee's USDC transfer to the router reverts); the Safe sets the fee to zero or moves the router. **Runbook (item 3c):** a rule for any later Safe `setLaunchFee` (today 0): before raising it, confirm the router is not blocklisted (`isBlacklisted(router)` false) and keep the zero-fee fallback in the Safe's hands; R9's note puts the case in AR-5 (AF-229) | runbook §6.6 (new), §1 row 14 | **DONE (`b5f7d3fe`)** |
| AF-215 | **O6, the treasury share:** keep `treasuryBps` above zero; at zero with a 100% holder lane, wash trading becomes free (every fee returns to the trader as dividends). **Runbook (item 3c):** a rule for any later Safe `setTreasuryBps` (today 3,000; the contract's range is [0, 7,000]) | runbook §6.6 (new), §1 row 14 | **DONE (`b5f7d3fe`)** |
| AF-216 | **Settled: EIP-7702 delegation is live on Arc mainnet** (measured by round 6), confirming the 2026-10-21 smart-account launcher ruling (AF-120 / AF-121: the launcher keys the predictions; the snipe list keys on `tx.origin`, which covers EIP-7702 accounts, spec §15) | — | **CLOSED** (recorded; no change) |
| AF-217 | **S1 (site, High):** the RPC transport drops a revert's error data (frozen site code `b3fdee41`, `lib/rpc.ts:148-150`) and the trade quote is read from a deliberate revert, so every browser quote fails on every node. **Potato (the port):** keep `error.data` and `error.code` on the transport's error, and test the quote through the real transport, not a stub. The site spec's quote design (§4 / AF-37: trades routed on launch pools, the fill read as `V4TooLittleReceived`) is unchanged | the site port (`portal9/audit-final-1-site` not edited) | **OPEN** (Potato) |
| AF-218 | **S2 (site, Medium):** the DefiLlama adapter reads five lanes where the tag has four and keys on the old launch event; filling in Portal 9 would blank the whole Argus fees page, Portals 3 to 8 included. **Potato:** read four lanes, decode the 20-word `Launched` (AF-121: topic0 `0x9ad211c1…0c73`, `launcher` last), and isolate the Portal 9 branch so a Portal 9 error never blanks the earlier portals | the site port | **OPEN** (Potato) |
| AF-219 | **S3 (site, Medium):** `eth_simulateV1` and `debug_traceCall` are "not supported" on `https://rpc.mainnet.arc.io` and refused by the site's relay. **Potato:** quote the opening buy server-side through the paid node (`rpc.paidNodeHosts`, the deploy's second RPC, AF-107) with pool maths as the fallback; the relay limits requests, not calls (one request with 50 unscoped log queries returned 64 MB): count calls, require an address in every log query, refuse state overrides | the site port (the relay) | **OPEN** (Potato) |
| AF-220 | **S4 (site, smaller):** `rpc.arc-scan.org` is still a fallback with six explorer links per token page (AF-118 / DR-S-02 retired it); the sign-in message names the old domain and accepts a foreign origin (use `https://argus.world`); the takeover page shows the current fee instead of the kept one (AF-102: the fee is snapshotted at application) and has no expire or withdraw controls; lock-lane leftovers hide the lanes panel (the lane removal, spec v2.30); the badge copy should say a swap needs about 100,000 gas above its estimate to latch (AF-247 measures the basket's figure); the launch form must sign a finite seed bound (`maxSeedQuote`, R-POR-6; the fork tests' permit path signs `seed × 2`) | the site port | **OPEN** (Potato) |
| AF-221 | **C1, the claim signing service:** a claim of more than about 36 tokens with five keys owed on every token exceeds one Arc transaction (40 tokens 18.0 M gas, 50 tokens 22.5 M, against 16,777,216); 50 tokens on one key needs 10.0 M and is fine. **Potato (the service):** split such a claim into two transactions and simulate before signing (`eth_estimateGas` or `eth_simulateV1` on the paid node, S3) | the claim signing service (Potato's) | **OPEN** (Potato) |
| AF-222 | **R2, a migrator** waits until second 3 after launch before selling, or is on the snipe list (selling 10% of a $39,164 opening buy at second 0 pays 24,524 USDC of surcharge: DL2's `9,900 >> ((elapsed × 14) / 3)` bps). **Where it belongs (item 3d):** the launch docs' and the site's creator guidance (`OPEN_QUESTIONS_FOR_POTATO.md` §6) and the spec's §5 step 3 snipe-list note at the next bump (the standing rule for spec text, §4.7) | `OPEN_QUESTIONS_FOR_POTATO.md` §6; spec text queued | **DONE (`b5f7d3fe`, Q-27)**; the copy **Potato** |
| AF-223 | **R3, the snipe list** holds only wallets the creator controls, never a shared relayer or bundler: a listed relayer exempts every buy it submits (the list keys on `tx.origin`, spec §15 / v2.29 §0.21 item 7). **Where (item 3d):** the launch form's copy and the creator guidance (`OPEN_QUESTIONS_FOR_POTATO.md` §6); the spec's §5 step 3 note at the next bump | `OPEN_QUESTIONS_FOR_POTATO.md` §6; spec text queued | **DONE (`b5f7d3fe`, Q-27)**; the copy **Potato** |
| AF-224 | **R4, the badge latch:** one tick past the raw bond tick for quotes up to $100 a unit, two ticks up to $1,000,000 a unit (it refines the round-5 `tickBond` note: `_bondTickFor` rounds the level down, so the comparison is a pre-filter and the confirming read decides, R-MCAP-7). **Where (item 3d):** the badge copy for the site (`OPEN_QUESTIONS_FOR_POTATO.md` §6) and the spec's §6.15 / R-MCAP-7 note at the next bump | `OPEN_QUESTIONS_FOR_POTATO.md` §6; spec text queued | **DONE (`b5f7d3fe`, Q-28, with AF-247's measured gas above the lowest passing limit)**; the copy **Potato** |
| AF-225 | **R5, an exact-output buy with a Uniswap protocol fee on:** the tax also covers the protocol fee (at most 0.001%). **Where (item 3d):** a note under `DISCLOSURES.md` D-1 (the protocol-fee disclosure) and the spec's §15 protocol-fee paragraph at the next bump | `DISCLOSURES.md` D-1; spec text queued | **DONE (`b5f7d3fe`)** |
| AF-226 | **R6, "the USDC precompile cannot be simulated" is true of plain Foundry only:** Arc Foundry ran the canary buys on it. **(a) Every repo line corrected to say "plain Foundry"** where it is current text (item 3e): the runbook row 12.5, `test/arc/ArcUsdcPrecompiles.sol` and `test/rehearsal/ArcUsdcAnvilStandIn.sol` headers, `tools/portal9-rehearsal`'s step comment, `POTATO_HANDOFF.md` and `DECISIONS_TREE.md`'s closed C2 rows, the register's DR-D-43 / DR-D-47 / DR-OPS-35 reasons, `PORTAL9_DECISIONS_CHANGELOG.md`'s copies, `V5.md` §8's caveat, each with a dated note; dated records (`PORTAL9_R18_REHEARSAL.md` D1, the spec v2.32 N2 and C2 lines: the spec changes at the next bump) listed in the session log. **Audited paths left as they are (report):** `script/CanaryPortal9.s.sol:103-105`, `:974-980`, `:1103-1108` and `tools/portal9-broadcast:25` / `usdc_main`'s docstring say forge or revm cannot run the precompile without "plain": true of the pinned forge they run under. **(b) The mock header that described Arc's blocklist wrongly (item 3e):** `ArcUsdcPrecompiles.sol` item 3 said the blocklist is "a STATICCALL on the SPENDER of `transferFrom` only"; **measured on an Arc Foundry fork at 23,926,200 (`debug_traceCall`):** the implementation does STATICCALL `0x1800…0001` `isBlocklisted(address)` (`0x8e204c43`) once, on the spender, in `transferFrom`, and not at all in `transfer`; **what Arc's blocklist does (docs.arc.io: Execution layer, "Native Coin Control: address blocklist for the native coin"; Wallet integration; "Monitor Blocklist Compliance"):** a `transfer` or `transferFrom` whose sender or recipient is blocklisted reverts, a blocklisted sender's transaction is rejected pre-mempool, `Blocklisted` / `UnBlocklisted` events on `0x3600…0000` publish the list; that from / to enforcement is inside the Native Coin Authority (`0x1800…0000`) and the mock does not model it. **(c) The Arc Foundry CI job (item 4):** `arc-fork` in `.github/workflows/portal9.yml`, informational (`continue-on-error`), same triggers (AF-246) | the files named; `.github/workflows/portal9.yml` | **DONE (`b5f7d3fe` the lines and the headers; `c6dde1ff` the CI job)**; the audited-path lines **reported** |
| AF-227 | **R7, the rehearsal's Safe owners' gas:** `tools/portal9-rehearsal` funded the two stand-in owners with 2 USDC of gas; on Arc's USDC gas (one balance; the fork's base fee 20 gwei, gas price 21 gwei, so a ~11.5 M-gas canary execution costs ~0.24 USDC) that runs out at the tenth of the owner's 14 executions. **Now 5** (item 3f), with the reason in the comment | `tools/portal9-rehearsal` `step_gas` | **DONE (`b5f7d3fe`)**; both run-A15 rehearsals ran with it (the native one's owner paid ~0.24 USDC a canary execution) |
| AF-228 | **R8, the fork fixture doubles an existing USDC balance when funding an address twice:** `ArcUsdc.deal6` ADDED `amount × 1e12` to the native balance while every fixture's `_give` passed `balanceOf(who) + amount` into it (so 100 then 100 gave 300). **Now `deal6` SETS** (as its comment always said); the plain-amount callers (11 files) take the new additive `give6`, so their behaviour did not move; **test** `test/arc/fork/ArcUsdcDeal6Fork.t.sol` (2: set / add; the fixture pattern funds twice to the sum). No current assertion is affected: the fork suites pass unchanged (§6) | `test/arc/ArcUsdcPrecompiles.sol`, the fork fixtures, `test/arc/fork/ArcUsdcDeal6Fork.t.sol` | **DONE (`b5f7d3fe`)**: `make test-fork` 28 suites, 204 / 204 (199 + the 2 + item 5's 3) |
| AF-229 | **R9, text notes:** native dust sweeping hands a blocked team share to the buyback leg (under a millionth of a dollar); the Zap's leftover-free rule holds in the 6-decimal view of USDC; a launch fee with a blocklisted router belongs in AR-5 (O5). **Where (item 3d):** the runbook's §6.6 (the fee rule) and `DISCLOSURES.md` D-2's facts; the spec's AR-5 row, the Zap's R-BSK-5 note and the router's dust note at the next bump | runbook §6.6; `DISCLOSURES.md` D-2; spec text queued | **DONE (`b5f7d3fe`)** |
| AF-230 | **Testnet USDC from `https://faucet.circle.com` for a live testnet deployment** (Andrew's optional request): not for this run; recorded as M's decision | — | **OPEN** (M) |

**Keeper run B13 (2026-10-26; `portal9/audit-final-1-keeper` `bbade053`, from `14a9c77d`; read with `git -C`, not
edited).** The keeper's answer to round 6's keeper findings (items 1–10, each still present at `14a9c77d`) and the keeper
documents a hand-off review found stale (item 11), one commit per item, prefixed "Keeper audit-final (run B13)", not
pushed; its checks at `ff7df22b`: `npm test` **798 tests, 797 pass, 0 fail, 1 skipped** (90.4 s; B12: 776 / 775 / 1),
`npm run test:a6` 1 / 1, `handoff-check` in three modes without Docker; Docker not available on that Mac (AF-130). Its
`KEEPER_MAX_GAS` bound and alert surface are new since the hand-off tag's keeper `14a9c77d`; the hand-off documents name
`bbade053` as the keeper head from item 6's records commit on. The rows: the record (AF-231) and its found-not-fixed list
as one row each (AF-232…AF-244).

| ID | Item | Change | Where | Status |
|---|---|---|---|---|
| AF-231 | **Keeper run B13's items, with their commits:** (1) the AF-25 cutover preflight is **set-based** (`7b032c76`: `p8_pass_launches`, migration 022, keeps every Portal 8 launch the crank's P8 job has seen and when it was planned with the gate open in the current live window; the window breaks on a closed gate, a stall, a module-gated P8 nonce or a record older than 120 s; a restart inside it keeps the set; `oldKeeperStoppable` only when every launch the registry knows now is in the set, `missing` named; the count-based pass refused); (2) **reopen on a new launch** and `p8:launch-unplanned:<token>` (warn) when a found launch stays unplanned for a whole pass window while the P8 crank is live (`a3e0325d`); (3) **the Portal 8 holder census** `P8Reader.censusHolders` (`e1001068`: every launch each holder tick, up to 100 tokens per `eth_getLogs` over windows of the widest span the endpoints take, at most 8 windows a tick, each window pinned before and after, per-token cursors in one transaction, a non-canonical pin rescanned from `fromBlock`; `/status` `p8Holders`; with 14,000 launches and a 10,000-block range about 30 min for 1 M blocks, about 2.4 h for 5 M, about 12 h for 25 M, where the old walk never converged); (4) **`KEEPER_MAX_GAS` bounded** by `ARC_MAX_TX_GAS` 16,777,216 (`2bb8ee10`; refused by name in `loadConfig` and so by `handoff-check`; the `GasPlanner` and the P9 simulator refuse a higher ceiling; the Multicall3 read batches stay at 30,000,000, an `eth_call`, `ff7df22b`); (5) **AR-5 decoded** (`ea1caab6`: a payout simulation that reverts with Circle's `Error("Blacklistable: account is blacklisted")` raises `p9:ar-5:<target>` (warn) with the token, the leg, the escrow or router it pays from, the recipient and the quote's `isBlacklisted`; the target held unsimulated for `AR5_HOLD_BLOCKS` 7,200, never sent; resolves when a later simulation proves); (6) **a second sending crank waits** for the live one's leases (`c485638b`: `awaitLeasesFree` before any heartbeat or start marker; `crank-duplicate` / `holder-duplicate` (warn) past two lease TTLs); (7) **the health endpoints' cost** (`d526075f`, `ff7df22b`: `/healthz` from heartbeats and `keeper_runtime` only; `/status` through one partial index per state, migration 023's `tx_journal_wallet_stats` counters, the v4 streams by key range; outputs identical; the first commit's `(state, updated_at)` index made the planner walk every included row, F-2 caught it); (8) **the lease release in the shutdown signal handler** (`84a1ce3c`: a redeploy during an RPC outage no longer leaves a lease for the TTL; a closed lane refuses every submit); (9) **skip runs** (`c127fc88`: an included send the verifier explains as a P9 `CrankSkipped` is not a silent-noop alert per occurrence; `skip-run:<module>:<target>` (warn) at `p9.yaml` `params.crankSkipRunAlert`, default 5, 2 to 1000); (10) **the alert watchdog** (`f0d7416e`: the api process evaluates and delivers the keeper's alerts once the crank's `alerts:evaluated-at` marker is older than 120 s, under a delivery claim, so a wedged crank pages; H23 kept for a dead service or channel); (11) **the docs** (`eff39bfd`: C3 ruled 72 h in HANDOFF and the cutover runbook §A.1 (closes AF-206); Portal 8 dividend pushes stay with the old keeper after the crank cutover, HANDOFF §D H12, the runbook §0 item 5 with the proof, §B steps 0–1); (12) **the record** (`bbade053`). New config key `p9.yaml` `params.crankSkipRunAlert`; `KEEPER_MAX_GAS` bounded; migrations 022, 023; alerts §6: 77 rows, 88 key patterns (B12: 73 / 83). AF-206 is closed by (11) | the keeper branch (read only) | **DONE (keeper B13, `bbade053`)**; **AF-206 → DONE (B13 `eff39bfd`)** |
| AF-232 | **B13 found #1 (item 3): the pushes themselves.** The holder's P8 dividend rotation is unchanged (one launch per tick, 100 holders per visit, 25 pushes): at N = 14,000 a launch is visited every 3.9 h and a 2,000-holder launch needs 3.2 days for one sweep of its `pendingOf` reads. Proposed: batch the `pendingOf` reads across launches per tick (Multicall3, as the census batches logs) before the holder path takes the pushes over | keeper | **OPEN** (M; the dividend pushes stay with the old keeper meanwhile, AF-210) |
| AF-233 | **B13 found #2 (item 3):** the `holders` table keeps every address a Portal 8 `Transfer` ever named (no prune; `pendingOf` decides the push): bounded by the chain's history, not by config | keeper | **OPEN** (M; accept, or a prune rule) |
| AF-234 | **B13 found #3 (item 3):** the census pins each window's end header, not every block with a log as the old walk did; on Arc (one-block finality, `confirmDepth` 1) the same guarantee; a reorg at a pinned block resets every cursor pinned there and rescans from `fromBlock` (hours), by design | keeper | **OPEN** (M; accepted as designed unless M objects) |
| AF-235 | **B13 found #4 (item 2):** `p8:launch-unplanned` fires whenever the P8 crank is live (runbook §B step 0 on), not only after the old keeper is stopped (the keeper has no record of that moment: C2 is Potato's), so before §B step 1 it is informational | keeper | **OPEN** (M; accept, or a C2 marker the keeper reads) |
| AF-236 | **B13 found #5 (item 6):** a third starter that takes a lease between the pre-check and `lane.open` still gets `LeaseHeld` and crash-loops as before; a redeploy has two containers, not three | keeper | **OPEN** (M; accepted: two containers) |
| AF-237 | **B13 found #6 (item 7):** a store that predates migration 023 (only the cutover commands' read-only view of an old store, and test fixtures) keeps the scanning reads; a keeper store is always migrated at open | keeper | **OPEN** (M; accept) |
| AF-238 | **B13 found #7 (item 10):** the api watchdog needs the operations file's webhook; H23 (HANDOFF §D) stays POTATO INPUT. Whether the external monitor is mandatory before `KEEPER_SEND=1` is M's call: the watchdog covers a wedged or dead crank, not a dead service or a dead channel | keeper; `POTATO_HANDOFF.md` (b) step 4 | ~~**OPEN** (M)~~ **DONE (decided, M 2026-10-26: the external dead-man monitor H23 is required before `KEEPER_SEND=1`; keeper `11475196`; the contracts documents in run A18, AF-271; H23 itself stays Potato's input to prove, AF-280)** |
| AF-239 | **B13 found #8 (item 4):** `ARC_MAX_TX_GAS` is enforced whatever `KEEPER_CHAIN_ID` (the keeper is Arc-only; `handoff-check` requires 5042); tests that planned with 30,000,000 moved to the cap | keeper | **OPEN** (M; accept) |
| AF-240 | **B13 found #9 (item 9):** `skip-run` counts any module whose verifier reports `skipped` details (only P9's does); for RATE the retry is `last + rateBlocks`, the first block the executor accepts, not literally block + 1 | keeper | **OPEN** (M; accept) |
| AF-241 | **B13 found #10 (item 11):** the cutover runbook's §B step 1 keeps "remove or disable any cron schedule" with the dated exception beside it; **C2 (Potato) must name the old keeper's Portal 8 dividend schedule apart from its cranks**, so the cranks stop and the pushes keep running | keeper runbook §B; `POTATO_HANDOFF.md` (b) | **OPEN** (Potato: C2's answer; M) |
| AF-242 | **B13 found #11 (item 12):** the Docker daemon was not running on that Mac, so the image was not built and the image job's `handoff-check` did not run inside it: AF-130's compose-secrets part stays open (the three modes ran without Docker, as B12) | AF-130 | **CLOSED as a duplicate of AF-130** (WAITING there) |
| AF-243 | **B13 found #12 (for this run, report only):** `DECISIONS_REGISTER.md` DR-OPS-20 item 2 ("Portal 8 must be enabled in the GK's crank and holder paths before the old keeper stops: a hard step") and the Top-10 row 9 predate M's 2026-10-26 decision that the dividend pushes stay with the old keeper until the holder census is proved. **Run A15 (item 2):** a dated note in DR-OPS-20 (item 2 and its Risk line), the Top-10 row 9, `POTATO_HANDOFF.md` (b) item 4's hard-step bullet, `PORTAL9_DECISIONS_CHANGELOG.md`'s DR-OPS-20 copy, `DECISIONS_TREE.md`'s K2 row and the runbook §10 (step 3: the old keeper's **cranks** stop; its dividend pushes keep running until the proof in the keeper's `CUTOVER_RUNBOOK.md` §0 item 5); `POTATO_HANDOFF.md:383` ((n), M's answers of 2026-10-07) stays as a dated record | DR-OPS-20, the Top-10 row 9, `POTATO_HANDOFF.md`, `PORTAL9_DECISIONS_CHANGELOG.md`, `DECISIONS_TREE.md`, runbook §10 | **DONE (`e57a166e`)** |
| AF-244 | **B13 found #13:** the migration-count assertions in five keeper test files moved from 21 to 23 (the items 1, 7 and 9 commits): test housekeeping, nothing to decide | keeper | **CLOSED** (recorded) |

**Items 4 and 5, and the checks.**

| ID | Item | Change | Where | Status |
|---|---|---|---|---|
| AF-245 | **The native-USDC canary path on Circle's Arc Foundry** (item 4; round-6 R6): Arc Foundry v0.8.0-2 (foundry 1.7.1-dev `d497bee`; the macOS arm64 archive against its published sha256) installed beside the pinned toolchain at `~/.arc-foundry/v0.8.0-2/bin/` as `arc-forge` / `arc-cast` / `arc-anvil`, never on PATH; it needs Homebrew's `libusb`. On an `arc-anvil` fork of Arc at 23,926,200 (`web3_clientVersion` `anvil/v1.7.1`, `anvil_nodeInfo.network` `arc`, hardfork Zero6) **the precompile runs** (a holder's transfer: status 1, 73,746 gas, the double log; `transferFrom` STATICCALLs the blocklist precompile once, on the spender). `tools/portal9-rehearsal`'s **`REHEARSAL_USDC=native`** mode (added in `b5f7d3fe`) ran the whole rehearsal with NO stand-in and keeper `bbade053`: every step passed (stage A 38,232,544; stage B 5,386,836; bundles 2,343,358 / 2,992,608; `check` 256 / 0; the manifest byte-identical; eight canaries at nonces 3–10, the USDC canary's launch through the real precompile; the fund 314,312; 12.5 (a) forge's five non-USDC canaries × 8 rounds through a temp manifest, 12.5 (b) **`canary-trade-usdc`'s own code (`run_usdc_buys`) against that node: the `--simulate` dry run read all three USDC-moving canaries (AF-109's reads, live), then 24 real buys, 3 × 8 rounds one block apart, every receipt status 1**; converged 8/8; the keeper's driver 8 = 8, 71 sends proved with native USDC in the USDC launch's cranks and pushes; claims at 12; unpause at 13; `nonce()` 14). The CLI entry point itself was not run (it refuses a rehearsal config, DEPLOY-12, and a loopback, RA-T-3, by design: its production-only gates are named as not run in the log); **`canary-trade-usdc` needed no change**. One tool fix: the temp manifest lives beside the real one (forge's `fs_permissions` refuse `$TMPDIR`). Then the standard plain rehearsal with the same keeper, every figure (A14)'s (attempts 1–2 on the host's `-32603`; a stale keeper `.sqlite` from the native run stopped the crank once: removed). Runbook §9 (A15); the "first run is the deploy" lines (DR-D-47, the changelog, AF-18, AF-109) updated | runbook §9 (A15); `tools/portal9-rehearsal`; `portal9-rehearsal-log.anvil.txt` (two sections) | **DONE (`c6dde1ff`; the mode `b5f7d3fe`)** |
| AF-246 | **The Arc Foundry CI job** (round-6 R6, item 4): `.github/workflows/portal9.yml` `arc-fork`: `make ci-fork` with Arc Foundry's forge first on PATH for that job only (the Linux x86_64 archive pinned by its published sha256 `088bdb96…9556`, extracted into its own directory; never `foundry-rs/foundry-toolchain`), the fork lane's `ARC_RPC_URL` rule, its own build-cache key, **informational** (`continue-on-error`: never a required check), the same triggers. **Measured locally first:** `arc-forge test --match-path 'test/*/fork/*' --threads 1` with its own `out/arc` / `cache/arc` (a cold build 1,466 s, 9.6 GB resident): **28 suites, 204 / 204 in 99.6 s**, as plain forge's. Hosted CI is still blocked (AF-28), so the job has not run on GitHub | `.github/workflows/portal9.yml` | **DONE (`c6dde1ff`)**; the first hosted run **WAITING on AF-28** |
| AF-247 | **The two-pool EURC basket's gas** (item 5; round-6 O3 / R1, whose analysis predates EURC's second pool): `test/fullline/fork/BasketEurcTwoPoolGas.t.sol` (3 tests) on the full line with the **committed** EURC route (Aero Lite primary + Uniswap v3 fee-500 TWAP, band 25) and basket 0 (`bUSDC-EURC`), at 150,000, 350,000 and 500,000. **(1) Cold reads:** `priceUsd(bUSDC-EURC)` **164,117** gas (two EURC reads and the median; EURC alone 160,797), `refreshBondPrice(bUSDC-EURC)` **110,717** (one read, EURC's primary; USDC is $1; EURC alone 107,581): under the cap, unchanged by it. **(2) A sparsely traded bUSDC-EURC launch's badge on a public Universal Router swap:** at 150,000 the lowest passing gas limit is 114,268 (buy) / 104,668 (sell) with the read skipped; **the first limit that refreshes and latches is 455,000 / 452,500, about 341,000 / 348,000 above**; at 350,000 670,000 (about 556,000 / 565,000 above); at 500,000 832,500 (about 718,000 / 728,000 above); no limit reverts; a refreshing swap always latches. **So 150,000 is enough for the two-pool EURC basket** (asserted; no config change); round 6's badge copy "about 100,000 above the estimate" is the single-quote figure (Q-28 carries the basket's). **(3) The worst launch shape on the basket** (64 / 16-byte name / symbol, 25 snipe entries, a 10-leg split, an opening buy, a 50% dev lock × 7): `launch` **13,273,224**, `launchWithPermit` with a 5 USDC fee **13,003,392**, the cap moving them by about 240: under 15,000,000 and Arc's 16,777,216 at every cap. Not re-measured: a three-constituent basket (none in the config; the ≤ 350,000 rule, AF-212, stands on Andrew's figures) | `test/fullline/fork/BasketEurcTwoPoolGas.t.sol`, `FullLineForkBase.sol` (two hooks virtual) | **DONE (`f6955738`)** |
| AF-248 | **The checks** (item 6; §6 "Run A15's checks"): the table there, against run A14's; `git diff cc6a2b41 HEAD --` over the nine audited paths empty; the counts and the not-final list below | §6 | **DONE (the records commit, session (am-12))** |

**Every row that is not final after run A15:** §4.18's 29 rows less AF-206 (DONE, B13), plus round 6's AF-217…AF-221
(Potato) and AF-230 (M), and B13's AF-232…AF-240 (M) and AF-241 (Potato, with M): **44** (M 26, Potato 15, Andrew 3).
AF-48 stays WAITING (M), its scope the tag `portal9-audit-2026-10-26` (unchanged: no audited path moved).

| Row | Status | Owner |
|---|---|---|
| AF-01 | DONE in part · INPUT | Potato (the three independent signing services' addresses, §4.8 #1) |
| AF-28 | DONE in part · INPUT | M (one green hosted keeper run; billing, AF-46's runner) |
| AF-46 | DONE in part · INPUT | M (the runner for the hosted contract jobs) |
| AF-47 | INPUT | Andrew (`R2`'s and round 6's tests, evidence files, logs, Slither reports) |
| AF-48 | WAITING | M (manages the external audit; scope: the tree at `portal9-audit-2026-10-26`) |
| AF-96 | INPUT | Potato (the treasury key holders, §4.8 #2) |
| AF-123 | DONE in part · WAITING | Andrew (the full portal list with `ARC_RPC_URL`; round 6 did not mention it) |
| AF-125 | OPEN (a standing rule until deploy) | M |
| AF-126 | OPEN | Potato (the Safe, §4.8 #3; then the production predictions) |
| AF-127 | OPEN | M |
| AF-128 | OPEN (only if the bond refresh is switched on) | M |
| AF-130 | WAITING | Andrew's round 4, or the CI `image` job once hosted CI runs (AF-28); the compose layout under Docker (round 6's hour was at `e84f5648`, B13 had no Docker) |
| AF-131 | OPEN (accepted as is; M may veto) | M |
| AF-132 | OPEN (at the merge) | Potato |
| AF-133 | OPEN | Potato |
| AF-134 | OPEN (the port implements the fallback) | Potato |
| AF-135 | OPEN | Potato (M for disclosures) |
| AF-161 | OPEN (accepted as is; M may veto) | M |
| AF-163 | OPEN (deploy-day values) | Potato |
| AF-170 | OPEN (accepted) | M |
| AF-171 | OPEN (accepted, by design) | M |
| AF-183 | DONE in part (keeper) · OPEN (the site's stale count lines) | Potato |
| AF-193 | OPEN (the v4 in-range notional's ±2 % span) | M |
| AF-194 | OPEN (the band fallback at `maxDeviationBps` 0; three deploy-time quotes take it, AF-204) | M |
| AF-195 | OPEN (no native-currency v4 candidates) | M |
| AF-196 | OPEN (an unlaunched quote's TWAP guard at the route cadence) | M |
| AF-197 | OPEN (the backfill starts at the `MONITOR` step after stage B: the range; the alerts' silence about `caughtUp`) | M / the keeper's operator |
| AF-204 | OPEN (the `twapGuard` venue, if any, for XAUM, ARGUS, GBPA and later WETH) | M |
| AF-217 | OPEN (S1 High: the transport drops a revert's error data; every browser quote fails) | Potato (the port; Q-22) |
| AF-218 | OPEN (S2: the DefiLlama adapter's five lanes and old launch event) | Potato (Q-23) |
| AF-219 | OPEN (S3: the server-side quote through the paid node; the relay counts calls, scopes log queries, refuses state overrides) | Potato (Q-24) |
| AF-220 | OPEN (S4: six smaller items) | Potato (Q-25) |
| AF-221 | OPEN (C1: the claim signing service splits a claim above about 36 tokens × five keys and simulates first) | Potato (Q-26) |
| AF-230 | OPEN (testnet USDC from Circle's faucet for a live testnet deployment: Andrew's optional request) | M |
| AF-232 | OPEN (B13 #1: batch the holder's P8 `pendingOf` reads before the pushes move) | M |
| AF-233 | OPEN (B13 #2: the `holders` table is bounded by the chain's history) | M |
| AF-234 | OPEN (B13 #3: the census pins window ends, a reorg at a pin rescans from `fromBlock`) | M |
| AF-235 | OPEN (B13 #4: `p8:launch-unplanned` informational before the old keeper's cranks stop) | M |
| AF-236 | OPEN (B13 #5: a third starter still crash-loops) | M |
| AF-237 | OPEN (B13 #6: pre-023 stores keep the scanning reads) | M |
| AF-238 | OPEN (B13 #7: the watchdog needs the webhook; is the external monitor mandatory before `KEEPER_SEND=1`?) | M |
| AF-239 | OPEN (B13 #8: the gas cap enforced whatever the chain id) | M |
| AF-240 | OPEN (B13 #9: `skip-run`'s scope; RATE's retry block) | M |
| AF-241 | OPEN (B13 #10: C2 names the old keeper's Portal 8 dividend schedule apart from its cranks) | Potato (C2), M |

By owner: M 26 (AF-28, AF-46, AF-48, AF-125, AF-127, AF-128, AF-131, AF-161, AF-170, AF-171, AF-193…AF-197, AF-204, AF-230,
AF-232…AF-240), Potato 15 (AF-01, AF-96, AF-126, AF-132, AF-133, AF-134, AF-135, AF-163, AF-183, AF-217…AF-221, AF-241),
Andrew 3 (AF-47, AF-123, AF-130). WAITING or INPUT: AF-01, AF-28, AF-46, AF-47, AF-48, AF-96, AF-123, AF-130 (unchanged since
run A9).

**Every row's status after run A15** (AF-01…AF-248: 227 rows, counted as in §4.11):

| Status | Count | Since run A14's count (§4.18) |
|---|---|---|
| **DONE** | 175 | 153, + AF-206 (B13), + AF-209…AF-215, AF-222…AF-229, AF-231, AF-243, AF-245…AF-248 |
| **CLOSED** | 8 | 5, + AF-216, AF-242, AF-244 |
| **DONE in part** | 5 | unchanged |
| **INPUT** | 2 | unchanged (AF-47, AF-96) |
| **WAITING** | 2 | unchanged (AF-48, AF-130) |
| **OPEN** | 35 | 20, − AF-206, + AF-217…AF-221, AF-230, AF-232…AF-241 |

---

### 4.20 Run A17: GBPA out and EURC on v3 after Aero's full launch, the rehearsals, the hand-off tag (2026-10-27)

**Run A17** (`portal9/audit-final-1`, session (am-13); M's run-A17 brief and rulings, 2026-10-27) takes **GBPA out of
the deploy** and **re-points EURC to its Uniswap v3 pool alone**, because liquidity is leaving the Aero Lite factory for
Aero's new full-launch CL factory (read-only runs **A16** and **A16b**, head 28,070,266, 2026-10-27 03:18 UTC; their
scratch notes are outside the repo, their facts are the rows below), updates the runbook after the move, rehearses both
ways and makes the hand-off tag `portal9-audit-2026-10-27`. **Audited paths changed** (`tools/deploy-config`,
`contracts-portal9/script`, `tools/portal9-broadcast`, `tools/portal9-eventscan`'s tests): the new tag is the new
`$AUDIT`; **`contracts-portal9/src` is unchanged** (`git diff 3fe7f7b7 HEAD -- contracts-portal9/src` empty), so every
predicted address stands. M's rulings of 2026-10-27: GBPA out at deploy (the Safe admits it later); EURC from its v3
pool alone (band 0; the keeper's TWAP guard covers a one-pool quote, but see AF-264); cirBTC unchanged (its primary is
v3); ARGUS's price-driven values accepted on deploy day; v4 stays out of every route (PRICE-1); Aero's new factory
`0x7F83235643181E440433400a027618Cd50879751` is approved later by a Safe batch after deploy, its tooling built in run
A18 before the external audit; **nothing in this run approves `0x7F83` or adds a pool on it**. RPC: `ARC_RPC_URL` the
official host (from `rpc.py`'s `OFFICIAL_ENDPOINTS`, exported, never typed), every RPC user serial, the fork at 25 CU/s;
no broadcast, nothing pushed; the root `SESSION_LOG.md` untouched. Commits, one per item, prefixed "Portal 9
audit-final (run A17)": the §8 row.

**Items 1–3.**

| ID | Item | Change | Where | Status |
|---|---|---|---|---|
| AF-249 | **GBPA out at deploy** (item 1; M 2026-10-27; DR-C-109; Tooling D1 I2 reversed for GBPA, as run A12 did for WETH, AF-176) | `measure.py` `NOT_AT_DEPLOY["GBPA"]` with run A16b's reason (its route pool held about $17, 0.000263x its floor; its liquidity on `0x7F83`); both configs re-measured at the pin with the fixed head 24,004,120 from the cache (diff: GBPA's `admitAtDeploy`, its `notAdmittedReason`, the comment; every value unchanged); the regenerated constants (`Quote("GBPA", …, false, false, 0, 0)`); **five quotes at deploy (USDC, EURC, cirBTC, XAUM, ARGUS), two baskets, seven canaries**: bundle 1 27 calls, canaries at Safe tx nonces 3–9, the fund 10 (5 transfers), the claims 11, the unpause 12 (`nonce()` 13); every test and count that pinned six quotes or eight canaries; `tools/portal9-broadcast`'s fallback `USDC_SAFE_NONCE` 11; the rehearsal's funding; the IA3 fixtures regenerated; the runbook, the deploy-scripts report, the README, the hand-off documents | `measure.py`, configs, `script/Portal9ArcConstants.sol`, tests, docs | **DONE (`35a1f0c3`)** |
| AF-250 | **EURC on its Uniswap v3 pool alone** (item 2; M 2026-10-27; DR-C-109; DR-C-108 superseded) | `ROUTES["EURC"]` = the v3 fee-500 pool `0x6fd5F2fb831940DcD61A98c5B3aCB7D8C6f3bFc1`, band 0; the Aero Lite pool `0xbe08…B7fa` no longer a route pool; both configs re-measured at the pin (fixed head 24,004,120; 153 requests, serial). **`remeasure.py diff`, 89 changed values, all EURC's or derived:** price 1,125,687,641,025,010,880 → **1,125,800,204,160,675,200** (the v3 TWAP alone), `minCrankRaw` 888,346 → **888,258**, band 25 → **0**, `pricePools[0]` the v3 pool (**window 960 s, floor 517,077,775,894**, its measured block: $45,957 balances at the pin, $1,129 to move 5% over the window at the 7-day minimum, flagged; headroom 15.8 at the pin, 29.6 at the fixed head), `pricePools[1]` gone, bUSDC-EURC's EURC unit 444,173 → **444,129** (expected $1.0000005), the Zap whitelist's EURC pool → the v3 pool (each constituent's primary), the flags (the Aero pool's three gone), the head check's Aero rows; every other quote unchanged. Constants (`Quote EURC` band 0, 7 `pricePools()` rows, `zapPoolWhitelist[0]`); tests; runbook §1 "Price sources" (with A16b's figures; the one-pool quotes at deploy XAUM, ARGUS, EURC; GBPA and WETH once admitted), spec v2.32 R-QR-4's table and §10 step 4 dated in place, register DR-C-109 | `measure.py`, configs, constants, tests, runbook, spec, register | **DONE (`77b08823`)** |
| AF-251 | **Runbook §6.4 generalised** (item 3a): "admitting a quote that was not admitted at deploy" (WETH, GBPA), with what the procedure checks (the admission table's row eligible, headroom ≥ 1.5, no flag; `routes`; `diff`; `price_pools.py check --admit`; `verify_batch.py`; the post-execution reads; every route pool on an approved venue), A16b's finding that both quotes' best pools are on `0x7F83` (not an approved venue), so both admissions **wait for run A18**, and GBPA **also for at least 7 days of history on a pool not dominated by one rebalancing position**; run A18 extends the tools | runbook §6.4 | **DONE (`5cf05676`)** |
| AF-252 | **The primary-pool rule** (item 3b): a two-pool quote whose primary falls under its floor still prices (the registry skips it, `ArgusV6QuoteRegistry.sol:425-446`) but its bond refresh fails (`_refreshBond` reads `pricePools[0]` only, `:498-511`), and so does any basket bond using it (`_basketBond`, `:476-490`); rule: the primary is the most stable pool; when it drains, re-order or replace the route promptly | runbook §6.5 | **DONE (`5cf05676`)** |
| AF-253 | **The keeper does not page on a drained primary while another pool prices** (item 3b; keeper `1a29cae1`, run B14's record, read with `git -C`, not edited): `p9:price-liquidity` is `warn` while any other route pool is above its floor, whether or not the drained pool is `pricePools[0]` (`keeper/src/modules/p9/monitor.ts:795-805`, B12 item 2), and its note says another pool still prices the quote; the bond-refresh duty (off by default, D-1) drops a `(0,false)` simulation with no alert. Proposed for a later keeper run: critical (or a separate `p9:bond-primary-drained`) when the drained pool is the primary of a two-pool quote, since the bond refresh fails; until then the operator treats it as urgent (runbook §6.5) | keeper | **OPEN** (M; a later keeper run) |
| AF-254 | **The deploy-day approval's expected out-of-band values** (item 3c), offline from run A16b's measurements file (no RPC): `measure.py`'s proposal at head 28,070,266 under the committed routes, against the committed config, by `remeasure.py`'s bands: **four out of band** (M names each with `--accept`): `quotes.ARGUS.minCrankRaw` 2.68x, `baskets.bUSDC-ARGUS.unitAmounts[1]` 2.68x (ARGUS's price, AF-260), `quotes.ARGUS.pricePools[0].twapWindow` 1,200 → 4,440 s (the window heuristic at lower liquidity), `quotes.EURC.pricePools[0].minLiquidity` 7.87x (the v3 pool's grown 7-day median); nearest in-band edges XAUM's window 1.875x, cirBTC's Aero floor 0.501x, ARGUS's floor 0.655x; the two other values A16b listed (GBPA's floor, EURC's Aero floor) are no longer pinned. A fresh A16b-style check runs within a day of the deploy and M's `--accept` names exactly what it lists | runbook §3.2 ("The bounds") | **DONE (`5cf05676`)** |
| AF-255 | **Run A16: Aero's full launch on Arc and its new CL factory** (read-only, head 28,001,935, 2026-10-26; A16b re-read at 28,070,266): Aero launched fully on 2026-10-21 with the CL factory `0x7F83235643181E440433400a027618Cd50879751` (Slipstream v1.1.0; created at block 27,050,844; its pools are EIP-1167 proxies to the implementation `0x1642634C8CB1C9f1B84c9a1a08534F8c3F4E89f8`). It is Aero's own: approved in Aero's V3 FactoryRegistry `0xCe44907DC45D3BFa3f5f6035B0e6E8B22D780A42` beside Aero Lite `0xb89Df768aF2CFE637ceB352c587Fe8edAf491d03`, the same owner (a 3-of-7 Safe `0x42255e3C2d0b71a0b006243148fdF1a71d054cE0`) and voter (`0x382409fad8503FbCdbB27A4211551fa03e884078`), listed as `clFactory` in dromos-labs/metadex-slipstream-public `deployment-addresses/cl-arc.json` (commit `cf1ae46f81`); its pools have gauges and staked liquidity (Aero Lite's do not). Aero says the Lite deployment "will upgrade"; LPs are moving out of Aero Lite, some through Aero's lpMigrator (`0x293B…`). Not an approved price venue: the registry cannot price from it | runbook header, §6.4; DR-C-109 | **OPEN** (M: the venue approval by a Safe batch after deploy; run A18 builds its tooling before the external audit) |
| AF-256 | **The liquidity migration by quote** (A16b, head 28,070,266): GBPA's route pool about $17 (0.000263x its floor), its `0x7F83` pool about $161k; EURC's primary Aero Lite pool 0.044x ($29k), its v3 pool 17.4x ($97k), its deepest pool `0x6f57b4c22155cef09f17184c954f227ff0493742` on `0x7F83` ($426k); cirBTC's v3 primary $11.24M (4.03x), its Aero Lite second pool 1.055x, migrating to `0x86a68d86465bcf19779454e1b4d31368740503c7` on `0x7F83`; WETH (not admitted) Aero Lite 0.61x, its `0x7F83` pool `0xad5eea00214715cce97cdc4d0d13e9ee2b57eace` $471k; XAUM and ARGUS (v3 only) unaffected | AF-249, AF-250, AF-259 | **CLOSED** (recorded; acted on by AF-249, AF-250) |
| AF-257 | **GBPA's new pool is one rebalancing position** (A16b): `0xF343caBe8bF938a7E413824CAea37bFD7aFA9708` on `0x7F83` (created at block 27,063,753; fee tier 250, tick spacing 1; cardinality 900) holds one manager-run position burned and re-minted every few blocks, with only dust before block 27,957,486; harmonic liquidity 0.107x the committed floor over 840 s, 0.0017x over 86,400 s; its 7-day median not meaningful until about 2026-11-02 | runbook §6.4 | **OPEN** (M: GBPA's admission after run A18 and at least 7 days of history not dominated by one position) |
| AF-258 | **EURC's bond-path failure** (A16b): the registry still priced EURC from the v3 pool (17.4x) while its primary sat at 0.044x, but `_refreshBond` reads `pricePools[0]` only, so `refreshBondPrice(EURC)` and bUSDC-EURC's basket bond failed | AF-250, AF-252 | **DONE (`77b08823`; the rule `5cf05676`)** |
| AF-259 | **cirBTC's and WETH's migration** (A16b): cirBTC's Aero Lite second pool `0xd945cAEe4635BcD7FB8A9fA74dC1D0c4C1472782` at 1.055x its floor and moving to `0x86a6…03c7`; its primary (v3, 4.03x) is unaffected, so M keeps cirBTC unchanged; WETH's committed Aero Lite pool `0x6F302dECb49fB30B2D2c609BDD16e04e7Dd096FC` at 0.61x, its best pool on `0x7F83` | runbook §6.4, §6.5 | **OPEN** (M: cirBTC's second pool under the §6.5 rules if it drains; WETH waits for run A18) |
| AF-260 | **ARGUS's price drop** (A16b): $0.016077 at the pin → $0.006016 (−62.6%), unrelated to Aero; ARGUS's `minCrankRaw` and bUSDC-ARGUS's ARGUS unit move 2.68x and its proposed window 1,200 → 4,440 s, out of band | AF-254 | **CLOSED** (M, 2026-10-27: accepted on deploy day; named with `--accept`) |
| AF-261 | **A16b compared no bytecode against Aero's published source.** Run A16 read the new factory's and pool implementation's code (factory 9,547 bytes; the implementation 24,315 bytes, 14,686 bytes differing from Aero Lite's, the same 48-selector ABI, solc 0.7.6 metadata) but neither run built Aero's published source and compared it with the runtime code | — | ~~**OPEN** (run A18: before the venue approval, compare `0x7F83`'s and its pool implementation's runtime code with Aero's published source)~~ **DONE (run A18 item 5(b), 2026-10-27): a match of every executable byte.** dromos-labs/metadex-slipstream-public at `cf1ae46f81bc45d5c0b7d15d22ef8c84eb777403` (GitHub's tarball, sha256 `a9874ad5…4f02`, unpacked into its own directory and read as data; its `deployment-addresses/cl-arc.json` names `clFactory` `0x7F83…9751`, `clPoolImplementation` `0x1642…89f8` and `clPoolNonSwapPath` `0x1AD7A8703eBFf81C0d753190938f228672Ec7e42`), compiled with its own settings (solc 0.7.6+commit.7338295f, the official macOS binary, sha256 `a6a8f9f9…d1ab` as published; optimizer 200 runs, EVM istanbul; `@openzeppelin/contracts` 3.4.2-solc-0.7 from npm, integrity `sha512-W6Qm…WpA==` as the registry lists it; the library linked at its deployed address, 16 sites) and compared with the runtime code at block 28,173,121: `CLPool` 24,262 of 24,262 executable bytes identical, `CLPoolNonSwapPath` 18,208 of 18,208 (its self-address word masked), `CLFactory` 9,494 of 9,494 (8 immutables masked). Only the CBOR metadata differs: the deployed code was built with `bytecodeHash: ipfs` (the repo's `hardhat.config.ts` says `none`, its `foundry.toml` takes the default ipfs), and the ipfs hash of the metadata (which commits to the source paths and settings, not to code) did not reproduce exactly (`CLPool` on chain `…8259f716…`, rebuilt `…40e858ce…`); runbook §6.7 step 1's evidence |
| AF-262 | **AF-204's text swaps GBPA's and WETH's route pools** (item 3e): it says "GBPA Aero `0x6F30…96FC`, WETH Aero `0x5e93…02AE`"; the committed pools are GBPA Aero Lite `0x5e9331bf…02AE` and WETH Aero Lite `0x6F302dEC…96FC` (`measure.py` `ROUTES`). A dated correction in AF-204 | AF-204 | **DONE (`5cf05676`)** |
| AF-263 | **The run-A13 / A14 blocks still call `portal9-audit-2026-10-25` and `-10-26` "local, not pushed"** (item 3e): both are on `origin` (`git ls-remote --tags origin`, read 2026-10-27: `6f486d99` → `95c04a77`, `7c1533f2` → `cc6a2b41`, the local objects); dated notes in `POTATO_HANDOFF.md` and `PORTAL9_SCOPE_AND_HANDOFF.md` (§1 already said so, run A15) | hand-off documents | **DONE (`5cf05676`)** |
| AF-264 | **EURC's TWAP-guard candidate at deploy** (found in item 3, report only): keeper run B14 (`f880b531`) picks a one-pool quote's guard venue from candidates on venues approved in `priceVenues`, at least `twapGuard.autoMinUsd` (default $30,000), agreeing with the primary. At A16b's head EURC's best candidate on an approved venue is its old Aero Lite pool at **$29,330** (under the default bar); its other v3 pools are dust, its v4 pools spot-only; the `0x7F83` pool is not on an approved venue. So on deploy day the keeper may report `p9:twap-guard-missing:EURC` ("no candidate above the bar") or fall back to a v4 pool, and the guard M's ruling relies on may be thin until run A18. **Corrected 2026-10-27 (run A18, item 1) against the keeper's actual rule** (`1a29cae1`: `monitor-liquidity.ts` `alternatives` values a v3/CL candidate by its TVL and a hookless v4 candidate by its in-range notional over ±198 ticks, both at the route's primary price; `chooseGuardVenue` keeps those ≥ `autoMinUsd` and within the agreement band, 100 bps with no band, and prefers v3/CL with an oracle, then spot-priced v3/CL, then v4), computed offline from A16b's measurements file at 28,070,266 under the committed routes: **EURC** has no v3/CL candidate above the bar (its Aero Lite pool $29,330, its other v3 pools $19 and less), but the spec's hookless v4 EURC/USDC pool `0xeb0fd02fb8044d5514fb6e165ee134fd547eff0378bb33b76f4b81d8b03bd1ae` (fee 500, spacing 10) holds **$213,364** of in-range notional 1 bp from the primary, so the keeper **chooses it, flagged `v4Only`**, rather than reporting missing (AF-193: a v4 pool's ±2 % notional can overstate a narrow position); **ARGUS** chooses the v4 pool `0xebde8959fac1a0a1f837189e7f00f40566f4c1fc6efa3b3c987222222fd31455` ($35,501, 33 bps; `v4Only`, close to the bar, AF-273); **XAUM** has nothing above $195, so `p9:twap-guard-missing:XAUM` ("no candidate above $30000"); WETH and GBPA (not admitted) none. After the Safe approves `0x7F83` (runbook §6.7, run A18) its EURC pool `0x6f57b4c22155cef09f17184c954f227ff0493742` ($426k, cardinality 900) is a CL candidate with an oracle once the keeper's monitor file lists the factory (run A18 item 7), and the planned route change (runbook §6.5 step 1) makes EURC a two-pool quote, which needs no guard | keeper config (`twapGuard`), AF-204 | **OPEN** (M: ~~pin a venue in `twapGuard.venues`, lower `autoMinUsd` for EURC, or accept until run A18~~ **run A18: accept the keeper's v4-only choices for EURC and ARGUS and XAUM's missing guard on deploy day, or pin a venue; EURC's guard ends when its route gains `0x7F83`'s pool (runbook §6.5)**) |

**Item 4, the rehearsals and the checks.**

| ID | Item | Change | Where | Status |
|---|---|---|---|---|
| AF-265 | **The plain rehearsal, five quotes and seven canaries** (item 4): `tools/portal9-rehearsal --fresh all` on a fresh plain anvil 1.7.1 fork of Arc at 23,926,200 (25 CU/s) with a clean worktree of the keeper at its tip `1a29cae1` (run B14; Node 24.21.0), one attempt, 3 min 58 s: stage A 17 tx 38,232,544, stage B 9 tx 5,386,836 (unchanged); bundle 1 **27 calls, 1,937,890** gas (A15: 29, 2,338,555); bundle 2 2,877,581; `check` **230 / 0** (256 / 0); the manifest **7 canaries, 0 skipped**; the canaries at Safe tx nonces **3–9**, the fund at **10** (5 transfers, 278,680), 8 × 27 = 216 trader buys, converged 7/7 after 100 blocks, the keeper's driver 7 = 7 from the manifest, 30 passes, 0 refusals, **62 sends all proved** (A15: 71), the claims at **11** (741,957), the unpause at **12**, **`nonce()` 13**. The `.anvil` set regenerated and committed from it (bundles 1–2, the seven canary bundles and sidecars, the GBPA files removed, fund, claims, the manifest, both anchor sheets re-made with `verify_batch.py anchors` against the fork at nonces 0–1 and 3–11, the keeper report, the log section); the predicted file byte-identical; `test_runbook.py`'s EURC opening buy 44,412,854 | runbook §9 (A17) part 1; `docs/portal9/deploy/*.anvil.*` | **DONE (`60f108e0`)** |
| AF-266 | **The same on Circle's Arc Foundry, no USDC stand-in** (item 4): `REHEARSAL_USDC=native` on an `arc-anvil` v0.8.0-2 fork at 23,926,200 (network `arc`, Zero6), the same keeper, one pass, 3 min 37 s: bundle 1 1,942,693, bundle 2 2,904,099, `check` 230 / 0, the manifest byte-identical to the plain run's, the canaries at 3–9 (the USDC canary through the real precompile), the fund at 10 (265,755), forge's four non-USDC canaries × 8 rounds (12 tx a round), `canary-trade-usdc`'s code: the `--simulate` dry run read all three USDC-moving canaries, then 24 buys every receipt status 1 (the Safe's nonce 11 read before every round), converged 7/7 after 200 blocks, the keeper 7 = 7, 62 sends all proved, the claims at 11, the unpause at 12, `nonce()` 13. Its fork-time files not committed (the log section is) | runbook §9 (A17) part 2 | **DONE (`60f108e0`)** |
| AF-267 | **The checks** (item 4; §6 "Run A17's checks"): build, `make test`, `make ci`, `make test-fork`, every pytest suite, audit-index, mutate-check and pymutate, against run A15's; the first `make ci` and `make test-fork` of the chain found the last two pins of the old route set (`test_portal9_deploy.py`'s committed-manifest count 8; `ArgusV6DeployScripts.t.sol`'s checker case 6, which re-registers EURC's pool 0 through a rogue reader of the Aero Lite kind: EURC's pool 0 is the v3 pool now, so the v3 kind's reader), both fixed in this commit, and the full runs repeated green; `src/` unchanged, the 18 predicted addresses byte-identical | §6 | **DONE (`60f108e0`)** |

| AF-268 | **The hand-off tag `portal9-audit-2026-10-27`** (item 5; annotated, local, not pushed) on this branch's tip after run A17's records commit (its full hash: `git rev-parse portal9-audit-2026-10-27^{}`, the tag message and the session log (am-13)); its message as run A14's: the contracts head, keeper tip `1a29cae1`, site `f7618e8d`, spec v2.32, `src/` identical to `3fe7f7b7`'s, the audited paths changed since `portal9-audit-2026-10-26`, the not-final rows with owners. The hand-off documents name it with how to get its hash. `portal9-audit-2026-10-26` not moved | runbook header and §1 row 16, the deploy-scripts report §5.3 step 1, `POTATO_HANDOFF.md`, `PORTAL9_SCOPE_AND_HANDOFF.md`, `OPEN_QUESTIONS_FOR_POTATO.md`, `PORTAL9_DECISIONS_CHANGELOG.md`, `DECISIONS_TREE.md`, §1 | **DONE (the records commit, session (am-13))** |

**Every row that is not final after run A17:** §4.19's 44 rows (AF-48's scope now `portal9-audit-2026-10-27`; AF-204's
one-pool quotes now XAUM, ARGUS and EURC), plus AF-253, AF-255, AF-257, AF-259, AF-261 and AF-264 (M): **50** (M 32,
Potato 15, Andrew 3). AF-48 stays WAITING (M), its scope the tag `portal9-audit-2026-10-27`.

| Row | Status | Owner |
|---|---|---|
| AF-01 | DONE in part · INPUT | Potato (the three independent signing services' addresses, §4.8 #1) |
| AF-28 | DONE in part · INPUT | M (one green hosted keeper run; billing, AF-46's runner) |
| AF-46 | DONE in part · INPUT | M (the runner for the hosted contract jobs) |
| AF-47 | INPUT | Andrew (`R2`'s and round 6's tests, evidence files, logs, Slither reports) |
| AF-48 | WAITING | M (manages the external audit; scope: the tree at `portal9-audit-2026-10-27`) |
| AF-96 | INPUT | Potato (the treasury key holders, §4.8 #2) |
| AF-123 | DONE in part · WAITING | Andrew (the full portal list with `ARC_RPC_URL`; round 6 did not mention it) |
| AF-125 | OPEN (a standing rule until deploy) | M |
| AF-126 | OPEN | Potato (the Safe, §4.8 #3; then the production predictions) |
| AF-127 | OPEN | M |
| AF-128 | OPEN (only if the bond refresh is switched on) | M |
| AF-130 | WAITING | Andrew's round 4, or the CI `image` job once hosted CI runs (AF-28); the compose layout under Docker (round 6's hour was at `e84f5648`, B13 had no Docker) |
| AF-131 | OPEN (accepted as is; M may veto) | M |
| AF-132 | OPEN (at the merge) | Potato |
| AF-133 | OPEN | Potato |
| AF-134 | OPEN (the port implements the fallback) | Potato |
| AF-135 | OPEN | Potato (M for disclosures) |
| AF-161 | OPEN (accepted as is; M may veto) | M |
| AF-163 | OPEN (deploy-day values) | Potato |
| AF-170 | OPEN (accepted) | M |
| AF-171 | OPEN (accepted, by design) | M |
| AF-183 | DONE in part (keeper) · OPEN (the site's stale count lines) | Potato |
| AF-193 | OPEN (the v4 in-range notional's ±2 % span) | M |
| AF-194 | OPEN (the band fallback at `maxDeviationBps` 0; three deploy-time quotes take it, AF-204) | M |
| AF-195 | OPEN (no native-currency v4 candidates) | M |
| AF-196 | OPEN (an unlaunched quote's TWAP guard at the route cadence) | M |
| AF-197 | OPEN (the backfill starts at the `MONITOR` step after stage B: the range; the alerts' silence about `caughtUp`) | M / the keeper's operator |
| AF-204 | OPEN (the `twapGuard` venue, if any, for the one-pool quotes: XAUM, ARGUS and, since run A17, EURC; GBPA and WETH once admitted; keeper B14 picks one automatically, AF-264) | M |
| AF-217 | OPEN (S1 High: the transport drops a revert's error data; every browser quote fails) | Potato (the port; Q-22) |
| AF-218 | OPEN (S2: the DefiLlama adapter's five lanes and old launch event) | Potato (Q-23) |
| AF-219 | OPEN (S3: the server-side quote through the paid node; the relay counts calls, scopes log queries, refuses state overrides) | Potato (Q-24) |
| AF-220 | OPEN (S4: six smaller items) | Potato (Q-25) |
| AF-221 | OPEN (C1: the claim signing service splits a claim above about 36 tokens × five keys and simulates first) | Potato (Q-26) |
| AF-230 | OPEN (testnet USDC from Circle's faucet for a live testnet deployment: Andrew's optional request) | M |
| AF-232 | OPEN (B13 #1: batch the holder's P8 `pendingOf` reads before the pushes move) | M |
| AF-233 | OPEN (B13 #2: the `holders` table is bounded by the chain's history) | M |
| AF-234 | OPEN (B13 #3: the census pins window ends, a reorg at a pin rescans from `fromBlock`) | M |
| AF-235 | OPEN (B13 #4: `p8:launch-unplanned` informational before the old keeper's cranks stop) | M |
| AF-236 | OPEN (B13 #5: a third starter still crash-loops) | M |
| AF-237 | OPEN (B13 #6: pre-023 stores keep the scanning reads) | M |
| AF-238 | OPEN (B13 #7: the watchdog needs the webhook; is the external monitor mandatory before `KEEPER_SEND=1`?) | M |
| AF-239 | OPEN (B13 #8: the gas cap enforced whatever the chain id) | M |
| AF-240 | OPEN (B13 #9: `skip-run`'s scope; RATE's retry block) | M |
| AF-241 | OPEN (B13 #10: C2 names the old keeper's Portal 8 dividend schedule apart from its cranks) | Potato (C2), M |
| AF-253 | OPEN (the keeper pages on a drained primary of a two-pool quote: a later keeper run) | M |
| AF-255 | OPEN (Aero's new factory `0x7F83` approved as a venue by a Safe batch after deploy; run A18's tooling) | M |
| AF-257 | OPEN (GBPA's admission: after run A18 and 7 days of history not dominated by one position) | M |
| AF-259 | OPEN (cirBTC's Aero Lite second pool under §6.5 if it drains; WETH waits for run A18) | M |
| AF-261 | OPEN (compare `0x7F83`'s and its pool implementation's code with Aero's published source before the approval) | M (run A18) |
| AF-264 | OPEN (EURC's TWAP-guard candidate at deploy: its Aero Lite pool $29,330 under `autoMinUsd` $30,000) | M |

By owner: M 32 (AF-28, AF-46, AF-48, AF-125, AF-127, AF-128, AF-131, AF-161, AF-170, AF-171, AF-193…AF-197, AF-204, AF-230,
AF-232…AF-240, AF-253, AF-255, AF-257, AF-259, AF-261, AF-264), Potato 15 (AF-01, AF-96, AF-126, AF-132, AF-133, AF-134,
AF-135, AF-163, AF-183, AF-217…AF-221, AF-241), Andrew 3 (AF-47, AF-123, AF-130). WAITING or INPUT: AF-01, AF-28, AF-46,
AF-47, AF-48, AF-96, AF-123, AF-130 (unchanged since run A9).

**Every row's status after run A17** (AF-01…AF-268: 247 rows, counted as in §4.11):

| Status | Count | Since run A15's count (§4.19) |
|---|---|---|
| **DONE** | 187 | 175, + AF-249…AF-252, AF-254, AF-258, AF-262, AF-263, AF-265…AF-268 |
| **CLOSED** | 10 | 8, + AF-256, AF-260 |
| **DONE in part** | 5 | unchanged |
| **INPUT** | 2 | unchanged (AF-47, AF-96) |
| **WAITING** | 2 | unchanged (AF-48, AF-130) |
| **OPEN** | 41 | 35, + AF-253, AF-255, AF-257, AF-259, AF-261, AF-264 |


### 4.21 Run A18: keeper run B14, Aero's new factory as a post-deploy price venue, the official host's limits (2026-10-27)

**Run A18** (`portal9/audit-final-1`, session (am-14); M's run-A18 brief, 2026-10-27) builds and proves the path for
Aero's full-launch CL factory `0x7F83235643181E440433400a027618Cd50879751` to become a price venue **after** the deploy
(a Safe batch, M's decision; AF-255), records keeper run B14, and hardens the deploy-day re-measure against the official
RPC's limits, before the external audit so the audit covers it. **The run's hard rule: the deploy does not change.**
`0x7F83` is not a deploy-time venue; the committed configs, the predicted file, bundles 1 and 2, the canary batches,
the manifest and both anchor sheets stay byte-identical to `f74f4dea`'s, and the rehearsal at the pin gives run A17's
figures (item 9). `contracts-portal9/src` is unchanged. RPC: `ARC_RPC_URL` the official host (exported from `rpc.py`'s
`OFFICIAL_ENDPOINTS`, never typed), every RPC user serial, at least 1 s apart, `eth_getLogs` at most 2,000 blocks and one
address a query, exponential backoff to 10 min on any error; the forks at 25 CU/s; no broadcast, nothing pushed; the
root `SESSION_LOG.md` untouched. Commits, one per item, prefixed "Portal 9 audit-final (run A18)": the §8 row.

**Item 1, keeper run B14 recorded** (`~/argus/p9-af-keeper` at `1a29cae1`, `keeper/HANDOFF.md` "Run B14 (2026-10-26)",
read with `git -C`, not edited; three items from `bbade053`, keeper only, fakes and fixtures, no RPC).

| ID | Item | Change | Where | Status |
|---|---|---|---|---|
| AF-269 | **The TWAP guard picks its own second venue** (B14 item 1, `f880b531`; M 2026-10-26: every quote, admitted at deploy or later, the same protection with no per-token setup) | At each route check (`routeCheckBlocks`, 600 blocks, and the first check of a quote admitted later) the route monitor's verified candidates (every configured venue and tier, the hookless v4 pools of the backfill; each on a venue approved in the registry's `priceVenues`, bound to a reader, verified against its factory or its v4 pool id, valued in dollars at the route's primary; never a route pool) go through `chooseGuardVenue`: at least `twapGuard.autoMinUsd` (new key, default 30,000, a whole number of dollars 1 to 10¹²), agreeing with the primary within the band's `warnBps` (100 bps with no band), ordered v3/CL with a usable oracle, then spot-priced v3/CL, then v4 (flagged `v4Only`, AF-193), deepest within the class; kept while eligible, replaced by a better class or a pool at least twice as deep; a `twapGuard.venues` entry still wins (a manual pin); a route of two or more pools drops the choice. Persisted (`p9_monitor_state` `twap-auto:<quote>`), shown in `/status` `twapGuard[]`, every change the event alert `p9:twap-guard-venue:<quote>` (warn); `p9:twap-guard-missing:<quote>` holds with its reason. **The band stays a deploy-day measurement with no default**: without it the choice is made and shown and nothing is compared, and `handoff-check --post-deploy` refuses by name (`TwapGuardBandError`) with the P9 module on. So the deploy-day keeper input is the band, not the venues (§4.8 row 8, AF-204, AF-264) | keeper (`monitor-twap-guard.ts`, `monitor.ts`, `handoff-check`, `deploy/p9-monitor.json.example`, `test/audit-final-b14.test.ts`) | **DONE (keeper `f880b531`)** |
| AF-270 | **A census-only Portal 8 holder mode** (B14 item 2, `affed6f8`) | `holderFile` `p8` takes `"census"` (one key, three exclusive states: absent or `false` off, `"census"` census only, `true` census and pushes as before; anything else refused by name, `HolderPolicyError`): the census runs and `/status` `p8Holders` reports it with `mode`, and no Portal 8 dividend push is ever planned or sent whatever `send.json` says, so the proof of the census (H12) runs on a host whose Portal 9 holder pushes are on; the tick body moved to `src/modules/holders/p8.ts` (`holderP8Tick`) and is tested with fakes; `deploy/holders.json.example` is census mode; runbook §0 item 5 and §B step 1, HANDOFF §D H12 | keeper | **DONE (keeper `affed6f8`)** |
| AF-271 | **AF-238 decided and documented** (B14 item 3, `11475196`; M, 2026-10-26) | **The external dead-man monitor (H23) is required before `KEEPER_SEND=1`**, beside the api process's alert watchdog (B13), which cannot page when the whole service, its host or the webhook channel is down: HANDOFF step 3.5's list (a last bullet, the monitor live and paging, not checked by the code), step 4, step 6, §D H23 and both §1 H23 rows; `docs/CUTOVER_RUNBOOK.md` §0 item 1 and §B step 3; `docs/POTATO_HOST_HANDOFF_DRAFT.md`; `handoff-check` prints one reminder line on stderr after its full and `--post-deploy` success line (`H23_REMINDER`, not a verdict; stdout unchanged). **Contracts documents (this item):** runbook 12.7 and §10 step 1, `POTATO_HANDOFF.md` (b) step 4, register DR-OPS-24 and the changelog's | keeper; runbook 12.7, §10; `POTATO_HANDOFF.md`; DR-OPS-24 | **DONE (keeper `11475196`; the contracts documents, item 1)** |
| AF-272 | **B14's record and checks** (`1a29cae1`) | HANDOFF "Run B14 (2026-10-26)": the design and its refinements, the new keys (`twapGuard.autoMinUsd`; `twapGuard.band` optional without a pin; `holderFile` `p8: "census"`), the alerts (`p9:twap-guard-venue:<quote>` new; §6 78 rows, 89 key patterns), what the guard needs on deploy day (the band only). Checks at `11475196` (Node 24.21.0): typecheck clean; `npm test` **816, 815 pass, 0 fail, 1 skipped** (B13: 798 / 797 / 1); `test:a6` 1/1; `handoff-check` in three modes without Docker, with the new refusals `TwapGuardBandError` (`--post-deploy` without a band) and `HolderPolicyError`. **Docker not available** (the image job's check not run inside the image; AF-130 stays open) | keeper | **DONE (recorded)** |
| AF-273 | **B14 found #1:** a candidate hovering at `autoMinUsd` can be chosen and dropped at successive route checks (one `p9:twap-guard-venue` event and one missing toggle per change, at most every `routeCheckBlocks`): the bar has no margin, by design. On Arc at A16b's head ARGUS's best candidate (`0xebde…1455`, $35,501, AF-264) sits close to it | keeper | **OPEN** (M; accept, lower `autoMinUsd` below the pool's typical depth, or pin) |
| AF-274 | **B14 found #2:** the automatic choice comes from candidates on approved `priceVenues` only, so a deep pool on a venue the Safe has not approved (Aero's `0x7F83` today) is never chosen; and a quote is one-pool by `pricePools.length === 1` whatever its band (a one-pool route with a non-zero band is guarded too) | keeper; runbook §6.7 (run A18) | **OPEN** (M; `0x7F83`'s pools become candidates after the §6.7 approval and the keeper's monitor-file entry, run A18 item 7) |
| AF-275 | **B14 found #3:** with no band the choice uses the 100 bps floor; once the band is set, a choice made at 100 bps is re-evaluated at `warnBps` only when the hysteresis allows, and a choice that then disagrees pages as `p9:twap-deviation`, the intended outcome | keeper | **CLOSED** (the intended outcome) |
| AF-276 | **B14 found #4:** the choice is dropped when the route grows to two pools, but a pin (`twapGuard.venues`) is compared whatever the route, as before | keeper | **OPEN** (M; accept) |
| AF-277 | **B14 found #5:** `handoff-check --post-deploy` refuses on a missing band whenever the P9 module is on (it cannot know offline whether a one-pool quote exists); at deploy three do (XAUM, ARGUS, EURC), so the refusal is right | keeper | **CLOSED** (right at deploy) |
| AF-278 | **B14 found #6:** census mode needs `p8.yaml` present (`params.portal`, `params.fromBlock`); with `p8.yaml` `OFF` the crank's C9 read-only watcher fills the P8 launch store the census reads, so the holder's census depends on the crank running beside it (as the pushes always did) | keeper | **OPEN** (M; accept) |
| AF-279 | **B14 found #7:** the runbook's proof (3) of the holder path is now the first pushes themselves after the switch to `p8: true` (census mode plans nothing, by M's rule) | keeper `docs/CUTOVER_RUNBOOK.md` §0 item 5 | **OPEN** (M; accept) |
| AF-280 | **B14 found #8:** `handoff-check`'s reminder is text on stderr; the CI image job and the examples test compare stdout only, so nothing enforces that an operator reads it. H23 stays POTATO INPUT: the monitor live and paging before `KEEPER_SEND=1` is Potato's to prove | keeper HANDOFF step 4, §D H23 | **OPEN** (Potato: H23 live and paging before `KEEPER_SEND=1`) |
| AF-281 | **B14 found #9:** B13's found #7 (AF-238) is answered by M's decision; its row stays as the historical record | AF-238 | **CLOSED** (answered: AF-238 DONE) |
| AF-282 | **B14 found #10 (for contracts run A16):** the keeper's guard reads a v3/CL pool's `slot0` and a hookless v4 pool's storage directly (as a pin did), not through the registry's readers, so a reader-kind change in the registry does not change what the guard compares. `0x7F83`'s pools answer `slot0()` with `sqrtPriceX96` and `tick` first (Slipstream), so the guard reads them as any CL pool once they are candidates | keeper | **CLOSED** (report only) |
| AF-283 | **The contracts documents that said the guard venue is hand-configured, or that the external monitor was not required, corrected** (item 1) | Dated notes: §4.8 row 8, AF-204 (what is left: the band, and the choices of AF-264), AF-238 (DONE), AF-264 (against the keeper's actual rule: EURC and ARGUS v4-only choices, XAUM none); register DR-K-20, DR-OPS-24 and DR-OPS-40 and the changelog's three entries; `OPEN_QUESTIONS_FOR_POTATO.md` Q-17; `POTATO_HANDOFF.md` (the run-A14 block's guard line, (b) step 4); `PORTAL9_SCOPE_AND_HANDOFF.md` (the run-A14 block); runbook 12.7 and §10 step 1 | docs | **DONE (item 1)** |

**Items 2–6 and 8, the post-deploy venue, the official host's limits.**

| ID | Item | Change | Where | Status |
|---|---|---|---|---|
| AF-284 | **A second factory per venue kind in the tooling** (item 2) | `arc_constants.py` `KNOWN_VENUES`: every factory per kind, pinned as measured on Arc at block 28,173,121 (read-only, serial, 118 requests): the factory's runtime code hash; an Aero CL factory's `poolImplementation`, its code hash and `poolCodeHash` (every pool an EIP-1167 clone: Aero Lite `0x0Df9…e19B` / `0x50e1…bfdd`, `0x7F83`'s `0x1642…89f8` / `0x55e3…2a45`); Uniswap v3's CREATE2 `poolInitCodeHash` (the standard `0xe34f…8b54`); the fee tiers or tick spacings; the reader; stage DEPLOY (Uniswap v3, Aero Lite, the PoolManager: `measure.py` `VENUE`, bundle 1's `priceVenues`, unchanged) or POST_DEPLOY (`0x7F83`, `AERO_LITE_TWAP`, spacings 1, 10, 50, 100, 150, 200, 250; Aero's FactoryRegistry `isTargetFactoryApproved` true). Generated `Portal9ArcConstants.sol`: `priceVenues()` byte-identical in what it returns; a new `postDeployVenues()` no deploy script reads. `measure.py` enumerates every known TWAP factory of a kind (`0x7F83` at its spacings; none at the pin, where it has no code), marks each candidate (`venueKey`, `factory`, `approvedAtDeploy`), refuses a `ROUTES` pool on a post-deploy venue before any request, marks an Aero CL pool that is not the pinned clone not eligible, and names the best post-deploy pool `postDeployWinner`, never `winner`; `remeasure.py routes` prints it as a NOTE. `0x7F83` refused at deploy by `infra_problems` (the preflight, `tools/portal9-deploy`), `verify_batch.py`'s configure re-derivation and the forge gate (`IA3DeployChecks` `test_A18_measuredPinsRefuseThePostDeployVenue`); a price-pools batch accepts a pool on any known venue of its kind and refuses an unknown factory or a kind mismatch. Two older mutants re-anchored (A12-8, I6), killed. The pin re-measure: both configs and the v4 index byte-identical | `tools/deploy-config`, `script/Portal9ArcConstants.sol`, `test/ia`, README | **DONE (`93db7ba0`)** |
| AF-285 | **A verified Safe batch to approve, or withdraw, a price venue** (item 3; runbook §6.7) | `venues.py` (its own tool, not a `price_pools.py` subcommand: a venue is registry-wide; its batch is one call with its own refusals and its own kind in `verify_batch.py`): ONE Safe transaction, ONE call, `QuoteRegistry.setPriceVenue(<factory>, bytes32(<kind>), true)`, for a known POST-DEPLOY venue only; `--withdraw` (`…, false`) for any known venue, refused while a live route uses it (every config quote the registry admits: `pricePools` read on chain, a TWAP pool's venue its `factory()`, a v4 pool's the PoolManager); `evidence` (the pins read live) and `post-check` (`priceVenues` = (true, kind); `setPricePools(quote, [a pool on it], 0)` passing in an `eth_call` from the Safe). `verify_batch.py`: the kinds `venue-approve` / `venue-withdraw` (`meta.name` `Portal 9 price venue approve|withdraw <KEY> (runbook 6.7)`), the call re-derived from the known list, at `verify` the pins re-read (approve) or the live routes (withdraw); a price-pools batch's `verify` requires every pool's venue approved on chain with its kind. Runbook §6.7. Mutants `deploytools-a18.json`: **24 / 24 killed** | `venues.py`, `verify_batch.py`, tests, mutants, runbook §6.7, README | **DONE (`6da78ca7`)** |
| AF-286 | **The concentration rule in `measure.py`** (item 4), **built and measured, stopped before it gates eligibility** | Three rules per TWAP pool from the same 7-day history, each with its reliability (README rule 7): (a) 7 days of history (code at the history's first block: reliable); (b) the 7-day minimum of the window's harmonic liquidity at least `A18_HARMONIC_MIN_OVER_FLOOR` (1.0, M's rule) × the floor (reliable at block granularity); (c) the largest position's share of all in-range liquidity-time at most `A18_MAX_POSITION_SHARE` (0.5; a position = the pool's key from the week's `Mint` / `Burn`; liquidity-weighted; a lower bound: liquidity minted before the window is unattributed, NPM positions sharing a range merge). The table's columns `7d`, `hmin/fl`, `top pos`, `A18`. **At the pin the committed EURC (b 0.48) and XAUM (b 0.993) deploy routes and GBPA's (b 0.0064, c 0.95) fail**, so by the brief's stop condition the rules are advisory (`a18Rules`), never part of `eligible`; runbook §6.4's admissions read them (a pool that fails is not admitted). M rules on the defaults (0.25 × the floor for (b) would pass both deploy routes and still fail GBPA's). **Today** (item 8's run, head 28,184,551, 2026-10-28): every committed deploy route passes all three (EURC v3 (b) 1.22, (c) 0.28; XAUM (b) 4.0; cirBTC, ARGUS, WETH's Aero Lite pool pass); all four `0x7F83` pools fail (a) and (b) (created after the history's first block, so their 7-day harmonic minimum is 0), and on (c) EURC's `0x6f57` 0.92, WETH's `0xad5e` 0.52, cirBTC's `0x86a6` 0.35, GBPA's `0xF343` 0.998; GBPA's Aero Lite route pool holds $17 | `measure.py`, README rule 7, runbook §6.4 | **DONE in part (`5b63564d`) · OPEN (M: the defaults, then the gate)** |
| AF-287 | **The new factory's pool code, on a fork** (item 5(a)) | `test/a18/fork/AeroClVenueFork.t.sol` (test files only), Arc at block 28,173,121: the pins are the chain's (factory code, `poolImplementation()`, its code, the four pools' clone code); `ArgusV6AeroLiteTwapReader` confirms `0x7F83`'s EURC, cirBTC, WETH and GBPA pools (and refuses them against Aero Lite), reads their six-field `slot0`, and its TWAP equals each pool's own `observe()` maths and refuses a floor one above the window's harmonic liquidity; a QuoteRegistry from the committed config's constructor arguments refuses a pool on `0x7F83` until `setPriceVenue(0x7F83, AERO_LITE_TWAP, true)`, then EURC [v3 primary, `0x6F57…3742`] and cirBTC [v3 primary, `0x86A6…03c7`] at band 25 price and refresh their bond; GBPA's pool (harmonic L 1.79e11, 0.045× GBPA's committed floor) is refused, and priced at a floor at its harmonic L. **4 / 4** (alone, 33 s at 25 CU/s; in `make test-fork`) | `contracts-portal9/test/a18/fork` | **DONE (`78e31916`)** |
| AF-288 | **The pool implementation's bytecode against Aero's published source** (item 5(b); AF-261) | dromos-labs/metadex-slipstream-public `cf1ae46f…7403`, compiled with its own settings: `CLPool` 24,262 / 24,262 executable bytes identical to `0x1642…89f8`'s runtime, `CLPoolNonSwapPath` 18,208 / 18,208, `CLFactory` 9,494 / 9,494; only the CBOR metadata hash differs (AF-261's row has the inputs and hashes) | AF-261 | **DONE (`78e31916`)** |
| AF-289 | **The planned route changes after the venue is approved** (item 6) | Runbook §6.5 "After §6.7": (1) EURC [v3 primary, `0x7F83`'s EURC pool], band 25; (2) cirBTC's Aero Lite second pool replaced by `0x7F83`'s, band 25; (3) WETH admitted on `0x7F83`'s pool (§6.4); (4) GBPA admitted on its `0x7F83` pool only once it passes run A18's rules; each its own Safe batch with its own measurement gate, each with its primary and why (the bond rule); `price_pools.py` builds each from a temp config with the post-deploy venue (`test_price_pools` `A18PlannedRoutes`) | runbook §6.4, §6.5; tests | **DONE (`481d4925`)** |
| AF-291 | **The deploy-day re-measure on the official host** (item 8) | `rpc.py`: a remote endpoint read serially by default (`--max-rps 1`), every `eth_getLogs` sent at most 2,000 blocks (`--log-range`) and one address (`--log-addresses`), any failure that is not an answer backed off (2 s doubling, each wait capped at 600 s, an hour per request); a wider question is answered from the cache when asked before, else split, sent one by one, merged in chain order and cached whole, so `measure.py`'s 10,000-block multi-address chunks keep their cache keys (the pin re-measure byte-identical with the new transport, 2 requests); `measure.py`, `remeasure.py` (`freshness`, `extend`) and `preflight.py` take the options; tests against a fake node on 127.0.0.1 that refuses bursts and wide queries (`test_rpc` `A18SerialClient`, 6). **Measured:** a head re-measure at 28,184,551 (`measure.py --block 28184551 --no-head` on a temp config, the enumeration's 296 pools, the v4 index from the committed cursor) on the official host: **18,002 requests in 18,112 s (5 h 2 min), not one retry**; on the paid node (unavailable to this run) estimated at about 2,200 requests, about 10 minutes. Its `remeasure.py diff` against the committed config lists exactly AF-254's four out-of-band values (ARGUS's `minCrankRaw` and bUSDC-ARGUS's unit 2.81x, ARGUS's window 1,200 -> 4,440 s, EURC's v3 floor 7.47x) (runbook §3.2) | `rpc.py`, `measure.py`, `remeasure.py`, `preflight.py`, tests, README, runbook §3.2 | **DONE (`2c75dd44`)** |

**Item 7, the keeper side** (a keeper item: the keeper is not edited; read at `1a29cae1` with `git -C`).

| ID | Item | Change | Where | Status |
|---|---|---|---|---|
| AF-290 | **What the keeper's monitor file needs once `0x7F83` is approved, and the next keeper run's items** (item 7) | The monitor file (`p9MonitorFile`, Potato's deploy input, Q-17) gains a second `cl` `priceFactories` entry, `{"factory": "0x7F83235643181E440433400a027618Cd50879751", "kind": "cl", "tiers": [1, 10, 50, 100, 150, 200, 250]}`, and **no new reader binding**: `readers` is keyed by the reader the registry binds to a venue kind (`priceReader(kind)`), and `AERO_LITE_TWAP` keeps `ArgusV6AeroLiteTwapReader`, whose `{"mode": "v3"}` entry covers both factories. **Checked at `1a29cae1`:** the parser accepts two `cl` entries (it refuses only two entries naming one address, `duplicate price factory`, `keeper/src/modules/p9/monitor-runtime.ts:97`; tiers 1 to 100 values under 2^23, `:86-90`); the candidate source probes every entry at every tier with `getPool(token0, token1, int24)` (`:107-131`), and `StandardLiquidityMonitor.alternatives` keeps a candidate only when the venue is approved in `priceVenues` with a reader bound to its kind, its `factory()` is the entry's and `getPool` confirms it, so the entry may go in before the §6.7 batch executes (its pools are skipped until then). **The next keeper run's items:** (1) this entry in the example and production monitor files, with a test of two `cl` entries; (2) **AF-253**: `p9:price-liquidity` critical (or a separate alert) when the drained pool is `pricePools[0]` of a two-pool quote, since the bond refresh fails (after §6.5's planned changes EURC and cirBTC are both two-pool quotes with v3 primaries); (3) **AF-264**: EURC's and ARGUS's v4-only guard choices and XAUM's missing guard on deploy day (EURC's ends with §6.5 step 1) | runbook §6.7 step 5; `OPEN_QUESTIONS_FOR_POTATO.md` Q-17; keeper | **OPEN** (M; the next keeper run) |

**Item 9, the rehearsals, the checks and the tag.**

| ID | Item | Change | Where | Status |
|---|---|---|---|---|
| AF-292 | **The deploy rehearsal at the pin, both ways, and the deploy unchanged** (item 9; runbook §9 (A18)) | With the keeper at `1a29cae1` in a clean temporary worktree (Node 24.21.0, `npm ci`; removed after): **plain anvil 1.7.1** (`127.0.0.1:8574`, 25 CU/s), 00:29–00:33 UTC 2026-10-28, every step in one attempt; **`REHEARSAL_USDC=native` on Arc Foundry** (`arc-anvil` v0.8.0-2, network `arc`, Zero6), 00:36–00:39 UTC, every step in one pass (a first attempt stopped at the very first funding transfer on the official host's `-32014 internal error` for one account read; a fresh fork, then the full run). **Run A17's figures:** stage A 17 tx 38,232,544, stage B 9 tx 5,386,836, pre-wire 36 / 0; bundle 1 27 calls 1,937,890 (native 1,942,693), bundle 2 2,877,581 (2,904,099), signers 238,241; `check` 230 / 0; the manifest 7 canaries, 0 skipped; canaries at nonces 3–9 (USDC 11,211,643 / 11,201,096, EURC 11,747,686 both, XAUM 11,215,316, bUSDC-EURC 11,442,251 / 11,427,525, …), the fund at 10 (278,680 / 265,755), the trader 27 tx a round × 8 (native: 12 a round, then `canary-trade-usdc`'s dry run read 3 canaries and 24 buys every receipt status 1), converged 7/7 (blocks 23,926,615 / 23,926,722), the keeper 7 = 7 from the manifest, 30 passes, **62 sends all proved** (272 actions), the claims at 11 (741,957 / 737,359), the unpause at 12 (60,544), **`nonce()` 13**: all equal to run A17's, except the gas of launches whose words follow the run's clock (each canary's deadline word, and the TWAP the launch reads as the fork mines at wall-clock timestamps): plain cirBTC 11,369,805 (A17 11,357,912), bUSDC-ARGUS 11,453,465 (11,453,512); native cirBTC 11,369,805 (11,368,260), XAUM 11,215,316 (11,264,452), ARGUS 11,277,635 (11,276,782), as A17's own two runs differed. The regenerated bundles 1–2, the claims bundle, the manifest and the predicted file were **byte-identical** to the committed ones in both runs; the canary and fund batches differed in their deadline (and price-dependent) words only. Nothing from either run is committed: the `.anvil` set was restored and **`git diff f74f4dea HEAD -- docs/portal9/deploy` is empty except the runbook** (both configs, the predicted file, bundles 1–2, the seven canary batches, the fund and claims, the manifest, both anchor sheets, the v4 index, the log), as is **`-- contracts-portal9/src`** | runbook §9 (A18) | **DONE (the records commit)** |
| AF-293 | **The checks** (item 9; §6 "Run A18's checks") | build 345 files ok (A17: 344), `make test` 694 / 694 (693), `make test-fork` 29 suites 208 / 208 (28, 204), pytests 402 / 64 / 6 / 18 / 12 (368 / …), `check-reqs --strict` 119 / 119, audit-index 0 misses, mutate-check 461, pymutate 296 (272) with the 24 new mutants run and killed, `make ci` passes | §6 | **DONE (the records commit)** |
| AF-294 | **The hand-off tag `portal9-audit-2026-10-28`** (item 9; annotated, local, not pushed) on this branch's tip after run A18's records commit (its full hash: `git rev-parse portal9-audit-2026-10-28^{}`, the tag message and the session log (am-14)); its message as run A17's. The hand-off documents name it with how to get its hash. No earlier tag moved | runbook header and §1 row 16, the deploy-scripts report §5.3 step 1, `POTATO_HANDOFF.md`, `PORTAL9_SCOPE_AND_HANDOFF.md`, `OPEN_QUESTIONS_FOR_POTATO.md`, `PORTAL9_DECISIONS_CHANGELOG.md`, `DECISIONS_TREE.md`, §1 | **DONE (the records commit, session (am-14))** |

**Found in run A18, not fixed** (each with its owner).

| ID | Item | Change | Where | Status |
|---|---|---|---|---|
| AF-295 | **The event scan reads a post-deploy venue as drift.** `tools/portal9-eventscan` compares the registry's `PriceVenueSet` state with the config's deploy-time `priceVenues`, so after the §6.7 batch executes it reports `0x7F83` as an EXTRA venue (correctly a change since the deploy, but not marked as a known post-deploy one) | `tools/portal9-eventscan` | **OPEN** (M; accept as the record of a post-deploy change, or teach the scan `KNOWN_VENUES`) |
| AF-296 | **A withdrawal's live-route check reads the config's quotes only**: the registry has no enumeration of admitted quotes, so a quote admitted outside the tooling would not be read (its `QuoteAdmitted` logs would be complete, at the cost of a log scan) | `venues.py` | **OPEN** (M; accept: every admission is built from the config) |
| AF-297 | **Aero Lite "will upgrade"**: a new Aero Lite pool implementation would make every pool it creates "not eligible" in the admission table (its code is not the pinned clone) until the pins are re-measured in a PR; the deployed reader and every registered pool are unaffected | `arc_constants.py` `KNOWN_VENUES` | **OPEN** (M; accept: a re-measure PR when Aero upgrades) |
| AF-298 | **The published source's metadata hash did not reproduce** (AF-288): the executable bytes match; the ipfs hash in the CBOR tail (source paths and settings) differs | AF-261 | **CLOSED** (recorded: the code that runs is the published source's) |

**AF-255 updated (run A18):** the tooling is built (AF-284, AF-285, AF-287…AF-289): the approval itself stays M's
decision and the Safe's batch after the deploy (runbook §6.7).

**Every row that is not final after run A18:** §4.20's 50 rows less AF-238 and AF-261 (both DONE), plus AF-273, AF-274,
AF-276, AF-278, AF-279, AF-286, AF-290, AF-295, AF-296, AF-297 (M) and AF-280 (Potato): **59** (M 40, Potato 16, Andrew 3).
AF-48 stays WAITING (M), its scope the tag `portal9-audit-2026-10-28`.

| Row | Status | Owner |
|---|---|---|
| §4.20's list | as there, less AF-238 and AF-261; AF-48's scope now `portal9-audit-2026-10-28`; AF-204's what-is-left updated (the band, AF-264) | as there |
| AF-273, AF-274, AF-276, AF-278, AF-279 | OPEN (B14 found #1, #2, #4, #6, #7) | M |
| AF-280 | OPEN (H23 live and paging before `KEEPER_SEND=1`) | Potato |
| AF-286 | DONE in part · OPEN (the concentration rule's defaults, then the gate) | M |
| AF-290 | OPEN (the keeper's monitor-file entry for `0x7F83`; AF-253, AF-264: the next keeper run) | M |
| AF-295, AF-296, AF-297 | OPEN (found in run A18) | M |

**Every row's status after run A18** (AF-01…AF-298: 277 rows, counted as in §4.11):

| Status | Count | Since run A17's count (§4.20) |
|---|---|---|
| **DONE** | 203 | 187, + AF-238, AF-261, AF-269…AF-272, AF-283…AF-285, AF-287…AF-289, AF-291…AF-294 |
| **CLOSED** | 15 | 10, + AF-275, AF-277, AF-281, AF-282, AF-298 |
| **DONE in part** | 6 | 5, + AF-286 |
| **INPUT** | 2 | unchanged |
| **WAITING** | 2 | unchanged |
| **OPEN** | 49 | 41, − AF-238, AF-261, + AF-273, AF-274, AF-276, AF-278…AF-280, AF-290, AF-295…AF-297 |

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
| AF-94 | **Transfer and Swap not indexed** (DR-S-06) | Not indexed | As AF-39: **index them.** | R-CTO-7 needs them. → **DONE (`f16dec3f`, `portal9/audit-final-1-site`)** |
| AF-95 | **The site's zero-minimum opening buy, CSP, HSTS, `npm audit` High** (DR-S-27) | Logged | **Fix all four:** minimum out per AF-36; CSP without `unsafe-inline` (nonces); HSTS on; remove the unwired WalletConnect dependency that carries `ws`. | Each fix is small, and the site is Potato's port, so it starts clean rather than inheriting known Lows. → **DONE (`44f4a2dc`, `portal9/audit-final-1-site`)** |
| AF-96 | **Treasury key holders unrecorded** (DR-OPS-05) | Potato input | **INPUT, Potato:** record who holds the Portal 1–7 treasury EOA key and each of the Portal 8 Safe's four owner keys, before step 1. | It's a fact only Potato has. → **INPUT (Potato), listed in §4.8** |
| AF-97 | **One bearer token for three surfaces** (DR-OPS-27) | `PORTAL9_CLAIM_MONITOR_TOKEN` gates the anomalies JSON, the operator page and service health | **Three tokens**, one per surface; service health may be public with no detail. | One leaked token currently exposes all three. → **DONE (`42ec4999`, `portal9/audit-final-1-site`); extended by M (2026-10-17) to every surface that shares the token, five in all, each named (`8fced06c`): `PORTAL9_CLAIM_ANOMALIES_TOKEN`, `PORTAL9_CLAIM_OPERATOR_TOKEN`, `PORTAL9_SERVICE_HEALTH_TOKEN`, `PORTAL9_CALLER_KEY_DEBUG_TOKEN`, `PORTAL9_CTO_MONITOR_TOKEN`; `PORTAL9_CLAIM_MONITOR_TOKEN` retired. PR #144's planned CTO operator page has no token yet: it gets its own when the CTO monitor (site spec O11) is built.** The token values are INPUT (§4.8) |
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


**Run A6's final checks** (2026-10-19, session (am-3); macOS 16 GB, Foundry 1.7.1, at `594ca5c6` and the records
commit; `src/` = `45f3f996`'s):

| Check | Result |
|---|---|
| `forge build -D warnings` | Forced full build (341 files): first **failed** on one test warning (AF-137); after `594ca5c6`, **ok**, 1,357 s, peak 9.97 GB |
| `make test` | 70 suites, **688 / 688**, 279 s |
| `make sizes` | ok: Portal 21,254 (margin 2,746), LaunchMath 13,070, PartsFactory 22,930 (1,070), TakeoverDesk 9,856, Zap 7,891, VestingVault 5,460 |
| `make pytests` | deploy-config 323, eventscan 62, crank replay 6, check-reqs 18 |
| `tools/check-reqs --strict` | PASS, 119 / 119; amended since v2.29: 32 / 32 |
| `make audit-index` | 0 misses (830 rows; 836 with `AUDIT_TEST_INDEX.md` §30) |
| `make mutate-check` / `pymutate --check` | 40 lists, 458 mutants / 9 lists, 229: all valid |
| `make session-log` | ok (the frozen blob) |
| `make ci` (`ARC_RPC_URL` set) | **passes**, 359 s |
| `make test-fork` (not in `make ci`) | 26 suites, **199 / 199** in the end: 8 suites failed in the first pass on the official endpoint only (HTTP 429, `-32603`), each passed alone (§4.11: none needs a change) |
| The rehearsal (runbook §9 (A6)) | every step passed; eventscan CLEAN; `launch_verify` 36 / 36; `checkLaunchedBy` passed; every `Launched.launcher` the Safe |
| Keeper (`e84f5648`, read-only, Node 24.21.0) | `npm run typecheck` clean; `npm test` 736, 735 pass, 0 fail, 1 skipped |

**Run A6b's checks** (2026-10-19/20 UTC, session (am-4); the same Mac, at `9e28c23e`, AF-136's fix; `src/` =
`45f3f996`'s, so the predictions of the deploy-scripts report §12 stand):

| Check | Result |
|---|---|
| `forge build --force -D warnings` | 341 files, **ok**, 1,376 s, max resident 9.47 GB (peak footprint 4.08 GB) |
| `make test` | 70 suites, **690 / 690** (688 + the two AF-136 tests), 217 s |
| `make sizes` | ok, unchanged: Portal 21,254 (margin 2,746), LaunchMath 13,070, PartsFactory 22,930 (1,070), TakeoverDesk 9,856, Zap 7,891, VestingVault 5,460 |
| `make pytests` | deploy-config 323, eventscan 62, crank replay 6, check-reqs 18 |
| `tools/check-reqs --strict` | PASS, 119 / 119; amended since v2.29: 32 / 32 |
| `make audit-index` | 0 misses (836 rows; 838 with `AUDIT_TEST_INDEX.md` §31) |
| `make mutate-check` / `pymutate --check` | 40 lists, 461 mutants (RG11, RF5, RF6 new) / 9 lists, 229: all valid; `deploygates-r2-rehearsal` 11 / 11 and `ra-t5-rehearsal-fetch` 6 / 6 killed |
| `make session-log` | ok (the frozen blob) |
| `make ci` (`ARC_RPC_URL` set) | **passes**, 375 s |
| `make test-fork` | 26 suites, **199 / 199** in one pass, 49 s (no suite needed a re-run) |
| The rehearsal (runbook §9 (A6b)) | one attempt, every step passed; the regenerated `.anvil` set equals run A6's apart from fork-time values (no file committed) |

**Run A7's checks** (2026-10-21, session (am-5); the same Mac; no RPC; `src/` and `script/` = `3fe7f7b7`'s):

| Check | Result |
|---|---|
| `make pytests` | deploy-config 323, eventscan 62, crank replay 6, check-reqs 18 |
| `tools/mutate/test_mutate.py` (AF-143; not in `make pytests`) | 12 / 12 |
| `tools/check-reqs --strict` | PASS, 119 / 119; amended since v2.29: 32 / 32 |
| `make audit-index` | 0 misses (850 rows with `AUDIT_TEST_INDEX.md` §32) |
| `make mutate-check` / `pymutate --check` | 40 lists, 461 mutants / 9 lists, 229: all valid |
| `make session-log` | ok (the frozen blob) |
| `mutate.py --target portal --only P21f,P21g --no-fork`, no `ARC_RPC_URL` | **P21f KILLED (7 failing), P21g KILLED (2)**; `test/p1d/fork/ArgusV6P1dFork.t.sol` skipped and named; baseline 92 / 92; 387 s |
| The default path, the runner at `3fe7f7b7` against the new one (`--target feerouter --only R1,R2`, no `--no-fork`) | the same glob, R1 and R2 KILLED by both, `results.json` equal but for seconds; without `ARC_RPC_URL` both refuse the portal list before cloning. **No live run with `ARC_RPC_URL`** (none on this machine) |
| `git diff 3fe7f7b7 HEAD -- contracts-portal9/src contracts-portal9/script` | empty |

**Run A8's checks** (2026-10-21, session (am-6); the same Mac; no RPC; `src/` and `script/` = `3fe7f7b7`'s):

| Check | Result |
|---|---|
| `make pytests` (with `../tools/mutate`, AF-165) | deploy-config 324 (+ AF-144's test), eventscan 62, crank replay 6, check-reqs 18, mutate 12 |
| `tools/check-reqs --strict` | PASS, 119 / 119; amended since v2.29: 32 / 32 |
| `make audit-index` | 0 misses (851 rows with `AUDIT_TEST_INDEX.md` §33) |
| `make mutate-check` / `pymutate --check` | 40 lists, 461 mutants / 9 lists, 229: all valid |
| `make session-log` | ok (the frozen blob) |
| `make test` (the configs' 7 addresses) | 70 suites, **690 / 690**, 244 s |
| `tools/portal9-deploy predict` on a filled, git-ignored copy of the anvil config (the rehearsal Safe `0xA9BF19e95cD5a03ab4E7D8aa0b7f4F7e357395c5`, creation `0x73a66869…eaa19`; deleted after) | **byte-identical** to the committed `portal9-predicted-addresses.anvil.json` (17 line contracts and the Portal); `bundle` (offline) rewrote bundles 1–2's `.anvil` files with no change |
| `preflight.py` offline | production config 15 problems, anvil config 21 (as run A7) |
| Keeper `09850bac` (read only, Node 24.21.0) | `npm run typecheck` clean; `npm test` 745, 744 pass, 0 fail, 1 skipped, 88 s |
| Site `f7618e8d` (read only) | `recompute-selectors-c6.py` against this build: **79 checked, 0 not matching** |
| `git diff 3fe7f7b7 HEAD -- contracts-portal9/src contracts-portal9/script` | empty |

**Run A9's checks** (2026-10-21, session (am-7); the same Mac; no RPC; `src/` and `script/` = `3fe7f7b7`'s):

| Check | Result |
|---|---|
| `make pytests` | deploy-config 324, eventscan 62, crank replay 6, check-reqs 18, mutate 12: all pass |
| `tools/check-reqs --strict` | PASS, 119 / 119; amended since v2.29: 32 / 32 |
| `make audit-index` | 0 misses (851 rows, `AUDIT_TEST_INDEX.md` unchanged) |
| `make mutate-check` / `pymutate --check` | 40 lists, 461 mutants / 9 lists, 229: all valid |
| `make session-log` | ok (the frozen blob `90ece721`) |
| Keeper `379218e2` (read only, Node 24.21.0) | `npm run typecheck` clean; `npm test` **749, 748 pass, 0 fail, 1 skipped**, 89 s (as run B9's record) |
| Site `f7618e8d` (read only) | `recompute-selectors-c6.py` against this build: **79 checked, 0 not matching** |
| `git ls-remote --tags origin "portal9-audit-*"` | `-10-14` (`eb47c11f` → `e1fac943`) and `-10-19` (`15dc369a` → `3fe7f7b7`); no `-10-21` |
| `git diff 3fe7f7b7 HEAD -- contracts-portal9/src contracts-portal9/script` | empty |

**Run A10's checks** (2026-10-21, session (am-8); the same Mac; no RPC; docs only):

| Check | Result |
|---|---|
| `make pytests` | deploy-config 324, eventscan 62, crank replay 6, check-reqs 18, mutate 12: all pass |
| `tools/check-reqs --strict` | PASS, 119 / 119; amended since v2.29: 32 / 32 |
| `make audit-index` | 0 misses (851 rows, `AUDIT_TEST_INDEX.md` unchanged) |
| `make session-log` | ok (the frozen blob `90ece721`) |
| `git diff 67caa621 HEAD -- <path>`, each `AUDITED_PATHS` entry (`contracts-portal9/foundry.toml`, `src`, `script`, `lib`, `remappings.txt`; `tools/portal9-deploy`, `tools/portal9-broadcast`, `tools/deploy-config`, `tools/portal9-eventscan`) | empty, all nine |
| `git ls-remote --tags origin "portal9-audit-*"` | unchanged through the run: `-10-14` (`eb47c11f` → `e1fac943`), `-10-19` (`15dc369a` → `3fe7f7b7`), `-10-21` (`3253f21f` → `67caa621`) |

**Run A12's checks** (2026-10-25, session (am-9); the same Mac; `ARC_RPC_URL` the official host; `src/` = `3fe7f7b7`'s,
`script/` and `tools/deploy-config` changed):

| Check | Result |
|---|---|
| `forge build --force -D warnings` | 342 files, **ok**, 1,442 s solc (1,445 s wall), max resident 8.74 GB (peak footprint 4.11 GB); `script/` and the tests only, `src/` unchanged |
| `make test` | 71 suites, **693 / 693** (690 + `CanaryManifest.t.sol`'s 3), 234 s |
| `make ci` (`ARC_RPC_URL` set) | **passes**, 372 s (6 min 12 s): session-log, build (no warnings), sizes unchanged (Portal 21,254, PartsFactory 22,930, LaunchMath 13,070), test 693 / 693, reqs-strict, audit-index, pytests |
| `make test-fork` | 26 suites, **198 / 199** in the first pass (53 s): `test_deployScripts_launchEveryQuoteAndBasket` failed on the official endpoint only (`-32603 internal error` fetching an account), re-run alone **PASS** (4.4 s, gas 174,541,679): **199 / 199** |
| `make pytests` | deploy-config **358** (324 + 34: `test_measure` 14, `test_price_pools` 11, `CanaryManifest` 7, `RoutesWarning` 2), eventscan **64** (62 + `TestCanaryManifest` 2), crank replay 6, check-reqs 18, mutate 12: all pass |
| `tools/check-reqs --strict` | PASS, 119 / 119; amended since v2.29: 32 / 32 |
| `make audit-index` | 0 misses (864 rows with `AUDIT_TEST_INDEX.md` §34's 13; 851 before) |
| `make mutate-check` / `pymutate --check` | 40 lists, 461 mutants / **10 lists, 257 mutants** (`deploytools-a12.json`'s 28 new): all valid |
| `make session-log` | ok (the frozen blob `90ece721`) |
| The rehearsal (runbook §9 (A12)) | every step passed in one attempt, 3 min 57 s; eight canaries, converged 8/8, the keeper 8 / 8 with 71 sends proved; details above and in §9 (A12) |
| `git diff 3fe7f7b7 HEAD -- contracts-portal9/src` | empty; the 18 predicted addresses (`portal9-predicted-addresses.anvil.json`) unchanged |

**Run A13's checks** (2026-10-25/26 UTC, session (am-10); the same Mac; `ARC_RPC_URL` the official host; `src/` = `3fe7f7b7`'s,
`tools/portal9-deploy` changed; the keeper checks in a clean worktree of `14a9c77d`):

| Check | Result |
|---|---|
| `forge build --force -D warnings` | 342 files, **ok** (no warnings), 1,441.7 s solc (1,444 s wall), max resident 9.91 GB (peak footprint 4.11 GB); `src/` unchanged, so only the tests, `script/` and the tooling are new since `3fe7f7b7` |
| `make test` | 71 suites, **693 / 693**, 241 s |
| `make ci` (`ARC_RPC_URL` set) | **passes**, 392 s (6 min 32 s): session-log (the frozen blob `90ece721`), build (no warnings), sizes unchanged (Portal 21,254, PartsFactory 22,930, LaunchMath 13,070), test 693 / 693 (251 s), reqs-strict, audit-index (0 misses at `31e0c4fd`'s index; 869 rows, 0 misses again on the records commit), pytests (462) |
| `make test-fork` | 26 suites, **199 / 199 in the first pass**, 48 s (no endpoint failure this time; run A12 re-ran one) |
| `make pytests` | deploy-config **362** (358 + 4: `CanaryManifest` `test_A13_*`), eventscan 64, crank replay 6, check-reqs 18, mutate 12: all pass |
| `tools/check-reqs --strict` | PASS, 119 / 119; amended since v2.29: 32 / 32 |
| `make audit-index` | 0 misses (**869 rows** with `AUDIT_TEST_INDEX.md` §35's 5; 864 before), checked at the records commit |
| `make mutate-check` / `pymutate --check` | 40 lists, 461 mutants / **11 lists, 265 mutants** (`deploytools-a13.json`'s 8 new): all valid |
| `make session-log` | ok (the frozen blob `90ece721`) |
| The keeper, read-only in the `14a9c77d` worktree (Node 24.21.0) | `npm run typecheck` clean; `npm test` **776 tests, 775 pass, 0 fail, 1 skipped** (90.6 s); `test/rehearse-p9.test.ts` 12 / 12; the worktree clean after |
| The site selector check (`recompute-selectors-c6.py`, `OUT=` this build's `out/`) | **79 checked, 0 not matching** (the ABIs are unchanged) |
| The rehearsal (runbook §9 (A13)) | attempt 2 passed every step, 3 min 53 s; eight canaries, converged 8/8, the keeper's driver `expectedLaunchesFrom` `manifest`, 8 / 8, 71 sends proved; attempt 1 stopped on the endpoint's `-32603` |
| `git diff 3fe7f7b7 HEAD -- contracts-portal9/src` | empty; the 18 predicted addresses (`portal9-predicted-addresses.anvil.json`) byte-identical |

**Run A14's checks** (2026-10-26 UTC, session (am-11); the same Mac; `ARC_RPC_URL` the official host (from `rpc.py`'s
`OFFICIAL_ENDPOINTS`); `src/` and `script/` = `portal9-audit-2026-10-25`'s, `tools/deploy-config` changed; the keeper checks in a
clean worktree of `14a9c77d`, Node 24.21.0):

| Check | Result |
|---|---|
| `forge build --force -D warnings` | 342 files, **ok** (no warnings), 1,468.5 s solc (1,471 s wall), max resident 9.09 GB (peak footprint 4.11 GB); `src/` and `script/` unchanged, so only the tooling and the documents are new since `portal9-audit-2026-10-25` |
| `make test` | 71 suites, **693 / 693**, 269 s |
| `make ci` (`ARC_RPC_URL` set) | **passes**, 401 s (6 min 41 s): session-log (the frozen blob `90ece721`), build (no warnings), sizes unchanged (Portal 21,254, PartsFactory 22,930, LaunchMath 13,070), test 693 / 693 (257 s), reqs-strict, audit-index (869 rows, 0 misses at `0174e008`; **874 rows, 0 misses** at the records commit with §36's 5), pytests (467) |
| `make test-fork` | 26 suites, **199 / 199 in the first pass**, 169 s (one suite 127 s on the official host; no endpoint failure) |
| `make pytests` | deploy-config **367** (362 + 5: `A14PreflightSafeNonce`), eventscan 64, crank replay 6, check-reqs 18, mutate 12: all pass |
| `tools/check-reqs --strict` | PASS, 119 / 119; amended since v2.29: 32 / 32 |
| `make audit-index` | 0 misses (**874 rows** with `AUDIT_TEST_INDEX.md` §36's 5; 869 before), checked at the records commit |
| `make mutate-check` / `pymutate --check` | 40 lists, 461 mutants / **12 lists, 272 mutants** (`deploytools-a14.json`'s 7 new; F17 re-pointed): all valid; the 8 A14 mutants run: **8 / 8 KILLED** (`A14PreflightSafeNonce`) |
| `make session-log` | ok (the frozen blob `90ece721`) |
| The keeper, read-only in the `14a9c77d` worktree (Node 24.21.0) | `npm run typecheck` clean; `npm test` **776 tests, 775 pass, 0 fail, 1 skipped** (90.0 s); the worktree clean after, removed at the end |
| The site selector check (`recompute-selectors-c6.py`, `OUT=` this build's `out/`) | **79 checked, 0 not matching** (the ABIs are unchanged) |
| The rehearsal (runbook §9 (A14)) | attempt 3 passed every step, 3 min 51 s; the manifest byte-identical to (A13)'s; eight canaries, converged 8/8, the keeper's driver `expectedLaunchesFrom` `manifest`, 8 / 8, 71 sends proved; attempts 1–2 stopped at `usdc` on the official host's `-32603` (anvil restarted fresh; the third at a lower upstream rate) |
| The extension end to end (AF-202; §9 (A14)) | at `nonce()` 14 on the fork: `extend`, `approve --extension`, `remeasure check` PASSED, `preflight.py --safe-nonce 14` accepted (refused by name with a normal approval); the in-process live Safe checks: no nonce refusal at 14, exactly `nonce() is 14, not 0` at 0 |
| `git diff 3fe7f7b7 HEAD -- contracts-portal9/src` | empty; `script/` unchanged since `portal9-audit-2026-10-25`; the 18 predicted addresses (`portal9-predicted-addresses.anvil.json`) byte-identical |

**Run A15's checks** (2026-10-26 UTC, session (am-12); the same Mac (16 GB); `ARC_RPC_URL` the official host (from `rpc.py`'s
`OFFICIAL_ENDPOINTS`); **no audited path changed** (`src/`, `script/` and the audited tools = `portal9-audit-2026-10-26`'s);
the keeper checks in a clean worktree of `bbade053`, Node 24.21.0):

| Check | Result (run A14's in brackets) |
|---|---|
| `forge build --force -D warnings` | 344 files (342 + the two new test files), **ok** (no warnings), 1,458.8 s solc (1,462 s wall), max resident 10.09 GB (peak footprint 4.13 GB); `src/`, `script/` and the audited tools unchanged, so only the tests and the documents are new since `portal9-audit-2026-10-26` (342 files, ok, 1,468.5 s solc, 9.09 GB) |
| `make test` | 71 suites, **693 / 693**, 265 s (693 / 693, 269 s) |
| `make ci` (`ARC_RPC_URL` set) | **passes**, 421 s (7 min 1 s) (401 s): session-log (the frozen blob `90ece721`), build (no warnings), sizes unchanged (Portal 21,254, PartsFactory 22,930, LaunchMath 13,070), test 693 / 693 (277 s), reqs-strict, audit-index (874 rows, 0 misses at `f6955738`; **879 rows, 0 misses** at the records commit with §37's 5), pytests 467 |
| `make test-fork` | **28 suites, 204 / 204** in the first pass, 47 s (26 suites, 199 / 199, 169 s): 199 + `ArcUsdcDeal6Fork` 2 + `BasketEurcTwoPoolGas` 3 |
| The same fork suites on Arc Foundry's forge (`arc-forge test`, its own `out/arc`) | **28 suites, 204 / 204**, 99.6 s (new; the `arc-fork` CI job's shape); its cold build 342 files ok, 1,466 s, 9.6 GB resident |
| `make pytests` | deploy-config 367, eventscan 64, crank replay 6, check-reqs 18, mutate 12: all pass (unchanged: no tool changed) |
| `tools/check-reqs --strict` | PASS, 119 / 119; amended since v2.29: 32 / 32 (unchanged) |
| `make audit-index` | 0 misses (**879 rows** with `AUDIT_TEST_INDEX.md` §37's 5; 874 before), checked at the records commit |
| `make mutate-check` / `pymutate --check` | 40 lists, 461 mutants / 12 lists, 272 mutants: all valid (unchanged: no source or tool changed) |
| `make session-log` | ok (the frozen blob `90ece721`) |
| The keeper, read-only in the `bbade053` worktree (Node 24.21.0) | `npm run typecheck` clean; `npm test` **798 tests, 797 pass, 0 fail, 1 skipped** (92.1 s; B13's own record: 798 / 797 / 1); the worktree removed at the end |
| The site selector check (`recompute-selectors-c6.py` at `f7618e8d`, `OUT=` this build's `out/`) | **79 checked, 0 not matching** |
| The rehearsals (runbook §9 (A15)) | **native USDC on Arc Foundry:** every step, the USDC canary and `canary-trade-usdc`'s 24 buys through the real precompile, the keeper 71 sends proved, `nonce()` 14; **plain anvil:** attempt 3 (15 CU/s) every step, (A14)'s figures, 71 proved, `nonce()` 14 (a stale keeper `.sqlite` from the native run stopped the crank once: removed) |
| `git diff cc6a2b41 HEAD --` over the nine audited paths | **empty, all nine**; `git diff 3fe7f7b7 HEAD -- contracts-portal9/src` empty; the 18 predicted addresses byte-identical; `git ls-remote`: `portal9-audit-2026-10-25` and `-10-26` on `origin`, none moved |

**Run A17's checks** (2026-10-27 UTC, session (am-13); the same Mac (16 GB); `ARC_RPC_URL` the official host (from
`rpc.py`'s `OFFICIAL_ENDPOINTS`, exported), every RPC user serial; **audited paths changed** (`script/`, `tools/deploy-config`,
`tools/portal9-broadcast`, `tools/portal9-eventscan`'s tests; §4.20), `src/` unchanged):

| Check | Result (run A15's in brackets) |
|---|---|
| `forge build --force -D warnings` | 344 files, **ok** (no warnings), 1,486.5 s solc (1,489 s wall), max resident 9.70 GB (344, ok, 1,458.8 s, 10.09 GB) |
| `make test` | 71 suites, **693 / 693**, 226 s (693 / 693, 265 s) |
| `make ci` (`ARC_RPC_URL` set) | **passes**, 418 s (421 s): session-log (the frozen blob `90ece721`), build (no warnings), sizes unchanged (Portal 21,254, PartsFactory 22,930, LaunchMath 13,070), test 693 / 693 (276 s), reqs-strict, audit-index, pytests. The chain's first `make ci` stopped at pytests on `test_portal9_deploy.py`'s committed-manifest count (8, now 7): fixed, and this is the re-run |
| `make test-fork` | **28 suites, 204 / 204**, 52 s (204 / 204, 47 s). The chain's first pass: 202 / 204 (`test_deployScripts_checkerRefusesEachNewCheck`, the old route's Aero Lite kind, fixed; `test_deployScripts_launchEveryQuoteAndBasket` on the host's `-32603`); the suite alone 9 / 9, then the full re-run above |
| `make pytests` | deploy-config **368** (367: + `test_gbpa_is_not_at_deploy_with_its_reason`), eventscan 64, crank replay 6, check-reqs 18, mutate 12: all pass |
| `tools/check-reqs --strict` | PASS, 119 / 119; amended since v2.29: 32 / 32 (unchanged) |
| `make audit-index` | 0 misses: 879 rows at item 3's commit; **880** with §38's row (the records commit) |
| `make mutate-check` / `pymutate --check` | 40 lists, 461 mutants / 12 lists, 272 mutants: all valid (unchanged) |
| The rehearsals (runbook §9 (A17)) | **plain anvil** and **native USDC on Arc Foundry**, each every step in one attempt: 7 canaries at Safe tx nonces 3–9, the fund 10, the claims 11, the unpause 12, `nonce()` 13; the keeper `1a29cae1` 62 sends proved in each |
| Not run this time | the keeper's `npm test` and the site selector check (A15 ran them: nothing in either repo changed in this run); the fork suites on `arc-forge` |
| `git diff 3fe7f7b7 HEAD -- contracts-portal9/src` | **empty**; the 18 predicted addresses byte-identical |

**Run A18's checks** (2026-10-27/28 UTC, session (am-14); the same Mac; `ARC_RPC_URL` the official host (from `rpc.py`'s
`OFFICIAL_ENDPOINTS`, exported), every RPC user serial, one at a time; **audited paths changed** (`script/`,
`tools/deploy-config`, tests; §4.21), `src/` unchanged):

| Check | Result (run A17's in brackets) |
|---|---|
| `forge build --force -D warnings` | 345 files, **ok** (no warnings), 1,475.3 s solc (344, ok, 1,486.5 s) |
| `make test` | 71 suites, **694 / 694**, 239 s (693 / 693): + `test_A18_measuredPinsRefuseThePostDeployVenue` |
| `make ci` (`ARC_RPC_URL` set) | **passes**, 470 s (418 s): session-log (the frozen blob `90ece721`), build, sizes, test 694 / 694 (300 s), reqs-strict, audit-index, pytests |
| `make test-fork` (`TEST_ARGS="--compute-units-per-second 25"`) | **29 suites, 208 / 208**, 107 s (28, 204 / 204): + `test/a18/fork/AeroClVenueFork.t.sol` 4 / 4 |
| `make pytests` | deploy-config **402** (368: + test_venues 10, test_rpc 7, test_measure 7, test_arc_constants 6, test_price_pools 3, test_remeasure 1, test_preflight 1), eventscan 64, crank replay 6, check-reqs 18, mutate 12: all pass |
| `tools/check-reqs --strict` | PASS, 119 / 119; amended since v2.29: 32 / 32 |
| `make audit-index` | 0 misses with §39's rows |
| `make mutate-check` / `pymutate --check` | 40 lists, 461 mutants (unchanged) / 13 lists, **296** mutants (272 + `deploytools-a18.json` 24): all valid; the 24 new ones run: **24 / 24 killed**; A12-8, I6, A14-6 re-anchored (A12-8 and I6 run: killed) |
| The rehearsals (runbook §9 (A18)) | plain and native, run A17's figures but the clock-dependent canary gas (AF-292); the deploy artefacts byte-identical |
| The head re-measure (item 8) | 18,002 requests, 5 h 2 min, no retry, on the official host |
| `git diff f74f4dea HEAD -- contracts-portal9/src` and `-- docs/portal9/deploy` (but the runbook) | **empty** |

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
| 2026-10-17 | Run A2 (`portal9/audit-final-1`, session (al-2)): M's rulings of 2026-10-17 added as rows and done here: AF-18 (`canary-trade-usdc`, `70f53284`), AF-04 (`5e61ffe3`), AF-83 (`e2fd5e7d`), AF-84 (`08318a59`), AF-85 (§4.8, the deploy inputs); §3.2 rows 10 (M, 2026-10-17) and 11 (the dev team, 2026-10-17); the status values DONE in part and QUEUED. The reconcile: every keeper and site row set from the branches' own records, read with `git show` (keeper `portal9/audit-final-1-keeper` at `6941a652`: runs B, B2, B3; site `portal9/audit-final-1-site` at `38f03c10`: runs C, C2): AF-20…AF-29 (AF-28 DONE in part: no hosted run), AF-24b, AF-24c, AF-26b, AF-26c and AF-28b (new), AF-30…AF-39, AF-34 (a)…(d) with the fresh-recipient acceptance, AF-62 and AF-63's UI copy, AF-94, AF-95, AF-97 (five surfaces). The spec's §0.23, the hand-off documents and the records follow in the commits after this one. No `src/` change. |
| 2026-10-17 | Run A3 (`portal9/audit-final-1`, session (al-3)): the independent review of `2e9e5ad3`; §4.9 row AF-86 added and done, its items (1)…(15) each with its commit (`3e2f0435`, `e22d05c7`, `00c1030d`, `45806629`, `40791553`, `30a62c82`, `5eeb970c`, `ce9e4cd4`, `13c8371e`, `d085c2a0`); the AF-16 row's effective-margin note (AF-86 (8)). The keeper (B4) and site (C3) review fixes cited by section, on their branches. No `src/` change. |
| 2026-10-17 | Run A4 (`portal9/audit-final-1`, session (al-4)): AF-86 rows (16)…(19), run A4's own items (`fa7ec6d5`, `9cba1013`, `30462ab9`, `a3d62add`; pymutate 16 / 16 killed, each alone); the keeper's and the site's AF-86 fixes recorded as rows (K-B4), (K-B5), (S-C3), (S-C4), DONE with their commits, read from `portal9/audit-final-1-keeper` (head `c10cc6c6`) and `portal9/audit-final-1-site` (head `6750c798`); §3.2 row 12, the dev team's rulings those runs carry (high anomalies page as critical, the site's burst rule is the keeper's two-way window, AF-22 on a reload, the severity scale); the AF-22 row's reload text struck through and superseded. |
| 2026-10-19 | Run A5 (`portal9/audit-final-1`, session (am)): §4.10, audit round 3 (`R3`; M confirmed every R3 recommendation, 2026-10-19), rows AF-100…AF-119; the no-`src/` rule ends for AF-100…AF-103 only. |
| 2026-10-19 | Run A5b (`portal9/audit-final-1`, session (am-1)): row AF-120 (run A5's finding 1, the dev team's fix; M may veto), DONE; AF-101's row names the two roles; §1's sizes; the no-`src/` rule also ends for AF-120. |
| 2026-10-19 | Run A5c (`portal9/audit-final-1`, session (am-2)): rows AF-121 (`Launched` names the launcher; M's ruling on run A5b's finding 1) and AF-122 (the types' comments), DONE; §1's sizes; the no-`src/` rule also ends for AF-121 and AF-122. |
| 2026-10-19 | Run A6 (`portal9/audit-final-1`, session (am-3)): the reconcile. Keeper rows AF-113…AF-116 DONE (runs B6, B7, read at `e84f5648`), site rows AF-117…AF-119 DONE (runs C5, C6, read at `8d47e8f3`), AF-120…AF-122 synced; AF-28b's queued items DONE (keeper `fbb58631`); AF-110's fork test run; AF-112 DONE (the `.anvil` set regenerated, `3135b845`); §1 and §4.8 #6 follow; §4.11: every row's final status, the rows not final with owners, and the residual rows AF-123…AF-137 (AF-137, the full build's warning, fixed `594ca5c6`); the audit tag `portal9-audit-2026-10-19`. No `src/` change. |
| 2026-10-19 | Run A6b (`portal9/audit-final-1`, session (am-4)): AF-136 DONE (`9e28c23e`: the rehearsal's block-hash probe returns `0x00 ‖ hash`; `script/` and `test/` only); §1, §4.11 and §6 follow; the audit tag `portal9-audit-2026-10-19` re-made (local) on run A6b's tip (pushed to `origin` 2026-10-20, tag object `15dc369a`; corrected in run A9). No `src/` change. |
| 2026-10-21 | Run A7 (`portal9/audit-final-1`, session (am-5)): §4.12, rows AF-138…AF-144 (the runbook, the deploy-scripts report, the hand-off and `DECISIONS_TREE.md` §6, spec v2.32, §4.8 and DR-OPS-40, the mutation runner's `--no-fork`, `deploy.requiredAddresses` documented), each DONE with its commit; AF-123 DONE in part (its full run WAITING); §4.8 rows 4–6 corrected; §6, run A7's checks. No `src/` or `script/` change; the tag not moved. |
| 2026-10-21 | Run A8 (`portal9/audit-final-1`, session (am-6)): §4.13, keeper run B8 (`09850bac`, AF-145…AF-152) and site run C7 (`f7618e8d`, AF-153…AF-159) reconciled, each DONE with its commits; B8's residuals AF-160…AF-164; AF-129 DONE (B8 `ba59bd2c`); AF-130 adds B8's compose change; §4.8 row 6 and AF-142 no longer pending B8; AF-118 / DR-S-02's second endpoint `rpc.mainnet.arc.io`; §1 and the counts; every row not final, with its owner (22); run A8's own rows AF-165…AF-168 and AF-144 aligned; §6, run A8's checks. No `src/` or `script/` change. |
| 2026-10-21 | Run A9 (`portal9/audit-final-1`, session (am-7)): §4.14, keeper run B9 (`379218e2`) reconciled: AF-160 (`1943a957`), AF-162 (`125b7153`), AF-164 (`aa623940`) DONE; B9's residuals AF-169 and AF-172 CLOSED, AF-170 and AF-171 OPEN (accepted, M); the counts (151 rows) and every row not final, with its owner (21); `portal9-audit-2026-10-19`'s status corrected (on `origin` since 2026-10-20; §1, §4.11, §8); §1's keeper and tag; §6, run A9's checks; the hand-off tag `portal9-audit-2026-10-21` re-made on run A9's tip. No `src/` or `script/` change. |
| 2026-10-21 | Run A10 (`portal9/audit-final-1`, session (am-8)): §4.15, rows AF-173 (the hand-off tag is on `origin`, `3253f21f` → `67caa621`; §1, `35112cf7`), AF-174 (the external audit's scope is the tree at `portal9-audit-2026-10-21`; AF-48, `9ae665ef`) and AF-175 (`$AUDIT` is the full 40-hex hash, today `67caa621…`; `472d5a89`), each DONE; the counts (154 rows); §6, run A10's checks. Docs only: no `AUDITED_PATHS` change, no tag moved. |
| 2026-10-25 | Run A12 (`portal9/audit-final-1`, session (am-9)): §4.16, Portal 9's price routes after run A11 (M's rulings of 2026-10-25): AF-176 WETH out at deploy (`5fe844f6`), AF-177 the WETH admission procedure and `price_pools.py` (`243ecc15`), AF-178 EURC's second TWAP pool and the re-measured configs (`1f477c6c`, the IA3 fixtures `7af169ad`), AF-179 `measure.py`'s factory enumeration, cardinality guard and `LOG_CHUNK` 10,000 (`09ce25ec`), AF-180 the canary manifest, `--skip-unpriced` and the drained-quote path (`817341cb`), AF-181 runbook §6.5 (`b0907906`), AF-182 the rehearsal and the regenerated `.anvil` set (`71afa269`), AF-183 the keeper's and site's stale lines (report only, OPEN); the counts (162 rows); §6, run A12's checks. **`script/` and `tools/deploy-config` changed** (no `src/` change); the next hand-off tag's audit scope includes them. No tag made or moved. |
| 2026-10-25 | Run A13 (`portal9/audit-final-1`, session (am-10)): §4.17, keeper runs B11 and B12 (`14a9c77d`) reconciled: AF-184…AF-192 DONE with the keeper's commits, their found-not-fixed items AF-193…AF-197 OPEN (M); AF-198 the canary manifest's `chainId` and `safe` (`141ac79f`), AF-199 the runbook lines that predated B12 (`a4464b38`), AF-200 the rehearsal with the final keeper (`31e0c4fd`), AF-201 the hand-off tag `portal9-audit-2026-10-25` and the hand-off documents (the records commit); A12's rows AF-180…AF-183 annotated (AF-183 DONE in part: the keeper side); the counts (180 rows) and every row not final with its owner (27); §1's tag; AF-48, AF-174, AF-175's scope notes; §6, run A13's checks. `tools/portal9-deploy` changed (no `src/` or `script/` change); the tag made on this branch's tip, local, not pushed. |
| 2026-10-26 | Run A14 (`portal9/audit-final-1`, session (am-11)): §4.18, AF-202 the preflight after bundle 1 (`--safe-nonce`; `327dd934`), AF-203 the stale hand-off lines a–h and the sweep (`0174e008`), AF-204 the band-0 quotes and their guard venues (M's decision; OPEN), AF-205 the v4 backfill's timing corrected, AF-206 the shadow length C3 (nothing on this branch; the keeper's two lines report-only, OPEN), AF-207 the checks and the rehearsal (§6, runbook §9 (A14)), AF-208 the hand-off tag `portal9-audit-2026-10-26` and the hand-off documents (the records commit); §1's tag (run A13's paragraph moved from §2 D-1, where run A13 had left it, to the tag bullet); AF-48, AF-174, AF-175's scope notes; the counts (187 rows) and every row not final with its owner (29); §6, run A14's checks. `tools/deploy-config` and `tools/portal9-broadcast` (text) changed; no `src/` or `script/` change; the tag made on this branch's tip, local, not pushed; `portal9-audit-2026-10-25` not moved. |
| 2026-10-26 | Run A15 (`portal9/audit-final-1`, session (am-12)): §4.19, Andrew's round-6 test pass recorded (AF-209…AF-230: his heads, verdict, results and what the report does not cover; one row per finding with its owner; AF-47, AF-123, AF-130 updated) (`75a2b635`); keeper run B13 (`bbade053`) reconciled (AF-231, its items with their commits; AF-232…AF-244 its found-not-fixed list, AF-243 the dated Portal 8 dividend-push notes in DR-OPS-20 and the hand-off documents; AF-206 DONE by B13) (`e57a166e`); his runbook rules and fixes (AF-211…AF-215, AF-222…AF-229: §3.1 O2, the cap rule O3 / R1, §6.6 O5 / O6, D-2 and D-1's R5 note, Q-22…Q-29, the plain-Foundry lines and the mock's blocklist header, the owners' 5 USDC, `deal6` sets) (`b5f7d3fe`); the native-USDC canary path on Circle's Arc Foundry and the `arc-fork` CI job (AF-245, AF-246) (`c6dde1ff`); the two-pool EURC basket's gas (AF-247) (`f6955738`); the checks (AF-248), the counts (227 rows) and every row not final with its owner (44); §6, run A15's checks (the records commit). **No audited path changed**; `$AUDIT` stays `cc6a2b41` (`portal9-audit-2026-10-26`); no tag made or moved. |
| 2026-10-27 | Run A17 (`portal9/audit-final-1`, session (am-13)): §4.20, after Aero's full launch on Arc (runs A16 / A16b): GBPA out at deploy (AF-249) (`35a1f0c3`); EURC on its Uniswap v3 pool alone (AF-250) (`77b08823`); the runbook after the move, §6.4 generalised, §6.5's primary-pool rule, the deploy-day `--accept` list, runs A16 / A16b as AF-255…AF-261, AF-204's correction, the tags on `origin`, the keeper's drained-primary item and EURC's guard candidate (AF-251…AF-264) (`5cf05676`); both rehearsals and the checks (AF-265…AF-267) (`60f108e0`); the hand-off tag `portal9-audit-2026-10-27` (AF-268), the counts (247 rows) and every row not final with its owner (50) (the records commit). **Audited paths changed** (`script/`, `tools/deploy-config`, `tools/portal9-broadcast`, the eventscan's tests): the new tag is the new `$AUDIT`; `src/` unchanged; `portal9-audit-2026-10-26` not moved. |
| 2026-10-28 | Run A18 (`portal9/audit-final-1`, session (am-14)): §4.21, keeper run B14 recorded (AF-269…AF-283; AF-238 DONE, AF-204 and AF-264 updated) (`10e4e628`); the known-venue tooling (AF-284) (`93db7ba0`); the venue batch and its verifier, runbook §6.7, 24 mutants (AF-285) (`6da78ca7`); the concentration rule, stopped before it gates (AF-286) (`5b63564d`); the fork test and the bytecode check, AF-261 DONE (AF-287, AF-288) (`78e31916`); the planned route changes (AF-289) (`481d4925`); the keeper side (AF-290) (`8483451b`); the official host's limits in `rpc.py` (AF-291) (`2c75dd44`); the rehearsals, the checks and the tag `portal9-audit-2026-10-28` (AF-292…AF-294), found-not-fixed AF-295…AF-298, the not-final list (59) and the counts (277 rows) (the records commit) |
