# Keeper audit step 2, surface (g): alerts, /healthz, API

Worktree `argus-portal9/keeper`, branch `codex/argus-gk5` @ `4da52026`. Read-only audit; no src/ edits.

**Population (COUNT THE INSTANCES):**
- Alert delivery call sites: **1**. `deliverAlerts` is called only at `src/processes/crank.ts:142`.
- Alert evaluation call sites in production: **1** (`crank.ts:140`).
- `raiseAlert` call sites in `src/`: **25** (`grep -rn "raiseAlert(" src`, minus the definition). **5** are `critical`: second-sender, P6/P7 quarantine, P9 quarantine, p9 identity-monitor-error and p9 reorg-loop. Every condition in `alerts/engine.ts` is hard-coded `warn`.
- HTTP routes: **2** (`GET /healthz` and `GET /status`). Both require the bearer. Nothing mutates state.
- Repro tests: `keeper/test/audit/g-alerts.test.ts`, **11 tests for 9 findings (G-1 to G-9)**. With `AUDIT_RUN=1`, 11 of 11 fail on current code. By default, 11 of 11 skip. `npx tsc -p tsconfig.json --noEmit` is clean.

Telegram itself was never contacted. All delivery tests inject `send` (a fake `fetch`).

---

## Findings

### G-1 (High): event alerts never resolve, so each one is re-sent every 15 minutes forever and the alerts table grows without bound
- **Where:**
  - `src/core/alerts/engine.ts:56-58`: the query is `state='firing' AND (sent_at IS NULL OR sent_at<=now-dedupMs)`, so any alert still firing is re-sent every 15 minutes.
  - `src/modules/p9/monitor.ts:231,251`: one key per `Claimed` log, `p9:identity:<txhash>:<logIndex>`. It is resolved only on orphaning (`monitor.ts:182`).
  - Other event-shaped keys with no resolve path in `src/` (grep for `state='resolved'` finds none for them):
    - `stuck:<chain>:<wallet>:<nonce>` (`sender/index.ts:512`);
    - `silent-noop:*` and `reverted:*` (`sender/index.ts:589,592`);
    - `holders:scan:*` and `holders:read:*` (`processes/holder.ts:66,74`);
    - `legacy`/`v3` balance alerts (these do resolve);
    - `oldest-target` (`planner/index.ts:147`).
- **Trigger:** any identity claim on chain. It is an `info`/`warn` announcement, and `info` rows are still `firing`, so they are delivered too.
- **Impact:**
  - Each claim produces 96 Telegram messages a day, forever.
  - 10 claims produce about 1,000 messages a day. Operators mute the channel, and the next critical alert is missed.
  - Every row is permanent. `/status` returns every firing alert (`status.ts:66-67`) with no cap, so the response grows too.
  - This also feeds G-2 starvation: old never-resolving rows sort first.
- **Repro:** `G-1`. One identity alert, delivered at t=1 and then every 15 min for 2 h, gives **9 sends** (expected 1).
- **Fix (design):**
  - Add an alert `kind`: `condition` (re-notify while firing, with backoff of 15 min, 1 h, 4 h, then a daily digest) or `event` (deliver once, then mark `state='delivered'`/acknowledged).
  - Make `p9:identity:*`, `silent-noop`, `reverted` and `oldest-target` events.
  - Give `stuck:*` a resolve when the nonce clears.
  - Cap the `/status` alert list, or summarise it by prefix.
- **Verify:**
  - G-1 passes.
  - Soak scenario "identity-claim flood": 200 `Claimed` logs over 10 min. Target: at most 200 + (conditions × 1) messages in 1 h of fake-Telegram traffic, and alert rows at most 200 + constant.

### G-2 (High): delivery has no severity priority and stops the whole batch at the first failure, so a new critical alert can starve
- **Where:** `src/core/alerts/engine.ts:57` sorts `ORDER BY first_at LIMIT 25`, oldest first, ignoring severity. `engine.ts:62-63`: any non-2xx `throw`s and aborts the remaining rows.
- **Triggers:**
  - (a) Telegram 429. Bursts of 25 back-to-back sends exceed about 20 msgs/min to a group, and `retry_after` is ignored. The next attempt waits for loop backoff (`supervisor/index.ts:20`, up to 60 s) and starts from the oldest row again.
  - (b) A content-specific permanent rejection of the oldest row (a 400 from Telegram or Discord) blocks every newer row forever.
