# Release A — RPC capacity gate and operator handoff

**Superseding cost follow-up:** `POTATO_RPC_REHEARSAL.md` records symbol-read removal, the updated 1,465-call / 292.8-second partial floor, and fresh failed discovery/catch-up/full-planner probes. The earlier 1,667-call calculation below describes the prior source. A does not pass capacity validation.

Follow-up to `61aa60eeb28326f24b2e29875f25909de73c2ec7`. Production code unchanged in this pass. No push, deployment, public transaction, signer or production database. Release A is not complete or production-ready; Release B remains design-only.

## What was actually established

The diagnostic full-planner probe used the current fee-only reader, saved canonical history, default200ms pacing and snapshot20729786. It hit its300-second deadline after300.002seconds: three launches evaluated, first evaluation70.758seconds,215pass RPC attempts, no completed discovery. Reader source hashes remained unchanged. The command exited2, correctly indicating incomplete work. Its action observations include ARGUS collection failing with RPC-32603, rather than an EVM revert or a measured empty balance.

The same collection call later succeeded in an isolated sequential probe at the same block. The simulation sender's `isBlacklisted` read returned false. Historical token code, holder tracker, registry count and a10,000-block Transfer window also answered. These checks show that selected archive reads are available; they do not prove sustained full-workload reliability. They do not establish the root cause of the intermittent-32603 response, such as quota, backend load or provider routing.

The repository's retired public fallback (`arc-mainnet-rpc.baracat.meme`) returned HTTP403 and no chain ID from this environment. This is an observed access failure here, not proof that the endpoint is universally down or that its historical502 failure has the same cause today. It could not be qualified as a usable alternative.

An initial qualification fixture expected202registry entries, copied from an older snapshot. The same-block canonical reference at20729786 actually has207entries. The fixture was corrected to use its same-block reference; all eight final checks passed. The initial mismatch is retained as a fixture error, not attributed to the provider. The older202-entry snapshot is used explicitly and conservatively in the request lower bound below.

## Why a longer cold run alone cannot close the release gate

The previous202-entry Portal6 registry at20714531 has202distinct tokens and202distinct splitters. The current reader must perform at least these distinct calls for valid fee observations:

| Required category | Calls |
|---|---:|
| Token symbol, tracker and reward mode |606|
| Splitter's own tracker |202|
| Splitter rangeBound and both pendingPrincipal getters |606|
| Launch registry records |202|
| Four-launch address-array pages |51|
| **Minimum** |**1,667**|

At200ms between requests, the ideal pacing floor is `(1667-1)*200ms = 333.2seconds`. This excludes other Portals, quote metadata/pricing, collection and splitter simulations, gas estimates, holder state/history, creator routes/claims, conversions, canonical checks, latency, retries and other workers. Consequently, this reader cannot meet the five-minute full reevaluation target under the current pacing even after history catch-up is complete.

This is a new bound that includes mandatory splitter checks. Its numerical match with the earlier general-report333.2-second bound is coincidental: it does **not** restore the report-only token quantities or hook bond reads removed by the fee-only optimization. The intermediate171.6/212-second figures covered fewer required categories, not total planning.

The archived lower-bound script executes the actual token metadata, splitter-tracker and splitter-planning functions with synthetic minimal answers, counting distinct request payloads. It adds the mandatory registry record/page call sites from the reader source, asserts no duplicate-counting, and binds the source and registry input hashes. This is a source-derived lower bound, not a live timing or financial simulation. No claim is made that the whole current population consists of only202tokens.

## Concrete gate

A release-capacity claim requires a reliable archive RPC and an approved aggregate request budget that can support the complete workload, followed by measurement. The selected read probes are not that qualification. Merely increasing the public endpoint's configured request rate is not evidence that it supports the load; the repository already records public-rate failures, and this pass observed intermittent failures at the existing setting.

Further architecture work to reduce logical reads remains a possible alternative if adequate provider capacity is unavailable. It would need its own trust, caller-context and compatibility proof. No batching, stale economics, weakened checks, larger unapproved public request budget or skipped launch is being used to manufacture a passing result.

The local release work is paused at this capacity/validation gate. Passing111service/127keeper tests from the unchanged `61aa60e` implementation remain the latest code evidence; no redundant suite rerun is claimed for this documentation/measurement pass.

## What Potato needs to provide or configure

1. Configure an operator-approved read endpoint for **Arc mainnet5042**, with historical `eth_call`, `eth_getCode`, `eth_getLogs`, canonical block reads and faithful `eth_estimateGas`/native-USDC behavior. Endpoint credentials belong in the environment/host configuration.
2. State its allowed requests/second, burst/concurrency limits, archive/log limits and how that budget is shared across discovery, planning, backfill, sender and monitoring. A budget calculated from this partial1,667-call minimum alone is insufficient.
3. Confirm production finality/settings and observed peak launch/job/holder/route population. These remain non-secret handoff inputs; no production signer is needed for the read-only validation.
4. In an isolated rehearsal environment, finish discovery/metadata hydration and historical catch-up with sends paused, then run completed warm planner cycles. Only after that measure the complete service at the observed peak and2xthat peak, including the PRD latency targets and hosted recovery/canary checks.

A working alternate endpoint must match the known canonical snapshot20729786/hash`0x68162f95d349b9a28624859437935f5dde0ffba545bffa6a4d45b6352f49ee1d`. The exact safe read payloads used in qualification are included in the archived JSON. The registry at that snapshot has207entries; do not use the older202count as its expected answer.

With the approved endpoint already configured in `ARC_RPC_URL`, the repository's read-only benchmark commands are available from its root:

```sh
node contracts-ark/tools/keeper/service/discovery-benchmark.mjs /tmp/argus-qualified-discovery.json 20729786
```

After that command succeeds and the input report has a verified canonical result:

```sh
FEE_BENCH_HISTORY=/tmp/argus-qualified-history.json FEE_BENCH_FULL_MS=600000 node contracts-ark/tools/keeper/service/planning-benchmark.mjs full /tmp/argus-qualified-planning.json /tmp/argus-qualified-discovery.json 20729786
```

These commands have no signer or transaction path. A nonzero exit, timeout or incomplete history is a failed/incomplete qualification, not approval to activate the service. The full history worker/rehearsal configuration and monitoring requirements remain in `OPERATIONS.md`. Approved provider pacing can be set through the existing `FEE_RPC_MIN_INTERVAL_MS`; its default remains200ms until a supported budget is known. The initial empty-history benchmark is not a warm-cycle performance test.

## Evidence

`RPC_CAPACITY_MANIFEST.json` binds current source/docs and the local evidence under `outputs/ARGUS_FEE_RELIABILITY_2026-09-13/rpc-capacity-gate/` in the Agent Mac workspace. It includes the full diagnostic result/log, final and initial-mismatch qualification results, fallback availability result, request-count proof and its registry input. No external message or PR was sent.
