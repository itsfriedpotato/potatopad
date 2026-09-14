# Release A: RPC cost reduction and completion scope

M authorized cost-reduction work within A before publication. This is the first implementation pass, not a completed cost optimization campaign or a production capacity claim. Nothing was pushed or deployed.

**Current follow-up:** see `POTATO_RPC_REHEARSAL.md`. Fee-only planning now also omits launch-token symbols, saving one request per launch per cycle without assuming any metadata is immutable. The measured 202-token Portal's mandatory distinct-call floor is now 1,465 requests / 292.8 seconds at 200ms, excluding the other required work. The earlier 1,667-call bound below is historical. General reports still read symbols. Quote/payout units, tracker agreement and economic decisions remain fresh. A completed live workload is still blocked on the tested provider.

## Implemented and existing savings

The fixed-block transport now reuses identical successful historical reads at explicit heights at or before the planning snapshot. Previously, earlier price checkpoints bypassed its cache. Fixed-block balance reads now participate too. The key includes the entire method and parameter payload, including caller, calldata and height. The cache remains bounded to 4,096 entries and local to one transport instance. A new run reads again. Errors and unavailable results are evicted; in-flight identical reads share a promise.

Canonical block headers, receipts, gas estimates, log queries, transaction sends, moving block tags and heights after the snapshot bypass this cache. Existing canonical validation and pre-send revalidation remain required. This does not assume that mutable balances or prices stay constant between runs.

A controlled ten-consumer/three-price-checkpoint test performs 30 logical reads with three provider reads, preserving each checkpoint and caller distinction. That 90% reduction applies only to the duplicate-read fixture. It is not an estimate of whole-service savings. The earlier 1,667 distinct-call lower bound is unchanged by this optimization.

Validation: 113 service tests passed with zero failures/skips against disposable local PostgreSQL and Anvil; 127 legacy keeper tests passed with zero failures/skips. The focused discovery/cache suite passed 8 tests (included in the service count). Diff whitespace validation passed. The temporary database server was stopped after testing. No live provider benchmark was run for this patch. Source and evidence hashes are recorded in RPC_COST_REDUCTION_MANIFEST.json.

Already present before this pass: incremental registry-only discovery with canonical cursor checks; resumable durable holder/collection history; targeted queued-action revalidation; omission of general-report-only token fields; bounded streaming planning; same-snapshot duplicate-read caching. Full eligibility planning still refreshes the registry and economic observations.

## Remaining optimization candidates

Review outcome for this A handoff: keep the measured same-run reuse, incremental discovery, resumable history and omission of display/report-only reads. Do not enable generic cross-cycle or cross-process economic caches on ABI recognition alone. The following are future architecture options, not implemented promises or grounds for bypassing the current RPC gate. The existing reader has ABI/provenance checks, but does not yet have an authenticated runtime/initialization catalog proving every cached field write-once across every supported deployment. Avoid adding that trust surface before a complete profile identifies the benefit.

1. Profile a completed warm cycle by method and source, including concurrent worker traffic. Separate startup history from recurring evaluation, requests from compute-unit charges, and logical calls from actual provider attempts.
2. Consider metadata reuse across cycles only for authenticated contract implementations with proved write-once fields, verified initialization and canonical provenance. An ABI shape or a familiar getter name alone is not an immutability proof. Unknown/new implementations must retain fresh reads. The current token and splitter tracker consistency check must remain intact.
3. Consider sharing reads across processes only with endpoint/chain/block-hash identity, bounded lifetime, full caller context and reliable invalidation. Workers often use different snapshots; adding a shared database cache without measuring duplicate same-block traffic may add complexity without meaningful savings.
4. Event-driven prioritization is a larger scheduling change. Missing logs, actions becoming eligible merely through time/price changes, inactivity and recovery must not bypass periodic full reconciliation or the five-minute evaluation requirement. It is not implemented by this patch.

These candidates are not claimed delivered. They can reduce cost further, but the full-workload measurement remains gated on a reliable approved archive endpoint/budget and caught-up history. No higher public request rate was enabled.

## Release A in plain English

A makes fee processing for existing launches dependable and observable. It remembers pending work across restarts, schedules processing fairly, prevents competing workers from spending the same wallet nonce, reconciles uncertain sends, and distinguishes pending processing from funds already available to claim. Creators can claim credited funds without triggering fee-processing sales. Operators can see failures, pause the service and recover it. A does not alter existing immutable contract permissions or economics.

Before A is release-complete: finish full discovery/history catch-up and warm-cycle/peak throughput validation; review the final code against the deployed/current branch; verify production settings and private hosting, backups, alerting and sender ownership; rehearse crash/failover and representative native-Arc/wallet modes; complete the monitored 24-hour canary. Original historical incident settings and external indexer adoption remain explicitly tracked where applicable. See RELEASE_A_REVIEW_PACKAGE.md for the owner checklist.

## Release B boundary

B is a distinct contract revision for new launches: claims and provably no-swap operations stay separate from authorized market-moving processing. Legacy launches remain unchanged. Design preparation exists in RELEASE_B_DESIGN.md. The agreed sequence remains A completion/review, then B implementation after the accounting/availability design is accepted. B still needs acceptance of its proposed queued-funds outage policy and the independent price-guard source/parameters. It requires its own conservation, permission, callback and fork audit; passing A tests does not approve B.
