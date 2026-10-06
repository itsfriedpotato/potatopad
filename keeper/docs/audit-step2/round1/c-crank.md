# Keeper audit step 2, surface (c): crank planning and throughput

Branch `codex/argus-gk5` @ `4da52026`, worktree `argus-portal9/keeper`. I read every file cited here on this branch.
Repro tests: `keeper/test/audit/c-crank.test.ts`. 8 tests. By default all 8 skip. With `AUDIT_RUN=1` all 8 fail on
current code, each for the stated reason (verified). `npx tsc -p tsconfig.json --noEmit` is clean.

**Population (COUNT THE INSTANCES):**
- **Code:** 1 P9 crank pass function (`src/processes/crank.ts:165-220`) and 1 P9 sender call site (`crank.ts:212`).
  P9 planning has 1 entry point (`P9Module.plan`, `src/modules/p9/module.ts:162`). There are 2 all-launch
  `assertWallets` callers: `module.ts:172` and `src/modules/holders/runtime.ts:114`.
- **Runtime evidence:** the soak logs in `soak/runs/*/keeper.log`, counted from the `p9-plan` lines:

  | Run | Passes | Passes/h | Distinct tokens | Actions planned |
  |---|---|---|---|---|
  | `soak-2h` | 6,947 | | 20 | 2,904 |
  | `scale-n5` | 702 in 0.200 h | 3,502 | | |
  | `scale-n50` | 775 in 0.224 h | 3,460 | | |
  | `lat150-n5` | 135 | | | 600 (4.4 per pass), against 123 sends |
  | `lat150-n50` | 137 | | | 451 |

  - `soak-2h`: 444 passes had more than 1 action.
  - `lat150-n5`: 113 of 135 passes had more than 1 ready action, and only 1 was sent per pass.
  - `p9-plan` refused counts: **0 in every soak line.** The mocks never produce a refusal, so the soak could not
    exercise C-2(b).
- **The core `Planner`** (`src/core/planner/index.ts`) is P6/P7 only (`reconcileJournal` filters `module='p6p7'`,
  line 113). P9 does not use it. Its reservation pattern (`reserve`, line 90) is the model I propose for C-4.

---

## Findings

### C-1 (H): one launch's R-CR-7 read stalls P9 planning for every launch, and the only alert is a generic warn up to 1 h later

- **Where:**
  - `src/modules/p9/module.ts:169-172` calls `p.assertWallets(launches, block)` with `p.store.launches()`, which is
    all active launches.
  - `src/modules/p9/planner.ts:60-69` throws on the first launch whose `creatorOfRecord`/`payeesOf` is a keeper
    wallet, or whose read fails.
  - Same pattern in the holder process: `src/modules/holders/runtime.ts:114`.
- **Trigger** (either of):
  - (a) any launch names a keeper wallet as creator or payee;
  - (b) `creatorOfRecord` or `payeesOf` reverts or fails for any one token.
- **Reachability of (a):**
  - The CreatorRegistry ABI exposes `bind(token, config, launcher)`, `requestPayoutChange`/`approvePayoutRequest`,
    `recoverLeg`, `recoverClosedLeg` and `ctoApply(token, newPayout)`. These were listed from
    `abi/p9/ArgusV6CreatorRegistry.json`.
  - Keeper wallets are public: they are on-chain senders.
  - Unless the contract refuses keeper addresses as payees, **a launcher or creator can stall all P9 cranking at
    will.** No contract source is in this worktree, so whether the contract refuses keeper addresses is unverified.
- **Impact:**
  - `plan()` throws for every launch, so every P9 pass fails at `crank.ts:196`. No P9 sends happen for any launch.
    `loop()` backs off 2→4→…→60 s (`src/core/supervisor/index.ts:16-20`).
  - Discovery, holder follow and `observeP9Lanes` still run *before* the throw, and `p9:discovered-at` /
    `p9:followed-at` are written first (`crank.ts:177,191`). So `census-stale` and `tail-stale`
    (`src/core/alerts/engine.ts:30-31`) stay green.
  - The only signals:
    - a `loop-failed` log line;
    - `targets-stale` (warn, `engine.ts:29`). It fires only when the stalest `p9:plan:<token>` ages past 1 h
      (`status.ts:52`), so **up to about 1 h of silent global stall.** No alert names R-CR-7 or the token.
