# Keeper audit step 2: surface (b), wallet leases and the supervisor

Auditor: surface b. Branch `codex/argus-gk5`, worktree `argus-portal9/keeper`. I edited nothing under src/, scripts/, migrations/, soak/ or deploy/. I ran no git writes, no forge and no non-loopback RPC, and KEEPER_SEND was 0 throughout.

**Files read:** `src/core/sender/lease.ts`, `src/core/sender/index.ts` (Lane: lines 110-360 and 420-690), `src/core/supervisor/{index,service,crank,send-control,environment}.ts`, `src/processes/{crank,api,service,holder,ledger}.ts`, `src/core/alerts/engine.ts`, `src/core/api/status.ts:40-60`, `src/core/api/index.ts:16-22`, `src/core/config/index.ts` (TTL/timeout bounds), `src/core/rpc/pool.ts` (timeout/deadline), `migrations/002.sql:78-87`, `deploy/{Dockerfile.railway,compose.yaml,argus-keeper@.service}`, `railway.toml`, `soak/REPORT_2026-10-06.md` (M1, L1, L2, L5), the HANDOFF lease lines (72, 101, 129), `test/lease.test.ts`, `test/restart-daemon.test.ts` and `test/fakes/lease-child.ts`.

**Repro tests:** `keeper/test/audit/b-lease.test.ts`, with the helper child `keeper/test/audit/fakes/b-lease-crash-child.ts`.
- By default: 6 skipped, 0 fail.
- With `AUDIT_RUN=1`: 6 fail, each for the reason stated below (output quoted per finding).
- `npx tsc -p tsconfig.json --noEmit` is clean.
- The tests leave no stray processes and no temp directories.

---

## Findings

### B-1 (High): a lease that lapses with no competing owner wedges the lane permanently and silently, and normal faults reach that state

**Where:**
- `src/core/sender/index.ts:337-344`: `tick()` calls `lease.heartbeat()`. On `LeaseLost` it calls `#halt`, which is sticky and in memory.
- `src/core/sender/lease.ts:97-104`: `heartbeat()` refuses when `now - heartbeat_at > ttl`, *even when the row still names this owner*.
- `lease.ts:89-94`: `held()` is false in that state, for the same reason.
- `index.ts:169-172`: `#halt` only logs.
- Nothing re-calls `acquire()` after `open()` (`index.ts:175-182`).
- `resume()` / `#operatorResume` (`index.ts:190`, `359+`) apply only to second-sender halts.

**Why the heartbeat lapses in a live process:** the lease heartbeat is not independent.
1. It runs inside `tick()`, which is queued on the lane's `#serial` queue (`index.ts:163-167`) behind any in-flight `submit` or replacement.
2. `tick()` is only invoked from the crank's `dispatch` loop (`src/processes/crank.ts:127`) and the holder's `holder-send` loop (`holder.ts:100`).
3. Those loops back off exponentially on failure, up to 60 s (`src/core/supervisor/index.ts:20`).

**Triggers (any one, in a single healthy process with no competitor):**
- **Slow RPC inside one submit.** One `submit` makes about 10 serial RPC calls (reconcile, latest, pending, estimate, price, balance, preflight, chainId in sign, broadcast, visibility).
  - The pool's per-request deadline defaults to **60 s**. `crank.ts:48` does not pass `deadlineMs`, and `pool.ts:208` defaults it.
  - That equals the default TTL of 60 s (`config/index.ts:135`).
  - So a single request that retries to its deadline is enough.
  - The submit then returns `lease-lost` at `index.ts:262`, and the queued tick halts the lane.
- **The dispatch loop at its 60 s backoff cap.** The wait is 60 s plus the iteration time, which is more than the TTL.
- **Event-loop stall, GC pause, laptop sleep, VM pause or live-migration, SIGSTOP longer than the TTL.**
- **An NTP forward step larger than TTL − elapsed.** `Date.now` is the only clock (`lease.ts:63`).
- **Misconfiguration accepted silently:** `KEEPER_LEASE_TTL_MS` may be as low as 5 s while `KEEPER_RPC_TIMEOUT_MS` may be as high as 120 s (`config/index.ts:135` vs `:259`). No cross-check exists.

