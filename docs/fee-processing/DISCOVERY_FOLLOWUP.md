# Release A discovery follow-up — 2026-09-13

Current status and remaining gates: [RELEASE_A_REVIEW_PACKAGE.md](RELEASE_A_REVIEW_PACKAGE.md). The dated results below remain historical evidence.

Scope: local follow-up to0d86b85. No push, deployment, production database, signing key or live transaction. Public RPC requests and local EVM replay are read-only with respect to Arc.

## Root cause and changes

The previous independent discovery worker called the keeper's full processing-state reader for every launch, including existing launches. Portal6 had200 launches at the initial count read; the later pinned optimized benchmark observed202. The population changed, so the interrupted baseline and final run are not presented as an exact paired speed comparison. A baseline full-state scan was stopped after more than570seconds/1,050 calls without finishing its registry enumeration. This is a lower bound, not a completed baseline measurement or a paired same-block speed ratio.

Independent discovery now uses a registry-only mode of the same authenticated readers. It verifies the Portal family, ABI width, bounds and revision; fetches token addresses in bounded ABI-checked array pages; and reads each new launch's registry record. It does not read reward balances, hook status or conversion eligibility. Those detailed reads remain the planner's responsibility before scheduling and in the fresh pre-send recheck. Registry metadata is explicitly tagged and cannot overwrite richer planner metadata.

After a successful pass, an anchored per-Portal index skips already discovered launches. The event and registry anchors remain checked against canonical block hashes; a changed anchor discards caches. A shrinking token count resets enumeration. Failed pages/read gaps remain problems and are retried. Older persisted state without launch indexes simply performs a cold scan. No schema migration or seed inventory change is required.

Fixed-height keeper/discovery RPC instances deduplicate identical state reads in a bounded4,096-entry cache. The cache does not persist between instances and cannot be enabled against latest. It never caches block hashes, receipts, gas estimates, sends or transport failures. Per-launch readers run in groups of four with the existing RPC pacer retained; outstanding readers settle before a failed group exits.

A separate recovery defect was corrected: a deployer walk previously persisted the latest nonce even when an earlier nonce could not be probed. Both keeper and service now persist the earliest unresolved nonce as the next start. Discovered Portals and the safe next nonce remain committed together.

## Validation and limits

Local service tests73 passed/0failed/0skipped; legacy keeper127 passed. Regressions cover exact pinned-cache keys, no cross-instance/live-state reuse, retries after failures, bounded memory/concurrency, draining failed work, append/shrink cursors, strict registry-page shape, registry-only call scope, protected rich metadata and durable unresolved nonce recovery. An added metadata test initially reused another launch's unique identity; the existing database constraint correctly rejected the fixture, which was changed to a distinct token without weakening the constraint.

The final service container builds and its runtime imports pass with networking disabled. No production contract or frontend source changed in this follow-up, so their prior relevant evidence is retained rather than presented as a new run.

The read-only benchmark command is:

```sh
ARC_RPC_URL=<operator-selected-public-or-private-read-endpoint> node contracts-ark/tools/keeper/service/discovery-benchmark.mjs /tmp/discovery.json
```

It performs cold and warm passes at one explicit block, validates its canonical hash, and records source/seed hashes, commit/dirty state, calls, page times, cache hits, failures and complete discovery results. A warm pass means no new launches at that same block; append detection is separately regression-tested. It is not a2x production-peak benchmark or proof of the end-to-end latency target after polling and provider contention.

Production inventory, approved finality, shared RPC budgets, measured peak workload, hosted failover/notification/backup checks and the representative24-hour canary remain operator handoff gates. A successful historical replay cannot recover missing original keeper settings or certify broader indexer integration.

## Completed cold benchmark

The optimized cold pass completed in309,591ms with895 RPC requests,24 cache hits,10 authenticated Portals and228 launch records; no discovery problems were reported. The last populated Portal page was available at146,839ms, and all seeded pages by154,764ms. Deployer reconciliation then completed the exhaustive cold scan. Initial synchronization must therefore finish before rollout; this measurement is not a claim that an empty deployment already meets the two-minute discovery target.

The same-block warm pass completed in67,265ms with105 RPC requests and no new launch rows or unresolved discovery problems. The cold/warm reads used block20714531. The transport recorded18 retryable RPC errors in the cold pass and1 in the warm pass (its counter is named rateLimited but also includes other non-EVM RPC errors); both recovered, with zero transport failures. Public-provider reliability therefore remains a rollout consideration.

The discovery role now defaults to a30-second pause after each pass, while explicit `pollSeconds` values retain precedence. Other worker defaults are unchanged. The observed warm work plus that pause is approximately97seconds before accounting for fresh launches, database overhead and contention; this is a sizing observation, not a measured end-to-end percentile at production load. Run the startup scan while sends remain paused and retain its Postgres cursor for ordinary restarts.

## Historical replay: stronger evidence, explicit boundary

The alternate repository RPC still returned HTTP502. A raw `cast run` replay returned an outer success but its internal swap reverted at Arc's native-USDC precompile0x1800…0000 with OpcodeNotFound. Standard Foundry cannot execute that node-level implementation. Its raw trace is therefore rejected as a faithful reconstruction; process exit0 was not accepted as evidence of a successful swap.

A separate fork regression uses the existing `ArcPrecompiles` emulation at the exact preceding block, then applies the incident block/time/gas-price environment and original sender/input. The incident is transaction0, so no earlier transactions in that block are omitted. **All ten contract-generated logs match the actual receipt byte-for-byte**, including Swap, splitter-funded Transfer, Netted and the payout/accrual records. The initial13-log expectation failed because the shim does not emit the three node-generated native Transfer logs at0xffff…fffe. Those three actual-receipt logs were separately verified as exact mirrors of adjacent USDC transfers, scaled by1e12; they are explicitly excluded from the emulated contract-log comparison, not fabricated in the shim.

The new `test/fork/Index10ReceiptReplay.t.sol` pins those ten full event hashes and the source receipt SHA256. It proves the contract-level flow for this incident under documented chain emulation. It does not prove native gas, node-level sanctions, precompile rollback semantics, arbitrary historical transactions or the original keeper's settings. A native-client trace and broader external indexer integration remain unavailable locally. No production contract was modified.

The final shadow/test campaign initially shared a database despite separate schemas and hit the existing database-wide discovery lock. The final suite was moved to a separate disposable database; locking was not weakened. Test and shadow databases must be distinct when campaigns overlap.

## Final database-backed check

The captured live cold result was persisted through the actual Discovery service into an isolated Postgres schema:228 launches, complete run and durable anchored cursors. An actual live warm service pass against the same block then completed in69,100ms with no unresolved problems and zero processing jobs created. This is the discovery role only; it does not sign or make eligibility decisions.

An earlier warm service measurement took92,280ms. Inspection showed extra canonical-hash reads for empty or already-persisted pages. Those redundant reads were removed; hash verification still occurs before every actual metadata write and before completion/cursor persistence. The final73-test service campaign is green. The standalone cold/warm RPC benchmark predates only this database-wrapper optimization and the polling-default change; its recorded source hashes remain authoritative.