- **Design note:** `docs/GK-7_REPORT.md:72` accepts that "the global … all-wallet R-CR-7 guard still fails the whole
  P9 pass when it cannot be established". "All-wallet" (every keeper wallet) is the safety property. "All-launch" is
  not:
  - every P9 send comes from one launch's plan, plus router-level and desk singletons, which pay no creator;
  - the historical-payee check is already per launch (`planner.ts:163-164`).
- **Repro:** `AUDIT C-1: a keeper wallet named as payee of ONE launch does not stop plan() for any other launch`, and
  `AUDIT C-1: a reverting creatorOfRecord read for ONE launch does not stop plan() for any other launch`.
  - Today they fail with `R-CR-7 keeper is creator/payee: 0x…103` and `execution reverted`.
  - The first test also asserts that the poisoned launch itself is still refused.
- **Fix (design):**
  - In `plan(l)`, read creator and payees for `l` only, keeping all keeper wallets.
  - On a violation, refuse that launch only:
    - persist `p9:blocked:<token>` with the evidence;
    - raise a **critical** `p9:r-cr-7:<token>` alert;
    - make round-robin and dirty selection skip blocked launches cheaply;
    - re-check on that token's CreatorRegistry dirty marks (the head follower already watches the 13 token-keyed
      CreatorRegistry events, `src/modules/p9/follower.ts:13`).
  - Treat a read error as a per-launch plan error (see C-7), never a global one.
  - Keep a boot-time all-launch sweep that alerts and blocks, but does not throw.
  - Apply the same change to `holders/runtime.ts:114`.
- **Verification:**
  - The 2 tests above.
  - **Soak scenario `cr7-grief`:** at T+10 min the mock CreatorRegistry sets lane-0's address as the payee of launch
    #3.
    - Pass: critical alert within 1 pass.
    - Pass: launch #3 gets 0 sends from then on.
    - Pass: the other launches' sends/min stay within ±10 % of the 10 min before.
    - Pass: `targets-stale` does not fire for them.
  - **Scenario `cr-read-revert`:** the proxy returns a revert for `creatorOfRecord(token#2)`. Same metrics.

### C-2 (H): dirty-queue ordering starves launches, which can stop the round robin entirely

- **Where:**
  - `src/core/follower/index.ts:44` orders ready marks by `ORDER BY at,key`.
  - `at` is the `keeper_runtime.at` column. `tick` overwrites it with `now` on every new event for the token
    (`follower/index.ts:129`, via `setRuntime`, `src/core/api/observations.ts:12-13`).
  - `defer` preserves the old `at` (`follower/index.ts:56`).
  - `crank.ts:183-189` serves a ready dirty mark in preference to the round robin. `crank.ts:201-202` re-defers the
    mark by 30 s whenever `plan.refused.length > 0`.
  - `take()` itself defers 30 s before work (`follower/index.ts:47-51`), so a launch whose plan *throws* behaves the
    same as a refused one.
