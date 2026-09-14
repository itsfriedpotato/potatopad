# Release A — current local review package

**Verdict: local review candidate with a confirmed full-planner performance blocker; not production-ready.** Nothing was pushed, merged, deployed or signed on a public chain. Release B remains design-only. This document supersedes the earlier handoff/status summaries; their chronological history is preserved under `history/`.

Branch: `codex/fee-processing-reliability`. PRD baseline: `33fa3a0c1f6de202cdb1a59eee8c10e8bf5f2466`. The current history/throughput engineering and audit follow-up follows local commit `1440641`; see `HISTORY_THROUGHPUT_AUDIT.md`. No production Solidity source differs from the PRD baseline. Current tests do not replace Potato's review or deployment verification.

## What users and operators get

The keeper persists discovered launches, eligibility decisions, jobs, attempts and receipts in Postgres. Discovery and planning run separately from the sender. The sender coordinates wallet nonces and shared routes, saves prepared bytes before broadcasting, and reconciles uncertain transactions after restart. It does not manufacture a replacement transaction when the original outcome is unknown. Existing economic eligibility, simulation, pricing, gas and route restrictions still apply.

The site separates pending processing, credited balances and confirmed withdrawals. A processing request requires no wallet signature. A claim withdraws already credited funds. A missing processing service or historical payout log walk cannot hide a creator's readable splitter credit or its claim control. A failed claim simulation cannot silently select an unverified older selector.

Operators have status/search/export, worker/build/RPC/funding visibility, per-asset carry trends, alerts, pause/resume/reevaluation, canary restrictions and backup/restore tooling. These features need actual hosting configuration before activation. Existing immutable contract permissions and existing launches' economics are unchanged by A.

## Four local follow-up items

| Item | Completed locally | Boundary |
|---|---|---|
| Revalidation cost | A job authenticates one Portal and one token at its exact registry index; fresh ABI, processing and price/route state still come from chain. Unseeded Portals require CREATE provenance from a configured deployer. Revalidation plans only the queued action; collection retains its creator-route guard and history, and holder scans run only for holder-payment revalidation. Planner startup can reuse canonically anchored discovery provenance. Per-job RPC counts are recorded. Holder history now resumes from canonical checkpoints in bounded turns; a separate read-only worker performs catch-up. Collection histories cache successful empty searches and new blocks. | Main planning still refreshes all launch state, but now evaluates authenticated bounded pages as they arrive. No claim that this establishes a five-minute production planning cycle. The source-derived metadata minimum for202Portal6 launches alone exceeds five minutes at200ms pacing. The live targeted benchmark is recorded in `LIVE_PLANNING_FOLLOWUP.md`. The earlier full pass hit its ten-minute bound before any eligibility evaluation. The streaming follow-up now evaluates early launches; overall capacity remains unverified and constrained. |
| Complete-pipeline workload | Real Postgres/service stages exercised with mixed splitter, holder and shared-route jobs, modeled RPC latency and carried receipts; two load/delay scenarios below. Six actual-EVM pipeline cases cover three splitter generations, allocated liquidity principal, lost acknowledgment, restart and claim. | Mixed-workload chain readers/plans/receipts are injected. EVM fixtures inject registry/AMM dependencies. Actual production peak, provider rate limits and full planner throughput remain unverified. |
| Combined failure and browser coverage | Existing route/fairness/reorg/receipt/outage tests remain green. The actual creator claim component was rendered and clicked against a disposable Anvil splitter with processing API503 and no history. The RPC-simulation outage variant sends nothing. | Browser wallet and registry discovery are fixtures. Hosted extension-wallet, native Arc execution and every real deployed quote/reward combination still require representative deployment rehearsal. |
| Review consolidation | Current acceptance matrix, findings, source map, evidence, run instructions and Potato checklist are in this package. Historical reports retained without presenting stale counts as current. | Final review and release authorization are still required. |

## Findings resolved in this pass

1. **Repeated full discovery before each send:** `Planner.replan` previously ran full registry discovery before filtering the selected token. It now uses targeted authenticated discovery. Missing/wrong index, changed membership, zero creator, untrusted deployment provenance and unavailable ABI refuse the job. No cached splitter/price hint becomes a transaction target.
2. **Redundant first planner nonce walk:** a first planner pass can reuse only `discoveredPads` and `deployerHighWater` from discovery's verified registry anchor. Reorged caches are discarded; unavailable/ahead anchors refuse reuse. Holder and economic state are not imported.
3. **Credited creator funds had no usable UI claim without history:** reproduced in the browser with90USDC credit. The historical component hid the only splitter claim control, while the generic locker path rendered an irrelevant unavailable balance. Added a history-independent splitter claim control and confined the old locker controls/reads to locker-based launches.
4. **RPC failure mistaken for a legacy claim selector:** the fallback now requires its own successful simulation before signature submission.

