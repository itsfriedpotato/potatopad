# Release A — Potato review and RPC rehearsal package

Status: local code candidate, capacity validation FAILED/incomplete. Do not enable production execution on the strength of these tests. Release B remains design-only. This follow-up makes no production contract changes.

## Changes to review

- Identical successful fixed-height and earlier historical RPC reads are reused within a planning run, with caller/calldata/height separation, bounded memory and failure eviction. New runs and canonical checks remain fresh.
- Fee-only planning no longer asks for every launch token's display symbol. General reports retain that read. Quote/payout units, token/splitter tracker agreement, balances, prices, simulation and send checks retain their reads. The service identifies launches by contract address.
- New `catchup-benchmark.mjs` runs the actual holder/collection history routines without a database, signer or job queue. It validates a complete cold registry inventory, verifies canonical anchors, checkpoints atomically and rotates through the population after restart. Partial progress, unavailable reads, reorgs and future checkpoints cannot produce a passing result. It is a bounded diagnostic utility, not a replacement for the hosted history worker.
- Generic metadata reuse across blocks was assessed but not enabled: current ABI recognition does not prove runtime immutability/initialization for every supported deployment. Shared cross-worker caches and event-driven scheduling add new invalidation and reconciliation requirements. This handoff preserves existing fresh economic checks and scheduling targets.

## Measured savings and remaining failure

Final local validation: **118 service tests and127 keeper tests passed, zero failures/skips**. Service tests use disposable local PostgreSQL/Anvil; the catch-up CLI test uses a local mock RPC across process restarts and validates reorg/future-checkpoint refusal. Diff whitespace checks pass. No production Solidity delta exists against the PRD baseline. These results do not establish live throughput, deployed compatibility or a fresh container dependency installation.

For the older verified 202-token Portal6 inventory at block20714531, the distinct mandatory request floor falls from1,667 to1,465. That saves202requests/cycle, or1,745,280requests per30days at five-minute reevaluation. It removes40.4seconds of ideal pacing. The new292.8-second partial floor excludes other Portals, pricing, simulations, holders, gas, canonical checks, latency, retries and other roles. It is not full-cycle runtime or a bill forecast.

Fresh public RPC evidence at default200ms pacing:

| Probe | Result |
|---|---|
| Cold discovery at20729786 | Failed during Portal identification with exhausted RPC-32603. No complete population obtained. |
| Full planner at20729786 using prior canonically verified discovery provenance | Timed out after300.004seconds,6launches evaluated,22action observations,291pass requests /297total attempts. First evaluation46.870seconds. No completed discovery or planning. Source hashes unchanged. |
| Catch-up against the older complete228-launch inventory at20714531 | Failed after28.746seconds/26requests with exhausted RPC-32603 during catch-up/canonical verification. One collection-history checkpoint saved; population incomplete. Source hashes unchanged. This is an older replay, not a current-head inventory. |

These observations do not distinguish rate quota, provider backend failure or routing. No faster public request rate was tried. Repeatedly lengthening the same public run cannot establish the release targets. The saved history remains useful for repeatable diagnostics; it does not authorize payments.

## What Potato needs to configure

1. A reliable archive endpoint for the exact tested Arc chain5042, with historical calls/code/logs, canonical block hashes, and faithful native-USDC simulation/gas behavior. Put its URL/credentials in the host environment, not chat or a committed file.
2. Provider requests/second, burst/concurrency/log-range limits and aggregate budget across all roles. Only then choose `FEE_RPC_MIN_INTERVAL_MS`;200ms is the existing per-instance default, not a global quota.
3. Deployed commit, non-secret effective settings, explicit confirmation policy, active Portals/routes, peak launches/jobs/holders, service topology, sender-sharing inventory, persistent Postgres, private API controls, backups and alerts.

No additional product choice or signing key is needed for the read-only diagnostic stage. Use a separate rehearsal environment with sends paused for subsequent hosted tests. See `OPERATIONS.md` for migration, role startup, recovery and canary controls.

## Exact diagnostic sequence

Run these from the ArgusPad repository root with Node24+ and service dependencies already installed. `ARC_RPC_URL` must already be set privately. Do not run simultaneous diagnostic processes against the public fallback budget. Use a new output directory if another process is already using these files.

```sh
mkdir -p /tmp/argus-a-rpc-rehearsal
node contracts-ark/tools/keeper/service/discovery-benchmark.mjs /tmp/argus-a-rpc-rehearsal/discovery.json 20729786
```

Proceed only if discovery exits0 with complete, problem-free cold and warm results. Block20729786 is the comparison snapshot, whose hash must be `0x68162f95d349b9a28624859437935f5dde0ffba545bffa6a4d45b6352f49ee1d`. It is not a production finality setting.

```sh
node contracts-ark/tools/keeper/service/catchup-benchmark.mjs /tmp/argus-a-rpc-rehearsal/discovery.json /tmp/argus-a-rpc-rehearsal/history.json /tmp/argus-a-rpc-rehearsal/catchup.json
```

The command is bounded to ten minutes by default. Exit2/`complete:false` means incomplete or failed; inspect its report and resolve unavailable reads. Repeat the same command to resume the same history file. Do not delete checkpoints to make a run appear cold/clean. Only proceed when exit0, `complete:true` and `sourcesUnchanged:true`. A complete history inventory is not an eligibility or payment approval.

```sh
FEE_BENCH_HISTORY=/tmp/argus-a-rpc-rehearsal/history.json FEE_BENCH_FULL_MS=300000 node contracts-ark/tools/keeper/service/planning-benchmark.mjs full /tmp/argus-a-rpc-rehearsal/planning-1.json /tmp/argus-a-rpc-rehearsal/discovery.json 20729786
```

After a successful complete pass, repeat as a separate process to show persisted-history reuse and fresh per-run state:

```sh
FEE_BENCH_HISTORY=/tmp/argus-a-rpc-rehearsal/history.json FEE_BENCH_FULL_MS=300000 node contracts-ark/tools/keeper/service/planning-benchmark.mjs full /tmp/argus-a-rpc-rehearsal/planning-2.json /tmp/argus-a-rpc-rehearsal/discovery.json 20729786
```

Require exit0, complete population, no unresolved problems, unchanged sources and evaluation within five minutes. Save both reports and provider usage measurements. These CLI benchmarks use repository default policy, not automatically the deployed keeper settings. Follow with a hosted shadow rehearsal using the actual reviewed settings and moving confirmed snapshots; prove warm discovery≤2minutes, evaluation≤5minutes, first-attempt p95≤5minutes and recovery beginning≤5minutes at observed peak and2×that peak. Average request counts alone cannot prove burst throughput.

Then rehearse private access, monitoring/real alert delivery, backup/restore, pause, restart and fenced failover; verify representative quote/reward/wallet modes; complete the24-hour monitored canary before broad activation. Original historical incident settings and external indexer adoption remain the separate boundaries in `RELEASE_A_REVIEW_PACKAGE.md`.

## Handoff message

“Release A is ready for code review and infrastructure rehearsal, not production activation. We reduced repeated reads and added a tested resumable history diagnostic. Local regressions pass, but the public RPC still fails discovery/catch-up and cannot complete the five-minute planner run. Please review the branch, configure an approved Arc5042archive provider and isolated paused hosting, then run the attached diagnostic/operations sequence. Send back the non-secret configuration, benchmark JSON, provider usage and monitoring/recovery results. Do not enable broad execution until the workload targets and canary pass.”
