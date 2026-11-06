# Keeper audit step 2, round 2: surfaces (b) leases and (f) storage

Reviewer: fresh second round. Branch `codex/argus-gk5`, worktree `argus-portal9/keeper`, Node 24.21.0.
I edited nothing in src/, scripts/, migrations/, soak/ or deploy/. I ran no git writes, no forge and no non-loopback network, and KEEPER_SEND stayed 0.

**Test runs:**
- `node --test test/audit/b-lease.test.ts test/audit/f-storage.test.ts`: 9 tests, 9 skipped, 0 fail.
- `AUDIT_RUN=1`: all 9 fail, each for its stated reason (quoted below).
- `npx tsc -p tsconfig.json --noEmit` is clean.

## Verdict table

| ID | R1 sev | Verdict | Final sev | One-line evidence |
|---|---|---|---|---|
| B-1 | H | CONFIRMED, trigger strengthened | **H** | Renewal exists only in `tick()` (`sender/index.ts:340`; grep shows no other `heartbeat()` caller). Re-acquire exists only in `open()` (`:177`). Measured: one blackholed request takes **60.5 s (2 endpoints) / 63.5 s (1 endpoint)** at the default 15 s timeout, which exceeds the 60 s TTL. So any ~60 s all-endpoint RPC blackhole halts every lane until restart. |
| B-2 | M | MERGED-INTO G-5 | (M) | Same gap: `#halt` only logs. After the B-1 fix, a lease taken by another owner is the only lease halt left, so G-5's "every halt raises critical" covers it. Keep the B-2 test as G-5's foreign-owner variant. |
| B-3 | M | CONFIRMED; canonical for M1 + L5 + B-L1 + the exit half of F-3 | **M** | Release runs only in `finally` (`crank.ts:223-227`). `process.exit(1)` at `crank.ts:45`/`:221` and `process.once` at `:46-47` bypass it. Repro: `["… acquired","… LeaseHeld"]`. The 1,2,4,8,16,30 s backoff adds up to 30 s on top of the TTL (`service.ts:66-68`). |
| B-4 | M | MERGED-INTO G-3 (alerting) + G-4 (healthz boot beat); soak L1 also → G-4 | (G-3/G-4) | Boot beat at `crank.ts:45`. The only `evaluateAlerts`/`deliverAlerts` call site is `crank.ts:139-143`. Repro: `healthy: true` after 2 crashed boots. B-4 is one trigger of G-3 and G-4, not a separate root. |
| B-L1 | L | MERGED-INTO B-3 | — | Same as soak L5. |
| B-L2 | L | CONFIRMED | L | The `setInterval` beat proves only that the event loop is alive (`supervisor/index.ts:5-9`). It overlaps G-4(c). |
| B-L3 | L | CONFIRMED (ship with B-1) | L | TTL bounds are 5 s–600 s (`config:135`); `KEEPER_RPC_TIMEOUT_MS` may be up to 120 s. No cross-check. The crank passes no `deadlineMs` (`crank.ts:48`, `pool.ts:208`). |
| B-L4 | L | CONFIRMED | L | `#broadcast` returns the unbroadcast row (`:304`), then `#submit` returns `"submitted"` (`:279`). |
| B-L5 | L | CONFIRMED | L | `wallet_leases` is keyed on `(chain_id, wallet)` in one file only. compose shares the volume, so the lease catches a copied key, but the result is the silent loop in G-3. |
| F-1 | M | CONFIRMED | **M** (conditional: H if P6/P7 ≥ ~1k actions/day) | `planner/index.ts:113` has no filter beyond `module='p6p7' AND state<>'pending'`. It runs per action `byAction` + `getCursor` before the skip, and is called from `p6p7/runtime.ts:146` on the 1 s dispatch loop. Repro: 4,001 statements per tick at 2,000 actions. |
| F-2 | M | CONFIRMED; test comment corrected | **M** | 7 queries took 15–55 ms each at 100k rows (re-measured). The 5 ms budget is defensible, but **retention alone cannot pass the test** (rows are 2–6 d old). Row sizes agree with the soak (1.7 KB per row; 2.4 KB per send including side rows ≈ 2.3 MiB/h ÷ 982/h). |
| F-3 | M | CONFIRMED-DOWNGRADED | **L** | Single-failure fatal is real: `clearInterval` + `onFailure` on the first throw, with busy_timeout 5000 (`store:98`) against a 5.6 s lock. The test fails with `database is locked, errcode 5`. But the M-level cost (60–90 s of no sends) is entirely B-3's skipped release. With B-3 fixed, F-3 costs a ~1–2 s restart. |
| F-4 | L | CONFIRMED; **E-5 MERGED-INTO F-4** | L | `journal_mode=WAL` runs before `busy_timeout` (`store:95` vs `:98`). `done` is read at `:114`, outside `BEGIN IMMEDIATE` (`:121`). F-4 is a superset of E-5. |
| F-5 | L | CONFIRMED (spot) | L | No backup, `VACUUM INTO` or `wal_checkpoint` in src/ (grep). |
| F-6 | L | CONFIRMED (spot) | L | Unconditional `ROLLBACK` in `tx`/`#migrate` (`store:126`, `:141`). No `isTransaction` anywhere in src/. |
| F-7 | L | CONFIRMED (spot) | L | No `umask` in `processes/service.ts` or deploy/; systemd has `UMask=0077`. |
| F-8 | L | CONFIRMED (spot), with a nuance | L | `tx_journal.id INTEGER PRIMARY KEY` with no AUTOINCREMENT (`002.sql:21`). Reuse happens only if the current max row is deleted, so "keep the newest row" is enough. |
| soak M1 | M | MERGED-INTO B-3 | — | |
| soak L1 | L | MERGED-INTO G-4 | — | |
| soak L3 | L | MERGED-INTO F-2 (raised to M) | — | |
| soak L5 | L | MERGED-INTO B-3 | — | |