**Impact:**
- The lane stays halted until a process restart, while the process stays alive and healthy (its supervisor heartbeat is a separate `setInterval`).
- `idle()` skips halted lanes (`crank.ts:111`), so capacity drops silently.
- If a row was journaled but not yet broadcast when the lease lapsed (`index.ts:304` returns it unbroadcast), the halted lane never broadcasts it. Its target is then skipped by every other lane (`crank.ts:210`), so the work is stranded.
- After a host sleep or clock step, **every** lane halts at once.
- No alert names it. Only `send-idle` (warn, 15 min, `engine.ts:24`) fires eventually, and only if every lane is dead and `targets > 0`.

**Reproduction:**
- `AUDIT B-1a`: advance the clock 61 s with no competitor, then `tick()` and `submit()`. On current code it fails with: `halted: lease on 0xf39f… was lost; this process must not sign for it`.
- `AUDIT B-1b`: 4 s of simulated latency per RPC call with a 20 s TTL. It fails with: `first: {"status":"refused","reason":"lease-lost","detail":"lease lost while signing; the signed transaction was discarded unsent"}`, and the lane is then halted permanently.

**Proposed fix (design):**
1. **Decouple the lease heartbeat from lane work.**
   - Run one per-process `setInterval` at TTL/4 that renews every lane's lease with a single UPDATE each.
   - Do not queue it on `#serial`.
   - A blocked event loop or a paused process still stops it, which is the property the lease needs.
2. **Recover a lapsed-but-unclaimed lease.**
   - In `tick()`, on heartbeat failure, read the row.
   - If `owner === this.owner` (nobody overwrote it) or the row is absent, call `acquire()`. That runs in BEGIN IMMEDIATE and is still refused if someone else took it meanwhile.
   - Then re-run the `open()` checks: the second-sender alert and `#reconcile()`.
   - **Why this is safe:** no other process can have signed for this wallet in the interval, because any acquirer overwrites `owner` in the same transaction. An acquirer that then released (deleting the row) left its rows in the same journal, and reconcile reads them before any new nonce is chosen.
   - Halt only when the row names another owner (see B-2).
3. **Validate at config load:** `leaseTtlMs ≥ 2 × rpc deadline` (or at least `≥ 3 × KEEPER_RPC_TIMEOUT_MS`), and pass an explicit `deadlineMs < ttl` to the crank's `RpcPool`.
4. **Re-check `held()` immediately before `pool.broadcast`, and do not return `submitted`** when `#broadcast` skipped the send (`index.ts:304`). Return a distinct `journaled-unsent` status so callers do not count it as sent.

**Verification:**
- Repro: B-1a and B-1b pass.
- Soak scenario **`chaos-lease-stall`** (steps below): SIGSTOP the crank child for TTL + 10 s, then SIGCONT. A second variant uses RPC latency of about 7 s per call for 120 s.
- Metric targets:
  - 0 lanes halted with reason `lease … was lost` after the fault ends;
  - every lane sends within 2 × dispatch interval of SIGCONT;
  - 0 duplicates;
  - 0 journal rows `pending AND broadcasts=0` older than `dropMs` at the end of the run.

---

### B-2 (Medium): losing a wallet lease to another owner raises no alert

**Where:** `src/core/sender/index.ts:339-343` → `#halt` (`:169-172`), which calls `log.error` only. There is no `raiseAlert` on any lease path (grep: `raiseAlert` in `sender/index.ts` appears only at `:512` stuck, `:589`/`:592` verify, and `:599` second-sender).

**Trigger:** a second process on the same store takes the lease after a lapse. On one host that is an R-SND-1 violation: a second keeper, a holder/crank misbinding, or a stale orphan.

**Impact:**
- The old owner's lane halts. Only a log line records it.
- The webhook never fires.
- The operator learns of it only from reduced throughput.

**Reproduction:** `AUDIT B-2` fails with: `expected a firing critical lease alert for 0xf39f…; got []`.

**Proposed fix (design):**
- On a confirmed loss (the row names another owner), raise `lease-lost:<chain>:<wallet>`, severity critical, with payload `{ newOwner, newPid, newHost, heartbeatAgeMs }`.
- Do the same when `acquire()` throws `LeaseHeld` at `open()` (see B-4), so a persistent second holder is visible.
- Resolve the alert when this wallet's lease is next acquired by any owner whose heartbeat is healthy and who has not been flagged.

