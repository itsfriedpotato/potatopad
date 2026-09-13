# Release A local implementation handoff — 2026-09-13

Status: implementation and local validation advanced through the remaining A tooling. **Not pushed, deployed, or approved for production.** Perform the full Release A review on this branch before asking to publish it. Release B remains design-only.

## What this builds

The keeper remembers what needs processing, what it tried, and what happened in Postgres. Independent discovery and planning continue while execution is waiting. A single coordinated sender processes eligible jobs fairly, saves a signed transaction before submitting it, and reconciles uncertain transactions after restart instead of creating duplicate work. Safety limits and existing contract eligibility still apply.

Creators see funds awaiting processing, funds already available to claim, and confirmed withdrawals separately. Automatic historical payouts are not mislabeled as withdrawals. A processing request asks the keeper to reevaluate; it requires no wallet signature. Claim submits only the applicable withdrawal. Existing immutable contracts keep their existing permissions.

Operators get worker/build/RPC/funding status, queue and transaction details, search, carry trends, alerts, pause/resume/reevaluation, and bounded downloadable reports. Deployment can restrict fresh execution to an explicit canary list. Backup/restore and retention tools preserve unresolved transaction evidence.

## Acceptance evidence and boundaries

| Area | Executed evidence | Remaining sign-off work |
| --- | --- | --- |
| Durable execution | 41 service tests, real isolated Postgres and Anvil; lost broadcast acknowledgment, restart, unknown nonce, reorg/depth, leases, sender/route exclusion, pause, notifications | Production key fencing, provider behavior and recovery drill |
| Real splitter integration | Actual legacy, Portal6 and Portal7 splitter bytecode through plan → queue → signed transaction → lost acknowledgment → restart → receipt → correct creator claim, including service outage | Fixture uses modeled locker/state-view dependencies and injected authenticated discovery output; complete supported quote/reward-mode and real AMM route matrix remains part of full A audit |
| Legacy contracts | 877 non-fork tests pass; selected lifecycle/shadow/Portal6/Portal7 fork set: 50 pass; keeper economics fork set: 10 pass; legacy keeper unit suite: 127 pass | These overlap in scope and do not certify every production combination |
| Fairness/load | 500 synthetic launches receive first attempts before repeats; spacing maintained; local database campaign about 5–7 seconds | Not on-chain throughput. Test at least 2× actual peak and measure approved latency targets after inventory is supplied |
| Restore | Actual pg_dump/pg_restore preserves unresolved bytes, nonce, pause and audit; migrations repeat safely | Railway encrypted backup ownership, retention capacity and fenced restore rehearsal |
| Web | 1,628 pass, 22 skip; production build passes; withdrawal filtering, native18 precision, unavailable reads and reorg invalidation tested | Wallet-connected browser claiming not exercised; local real-contract claim tests cover the beneficiary/payment path |
| Admin | 52 pass; production build passes; browser login/search/pause/resume/reevaluate verified against disposable local API/DB with no executor | Private-network/origin configuration and actual operator access review |
| Creator browser | Real INDEX10 Fees page renders available/awaiting amounts and explicit unavailable withdrawal history; status outage does not remove wallet connection/claim surface | Historical coverage depends on archive provider and reviewed confirmation setting |
| Container | Final Docker image builds locally | Production image, hosting services, build ID and configuration must be verified at rollout |
| INDEX10 replay | 16:02 checkpoint at block20675228 approves and successfully rehearses under recorded repository defaults; no transaction broadcast | Overall replay incomplete: 16:25 stage failed; pre-transaction checkpoint not completed. Original production settings/report still missing. This is not the original run |
| Attribution | Version-aware source/event guidance and positive/negative classification cases documented | Trace-backed fixture completion and external indexer adoption remain unverified |

## Findings fixed in this pass

- A reevaluation requested during an older planner pass could be lost when the pass updated the next-read time. Preserve requests newer than the run start.
- Proxy/internal-host differences rejected legitimate admin controls. Explicit public origins now define the trust anchor, with foreign origins still refused.
- Worker status could retain an old build identifier after an upgrade; idle heartbeats and successful-read timestamps now remain accurate without hiding failure state.
- Withdrawal history now distinguishes assets and automatic payouts, preserves native precision, and invalidates its scan and deployment cache after a detected reorganization.
- Growing-carry alerts examine all recent histories; bounded dashboard results explicitly disclose truncation.

The first broad contract run failed six bytecode/CREATE2 pins because local dependency symlinks generated absolute remappings. Replacing them with ordinary local dependencies and relative remappings restored all six without changing contracts or expected hashes. The repeated full run passed877/877. This environment correction belongs in the reproduction instructions, not in contract remediation.

## Required before rollout

1. Full A review against the PRD and the supported adapter/quote/reward/market-safety matrix; resolve blocking findings.
2. Potato's non-secret production inventory, finality/origin settings, workload, service/storage topology and exclusive signer ownership.
3. Reliable archive replay and trace-backed attribution fixtures; preserve explicit unknowns if original incident evidence is unavailable.
4. Shadow comparison, 2× measured-peak load test, authenticated alert delivery, backup/failover drill and representative24-hour canary.
5. User-authorized publish, Potato review and release sign-off. No Release B activation is implied.

Evidence files are saved locally under `outputs/ARGUS_FEE_RELIABILITY_2026-09-13` in the Agent Mac workspace. OPERATIONS.md contains configuration and recovery instructions. AUDIT.md preserves the earlier internal findings; this document supplements it rather than claiming an independent external audit.

## Full local A audit — superseding audit/replay status

The four authorized audit workstreams are now performed; see RELEASE_A_AUDIT.md for findings, corrections, compatibility boundaries and evidence. Final service67/0/0skip, keeper127/0, expanded forks120/0/0skip, web1628pass/22skip and admin53pass; both app builds pass. All three historical checkpoints now plan and rehearse successfully as a reproduction, not the original production run. Broader call traces remain unavailable.

Discovery now persists pages incrementally, traverses past500 launches and reports failed reads. A real cold-start probe persisted four launches but did not finish within120seconds; full cold-start capacity and2x measured-peak throughput remain unproved. Existing877 non-fork Solidity passes are from the prior unchanged-source baseline. Production inventory, hosted operations/failover and representative24h canary remain Potato handoff gates. Nothing was pushed or deployed; B remains design-only.

## Discovery/remaining-limits follow-up

See DISCOVERY_FOLLOWUP.md for the superseding evidence. Full cold enumeration now completes:228 launches/10Portals, zero unresolved problems,309.6seconds; warm registry67.3seconds and final database-backed warm service69.1seconds. Registry-only batched/anchored discovery is separate from full planner eligibility reads; default discovery pause30seconds. Service73/0/0skip, keeper127/0, one new historical contract-log fork regression passes, final container passes. Startup catch-up remains a prerequisite to activation, and2x actual peak/end-to-end latency is still unverified.

The native-USDC limitation was reproduced in raw Foundry replay. Using the existing documented emulation, all10 contract-generated INDEX10 logs match the actual receipt; its3 node-generated native-transfer mirrors were checked separately. This is stronger controlled evidence, not a native-client trace or native-gas/rollback/sanctions certification. Original keeper settings, external indexer adoption, production topology/finality and24h canary remain handoff gates. Nothing was pushed or deployed.