5. **Queued jobs repeated unrelated action planning:** selected-action revalidation now omits unrelated collect/splitter/holder/creator reports, while preserving the selected action’s own fresh authentication, pricing, eligibility and simulation. Filters are restricted to pinned, targeted, observed read-only runs and sendable action names. The subsequent streaming follow-up retains these action checks while evaluating bounded launch pages earlier.

6. **Discovery could write metadata after a known snapshot reorg:** a new actual-Postgres regression reproduced the stale write. Discovery now verifies the canonical snapshot before persisting its registry results.

7. **History catch-up and repeated scans:** bounded durable prefixes, independent backfill/failure fairness and collection-history reuse now prevent whole-history restarts. Owed balances and eligibility remain fresh; incomplete history cannot schedule holder payments. Registry addresses are fetched once per bounded page.
8. **Incomplete history worker reported healthy:** the monitoring regression reproduced and fixed this state mismatch. Provider pacing is now validated/configurable and captured in deployment run settings, with the public default unchanged.

Test fixture corrections are also recorded: allocated liquidity principal is not the `Distributed` event's unprocessed carry; a conversion fixture must use a forwarder distinct from the splitter; attempt plans are joined from the durable job row. These failures were corrected in fixtures without weakening production assertions, locks or contract pins.

## Executed evidence

| Check | Result | What it establishes |
|---|---|---|
| Final service suite | **101 passed,0 failed,0 skipped** | Real Postgres and local Anvil cases; targeted identity/cache tests; queue, locking, fencing, restart, reorg, receipts, authorization, restore and mixed-stage fixture checks. |
| Legacy keeper suite | **127 passed,0 failed,0 skipped** | Existing planner/sender interpreter regressions remain green. |
| Web tests | **1,628 passed,0 failed,22 conditional skips** | Existing web regression coverage; skips are not passes. |
| Web production build | **Passed** | Final claim component compiles, typechecks and bundles. |
| Browser credited claim | **Passed** | Actual UI submitted one `claim(address)` to the correct local splitter and beneficiary; credit became zero despite API503/history absence. No processing/swap transaction submitted. |
| Browser simulation outage | **Passed** | UI reported an error; zero submitted transactions; original90USDC credit preserved. |
| Container final-source overlay and runtime imports | **Passed offline** | Current service loads on the prior validated image with matching package/lockfile SHA256. A fresh offline `npm ci` failed because package downloads were unavailable; do not call this a fresh dependency-install pass. |
| Source boundaries | **No production Solidity delta** | Existing877 non-fork Solidity passes and120 compatibility fork passes remain earlier unchanged-source evidence, not reruns in this pass. Prior admin53-pass/build evidence likewise remains from unchanged admin source. |

### Workload measurements

| Fixture | Discovery complete | Evaluation/queue complete | First-attempt p95 | All receipts confirmed |
|---|---:|---:|---:|---:|
| 36 launches;12 splitter,12 holder,12 shared-route;10ms per modeled RPC | 0.246s | 1.391s | 7.386s | 7.601s |
| 72 launches;24 of each action;100ms per modeled RPC | 3.211s | 18.882s | 110.612s | 114.920s |

Times are measured from fixture discovery start. Each job received one bounded initial transaction; holder batches did not become unbounded send loops. These use real Postgres/service stages with injected plans and receipts, not actual DEX capacity.72 is twice the36-launch fixture, **not** twice the unknown production peak. Separately, the existing500-launch queue fairness fixture passes without modeled RPC latency. The six local-EVM cases take approximately4.4s from planning start to first attempt and5.4s through restart reconciliation, with injected registry data; they are not full live discovery benchmarks.

Prior public registry evidence remains228 launches across10Portals: cold309.591s, warm67.265s, actual database-backed warm69.100s. Startup catch-up must finish before activation. These registry times exclude full eligibility planning and cannot establish end-to-end PRD latency. After the user explicitly authorized public read-only measurements, the follow-up ran successfully: targeted results and the full-planner ten-minute timeout are documented in `LIVE_PLANNING_FOLLOWUP.md`. The previous full run issued2,375 RPC requests before any eligibility evaluation; it failed the five-minute evaluation target on this endpoint. The subsequent streaming follow-up produces early evaluations but does not certify full-cycle latency. The capacity blocker remains open; see `STREAMING_PLANNER_AUDIT.md`. No public transaction was submitted.