Nothing was dropped, so no tests were deleted.

---

## Per-finding notes

### B-1: confirmed High; the trigger is more common than round 1 argued

Each challenge, checked against the code:

1. **Is renewal really only inside `tick()` on the serial queue? Yes.**
   - grep for `heartbeat()` outside `lease.ts` finds only `sender/index.ts:340`, inside `tick()` → `#serial`.
   - `tick()` is called only from `crank.ts:127` (dispatch loop) and `holder.ts:100`.
   - The `heartbeat()` UPDATE carries `AND ? - heartbeat_at <= ?` (`lease.ts:100`), so a lapsed row that still names this owner returns `changes = 0`, which raises `LeaseLost` and a sticky `#halt`.
2. **Is "permanent" right? Yes.**
   - `acquire()` is called only from `open()` (`:177`).
   - `resume()` and `#operatorResume` clear `#halted`, but `#operatorResume` refuses unless a second-sender alert is firing (`:373`). So `scripts/lane-resume.ts` cannot clear a lease halt.
   - `#submit` refuses `lease-lost` on every call after that (`:220`).
   - Only a process restart clears it, and nothing triggers one: the process stays healthy (G-4).
3. **Is a 60 s request realistic with `KEEPER_RPC_TIMEOUT_MS` = 15 s? Yes, and it is the normal blackhole case.**
   - The pool deadline is checked only between attempts; there is no per-call cap at the deadline (`pool.ts:357-385`).
   - Measured with a scratch script: real `RpcPool`, fake clock, transport times out at `timeoutMs` after `start()`. One `eth_getBalance` threw `AllEndpointsFailed` after **63,500 ms** with 1 endpoint and **60,500 ms** with 2 (4 rounds of 15 s plus pauses of 0.5, 1 and 2 s).