- **Impact:**
  - With G-1's permanently firing rows, a fresh `second-sender:*` or `registry-quarantine:*` critical alert sorts **last**. Under 429 it may never be reached.
  - With (b), all alerting stops silently, and the only trace is `loop-failed` in logs.
- **Repro:**
  - `G-2a`: 30 older warns, 1 newer critical, and a fake that returns 429 after 2 sends. The critical alert is **not** sent.
  - `G-2b`: a poison row that always gets 400. A later critical alert is never sent across 7 ticks.
- **Fix (design):**
  - `ORDER BY severity='critical' DESC, (sent_at IS NULL) DESC, first_at`.
  - On 429, honour `parameters.retry_after` (Telegram) or `Retry-After` (Discord): stop the batch and record `next_attempt_at`.
  - On other errors, record a per-row `attempts`/`last_error` and continue with the next row. After N failures, park the row and raise `alert-delivery-poison` (see G-7).
  - Throttle sends to about 1 msg/s per chat.
- **Verify:**
  - G-2a and G-2b pass.
  - Soak "Telegram 429 storm": a fake-Telegram loopback that returns 429 with `retry_after=30` for 2 min while 50 warns and 1 critical fire. Target: **critical delivered within 60 s of the 429 window ending, and first among sends after it**.

### G-3 (High): there is no dead-man switch, and only the crank can alert, so a dead or crash-looping crank is silent
- **Where:**
  - Delivery and evaluation exist only in `crank.ts:139-143`.
  - `heartbeat:keeper-crank` (`engine.ts:21`) can only be raised by the process whose death it reports.
  - `src/core/supervisor/service.ts:60` only `console.error`s a restart.
  - `railway.toml` has no health check (it says so on line 9).
  - `docs/RAILWAY.md:11` delegates to "an authenticated external monitor", but none is configured or required.
  - `processes/api.ts` is alive in all these cases and does no alerting.
- **Triggers:**
  - The crank crash-loops at boot (bad config, RPC `start()` failure, `LeaseHeld` per M1, `ENOSPC`).
  - The crank wedges.
  - The whole container dies, or Railway stops it.
- **Impact:**
  - **No alert of any kind.** Holder and ledger alerts are also undelivered, because they ride the crank's delivery loop.
  - A permanent crash loop (for example a keystore password file rotated, or an RPC URL revoked) is invisible until someone looks.
- **Repro:** `G-3`, a structural check. No process other than `crank.ts` (`api.ts`, `processes/service.ts`, `supervisor/service.ts`) references delivery, a watchdog or a dead-man ping.
- **Fix (design):**
  - (1) **Outbound dead-man ping:** the crank pushes to an external check (healthchecks.io-style URL, file-configured, registered as a secret) only after a *successful working pass*. The external service pages when pings stop. This is the only thing that covers total container death.
  - (2) **In-container watchdog in the supervisor or API child:** it reads the DB and delivers `heartbeat:keeper-crank` / `crash-loop:<child>` directly via `deliverAlerts` when the crank heartbeat or progress is stale, or when a child restarts more than 3 times in 5 min. The supervisor can count restarts itself.
- **Verify:**
  - G-3 passes, plus a behavioural test: supervise a child that exits 1 repeatedly, and expect an alert row within 5 restarts.
  - Soak "crank permanent crash loop" (for example an unreadable password file) and "SIGSTOP crank 5 min". Target: **a fake-Telegram message within 120 s; the dead-man stub stops receiving pings within 1 interval**.

