# Release A history bootstrap and catch-up audit

Local follow-up to `f1be1e1c69029e6e7ce88a539320bf97f32baa20`. No push, deployment, production database, public transaction or whitelist change. Production contracts and fee economics are unchanged.

## Recovery gap fixed

The history worker previously selected only existing history checkpoints. A token could have registered launch/tracker metadata while its first archive read failed before saving any checkpoint. That token remained invisible to the independent history worker until the main planner retried it. This undermined the worker's intended recovery role.

The worker now selects the union of registered existing histories and registered tokens whose stored metadata names a nonzero holder tracker. A token without a checkpoint starts with empty scan state and the existing canonical birth search. The worker does not import candidate lists from launch metadata. Failed first attempts use the same durable attempt ledger as resumed scans and rotate past other tokens; restart does not forget their attempt ordering.

Selection deduplicates token addresses across registrations, excludes other chains and launch records newer than the worker snapshot, and preserves the eight-token/default40,000-block turn limits. A corrupt existing checkpoint is not treated as a first scan: it remains unavailable and unchanged. Canonical history restoration/checkpoint guards are unchanged. There is still no job-enqueue, signing or broadcast path. Recorded tracker metadata only selects a read-only historical scan; it does not authorize payment. The planner retains fresh owed-balance, identity, pricing, economic and send-time checks.

`bootstrapAttempts` reports attempted starts or canonical-prefix restarts in the selected batch. Registry-only launches with no tracker observation still await planner metadata; this patch does not independently hydrate all token contracts. Batch completion is not proof that all histories or the whole registry are caught up.

## Local audit

- Real PostgreSQL tests reproduce a failed first scan with no saved checkpoint, then verify rotation to a second token and recovery by a new worker instance.
- Tests cover duplicate registration, zero-tracker, other-chain and future-block exclusions; cached candidate hints are ignored; zero transaction jobs are created.
- A separate corruption test ensures a JSON-null existing checkpoint cannot silently become a new bootstrap scan.
- Existing stale-writer, canonical-reorg, history-gap, monitoring, singleton-role and payment-path regressions remain in the full suite.
- Final service suite: **111 passed, 0 failed, 0 skipped**, including actual local PostgreSQL/Anvil fixtures. The five new tests are included in111. The final legacy keeper rerun passed127tests with zero failures/skips.

## Remaining catch-up and throughput boundary

The previous saved state contains30history records, including ten holder histories roughly a million blocks behind the planned snapshot. A resumed planning run with those prefixes is still a cold catch-up workload, not a fully warm service benchmark. The new full-reader probe uses the fee-only optimization, the same canonical snapshot20729786 and the default200ms public pacing, with a five-minute measurement deadline. It has no Store/signer/send path and saves successful scan prefixes for later progress.

A complete planning traversal, a genuinely caught-up historical baseline and a shared-role production-peak/2xpeak measurement are still required. These cannot be inferred from selected launch evaluations, successful read-only backfill turns or passing fixture tests. No timeout or unavailable archive read is reclassified as successful completion. Potato's production provider budget, actual peak inventory and hosted rehearsal/canary remain release inputs; Release B stays design-only.


## Failure diagnostics remediation

The full-planner probe exposed an observability gap: discovery wrapped its failure in a generic message and discarded the underlying cause. The observed failure cannot retrospectively be attributed to a specific RPC code. The wrapper now preserves its cause, and worker monitoring plus the benchmark extract only an allowlisted failure kind, numeric RPC code and retry-exhausted flag. Cause traversal is bounded and cycle-safe. Messages, stacks, URLs and RPC error data are not exported by this classifier. Existing worker failure states and completion-cursor rules are unchanged.

Tests execute the actual observed keeper with a failed RPC and prove the cause survives with no completion callback. Additional tests cover nested/cyclic/deep causes and both monitoring failure paths, using credential-bearing error text to prove it is absent from persisted details. The first monitoring fixture omitted its required credential-free endpoint alias and failed before writing any state; the fixture was corrected without weakening the production alias check, then focused tests and the full suite were rerun.

## Bounded full-planner result

At the historical snapshot20729786, the probe failed after292.046seconds (before its300-second deadline), with252RPC attempts, four launches evaluated and14action assessments. First evaluation took50.104seconds. Discovery never completed; the result was `Discovery unavailable; no completion cursor advanced`, and the command exited nonzero. The zero `discoveredLaunches` field is the unfilled final-discovery counter, not a claim that no launches exist or that the four evaluations disappeared. One existing holder history advanced40,000blocks; the saved set remained30records.

The recorded reader hashes remained unchanged during this probe. This measurement preceded the diagnostic-only cause-preservation change, so it has no root RPC code; do not invent one. The subsequent live worker check verified this planner snapshot's canonical hash against Arc. The result is failed/incomplete full-cycle evidence, not a warm-cycle throughput pass or a controlled before/after speed comparison.

## Live first-checkpoint and restart result

Real public token metadata from the prior canonical fee-scope comparison seeded one registered holder token in an empty isolated database. No history checkpoint or candidate list was seeded. The worker then read real public code/log history.

| Worker instance | Duration | RPC requests | Bootstrap attempts | History cursor after pass | Result |
|---|---:|---:|---:|---:|---|
| First |63.389s|49|1|20,298,487|incomplete, no unavailable reads|
| New instance |20.235s|15|0|20,338,487|incomplete, no unavailable reads|

Both passes saved canonical checkpoints; the second resumed and advanced40,000blocks. Zero transaction jobs were created. All worker source hashes were unchanged throughout, checkpoint anchors were rechecked, and the prior planner anchor remained canonical. These are real history reads and database writes, not injected scan results. The history remains incomplete; no claim is made that the whole token population is caught up or that future owed balances are payable.

Evidence: `HISTORY_BOOTSTRAP_MANIFEST.json`, with local files under `outputs/ARGUS_FEE_RELIABILITY_2026-09-13/history-bootstrap/` in the Agent Mac workspace. Intermediate fixture failures are retained separately from passing final suites.
