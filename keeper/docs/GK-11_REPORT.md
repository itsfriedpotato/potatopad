# GK11 — legacy/v3 monitoring and durable fee ledger

## Measured source population

The actual Phase0 ledger snapshot is20,325,016 bytes, SHA256 `12c4b23adb626665d36121bbd7e2144599660b064662584e44e7c89017c7c874`, at recorded head24,444,062. Independently parsed47,411 emitter rows:35,359 unlabelled splitter rows,7,152 tracker aliases,2,448 P8 hooks,2,448 escrow aliases,2 v3 rows and2 processor aliases. Three topic backfills equal the main head; failed-range list is empty. The original crawler contains59 fixed v3 launch bindings and12 topics. Two of those v3 launches, ARGUS and ARCASH, have recorded aggregate rows. P9 contributes a thirteenth topic, FeeBooked. There are zero newly measured live balances or deployed P9 launch opportunities in this run; all runtime fault probes are synthetic.

Source provenance is in GK-11_SOURCES.json. Original ledger.mjs was read in full; its historical floating-unit data is retained unchanged through the GK9 import. The original's fixed USD fallback, silent malformed-log skip, cursor advancement over failed ranges and per-event P8 lane estimate were not copied.

## Implementation and API

`LedgerRuntime(store,rpc,policy,logger)` exposes `initialize()` and `tick(chainHead)`. Policy JSON has exactly `output` (a .js path), `confirmations` (1..10000), `pageSpan` (1..10000), `intervalMs` (1000..60000), `legacy` and `v3` booleans. The standalone worker is `src/processes/ledger.ts`; its policy path is argv[2]. It opens no signer, creates no actions or transaction journal entries, and configures all RPC endpoints canSend:false. Root integration owns adding this worker to its launcher and health/status aggregation.

Migration011 adds canonical stream heads, raw logs, verified/historical emitter bindings and retryable candidates. It depends on migration010 from GK10 (a276b527); a byte-identical local copy was used during validation but is not part of this scoped commit. Integration must include010 before011.

The ledger starts after the imported head, after checking the baseline header through RpcPool. This proves the current checkpoint hash, not the historical aggregates' canonicality. Incomplete historical backfills or failed ranges refuse resume. Two streams independently capture all13 fee topics and treasury Transfer evidence from both Arc USDC addresses. Topic OR lists are grouped using the minimum measured available endpoint topic cap; RpcPool handles range splitting and failover. No generic request('eth_getLogs') bypass exists.

Each page validates ranges, hashes, topics and duplicate identity, pins every emitting block and rechecks the end hash. Raw logs and cursor advance commit together. Unknown emitters remain stored and become retryable discovery candidates; transient read failures never become permanent negatives. A post-baseline reorg removes only that stream's incremental logs and replays from its preserved baseline. A reorg crossing the imported baseline refuses because old aggregates lack event evidence needed to reconstruct them safely.

Legacy discovery re-reads treasury/token/quote, matching the specified treasury. It separately binds trackers to their actual payoutAsset, not the splitter quote. P8 hooks require the configured Portal8 identity and escrow split reads. Known P6/P7 registry splitters are excluded from the legacy balance monitor. Remaining legacy-compatible rows retain uncertain generation labels; no historical emitter is asserted to be Portal3/4/5 solely from the old snapshot. Monitoring reads collect simulation, unallocated raw quote/token, creator credits, holder reserve and informational parked principal. Unavailable values remain null. MONITOR has no CRANK implementation, consistent with unresolved O3.

The v3 monitor preserves59 historical fixed bindings (118 processor/locker addresses), polls native and token balances, records raw values and warns on positive balances. Its old fixed registry is explicitly labelled historical; no live deployment-code equivalence is asserted. Zero balances resolve an existing warning only after successful reads. One source failure does not prevent the following source from being sampled.

## Accounting and publication

New amounts remain exact bigint decimal strings, separated by asset and category. Funding, accrual, payment, gross fee and component amounts overlap and are never summed into a fake total. Tracker Paid requires tracker role; identical splitter Paid topic has different indexed semantics. P9 requires hook+pool identity from persisted canonical P9 discovery, including multiple pools sharing a hook. Raw unknown/malformed events remain evidence and are counted separately.

Opened P8 source at12535a83 (`ArgusV5PayoutEscrow.sol`212–244 and `ArgusV5TaxHook.sol`537–565): lane entitlement floors apply to cumulative totalReceived, and the hook may reclassify dividend quote to treasury without a separate QuoteFeeTaken field. Therefore new P8 output reports exact gross fee and surcharge; it does not fabricate a lane breakdown from per-event bps. Historical P8 estimates remain labelled historical.