### G-4 (Medium): `/healthz` measures timer liveness, not work, so it stays 200 through a crash loop (L1), a wedged lane (H1), a stalled planner (M3) and RPC all down
- **Where:**
  - `src/core/api/status.ts:44-48,58`: healthy means every required heartbeat is at most 120 s old.
  - `crank.ts:45` writes the `keeper-crank` heartbeat at boot, before `rpc.start()` and `lane.open()`.
  - `supervisor/index.ts:5-10`: the heartbeat is an independent `setInterval`, so it keeps beating while every loop is stuck.
  - `observationsStale` is computed but not part of `healthy`, and it stays fresh with RPC down anyway: `crank.ts:132` `refreshBalances` swallows errors and `recordSnapshot` still writes.
- **Triggers and impact:**
  - **(a) Crash loop.** Supervisor backoff is at most 30 s and the window is 120 s, so the keeper reads 200 forever. Measured in the soak: `healthzOkMs` ≈ 1 ms.
  - **(b) Wedged lane.** H1 gives a permanent `stuck` warn and stays 200.
  - **(c) Stalled planner.** M3 showed 0 sends in 120 s at 200.
  - **(d) RPC all down.** It stays 200, and the only alerts are `send-idle` after 15 min, and only if targets > 0.
  - **(e) Halted lanes.** They are invisible to `/healthz`; see G-5.
- **Repro:**
  - `G-4a` (loopback `apiServer`): boot-only heartbeats with no observation ever recorded give **200** (expected 503).
  - `G-4b`: every heartbeat fresh while `p9:discovered-at` is 10 min old gives `healthy=true` (expected false).
- **Fix (design):**
  - Move the meaning of the `keeper-crank` heartbeat to "ready": write it from `runCrank` only after lanes open, and keep a separate `keeper-crank-boot` row.
  - Add **progress freshness** to `healthy`:
    - the observations snapshot is under 120 s old;
    - each enabled module's pass marker is fresh (`p9:discovered-at` under 5 min; `tail:<module>` for p6p7);
    - an `rpc:last-ok-at` marker written by `RpcPool` on success is under 2 min old;
    - no lane is halted (G-5);
    - no critical alert is undelivered for more than 5 min (G-7).
  - Return the failing reasons in the body, behind the bearer.
- **Verify:**
  - G-4a and G-4b pass.
  - Soak metrics, each checked by the harness's `healthz` sampler:
    - **non-200 within 30 s** of a crank crash loop beginning (kill -9 plus `LeaseHeld` loop);
    - **non-200 within 5 min** of RPC fully down;
    - **non-200 within 2 min** of a lane wedge (H1 reorg scenario).

### G-5 (Medium): a lane halted by `LeaseLost` raises no alert, stays halted for the life of the process, and is invisible to `/status` and `/healthz`
- **Where:**
  - `src/core/sender/index.ts:337-343`: `tick()` catches `LeaseLost` and calls `#halt()`.
  - `#halt` (`:169-171`) only writes `log.error("lane halted")`.
  - `operatorResume` (`:373`) refuses unless a second-sender alert is firing, so this halt can only be cleared by a restart. Nothing triggers a restart.
  - `idle()` (`crank.ts:111`) silently skips the lane.
- **Trigger:** the lease heartbeat gap goes above the TTL (60 s). The dispatch loop calls `lane.tick()`, and on repeated failures `loop()` backs off 2, 4, … up to 60 s (`supervisor/index.ts:20`), plus RPC timeouts inside the serialised lane queue. An RPC outage of about 2 min or more makes the gap exceed 60 s. A long `BEGIN EXCLUSIVE` or an event-loop stall does the same.
- **Impact:**
  - Throughput drops by one lane per occurrence, silently.
  - With every lane halted, the only signal is `send-idle` (a warn, after 15 min, only if targets > 0).
  - Not measured in the soak: the 60 s outage healed in under the TTL.
- **Repro:** `G-5`. A simulated-chain `Rig` lane. Delete the `wallet_leases` row, `tick()`, and the lane is halted with **0** firing alerts naming the wallet.
- **Fix (design):**
  - `#halt` raises `lane-halted:<chain>:<wallet>` as **critical**, with the reason.
  - Persist lane state to `keeper_runtime` (`lane:<wallet>` = `{halted, pending, lastTickAt}`) so `/status` and `/healthz` see it.
  - On `LeaseLost` with no foreign owner, try `lease.acquire()` on the next tick (re-reconcile first). Otherwise exit the process so the supervisor restarts it cleanly.