- **Three mechanisms, all from that ordering:**
  - **(a) Tie or re-mark starvation.**
    - Launches marked in the same tick share `at`, so the lower address always wins.
    - A launch re-marked before its turn goes back to the end of the queue. Any launch that trades more often than
      once per queue cycle (dirty launches × pass time) is **never** planned through the dirty path.
    - These are the busiest launches, which hold the most fees.
  - **(b) Poisoned head of line.**
    - A launch with a persistent refusal or throw keeps its *original* `at`, so it is always the oldest ready mark.
    - It is retaken every 30 s. With K such launches and pass time T, once K·T ≥ 30 s every pass serves a poisoned
      launch: the healthy dirty marks and the round robin never run.
    - Thresholds from the report's measured pass times:
      - 0 ms latency (T ≈ 1.04 s start-to-start): K ≥ 29;
      - 150 ms latency, N = 5 (T = 9.3 s): **K ≥ 4**;
      - 150 ms latency, N = 50 (T = 15.6 s): **K ≥ 2**.
  - **(c) The round robin runs only when no dirty mark is ready** (`crank.ts:189`).
    - At 150 ms with N = 50: dirty arrivals at the soak load (6 trades/min, about 1.5 per 15.6 s pass) exceed
      service (1 per pass). Once the backlog builds, no pass is left for the round robin.
    - So time-based work on launches without `FeeBooked` is never planned: desk `expire`
      (`planner.ts:218`, timestamp-based), crank rate windows reopening (`planner.ts:90`), creator epoch rollover
      and non-fee accruals.
    - The report's "a non-dirty launch is planned once every ~13 min" (M2) holds only while dirty marks are scarce.
      Under this load the bound is gone.
- **Measured runs did not show it.** `lat150-n50` planned all 50 tokens 2–5 times in about 35 min, with trades
  spread evenly, and the mocks never refuse. The repro shows the mechanism deterministically.
- **Impact:** an indefinite stall of the busiest launches, or of all healthy launches, with no specific alert:
  - while any launch has refusals, `targets-stale` is *already* firing, because `known` is false for it
    (`status.ts:30,52`), so the stall adds no new signal;
  - nothing measures dirty age.
- **Repro:**
  - `AUDIT C-2: two launches that trade every block are both planned (no key-order tie starvation)`. Today launch A
    is taken 10/10 and B 0/10.
  - `AUDIT C-2: refused/throwing dirty launches do not starve a healthy dirty launch (15 s passes, 2 poisoned)`.
    Today it runs P1, P2, P1, …, and the healthy launch is never planned.
  - Both drive the real `HeadFollower.tick/take/defer/ack` with crank.ts's ack/defer rule.
- **Fix (design):**
  - Store `since`, the first mark time after the last ack, in the dirty value, and preserve it on re-mark.
  - Order ready marks by `coalesce(retryAt, since)`, so a retried mark queues behind marks that have waited longer,
    and a re-mark never moves a launch back.
  - Back off repeated refusals or throws per launch exponentially (30 s → 10 min cap), and alert
    `p9:plan-refused:<token>` after 5 in a row.
  - Guarantee the round robin a share: every k-th pass (for example k = 4), or whenever the next round-robin launch's
    last plan is older than a bound, run the round robin even if dirty marks are ready.
  - Publish `p9:dirty-oldest-age` and `p9:plan-oldest-age` and alert on them.
- **Verification:**
  - The 2 tests above.
  - **Soak scenario `skewed-trades`:** N = 50, 150 ms latency. 2 hot launches trade every block, and 2 launches have
    a holder whose `claimDividendsFor` always fails simulation (mock flag).
  - Metrics:
    - every launch planned at least once per 2·N·T;
    - p99 dirty age < 2 × (dirty launches × T);
    - hot launches get ≥ 1 send per 5 min while work is owed.

### C-3 (M, report M4 confirmed): plan() costs 2N eth_calls and N serial round trips per pass

- **Where:** `module.ts:172` → `planner.ts:61-68`.
  - The loop awaits each launch in turn (`for … await Promise.all([creator, payees])`).
  - Also `holders/runtime.ts:114`.
- **Measured:**
  - per pass, eth_call is 50.5 at N = 5 (176,768/h ÷ 3,502) and 169.0 at N = 50 (584,767/h ÷ 3,460);
  - Δ = 118.5 for 45 launches: 90 from assertWallets, and about 28 from monitor per-launch reads amortised;
  - pass time at 150 ms: +6.25 s for +45 launches (report M2).
  - Code-level serial round trips per pass: about 30 fixed + N (assertWallets) + 2H (dividends, serial per holder) +
    A (one simulateV1 per candidate) + about 9 (submit). That matches the report's "55 + N".
