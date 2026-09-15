# ArgusPad: Reliable Fee Processing and Safe Creator Claims

**Scope and Product Requirements Document — v1.0**
**Status:** Proposed; awaiting Potato's review and approval
**Prepared:** September 13, 2026
**Approval owner:** Potato / designated ArgusPad operator
**Implementation owners:** To be assigned before work begins
**Repository baseline:** `iRedFox/ArgusPad`, commit `33fa3a0c1f6de202cdb1a59eee8c10e8bf5f2466`
**Change authorization:** This document proposes a build. It does not authorize deployment, fund movement, migrations, or changes to live contracts.

## 1. Executive decision

Retain ArgusPad's fee hooks, splitter model, Railway hosting, keeper planning modules, and existing web/admin applications. Deliver two releases:

1. **Release A — reliability for existing launches:** durable execution records, independent discovery, fair scheduling, transaction recovery, monitoring, and claim-only creator workflows.
2. **Release B — stronger guarantees for new launches:** a new contract revision separating no-swap collection/allocation and claims from operator-authorized conversions and buybacks.

Release A must not depend on Release B. Existing immutable launches retain their existing on-chain permissions. Release B must not be described as retroactively fixing those contracts.

The product promise is: **creators can see what they have earned, understand what is pending, and withdraw credited funds without initiating a market sale. Eligible processing receives timely attention, and every decision can be reconstructed.**

## 2. Problem and evidence

### Verified findings

- INDEX10 (`0x12ce1f970722ca6e08364b60099b3d25c09b5434`) used splitter `0x2d5059d60b146c792d14e7e599045f4ffea64edf`.
- Its creator submitted `distribute()` in transaction `0x7a9912abae5d7f8154cdffa3c418caa31137019a34b7bb999e469fbd44cf2f89` at September 13, 17:02:53 UTC. The splitter supplied the fee tokens sold; the creator's personal token balance did not supply that sale. The observed chart nevertheless labeled the transaction as a developer sale.
- Replaying the inspected repository's launch decoder, splitter planner, and pre-send check against historical states at approximately 16:02, 16:25, and immediately before that transaction approved processing under the replay's default settings.
- The keeper address was active on other splitters. Its observed distributions followed sequential processing, including repeated calls to one splitter spaced about a minute apart.
- The supplied Railway warning reports a 500-lines-per-second logging limit and 3,591 dropped messages. It establishes incomplete retained logs, not failed blockchain transactions.
- The inspected keeper already implements collection, splitter distribution, and bounded repeat processing. Creator claiming is separate.
- Portal #7 restricts its separate `convert()` path, but its permissionless `distribute()` still reaches internal netting. Operator-only conversion is therefore not a complete protection across all swap paths.

### Not established

The original reason INDEX10 was not processed remains unproven. Possible explanations include an earlier planning snapshot, individual RPC failures, deployed-version differences, or production settings. The replay does not establish the original run's configuration or discovery time. Missing console entries do not prove that the token was absent from the original plan. Creator impatience is not an established cause.

The scheduling changes below address verified design limitations; they are not presented as a proven reconstruction of the INDEX10 incident.

## 3. Goals and exclusions

### Goals

- Every discovered launch is periodically evaluated, independently of other pools' execution delays.
- Every evaluation, skip, attempt, and outcome has a durable, queryable explanation.
- Busy splitters do not monopolize processing while newly eligible launches wait.
- Restarts and uncertain broadcasts do not cause blind duplicate sends.
- Creators claim credited assets through a workflow that cannot silently invoke swaps.
- New contracts enforce swap authorization across every entry point.
- Existing allocation rules, payout assets, beneficiary rights, and trading protections remain explicit and testable.
- Capacity limits and prolonged conversion backlogs are visible rather than reported as healthy merely because the worker is running.

### Out of scope

- Rewriting the bonding curve, launch economics, transfer-tax design, or entire application.
- Merkle rewards, new staking products, or changes to dividend eligibility rules.
- Forcing migration of existing tokens or changing existing immutable splitters.
- Removing contract price-impact caps or increasing execution frequency merely to empty a backlog.
- Guaranteeing third-party chart labels, token prices, fee revenue, or payout completion under unsafe market conditions.
- Deploying an upgradeable token system solely to address this incident.