**Verification:**
- Repro: B-2 passes.
- Soak: in `chaos-lease-stall`, start a second lease holder process during the stall.
- Metric target: the critical alert is delivered within 1 alert-loop period (30 s).

---

### B-3 (Medium): M1 confirmed and refined; every non-graceful exit costs the full TTL plus up to 30 s of crash-loop backoff

**Where:**
- The lease is released only in `finally` blocks: `crank.ts:223-227`, `holder.ts:114-118`, via `Lane.close()` (`index.ts:197-199`).
- Exits that skip `finally`:
  - `process.exit(1)` from the boot heartbeat (`crank.ts:45`) and from `runCrank`'s fatal callback (`crank.ts:221` → `supervisor/crank.ts:26`);
  - SIGKILL or OOM;
  - a second SIGTERM or SIGINT (`crank.ts:46-47` use `process.once`, so the next signal takes the default action: L5, confirmed);
  - the wrapper's own SIGKILL 20 s after SIGTERM (`supervisor/service.ts:47-50`), when a graceful drain is still inside a submit whose RPC deadline is 60 s.
- Also: `crank.ts:89-90` and `holder.ts:56-57` push a lane only after `open()` resolves. If `acquire()` succeeded and `#reconcile()` then threw a non-RPC error, `finally` never releases that lane's lease. Low; it is folded in here.

**Refinement of M1:**
- `acquire()` refuses while `now - heartbeat_at ≤ ttl` (`lease.ts:76`), so the restarted crank throws `LeaseHeld` and exits.
- `superviseServices` restarts it with backoff 1, 2, 4, 8, 16, 30, 30… s (`service.ts:66-68`). The counter resets only after 60 s of stable run.
- So recovery is **TTL + up to `maxRestartMs` (30 s) + boot**, i.e. 60–90 s. The soak's 62–64 s was the favourable phase of that backoff.
- Each crash-loop iteration also re-writes the crank's boot heartbeat, which feeds B-4.

**Reproduction:** `AUDIT B-3 (SIGKILL / OOM)` and `AUDIT B-3 (process.exit(1), heartbeat-fatal)`.
- A child under the real `superviseServices` takes the lease, then dies without releasing it.
- The first restart must acquire. Both fail with: `runs: ["… acquired","… LeaseHeld"]`.

**Proposed fix (design): supervisor-attested release, with an optional namespace-qualified dead-pid check.** Both are described under "Safe same-host takeover" below. Also:
- Make the shutdown handler idempotent and keep it installed (`process.on`, not `once`). A second signal should only log "shutdown in progress".
- Have the fatal paths call a synchronous `releaseAll()` before `process.exit(1)`. `release()` is one synchronous DELETE.
- Register lanes before `open()` (or release on `open()` failure).
- Set the wrapper's `stopMs` above the RPC deadline, or abort in-flight RPC on shutdown.

**Verification:**
- Repro: B-3 passes.
- Soak: the existing chaos scenarios 1 and 2 (kill -9 crank, kill -9 service) and the `chaos-2` group-SIGTERM restart.
- Metric targets:
  - crank child kill -9: working ≤ 3 s, 0 `LeaseHeld` restarts;
  - whole-service kill -9 or container restart: still TTL-bound (correct), ≤ TTL + 5 s, with the backoff no longer adding up to 30 s;
  - double SIGTERM: 0 `LeaseHeld`.

---

### B-4 (Medium): a crank crash loop is completely silent (L1 refined)

**Where:**
- `crank.ts:45` writes the `keeper-crank` heartbeat at boot, before config validation of modules, before `rpc.start()` and before any `lane.open()`.
- `status.ts:48` treats any heartbeat younger than 120 s as healthy, and `/healthz` returns 200 (`api/index.ts:21`).
- **The alert engine runs only inside the crank:** `evaluateAlerts` and `deliverAlerts` are called only from `crank.ts:139-143`, in a `runCrank` loop.
- `superviseServices` reports restarts with `console.error` only (`service.ts:60`), restarts forever with no cap (`railway.toml` `ALWAYS`), and exposes no crash-loop signal.

