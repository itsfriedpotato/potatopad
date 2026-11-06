# Keeper audit step 2, round 2: surfaces (c) crank and (e) registry/quarantine

Reviewer: fresh, skeptical. Branch `codex/argus-gk5` @ `4da52026`, worktree `argus-portal9/keeper`. Read-only on
src/scripts/migrations/soak/deploy. Contract source was read from `argus-portal9-site/contracts-portal9/src` (round 1
said "no contract source in this worktree"; it is in the sibling worktree, and `abi/p9/SOURCES.json` pins the
artifacts to `argus-portal9-w3` at commit `3dab81ac`. I did not diff the two source trees. Treat the contract
citations below as "same design, version unverified").

**Population.** Round 1 had 13 repros (8 in c-crank, 5 in e-registry). After round 2 there are 14. I added 1, for C-1's
historical-payee wedge, and dropped none. Default run: **14/14 skipped**. With `AUDIT_RUN=1`: **14/14 fail**, each
for the stated reason (below). `npx tsc -p tsconfig.json --noEmit` exits 0.

**Arc context used for reachability.** `docs/ARC_FINALITY_2026-10-06.md` was measured on 5 endpoints, 12 samples
each. `finalized == latest`, blocks come about every 0.5 s, and across 42 heights no height had two hashes. That
means single-slot BFT finality: a real reorg needs a consensus failure. The doc's own margin note says it does not
prove a finalized block is never replaced, and the paid endpoint is unmeasured. Every H22 quarantine path (E-1..E-4)
is only reachable through a reorg, or a perceived reorg from an inconsistent endpoint. That is the main reason I
downgrade the E findings.

## Verdict table

| ID | R1 sev | Verdict | Final | One-line evidence |
|---|---|---|---|---|
| C-1 | H | CONFIRMED (extended) | **H** | `module.ts:172` passes all launches to `planner.ts:60-68`. Payees are third-party settable, because `_checkPayee` only refuses `isReserved` protocol addresses (`CreatorRegistry.sol:437-440`, `Portal.sol:713-733`). So one launch fee at `Portal.launch` (permissionless) stops all P9 planning. A historical-payee variant wedges that launch even after Safe recovery. |
| C-2 | H | CONFIRMED | **H** (parts a and c alone are M) | `follower/index.ts:44` orders by `at,key`. `tick` overwrites `at=now` (`:129`), `defer` keeps the old `at` (`:56`), and `crank.ts:189` runs the round robin only with no dirty mark. Poison threshold is K·T ≥ 30 s. Once C-1 is fixed, a griefed launch becomes per-launch poison, so K griefed launches starve everything. |
| C-3 | M | CONFIRMED | **M** | Same root as C-1: 2N eth_calls and N serial awaits per pass. Measured +6.25 s per pass at 150 ms for 45 more launches. Same fix as C-1. |
| C-4 | M | CONFIRMED | **M** | `crank.ts:213-214` `break`, `:111` first-idle lane, `:198-200` ack regardless of sends. Soak: 600 planned against 123 sent; lane 3 sent 0. The seam tests are design-contract tests, not repros (see notes). |
| C-5 | M | CONFIRMED-DOWNGRADED | **L** | `simulation.ts:47-48` simulates at any endpoint's `eth_blockNumber`, with no floor. Real, but the cost is gas only: every P9 kind is a no-op or a revert on re-execution, and the keeper is never payee, so a 0-claim is never activity. It also needs an endpoint lagging several 0.5 s blocks. |
| C-6 + E-1 | L / M | MERGED (one finding) | **L** | There is no quarantine check in `Lane.#submit` (`sender/index.ts:215-261`). P9 in the crank cannot race. P6/P7 can race (the tail and full loops run concurrently with dispatch, `supervisor/crank.ts:31-33`), and so can holders (a separate process). But each needs an Arc reorg, and preflight runs at the canonical head. No funds at risk. |
| E-2 | M | MERGED-INTO A-6 | **L** | It is the same code (`sender/index.ts:465-469`, `:482-484`) and the same defect as A-6. A-6 has no test, so the E-2 tests become A-6's repros. Needs a reorg plus either a drop or a crash in a window of microseconds. Gas only. |
| E-3 | H | CONFIRMED-DOWNGRADED | **M** | Logic confirmed: `p9RecordChange` requires `cause='replaced' && replaced_by=token` (`registry/quarantine.ts:94-95`), so a `moved` row with a changed record has no clear path short of SQL. positionId really does follow mint order. Only a reorg reaches it, and there is no non-reorg path (records are immutable). |
| E-4 | M | CONFIRMED-DOWNGRADED | **L** | Needs 2 reorgs (Q1, then shrink-and-regrow). The operator still files a reasoned request, and the record cleared to is the canonical one. It bypasses a review control, not a safety control. |
| C-7 | L | CONFIRMED | L (fix with C-1) | `crank.ts:196`: any per-launch throw fails the pass and backs it off. Once C-1 is per-launch it is the main amplifier, so it ships with fix (1). |
| C-8 | L | CONFIRMED (latent) | L | `crank.ts:189` falls back to the round robin, then `:198-200` acks. The follower only marks known tokens (`p9/follower.ts:29,54`), so this is latent. |
| C-9, C-10, C-11 | L | spot-checked, agree | L | `crank.ts:205` is checked after planning, and `crank.ts:210` has no `chain_id`. |
| E-5 | L | CONFIRMED | L | `store/index.ts:114` reads `schema_migrations` before `BEGIN IMMEDIATE` (`:121`), and `service.ts:38-47` starts the children together. |
| E-6..E-11 | L | not re-verified beyond reading | L | No change. |

