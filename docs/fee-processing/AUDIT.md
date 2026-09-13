# Fee-processing foundation audit — 2026-09-13

Scope: local commit `78bbf7b` and the corrective changes in this commit, based on the PRD's `33fa3a0` baseline. This is an internal review of the Release A service/UI foundation and the Release B design boundary. It does not re-audit admission PR64, certify the existing contracts, or treat Release B's proposed contracts as implemented. No push, deployment, production key, or live transaction was used.

## Findings corrected

| ID | Severity | Finding and correction | Evidence |
|---|---|---|---|
| FEE-A01 | High | `/control?audit=1` selected the status credential because authorization compared the raw URL, while routing used its pathname. Both now use the same parsed pathname. | Regression reproduced HTTP 200 with the status secret before the fix; now 401. Actual private API test also confirms authorized controls still work. |
| FEE-A02 | Medium | A cold replan/signing cycle could outlive its 60-second lease; the unfenced plan write could also overwrite evidence owned by a replacement worker. Renew during work and immediately before prepare; write the fresh plan atomically under the current lease/generation. | Real-DB renewal, expired/replaced worker, preserved fresh plan, prepared-byte restart and acknowledgment-loss tests. |
| FEE-A03 | Medium | Pause could return between the old pause check and broadcast. Dispatch now holds the control row's shared lock through submission, so pause waits for an already authorized submission and prevents subsequent ones. | Concurrent dispatch/pause test; paused dispatch does not invoke the sender. Already-broadcast transactions can still mine; pause cannot undo them. |
| FEE-A04 | Medium | Receipt decoders recognized accounting topics without checking their emitter. Token callbacks could emit lookalike events and distort progress/carry decisions. Filter receipt evidence to authenticated accounting contracts; retain the original receipt and persist decoded carry. | Spoofed `Distributed` passes the old decoder but is rejected by the service filter; authentic emitter remains accepted. This test does not claim a live exploit or funds stolen. |
| FEE-A05 | Medium | A recovery/severity change during alert delivery could be marked delivered even though that transition was never sent. Add revision-checked acknowledgments and serialize refresh snapshots. Include eligible deferred retries in wait alerts. | Recovery occurring inside the delivery callback is delivered on the next pass; failed delivery remains pending. Delivery remains at least once, not exactly once. |
| FEE-A06 | Medium | Conversion read failures were recorded as deferred and could leave a launch newly marked healthy. Defer the successful-read timestamp until route planning finishes; unknown conversion reads remain unknown. | Failed conversion with an otherwise successful collection read does not set the successful evaluation timestamp and records an unknown decision. |
| FEE-A07 | Medium | During bounded event catch-up, registry cache data came from a newer head than the validated event cursor. Bind the cache to its own block/hash and discard it on mismatch. Serialize same-role passes and reject older metadata writes. | Reorg at the registry anchor while the older event cursor remains canonical clears cached nonce state. Older discovery cannot replace newer metadata. |
| FEE-A08 | Medium | A fresh conversion could change routes while retaining a stale route reservation. Revalidate and reserve its actual fresh route under the scheduler lock at preparation. | Attempt to switch onto another leased route fails before an attempt is persisted. |
| FEE-A09 | Medium | Web request limits were checked after buffering the body; admin forms were unbounded. Bound streamed bytes before parsing, including chunked requests. | Overflow cancels the stream in both apps; ordinary request parsing passes. Admin controls accept the form encoding emitted by the page. |
| FEE-A10 | Low | Processing status was fetched once and could remain apparently fresh indefinitely. Poll without overlapping requests, timeout/abort requests, clear unavailable state, and ignore responses after token change/unmount. | TypeScript/production builds pass; browser interaction/fake-clock UI verification remains part of the integration pass. |

## Follow-on implementation completed during this pass

- Processing requests and post-receipt due timestamps now wake the planner's idle interval (checked every five seconds). They do not interrupt an active pass, bypass economic criteria, or jump a job's retry deadline. Real-DB tests show a request changes the due query from false to true only for its chain.
- Fresh pre-send revalidation records its block/hash, decision, observations and run outcome, including a refused action. These decisions can now be inspected alongside periodic planner evidence.
- Planner/discovery failures after run creation close the run as failed instead of leaving it running. Gas ceilings are included in the allowlisted settings record. Failure before a confirmed snapshot remains a worker-log/monitoring concern.

## Validation

- Service: **30 passed, 0 failed, 0 skipped**, including real local Postgres and isolated Anvil signing/recovery tests.
- Existing keeper: **127 passed, 0 failed**.
- Web: **1,626 passed, 22 skipped, 0 failed**.
- Admin: **50 passed, 0 failed**.
- Web and admin production webpack builds, including TypeScript checks: passed.
- No Solidity changes. Earlier exact-baseline compilation evidence remains applicable; no new Solidity security coverage is claimed.
- `git diff --check`: clean for this worktree. Generated tracked admin build outputs restored; dependency symlinks excluded from commits.

Red/green logs and build outputs are retained in the local `outputs/ARGUS_FEE_RELIABILITY_2026-09-13` evidence folder. Tests overlap with existing suites; counts are not a count of unique economic invariants.

## Remaining gates and limits

The reproduced authorization defect and the listed service defects are corrected. This is a stronger local development baseline, **not completed Release A or production approval**.

1. Combined existing-launch planner → queue → actual contract execution → receipt/finality rehearsal remains outstanding across supported quote/reward/version combinations. Component tests and Anvil signing tests do not establish this end to end.
2. Cold registry replanning still needs capacity measurements and optimization against representative workloads. A five-second idle wakeup is not a five-second processing SLA. Event polling is bounded catch-up, not an immutable event archive.
3. Operator search/backlog/carry-throughput/export UX and separately attributed historical claims remain build work. Full creator/admin browser flows remain integration work.
4. Worker heartbeat/early-RPC failure visibility, effective default/seed configuration provenance, migration upgrade/rollback rehearsal, pending-transaction backup restore and actual standby key fencing need further operational validation. Local tests do not prove failover safety across a database/network partition.
5. Potato supplies production inventory, endpoints/finality policy, peak workload, hosting/storage/backup ownership and notification wiring at handoff. Then execute measured peak-load tests, representative 24-hour canary and independent review.
6. Release B remains a proposed design. The new family, independent price guard, accounting/authorization invariants and factory registration are not built. The PRD's economics/availability review still applies; no payout-policy choice or oracle parameter has been silently approved.

No remaining item above is represented as a passing test or a completed deployment check. No existing launch permissions changed.

## A completion pass

Additional fixes and final local evidence are recorded in RELEASE_A_HANDOFF.md. This includes a browser-discovered public/internal origin mismatch, lost reevaluation hints during older passes, worker build/heartbeat accuracy, precise confirmed withdrawal history and capacity truncation visibility. The broad contract pins failed under symlink-derived absolute remappings and passed unchanged with ordinary dependencies. No old contract source or expected pin was changed. These are internal development checks; a complete Release A audit remains the next gate before publishing.