## 4. Users and required experiences

| User | Required experience |
| --- | --- |
| Creator | Sees unprocessed fees separately from claimable funds; claims without triggering a swap; can request processing without signing a swap. |
| Holder | Sees whether processing is current or delayed and can distinguish protocol fee activity from personal creator trades. |
| Operator | Sees actionable failures and backlog age, retries safely, and can explain a historical decision. |
| Maintainer | Can connect behavior to a deployed commit, configuration, chain block, and transaction record. |
| Indexer integrator | Receives versioned contract addresses, event semantics, and examples identifying fee conversions. |

## 5. Release A architecture

Use the existing keeper libraries for contract reads, arithmetic, simulation, and transaction validation. Add durable orchestration around them instead of rebuilding their logic in a second service.

**Proposed deployment:** Railway-hosted discovery/planning and execution roles, a Postgres database, the existing `ark-admin` interface, and the existing token-page application. Roles may initially share a deployment if execution waits cannot block discovery. Postgres is a proposed addition, not a claim about the current production deployment. Confirm existing storage, backup, and hosting arrangements during the initial inventory.

No Redis dependency is required for the initial queue. Database job leases and uniqueness constraints are sufficient for the first release. Begin with one active sender per signing wallet. Read workloads may be concurrent within RPC limits.

### A1. Durable records and logging

Persist these logical records:

| Record | Minimum contents |
| --- | --- |
| Deployment/run | Run ID, commit/build ID, start/end time, chain ID, effective non-secret settings, configuration hash, endpoint alias, starting block, completion state. |
| Launch | Portal/revision, token, splitter, locker, quote asset, discovery block/time, last successful evaluation. |
| Evaluation | Block number/hash, input observations, decision, reason code, simulated processable amounts, estimated cost, next evaluation time. |
| Job | Launch, action, due time, priority/age, state, lease owner/expiry, retry count, most recent reason. |
| Transaction attempt | Job ID, signer, nonce, destination, calldata hash, transaction hash, broadcast/confirmation state, replacement links, receipt and decoded outcome. |
| Alert | Condition, affected launch/job, first/last observation, notification status, acknowledgment, resolution. |

Requirements:

- Records must be written as work progresses, not only at the end of a run.
- Emit one compact structured console event per meaningful transition. Do not pretty-print full run objects into thousands of console lines.
- Retain complete reports in durable storage; backups and a restore procedure are required. Proposed retention: 90 days of detailed decisions and 12 months of compact transaction/outcome summaries, subject to storage review.
- Never persist private keys, seed phrases, authorization headers, or credential-bearing RPC URLs in reports.
- Provide a downloadable report by token and UTC time range.
- A database write failure must prevent new sends that cannot be recorded. It must not prevent users claiming directly from contracts.

### A2. Independent discovery and evaluation

- Discover supported portals and launches using the existing registry/deployer mechanisms and supported contract-version adapters.
- Combine incremental launch-event discovery with periodic registry reconciliation. Persist cursors and detect lag. Event subscriptions alone are insufficient.
- Reconcile block hashes according to an explicitly chosen Arc confirmation/finality policy. Verify that policy before setting production defaults.
- A read failure is an unknown/error, never zero accrued fees or an absent launch.
- Reevaluate deferred work regularly; changes in balances or eligibility must not wait for an entire prior send list to finish.
- Preserve the current economic policy initially. Report the token-only-fee deferral explicitly. Any expansion beyond the current quote-based trigger requires a separately reviewed valuation and pricing policy.

### A3. Fair scheduling and bounded work