- **Verify:**
  - G-5 passes.
  - Soak "RPC outage 180 s" with 3 lanes. Target: **0 lanes halted 60 s after heal, or a critical `lane-halted` delivered within 60 s**.

### G-6 (Medium): wrong severities: dead process, gas insolvency, success collapse, H1 `stuck` and halted lanes are all `warn`, and severity is ignored by delivery anyway
- **Where:**
  - `src/core/alerts/engine.ts:16` hard-codes `"warn"` for every condition: `heartbeat:*`, `send-success` (under 50 %), `send-idle`, `wallet-low`, `hub-low` (hub below 2× daily burn), `observations-stale`.
  - `sender/index.ts:512`: `stuck:*` is `warn` (the soak report asks for critical).
  - `deliverAlerts` (`engine.ts:59-60`) puts severity only inside the JSON text. There is no priority (G-2), no different re-notify cadence and no mention.
- **Impact:**
  - An operator cannot distinguish "keeper-holder dead" or "hub cannot pay gas tomorrow" from a routine `p9:identity` info claim. Everything looks identical in the channel.
  - The rows that should page are the ones most likely to be ignored.
- **Repro:** `G-6`. A dead `keeper-holder` heartbeat and a `hub-low` condition both record `severity='warn'` (expected `critical`).
- **Fix (design):**
  - Take severity per check in `evaluateAlerts`: critical for `heartbeat:*`, `hub-low`, `send-success`, `send-idle` with targets, `observations-stale` over 10 min, and `stuck`; warn for the rest.
  - Prefix critical Telegram texts (`🔴 CRITICAL`) and use `disable_notification: false` for critical only (true for info and warn).
- **Verify:** G-6 passes, and soak "hub drained" (set the hub balance below 2× burn): **critical within 60 s**.

### G-7 (Medium): alert-channel failure is silent: no health impact, no counter, no fallback
- **Where:**
  - `engine.ts:51-67`: a failure throws and leaves `sent_at` alone.
  - `crank.ts:139-143` propagates it to `loop()`, which logs `loop-failed` (`supervisor/index.ts:16`).
  - Nothing is persisted. `/status` and `/healthz` cannot see it.
- **Triggers:**
  - A revoked or rotated bot token (401).
  - The bot removed from the group, or the chat migrated to a supergroup (403, or 400 "group chat was upgraded").
  - A wrong `chatId`.
  - Telegram blocked by egress.
  - A `webhookFile` with a typo in `kind`, which fails startup (good). A missing `webhookFile` is G-8.
- **Impact:** every critical alert, including second-sender and quarantine, is undelivered indefinitely while `/healthz` is 200.
- **Repro:** `G-7`. A critical alert, with every delivery attempt over 5 min getting 403. `status().healthy` stays `true`.
- **Fix (design):**
  - Persist `alerts:delivery` = `{lastOkAt, lastErrorAt, consecutiveFailures, lastStatus}` in `keeper_runtime`.
  - `healthy=false` when the oldest undelivered firing **critical** alert is older than 5 min, or there are more than 10 consecutive failures.
  - Optionally configure a second channel (Discord as well as Telegram) and fan critical alerts out to both.
  - The dead-man ping (G-3) should carry a "delivery broken" flag so the external monitor fails it.
- **Verify:** G-7 passes, and soak "Telegram 403 for 10 min" with a second-sender event injected. Target: **healthz non-200 within 5 min**.

### G-8 (Medium): alerting is optional even with `KEEPER_SEND=1`
- **Where:**
  - `src/core/supervisor/config.ts:13,63-65`: `webhookFile` is optional, and `webhook()` returns `undefined`.
  - `crank.ts:70,141`: `if (hook)` skips delivery silently, with no startup log line.
  - `deploy/operations.json.example` has **no** `webhookFile`.
  - Compare `crank.ts:40`, which already refuses `cfg.send && !ops.sendControlFile`.
