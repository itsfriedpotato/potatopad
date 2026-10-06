# Keeper audit step 2, round 2: surfaces g (alerts, healthz, API) and h (keys, config)

Reviewer: fresh round-2 skeptic. Worktree `argus-portal9/keeper`, branch `codex/argus-gk5` @ `4da52026`. No src/scripts/soak/deploy edits, no git writes, no network beyond loopback, KEEPER_SEND never set to 1.

**Population re-measured:**
- `raiseAlert(` call sites in `src/`: **25** (`grep -rn "raiseAlert(" src`, minus the definition). This matches round 1.
- Production delivery sites: **1** (`crank.ts:141`).
- Tests:
  - `g-alerts.test.ts` now has **10 tests** (was 11; the G-3 test was deleted).
  - `k-keys.test.ts` has **1 test**.
- Default run: `node --test test/audit/g-alerts.test.ts test/audit/k-keys.test.ts` gives **11 tests, 11 skipped, 0 fail**.
- With `AUDIT_RUN=1`: every remaining test fails, and each assertion message was checked against the code (see the notes).
- `npx tsc -p tsconfig.json --noEmit` is clean.

## Verdict table

| ID | R1 sev | Verdict | Final sev | Evidence (one line) |
|---|---|---|---|---|
| G-1 | H | CONFIRMED | **H** | Event keys are never resolved: `p9:identity:<tx>:<i>` (monitor.ts:251), `stuck:…:<nonce>` (sender:512), `silent-noop`/`reverted` (sender:589,592), `holders:scan/read:*` (holder.ts:66,74), `oldest-target` (planner:147). Each is re-selected every 15 min (engine.ts:57) with no ack path. The repo itself calls this a defect: reorg.ts:84 "so one benign reorg is not re-sent forever", and H22. |
| G-2 | H | CONFIRMED-DOWNGRADED | **M** | Ordering is `first_at` only (engine.ts:57), the loop throws on the first non-2xx (:62), and `retry_after` is ignored. But "never sent" holds only when the due rows outnumber what gets through under 429 (about 20/min, so more than about 300 permanent rows). Below that the critical is *delayed* by about rows/20 min. Starvation is reachable only through G-1's accumulation. |
| G-2b (poison row) | (in H) | CONFIRMED-DOWNGRADED | **L** | The mechanism is real, but no realistic row-specific permanent 400 was found: no `parse_mode`, text capped at 1900, and `alertText` is ASCII-only. A chat-wide 400 or 403 is G-7, not poison. |
| G-3 | H | **HANDOFF** (code part MERGED-INTO G-4) | n/a as code | An in-process dead-man cannot fire from a dead process. RAILWAY.md:15 deliberately delegates to "an authenticated external monitor", and railway.toml:10 has no health path because the bearer is required. That monitor is **missing from `docs/POTATO_HOST_HANDOFF_DRAFT.md`** (grep for external/uptime/dead finds nothing). The remaining code defect is that `/healthz` lies to that monitor, which is G-4. The R1 test was a regex over file contents; deleted. |
| G-4 | M | CONFIRMED-UPGRADED, **canonical** for G-3, B-4 and soak L1 | **H** | crank.ts:45 writes `keeper-crank` before `rpc.start()`/lanes. Supervisor backoff (at most 30 s) is under the 120 s window. `observationsStale` is not in `healthy` (status.ts:58). So the one documented detection mechanism (an external monitor on `/healthz`) reads green through a permanent crank crash loop or wedge, and no alert can fire either (only the crank delivers). Margin: liveness only, no funds at risk. Container death *is* caught (the API is gone). |
| G-5 | M | MERGED-INTO B-1/B-2 (lease) | M | `lease.heartbeat()` fails on a lapsed gap > TTL even with no rival (lease.ts:99). `#halt` only logs (sender:169), and the lane stays halted for the life of the process. G-5 adds the observability half: no alert, invisible to status. Keep the G-5 test as B's alert-side acceptance. |
| G-6 | M | CONFIRMED-DOWNGRADED | **L** | Every condition is hard-coded `warn` (engine.ts:16) and `stuck` is `warn`. But delivery ignores severity except as a JSON field, so the label alone changes nothing until the lifecycle redesign uses it. It is folded into that design. |
| G-7 | M | CONFIRMED | **M** | A 401/403 throws to `loop-failed` only. Nothing is persisted, health stays green, and an external monitor cannot see it. The behavioural test is valid. |
| G-8 | M | CONFIRMED-DOWNGRADED | **L** (+ hand-off checklist item) | `webhookFile` is documented optional (GK-5_OPERATIONS.md). Its absence from the example is right for the documented first run (SEND=0, Potato draft step 2). Telegram is a listed Potato input (H7). Precedent for a guard: crank.ts:39 refuses SEND without `sendControlFile`. A cheap fail-closed guard is still worth adding. The test is structural (see Test edits). |
| G-9 | M | CONFIRMED-DOWNGRADED | **L** | Real: the old `sent_at` survives a resolve and re-raise (alerts/index.ts:20-25). But every re-fire case (second-sender, quarantine, reorg-loop) already **halts** fail-safe; only the *notification* is late, by up to 15 min, and it comes right after an operator action. |
| G-10 | L | CONFIRMED (spot) | L | `api.ts` binds 0.0.0.0, and there is no timeout or connection tuning. The bearer is required on every route. |
| G-11 | L | CONFIRMED (spot) | L | `nullLogger` on critical raises at registry/quarantine.ts:72, p9/quarantine.ts:49 and p9/reorg.ts:31 (verified in the grep). |
| K-1 | M | CONFIRMED-DOWNGRADED | **L** | Mechanism verified (gas/index.ts:145-151; sender:473 is a raw `BigInt`). But `#pick` is priority-ordered (pool.ts:319-333), so a third-party endpoint answers only on failover. A high `eth_gasPrice` gives the endpoint nothing (no incentive). The operator ceiling is the **designed** control (HANDOFF H6: "a price ceiling under the market means nothing sends, by design"). Loss is bounded per tx by `maxGas × ceiling` and by wallet balances. The real lever is ceiling guidance (8× market in the example). |
| K-6 | L | CONFIRMED (spot) | L | rehearse-p9.ts:50 checks only `anvil/` plus chain `0x13b2`, with no fork check. LocalSigner signs chain 5042 with the public anvil key. No M funds are involved, and the script is not in the image (Dockerfile:11). |
| K-13 | L | CONFIRMED (spot) | L (borderline Info) | finality-probe.ts:65 prints `e.url`, and the url goes into the OUT json. The operator supplied the URL on argv, so it is already in their shell history. The script does ship in the image. |
| K-2..K-5, K-7..K-12 | L | not re-reviewed beyond reading | L | No reason found to move them. K-9 (no HEALTHCHECK, silent crash loop) is a duplicate of G-4 plus the G-3 hand-off. |