4. **Reachability does not need a submit in flight.**
   - The dispatch iteration runs `tick()` (heartbeat at T), then `refreshBalances()` every 30 s (`crank.ts:128`).
   - `refreshBalances` swallows errors but still waits the full ~60.5 s per wallet (in parallel).
   - The next `tick()` therefore lands at T + 60.5 s + 1 s, past the TTL, and **every lane halts at once**.
   - So any blackhole of all endpoints lasting ~60 s halts all lanes until restart: provider stall, packet-dropping partition, DNS black hole, or container network loss.
   - A second path: with P6/P7 enabled, a *fast-fail* outage of about 62 s or more makes `p6.dispatch` throw, so `loop()` backs off 2, 4, 8, 16, 32 then 60 s. The 60 s sleep alone exceeds the TTL.
   - In a P9-only deployment the fast-fail path does not halt: `#reconcile` swallows `AllEndpointsFailed` and `refreshBalances` swallows everything, so dispatch never throws.
5. **Does the soak contradict this? No: it never exercised the trigger.**
   - grep of every `soak/runs/*/keeper.log` for `lease.*lost|was lost` gives 0 lines in all 10 runs.
   - `chaos-2` has 1 `lane halted` line (the scenario 8 second-sender halt).
   - The soak could not hit B-1, for three reasons:
     - its outage is a TCP reset (`soak/lib/proxy.ts:105`, `req.socket.destroy()`), so it fails fast;
     - it set `KEEPER_RPC_TIMEOUT_MS=5000` (`soak/soak.ts:235`), not the 15 s default, so a hang cost 5 s, not 15 s;
     - it is P9-only, so the fast-fail backoff path is absent.
   - The 0 is consistent with B-1. It is not evidence against it.
6. **Severity:**
   - Liveness only. No duplicate is possible: `held()` re-reads the row, and the journal is shared and written before broadcast. Round 1's rejected hypothesis R1 holds.
   - But the keeper's whole function stops, silently, for the life of the process, after a fault class that heals by itself.
   - The other path is a laptop sleep, VM pause or NTP forward step of more than 60 s, which also halts every lane at once.
   - **H stands.**

**B-1b test check:** it fails for the stated reason: `lease-lost` returned at `:262` after a scaled 4 s × ~10 calls against a 20 s TTL, followed by the sticky halt. It is valid as a scaled model.
- **Suggested addition for step 3** (not written, since it needs a lane-plus-crank harness): a `refreshBalances`-style blackhole that uses the real 15 s timeout and the default TTL, so the regression covers the measured 60.5 s path.

### B-2 → merged into G-5

- After the B-1 fix, a lapse with no other owner recovers. So the remaining lease halts are exactly the cases where another owner took the lease, which is what B-2 alerts on.
- G-5's fix (`#halt` raises `lane-halted:<chain>:<wallet>` critical, plus lane state in `/status`) covers B-2 if the payload carries `{reason, newOwner, newPid, newHost, heartbeatAgeMs}`.
- The canonical ID is **G-5**, because it covers every halt reason, not only the lease.
- Keep `AUDIT B-2` as G-5's foreign-owner repro.

### B-3: confirmed Medium, canonical for the "release on exit / TTL-bound recovery" class

**Round 1's "supervisor-attested release" (Design A) is sound, with five conditions round 1 did not state:**
1. **Railway only.** The wrapper drops to uid 1000 before supervising (`processes/service.ts:27-29`), so its DELETE creates no root-owned `-wal`/`-shm`. Good.
   - compose has **no wrapper**: each container runs `crank.ts` directly (`compose.yaml:8`). Design A does not apply there.
   - On compose, only the in-process half of the fix helps: synchronous `releaseAll()` on fatal paths, plus idempotent signal handlers. SIGKILL or OOM stays TTL-bound, which is correct.
2. **The wrapper must not use `Store.open`.** `Store.open` runs `quick_check` (F-2: 535 ms at 486 MiB, growing without bound) and migrations (F-4 race) on every child restart.
   - Use a bare `DatabaseSync` with `busy_timeout` set first, then one DELETE, then close.
   - If the DELETE fails (BUSY or FULL), log it, skip the release and fall back to the TTL. The restart must never block on it.