No H or M finding is a false positive. Nothing was dropped, so no test was deleted.

## Per-finding notes

### C-1 (H, confirmed and extended)
- **Was R-CR-7 meant to be a global stop?** No.
  - The PRD defines R-CR-7 (`ARGUS_PORTAL9_PRD_FINAL_v2.19:1028`) as *payee activity*. `lastActive[token]` moves on a self-claim or creator-of-record claim through **that token's escrow** (`CreatorRegistry.markActive`, which only that escrow may call, `:283-288`), or on `heartbeat` by that token's current payee.
  - The keeper guard exists so that a keeper claim on launch X can never count as X's activity and keep X out of CTO.
  - A keeper transaction on launch Y cannot touch X's `lastActive`. The safety property is therefore **per launch**, and the global scope is incidental.
  - GK-7_REPORT.md:72 records the global behaviour as accepted, but gives no reason that requires it.
- **Can a third party trigger it?** Yes.
  - `Portal.launch` is permissionless: its only gates are pause, deadline and fee.
  - The payout config passes to `bind`, and then `_setConfig` → `_checkPayee`. That refuses only zero and `isReserved` (protocol contracts and launch parts). Keeper EOAs are not reserved.
  - So any launcher can name a public keeper address as a WALLET or SPLIT payee. Further paths are a CTO winner through `ctoApply(token, newPayout)`, and a payee change approved by the Safe.
  - Only the Safe (`recoverLeg`) can undo it, so the stall lasts until the Safe acts. Making the keeper the creator of record needs the keeper's own signature, so that path is unreachable.
- **New, round 2: the historical-payee variant is worse than round 1 said.**
  - After the Safe recovers the leg, a closed epoch's `legOwed` still returns the keeper. `Escrow.legOwed` reads the epoch snapshot, and `recoverClosedLeg` exists precisely for this.
  - `planner.ts:163-164` throws, and the cursor write at `module.ts:200` sits after the candidates. So `p9_epoch_cursors` never moves past that page, and that launch throws on every plan, permanently. Via C-7 it fails the whole pass each time; via C-2(b) it is head-of-line poison.
  - The contract says a closed-epoch payee's claim is never activity (R-ESC-5 v2.11, `CreatorRegistry.sol:291-293` comment). So the right behaviour is to skip that leg and advance the cursor, not throw.
  - New test: `AUDIT C-1: a keeper named as HISTORICAL payee on one epoch leg does not wedge that launch`. It fails today with `R-CR-7 keeper is historical payee`.
- The holder process has the identical global call (`holders/runtime.ts:113-114`): every P9 dividend stops.
- **Tests:** both round-1 C-1 tests fail with `R-CR-7 keeper is creator/payee: 0x…103` and `execution reverted`. That is the right reason.