**Trigger:** any persistent crank startup failure after line 45, for example:
- `LeaseHeld` (B-3, or a real second holder from B-2);
- an RPC outage at `rpc.start()`;
- a bad module or policy file;
- keystore or password errors after a secret rotation.

**Impact:**
- The crank restarts every 30 s indefinitely and `/healthz` stays green.
- **No alert of any kind can be delivered**, not even `heartbeat:keeper-crank`, because the only evaluator and deliverer is the crashed process.
- Critical alerts raised by the holder process (for example second-sender) also go undelivered while the crank is down.
- This is the "silent failure" class, and nothing outside the crank acts as a dead-man switch.

**Reproduction:** `AUDIT B-4` spawns the real `crank.ts` twice with `KEEPER_SEND=0` and a config that throws at `crank.ts:57-58`, after the boot heartbeat. No key is opened and no RPC is contacted. It fails with: `a crank that never reached its run loop must not count as healthy`.

**Proposed fix (design):**
1. Write `keeper-crank` only from `runCrank` (drop or rename the boot beat, for example to `keeper-crank-boot`, which is not part of health).
2. Move alert evaluation and delivery for the heartbeat and `service-crashloop:<name>` alerts into a process that outlives the crank. Either the service wrapper (it already sees every `close`), or the api process with a minimal evaluator for heartbeats and firing alerts. Webhook delivery must be possible while the crank is down.
3. The wrapper records restarts in the store, or in memory with a `/healthz` contribution. It raises `service-crashloop:<child>` (critical) after N restarts within the window, carrying the last exit code or signal.
4. Optionally, an external dead-man (uptime ping) on a successful crank loop.

**Verification:**
- Repro: B-4 passes.
- Soak scenario **`chaos-crank-crashloop`** (below).
- Metric targets: `/healthz` returns 503 within 2 restarts, and a `service-crashloop:crank` webhook is delivered within 60 s while the crank is down.

---

### Lows (no repro required)

**B-L1: L5 confirmed** (`crank.ts:46-47`, `holder.ts:29-30`, `ledger.ts:14-15`, `api.ts:14`, `processes/service.ts:36-37`, all `process.once`).
- For `service.ts`, a second SIGTERM kills the wrapper after it has already signalled its children.
- On the systemd or local host layouts that can orphan a still-draining crank. In a container, PID 1 death tears everything down.
- The fix is in B-3.

**B-L2: supervision is exit-only.**
- A child that is alive but stuck (an awaited promise that never settles in one loop) keeps its `setInterval` heartbeat (`supervisor/index.ts:5-9`), so it looks healthy and is never restarted.
- The per-loop progress markers (`p9:discovered-at` and so on) exist but feed no health or alert decision except `observations-stale`.
- Fix: health should require recent progress of the dispatch loop (a per-loop `last-ok` timestamp), not just a live event loop.

**B-L3: no config cross-check between TTL and RPC timing** (`config/index.ts:135`, `:259`; `pool.ts:208`). It is part of the B-1 fix, listed separately because it is a one-line startup refusal that can ship alone.

**B-L4: `Lane.#broadcast` skips the send silently when the lease is not held** (`index.ts:304`), and `#submit` still returns `status: "submitted"` (`:279`) with an unset `send_status`. Callers (`crank.ts:157-158`, `:212-214`) then stop trying other actions. This is bounded by the B-1 fix; recorded so the return type is fixed with it.

**B-L5: the lease keys on `(chain_id, wallet)` within one SQLite file only** (`lease.ts:11-13`, HANDOFF line 101).
- `deploy/compose.yaml` runs crank and holder in separate containers on the **same** volume. Safety there rests on disjoint keystore paths (`environment.ts:27-29`) and role checks (`crank.ts:82`, `holder.ts:52`).
- A path-disjoint but content-identical keystore (the same key copied to two files) passes both checks. The lease still catches it, because the address-keyed row is shared via the same file, but only as `LeaseHeld`, which is the silent crash loop of B-4.

---

## Safe same-host takeover: design and exact preconditions