- **Impact:** a sending deployment made from the example config runs with zero alert delivery. Second-sender halts, quarantines and insolvency are recorded only in SQLite.
- **Repro:** `G-8`, structural. There is no `cfg.send && !hook` refusal in `crank.ts`.
- **Fix (design):**
  - `if (cfg.send && !hook) throw new Error("sending requires webhookFile")`.
  - In monitor mode, log a `warn` at boot and raise a persistent `alerts:no-channel` alert visible in `/status`.
  - Add `webhookFile` to the example.
- **Verify:** G-8 passes (or a behavioural test of a crank boot with send=1 and no webhook), and the soak preflight asserts a webhook is configured.

### G-9 (Medium): the dedup window delays a critical alert that re-fires after resolving, and an escalation, by up to 15 min
- **Where:**
  - `engine.ts:57`: dedup is by `sent_at` only.
  - `alerts/index.ts:20-25`: re-raising a resolved key keeps the old `sent_at`.
  - A severity escalation from warn to critical on the same key is also not delivered until the window passes.
  - No "resolved" notification is ever sent.
- **Trigger:** the operator resumes a second-sender halt (`Lane.resume` / `#operatorResume` resolves the key), then a new foreign send happens within 15 min of the last delivery. The same applies to a quarantine cleared and then re-quarantined, and to `p9-reorg-loop`.
- **Impact:** the critical re-fire is withheld for up to 15 min. It is a second foreign signer on a keeper wallet, the most security-relevant alert in the system.
- **Repro:** `G-9`. Critical delivered at t=1 s, resolved, re-raised at t=120 s, delivery at t=120 s+1 ms: **1 send total** (expected 2).
- **Fix (design):**
  - Track `notified_state`/`notified_severity`.
  - Deliver immediately on any transition from resolved to firing, or on a severity increase.
  - Send one "resolved" message per firing episode.
  - Keep the 15 min window only for an unchanged, still-firing condition.
- **Verify:** G-9 passes, and soak scenario 8 (foreign send) run twice, 2 min apart with a resume between. Target: **2 critical messages, each within 60 s**.

### G-10 (Low): API exposure and hardening
- **Where:**
  - `src/processes/api.ts:12` listens on `0.0.0.0`.
  - `docs/RAILWAY.md:7` says "public ingress targeting that port". Compose binds `127.0.0.1:8787` (`deploy/compose.yaml`), which is fine.
  - `src/core/api/index.ts:12-14`: the bearer comparison is timing-safe, but the length check first leaks the token length (a 24-char minimum, random, so this is negligible).
  - There is no `maxConnections`, `headersTimeout` or `requestTimeout` tuning (Node defaults are 60 s and 300 s) and no 401 rate limit. Slowloris or connection floods from the public internet can exhaust the API child's file descriptors. The API heartbeat (a timer) stays fresh while the server is unresponsive.
  - Each authenticated `/status` runs `SELECT … FROM tx_journal GROUP BY wallet` (`status.ts:55-56`), a full scan over a table that is never pruned (L3), synchronously on the shared DB.
- **Fix (design):**
  - Bind to `127.0.0.1` unless `PORT` / public ingress is explicitly set.
  - Set `server.maxConnections=64`, `headersTimeout=10s` and `requestTimeout=15s`.
  - Cache `/status` for 5 s.
  - Compute `sends` incrementally, or over a time window.
- **Verify:** a loopback test with 500 idle sockets, then `/healthz` still answers within 1 s.

### G-11 (Low): alert text is truncated JSON with no human summary, and quarantine/critical raises use `nullLogger`
- **Where:**
  - `engine.ts:59` slices `JSON.stringify(...)` at 1900 UTF-16 units, so text can be cut mid-field, or mid-surrogate if a payload ever carries non-ASCII.
  - `registry/quarantine.ts:72`, `p9/quarantine.ts:49` and `p9/reorg.ts:31` raise critical alerts with `nullLogger`, so no `error` log line appears for them. The logs are the only trail when delivery is broken (G-7).
- **Fix (design):**
  - Write a human first line (`[CRITICAL] second-sender 0x70…99 nonce 7`), then a compact payload, and truncate on a code-point boundary.
  - Pass the real logger.

---