### C-2 (H, confirmed)
- **Sort order and overwrite, verified:**
  - `pending()` is `ORDER BY at,key` (`follower/index.ts:44`).
  - `tick` calls `setRuntime(dirty:…, {token, block, at: now}, now)` (`:129`), which overwrites both `at` and `retryAt`.
  - `defer` keeps `current.at` (`:56`).
  - `take` defers by 30 s before the work (`:47-51`).
- **The head loop runs on its own 1 s timer** (`supervisor/crank.ts:31`), independent of the p9 pass. When T ≫ 1 s, many ticks run per pass, and every one pushes a re-marked launch to the back.
- **(a) Tie and re-mark:**
  - It is real when arrivals exceed service, which is 1 per pass.
  - At 0 ms latency (T ≈ 1 s) service is about 60/min, against 6 trades/min in the soak. So (a) needs hype-level, every-block trading on 2 or more launches.
  - At 150 ms with N = 50 (T = 15.6 s) service is about 3.8/min, below the soak's arrival rate.
  - (a) alone rates **M**.
- **(b) Poisoned head of line:**
  - A launch that is refused (or throws) persistently and is not re-traded keeps its oldest `at` and is retaken every 30 s.
  - K·T ≥ 30 s starves every healthy dirty mark and the round robin (`crank.ts:189`).
  - At a plausible production T: with Railway → Arc at about 55-170 ms (finality doc) and about 55+N serial round trips per pass, T is about 3-15 s, so K = 2-10.
  - Persistent-refusal sources exist today: a failing simulation of a holder claim, a mark-pool candidate, an `application token mismatch` or a basket throw. **And after fix (1), every griefed C-1 launch is one, at the cost of one launch fee each.**
  - So **H stands**, on the combination.
- **(c)** follows from (a) and (b).
- **Tests:** they drive the real `HeadFollower` and fail for the stated reasons. The first gives `B never taken in 10 passes`; the second gives `healthy dirty launch planned at pass never`.

### C-3 (M, confirmed)
- `C-3` fails with `n=5: 10 CreatorRegistry reads (want <= 2)`.
- It shares C-1's fix. It is kept as a separate ID because it is a cost and throughput regression (report M4) even with no griefer.

### C-4 (M, confirmed). Ruling on the missing-module test
- **The defect itself, verified in code:**
  - `break` after the first `submitted` (`crank.ts:213`).
  - `idle()` is `lanes.find` (`:111`), which explains the 1,716 / 248 / 0 per-lane split.
  - The dirty mark is acked when `refused.length === 0`, whatever was sent (`:198-200`). That includes a lane that was not idle (`:193`, where `wallet` falls back to the first crank wallet) and SEND off.
- **Ruling: the two C-4 tests are acceptable as DESIGN-CONTRACT (acceptance) tests, not as repros.**
  - They fail with `ERR_MODULE_NOT_FOUND`, so they cannot tell "the defect is present" from "the seam is named differently".
  - `crank.ts` is a top-level script that cannot be imported, so no runtime repro is possible without editing src.
  - The defect's evidence is the soak measurement plus the code citations. The tests' value is pinning the acceptance contract for step 3: no duplicate target, the pending check honoured, `unsent` reported so the ack can be withheld.
  - Step 3 may rename the seam, but must keep those three assertions.
  - I left them as they are. The skip text and header already say "seam … step 3 may rename it".

### C-5 (M → L)
- **Mechanism verified:**
  - `createP9Verifier.preflight` takes `eth_blockNumber` from whichever endpoint answers and simulates there (`simulation.ts:47-48`).
  - The plan block comes from `rpc.blockNumber()` (`crank.ts:167`), with no high-water anywhere in `pool.ts` (grep shows no monotonic head).
  - Only `state='pending'` blocks a target (`crank.ts:210`).
