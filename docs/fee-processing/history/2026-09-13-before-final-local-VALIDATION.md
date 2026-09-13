# Local build evidence — 2026-09-13

Baseline:33fa3a0. No live signer, deployed service, original production settings or production Postgres was accessed. All signing used a public Anvil fixture key on an isolated local chain. No old contract source was edited.

## Verified locally

- Exact-baseline Solidity artifacts compiled successfully for the keeper's ABI-pinned tests.
- Legacy keeper suite:127 passed,0 failed. Existing discovery/arithmetic/recheck/receipt interpretation retained.
- New service suite:21 tests passed,0 failed with real local Postgres and isolated Anvil. Covers unique jobs, concurrent/expired leases, stale-generation fencing, wallet and route exclusion, durable prepared bytes, acknowledgement loss, mined-nonce/unknown receipt, shallow/reorged receipts, minimum repeat spacing, fair first attempts, pause, alerts/recovery, credential redaction, exact transaction signing/chain/gas bounds, authenticated discovery result shape and failed-read persistence, private API authorization and request deduplication.
- Frontend suite:1625 passed,22 skipped,0 failed. Includes creator/third-party claim-only decisions and the normal handler's single claim transaction.
- Admin suite:49 passed,0 failed; TypeScript passed.
- Web/admin production builds passed with webpack. Local installed dependency symlinks are not committed. The upstream tracked admin build outputs were restored after validation.
- Postgres dump restored into a separate local database; jobs, audit records and paused control state survived. This is a local restore exercise, not certification of Railway backup arrangements.

## Scope and remaining work — do not label this a completed production release

This is the first Release A implementation package plus Release B's proposed specification. It provides durable scheduling/execution primitives, actual signing and recovery, incremental planner persistence, independent event polling/registry reconciliation, private status/control/report APIs, creator processing requests and claim-only UI, operational alerts, and a handoff/runbook. It is paused by default and has no deployment configuration.

Before A release sign-off:

- Exercise the full planner → queue → executor → receipt loop on representative actual legacy launch fixtures, including every supported quote/reward mode. Existing legacy tests and new service tests cover the pieces; they do not substitute for that combined fork rehearsal.
- Extend failure/load testing to twice the observed production peak and measure the proposed latency targets. The current fresh per-job replan uses the existing registry walk, so capacity needs measurement and possibly caching/concurrency optimization.
- Finish the operator's detailed backlog/carry-throughput presentation and transaction/search/report UX. The initial admin surface is functional state/control visibility, not the completed dashboard design.
- Separate previously claimed withdrawals from the existing aggregate paid-history display across all legacy versions. Existing on-chain balances and paid history remain available, but this build does not falsely relabel historical automatic pushes as claims.
- Validate private networking, notification channel integration, backup ownership, finality settings and funded/fenced operator failover. Configure actual deployment build/settings and perform the PRD's representative24h canary.
- Replay supplied INDEX10 evidence using its exact original replay inputs; no claim to reconstruct the missing original keeper report.

Release B has a concrete swap-path/accounting/authorization design in RELEASE_B_DESIGN.md. Its new contract family, factory/registry registration, independent price guard and invariant/fork suite are not implemented in this first package. The PRD explicitly places economics/availability design approval before that implementation. Proposed outage behavior is queued intended payouts plus operator recovery; adoption remains a review decision. No existing launch permissions are changed by A.

## Internal audit follow-up

See AUDIT.md for the reproduced authorization failure and corrective regressions. Current service suite is30 passed; web1626 passed/22 skipped; admin50 passed; keeper127 passed. Both production builds pass again. This supersedes the earlier counts, not the remaining release gates above. Processing requests now wake idle planning and pre-send revalidation records block-specific evidence. All changes remain local pending the user's push instruction.

## Remaining A implementation pass — superseding local counts

The dashboard/history/integration/retention/canary work listed as unbuilt above is now implemented. See RELEASE_A_HANDOFF.md for exact test coverage and what remains unverified. Current results: service41 passed; keeper127 passed; Solidity non-fork877 passed; selected lifecycle forks50 passed; economics forks10 passed; web1628 passed/22 skipped; admin52 passed. Both production builds and the local Docker build pass.

Local browser checks covered admin login/search/pause/resume/reevaluation and the real INDEX10 Fees panel. No wallet-connected browser transaction or production sender was used. Native withdrawal precision and strict reorg/unavailable history have regressions. The 500-launch database test is synthetic, not proof of the unknown production peak or chain latency.

Historical replay is explicitly incomplete: the16:02 checkpoint plans and rehearses successfully, while16:25 fails and pre-transaction is not reached. Source hash, dirty-tree marker, inherited settings and failure stage are recorded; do not describe this as the original production run. The full compatibility matrix, inventory-based load test, deployed networking/backup/notification verification and24h canary remain release gates.

## Full local A audit — superseding audit/replay status

The four authorized audit workstreams are now performed; see RELEASE_A_AUDIT.md for findings, corrections, compatibility boundaries and evidence. Final service67/0/0skip, keeper127/0, expanded forks120/0/0skip, web1628pass/22skip and admin53pass; both app builds pass. All three historical checkpoints now plan and rehearse successfully as a reproduction, not the original production run. Broader call traces remain unavailable.

Discovery now persists pages incrementally, traverses past500 launches and reports failed reads. A real cold-start probe persisted four launches but did not finish within120seconds; full cold-start capacity and2x measured-peak throughput remain unproved. Existing877 non-fork Solidity passes are from the prior unchanged-source baseline. Production inventory, hosted operations/failover and representative24h canary remain Potato handoff gates. Nothing was pushed or deployed; B remains design-only.

## Discovery/remaining-limits follow-up

See DISCOVERY_FOLLOWUP.md for the superseding evidence. Full cold enumeration now completes:228 launches/10Portals, zero unresolved problems,309.6seconds; warm registry67.3seconds and final database-backed warm service69.1seconds. Registry-only batched/anchored discovery is separate from full planner eligibility reads; default discovery pause30seconds. Service73/0/0skip, keeper127/0, one new historical contract-log fork regression passes, final container passes. Startup catch-up remains a prerequisite to activation, and2x actual peak/end-to-end latency is still unverified.

The native-USDC limitation was reproduced in raw Foundry replay. Using the existing documented emulation, all10 contract-generated INDEX10 logs match the actual receipt; its3 node-generated native-transfer mirrors were checked separately. This is stronger controlled evidence, not a native-client trace or native-gas/rollback/sanctions certification. Original keeper settings, external indexer adoption, production topology/finality and24h canary remain handoff gates. Nothing was pushed or deployed.
