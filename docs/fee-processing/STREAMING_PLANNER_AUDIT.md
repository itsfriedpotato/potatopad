# Release A streaming planner: engineering and remediation audit

## Scope and verdict

Local follow-up to `9d6bc88`. The global detailed-discovery barrier is removed from observed keeper runs: authenticated launch pages are evaluated as they arrive, and the service can persist and queue their actions before later launches finish. Ordinary CLI runs and targeted revalidation retain their previous paths. Production Solidity, fee policy, signer permissions and frontend are unchanged.

**This iteration does not certify full-cycle production capacity or close Release A.** The live probe demonstrates early eligibility progress; full population coverage, large holder scans, route-conversion latency and the provider's shared budget remain capacity constraints. Completion is never inferred from an early successful launch.

## Engineering

- Detailed discovery supports a bounded page size. The final observed-run size is four launches, preserving the existing four-reader concurrency inside each batch. An initial one-launch version was changed during performance review to avoid unnecessarily serializing metadata reads. Streaming callbacks are awaited before continuing, so action arrays and persistent writes are not interleaved across launch evaluators.
- Each launch uses the existing collection, splitter, holder, creator-route, pricing and simulation code. The per-run fixed block and shared read cache remain intact.
- Conversion candidates are still grouped across the complete run and planned once per route with shared budget accounting. Streaming does not independently give every launch the whole route budget. Consequently, conversions still wait for full discovery/evaluation.
- A failed callback or later RPC read propagates. Already durable jobs remain available; the planner run is failed and no completion cursor is advanced. The sender still revalidates at a fresh canonical snapshot before preparing any transaction.

## Audit and remediations

| Finding or boundary | Evidence and resolution |
|---|---|
| All launches waited behind full metadata hydration | Reused the existing per-page discovery callback to evaluate and queue early launches. Live timing recorded below. |
| Inconsistent page could be emitted before token-count validation | Moved count-consistency validation before callback emission. The regression proves only the preceding consistent page reaches the consumer. |
| Discovery metadata could be saved after a known snapshot reorg | New actual-Postgres test reproduced one stale launch row where zero was expected. Added `verifySnapshot` at the start of the service discovery callback; reran the test and full suite. |
| Callback/database failure could accidentally advance traversal | Regression proves no later page read occurs after callback failure. Database failure produces no queued job and leaves completion cursor unset. |
| Later reader failure or restart could erase or duplicate early work | Actual-Postgres regression preserves one earlier job, marks the run failed, leaves the completion cursor unset, and retains one job after retry. |
| Reorg before a streamed evaluation | Actual-Postgres regression refuses the evaluation and queues no job. |
| Invalid page sizing | Zero, negative, fractional, over500 and nonfinite sizes reject before reads. |
| Conversion aggregation, transaction execution and economic thresholds | Existing shared-route, actual-splitter, principal-exclusion, nonce/restart/reorg and keeper interpreter regressions rerun; no corresponding policy or send-path changes. |

The first test command lacked local socket permission and failed with EPERM; it was rerun with access to the dedicated disposable PostgreSQL/Anvil fixtures. The reorg test's initial red result is intentionally retained separately from the final passing runs. No test failure was relabeled as a pass or bypassed.

## Limits that remain

Early progress is not evaluation of every token within five minutes, a p95 first-attempt measurement or actual production throughput. A cold holder-history scan can still hold the sequential evaluator; streaming alone does not parallelize or bound it. The sender and planner also consume the same provider budget in a real deployment. A future incremental or separately scheduled holder scanner must preserve complete candidate history, reorg rollback and fresh owed-balance reads. Raising concurrency blindly is not supported by the previous public-endpoint rate measurements.

Potato's deployed commit, non-secret effective settings, provider capacity/finality choices, observed peak workload, hosted rehearsal and24hcanary remain required. No push, deployment, production database or public-chain transaction was performed. B remains design-only.

## Evidence

See the final source/evidence manifest and `outputs/ARGUS_FEE_RELIABILITY_2026-09-13/streaming-planner/` in the Agent Mac workspace. Earlier manifests/reports are preserved. Final counts and live timing follow below.


## Executed validation

- Final service suite:91passed,0failed,0skipped using real local PostgreSQL and Anvil fixtures.
- Legacy keeper plus targeted boundary regressions:132passed,0failed,0skipped (127legacy+5targeted). Targeted tests overlap the service count and must not be added as unique tests twice.
- Final-source offline container overlay and planner/engine/discovery/server runtime imports passed. Dependencies reuse the previously validated image; no fresh dependency-install claim.
- Production Solidity and frontend unchanged. Earlier877non-fork/120fork, web1628pass/22conditional skips/build and admin53/build remain earlier evidence, not reruns.
- The full modeled36-job pipeline passed with the final code, including revalidation, shared conversions, holder jobs and carried receipts. Its RPC/plans/receipts are injected; it is not public-chain capacity evidence.

The initial one-launch streaming probe used unchanged reader-source hashes throughout: first evaluation30.372seconds;5launches and18action assessments before its600-second bound,834requests inside the pass. Baseline9d6bc88 had no eligibility callback after600seconds/2,375requests. Runs use different block heights and live gas prices; these are observational latency results, not an identical-state throughput comparison. The initial probe made385log-page requests, showing the remaining cold-history cost. No global completion callback occurred.

The final four-launch probe is separately recorded. Both probes are read-only keeper-reader measurements with default settings and no database or signer. Partial timeout reports do not prove full discovery or full population evaluation, and no partial report is labeled complete.

Reproduce the final bounded probe from `contracts-ark` with `ARC_RPC_URL` set to the approved public read-only endpoint:

```sh
FEE_BENCH_FULL_MS=180000 node tools/keeper/service/planning-benchmark.mjs full /tmp/streaming-probe.json /path/to/prior-discovery-report.json
```

The optional benchmark deadline is restricted to60–600seconds; the default remains600seconds. This changes only measurement duration, not keeper policy. The report records the selected bound, canonical starting block and source hashes. A timeout exits2 and reports incomplete work.

Final four-launch result: first eligibility callback36.116seconds;3launches/10action assessments and246passRPC requests before the deliberately shorter180-second bound. Reader-source hashes were unchanged throughout. The full discovery callback had not completed, and the pass is correctly marked incomplete. Both probes' starting block hashes were independently rechecked against Arc after timeout and remained canonical. This verifies the snapshots, not full-cycle completion.