- **Why L:**
  - **Cost:**
    - `crankBuy`/`crankLiquidity` go to `CrankSkipped` (10-block rate window).
    - Claims, redeem, withdraw and distribute pay 0 or revert.
    - `expire` and `markPool` revert.
    - A 0 creator claim by the keeper is never activity, because the keeper is never payee: that is the R-CR-7 guard.
    - So the cost is one transaction's gas used, plus a no-proof row (alert noise).
  - **Likelihood:**
    - The plan block and the preflight head must both come from an endpoint that lags behind the receipt's block.
    - The time from inclusion to the next submit is about 1-2 s, which is 2-4 Arc blocks.
    - The priority endpoint measured 0 lag.
- It belongs to the same "lagging endpoint" class as A-4 and D-5. Use one fix: a pool-level head high-water. Kept as a distinct ID because it is a different call path.
- **Test:** fails with `preflight simulated at 98 below observed block 100`, the right reason.

### C-6 + E-1 (merged, L)
- **Reconciled:**
  - C-6 is right that P9 inside the crank cannot race. The only P9 quarantine writer is `reanchor`, called from `discover` (`module.ts:39,83-98`) in the same `p9` loop body before `plan`. `p9Reconcile` and `p9Monitor` never quarantine (`reconcile.ts:32-33` throws).
  - E-1 is right that P6/P7 and holders can race:
    - the tail and full scans (quarantine writers) run concurrently with `dispatch` in the same process (`supervisor/crank.ts:31-33`);
    - `runner.ts` reserves row 1, then awaits `priceNow` for later rows (`:25`) before `submit` (`:49`);
    - `#submit` then awaits reconcile, 2 nonce reads, the gas plan and the preflight before `sign` (`sender/index.ts:229-261`).
- **What quarantine protects:** no new work against a launch record the chain may have replaced. Every keeper action is a permissionless crank whose recipients the contract fixes, and the final simulation runs at the canonical head. The worst case is gas, or valid work against the canonical state. No funds are at risk.
- **Why L:** the trigger is a registry reorg on a BFT chain, landing in a sub-second window.
- The fix is cheap and is design (4). Do it anyway, because it is the one choke point that makes the H22 rule hold for every caller.
- **Test:** `E-1` fails with `actual: 'submitted'`, the right reason. It is a design-contract test: the quarantine is committed just before `submit`.

### E-2 (merged into A-6, L)
- The restart variant is exactly A-6. The rebroadcast variant is the same code path one branch later (`:482-484`).
- The header comment (`sender/index.ts:20-30`) deliberately treats a same-raw rebroadcast as harmless. For case (a) the original raw may already be in other mempools, so blocking the rebroadcast does not guarantee non-inclusion.
- Both tests fail with `chain.done = 1`, the right reason. They are kept as A-6's repros; a-sender.test.ts has no A-6 test.

### E-3 (H → M)
- **Code confirmed:**
  - A swap reorg makes the cause `moved` (`module.ts:88`).
  - `fileClear` with no ack aims at the new index. `applyP9Clear` then refuses with "file a new request with --ack-record-change" (`p9/quarantine.ts:77-82`).
  - With the ack, `fileClear` throws, because `p9RecordChange` returns undefined for anything but `replaced`-by-self (`registry/quarantine.ts:94-95,124-125`).
  - Both launches are wedged until someone writes SQL.
- **positionId really follows mint order:** the v4 PositionManager mints ids globally. Token, escrow and hook addresses are CREATE2-predicted from (creator, salt) (`Portal.sol:390-395`), so they survive a reorder and only positionId moves. Scenario 14 in the soak passes only because it is a same-index Q1.
- **Why M and not H:**
  - The only path is a reorg that reorders two launch transactions. There is no non-reorg path: launch records are immutable, `positionId` is fixed at mint, and no admin function rewrites a Portal record.
  - On Arc a real reorg needs a consensus failure.
  - A lying endpoint produces a transient `replaced`, which a later canonical read clears as `sameRecord`. That is not a wedge.
- It stays M rather than L because, inside the H22 system M explicitly commissioned, this is a permanent wedge with no operator path and a misleading hint. The critical alert does fire, so it is not silent.
- **Test:** fails with `--ack-record-change applies only to … same index; this one did not`, the right reason.