Arc transfer diagnostics read both0x3600…0000 (6decimals) and0xffff…fffe (18decimals), match one-to-one within the same transaction by participant pair and exactly scaled amount, retain native-only events and count unmatched ERC20 evidence. Treasury cashflow is a separate diagnostic, never added again to fee categories. Transfer coverage is explicitly the Argus and Portal8 treasury recipients, not all-chain transfers.

Publication uses a single authoritative `window.ARGUS_DATA` JS artifact, temporary exclusive file, file fsync, atomic rename and directory fsync. A failed write does not consume the persisted30-minute slot. Event scans are paged for bounded working memory. Data schema is `argus-fee-ledger-raw-v3`: historical v2 rows/day aggregates plus incremental raw totals, coverage heads, uncertain counts and treasury diagnostics. It intentionally does not masquerade as the old USD dashboard schema; an old dashboard needs an adapter/UI update to display these raw/unknown values. USD is null until a verified pricing adapter is supplied; there are no invented or stale fixed prices.

## Requirement-to-test map

| Requirement | Evidence |
|---|---|
| R-LED-1 historical resume | Real47,411-row exact import; bounded cursor restart and immutable baseline |
| R-LED-1 twelve topics+P9 |13 decoding vectors; shared-hook/two-pool quote isolation |
| R-RPC-4 adaptive API | Actual RpcPool with fake endpoints, measured4-topic cap, range windows and primary503 failover |
| R-LED-1 persistent checkpoints | Forced cursor abort leaves no event rows; duplicate replay counts once; reorg rollback/refusal |
| R-LED-1 publish30min | Atomic publish, restart cadence, forced destination failure leaves slot available |
| R-LOG-1 | Two ERC/native shadow pairs, native-only event, different transaction, exact native18 sum; crawler filter includes both addresses |
| §7.1 discovery | Missing quote read retries; successful treasury match; tracker payout asset differs from quote |
| §7.1 buckets | Raw unallocated/credits/reserve, flipped token order collect, null unknowns, parked principal non-backlog |
| §7.5 v3 |59 historical bindings; failing first source leaves second observed; positive raw alert and unknown USD |
| Unknown data honesty | Unknown emitter remains raw; publication counts it, later binding resolves without re-fetch |

Validation:13/13 GK11 tests plus2/2 existing import tests passed,0skipped; TypeScript clean. The real snapshot test ran locally; outside this workspace it explicitly skips if the external20MB source is unavailable. No live RPC, Forge, signing, hosted process or notification was performed.

Remaining acceptance: independent review rounds, root service/status wiring, operator-supplied policy/output path, hosted atomic publication/restart, real legacy/v3 current balance sampling, old dashboard adapter or new consumer, and verified valuation if USD totals are desired. The code makes progress without inventing those results.

GK11 R1 repair: both confirmed Medium canonical findings fixed. Post-baseline rollback atomically invalidates/requeues all dynamic bindings and aliases, preserving explicitly historical fixed V3 registry. Discovery pins block headers before/after root+alias reads. Per-stream durable coverage marker blocks publication (including force/recreated instances) after any failed canonical scan, including baseline-crossing reorg; canonical success clears it. Old published file is retained with its old timestamp, not freshly certified. Baseline-crossing history still needs explicit rebuild/import. Balance alerts explicitly describe total holdings, not certified collectable fees. Evidence: 16/16 ledger tests, zero skipped, TypeScript clean; three new synthetic regressions cover rebinding, publication refusal and discovery-pin mutation. Real provenance remains47,411 imported rows/59 fixedV3 bindings;0new live balance opportunities.

## Service integration

Optional operations.ledgerFile installs the fixed ledger child alongside crank/API/holders; systemd's existing templated unit and Compose's ledger profile use the same environment preparation. The ledger environment is allowlisted, forces SEND=0, excludes signer paths/passwords/send RPC URLs, and exposes only read RPC and state configuration. Configured ledger health is mandatory in /healthz. /status includes crawl errors, publication state, and both canonical coverage markers. Legacy/v3 module declarations must match the separate read-only ledger policy.

The default service has no ledgerFile and does not start an unconfigured crawler. Configure a policy output under the writable state volume after importing a frozen historical snapshot. No operator policy, credentials, dashboard deployment or hosted publication has been created. 25 focused ledger/supervisor/environment tests pass, including real child processes and credential-environment isolation; hosted acceptance remains open.