**Canonical picks for the overlaps:**
- **G-4** is the canonical finding for the silent crank outage. It subsumes G-3 (code part), B-4 and soak L1.
- B-4's behavioural spawn test (`b-lease.test.ts`, "a crank that heartbeats at boot and then crash-loops") is the best repro for the crash-loop sub-case. G-4a/G-4b cover the HTTP mapping and the wedge.
- **B-1/B-2** are canonical for the lease-loss halt, with G-5 as their alert/visibility acceptance test.
- **G-6** carries H1's `stuck`-is-warn point, at Low.

## Per-finding notes

### G-1: confirmed High
- **engine.ts read in full.** `condition()` resolves only the condition keys it evaluates. `deliverAlerts` re-selects any `state='firing'` row whose `sent_at` is at least 15 min old.
- **All 25 raise sites were checked against the resolve sites** (`grep "state *= *'resolved'"`). The event-shaped keys with no resolve path are:
  - `p9:identity:*` (resolved only on orphan, monitor.ts:182);
  - `stuck:*:<nonce>`;
  - `silent-noop:*` and `reverted:*` (one occurrence makes them permanent);
  - `holders:scan:*`, `holders:read:*` and `holders:no-sources`;
  - `oldest-target`.
- **Nag-until-ack is not the intended design:**
  - No ack mechanism exists. GK-5 ops says hand-editing the alerts table "is not a recovery procedure".
  - The codebase already contains the intended event lifecycle for one family: `settleReorgAlert` resolves once a delivery postdates the latest raise. The comment says "so one benign reorg is not re-sent forever", and HANDOFF H22 repeats it.
  - The other event families never got it.
