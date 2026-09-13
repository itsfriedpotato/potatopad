# Release A compatibility and pre-push audit — 2026-09-13

Current status and remaining gates: [RELEASE_A_REVIEW_PACKAGE.md](RELEASE_A_REVIEW_PACKAGE.md). The dated results below remain historical evidence.

Scope: local branch `codex/fee-processing-reliability`, starting at `b5cd50b`. User authorized all four pre-push workstreams: compatibility, expanded failures, historical/attribution evidence, and integrated review. No push, merge, deployment, production database access, signing key access or live transaction occurred. Local Anvil uses its public fixture key.

## Result

The four workstreams were performed, and the reproducible local findings below were corrected. This is an internal audit of the local candidate, not production certification or an independent external audit. Production inventory, measured-peak capacity, hosted failover/notifications and a live canary remain rollout gates. Unsupported or unavailable evidence is explicitly separated from passing tests.

## Findings and remediation

| Finding | Reproduction / effect | Remediation |
| --- | --- | --- |
| P2: Receipt identity was assumed | A mock RPC returned a canonical receipt with the wrong transaction hash. The worker completed its pending attempt. This requires incorrect RPC data; it is not an arbitrary on-chain caller exploit. | Require the returned receipt transaction hash to match the durable attempt. Regression first failed, then passed; unresolved state survives the refusal. |
| P2: Reorganization during a snapshot | Change the block hash while revalidation runs. The old code returned a send plan and persisted eligible observations using the earlier hash. Live pre-send simulation still existed, but the evidence was misbound. | Recheck the block hash after discovery, before incremental eligibility records, before cursor completion, and after pre-send replanning. Changed/unavailable anchors fail closed. |
| P2: Database omission could use implicit defaults | Store accepted an absent connection URL, allowing libpq defaults/environment to select a database. | Require an explicit PostgreSQL URL. No test or worker may silently choose the default database. |
| P2: Credential configuration could collapse separation | Identical status/control secrets would let the status credential authenticate control requests. | Service refuses equal secrets; separate authorization regressions remain. |
| P2: Successful processing evidence / missing UI date | Collection/deposit status-1 receipts alone did not establish positive progress, and the creator panel exposed evaluation time but not evidenced processing time. | Require positive authenticated FeesCollected/Deposited/DepositHeldReleased evidence for those actions. Persist progress separately from confirmation; show the last evidenced successful processing time. Missing prior evidence remains unavailable. |
| P3: Unconfirmed controls lacked useful form feedback | A service outage returned JSON from the native form endpoint. | Redirect authenticated, same-origin form submissions to an explicit recorded/unconfirmed message. Browser-tested with an offline local backend; never promise a failed request did not execute. |
| P2: Incomplete discovery could appear complete | Failed whole-Portal or individual-launch reads were not consistently added to run problems, and registry enumeration stopped at 500 launches. A cold live discovery exceeded a 240-second audit budget. | Surface failed reads, paginate beyond 500, and persist authenticated pages before later registry walking. Regression covers 501 launches, stalled pagination, late failure and failed-Portal reporting. Full cold discovery capacity remains unproven. |
| Test safety | Queue tests truncated their supplied schema without creating their own namespace. The actual runs used only a disposable local DB. | Every queue campaign now creates/drops its own random schema. |
| Test fidelity | An initial action matrix included syncDeposit for V3 even though its tracker has no such selector. | Remove that positive case and assert the real planner refuses V3 syncDeposit without any RPC call. No production selector was added. |

The first red audit run reproduced receipt identity and snapshot binding failures. Its third failure was the conversion fixture naming the same address for splitter and forwarder; the existing production guard correctly refused it. The fixture was corrected to distinct addresses without weakening the guard.

## 1. Compatibility review

The durable worker delegates version/price/calldata decisions to the existing keeper. The new action-boundary tests exercise the real Executor and legacy broadcast recheck with controlled RPC answers; they do not claim those answers are deployed contract execution. Actual contract behavior is covered separately by the existing unit/fork suites and the three real-splitter Anvil pipelines.