The soak report's idea is "on the same host it could see that the recorded pid is dead". **Naive `host === hostname() && !alive(pid)` is unsafe in this deployment:**
- **PID namespaces.** `compose.yaml` uses `init: true`, so docker-init is PID 1 and node gets the same low pid in every container. crank and holder share one store from two namespaces. A row written by container B with `pid 7` is checked against pid 7 in container A's namespace: either A itself (looks alive, so no takeover; safe but useless) or nothing (looks dead, so A steals from a **live** owner).
- **Hostnames.** compose's `hostname:` and `network_mode: host`, and possibly Railway restarts (unverified), can give two containers, or two generations of one container, the same hostname.
- **PID reuse.** After a container restart, the new crank is deterministically spawned with the same pid as the dead one, so `kill(pid, 0)` reports "alive" (it is us, or the api). A pid alone can never prove death.

### Design A (recommended): supervisor-attested release

The wrapper is the parent. Its `close` event fires after `waitpid`, so the child is provably dead and its pid cannot yet have been reused by that child. No inference is involved.

1. Before each spawn, the wrapper generates `gen = randomUUID()` and passes `KEEPER_LEASE_OWNER_PREFIX=<gen>` to the child.
2. `WalletLease` in that child uses `owner = <gen>:<wallet>`. It is never derived from host or pid.
3. On the child's `close`, and **before** scheduling the restart, the wrapper opens the store, runs `DELETE FROM wallet_leases WHERE owner LIKE '<gen>:%'` (an exact prefix bound to its own token), and closes it.
4. The restarted child then acquires immediately.

**Preconditions (all must hold):**
- (a) The lease holder is a direct child of the wrapper, and the wrapper observed its `close` (exit status reaped). An `error` event without a `close` releases nothing.
- (b) The child spawns no grandchildren that open the store or broadcast. Verified today: `grep spawn|fork|execFile src/` matches only `supervisor/service.ts`.
- (c) The delete is conditional on that generation's token, so it cannot remove a lease taken by any other process (a holder container, an operator script, a later generation).
- (d) The wrapper itself is alive. If the wrapper or container died (whole-service kill -9, OOM of PID 1, a container restart), no release happens and the new generation waits the TTL. That is correct, because nothing attests the old owner's death.
- (e) In-flight sends are safe without further work: any raw that left before death is journaled first (`index.ts:264` precedes `:271`), and the next owner's reconcile rebroadcasts the same raw or resolves the nonce.

### Design B (optional, Linux only): namespace-qualified dead-owner check, for when the wrapper itself died

Record `boot_id` (`/proc/sys/kernel/random/boot_id`), the pid-namespace inode (`readlink /proc/self/ns/pid`), `pid`, and the process start time (`/proc/<pid>/stat` field 22) in the lease row.

Take over a non-expired lease only if **all** of these hold:
- (1) `boot_id` equals ours (same kernel boot);
- (2) the pid-namespace inode equals ours (same namespace, so the pid means the same thing);
- (3) `/proc/<pid>` is absent, **or** its start time differs from the recorded one (pid reused);
- (4) the check and the takeover run inside the same BEGIN IMMEDIATE transaction as `acquire()`;
- (5) the platform is Linux with `/proc` readable. On macOS or with no `/proc`, never take over.

A container restart always gets a new pid namespace, so (2) fails and the new generation waits the TTL. That is the correct and conservative outcome. Hostname is never used as identity.

**Recovery targets:**
- Design A: child kill -9, OOM of the child, heartbeat-fatal exit and double SIGTERM recover in about 1–2 s.
- Design B adds: a crash of the wrapper process alone, without a container restart.
- Neither changes the cross-host or cross-namespace guarantee: still TTL-bound, plus the on-chain second-sender halt.

---

## Hypotheses checked and REJECTED (with evidence)

1. **Two owners both believe they hold the lease and sign the same nonce: rejected for one shared store.**
   - `held()` re-reads the row on every call (`lease.ts:89-94`), so after a takeover overwrites `owner` the old owner's next check is false whatever its clock says.
   - Every new signature is journaled synchronously right after a `held()` check (`index.ts:262-267`, no `await` between), and the journal is in the same store.
   - A new owner refuses while any row is pending (`:233`) and picks the nonce from the journal plus the chain (`:243`).
   - Replacements re-check `held()` after signing (`:561`) and stay at the same nonce, so at most one transaction per nonce can land.
   - The residual window is the microseconds between `held()` and `journal.insert` (a SIGSTOP there longer than the TTL). Even then the nonce is shared, so a duplicate inclusion is impossible; the worst case is a foreign-nonce halt.
   - The soak's 0 duplicates across 1,964 sends and both kill -9 cases agree.