- **Rows are never pruned** (only the `condition:` timers are deleted).
- **Impact model:** permanent rows are monotone. `stuck` and `identity` are per-nonce and per-claim, so they are unbounded; the rest are bounded by module, kind or source. At R permanent rows the channel gets 96·R messages a day. R=30 is about 2,900 a day, so the channel gets muted, which defeats every critical alert.
- **Severity stays High:** it disables the alerting system over normal operation, not under attack.
- **Test G-1:** behavioural, fails with "delivered 9 times in 2 h". Correct.

### G-2: downgraded to Medium
- Ordering and the early break are verified.
- **Re-modelled for the 429 window:**
  - `sent_at` is written per row (engine.ts:65), so every tick makes progress up to the 429.
  - The alerts loop then backs off to at most 60 s (supervisor/index.ts:20). Telegram's group limit is about 20/min, so throughput is about 20 rows/min.
  - A new critical sorts after every due row, so it waits about R_due/20 minutes.
  - Permanent starvation needs R above about 300 rows re-becoming due every 15 min, which is reachable only through G-1.
- G-2a is still a valid repro of the *priority inversion*: it is single-tick and shows the critical not reached. Its message says "waited", not "never", which is accurate.
- G-2b (poison) is downgraded to Low (see the table). The test is kept, because poison-row isolation is part of the lifecycle fix.

### G-3: HANDOFF
- The test asserted that the literal strings `deliverAlerts|deadman|watchdog` appear in three files. That is a file-shape check, and a comment containing "watchdog" would pass it. **Deleted.**
- **The external monitor is the documented design.** The gap is that it is not on Potato's checklist.
- **Hand-off item for the Potato draft:**
  - an external uptime monitor polling authenticated `/healthz`, and alerting on a non-200 or no answer for at least 2 polls;
  - plus a push-style dead-man check (below), alerting to a channel *other than* the keeper's own Telegram bot.
- The in-container supervisor watchdog is a code improvement under G-4: the supervisor survives child crash loops and can count them.

### G-4: upgraded to High, canonical
- Verified:
  - crank.ts:45 writes the boot heartbeat before `try { … await rpc.start()`;
  - the heartbeat is a `setInterval` independent of work;
  - `healthy` is heartbeats only.
- **Why High rather than Medium (round 1) or L1 (soak):** the soak rated L1 Low because "nothing acts on it today". But the deployment doc's only liveness control is an external monitor on `/healthz`. Once that monitor exists, this defect is exactly what blinds it.
- **Example:** a persistent crank fault (password file rotated, every RPC revoked, `LeaseHeld` per M1, module config error) gives a keeper that is down indefinitely, with green health and zero alerts.
- No funds are at risk. The keeper's product *is* liveness.
- **Test G-4a** was extended with a second case: a crash loop after a healthy run, with the observation 10 min old. Both cases fail on current code. `observationsStale` is not in `healthy`, so a fix that only checks that an observation row exists cannot pass.
- **Test G-4b** uses `p9:discovered-at`, a real key (crank.ts:177, p9/status.ts:59). Valid, but it applies only when p9 is enabled.

### G-5: merged into B-1/B-2
- `heartbeat()` is `UPDATE … WHERE ? - heartbeat_at <= ttl`. A lapsed lease with no rival therefore gives `LeaseLost`, which gives a permanent halt. Severity follows the B finding (Medium).
- The G-5 test (deleting the `wallet_leases` row) reaches the same `changes !== 1` branch, so it is a faithful repro.

### G-7: confirmed Medium
- The test calls `status(store, [], …)`, so `healthy` is vacuously true from heartbeats. It is a correct isolation of the delivery signal.

### G-8: downgraded to Low
- Alerting is deliberately optional for monitor-mode first runs. It is not stated as optional for SEND=1, and there is a sibling guard at crank.ts:39.
- Hand-off: the Potato cutover checklist (the step that flips SEND=1) must require `webhookFile` plus a test message.

### K-1: downgraded to Low
**Arc fee model, from the repo:**
- gas/index.ts:1-27 and HANDOFF H6: gas is native USDC at 18 decimals.
- The base fee is pinned at 20 gwei, and `eth_gasPrice` reads 25.
- The keeper deliberately sends **legacy (type 0)** at `eth_gasPrice × headroom`, so it pays the full price.
- Real cranks paid 20–48 gwei, and the PRD saw 117 gwei on 09-15. A tight base-fee clamp (k=3, so 60 gwei) could therefore refuse genuine spikes. That argues for a cross-endpoint check plus ceiling guidance rather than a hard base-fee clamp.