3. **The token must be wrapper-only.** Add `KEEPER_LEASE_OWNER_PREFIX` to the `childEnvironment` whitelist for crank and holder only, and refuse it from the operator env, so an operator cannot pin two processes to one prefix.
   - `WalletLease` must reject a missing prefix only when running under the wrapper; standalone and compose keep the random owner.
4. **Release only after `close` with a non-null `(code, signal)`**, never on `error` alone.
   - stdio is `inherit` (`service.ts:44`), so `close` follows exit with no pipe delay.
   - grep confirms no grandchildren: the only `spawn` in src/ is in `supervisor/service.ts`, and there are no Worker threads.
5. **Drop Design B.** It is Linux-only and adds complexity for no gain in either real deployment:
   - on Railway the wrapper is the container's start command, so wrapper death means a container restart, which means a new pid namespace, so B's precondition (2) fails;
   - on compose the crank *is* the container process, so the same applies.
   - B therefore covers no case that A or the TTL does not already handle.

**Severity:** M stays, but it is borderline.
- Each event costs 60–90 s of no sends, with no data risk.
- It is M because the triggers are frequent (every crank crash, double signal, or F-3 heartbeat fault) and because during those 60–90 s the crash loop is silent (G-3).

### B-4 → merged into G-3 and G-4

- The `AUDIT B-4` repro asserts the boot-heartbeat health bug, which is G-4(a). Keep it as G-4's crash-loop repro.
- The "no alert can be delivered while the crank is down" half is G-3.
- Severity is set by the G reviewer. From this surface: the B-3 `LeaseHeld` loop and G-5 halts are both invisible without the G-3 fix, so they rise or fall together.

### F-1: confirmed Medium

- The re-read is real: the skip check runs after `byAction` + `getCursor`, so there are 2 statements per settled action on every tick.
- Repro: 4,001 statements at 2,000 actions.
- It affects only deployments with P6/P7 enabled (`p6` is undefined otherwise; `crank.ts:63`).
- The soak was P9-only, so P6/P7 volume is unmeasured. M stands, conditional as round 1 said.
- Interaction: at about 200k or more actions it also starves `tick()`, but per-tick blocking stays far below the 60 s TTL until millions of actions, so it does not feed B-1 in practice.

### F-2: confirmed Medium; test comment fixed

- **Re-measured at 100k rows:** 15.2–54.6 ms per query.
  - The 5 ms budget is not arbitrary in effect: indexed or high-water-mark queries cost < 1 ms here and scans cost ≥ 15 ms, so it separates the two by ≥ 3× on each side.
- **Latent flaw in the test:** its comment said a retention fix could pass by pruning first. It cannot.
  - Row ages are `now − 2 d − (N−i) × 3.6 s`, i.e. 2.0–6.2 days, all inside any R ≥ 7 d window that F-8 requires.
  - So a retention-only fix would still fail the test, and step 3 could misread that as the fix being wrong.
  - I rewrote the comment (below). The test itself is unchanged.
- **Impact framing:** per-pass cost is small today (< 1 % of a 30 s loop at 100k rows). It grows linearly: at soak rate the monitor-runner query passes about 1 s per pass at about 40 days and about 9 s at about 1 year, plus the unbounded `quick_check` at each open.
  - That is a time bomb of weeks to months, not an immediate fault. M stands.

### F-3: downgraded to Low

- Single-failure fatal is real. `supervisor/index.ts:8` runs `clearInterval(timer); onFailure(error)` on the first throw, and the comment at `:4` says so by design.
- busy_timeout is 5000 against the test's 5.6 s lock. The failure is `database is locked, errcode 5`, which matches the stated reason.
- **Triggers are external or rare:**
  - an operator write session held more than 5 s;
  - another container's migration (compose);
  - an in-keeper `DELETE FROM ledger_logs WHERE stream=?` inside `store.tx` on a reorg past the ledger head (`crawler.ts:65`), which is slow only at large `ledger_logs`;
  - ENOSPC, when restarting matters less.
