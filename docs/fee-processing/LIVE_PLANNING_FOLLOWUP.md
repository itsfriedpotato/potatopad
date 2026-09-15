# Release A: public read-only planning follow-up

## Verdict

**Full-planner latency is a confirmed activation blocker on the tested public endpoint.** The targeted job optimization passes its regressions and improves several measured cases, but does not solve full planning. No push, deployment, production database, signer or public transaction was used. Release B remains design-only.

User authorization explicitly extended the earlier local-only scope to the public read-only benchmark. Measurements use `https://rpc.arc-scan.org`, chain5042, default keeper policy, and real keeper contract readers. These are single observations, not percentiles, deployed configuration, a production peak test, or finality certification. RPC methods are allowlisted; the benchmark has no Store or signer.

## Selected-action revalidation

The service now passes the queued action to the keeper. An internal action filter is accepted only with a pinned block, a target launch, a read-only observer and a sendable action. The normal full planner remains unfiltered.

Every job still authenticates the Portal and exact token registry entry, reads current processing state and prices, and executes its selected action's eligibility and simulation. Collection keeps the creator-route stranding guard and collection history. Holder jobs retain holder planning; unrelated jobs skip it. Creator withdrawal is never a sendable keeper action. Final sender checks, route reservations, nonce fencing and persist-before-broadcast behavior are unchanged.

All four before/after runs use block20722266 with the same verified hash `0xa97316423d05d63b85dbe3759d61ec0b2b1ae1bcefc20f886fb2b2d3014fc8b8`.

| Case | Before | Selected action | Keeper RPC before → after |
|---|---:|---:|---:|
| INDEX10 collect | 32.086s | 28.071s | 50 →44 |
| INDEX10 splitter distribution | 36.144s | 15.522s | 52 →33 |
| Official ARGUS collect | 21.812s | 21.257s | 33 →33 |
| INDEX10 holder request, no tracker | 32.129s | 11.663s | 51 →28 |

All selected runs finished with exit0, no unresolved problems, no transport failures and no retryable RPC errors. Baseline runs had0/2/0/1 recovered retryable errors respectively. Keeper RPC counts exclude the outer canonical recheck. Endpoint variability and retries affect elapsed time; RPC reduction is a stronger optimization signal than these single timings.

Comparison of the selected actions found identical addresses, calldata, eligibility decisions, amounts, principal exclusion, gas estimates and other fields except live-gas-derived cost, explanatory text and max-idle cost bands. `eth_gasPrice` remains live even with historical state pinned. No policy threshold was relaxed. INDEX10 has no tracker: the last row proves the correct no-tracker refusal, **not** a real holder-history scan or large-holder capacity.

## Full planner: failed timing bound

Using prior canonically verified discovery provenance for228 launches/10Portals, the full reader run at block20722652 reached its600-second deadline after2,375 requests inside the pass. No launch eligibility callback and no completed discovery callback had occurred. This does not mean zero launches existed or zero registry reads completed: detailed metadata hydration precedes the discovery callback and the eligibility loop.

The full report contains2,379 requests including setup. Its partial result is a timeout, not a successful empty report, and it has no completed end-of-run canonical verification. It fails the five-minute evaluation target on this endpoint even before accounting for queue/sender time. Earlier warm registry-only timings around69seconds cannot establish full-planner throughput.

**Provenance limitation:** this full process started before action-filter edits and ran while local source was being edited. Its hash collection occurred after initial RPC awaits, so the attached hashes are not a frozen-build attestation. The action filter does not alter an unfiltered run; this result is retained as a diagnostic reproduction of the unchanged full-discovery barrier, not a final-build performance certificate. The selected comparison captured hashes before RPC work and verified they remained unchanged throughout. Its measured driver is archived; the committed driver's subsequent changes only clarify usage and make unsuccessful aggregate reports return a nonzero exit status.

## Validation and remaining work

- Service suite:82passed,0failed,0skipped with isolated Postgres and local Anvil.
- Keeper plus targeted boundary tests:132passed,0failed,0skipped (127legacy+5targeted).
- Added planner-to-action/holder-flag assertions: the36-job modeled workload passed separately after adding them.
- Offline final-source container overlay and runtime imports passed against the existing validated dependency image. This is not a fresh dependency install.
- No frontend or production Solidity change in this follow-up. Earlier web1628pass/22conditional skips/build, admin53/build and877non-fork/120fork results remain unchanged-source evidence, not reruns.

Before activation, full planning needs a measured remedy. The concrete next engineering options are to remove the all-launch hydration barrier through fair incremental evaluation, reduce repeated contract reads through verified batching, and test against the approved provider/shared RPC budget. Conversion aggregation, canonical anchors, immutable launch identity, fresh pre-send economics and fairness must survive any restructuring. Blindly reducing RPC pacing or calling the modeled workload a production pass is not a remedy. The public endpoint's earlier rate probe degraded at faster settings; production provider capacity and other users of that budget remain unknown.

Potato still supplies the deployed commit/settings/topology, finality/provider choices, actual peak workload and hosted rehearsal/canary evidence. No additional product choice is needed for the saved action-filter change. The full performance blocker stays open; this report does not declare Release A complete.

## Reproduction and artifacts

From `contracts-ark`, use a public read-only `ARC_RPC_URL`:

```sh
FEE_BENCH_SELECTED=1 node tools/keeper/service/planning-benchmark.mjs target /tmp/argus-selected.json - 20722266
node tools/keeper/service/planning-benchmark.mjs full /tmp/argus-full.json /path/to/prior-discovery-report.json
```

The full run requires the prior discovery report shape used by the discovery benchmark and verifies its cache block hash before reusing only Portal/deployer provenance. The full pass stops after ten minutes; each targeted case stops after three minutes. Archive availability is required for historical pins. Do not provide credential-bearing endpoint URLs in shared logs.

Raw before/after/full JSON and logs, field comparison, test logs, measured driver and SHA256 manifest are in the Agent Mac workspace's `outputs/ARGUS_FEE_RELIABILITY_2026-09-13/live-planning/`. `LIVE_PLANNING_MANIFEST.json` binds the final source and evidence, preserving earlier manifests separately.