- Queue collection, distribution, holder payment, and conversion as distinct version-aware actions.
- A splitter distribution job performs one bounded attempt. If fees remain, enqueue another due attempt and release the worker.
- Preserve existing minimum spacing and applicable per-launch and shared-route caps. Replace in-loop sleeps with due timestamps.
- Use age-based fairness: older eligible jobs gain priority; repeat processing cannot indefinitely delay first attempts for other launches.
- After collection succeeds, reevaluate the splitter promptly. Do not wait for the next full discovery cycle to detect the newly forwarded fees.
- Preserve remaining carry and evaluate progress from receipts and appropriate contract reads. Repeated no-progress outcomes trigger backoff and an explanation, not an unlimited loop.
- Enforce a per-job lease and a uniqueness rule preventing multiple active jobs for the same launch/action. Shared conversion routes need coordinated capacity accounting.
- Retry transient RPC failures with bounded backoff and jitter. Deterministic contract refusals require reevaluation or operator attention rather than blind retries.

### A4. Transaction lifecycle and recovery

Use explicit states such as `ready`, `leased`, `simulated`, `prepared`, `broadcast`, `confirmed`, `deferred`, and `failed`. Separate a job's lifecycle from the lifecycle of each transaction attempt.

- Preserve the final pre-send simulation and live budget checks.
- Persist transaction intent and reserved nonce before broadcast. Establish a recoverable hash/signing workflow; review the existing `cast` sender for the crash window before choosing whether to retain or adapt it.
- If broadcast status is uncertain, reconcile the known transaction, sender nonce, and chain state before attempting a replacement or new transaction.
- Replacements must remain linked to the original attempt and follow explicit fee and timeout policies.
- Decode receipts to establish progress. A status-1 transaction does not, by itself, prove fees were paid or carry reduced.
- Recover expired leases after restart, but never treat an expired lease as proof that a transaction was not sent.
- Document nonce ownership. A second automation process must not independently send from the same wallet.
- Provide a funded standby operator and a controlled failover procedure. Failover must fence the previous sender; it is not two unsynchronized copies of the worker.

### A5. Proposed service objectives

These are approval targets, not claims about current performance. Validate them at twice the observed peak workload before enabling enforcement.

| Objective | Proposed target under healthy RPC, chain, and funded-signer conditions |
| --- | --- |
| New confirmed launch discovered | 95% within 2 minutes |
| Supported active launch reevaluated | Within 5 minutes |
| Newly eligible, safe-to-send job receives first attempt | 95% within 5 minutes |
| Eligible work without an attempt | Warning at 10 minutes; critical at 30 minutes |
| Restart recovery | Pending work and transaction reconciliation begin within 5 minutes |
| Durable outcome coverage | Every broadcast attempt has a durable record and reconciled outcome or explicit unknown status |

Eligibility must exclude a documented active safety restriction, exhausted route budget, or unresolved transaction. Track those waits separately so they cannot hide poor performance. Measure both eligible waiting time and total unprocessed-fee age. There is no universal deadline for draining all fees: safe conversion capacity depends on liquidity, price protection, and continuing accrual.

## 6. Web and admin product requirements

### Creator token page

Display three separate categories:

1. **Awaiting processing:** unallocated/unconverted fees, by asset. Any dollar estimate is marked as an estimate with its observation time.
2. **Available to claim:** the creator's credited on-chain entitlement, by claimable asset.
3. **Previously claimed:** confirmed historical withdrawals.

Also show last successful processing and a concise delay reason when available. A stale or failed read must display as unavailable/stale, not as a zero balance.

The normal Claim action must only submit the applicable claim function. It must never chain a collection, distribution, netting swap, buyback, or conversion. Claiming must remain available if the keeper backend or its database is unavailable, provided the user's chain connection works.

A proposed Request processing action creates or refreshes a queue request. It requires no swap signature and grants no new contract permissions. Rate-limit and deduplicate requests; independently verify eligibility. Requests cannot jump the queue indefinitely or promise an immediate payout.

For existing contracts, explain that direct external calls remain possible. Do not present a UI restriction as an on-chain guarantee.

### Operator dashboard

Extend existing `ark-admin` checks and alert integration with:

- Worker health, deployed version, signer funding, RPC health, discovery lag, and reconciliation status.
- Oldest eligible job, failed jobs, pending transactions, and carry by token/route.
- Fee accrual versus safe processing throughput and growing-backlog warnings.
- Search by token, splitter, job ID, nonce, or transaction hash.
- Safe retry/reevaluation, acknowledgment, and pause controls with authentication and audit records.
- Exportable historical reports. No production keys in the browser.