### E-4 (M → L)
- Confirmed: the newest-row `p9RecordChange` (`:94`) plus `UPDATE … WHERE token=? AND cleared_at IS NULL` (`p9/quarantine.ts:95`) clears q1 unacknowledged.
- **Why L:** it needs 2 reorgs. The operator still files a request with a reason, and sending resumes on the canonical record.
- **Test:** fails with `state 'applied'`, the right reason.

## Test edits (test/audit only)
- `c-crank.test.ts`:
  - `rig()`'s hook now also receives the call's `to` address. This is a type-compatible extension, and the existing tests are unchanged.
  - **Added** `AUDIT C-1: a keeper named as HISTORICAL payee on one epoch leg does not wedge that launch (cursor advances, leg skipped)`.
  - Relabeled C-5's skip to `AUDIT C-5 (L after round 2): …`.
- `e-registry.test.ts`: skip strings relabeled with the final severity and merges:
  - E-1: `L, merged with C-6`;
  - E-2: `L, merged into A-6`;
  - E-3: `M`;
  - E-4: `L`.
- The `const RUN = process.env.AUDIT_RUN === '1'` / `{ skip: RUN ? false : 'AUDIT …' }` pattern is kept everywhere.
- **Deleted:** none, because no finding was dropped.
- **Verification:**
  - default run: 14 skipped;
  - `AUDIT_RUN=1`: 14 fail, each for its stated reason;
  - `tsc --noEmit`: exit 0.

## Final fix designs

### (1) Per-launch fault isolation in planning (C-1, C-3, C-7, and C-1's historical variant)
- **`P9Planner.assertWallets(l, block)`:**
  - Reads `creatorOfRecord(l)` and `payeesOf(l)` for **that launch only**, still against every keeper wallet. The all-wallet property is kept; only the all-launch scope goes.
  - Cache it per token and invalidate on that token's CreatorRegistry dirty mark. The head follower already watches the token-keyed registry events.
- **On a violation:**
  - persist `p9:blocked:<token>` = {block, creator, payees, which wallet};
  - raise a **critical** `p9:r-cr-7:<token>` alert;
  - `plan` returns `{actions: [], refused: [{target: '*', reason: 'R-CR-7'}], blocked: true}` instead of throwing.
  - Round robin and dirty selection skip blocked tokens cheaply, and ack their dirty marks once the block is persisted.
  - Re-check on that token's registry dirty mark.
- **Historical payee in `creators()`:** skip that leg, record it in `refused` with reason `R-CR-7 historical`, alert once, and **still advance the epoch cursor**. A closed-epoch claim is never activity (R-ESC-5), and the keeper must simply not claim it.
- **`crank.ts` p9 body:**
  - Wrap followHolders → observe → plan for the selected launch in try/catch.
  - Record `{at, error}` under `p9:plan:<token>`, and alert `p9:plan-error:<token>`: warn after 3 consecutive failures, critical after 30 min.
  - The loop itself does not fail.
  - Same pattern as `P9MonitorRunner.pass`.
- **Boot and daily:** an all-launch sweep that blocks and alerts but never throws.
- `holders/runtime.ts:113-114` gets the same per-launch change, inside its existing per-launch try.
- **Acceptance:**
  - the 3 C-1 tests and C-3;
  - soak `cr7-grief` and `cr-read-revert`: the other launches' sends/min within ±10 %, critical alert within 1 pass.

### (2) Fair dirty scheduling (C-2)
- **The dirty value carries `since`:** the first mark time after the last ack.
  - `tick` merges: `since = current?.since ?? now`, `block = to`, and it keeps `retryAt` and `failures` when they are present.
  - It does not overwrite them: today's overwrite also silently cancels a deliberate backoff.
- **Order:** `ORDER BY coalesce(json_extract(value,'$.retryAt'), json_extract(value,'$.since')), key`.
  - A re-mark never moves a launch back.
  - A retried launch queues by its retry time, behind marks that have waited longer.
