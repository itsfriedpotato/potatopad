# GK7 — persistent holder lane

## Counted scope and source provenance

Base integration checkpoint: `0fa99df7d16df912d42bb5fd8824c6ced6a0975a`. Shared holder controls cherry-picked from root `99171901` as local `25fe30cb` (operations holderFile and live holders send gate).

The recorded block24,482,332 census contains3,323 launches and291 distinct nonzero trackers (292 distinct values including the zero address). All291 have nonzero recorded payout assets. This is a bounded subset of the179,386-launch deployment. The fixture contains **zero recorded ShareUpdated logs or per-holder withdrawable observations**; it cannot prove a positive holder payout opportunity. No live RPC, notifications, keys, sends, Forge campaign or chain deployment occurred in this slice. Tests below prove implementation mechanisms, not live acceptance.

Opened and pinned three source files in `GK-7_SOURCES.json`: `ArgusV4RewardTracker6.sol`, `ArgusV4LaunchToken6.sol`, `ArgusV4LaunchToken7.sol`. Both token implementations instantiate RewardTracker6 and clone that tracker implementation. The actual event is `ShareUpdated(address,uint256,uint256)`, not PRD shorthand ShareChanged. Payout proof is emitter-bound `Paid(address indexed user,address indexed destination,uint256 amount)`. `PayFailed` and a successful outer transaction cannot count as payment.

## Implemented behavior

- Migration008 adds immutable source bindings and independent source scan cursors/hashes, durable holder jobs, per-holder amount observations and receipt processing markers. Existing shared `holders` retains former/zero-share holders because they can still have pending rewards.
- Follower batches up to100 tracker emitters sharing a cursor, with one bounded block page per source per tick. It validates emitter/range/duplicates and oldShare continuity. Holder updates and cursor advance commit together. Restart follows the saved cursor; canonical hash mismatch atomically marks that source rebuilding, resets its share values/cursor, and resumes bounded canonical replay from its configured start. Historical candidate addresses, jobs and pending receipts remain.
- Tracker bindings are checked against `token()` and `payoutAsset()` before planning. Cheap reads use the existing Multicall3 reader with per-call failure handling. A failed holder read preserves existing work rather than converting unknown to zero.
- Source balance must be worth at least$1; each payout must be at least$0.25. Payout-asset decimals must agree with the tracker. Quote payouts use existing onchain/fallback pricing; in-kind payout tokens use the actual launch-pool price. There are no hard-coded runtime USD prices.
- `syncDeposit` is planned only when actual payout balance exceeds accountedBalance. `flushBank` requires a positive bank, positive shares and the source contract's minimum-share/time condition. These maintenance calls are independent of the payout value floor and precede payout jobs.
- Distribute batches contain at most40 distinct holders. Each target requires its own positive Paid event with both user and destination bound to the holder and emitter bound to the tracker. A pre-submit eth_call must return positive paidCount/moved amount; the standard sender repeats gas simulation and handles nonce journal, explicit gas, lease, funding floor, replacement and per-target receipt verification.
- Durable `holders` module target strings are separate from GK4's numeric `p6p7` target IDs. Pending journal membership excludes duplicate sends. Partial proofs remove only proved holders and defer unpaid targets; failed/sub-cent observations cannot delete a pending target. Disabled configured sources are withheld without erasing persisted state.
- Portal9 reuses the existing persisted Transfer candidate set, including sold-out holders, reads `Token.pendingOf`/`isExcluded`, applies an exact rounded-up$0.25 raw threshold from QuoteRegistry.priceUsd, and retains P9 event semantics. Complete launchCount coverage and the all-wallet R-CR-7 creator/payee guard run before planning and again before dispatch. Caller-bound proof is rebuilt for the actual chosen holder wallet. No creator claims are scheduled here.

## Process and integration

`src/processes/holder.ts` is a separate always-on service with heartbeat `keeper-holder`; scan, planning and dispatch run independently so a historical scan does not block sending or heartbeat. Portal9 has a separate loop. `KEEPER_SEND=0` plans and observes without opening a signer. Signing requires a unique inventoried `role:holder` keystore; crank/hub keys are refused. WalletLease prevents a second process sharing that wallet against the same store. Its environment must use separate `KEEPER_KEYSTORES` from keeper-crank.

`OperationsConfig.holderFile` points to strict JSON:

```json
{
  "p6p7FromBlock": {
    "<portal6 address>": 20240000,
    "<portal7 address>": 20240000
  },
  "p9": false,
  "intervalMs": 1000,
  "scanSpan": 1000
}
```

The addresses and scan starts are **operator inputs**, not a measured deployment configuration. Starts must cover each portal's tracker history; later starts can omit dormant holders, so production acceptance must validate them. Only the actual two P6/P7 portal addresses are accepted. P9 requires configured P9 deployment bindings in its module params. Existing live send-control `modules.holders` plus the p6p7 mode/send gate controls the holder process; P9 additionally requires modules.p9. Root owns service packaging and exclusive crank/P9-dividend ownership when holderFile is configured. This slice supplies the daemon and runtime API; it does not deploy or start it against production.