Notifications must distinguish an unhealthy worker, an RPC outage, a contract refusal, low signer balance, exhausted execution capacity, and a temporarily unsafe conversion. Deduplicate alerts and send recovery notices.

## 7. Release B contract requirements

Create a new launch-contract revision; its name and version number are to be assigned after baseline review. The interfaces below describe behavior, not final Solidity signatures.

| Operation | Authorization | Required guarantee |
| --- | --- | --- |
| Collect accrued fees | Permissionless where compatible | Transfers accrued fees into the designated accounting contract; no market swap. |
| Allocate without conversion | Permissionless only when provably valid | Preserves configured allocations and accounting; cannot reach a swap indirectly. |
| Process conversion/netting/buyback | Authorized forwarder/operator | Only prescribed routes and bounded amounts; enforced output/price protections; fixed beneficiary rules. |
| Claim credited assets | Beneficiary or permitted claim-for path | No swap; funds always go to the recorded beneficiary; cannot alter entitlements. |

### B1. Complete authorization boundary

Inventory every path reaching pool swaps or external converters, including netting, buybacks, callbacks, batches, fallback routes, and indirect helper calls. Protect all of them. Restricting only Portal #7's separate `convert()` function is insufficient.

When a creator calls a no-swap operation that requires conversion to proceed, return a clear custom error or documented deferred result without executing the conversion. A frontend simulation is not an authorization boundary.

Use the existing forwarder/Safe pattern where appropriate, but do not assume the deployed forwarder supports the new operations. Confirm whether a new forwarder and registry integration are needed. Preserve rotation of authorized operational keys without changing creator entitlements.

### B2. Allocation and custody invariants

- Keep accounted balances, pending principal, claimable liabilities, and unallocated fees separate.
- Already credited funds must never reenter a swap pot.
- Conservation must hold across treasury, creator, burn, dividends, liquidity, rounding, and carried balances.
- No-swap allocation cannot simply drain the USDC side if that breaks the configured allocation across both assets.
- Preserve total-value allocation semantics unless an explicit product decision approves new semantics for new launches.
- A failed recipient transfer must not block unrelated claims or corrupt accounting.
- Operators cannot select arbitrary beneficiaries, grant arbitrary approvals, withdraw reserves, or change allocation percentages through processing calls.
- Define outcome events sufficient to distinguish a fee conversion, allocation, claim, deferred conversion, and carried balance.

### B3. Execution bounds and availability

- Enforce per-call and time-window limits, including aggregate shared-route limits where multiple launches use one conversion pool.
- Define the trusted price reference, freshness checks, minimum output calculation, and refusal behavior for illiquid or manipulated markets. Operator-supplied `minOut` alone is not a complete independent price-safety guarantee.
- Preserve checks against replay/reentrancy and unsafe callback paths.
- An emergency processing pause must leave already credited claims available.
- Provide redundant operators and Safe-controlled key replacement with an exercised recovery procedure.
- Do not quietly reintroduce unrestricted swapping as an outage fallback. Existing Portal #7 stale-release behavior must be explicitly reviewed for the new revision; retaining, changing, or replacing it is an approval decision because it can change payout assets or allocation outcomes.
- If an operator is also a token's creator, do not route that token's automated swaps through that creator wallet. This is an operational control; contract authorization alone does not control third-party labels.

## 8. Existing launches and chart attribution

Maintain version-specific adapters. Release A must continue servicing existing supported portal, splitter, tracker, quote, and reward-mode combinations without treating every launch as Portal #6 or #7.

Existing immutable contracts retain their permissions. Neither a new wrapper nor a hidden button can stop a direct call to an old splitter. No migration is included in this scope; any optional migration requires its own liquidity, holder, and consent design.

Prepare an integration package for BasedBot and other indexers containing verified addresses/versions, fee-processing event definitions, and positive and negative transaction examples. Classification should use the source of tokens and call/event context, not merely the outer transaction sender.

Do not whitelist all activity from a developer or known splitter. A transaction can include mixed actions; classify the individual swaps and preserve detection of actual personal sales. Third-party adoption is an external dependency, not a condition the Argus team can guarantee.