## Rejected hypotheses (with evidence)
- **Unauthenticated access or a missing token meaning open access:** rejected.
  - `apiServer` throws on a token under 24 characters (`api/index.ts:7`), and `apiToken()` refuses a short file (`supervisor/config.ts:58`).
  - Every route, including `/healthz`, checks the bearer before routing (`api/index.ts:13`). An empty header gives 401.
  - The comparison uses `timingSafeEqual`.
- **Routes that mutate state:** none. Only `GET /healthz` and `GET /status` exist (`api/index.ts:16`).
- **API leaking secrets:** rejected.
  - `/status` returns wallet addresses, balances, alert keys, ledger runtime and per-wallet send counts. It does not return alert payloads, RPC URLs, the webhook or journal raw bytes (pinned by `test/operations.test.ts` "exposes no journal raw bytes").
  - The API child's environment is allowlisted to PATH, TZ, TMPDIR, PORT, KEEPER_DB_PATH and KEEPER_OPERATIONS_FILE (`supervisor/environment.ts:18-22`), so the API process never holds keystore or RPC configuration.
- **Bot token in logs:** rejected for normal paths.
  - The webhook URL is `registerSecret`ed in the crank (`config.ts:69`), and the logger scrubs it from every string.
  - `deliverAlerts` errors carry only `HTTP <status>` or "Telegram refused alert".
  - Residual: only the full URL is registered, not the token substring, so an error that echoed the token alone would pass. No such path was found in `deliverAlerts`; `redirect:"error"` prevents a redirect leak.
- **Telegram MarkdownV2/HTML escaping causing a 400:** rejected. No `parse_mode` is sent (`engine.ts:60`), so the text is plain and no markup can be rejected.
- **The 4096-character Telegram limit:** rejected. Text is capped at 1900 characters (`engine.ts:59`). Discord's 2000 is also respected.
- **Delivery treating a Telegram HTTP 200 with `ok:false` as success:** rejected. `engine.ts:63` checks `ok === true`, and `test/operations.test.ts` pins it.
- **A dedup window suppressing a recurring critical alert *forever*:** rejected. The window is fixed at 15 min after the last send (`engine.ts:57`). The real problems are the opposite (G-1 spam) and a delay on re-fire (G-9).
- **An alert storm during a crash loop:** rejected as stated. A crash loop raises nothing at all (G-3), and `condition:*` timer rows survive restarts by design (`engine.ts:6-17`), so restarts do not re-fire alerts.
- **An unbounded in-memory alert queue or dedup map:** rejected. Alerts are SQLite rows, and each tick reads `LIMIT 25`. Growth is in the table (G-1), not in memory.
- **Disk full giving 200:** partly rejected. A failed heartbeat write is fatal (`supervisor/index.ts:8`, then `process.exit(1)`), so a persistently full disk kills the API child and the crank. The residual case, where the restart refreshes the boot heartbeat, is covered by G-4a.

## Soak scenario proposals (do not edit soak/; for step 3)
1. **fake-Telegram loopback:** an HTTPS loopback stub (self-signed CA trusted via `NODE_EXTRA_CA_CERTS`). It records every `sendMessage`, and modes are scriptable: ok, 429 with `retry_after`, 403, 400 for matching text, or hang.
2. **identity-claim flood** (G-1): count messages per hour against the alert count.
3. **429 storm with a concurrent critical alert** (G-2): measure the critical alert's delivery latency.
4. **channel 403 for 10 min with a second-sender event** (G-7): healthz non-200 within 5 min.
5. **crank permanent crash loop** (an unreadable password file) and **SIGSTOP crank 5 min** (G-3, G-4): a fake-Telegram message within 120 s, healthz non-200 within 30 s, dead-man stub pings stop.
6. **RPC fully down 180 s** with 3 lanes (G-4d, G-5): healthz non-200 within 5 min; 0 silently halted lanes after heal.
7. **double foreign send 2 min apart with a resume between** (G-9): 2 critical messages, each within 60 s.
8. **hub drained below 2× burn** (G-6): a critical alert within 60 s.
9. Add a `healthz` sampler metric to `report.json`: `healthzOkWhileBroken_ms` per fault (the target is 0 after the threshold).