| Family / concern | Executed coverage | Limit |
| --- | --- | --- |
| V3 launch/locker/tracker, native18 liabilities | ArgusLifecycle, ArgusPortalLifecycle, ArgusShadowCrank; ABI-pinned keeper tests; durable collect/distribute boundaries | V3 has no syncDeposit, proved as a negative case |
| Hookless V4, NONE/QUOTE/IN_KIND modes | ArgusV4FeeLockerFork, ArgusV4FeeLockerRemediation, ArgusV4LaunchTokenFork, KeeperInKindBound; durable collect/sync/distribute boundaries | Repository describes no production population for this line; this audit does not invent one |
| Hooked historical layouts, USDC | Keeper layout/selector/owed-amount tests; ReworkV4Splitter2/3, KeeperEconomics; real current legacy-splitter pipeline | Retired 8/9-word layouts have decoding coverage, not a new live end-to-end fixture for every historical bytecode |
| Portal6, USDC and non-USDC quote6/quote18 | Portal6Fork launch/trade/payout cases, both currency orders, legacy price/refusal tests; actual Splitter6 pipeline | The local durable pipeline uses a modeled state view/locker and quote-only revenue; real AMM behavior is measured in forks |
| Portal7, keep-listed quote versus USDC conversion | Portal7Fork conversion, named recipients, truthful token/tracker payout units, legacy Baby ARGUS preservation, dead-route fallback and key rotation; Portal7RouteSandwich; durable forwarder conversion boundary | Does not authorize or alter existing fallback economics; B remains separate |
| Allocation/reward accounting | Existing 877-test non-fork baseline, plus splitter/fork tests and keeper IN_KIND payout bounds | The 877-test baseline was green in the prior pass; this audit changed no Solidity source |
| Every sendable action | collect, applicable syncDeposit, holder distribute, hooked splitter-distribute, forwarder convert: correct target, one bounded call, fresh refusal blocks signing | These middleware tests are controlled RPC fixtures, not an additional all-contract/all-reward-mode end-to-end chain matrix |
| Unknown ABI / read failures | Existing decoder, discovery/cursor, policy and RPC-failure regressions | New unsupported revisions remain refused until explicitly adapted |

Expanded fork run: **120 passed, 0 failed, 0 skipped** across 35 suites. Legacy keeper: **127 passed, 0 failed**. Current contract source and expected deployment/CREATE2 pins are unchanged.

## 2. Failure, recovery and load

New regressions exercise receipt/nonce RPC outages; a wrong receipt hash; block changes during replanning; failed intent persistence before broadcast; outcome-write rollback after mining followed by reconciliation without another send; continued carry versus older first attempts; and busy shared routes allowing other routes to be scheduled. Existing tests additionally cover expired leases, lease loss, acknowledgement loss, shallow/reorged receipts, unknown consumed nonce, pause/dispatch serialization, notification transitions, canary filtering and 500-launch fairness/spacing.

Final service suite: **67 passed, 0 failed, 0 skipped**. The final legacy keeper rerun remained **127 passed** after the discovery changes. A simultaneous shadow/test run initially contended on the intentionally database-wide sender role lock even with different schemas; rerunning tests in their own disposable database resolved the test isolation issue without weakening production locks.

A read-only live cold-start probe persisted **four authenticated launch records** before its 120-second observation budget expired. The run was still running when terminated, so this is evidence of incremental persistence, **not completed discovery or an SLA pass**. The full registry walk still needs capacity work informed by the actual deployment inventory and RPC limits. No cursor-completion claim is made for the interrupted run.

The 500-launch fixture measures database scheduling with synthetic state, not chain throughput. The extra contention case uses 50 jobs and explicitly advances a due timestamp to model elapsed time. It proves order and exclusions, not production latency. No claim is made that this equals twice the unknown production peak.

## 3. Historical replay and attribution

All three INDEX10 checkpoints now plan **and rehearse** successfully under the reproduced repository defaults:

| Target | Block |
| --- | --- |
| 2026-09-13 16:02 UTC | 20675228 |
| 2026-09-13 16:25 UTC | 20677952 |
| Immediately preceding the supplied transaction's block | 20682442 |