- **Repro:** `AUDIT C-3: plan() issues O(1) creatorOfRecord/payeesOf reads per pass, independent of launch count`.
  Today: 10 reads at n = 5 and 100 at n = 50.
- **Fix:** the C-1 scoping. If the 2 reads per pass matter, cache per token and invalidate on that token's
  CreatorRegistry dirty mark, or after 1 block.
- **Verification:**
  - CreatorRegistry reads/h ≤ 2 × passes/h (≤ 7k/h) at any N;
  - at 150 ms, pass time at N = 50 within 1 s of N = 5.

### C-4 (M, report M2 confirmed and refined): one send per pass, idle lanes unused, and the dirty mark is acked before its work is sent

- **Where:**
  - `crank.ts:207-219`: `break` on the first `submitted` (213-214).
  - `crank.ts:111`: `idle()` is `lanes.find(...)`, so the first idle lane is always preferred. That explains the
    1,716 / 248 / 0 per-lane split: lane 3 is used only when lanes 1 and 2 are both unresolved.
  - `crank.ts:198-200`: the dirty mark is **acked when the plan had no refusals, regardless of what was sent.** This
    happens when only 1 of k actions was sent, when no lane was idle (`wallet` falls back to the first crank wallet,
    193), or when sending is off.
  - The unsent k−1 actions then wait for the next `FeeBooked` or the round robin, which C-2 can starve: work is
    effectively stranded.
- **Measured:** `lat150-n5` had 4.4 ready actions per pass against 1 send per pass (600 vs 123). The backlog took
  347 s to drain. `lat150-n50` did not drain in 20 min.
- **Repro (seam):**
  - `AUDIT C-4: a pass with 3 idle lanes and 3 ready actions on 3 launches submits 3, one per lane`.
  - `AUDIT C-4: multi-lane dispatch never sends one target twice and reports unsent work so the dirty mark is kept`.
  - crank.ts is a top-level script and cannot be imported. So the tests specify the extraction seam
    `src/modules/p9/dispatch.ts` → `dispatchP9Plan({actions, lanes, isPending, skip?}) → {submitted, unsent}`.
    Step 3 may rename it.
  - Today both fail with "no extracted P9 dispatch seam".
- **What multi-lane needs to stay duplicate-safe:**
  1. **Per-target claim before any await.**
     - Today the pending check (`crank.ts:210`) and `journal.insert` (`src/core/sender/index.ts:264`) are about 9
       awaits apart (reconcile, 2 nonce reads, gas plan, assertFunded, preflight, sign).
     - That is safe only because P9 submits are strictly serial in one loop.
     - With concurrent lane submits, keep a pass-local claimed-target `Set`, checked and added synchronously before
       `lane.submit`, and released on refusal. Alternatively, mirror `Planner.reserve`
       (`core/planner/index.ts:90-93`) with a DB reservation.
     - The wallet lease already guarantees one crank process.
  2. **One in-flight action per (target contract, launch).**
     - Actions planned at the same block are simulated independently. Preflight (`simulation.ts:47-51`) simulates
       at head and does not include a sibling pending transaction.
     - So two same-escrow actions in one block can turn the second into a no-proof. That is gas only, not funds.
     - Parallelise across launches and escrows. Router-wide targets (`router:redeem:<quote>` and others) are
       already deduped by target string.
  3. **Keep these as they are:** one action per lane (lane busy until resolved, `sender/index.ts:233`); `underfunded`
     → defer that lane and continue with the others.
  4. **Skip a target whose newest `included` journal row has `block >` the plan block.** See C-5.
  5. **Recheck quarantine at submit** (C-6) if planning and submitting are ever split across passes.
  6. **Dirty handling:** ack only when `unsent` and `refused` are both empty. Otherwise defer to the next pass, not
     30 s.
  - Optional: with idle lanes left over, plan the next dirty launch in the same pass.