- **Impact once B-3 is fixed:** a ~1–2 s child restart, not 60–90 s.
- Fix as round 1 proposed: transient on BUSY/FULL, fatal only on staleness past a budget below the 120 s health window.
- **Re-raise to M only if step 3 ships F-3's fix without B-3's.**

### F-4: canonical; E-5 merged into it

- E-5 is F-4's migration half. F-4 adds the busy_timeout-order failure, which happens even with no pending migration: 8 of 24 measured in round 1.
- Same fix for both: `busy_timeout` first, then re-read `max(version)` inside `BEGIN IMMEDIATE`.
- L, because it happens before any lease is taken.

---

## Test edits made

- **`keeper/test/audit/f-storage.test.ts` (F-2):** replaced the one-line comment "If step 3 fixes this with RETENTION … call the prune entry point here" with a 4-line note. The note says retention alone cannot pass, because the rows are 2.0–6.2 d old and inside any R ≥ 7 d window; that the 5 ms budget separates a scan (15–55 ms) from an indexed query (< 1 ms); and that the fix must make each query O(new work).
  - No logic changed.
  - The skip pattern is unchanged.
  - `tsc` is clean.
- **No other edits.** Every other test fails for its stated reason.
- **Deleted:** none (nothing dropped).
- Scratch script `scratchpad/r2/blackhole.ts` (the RpcPool blackhole measurement) was removed after use.

---

## Final fix design 1: lease renewal and same-host fast recovery (design only)

**Fixes:** B-1 (root), B-3, B-L3, B-L4. **Paired with:** G-5 (alerts on halts), F-3.

### 1. Renewal, decoupled from lane work

- **One per-process `setInterval(renewAll, ttl/4)`**, not on `#serial`.
  - It runs `UPDATE wallet_leases SET heartbeat_at=? WHERE chain_id=? AND wallet=? AND owner=?` for each lane.
  - **The `now - heartbeat_at <= ttl` predicate is dropped from renewal.** That is safe because every taker overwrites `owner` inside `acquire()`'s BEGIN IMMEDIATE. So `owner = me` proves that nobody took the lease through this store, however stale the heartbeat is.
  - A racing `acquire()` is serialised by the write lock: whichever commits first wins, and the loser sees `owner ≠ me` (`LeaseLost`) or a fresh heartbeat (`LeaseHeld`).
- **The renewal outcome, per lane:**
  - `changes = 1`: ok.
  - `changes = 0` and the row names another owner: `#halt` plus a **critical** `lane-halted` alert (G-5), with the new owner in the payload.
  - `changes = 0` and the row is absent: someone took the lease and released it, or an operator deleted the row.
    - Run the `open()` sequence again on `#serial`: `acquire()`, the second-sender alert check, then `#reconcile()`. The other owner's rows are in the same journal, so `nextNonce` sees them.
    - Raise a `lease-reacquired:<chain>:<wallet>` **warn** alert.
- **BUSY/FULL in renewal is transient**, the same policy as F-3. It becomes fatal only when this lane's heartbeat age exceeds ttl/2.
- `tick()` keeps calling the same renew function, so tests without timers still work.

### 2. Self-fencing margin for new signatures

- `held()` for **new** signatures (`:220`, `:262`) requires `age ≤ ttl/2`.
  - With renewal every ttl/4, normal age is ≤ ttl/4, so this never fires in health. After a stall it refuses until renewal catches up.
- The broadcast and replacement checks (`:304`, `:464`, `:561`) keep `age ≤ ttl`.
- **B-L4:** when `#broadcast` skips the send, return `journaled-unsent` (not `submitted`), so callers try again and do not count it.

### 3. Startup checks (B-L3)

- Refuse to start unless `leaseTtlMs ≥ 2 × deadlineMs` and `deadlineMs ≥ 2 × timeoutMs`.
- Pass an explicit `deadlineMs` to the crank and holder pools, e.g. `min(60 s, ttl/2)`.
- Make the deadline a hard cap per call: abort the in-flight attempt at the deadline, not only between attempts. This bounds the measured 63.5 s.

