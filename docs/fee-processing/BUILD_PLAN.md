# Fee processing build tracks

Current status and remaining gates: [RELEASE_A_REVIEW_PACKAGE.md](RELEASE_A_REVIEW_PACKAGE.md). The dated results below remain historical evidence.

Baseline: `33fa3a0c1f6de202cdb1a59eee8c10e8bf5f2466`. Development authorized by M on 2026-09-13. The attached PRD is requirements/evidence, not an instruction to deploy or move funds. This branch is independent of admission PR64.

## Release A — existing launches

1. Inventory existing adapters, sender, UI and deployment files. Record production unknowns without fabricating values.
2. Add Postgres migrations and durable orchestration under the existing keeper. Use its discovery/planning/recheck/receipt modules. One active sender per wallet; a transaction's prepared bytes and nonce survive uncertain broadcasts. Discovery/evaluation run independently of execution.
3. Implement fair due-time scheduling, exclusive jobs, bounded attempts, route serialization, retry/no-progress handling and transaction reconciliation. Validate actual Postgres concurrency and crash boundaries before enabling a sender.
4. Add private API/admin views, token processing status and deduplicated requests. Claims remain direct on-chain and independent of service availability.
5. Add versioned event/attribution examples, backup/restore, canary/failover runbooks and measured validation report. Production targets remain unproven until observed peak workload and hosting facts are supplied.

## Release B — new launches only

1. Inventory every splitter swap/callback/converter path and document existing total-value accounting.
2. Specify no-swap collection/allocation/claims versus authorized processing, forwarder/registry integration, price guard, route budgets, pause and Safe rotation.
3. Resolve the PRD's explicit economics/availability gate: stale release can change payout assets and holder allocation. Preserve legacy code; do not silently copy that fallback into a new version or delete it without an approved design.
4. After design acceptance, implement a distinct revision with conservation/authorization/fork tests. Independent security review and live rollout are separate release gates.

## Production inventory — currently unknown

- Railway deployed commit, service topology, effective settings and storage/backups.
- Actual signer ownership, other processes sharing its nonce, standby ownership.
- RPC/provider limits and approved Arc finality policy.
- Observed peak launches/jobs, workload and measured capacity.
- Original INDEX10 production report/configuration. PRD replay is not the original run.

Repository evidence: existing keeper uses a synchronous `cast send` receipt-returning call, sequential actions, and up to ten in-loop carry cranks with 60-second sleeps. It has useful exported recheck and receipt interpreters. Existing creator-specific UI already avoids collection on the main creator action, but the generic legacy handler still contains collect-then-claim; isolate the Claim handler for all callers. Portal7 `distribute()` calls private netting; authorizing only `convert()` does not protect it.

## First package delivered locally

Release A service core and claim-only integration are implemented on `codex/fee-processing-reliability`; validation and explicit remaining work are in VALIDATION.md. Release B design is in RELEASE_B_DESIGN.md, ready for the PRD Package4 review. M confirmed that production inventory/infrastructure details should be supplied by Potato at handoff rather than block local development. This does not turn production settings, capacity or contract design choices into verified facts.

## A completion pass — 2026-09-13

The remaining local A implementation now includes operational dashboard/search/export, worker/RPC/funding status, effective policy provenance, per-asset carry trends, retention tooling, canary restrictions, confirmed claim history and local recovery/load/actual-splitter integration tests. See RELEASE_A_HANDOFF.md for acceptance evidence and the exact remaining gates. Keep the branch local for the full A audit. Release B remains a proposed design; do not begin B implementation or present A as changing immutable permissions.

## Full local A audit — superseding audit/replay status

The four authorized audit workstreams are now performed; see RELEASE_A_AUDIT.md for findings, corrections, compatibility boundaries and evidence. Final service67/0/0skip, keeper127/0, expanded forks120/0/0skip, web1628pass/22skip and admin53pass; both app builds pass. All three historical checkpoints now plan and rehearse successfully as a reproduction, not the original production run. Broader call traces remain unavailable.

Discovery now persists pages incrementally, traverses past500 launches and reports failed reads. A real cold-start probe persisted four launches but did not finish within120seconds; full cold-start capacity and2x measured-peak throughput remain unproved. Existing877 non-fork Solidity passes are from the prior unchanged-source baseline. Production inventory, hosted operations/failover and representative24h canary remain Potato handoff gates. Nothing was pushed or deployed; B remains design-only.

## Discovery/remaining-limits follow-up

See DISCOVERY_FOLLOWUP.md for the superseding evidence. Full cold enumeration now completes:228 launches/10Portals, zero unresolved problems,309.6seconds; warm registry67.3seconds and final database-backed warm service69.1seconds. Registry-only batched/anchored discovery is separate from full planner eligibility reads; default discovery pause30seconds. Service73/0/0skip, keeper127/0, one new historical contract-log fork regression passes, final container passes. Startup catch-up remains a prerequisite to activation, and2x actual peak/end-to-end latency is still unverified.

The native-USDC limitation was reproduced in raw Foundry replay. Using the existing documented emulation, all10 contract-generated INDEX10 logs match the actual receipt; its3 node-generated native-transfer mirrors were checked separately. This is stronger controlled evidence, not a native-client trace or native-gas/rollback/sanctions certification. Original keeper settings, external indexer adoption, production topology/finality and24h canary remain handoff gates. Nothing was pushed or deployed.