- **Verification:**
  - **Soak `lat150-n5`:** sends/min ≥ 15 (today about 6), backlog drain ≤ 140 s (today 347 s), no lane at 0 sends
    while backlog > lanes, duplicates 0, mock `noops` 0.
  - **`lat150-n50`** drains within 20 min.
  - **New chaos `multi-lane-dup`:** 3 lanes, the same router target planned by 5 launches with the same quote, a
    300-item burst. Pass: exactly 1 transaction per target per inclusion.

### C-5 (M): preflight can simulate at a lagging endpoint's head and re-send work already included

- **Where:**
  - `src/modules/p9/simulation.ts:47-51`: `preflight` uses a fresh `eth_blockNumber` from whichever endpoint answers,
    with no floor.
  - `crank.ts:166-167`: the plan block also comes from `rpc.blockNumber()`, with no high-water.
  - `crank.ts:210`: only `state='pending'` blocks a target. `included` is terminal (`src/core/journal/index.ts:10`).
- **Trigger:**
  - 2 or more endpoints, and the endpoint serving the p9 pass and preflight lags by 1 block or more.
  - The dispatch loop marks row X `included` from a receipt found on the leading endpoint. The next pass plans at the
    lagging block (X still owed there), sees X as not pending, and preflight on the lagging head proves X again.
  - The lane signs a duplicate.
- **Impact:** a duplicate send (`maxGas × price` reserved, gas used charged). The second execution finds nothing owed:
  no-proof, `CrankSkipped`, or a 0 claim. No double payment is visible in any action kind I read, so impact is gas
  plus a misleading no-proof row.
- **Status:** not seen in the soak, which mostly ran single-endpoint. `chaos-2ep` had 1 endpoint down or flaky, not
  lagging.
- **Repro:** `AUDIT C-5: final-gas preflight never simulates below the highest block the P9 reader already used`.
  The reader reads at block 100, then preflight's `eth_blockNumber` returns 98. Today it simulates at 98, proves, and
  does not refuse.
- **Fix (design):**
  - The P9 runtime wraps its `ReadRpc` (`runtime.ts:49`) with a monotonic high-water: the maximum block tag used by
    any read, plus the plan block. Preflight refuses (`rpc-lagging`, retry next pass) when the head is below that
    high-water.
  - Also apply C-4 item 4 (skip a target with an included row newer than the plan block).
  - Optionally, the pool keeps a per-endpoint head high-water and does not route block-pinned reads to an endpoint
    below it.
- **Verification:**
  - the test above;
  - **chaos `lagging-endpoint`:** 2 endpoints, the preferred one 3 blocks behind for 5 min under steady load. Pass:
    duplicates 0, and no included keeper transaction with a no-proof verdict.

### C-6 (L): Lane.submit has no P9 quarantine gate (defence in depth)

- `sender/index.ts:215-279` never checks quarantine. Only `#replace` does (`journalWorkQuarantined`, line 524).
- **Safe today:**
  - the only in-process P9 quarantine writer is `discover()` → `reanchor` (`module.ts:83-98`, the sole caller of
    `quarantineP9Position`; checked with grep);
  - it runs earlier in the same serial pass (`crank.ts:168`), and `plan()` rechecks (`module.ts:167`);
  - `reconcileP9` only throws (`src/modules/p9/reconcile.ts:32-33`).
- **Becomes a bypass** under any design that plans in one pass and submits in another, or with concurrent lanes.
- **Fix:** in `#submit`, for module p9, refuse when `journalWorkQuarantined(db, {module, to_addr, targets, proof})`.
- **Verification:** a unit test quarantines between `plan` and `lane.submit`, then asserts the submit is refused.

### C-7 (L): any per-launch plan error aborts the pass silently

- **Throw sites** (examples):
  - `application token mismatch` (`planner.ts:217`);
  - `basket has no constituents` / `unknown quote kind` (`planner.ts:191,193`, which hits every launch sharing that
    quote);
  - historical payee (`planner.ts:164`);
  - a read failure in `cranks`/`dividends`/`treasury`.
- **Each one:**
  - escapes `crank.ts:196`;
  - writes no `p9:plan:<token>`;
  - raises no launch alert;
  - counts as a loop failure (backoff), even though the next pass, with the next launch, would succeed.