The last checkpoint is the previous block, not the state between transactions within the incident block. Rehearsals send nothing. Reports include commit, dirty-tree flag, replay source hash, settings, block hash and gas-price source. This is a reproduction, never the missing original production keeper report. The replay tool now attempts checkpoints independently and refuses a complete verdict if a plan/rehearsal is refused or unavailable.

Public incident fixtures are checked in under `fixtures/index10-*`. Historical readLaunch binds the token/splitter to Portal `0xa5628a11c412596e1f63b75a2c0284f843c549d6` at block20682443. The receipt identifies its PoolManager and pool ID, the splitter as the V4 Swap sender, a launch-token Transfer from splitter to PoolManager, and matching Netted input amount. The creator is the outer sender; that fact does not make these splitter-funded tokens a personal developer sale.

`attribution.mjs` is a **read-only reference for indexer handoff**, not a replacement deployed classifier. It recognizes this evidenced token-selling V4 netting pattern per swap. Lookalike emitters, wrong pool IDs, missing/mismatched funding and mixed transactions do not receive a blanket fee exemption. Claims are withdrawals, not swaps. Other swap sources remain unclassified and require traces; no claim is made that the helper handles every router, buying flow, currency representation or adversarial token.

`debug_traceTransaction` failed through the primary public RPC; the repository's alternate endpoint returned HTML even for chain identification. Therefore **general trace-backed attribution remains unavailable**, although the incident's receipt evidence and four positive/negative reference tests are now reproducible. External indexer adoption and public-feed changes were not performed.

## 4. Integrated review, UI, configuration and rollback

Reviewed current diffs together with the earlier A schema, worker, planner, queue, signing, control and claim-only paths. Key and control capabilities remain separate from public requests. Preparation is durable before dispatch, pause cannot cancel an already broadcast transaction, ambiguous nonce outcomes remain blocked, and creator claims do not depend on Postgres. The source review does not turn existing immutable permissionless processing into an on-chain authorization guarantee.

Migration drill starts with the actual Package1 schema, inserts an unresolved attempt, applies current migrations twice, re-applies the old additive schema, then dumps/restores it. Bytes, nonce, pause and audit survive. This proves schema/data compatibility and restoration locally; it does not certify running two application versions or a Railway failover. Rollback still means pause, fence, reconcile, then run one sender against one authoritative database.

Web: **1,628 passed, 22 conditional skips**, build passed. Admin: **53 passed**, build passed. The offline-backend control message was verified in the browser. The final 67-test service suite and final-source container results are recorded with the local evidence logs. Docker runtime module imports also pass with networking disabled; no production secrets are loaded. CI now explicitly installs the PostgreSQL16 client for the restore test and runs on Ubuntu24.04; hosted CI was not invoked because this branch was not pushed.

## Remaining external / release gates

- Potato's deployed commit/configuration, quote/reward population, exclusive signer ownership, storage/backup topology and approved finality policy.
- Workload-based capacity assessment at2× measured peak, including RPC latency, slow replans and ongoing accrual; the additional canonical checks also consume RPC capacity.
- Reliable traces for broader attribution, original incident inputs if retained, and external indexer integration.
- Hosted private-network/authentication/notification verification, funded/fenced failover rehearsal and representative24-hour canary.
- Potato's review and user-authorized publish/rollout. This audit does not authorize B or deploy A.

## Discovery/remaining-limits follow-up

See DISCOVERY_FOLLOWUP.md for the superseding evidence. Full cold enumeration now completes:228 launches/10Portals, zero unresolved problems,309.6seconds; warm registry67.3seconds and final database-backed warm service69.1seconds. Registry-only batched/anchored discovery is separate from full planner eligibility reads; default discovery pause30seconds. Service73/0/0skip, keeper127/0, one new historical contract-log fork regression passes, final container passes. Startup catch-up remains a prerequisite to activation, and2x actual peak/end-to-end latency is still unverified.

The native-USDC limitation was reproduced in raw Foundry replay. Using the existing documented emulation, all10 contract-generated INDEX10 logs match the actual receipt; its3 node-generated native-transfer mirrors were checked separately. This is stronger controlled evidence, not a native-client trace or native-gas/rollback/sanctions certification. Original keeper settings, external indexer adoption, production topology/finality and24h canary remain handoff gates. Nothing was pushed or deployed.
