# Argus Portal 9: hand-off for Potato (start here)

- **Date:** 2026-10-07. **Repository:** `iRedFox/ArgusPad`. **Written on:** `codex/argus-portal9-integration` (PR #143).
- **What this is.** The single entry point across the three draft PRs. Every line points at the file or commit that
  holds the fact. Where this file and a cited file differ, the cited file wins; report it. One owner instruction is
  recorded here first: the CTO monitor ships in a follow-up PR (M, 2026-10-07; (c)).
- **Decisions register: [`docs/portal9/DECISIONS_REGISTER.md`](DECISIONS_REGISTER.md).** Every decision taken during
  the build that changes, adds to, or fills a gap in the spec, across all three PRs: who decided it, where it is
  recorded, the risk accepted, where it lives, and **how to change it** (a Safe call, a config value, or code plus
  re-audit). **Start with its "Top 10 for Potato to review"**, then the index; anything you disagree with can be
  changed there.
- **Nothing here is approved for production.** All three PRs are drafts. Nothing has been deployed, signed or
  broadcast by these branches. Owner decisions are written as "M".

**How to read the citations.** `[P9]` = `codex/argus-portal9-integration` (PR #143), `[SITE]` =
`codex/argus-portal9-site` (PR #144), `[KEEP]` = `codex/argus-gk5` (PR #142), `[KFIX]` =
`codex/argus-gk5-handoff-fixes` (the keeper's latest hand-off fixes; see the warning in (a)). Paths are from the
repository root. Line numbers are at the head named in (a).

## (a) What is in each PR, and the merge order

| PR | Branch | Base (read live from GitHub, 2026-10-07) | Pushed head | What it carries |
|---|---|---|---|---|
| **#143** contracts, deploy tooling, audit | `codex/argus-portal9-integration` | `arc-chain` | `a28b652c`, plus this hand-off commit once M pushes | The Portal 9 contract line (`contracts-portal9/src/`, spec v2.27 `docs/portal9/ARGUS_PORTAL9_PRD_FINAL_v2.27_2026-10-07.md`, the hand-off spec); deploy scripts (`contracts-portal9/script/`); the deploy helper `tools/portal9-deploy`, preflight and measurer (`tools/deploy-config/`); event scan (`tools/portal9-eventscan/`); local rehearsal (`tools/portal9-rehearsal`); the internal audit (`docs/portal9/audit/`); the runbook `docs/portal9/deploy/DEPLOY_RUNBOOK.md` |
| **#144** site, indexers, claim monitor, integrations | `codex/argus-portal9-site` | `codex/argus-portal9-integration` (stacked on #143) | `30443d23` | Site pages `ark-web/app/portal9/*`, `ark-web/app/create/portal9`; APIs `ark-web/app/api/portal9/*`; indexers `ark-web/tools/portal9-indexer/`; their supervisor `ark-web/tools/portal9-service/`; claim monitor `ark-web/lib/portal9ClaimMonitor.ts` (`ark-web/tools/portal9-claims/README.md`); integrations `ark-web/integrations/` (DefiLlama, GeckoTerminal; local only, nothing submitted: `ark-web/integrations/README.md:5`); operator guide `ark-web/DEPLOYING.md` |
| **#142** Global Keeper | `codex/argus-gk5` | `arc-chain` | `3d9ed679` | `keeper/` (the keeper service, its Railway image `keeper/deploy/Dockerfile.railway`, `keeper/railway.toml`, the operator checklist `keeper/HANDOFF.md`, the soak harness and audit reports) |

**Merge order.**
1. **#143 first**, into `arc-chain`.
2. **Then #144, retargeted to `arc-chain`.** It is stacked on #143 today. Its root `SESSION_LOG.md` already equals the
   frozen copy that #143's `make ci` pins (blob `90ece721`; `[SITE]` `ark-web/SESSION_LOG.md:12` records the move), so
   that gate passes once it targets `arc-chain` (the #144 PR body, (j) push). Its CI already runs on
   both bases (`[SITE]` `.github/workflows/ark-web.yml:35-38`).
3. **#142 is independent** (base `arc-chain`; `[KEEP]` `.github/workflows/keeper.yml:2`). It can merge before or after.

**Merge method (recommendation, not yet an M ruling).** #144 carries merge commits of #143's branch. Merge #143 with
a merge commit, not a squash; a squash leaves #144, retargeted, re-carrying #143's diff and likely conflicting.

**Unpushed work M must push before Potato reads this** (measured 2026-10-07 with `git status` / `git ls-remote`):
- #143: this hand-off commit (on top of `a28b652c`), which also carries the runbook's tool-first rule and the
  `AUDIT_CHANGELOG.md` (k) entry.
- #144: the local branch is 7 commits ahead of `30443d23` (it merged #143's (j) work, `a28b652c`). Until it is
  pushed, #144 does not carry the (j) runbook rulings (teamWallet = Safe, the cold signer, freshness).
- #142: `[KFIX]` `b821d65c` is 3 commits ahead of `3d9ed679` and fast-forwards onto it (`03cf8354`, `cbe7a90e`,
  `b821d65c`: volume bootstrap, H-1 and H-2 fixed, `--help`, backup/restore). It is not on GitHub yet; it goes to
  #142's branch with `git push origin b821d65c:codex/argus-gk5` (a fast-forward). **The keeper citations below are to
  `[KFIX]`**; at `3d9ed679` the checklist lacks step 0 and lists H-1 / H-2 as open.

## (b) Potato's actions, in order

The owner's list, reordered where a step depends on another: the `argus-keeper` check before the site service
(item 5), the lock vault before the deploy inputs (item 8).

1. **Fix GitHub Actions billing.** Since about 2026-10-06 23:00 UTC every job on all three PRs fails within seconds with
   "The job was not started because recent account payments have failed or your spending limit needs to be increased"
   (run 37569509787 on #142; quoted in `[KFIX]` `keeper/HANDOFF.md:141-144`). Until this is fixed no required check
   can pass on any PR.
2. **Set CI inputs and required checks.**
   - Repository variable **`PORTAL9_RUNNER`**: one runner label, a GitHub larger runner with **≥ 16 GB** or a
     self-hosted runner, **Linux with passwordless sudo** (`[P9]` `.github/workflows/portal9.yml:18-22`). The `gate`
     and `invariants` jobs run out of memory on 8 GB (`docs/portal9/audit/IA_V_C2_REPORT.md` § IA-V-C3, "GitHub CI is not part of this verdict").
   - Secret **`ARC_RPC_URL`**: the fork lanes fail without it, by design (`[P9]` `.github/workflows/portal9.yml:4`).
   - The same secret also feeds the `contracts-ark` workflow's fork lane, which runs on all three PRs and was red before
     billing broke (run 37528839051).
   - Required checks on `arc-chain`: the keeper's `test` and `image` (`[KFIX]` `keeper/HANDOFF.md:138-140`), plus the
     portal9 and ark-web jobs once they have run green.
3. **Measure QuickNode** with `keeper/scripts/probe.ts` (read-only): `[KFIX]` `keeper/HANDOFF.md` step 2 (from line
   146). Run it now from a checkout (Node 24, `cd keeper && npm ci`, the URL in `KEEPER_RPC_URLS`, never on the command
   line; line 155), or later in the keeper's service shell after steps 0–1. **Above all `caps.simulate` must be
   `"supported"`**: `eth_simulateV1` is Portal 9's mandatory preflight (`[KFIX]` `keeper/src/core/rpc/pool.ts:1126-1132`). If it is not, enable `eth_simulateV1` on the Enterprise plan or
   add a second endpoint; there is no per-method routing (`keeper/HANDOFF.md:176-189`). Run `finality-probe.ts` too.
4. **Railway: the Global Keeper service.** Follow `[KFIX]` `keeper/HANDOFF.md` "Potato checklist" (line 8) in order:
   step 0 volume bootstrap (`KEEPER_BOOTSTRAP=1`, files onto `/state`, then **delete** `KEEPER_BOOTSTRAP`; lines
   20-62), step 1 service from `deploy/Dockerfile.railway` (line 64), step 2 the probe, step 3 `KEEPER_SEND=0` then
   the 72 h SEND=0 run (H10, line 234) before `SEND=1`, step 4 the external dead-man monitor (line 249), step 5
   procedures, step 6 the alert catalogue. Give it a name distinct from the existing `argus-keeper` service (item 5).
5. **The existing `argus-keeper` Railway service: confirm its start command.** It is ark-web's fills indexer, not the
   Global Keeper (`[SITE]` `ark-web/DEPLOYING.md:38`). `ark-web/railway.json`'s `startCommand` overrides the image's
   CMD, so a service using it has run `next start`, never `container-entrypoint.sh`'s keeper branch; on #144 it is
   `sh tools/portal9-service/start.sh` (`[SITE]` `ark-web/railway.json:5`), which keeps that behaviour for
   `SERVICE_ROLE=keeper` (`ark-web/tools/portal9-service/start.sh:12-18`). Routing it to the entrypoint would turn on
   production keeper writes: M's decision. Check with `railway logs --service argus-keeper` (site PR body (j),
   open question 1). Do this before item 6: deploying #144 changes `railway.json` for every service that uses it,
   `argus-keeper` included.
6. **Railway: the site service with its indexer supervisor.** `[SITE]` `ark-web/DEPLOYING.md`:
   - the four index runners run inside `argus-web` beside `next start` (M, 2026-10-06 (j); line 190);
   - the volume at `/data` and `PORTAL9_INDEX_DB_PATH=/data/portal9-index.sqlite` (lines 226, 234); never delete
     the index database in place (line 284);
   - the tokens and variables (lines 124-135, 166-184, 233-245), including `PORTAL9_CLAIM_MONITOR_TOKEN`
     (`openssl rand -hex 32`);
   - **the proxy-hops check on staging** before launch and after any change in front of Railway (section from line
     291; line 300). Two result rows say stop and tell M.
7. **The identity signing service, option A.** One service holds **2 of the 3** signer keys; the **third is held cold**
   and is **never a Safe owner key** (a Safe signer person may hold it as a separate key). The cold key goes in
   `addresses.identityColdSigner`. Source: `[P9]` `DEPLOY_RUNBOOK.md` §1 row 9. The X / GitHub verification addon in
   front of the service is Potato's; details pending (`DEPLOY_RUNBOOK.md` §1, "Identity verification in front of the
   signing service"). The signer services are not in #144 (`[SITE]` `ark-web/lib/portal9SignerLogs.ts:9`).
8. **The lock vault (Redbullish), R-LV-1.** Deployed and verified before Portal 9. **No deploy without it**
   (`DEPLOY_RUNBOOK.md` §1 row 10; spec v2.27 §0 item 1).
9. **Every deploy input**: `[P9]` `DEPLOY_RUNBOOK.md` §1 rows 1–18, including row 9's `identityColdSigner` and row 18
   (who holds the Portal 1–7 treasury EOA key and each of the Portal 8 treasury Safe's 4 owner keys). Then the
   preflight (§2). The re-measure, M's diff approval and the preflight must fall within one day (row 15: at most
   170,000 blocks old), and re-run the preflight immediately before stage A: freshness is checked at the preflight
   only, so stage A must also fall inside that window (runbook §2; `AUDIT_CHANGELOG.md` (j)).
10. **The deploy itself**, by `DEPLOY_RUNBOOK.md` §3 and the command text in `docs/portal9/PORTAL9_DEPLOY_SCRIPTS_REPORT.md`
    §5.3. **Rule (M, 2026-10-07): never run the forge deploy, bundle or canary scripts directly; go through
    `tools/portal9-deploy`.** The only direct `forge script` runs allowed are the ones the tool has no subcommand for
    (stage A and B simulations and broadcasts, the canary trade, crank and read-only status), each in §3's order with
    no config or predicted-file change in between: before stage A broadcasts, a change means restarting from step 1
    (re-measure, M's approval, preflight, then step 3); after a stage A or B broadcast it is a stop (tell M). `CanaryPortal9Claim` only if M says so. A reverted canary
    batch is regenerated only if `nonce()` is still 3; otherwise stop and tell M. Full list: runbook §3, "The tool-first rule"; it overrides
    §4 and §5.3 of the deploy-scripts report where they differ.
11. **Live acceptance**: first the canary sell-back by hand (§6.1, step 12.12), then runbook §6.2 (step 12.13),
    including **driving the trade panel's sell path once by hand** (M, 2026-10-06; runbook §6.2).

## (c) Decisions log

A summary. The full register, with alternatives, risks and how to change each decision, is
[`DECISIONS_REGISTER.md`](DECISIONS_REGISTER.md).

| Date | Decision | Where recorded |
|---|---|---|
| 2026-10-06 | Spec **v2.26** rulings (M): UI gas figures are estimates; no relayer in v1; Permit2 ships in v1; trading-UI bullet; IA3-005 accepted without a measured pre-fix red; the Zap address only from `portal9-predicted-addresses.json` `.line.Zap` | `[P9]` spec v2.27 §0.18 items 1–7 (unchanged from v2.26) |
| 2026-10-07 | Spec **v2.27**, the hand-off reconciliation (documentation only): option A written into the signer passages; the runbook's recorded steps written into §8.4, §8.4c and §10; stale rows fixed; five open questions for M (Q-27-1…5) | `[P9]` spec v2.27 §0.19 |
| 2026-10-06 | **Q-26-1** closed: no separate USDC/ARGUS Zap **buy** limitation; the note meant the v1 sell limitation (v2.16 R12 Q6, IA2 U-1) | spec v2.27 §0.18 item 4 and the Q-26-1 row; §8.1 aligned in v2.27 (§0.19 item 13) |
| since v2.10 | **80/20 FeeRouter**: `buybackBps` default 8,000 (80% buyback / 20% team), **Safe-adjustable** 0–10,000 (`setBuybackBps`, `onlySafe`); deploys at 8,000 | spec v2.27 §0 item 10, §6.12 R-FR-2 / R-FR-3; `contracts-portal9/src/ArgusV6FeeRouter.sol:178`; runbook §1 rows 6, 14 |
| before v2.26 | buybackWallet is the existing ARGUS dev wallet, a hot EOA (accepted) | spec v2.27 §6.12 R-FR-3; runbook §1 row 6 |
| 2026-10-06 | **Option A** identity signers (2 of 3 in one service, third cold) | runbook §1 row 9; `[P9]` `docs/portal9/SESSION_LOG.md` (i); spec v2.27 §0.19 item 11 (R-ID-3, §8.2, §13 ID1, §14 GOV-02, §15) |
| 2026-10-06 | Canary sell-back by hand to the 12.1 funder; panel sell path driven once by hand | runbook §6.1, §6.2 |
| 2026-10-06 | Root `SESSION_LOG.md` frozen; log in `docs/portal9/SESSION_LOG.md` | `[P9]` `AGENTS.md`, `CLAUDE.md`; `make ci` target `session-log` |
| 2026-10-06 (j) | Rulings 1–5: forge gate pins Arc's values from one source; teamWallet may be the Safe; freshness 170,000 blocks; `identityColdSigner`; rehearsal with the real keeper | `[P9]` `docs/portal9/audit/AUDIT_CHANGELOG.md` (j); runbook §1 rows 7, 9, 15, §9 (j) |
| 2026-10-06 (j) | Index runners run inside `argus-web` on its volume (OPS-M2) | `[SITE]` `ark-web/DEPLOYING.md:190` |
| 2026-10-06 | **QuickNode Enterprise** as production RPC; **Railway, 24 GB** host. Potato's decision, recorded by M | `[KFIX]` `keeper/HANDOFF.md:14-15` |
| 2026-10-06h | **O-15**: keep signing Portal 9 sends at `KEEPER_MAX_GAS` (Arc charges gas used) | `[KFIX]` `keeper/HANDOFF.md:371` (§A item 1) |
| 2026-10-06h | Step-3b items accepted as-is (burst drain time, RSS above 300 MiB on a 24 GB host, gas at 50 launches, 4th reorg recovery refused) | `[KFIX]` `keeper/HANDOFF.md` §A item 2 (from line 380) |
| 2026-10-06 (h); 2026-10-07 | **CTO monitor deferred**; not built until M answers three spec questions (h). **It ships in a follow-up PR, not in #144** (M, 2026-10-07; `docs/portal9/audit/AUDIT_CHANGELOG.md` entry (k)) | `[SITE]` `ark-web/tools/portal9-cto-monitor/README.md:3` |
| 2026-10-06 (e) | Signer services out of scope for #144 | `[SITE]` `ark-web/lib/portal9SignerLogs.ts:9` |
| 2026-10-06 | Other site rulings: forfeits, the 80% leg stays `ProtocolRevenue`, JSON bearer-only, GeckoTerminal unverified | `[SITE]` `ark-web/integrations/README.md:21-28` |
| 2026-10-07 | The two (j) questions stay logged, not fixed (J-R2-SC, Medium, pre-existing; the canary Low); the tool-first rule instead | runbook top and §3; `AUDIT_CHANGELOG.md` row J-R2-SC and entry (k) |

Earlier keeper rulings (H22a/H22c quarantine, H14, `--ack-record-change`, scripts in the image): `[KFIX]`
`keeper/HANDOFF.md` §0, from line 574.

## (d) Audit trail

**#143, contracts and deploy tooling.**
1. **Internal audit gate G-IA.** Scope `docs/portal9/audit/IA_SCOPE.md`; IA-1/2/3 findings `IA1_FINDINGS.md`,
   `IA2_FINDINGS.md`, `IA3_FINDINGS.md`; remediation `IA_R1_REPORT.md`, `IA_R2_REPORT.md`, `IA_R3_REPORT.md`,
   `IA_M2_REPORT.md`; verification and the verdict **G-IA DECLARED** in `IA_V_C2_REPORT.md` § IA-V-C3. G-IA excludes
   GitHub CI, the real-vault delta review, the external audit and live acceptance.
2. **Pre-handoff audits of the deploy tooling:** (h) `docs/portal9/audit/PRE_HANDOFF_DELTA_2026-10-06.md` (three
   rounds, no High); (i) and (j) in `docs/portal9/audit/AUDIT_CHANGELOG.md` (i: three rounds; j: two rounds × 2
   reviewers + 2 verifications). Tests per finding: `AUDIT_TEST_INDEX.md` (§12 for (j)).
3. **Rehearsal:** runbook §9, `docs/portal9/deploy/R18_GK15_LOCAL_REHEARSAL_2026-10-06.md`.
4. **Raw evidence** (logs, mutation results): `outputs/argus/PRE_HANDOFF_2026-10-06/`, `…06i/`, `…06j/` on M's
   machine; not in the repository. Ask M for a copy.

**#144, site.** `[SITE]` `ark-web/PORTAL9_SITE_PRE_HANDOFF_AUDIT_2026-10-06.md`: rounds 1–3 (§2), round 4 and two
rounds on the session (j) work (§6). Rounds 1–3: 0 High; 21 Medium, 20 fixed, 1 accepted (R3-M4); OPS-M2 closed
(line 5). Round 4: 1 Medium (R4-M1), fixed. The (j) new-work rounds: 2 High and 4 Medium, all fixed (§6 table).
Evidence §3 and §6; session log `ark-web/SESSION_LOG.md`. Not run: Docker / BuildKit, Railway, Node 22 (line 161).

**#142, keeper: three audit steps.**
1. **Step 1, soak and chaos:** `keeper/soak/REPORT_2026-10-06.md`.
2. **Step 2, adversarial audit:** `keeper/AUDIT_STEP2_2026-10-06.md` (5 High, 19 Medium, 51 Low, 1 hand-off), round
   notes `keeper/docs/audit-step2/`, repros `keeper/test/audit/`.
3. **Step 3, fixes:** 3a in `AUDIT_STEP2` §8, 3b in §9 (results and logged Lows there).
4. **Hand-off fixes** (`[KFIX]`): two adversarial review rounds, `keeper/HANDOFF.md` §B.1 (from line 417).
Per-step summaries: `keeper/HANDOFF.md` §0, "Reconciliation against the code" (from line 547). Soak run data:
`keeper/soak/runs/` (local, M's machine).

## (e) Accepted risks and logged Lows

| Item | Pointer |
|---|---|
| Option A: until the keys are split, one compromised signing service can sign any identity claim. The external auditor must be told (GOV-02 was accepted on a 2-of-3 independent set) | runbook §1 row 9; spec v2.27 §0.19 item 11, §15 |
| buybackWallet is a hot EOA | runbook §1 row 6 |
| J-R2-SC (Medium, pre-existing): forge does not verify `safeCreationTx`; logged, not fixed (M, 2026-10-07), covered by the tool-first rule | `AUDIT_CHANGELOG.md` row J-R2-SC, entry (k); runbook top and §3 |
| (j) Lows: the canary path trusts the predicted line and Portal on a direct forge run (exposure: the seed approvals and canary-fund amounts, bounded by what the Safe holds; on a direct `CanaryPortal9Trade`, the trader's balances of the canary quotes, USDC gas included); stage B trusts the predicted line; MultiSendCallOnly literal (tests only); venue order exact in forge; freshness only at the preflight | `AUDIT_CHANGELOG.md` (j), (k) |
| (i) round-3 Lows | `AUDIT_CHANGELOG.md` (i) |
| (h) Lows, logged not fixed | `PRE_HANDOFF_DELTA_2026-10-06.md` §3 "Logged, not fixed" |
| IA3-005 without a measured pre-fix red; IA3-008 carried to the real-vault review; V-A-05, V-A-08, N7 accepted behaviour in v2.25 §15 (M's sign-off of those lines is not recorded in the audit log) | spec v2.27 §0.18 item 6; `IA_V_C2_REPORT.md` § IA-V-C3 "Recorded limits" |
| Site: R3-M4 accepted; 24 residual Lows; R4-L5, R4-L6; (j) new-work Lows | `[SITE]` audit report §2 (line 77), §4, §6 |
| Keeper: step-3b accepted items; O-15; reorg-loop alert accepted by design | `[KFIX]` `keeper/HANDOFF.md` §A, step 5 (line 278) |
| Keeper logged Lows: R1-L7, R2-L4 (hand-off fixes); step-3b Lows | `[KFIX]` `keeper/HANDOFF.md` §B.1; `AUDIT_STEP2` §9 |

## (f) Open items

| Item | State | Pointer |
|---|---|---|
| Lock vault | Redbullish; no deploy without it | runbook §1 row 10 |
| Identity verification addon | Potato's; details pending | runbook §1, after the table |
| Who runs the claim monitor | open, spec §13 ID1 | runbook §1 row 9 |
| Spec questions for M (v2.27) | Q-27-1 which document governs the Portal 9 keeper (spec §8.4 or the Global Keeper PRD); Q-27-2 confirm A4's timing and procedure; Q-27-3 confirm P1b Q-B8 / Q-B12 as built; Q-27-4 who tells the external auditor about option A; Q-27-5 how the claim monitor treats a cold-key signature under option A | `[P9]` spec v2.27 §0.19, "Open questions for M (v2.27)" |
| CTO monitor | deferred to a follow-up PR | `[SITE]` `ark-web/tools/portal9-cto-monitor/README.md` |
| External audit | not started; `$AUDIT` is its commit | runbook §1 row 16 |
| Overnight keeper soak (disk ≤ 1 MiB/day) | **running; result: _to be filled in_** | `[KEEP]` `keeper/AUDIT_STEP2_2026-10-06.md:664` |
| CI | **No check has passed at any current head.** Billing has blocked every job since about 2026-10-06 23:00 UTC (failures within seconds; e.g. #143 run 37630660497, #144 at `30443d23` run 37574427833). Before that: #142's keeper `test` and `image` passed (`fe5ae8c9`, run 37528838782); #144's ark-web passed (`107b7279`, `07864810`, `d7e4c4da`); `contracts-ark`'s fork lane and `verify` were red (e.g. run 37528839051); #143's `gate` / `invariants` jobs were killed in the cold compile on 8 GB, and its fork jobs need `ARC_RPC_URL`. `[KFIX]` `keeper/HANDOFF.md:12, :141` ("never run") is wrong on this point | (b) items 1–2; `IA_V_C2_REPORT.md` § IA-V-C3; `gh run list --repo iRedFox/ArgusPad` |
| Docker image | Keeper: built and smoke-tested in CI at `fe5ae8c9` (run 37528838782, 2026-10-06); not built at `3d9ed679` or `b821d65c` (billing; the Mac's engine answers HTTP 500). Site (ark-web) image: never built | `gh run view 37528838782 --repo iRedFox/ArgusPad`; `[SITE]` audit report line 161 |
| Railway | nothing deployed; bootstrap, `railway ssh` and volume copy unverified on Railway | `[KFIX]` `keeper/HANDOFF.md:11-12` |
| Mainnet deployment manifest | does not exist until deploy | `[SITE]` `ark-web/DEPLOYING.md:257-259` |
| Forge `safeCreationTx` (J-R2-SC), canary line binding | J-R2-SC (Medium, pre-existing) and the (j) canary Low: logged, not fixed (M, 2026-10-07); covered by the tool-first rule | runbook top and §3; `AUDIT_CHANGELOG.md` (k) |