**Endpoint selection:** priority-ordered, with failover to third parties only on weakness or rate-limit. A garbage `0xZZ` at sender:473 throwing outside `AllEndpointsFailed` is real but Low.

**Test K-1:** behavioural, fails with "signed gas price 200 gwei was dictated by one eth_gasPrice answer". Kept as the acceptance test for the hardening.

## Test edits (test/audit only)
- **`g-alerts.test.ts`:**
  - **Deleted** `G-3` (structural regex; the finding is now HANDOFF).
  - **Extended** `G-4a` with the stale-observation crash-loop case.
  - Header updated with the round-2 notes.
  - The `src()` helper stays, because G-8 uses it.
  - **G-8 is still structural.** It cannot become a behavioural boot test here, because that needs a KEEPER_SEND=1 crank boot, which is forbidden in this audit. Step 3 should put the guard in `crank.ts` next to line 39 (which matches the regex), or replace the test with a boot test in CI.
- **`k-keys.test.ts`:** unchanged.
- **After the edits:**
  - default run: 11 skipped, 0 fail;
  - `AUDIT_RUN=1`: all 11 fail for their stated reasons;
  - tsc is clean.

## Fix designs (design only)

### 1. Alert lifecycle
- **Schema (migration):** add these columns to `alerts`:
  - `kind TEXT NOT NULL DEFAULT 'condition'` (`'condition'|'event'`);
  - `notified_at`, `notified_severity`, `notified_state`;
  - `attempts INTEGER DEFAULT 0`, `last_error TEXT`, `next_attempt_at`, `parked INTEGER DEFAULT 0`.
- **`raiseAlert(store, log, key, severity, payload, now, kind)`:**
  - Event sites pass `'event'`: `p9:identity:*`, `silent-noop`, `reverted`, `holders:*`, `oldest-target`, `p9-reorg:*`, `p9-receipt:*`.
  - On re-raise of a resolved key, or on a severity increase, clear `notified_at` so the alert goes out immediately (fixes G-9).
- **Lifecycle:**
  - An *event* is delivered once, then set to `state='delivered'` in the same UPDATE as `sent_at`. This generalises `settleReorgAlert`.
  - A *condition* re-notifies while firing on a backoff of 15 min, 1 h, 4 h, then daily.
  - Exactly one "RESOLVED" message is sent per episode on the firing-to-resolved transition (only when `notified_at` is set).
  - `stuck:*` gets a resolve when its nonce is included, dropped or replaced (journal state change in `#reconcile`).
- **Retention:** delete delivered or resolved rows older than 30 days. Cap the `/status` alert list (for example 50, plus counts by prefix).
- **Delivery order:** `WHERE state='firing' AND parked=0 AND (next_attempt_at IS NULL OR next_attempt_at<=now) AND due(...) ORDER BY (severity='critical') DESC, (notified_at IS NULL) DESC, first_at LIMIT 25`.
- **Pacing:** at most 1 message/s per chat, and at most 15 per tick.
- **429:**
  - Parse Telegram `parameters.retry_after`, or Discord `Retry-After` / `retry_after`.
  - Write a channel-level `alerts:delivery.next_attempt_at = now + retry_after`, **stop the batch, and do not throw**. A throw puts evaluation into loop backoff too.
- **Other non-2xx or timeout:** per row, `attempts++` and `last_error = "HTTP nnn"`, then **continue with the next row**.
  - If every row in a tick fails with the same status, treat it as a channel failure (stop, and record it in G-7 state).
  - After 5 attempts on one row while other rows succeed, set `parked=1` and raise `alert-delivery-poison:<key>` (critical, short fixed text, no payload). That isolates the poison row.
- **Message format:** a human first line (`[CRITICAL] second-sender 0x70…99 nonce 7`), then compact JSON, truncated on a code-point boundary. `disable_notification` is true for info and warn. Use the real logger at the critical sites (G-11).
- **Acceptance:**
  - G-1, G-2a, G-2b and G-9 pass.
  - Soak: an identity flood stays at or below alerts plus constant per hour; a 429 storm still delivers a concurrent critical within 60 s after `retry_after`.