- `P9MonitorRunner.pass` already shows the right pattern: per-target `run()` with `p9:monitor-error:<target>`
  (`src/modules/p9/monitor-runner.ts:21-28`).
- **Fix:** try/catch around followHolders/observe/plan for the one launch, record `{at, error}` under
  `p9:plan:<token>`, and alert `p9:plan-error:<token>` (warn after 3, critical after 30 min). The loop itself does
  not fail.

### C-8 (L): a dirty mark can be acked by another launch's plan

- `crank.ts:189`: if `dirty.token` is not in `launches()`, the code falls back to the round-robin launch. Then
  `crank.ts:198-200` acks the dirty mark after planning a *different* launch.
- Quarantined tokens are handled (185-188). I found no other path that leaves a dirty mark for a non-active token, so
  this is latent.
- **Fix:** if no match, ack or delete only when the token is unknown; never plan a substitute against that mark.

### C-9 (L, cost): full pass every ~1 s even when idle; planning runs with no idle lane or with send off; busy lanes retried per action

- **Measured:** about 3,460–3,500 passes/h at 0 ms. Code: `crank.ts:166-197` runs discover, follow, observe and plan,
  including one simulateV1 per candidate, before checking `lane`/`control` at 205.
- **Per-action retries:** when p8 takes the lane (`crank.ts:153-158`), each remaining P9 action calls `lane.submit`.
  Each call runs `#reconcile` before refusing `busy` (`sender/index.ts:231-233`).
- **Fix:**
  - a per-launch replan floor (dirty: next pass; clean: ≥ 30 s);
  - when no lane is idle, plan only for dirty bookkeeping, or skip;
  - stop the action loop on `busy`.

### C-10 (L): the pending-target query is not chain-scoped

- `crank.ts:210` does not filter `j.chain_id`.
- It is harmless with 1 chain per DB, but a rehearsal or imported row from another chain would block a target
  forever.
- **Fix:** add `AND j.chain_id=?`.

### C-11 (L, H1 refinement): stranded targets have no age alert

- The rule "skip a target pending in any journal row" (`crank.ts:210`) is **correct**: a pending row may still mine,
  and the journal header (`journal/index.ts:19-25`) explains why re-signing it elsewhere is the double send. The
  stranding in `chaos-1`/`chaos-2` belongs to H1 (sender), not to the skip rule.
- **Gap:** H1's wedged rows raise only a `stuck` warn (`sender/index.ts:510-512`), and nothing alerts on how long a
  P9 target has been blocked.
- **Fix:** `p9:target-blocked:<target>` goes critical when the oldest pending row holding it is older than 10 min.

---

## Report findings: verdicts

| Report item | Verdict | Evidence |
|---|---|---|
| **M4** | **Confirmed, and refined to a liveness High (C-1)** | `module.ts:172`, `planner.ts:60-69`, also `holders/runtime.ts:114`. Measured split above. |
| **M2** | **Confirmed** | `crank.ts:213-214` `break`; `crank.ts:111` first-idle selection explains lane 3 = 0. |

Refinements to M2:

- the dirty mark is acked before its work is sent (C-4);
- the round robin's "~13 min" bound does not hold under dirty load (C-2c).

Report optimisation candidates on my surface:

