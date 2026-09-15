# Release A history scans and total planning throughput

Scope: local follow-up to1440641. No push, deployment, public transaction or production database. Production Solidity, whitelist/admission policy and frontend remain unchanged.

## Built

1. **Resumable holder scans.** Observed planner/revalidation runs scan at most40,000blocks per token turn. The exact successful prefix and deduplicated candidate addresses are checkpointed before being exposed to the caller. Scanning resumes at the next block after restart. Partial history refuses holder-payment planning; fresh owed balances are never cached. The legacy unobserved CLI retains unbounded holder scans.
2. **Independent history worker.** The new read-only role advances up to eight known histories per pass without waiting for the full metadata planner. It has a singleton database role lock, a separate attempt ledger for failure fairness, and no transaction-job/signing path. A bad token rotates rather than starving every later history.
3. **Collection-history caching.** Canonically anchored observed runs retain verified collection logs, including negative searches, and read only the new block interval. The original last-harvest window and staleness semantics are preserved. New caches are ignored by unanchored legacy CLI reads. A failed cache write does not publish a new local cursor.
4. **Batched registry addresses.** Detailed metadata pages fetch the entire address array once per page, using the same strict length/zero/duplicate validation as registry-only discovery. The final four-launch page needs one address-list request instead of four. Individual registry records and detailed fields remain fresh.
5. **Provider configuration.** Validated `FEE_RPC_MIN_INTERVAL_MS` is recorded in run settings/reports. Default remains200ms; no faster public rate was used. This is per-instance pacing, not a shared quota controller.

## Audit and remediation

- Actual-Postgres tests verify history survives a new Planner instance, stale concurrent writes cannot shorten a canonical prefix, orphaned histories reset safely, and a changed current snapshot refuses writes.
- Unit tests verify exact nonoverlapping chunk ranges, no payment eligibility until catch-up, retained candidates, same-head reuse, negative collection caching and unchanged last-harvest windows.
- Failed scan/checkpoint tests prove no progress is advanced past a missing read or failed persistence operation.
- The history worker test proves failed-token rotation, exclusive worker ownership, durable progress and zero transaction jobs.
- Review identified that the new cached collection path must not be trusted by legacy unanchored CLI execution. Cache reuse is restricted accordingly and tested.
- A new monitoring regression reproduced `healthy` instead of `incomplete` for partial history work. The worker now returns an explicit incomplete state and monitoring recognizes it. The initial red log is retained separately from passing evidence.
- Detailed discovery tests verify a full metadata page uses one registry-array request and refuses truncated data. Existing revision/selector, economic, principal exclusion, route budget, restart/nonce/reorg and pipeline regressions remain required.

Checkpoint state contains historical candidate/log data only. It cannot import cached token identity, splitter targets, prices, route permissions or owed balances. Targeted revalidation loads only the history relevant to its queued action. Every transaction still uses authenticated target discovery, current pricing/eligibility/simulation and the existing sender controls.

## Why the current provider pacing cannot pass full throughput

The previous verified Portal6 registry contains202 distinct valid launch tokens and202 distinct hooks. With the final reader and four-launch pages, healthy full reads require at least:

| Read category | Distinct requests |
|---|---:|
| Five token metadata getters per token | 1,010 |
| Two hook status getters per hook | 404 |
| Individual launch registry records | 202 |
| Address-array pages | 51 |
| **Minimum for this Portal alone** | **1,667** |

At200ms between requests, even perfect latency/overlap requires at least `(1667-1) × 200ms = 333.2seconds`. This is a source-derived lower bound for that previously verified population, not a new full live timing result. It excludes all other Portals, collection/splitter/holder/conversion evaluation, history, pricing, simulations, canonical checks, retries and other workers. The existing five-minute reevaluation requirement cannot be certified or met by this full-reader approach at that pacing merely by caching history.

The release gate therefore needs an approved production RPC budget and a complete measured pass at actual peak load, or a larger redesign that reduces fresh metadata reads while proving their trust/immutability boundaries. Do not weaken field verification or assume unmeasured public concurrency is safe. The current implementation makes provider tuning configurable but does not itself prove any faster provider budget.

## Evidence and limits

Final results are recorded below after the live probes and remediation suite finish. The cold probe uses the first bounded-history version; the same-block resumed probe uses final registry batching/cache safeguards. Both keep the default public pacing. They are observational progress comparisons, not identical-code speed ratios, full-population completion, finality or production-peak certification.

The history worker's separate live check uses real public log reads and isolated local PostgreSQL across two bounded passes/new worker instances. It does not certify complete historical catch-up or aggregate production load. No monetary transaction or production signature is part of that check.

The local evidence directory is `outputs/ARGUS_FEE_RELIABILITY_2026-09-13/history-throughput/` in the Agent Mac workspace. Earlier reports/manifests remain historical evidence. Runtime/container checks reuse the existing validated dependency image; they are not a fresh dependency-install claim.

## Final suite and bounded full-planner results

- Final remediated service suite:101passed,0failed,0skipped, including real PostgreSQL/local-Anvil fixtures and10history/pacing/worker tests.
- Legacy keeper:127passed,0failed,0skipped.
- Final-source offline container and planner/engine/discovery/history-worker/server imports passed on the previously validated dependency image.
- Frontend/production Solidity unchanged; previous frontend builds and contract suites remain earlier evidence, not reruns.

At the identical historical block20729786, default200ms pacing:

| Bounded probe | First evaluation | Launches evaluated by600s | Action assessments | Pass RPC requests | Saved history records |
|---|---:|---:|---:|---:|---:|
| Cold resumable-history candidate | 48.736s | 13 | 50 | 831 | 21 |
| Resumed final reader with registry batching | 26.723s | 20 | 78 | 817 | 30 |

Both reached their explicit600-second measurement bound and reported incomplete traversal; neither completed full discovery. Both recorded unchanged reader-source hashes throughout. The resumed run reuses canonical history progress from the cold run and includes the final registry batching/cache safeguards, so the table is an operational before/after observation rather than a pure single-variable microbenchmark. Gas price remains live at a historical state pin. The earlier streaming-only probe evaluated5launches by600seconds at a different block. None of these results certify all228launches, production peak load, p95 attempts, a completed warm cycle or actual fee execution.

Test evidence distinguishes initial failure reproducers and permission/setup failures from final passing runs. No failing assertion, missing-data case or incomplete history was reclassified as approval.

## Live history worker verification

Two separate worker instances used real public log reads and an isolated PostgreSQL database seeded from the verified local history/registry evidence:

| Pass | Duration | RPC requests | Histories attempted | Still catching up | Unavailable | Transaction jobs |
|---|---:|---:|---:|---:|---:|---:|
| First | 66.515s | 68 | 8 | 8 | 0 | 0 |
| New worker instance | 68.905s | 67 | 8 | 8 | 0 | 0 |

All ten distinct seeded holder histories advanced across the two passes; saved cursors increased by a combined640,000blocks across those histories, with no regression. Each pass remained explicitly incomplete because historical catch-up was not finished. The candidate/log state survived the new instance; no transaction job was created and the read-only RPC guard allowed no signing/broadcast method. Final worker anchors and the planner benchmark anchor were checked against Arc again and remained canonical.

This is evidence that independent backfill advances and resumes safely, not proof that all history has caught up, all holder balances are payable or the combined deployment meets its latency target. The production RPC budget, observed active population/peak load and hosted rehearsal remain Potato's release inputs.