## 9. Delivery packages and acceptance gates

| Package | Deliverables | Gate |
| --- | --- | --- |
| 0. Production inventory | Actual deployed commits, service topology, settings, signer ownership, existing storage, RPCs, and recoverable incident evidence. | Approved baseline; secrets excluded. |
| 1. Durable records | Schema/migrations, incremental records, compact logs, exports, backups, restoration runbook. | Reports survive dropped logs and restart. |
| 2. Scheduling and recovery | Independent discovery, fair queue, leases, nonce reconciliation, backoff, capacity monitoring. | Load, failure, and crash-recovery tests pass. |
| 3. User/admin integration | Claim-only flows, pending-versus-claimable display, processing requests, operational dashboard and alerts. | No claim path initiates a swap; operators can explain every job state. |
| 4. New contract specification | Entry-point inventory, accounting specification, authorization design, forwarder compatibility, fallback policy. | Potato approves economics and availability tradeoffs before implementation. |
| 5. Contract implementation | New revision, factory/registry integration, versioned ABI/adapters, invariant and fork tests. | Independent security review completed; blocking findings resolved. |
| 6. Rollout and operations | Canary configuration, pause/rollback procedures, incident drill, indexer package, handoff documentation. | Release sign-off based on measured evidence. |

Implementation should use reviewable changes per package. Release A packages can ship before Release B. No fixed date or cost estimate is committed until Package 0 establishes production constraints and owners estimate the packages.

## 10. Required validation matrix

- **Historical replay:** INDEX10 at known historical blocks approves under the reproduced settings; identify the exact commit/settings/block used for each replay. Do not label a replay as the original run.
- **Fairness/load:** At least twice observed peak workload, including multiple persistent carries and newly eligible tokens, meets approved attempt-latency targets without violating spacing or route caps.
- **Discovery:** Restart, missed event subscription, new portal version, unknown ABI, stale cursor, and RPC failure cannot silently omit launches.
- **Crash recovery:** Crash before broadcast, after broadcast but before acknowledgment, during receipt polling, and after confirmation but before job completion. Verify reconciliation rather than duplicate economic execution.
- **Transaction handling:** Pending, dropped, reverted, replaced, and reorged transactions are represented accurately under the chosen finality policy.
- **Record durability:** Railway-style log loss does not remove the authoritative record; backup restore recovers jobs and outcomes.
- **Claims:** Creator/UI/third-party claim-for paths pay the correct beneficiary and never invoke a swap. Backend outage does not disable on-chain claims.
- **Authorization:** Unauthorized callers cannot reach any direct or indirect swap path. Key rotation and emergency pause work as specified.
- **Accounting:** Fuzz/invariant tests cover creator-heavy, burn-heavy, dividend, liquidity, mixed allocation, differing quote decimals, rounding, accrued liabilities, and failed payouts.
- **Market safety:** Thin liquidity, stale/unavailable price data, manipulation, exhausted shared-route budget, token-only fees, and continuing accrual produce safe, visible deferrals.
- **Legacy compatibility:** Existing supported contract versions continue receiving the correct calls; new permissions are not assumed to apply to them.
- **Attribution examples:** Distinguish fee-only conversion, normal claim, actual developer-token sale, and a transaction containing both kinds of action.

## 11. Deployment, pause, and rollback

1. Deploy storage and read-only evaluation first. Compare decisions with the current keeper without sending from both systems.
2. Verify records, workload measurements, alerts, and nonce reconciliation.
3. Fence the old sender before enabling a limited production canary on explicitly approved launches.
4. Observe a minimum 24-hour representative canary covering multiple processing cycles; extend if workload is insufficient or failures remain unexplained.
5. Expand Release A only after the approved reliability and safety targets are met.
6. Deploy Release B for controlled new launches after review and sign-off. Verify deployed bytecode and addresses and publish versioned integrations.

If Release A regresses, pause new sends, reconcile in-flight transactions, and restore a known-good single sender. Do not launch a second process as an uncoordinated rollback. Database migrations must preserve transaction records and allow application-version rollback.