2. **Clock skew or a backward step lets a second owner in early: rejected.**
   - A backward step makes `now - heartbeat_at` smaller, so the lease is held longer (safe).
   - A forward step makes the owner itself refuse (`held()` false) before anyone else can take it. Same-host processes share one wall clock.
   - The forward step is a liveness problem (B-1), not a safety one.
3. **The lease is checked only at open: rejected.**
   - Checks exist at submit entry (`:220`), after signing and before journaling (`:262`), before every broadcast (`:304`), before the reconcile broadcast or replace branch (`:464`), after a replacement is signed (`:561`), and in operator resume (`:374`).
   - The header claims a check "before every signature". The code checks after signing and before anything leaves, which is equivalent, since a signature that is not broadcast is inert.
4. **Sending while KEEPER_SEND=0: rejected for this surface.**
   - With `cfg.send` false, no keystore is opened and no lane is created (`crank.ts:76`, `holder.ts:46`).
   - `SendControl.allowed` re-reads both the file and the env per signature (`send-control.ts:8-26`).
5. **A key reaches the api child: rejected.** `childEnvironment('api')` whitelists PATH, TZ, TMPDIR, PORT, KEEPER_DB_PATH and KEEPER_OPERATIONS_FILE only (`environment.ts:18-22`). The ledger child is forced to `KEEPER_SEND=0`.
6. **Zombie children: rejected.**
   - The wrapper awaits `close` per child (`service.ts:57-62`), and Node reaps its own children.
   - The compose deployment runs `init: true`. Railway runs node as PID 1, but the keeper spawns no grandchildren (grep above), so nothing is orphaned to PID 1.
7. **A dead api takes down the crank, or the reverse: rejected.** Each child has an independent restart loop (`service.ts:36-70`). Only the alerting coupling exists, which is B-4.
8. **Unbounded memory or handle growth in the supervisor: rejected.** The abort listener is removed on every `close` (`service.ts:59`) and the kill timer is cleared (`:58`). Restarts are unbounded in count but not in resources; their silence is B-4.
9. **Quarantine bypass through lease takeover: rejected.** A new owner inherits the journal. `#replace` re-checks quarantine before re-signing (`index.ts:524`). The lease grants no path around it.

---

## Soak scenario proposals (harness `soak/soak.ts`, not edited)

- **`chaos-lease-stall`** (B-1, B-2):
  1. Steady load with 3 crank lanes.
  2. `kill -STOP <crank child pid>` for TTL + 10 s (70 s), then `kill -CONT`.
  3. Variant: proxy latency of 7 s per call for 120 s (no stop).
  4. Variant: during the stop, start a second process that takes one lane's lease (`test/fakes/lease-child.ts`-style), to exercise B-2.
  5. Record: lane `halted` reasons (log `lane halted`), sends per lane in the 5 min after the fault, `tx_journal` rows `pending AND broadcasts=0`, and alerts fired.
  6. Targets:
     - fix-validation: 0 lanes halted with `lease … lost` in variants 1–2, all lanes sending within 5 s;
     - variant 3: a `lease-lost` critical alert delivered, and 0 duplicates in every variant.
- **`chaos-crank-crashloop`** (B-4, B-3):
  1. Run the crank with a lease row held by a live foreign owner, or kill -9 the crank and block its restart with a held lease for 5 min.
  2. Poll `/healthz` and the webhook sink.
  3. Targets: `/healthz` returns 503 within 2 restarts, and a `service-crashloop:crank` alert is delivered while the crank is down.
  4. After release, the crank works within 1 restart interval.
- **Rerun of chaos 1, chaos 2 and the group SIGTERM** after the B-3 fix. Targets: crank child kill -9 working ≤ 3 s with 0 `LeaseHeld`; group SIGTERM with 0 `LeaseHeld`; whole-service kill -9 ≤ TTL + 5 s.