| # | Candidate | Verdict |
|---|---|---|
| 1 | Scope `assertWallets` | Agree. This is C-1/C-3. |
| 2 | Multi-lane dispatch | Agree, with the 6 duplicate-safety conditions in C-4. |
| 3 | Batch reads | Agree. The serial structure is `for … await` in `planner.ts` (`dividends` 132-138, `creators` 148-167, `treasury` 196-202, `desk` 207-220) and `module.ts` `plan` 184-199 (one simulateV1 per candidate, serial). |
| 5 | Header cache | Partly. `discover()` reads `header(block)` before and after the page **on purpose** (`module.ts:41,44`, block-change detection), and so do followHolders (153/155) and the follower (99/120). Only the cross-step repeats are cacheable, about 3 of 7 per pass: plan's `header(block)` (module.ts:173), and followHolders' `header(end)` when `end == block`. |
| 6 | Escrow dedupe | Agree. `laneBudget[1,3,4]` is read by both `observeP9Lanes` (`status.ts:18`) and `reader.state` (`read.ts:110`) in the same pass at the same block. `owedTreasury` is read by `observeP9Lanes` and `treasury()` (`planner.ts:173`). |
| 9 | launchCount / getCode | Agree. `crank.ts:178` re-reads the `launchCount` that `discover()` just read (`read.ts:57`). `getCode` runs every pass (`read.ts:54`). |
| 11 | Head follower: one getLogs per block | Agree. `follower/index.ts:104-106`, `p9/follower.ts:31`: 19 watches. Merging needs client-side routing by (address, topic0), which `tokens()` already does by address and topic. |

---

## Rejected hypotheses (with evidence)

| Hypothesis | Rejected because |
|---|---|
| Same action sent twice in one pass | `plan()` dedupes by target (`module.ts:183-188`), and the loop breaks after the first submit (`crank.ts:213`). |
| Duplicate across passes through the pending window | `journal.insert` happens before broadcast (`sender/index.ts:264-271`), inside the same awaited `lane.submit`. The next pass's `crank.ts:210` sees the pending row. A cancel replacing work carries the same targets (`sender/index.ts:563`), so the target stays blocked. The exception is C-5. |
| p8 and p9 loops sharing a lane cause a duplicate | `Lane.submit` is serialised (`#serial`, `sender/index.ts:212`) and refuses `busy` when the wallet has a pending row (line 233). The two modules have disjoint targets. Cost only (C-9). |
| Quarantine set between plan and submit is bypassed | Unreachable in process today (C-6 gives the reasons). The replace path also cancels quarantined work (`sender/index.ts:524-533`). Kept as C-6 (L) for future designs. |
| Sending while KEEPER_SEND=0 | Lanes are built only when `cfg.send` (`crank.ts:76-93`). With none, `idle()` is undefined and the pass returns at 205. Lane and signer gates are independent (`sender/index.ts:219,261`). |
| Key leak through planning | The planner and crank pass never touch the signer. The pass logs only token, block and counts (`crank.ts:204`). |
| Unbounded memory | The follower's `indexed`/`tokens` are cleared each `watches()` (`p9/follower.ts:25-26`). `deferredWallets` is bounded by the wallet count (`crank.ts:108`). Per-token runtime keys (`p9:plan:`, `p9:lanes:`, `dirty:`) are bounded by registry size, and dirty keys are deleted on ack. There are no per-pass growing maps. Soak RSS was flat (275 MiB in the 2nd half). |
| A launch whose plan always throws blocks the round robin | No. `launchIndex++` is evaluated before `plan` (`crank.ts:189`), and the next successful pass resets backoff (`supervisor/index.ts:16`). The dirty-path variant is real and is C-2(b). |
| Stale plan block versus send block lets done work be re-sent | Preflight re-simulates at a fresh head at the final gas (`simulation.ts:47-51`) and refuses no-proof. Only a lagging endpoint defeats it (C-5). |
| `launchIndex` overflow | It increments about 3.5k/h, far below 2^53. |

---

## RPC calls per hour after the proposed fixes (code-level count, cross-checked)

**Model:** 0 ms latency (the worst case for rate), P = 3,480 passes/h (measured 3,460–3,502), 3,600 blocks/h.
Monitor share is derived from the n5/n50 delta (about 18.3 eth_call per launch per 30 s monitor pass, 120 passes/h,
plus about 15 fixed), and is left unchanged. It is outside my surface.

**Fixes applied:**
- C-1/C-3: 2 CreatorRegistry reads per pass;
- #6: −4 duplicate escrow reads per pass;
- #9: −1 launchCount and −getCode;
- #5 (cross-step only): 7 → about 4 headers per pass;
- #11: 1–2 getLogs per block.