Prior INDEX10 controlled replay matched all10 contract-generated receipt logs using documented Arc precompile emulation, with3node-native transfer mirrors checked separately. Raw native replay was not faithful. Native gas, node sanctions/rollback and general native-client traces remain unproved; the original keeper report/settings are still missing.

## Source map and repeatability

- `contracts-ark/tools/keeper/service/`: durable orchestration, migration, private API, operational tooling and tests.
- `contracts-ark/tools/keeper/lib/discover.mjs`, `keeper.mjs`: authenticated discovery and existing planning entry point.
- `ark-web/components/FeeClaimCard.tsx`, `FeeProcessingStatus.tsx`: creator claim and service-status integration.
- `ark-web/tools/fee-outage/README.md`: reproducible local browser regression, including simulation outage.
- `OPERATIONS.md`: deployment/backup/pause/failover procedures; `INDEXER_HANDOFF.md`: external indexing integration.
- `RELEASE_A_AUDIT.md`, `DISCOVERY_FOLLOWUP.md`: earlier compatibility/security/historical/discovery evidence.
- `RELEASE_B_DESIGN.md`: separate proposed B scope, not an A implementation claim.

Run `npm test` from `contracts-ark/tools/keeper/service` with `FEE_TEST_DATABASE_URL` pointing to a disposable PostgreSQL database. Without that variable, database tests skip. Foundry test artifacts and Anvil must be available. Use a separate database for a concurrent shadow run: advisory sender/role locks are database-wide, not schema-local.

For the larger modeled workload, set `FEE_MODEL_LAUNCHES=72 FEE_MODEL_RPC_MS=100` and run `node --test workload.test.mjs` in the same service directory. These variables affect only the test harness. They do not configure production policy.

Evidence and SHA256 manifest are saved locally in `outputs/ARGUS_FEE_RELIABILITY_2026-09-13/final-local/` under the Agent Mac workspace. Logs distinguish successful final runs from failed intermediate fixtures and the offline dependency-install limitation. The earlier review manifest records the prior implementation. The live-read follow-up has separate `LIVE_PLANNING_MANIFEST.json` and `live-planning/` artifacts; its full-run provenance limitation is stated explicitly. The streaming pass has `STREAMING_PLANNER_MANIFEST.json` and `streaming-planner/` artifacts. The current follow-up has `HISTORY_THROUGHPUT_MANIFEST.json` and `history-throughput/` artifacts; reports distinguish bounded live progress from completed full-population coverage.

## Exactly what Potato must supply or do

1. **Review and reconcile the code:** review this branch against the latest deployed/main commit, resolve any intervening changes, and approve the A rollout. No remote branch was refreshed in this local-only pass. Existing logs are evidence, not merge approval.
2. **Provide non-secret production inventory:** deployed keeper commit; effective non-secret settings; service roles, replicas and schedules; current datastore/volume/backups; which other process shares the sender wallet; active Portals/routes and representative quote/reward modes. Never send keys or credential-bearing URLs.
3. **Choose and verify deployment settings:** approved Arc confirmation depth/reorg policy, RPC/archive capabilities and rate limits, worker resources, private networking, status/control credentials, alert destination, backup owner and funded canary sender. Preserve the single-sender/fenced-standby model. The current policy does not automatically fee-bump/replace uncertain transactions.
4. **Measure the real workload:** observed peak launches, eligible jobs, holder counts, quote routes and RPC load. Run the complete planner/sender at2×that measured peak and check discovery≤2min, evaluation≤5min, first-attempt p95≤5min and recovery beginning≤5min. The full planner already missed budget on the tested public endpoint. Its final full-reader metadata minimum alone is333.2seconds at200ms pacing for the previously verified202-launch Portal6 population; historical caching alone cannot close this gap. Resolve this through verified provider capacity and/or further planning optimization, then rerun before activation; do not waive the gate based on modeled tests.
5. **Execute hosted rehearsal and canary:** private API/access checks, real alert delivery, backup/restore, pause, crash/restart and fenced failover; representative wallet/quote/reward checks; then the PRD's24h monitored canary. Keep fresh execution restricted until its evidence is reviewed.
6. **Resolve historical/external integration boundaries where required:** original INDEX10 keeper report/settings, native Arc trace capability and adoption of the external indexer attribution contract. Repository attribution helpers alone do not update an external feed.

No new product decision is required to keep the current A candidate saved locally. These gates require production evidence, access/configuration or review; they are not claims that Potato must rewrite the local service. A publish instruction and final review still precede any push. B implementation waits until A is reviewed and its own design gate is accepted.