Immutable Release B contracts cannot be rolled back like an application. If a defect is found, pause affected operator processing where supported, keep claims available, stop routing new launches to that revision, and follow the reviewed incident policy. Never promise an upgrade path that does not exist.

## 12. Approval checklist for Potato

| Decision | Recommended starting position | Approval |
| --- | --- | --- |
| Two releases | Reliability first; new contract protections separately. | Pending |
| Durable store | Postgres on Railway, subject to existing infrastructure review. | Pending |
| Queue model | Database-backed fair scheduling; one active sender per wallet. | Pending |
| Service targets | Adopt Section 5 targets after capacity validation. | Pending |
| Allocation economics | Preserve current semantics; no silent economic changes. | Pending |
| New swap authorization | Enforce at every swap-capable path via reviewed operator/forwarder design. | Pending |
| Outage fallback | Redundant operators and Safe rotation; explicitly decide stale-release semantics. | Pending |
| Existing tokens | Operational/UI improvements only; no forced migration. | Pending |
| Contract review | Independent review before unrestricted new launches. | Pending |
| Operations | Assign deployment, key-management, database, alert-response, and incident owners. | Pending |

Approval of this document authorizes implementation planning and the agreed development scope only. Production sends, contract deployments, and launch cutover require their respective release-gate approvals.

## 13. Sources and technical handoff references

- [Repository baseline](https://github.com/iRedFox/ArgusPad/tree/33fa3a0c1f6de202cdb1a59eee8c10e8bf5f2466)
- [Keeper orchestration](https://github.com/iRedFox/ArgusPad/blob/33fa3a0c1f6de202cdb1a59eee8c10e8bf5f2466/contracts-ark/tools/keeper/keeper.mjs)
- [Discovery](https://github.com/iRedFox/ArgusPad/blob/33fa3a0c1f6de202cdb1a59eee8c10e8bf5f2466/contracts-ark/tools/keeper/lib/discover.mjs)
- [Distribution planning](https://github.com/iRedFox/ArgusPad/blob/33fa3a0c1f6de202cdb1a59eee8c10e8bf5f2466/contracts-ark/tools/keeper/lib/plan.mjs#L1290)
- [Broadcast and carry processing](https://github.com/iRedFox/ArgusPad/blob/33fa3a0c1f6de202cdb1a59eee8c10e8bf5f2466/contracts-ark/tools/keeper/lib/broadcast.mjs)
- [Railway fee-keeper entrypoint](https://github.com/iRedFox/ArgusPad/blob/33fa3a0c1f6de202cdb1a59eee8c10e8bf5f2466/contracts-ark/tools/fee-keeper-entrypoint.sh)
- [Portal #7 splitter](https://github.com/iRedFox/ArgusPad/blob/33fa3a0c1f6de202cdb1a59eee8c10e8bf5f2466/contracts-ark/src/ArgusV4HookedSplitter7.sol)
- [Keeper forwarder](https://github.com/iRedFox/ArgusPad/blob/33fa3a0c1f6de202cdb1a59eee8c10e8bf5f2466/contracts-ark/src/ArgusKeeperForwarder.sol)
- [Existing creator fee UI](https://github.com/iRedFox/ArgusPad/blob/33fa3a0c1f6de202cdb1a59eee8c10e8bf5f2466/ark-web/components/FeeClaimCard.tsx)
- [Existing admin application](https://github.com/iRedFox/ArgusPad/tree/33fa3a0c1f6de202cdb1a59eee8c10e8bf5f2466/ark-admin)
- [Railway logging limits](https://docs.railway.com/observability/logs#logging-throughput)
- [Pons V2 documented fee sweep/claim separation](https://docs.ponsfamily.com/v2) — architectural comparison only; this PRD does not certify Pons deployments or propose copying their contracts.
- [INDEX10 developer-triggered distribution](https://arc-scan.org/tx/0x7a9912abae5d7f8154cdffa3c418caa31137019a34b7bb999e469fbd44cf2f89)

**Evidence handoff:** Local investigation outputs include `index-plan-replay.json`, `keeper-pass.json`, `keeper-discovery-check.json`, and historical fee/state observations. Package them with the implementation kickoff if needed. They support the stated replay and chain findings, not the missing original production report.