| Method | 5 launches | 50 launches | 500 launches |
|---|---|---|---|
| eth_call, crank: 33.9 per pass (36.9 fixed − 5 + 2) | 118k | 118k | 118k |
| eth_call, monitor (unchanged) | 12.8k | 111.6k | 1,100k |
| eth_getLogs (follower 3.6–7.2k + holder scan ~3.5k + catch-up ~1.6k) | ~10k | ~10k | ~10k |
| eth_getBlockByNumber (crank ~13.9k + follower 10.8k + monitor) | 31k | 50k | 245k |
| eth_blockNumber | 8.9k | 8.9k | 8.9k |
| send path (getBalance, simulateV1, nonce, receipts, accessList, gasPrice, sendRaw, chainId; about 900 sends/h) | 15k | 15k | 15k |
| **Total** | **~196k/h** | **~314k/h** | **~1.50M/h** |
| Measured today | 318.6k/h | 749.5k/h | — |
| Change | −38 % | −58 % | — |

- **At 500 launches,** the 1.50M/h total is **about 88 % monitor** (about 1.32M/h). Without these fixes, 500 launches
  is about 4M/h: assertWallets about 2.5M/h, with passes slowed to about 2,500/h by 500 serial round trips, plus the
  monitor and the rest. The report gave about 3.6M/h for assertWallets alone at 3,600 passes/h.
- **Next scaling wall: the monitor.** Making the monitor's per-launch reads staleness- or event-driven (for example
  each launch at most every 5 min unless dirty) would bring 500 launches to about 0.3M/h. That belongs to the monitor
  surface's owner.
- **With the C-9 replan floor** (clean launches ≥ 30 s, dirty immediately), crank passes fall to about 1.5k/h at
  N = 5 (dirty-driven about 900/h + 5 × 120). Crank eth_call then drops to about 51k/h.
- **At 150 ms latency,** rates are latency-bound (today's measured `lat150-n5` total is 65.6k/h).
- **Throughput after the fixes:**

  | Change (150 ms latency) | Pass time | Sends/min |
  |---|---|---|
  | Today, N = 50 | 15.6 s | |
  | C-3 alone | about 9.3 s at any N | |
  | C-4 multi-lane, 3 serial submits (about 9 round trips each) | | about 15 (arrival rate in the soak: 15/min) |
  | C-4 multi-lane, concurrent submits | | about 17 |
  | Plus #3 (batch reads, about 8 serial round trips per plan) | | about 50 |

---

## Soak scenario proposals (not added to soak/)

1. **`cr7-grief`** (C-1): mid-run, the mock CreatorRegistry names a keeper lane as payee of 1 launch.
   - Critical alert ≤ 1 pass.
   - The other launches' sends/min within ±10 %.
2. **`cr-read-revert`** (C-1/C-7): the proxy forces a revert on `creatorOfRecord(token#k)`.
   - Same metrics.
   - `p9:plan-error:<token>` fires; no global `loop-failed` storm.
3. **`skewed-trades`** (C-2): N = 50, 150 ms latency, 2 hot launches trading every block, 2 launches with a holder
   that always fails simulation.
   - Every launch planned ≤ 2·N·T apart.
   - p99 dirty age bounded.
   - Hot launches get ≥ 1 send per 5 min.
4. **`multi-lane-dup`** (C-4): 3 lanes, 5 launches sharing a quote (shared router targets), a 300-item burst.
   - 0 duplicate targets per inclusion.
   - All 3 lanes > 0 sends.
   - Drain ≤ 40 % of today's.
5. **`lagging-endpoint`** (C-5): 2 endpoints, the preferred one 3 blocks behind for 5 min.
   - 0 duplicates.
   - 0 included keeper transactions with no-proof due to work already done.
6. **Metrics to add to `report.json`:**
   - sends per pass;
   - sends per lane;
   - planned-but-unsent actions per pass;
   - p50/p99 dirty age;
   - max plan age per launch;
   - CreatorRegistry calls/h;
   - serial round trips per pass.