### 4. Same-host fast recovery (B-3)

**In-process, all deployments:**
- (a) `process.on` (not `once`) for SIGTERM/SIGINT. The handler is idempotent; a second signal only logs.
- (b) Every fatal path (boot beat, `runCrank` fatal, uncaught exception handler) calls a synchronous `releaseAll()` (one DELETE per lane) before `process.exit(1)`.
- (c) Push a lane into `lanes` before `open()`, or release in `open()`'s catch.
- (d) Wrapper `stopMs` must exceed the per-call deadline from §3, or shutdown aborts in-flight RPC.

**Railway wrapper attestation (Design A, with the round-2 conditions):**
1. Before each spawn, generate `gen = randomUUID()` and pass `KEEPER_LEASE_OWNER_PREFIX=gen` (whitelisted for crank and holder only, refused from the operator env).
2. Owners are `gen:<uuid8>`.
3. On `close` with a non-null `(code, signal)` and before the restart delay, open a bare `DatabaseSync` (busy_timeout first, no `quick_check`, no migrate). Run `DELETE FROM wallet_leases WHERE owner LIKE gen || ':%'`, then close.
4. On any error, log it and fall back to the TTL.

**Not done:** Design B (namespace-qualified pid check). It covers no real case (see B-3 notes).

**Unchanged:** cross-host and cross-container cases stay TTL-bound, plus the on-chain second-sender halt.

### Verification

- Repros B-1a, B-1b, B-2 (as G-5), B-3 kill and B-3 exit all pass.
- New unit test: the RpcPool blackhole with real 15 s timeout and default TTL gives 0 halted lanes after the heal.
- Soak `chaos-lease-stall`:
  - variants: SIGSTOP for ttl + 10 s; **a blackhole outage of 90 s** (the proxy holds the socket open instead of destroying it), run with the production 15 s timeout; P6/P7 enabled with a fast-fail outage of 120 s;
  - targets: 0 `lane halted … lease`, all lanes sending ≤ 5 s after heal, 0 duplicates.
- Soak chaos 1, chaos 2 and group SIGTERM:
  - crank child kill -9 → working ≤ 3 s with 0 `LeaseHeld`;
  - double SIGTERM → 0 `LeaseHeld`;
  - whole-service kill -9 → ≤ ttl + 5 s.

---

## Final fix design 2: journal retention (respecting F-8)

**Two parts, both needed.** Part (a) alone is enough for per-pass cost, and the F-2 test as written requires it. Part (b) bounds disk and open time.

### (a) Make every hot query O(new work)

- One `consumer_marks(consumer TEXT PRIMARY KEY, journal_id INTEGER)` table holds a high-water mark per consumer: `planner-p6p7` (F-1), `p9-receipts` (`operations.ts:12`), `holder-receipts` (`holders/store.ts:89`), `gas-cost` (`burn.ts:12/32`).
- Each consumer selects `id > mark` plus a small explicit "open" set for rows that were still pending when passed. It advances the mark in the same transaction that records its effect.
- **Indexes:**
  - `tx_journal(module, state, verdict, updated_at)` for `monitor-runner.ts:64` (or keep a running max in `keeper_runtime`);
  - move gas costs into `gas_costs(hash PK, at INDEXED, wei)` instead of `keeper_runtime LIKE 'gas-cost:%'`.
- Migrate away the per-action `cursors journal:<action_id>` rows (F-1), replacing them with the `planner-p6p7` mark.

### (b) Retention job

It runs from the crank on a 10 min loop, and as an operator script.

1. **Window:** R is configurable with a minimum of 7 d.
   - Refuse to start if R < 7 d.
   - R must exceed the longest action-id reuse window (hub cycles: 1 h today), the reorg/finality window, and the alert re-delivery horizon.
   - Document R as the at-most-once horizon for deterministic action ids (F-8 point 3).