- **Per-launch backoff on refusal or throw:** `retryAt = now + min(10 min, 30 s · 2^failures)`, with an alert `p9:plan-refused:<token>` after 5 in a row. A refusal that is a fixed property of the launch (R-CR-7 block, quarantine) is parked by fix (1) and not retried here.
- **Guaranteed round-robin share:** every 4th pass, or whenever the next round-robin launch's last `p9:plan:` is older than 2·N·T, run the round robin even when dirty marks are ready.
- **Metrics:** `p9:dirty-oldest-age` and `p9:plan-oldest-age`, alerting at more than 10 min and more than 2·N·T.
- **Acceptance:** both C-2 tests; soak `skewed-trades`, where every launch is planned at least once per 2·N·T and the hot launches get at least 1 send per 5 min.

### (3) Multi-lane, duplicate-safe dispatch (C-4, with the C-5 interaction)
- **Extract** `dispatchP9Plan({actions, lanes, isPending, skip}) → {submitted, unsent}` from `crank.ts:207-219`.
- **Selection and claiming:**
  - Take all idle eligible lanes, ordered by least recently used, not `find`.
  - For each action, **synchronously, before any await:**
    - skip it if its target is in the pass-local `claimed` set, or `isPending(target)` (the journal query, now with `AND j.chain_id=?`, C-10);
    - otherwise add it to `claimed`, then hand it to the next free lane.
  - Release the claim on `refused` / `dropped`.
  - The wallet lease already guarantees one crank process per wallet. A DB reservation like `Planner.reserve` is only needed if P9 dispatch ever spans processes.
- **One in-flight action per (escrow or router target, launch):** sibling actions planned at the same block are simulated without each other, so serialise same-escrow work and parallelise across launches and escrows.
- **Skip a target whose newest `included` row has `block >` the plan block.** This is the cheap guard for C-5.
- **Lane outcomes:** `underfunded` defers that lane and moves on to the next lane; `busy` stops using that lane for this pass (C-9).
- **Dirty handling:** ack only when `refused` and `unsent` are both empty, and the pass actually had a lane and SEND on. Otherwise re-arm for the next pass (`retryAt = now`), not 30 s.
- **Acceptance:**
  - the 2 C-4 contract tests;
  - soak `lat150-n5`: at least 15 sends/min, drain within 140 s, every lane above 0;
  - chaos `multi-lane-dup`: 0 duplicate targets per inclusion.

### (4) Quarantine at the sign and broadcast choke point (C-6 + E-1, A-6 + E-2, defence in depth for E-3 and E-4)
- **New work:** in `Lane.#submit`, after `#preflight` and immediately before `signer.sign`, evaluate `journalWorkQuarantined(db, {module, to_addr: a.to, targets: a.targets, proof: a.proof})`.
  - It is the same predicate `#replace` uses, and it counts an unreadable row as quarantined.
  - If it is true, refuse with a new `RefusalReason` `'quarantined'`.
  - Re-evaluate it inside the transaction that runs `journal.insert`. If it flipped between sign and insert, discard the signed bytes unsent, as the lease-lost path at `:262` already does.
  - Callers requeue with a long delay. The P6/P7 runner currently requeues refused work after 1 s, so add a `quarantined` → `+1h` mapping.
- **Existing rows** (`#resolveNonce` step 3):
  - before both `broadcasts === 0` (the first broadcast after a restart) and the `!visible` rebroadcast, evaluate the same predicate (plus the semantic preflight for `broadcasts === 0`, per A-6);
  - if quarantined, go to `#replace`, which already substitutes a 0-value cancel;
  - for a row that was never out (`broadcasts === 0` and no send status), the cancel may be signed at the original price, because no node has seen the original;
  - when the original may still be propagating, alert `quarantined-work-may-land:<hash>`, because a cancel without a bump cannot beat it.
- One choke point covers P6/P7, holders and P9, whatever loop or process structure fix (3) introduces. It makes C-4 item 5 ("recheck quarantine at submit") automatic.
- **Acceptance:** E-1 and both E-2 tests; metric `keeper_quarantined_sends_total` = 0.
- **E-3 and E-4 are separate, in the registry module, and both M/L:**
  - generalise Q1 to "the token is recorded now at index X with a record different from the **oldest** active quarantine row's record";
  - bind the ack hash to that current record at index X;
  - clear only when the fresh record equals either the oldest active record, or the acknowledged hash.
  - This one rule fixes both E-3 (moved and re-recorded) and E-4 (the newest-row bypass), and makes the crank's refusal hint match what filing accepts.