API: `new HolderRuntime(store,rpc,policy)`, then `scan(block)`, `plan(block)`, optional `p9(module,deploymentBlock,block,wallet)`, and `dispatch(wallet,submit,p9Module?)`. All runtime observations are available in keeper_runtime keys `holders:scan`, `holders:plan`, `holders:p9`; amounts persist as raw decimal strings. Pricing/RPC failures remain explicit.

## Requirement / test audit map

| Requirement | Test evidence |
|---|---|
| R-HLD-1 separate process/keys | Daemon role check; file-backed simultaneous WalletLease conflict; no signer in monitor path |
| R-HLD-2 persist/restart | File-backed close/reopen source cursor/job restoration; next scan starts previous+1; zero-share holder retained |
| R-HLD-2 emitter correctness | Wrong emitter rejected; Paid emitter/user/destination exact; zero event rejected |
| R-HLD-2 atomicity/reorg | Forced cursor write abort rolls back holder rows; oldShare gap and hash mismatch refuse |
| R-HLD-3 thresholds |999999/1000000 reserve and249999/250000 owed raw boundaries at$1/USDC |
| R-HLD-3 batch40 |81 queued holders produce40/40/1; duplicate/41-holder input refuses |
| R-HLD-3 maintenance | Positive unsynced/banked conditions; zero shares prevent flush; sub-dollar maintenance allowed |
| R-SND per-target proof | One paid/one zero receipt is partial; pending target survives zero observation; only unpaid remains after receipt |
| R-HLD-3 P9 / R-CR-7 | Token pending/exclusion, complete registry refusal, all-wallet guard before scanning/planning; source Transfer follower/semantic verifier reused |

Focused14/14 tests pass, strict TypeScript passes. Broader regression run:238/238 tests across22 suites and20 files, zero failures/skips,10.98 seconds. Log `/tmp/argus-gk7-tests.log`. The shared store migration-count assertion remains root-owned and must change from7 to8 at integration.

## Remaining evidence and operational limits

No positive deployed holder opportunity, live holder set coverage, real-state holder fork payout, process SIGKILL test, under-two-minute process restart measurement or mainnet runtime acceptance is claimed. The file-backed persistence test is not a kill drill. Existing sender tests cover nonce/lease mechanisms; real holder contract execution still needs coordinated local fork evidence when the audit RPC lane is available. The three pinned source files describe supported code, not a fresh bytecode census of all291 deployed trackers.

First backfill is bounded and may span many ticks; status explicitly reports whether all configured source cursors caught up. Known candidates can be paid during backfill. Reorgs rebuild automatically in bounded pages, withholding affected-source planning/dispatch until caught up. Invalid configured history starts remain refused by oldShare continuity checks. The configured price/factory source limitations of GK4 and P9 remain. This work needs two independent adversarial reviews before outward handoff.

## Independent R1 fixes

The production RpcPool rejects generic `request('eth_getLogs')`; the initial isolated follower fakes failed to expose that mismatch. HolderRpc now requires the typed `getLogs` API, and the follower uses it directly, preserving measured range windowing and endpoint failover. New integration test uses the actual RpcPool with fake transports, fails the primary, scans multiple secondary windows, commits a real decoded ShareUpdated vector and resumes its cursor. No external endpoint was contacted.

The holder master gate is now independent of p6p7 (shared root fix ffca14ee). The holder daemon additionally checks the actual source module per action: tracker payouts require p6p7; P9 requires p9 plus configured P9 policy. A P9-only policy is supported without enabling P6/P7. Shared createP9Runtime adapts its request-oriented consumers centrally, including holder Transfer scans.

P9 launch failures are isolated; an unavailable quote/scan on the first launch cannot block later launches. Per-holder read failures likewise remain explicit and do not delete existing queued work. The global complete-registry/all-wallet R-CR-7 guard still fails the whole P9 pass when it cannot be established. Focused suite now17/17 and strict TypeScript passes; broader238-test result above precedes these targeted fixes.


### GK7 second-review recovery fixes

Recorded population remains 3,323 launches / 291 nonzero trackers at block 24482332; zero real holder-event or payable-holder observations. Synthetic holder tests now 19/19, TypeScript clean. A failed cursor validation, endpoint group, or individual source history/decoding transaction is recorded in `holders:scan.errors` and a per-source warning; unrelated groups and valid sources continue. Failed source cursors remain unchanged and `complete` stays false. Two-group endpoint failure plus same-page oldShare gap regressions prove isolation. Receipt reconciliation deletes only jobs observed strictly before the receipt block, retaining newer and equal-block observations for a fresh read; both cases have regressions.

Reorg recovery now automatically rebuilds each affected tracker in bounded pages. Canonical hash mismatch atomically retains the address candidate union while zeroing shares, resetting only the source cursor, and persisting `holders:rebuild:<source>` in keeper_runtime. Jobs and pending journal rows remain intact. Source planning/dispatch is withheld until canonical replay catches the requested head; each page retains oldShare continuity, end-hash validation and transactional cursor checks. Invalid configured history starts remain refused. Normal source failures do not prevent other sources from continuing. No live reorg or deployment acceptance is claimed.

Added synthetic tests: changed canonical history retains former holders plus newly discovered holders; restart preserves rebuild state; another tracker advances; pending jobs/receipts survive; payouts are withheld during rebuild; canonical catch-up alone clears marker; invalid replay start remains rebuilding. Holder tests 21/21 and TypeScript clean.