2. **Eligibility, per `action_id`:** every row of the action is terminal (`included`/`dropped`/`foreign`/cancelled), its max `updated_at` < now − R, and its max `id` ≤ the minimum of all consumer marks. That means fully post-processed, judged by marks, not by marker rows. An action's rows (replacements) are pruned together.
3. **Never delete:**
   - the newest row per `(chain_id, wallet)`, which keeps `maxNonce` defined (F-8 point 2);
   - the global max `id`. Without AUTOINCREMENT, SQLite reuses ids only when the max row is deleted, so this fully prevents id reuse (F-8 point 1). An AUTOINCREMENT table rebuild is not needed.
4. **Floor first:** in the same transaction, before deleting a wallet's rows, run `journal.raiseFloor(wallet, maxNonce(wallet) + 1, "retention")` if the floor is lower. Second-sender detection then keeps its baseline even if the kept-newest invariant is ever violated.
5. **Delete side rows in the same transaction:**
   - `gas_costs` (or `keeper_runtime gas-cost:<hash>`), `keeper_runtime p9:receipt:<id>`, `holder_receipts(journal_id)`;
   - **resolved** `alerts` whose key embeds a pruned id or nonce (`p9-receipt:<id>`, `stuck:<chain>:<wallet>:<nonce>`). Never delete firing alerts;
   - `p9_monitor_evidence buys:*` older than R.
   - Never touch `ledger_logs` (canonical evidence), quarantine tables, or `lane_resume_requests`. Those get their own policy later (E-11).
6. **Small batches:** at most 500 actions per BEGIN IMMEDIATE, aiming for under 50 ms of write lock, with a yield between batches. This keeps retention far below busy_timeout, so it can never become an F-3 trigger.
7. **Archive (optional, config):** before deleting, append the rows as JSONL to `/state/archive/tx_journal-YYYYMMDD.jsonl` (temp, fsync, rename, the same pattern as `publish.ts`). A deleted row stays auditable. The archive is outside the DB and outside `quick_check`.
8. **Space:** no in-place `VACUUM` while running. Freed pages are reused, so the file plateaus, which meets the "flat" target. To shrink:
   - an offline operator command (`VACUUM INTO` with the service stopped, then swap);
   - or a one-time offline switch to `auto_vacuum=INCREMENTAL`, then `PRAGMA incremental_vacuum(64)` per batch.
9. **Open cost:** replace the per-open full `quick_check` with `quick_check(100)`, or run the full check only after unclean-shutdown evidence. Keep the full check in an operator command (F-2c).
10. **Backup interplay (F-5):** restoring a pre-retention snapshot is safe. It only has more rows, and the floor and halt guards still apply.

### Verification

- F-1 and F-2 repros pass. The F-2 test with no prune passes because of (a).
- **New unit tests:**
  - prune never deletes the newest row per wallet or the max id;
  - a newly inserted id is never equal to any pruned id referenced by a surviving side row;
  - `maxNonce` and the floor are unchanged across a prune;
  - a deterministic action id inside R stays refused by `tx_journal_action_once`;
  - each prune batch holds the write lock < 50 ms at 1M rows.
- Soak S-a (1M preloaded rows): event-loop lag p99 < 100 ms and `Store.open` < 1 s.
- Soak S-f (overnight): DB size flat, ≤ 1 MiB/day of drift after R.
- Soak S-b (6 s lock every 40 s): 0 restarts, with retention running concurrently.

---

## Recommended canonical IDs (merges)

| Canonical | Absorbs |
|---|---|
| **B-1** (H) | Lease liveness root; G-5's "trigger" paragraph points here |
| **G-5** (M) | B-2. Alert and visibility for every lane halt, including foreign-owner lease loss |
| **B-3** (M) | Soak M1, soak L5, B-L1, the exit-skips-close half of F-3, the B-3 low on open() failure |
| **G-3** / **G-4** | B-4 (G-3: no alert path while the crank is down; G-4: boot heartbeat counts as healthy) and soak L1 (G-4) |
| **F-2** (M) | Soak L3 |
| **F-4** (L) | E-5 |
| **F-3** (L) | Only the residual heartbeat-fatal-on-transient-error part |