### 2. Liveness
- **`/healthz` semantics.** The answer is "the keeper is doing its job", not "timers fire". `healthy` is the AND of:
  1. The required process heartbeats are fresh, as today.
  2. `keeper-crank-ready` is fresh. It is written only from inside `runCrank` after lanes open, by the `observe` loop on success. The boot heartbeat becomes `keeper-crank-boot`, informational only.
  3. The observation snapshot is at most 120 s old (`observationsStale` joins `healthy`).
  4. Progress markers are fresh for each enabled module: `p9:discovered-at` at most 5 min, p6p7 `tailAt` at most 5 min, and `rpc:last-ok-at` (written by `RpcPool` on any success) at most 2 min.
  5. No lane is halted. Lane state is persisted to `keeper_runtime` `lane:<wallet>` by B-1/B-2/G-5's fix.
  6. Alert delivery is healthy: no firing critical alert has gone undelivered for more than 5 min, and `alerts:delivery.consecutiveFailures` is at most 10. This is G-7; when no webhook is configured, condition 6 is not evaluated.
  7. The supervisor has seen fewer than 3 restarts of any child in 5 min. The supervisor writes `supervisor:restarts` into the DB; it survives child crash loops.
- **Body:** return 503 with `{healthy:false, reasons:[…]}` behind the bearer.
- **External dead-man (HANDOFF to Potato; the only cover for total container or host death):**
  - (a) An **external poller** on `/healthz` with the bearer, every 60 s, alerting after 2 failures. It goes to a channel independent of the keeper's bot: email or SMS, or a second Telegram bot.
  - (b) Optional code, small: a **push ping**. A file-configured `deadmanUrlFile` (registered secret, HTTPS only) is GET-requested by the crank's `alerts` loop only when the condition-1–7 health is true. A healthchecks.io-style service then pages when pings stop. This covers the case where ingress or the poller is misconfigured.
  - Add both to `docs/POTATO_HOST_HANDOFF_DRAFT.md` and to the cutover checklist alongside the G-8 webhook requirement.
- **In-container watchdog:**
  - The supervisor (or the API child, which already holds the DB) raises `crash-loop:<child>` (critical) after 3 restarts in 5 min.
  - When the crank is not ready, the API child may run `deliverAlerts` for **critical rows only**, under a DB lease so the two never double-send.
  - This is optional if (a) and (b) are in place.
- **Acceptance:**
  - G-4a, G-4b and B-4 pass.
  - Soak:
    - non-200 within 30 s of a crank crash loop;
    - non-200 within 5 min of RPC fully down;
    - non-200 within 2 min of a lane halt or wedge;
    - the dead-man stub stops receiving pings within 1 interval.

### 3. Fee sanity (K-1, Low hardening)
- **One function** `marketPrice()` in `GasPlanner`, used by `price()` and by sender:473. It replaces the raw `BigInt(pool.request("eth_gasPrice"))`, and `big()` validates the quantity, so `0xZZ` becomes a deferral, not a tick-wide throw.
- **Cross-check:**
  - Read `eth_gasPrice` from the primary, and `baseFeePerGas` of `latest` (one `eth_getBlockByNumber`, already cheap).
  - If `gasPrice > baseFee × K` (K configurable, default 4; it must clear the observed 117 gwei spike only if the base fee itself rose), query `eth_gasPrice` on a second active endpoint and use the **lower** of the two.
  - If both disagree with the base fee by more than K, sign at the lower value, as long as it is at or below the ceiling. Raise `gas-price-skew` (warn, condition, resolves when sources agree).
  - Never raise above the existing ceiling; the ceiling stays the hard control.
- **Config guidance (HANDOFF H6):** recommend `KEEPER_MAX_GAS_PRICE_WEI` at about 3–5× the measured market, re-measured on Potato's paid endpoint, instead of the example's 8×. Add a burn-rate condition alert, for example `dailyBurnUsd > 3 × 7-day median`, so sustained overpay is visible whatever the cause.
- **Acceptance:**
  - The K-1 test passes (price at most 80 gwei, or a refusal).
  - When every source agrees at 25 gwei, the price is 27.5 gwei, unchanged.
  - A `0xZZ` answer defers the lane and does not throw out of `tick()`.
