# Keeper audit step 2, surface (f): storage

Branch `codex/argus-gk5`, worktree `argus-portal9/keeper`, read-only on src/ scripts/ migrations/ soak/ deploy/.
Repro tests: `keeper/test/audit/f-storage.test.ts` (3 tests: F-1, F-2, F-3). Default run: 3 skipped. `AUDIT_RUN=1`: 3 fail (verified). `npx tsc -p tsconfig.json --noEmit`: clean.
Scratch experiments (not committed): `scratchpad/exp/e1.ts … e4.ts, race.sh, race2.sh, opener*.ts`. All on-disk DBs were made under the scratchpad and deleted.

## Summary

| ID | Sev | One line |
|---|---|---|
| F-1 | **M** | `Planner.reconcileJournal` re-reads every settled p6p7 action on every 1 s dispatch tick: 26 µs per historical action, synchronous (1.3 s per tick at 50,000 actions) |
| F-2 | **M** (L3, raised) | Nothing is pruned, and 7 per-pass queries plus `quick_check` on every open scan the whole history. Measured 1.7 KB per sent tx; 50–320 ms per query per pass at 300k rows (~13 days at soak rate), all on the crank's event loop |
| F-3 | **M** | One failed heartbeat write (a single SQLITE_BUSY after a >5 s lock, or SQLITE_FULL) is fatal: `process.exit(1)` skips `lane.close()`, so the next crank waits out the 60 s lease TTL |
| F-4 | L | `PRAGMA journal_mode=WAL` runs before `busy_timeout`, and the migration runner reads `schema_migrations` outside its write lock. Concurrent opens fail: 8 of 24 measured with "database is locked", and a new migration also produces "duplicate column" |
| F-5 | L | No backup and no restore procedure. A naive `cp` of a live WAL DB loses up to the WAL's contents. Restoring an older snapshot halts every lane that sent since (safe, but undocumented) |
| F-6 | L | `Store.tx` and `#migrate` hide SQLITE_FULL behind "cannot rollback - no transaction is active" |
| F-7 | L | The Railway bootstrap sets no umask, so `keeper.sqlite` is 0644. The systemd unit uses `UMask=0077` |
| F-8 | L (design) | The obvious L3 fix, pruning `tx_journal`, breaks 4 invariants unless designed for: id reuse, receipt markers keyed by id, `maxNonce` for second-sender detection, and per-action cursors |

No High. No path to a duplicate send was found in storage (see Rejected R1–R4).

---

## F-1 (M): reconcileJournal is O(all historical p6p7 actions) on every dispatch tick

- **Where:** `src/core/planner/index.ts:109-143`, called from `src/modules/p6p7/runtime.ts:146` (`dispatch()`), and `dispatch` runs on the 1 s loop (`src/core/supervisor/crank.ts`, `loop("dispatch", jobs.dispatch, 1000, …)`).
- **Mechanism:**
  - `SELECT DISTINCT action_id,chain_id FROM tx_journal WHERE module='p6p7' AND state<>'pending'` returns every action ever settled.
  - For each one it runs `journal.byAction()` and `getCursor('planner','topic','journal:'+action_id)`, then `continue`s, because the cursor already equals `latest.id`.
  - The skip check comes after both reads, so a settled action costs 2 statements on every tick, forever.
  - It also writes one `cursors` row per p6p7 action, and those are never deleted.
- **Measured** (in-memory DB, real `Planner`, `e3.ts`), steady-state tick with nothing new:

| settled p6p7 actions | statements per tick | ms per tick |
|---|---|---|
| 1,000 | 2,001 | 30.1 |
| 2,000 | 4,001 (test) | ~60 |
| 10,000 | 20,001 | 290 |
| 50,000 | 100,001 | 1,301 |

- **Impact:** `node:sqlite` is synchronous, so this blocks the crank's whole event loop.
  - Sender reconcile, lease heartbeat, head follower, P9 passes and alerts all stall behind it.
  - At 50k actions the dispatch loop alone holds the thread for about 57 % of wall time.
  - At about 200k actions (~5 s per tick) the loop is saturated, and the 30 s lease heartbeat and every lane tick slip.
  - There is no duplicate: the effect is throughput collapse and stalled lanes, worst case lease-lost refusals.
  - **Severity is M because P6/P7 sending volume is not measured** (the soak was P9-only). It is H if P6/P7 sends more than about 1k actions/day (about 1 year to 365k actions, about 9.5 s per tick).
- **Repro:** `F-1` in `test/audit/f-storage.test.ts`. 2,000 settled actions, one priming pass, then the statement count of a second pass is asserted ≤ 10. Current code: 4,001.
- **Fix (design):**
  - Keep one high-water mark of the max `tx_journal.id` reconciled for p6p7, and select only `id > hwm AND state<>'pending'`.
  - Actions that were still pending stay unreconciled. Track them as a small set: either a `planner_open_actions` table, or `SELECT DISTINCT action_id … WHERE module='p6p7' AND id > hwm OR action_id IN (open)`.
  - Drop the per-action `cursors` rows, or migrate them to the single high-water mark.
  - Index `tx_journal(module, id)` or use the PK range.
- **Verification:**
  - The F-1 test passes: constant statement count.
  - Add a timing guard: 50k settled actions, steady tick < 5 ms.
  - Soak S-a (below): crank event-loop lag p99 < 100 ms with 50k preloaded p6p7 actions.

## F-2 (M, raises soak L3): unbounded growth turns into O(history) work per pass and per open

- **Growth, measured:**
  - 1,767 B per `tx_journal` row including its 6 indexes (in-memory page count, realistic P9 row: `e1.ts`).
  - 1,699 B per journal row in a 300k-row file DB (486.2 MiB) that also carries the per-row side rows the code writes. All of the following are written per tx and never deleted:
    - `keeper_runtime` `gas-cost:<hash>` (`src/core/gasmgr/burn.ts:23`);
    - `p9:receipt:<id>` (`src/modules/p9/operations.ts`);
    - `holder_receipts` (`src/modules/holders/store.ts:105`).
  - Soak `soak-2h`: 982 sends/h, 2.3 MiB/h after the WAL plateau. That is about 55 MiB/day and about 20 GiB/year, confirming L3.
  - Other append-only tables:
    - `alerts` rows keyed per nonce or per id: `stuck:<chain>:<wallet>:<nonce>`, `p9-receipt:<id>` (resolved, never deleted);
    - `cursors` `journal:<action_id>` (F-1);
    - `p9_monitor_evidence` `buys:<token>` rows, one per buy, deleted only on an H22b rollback (`src/modules/p9/monitor.ts:203`);
    - `ledger_logs`, canonical evidence by design. Its `publish()` re-scans every fee log every 30 min (`src/modules/ledger/publish.ts:52-100`).
- **Per-pass full scans** (300k rows, file DB, warm page cache, `e2.ts`):

| Query (file:line) | Loop | ms |
|---|---|---|
| `src/modules/p9/monitor-runner.ts:64` max(updated_at) | p9-monitor 30 s | 303.9 |
| `src/core/planner/index.ts:113` DISTINCT p6p7 | dispatch 1 s | 318.7 (plus F-1) |
| `src/core/gasmgr/burn.ts:38` `LIKE 'gas-cost:%'` + json_extract | observations 30 s | 95.7 |
| `src/modules/p9/operations.ts:12` | p9-reconcile 30 s | 92.3 |
| `src/modules/holders/store.ts:89` (no LIMIT) | holder pass | 87.3 |
| `src/core/gasmgr/burn.ts:12` / `:32` | observations 30 s | 58.9 / similar |
| `src/core/api/status.ts:53/54/56` | per `/status` (api process) | 48 / 55 / 111 |

  - `EXPLAIN QUERY PLAN` shows `SCAN j`, or a SEARCH over the partial index `tx_journal_action_once` (`WHERE state='included'`), which holds every included row.
- **Open cost:**
  - `Store.open` runs `PRAGMA quick_check` on every open (`src/core/store/index.ts:101`). It took 535 ms for 486 MiB, warm.
  - Every child (crank, api, holder, ledger) and every operator script (`lane-resume.ts`, `registry-quarantine.ts`) pays this, the children concurrently at each start.
  - At about 20 GiB that is about 22 s warm. A fresh container has a cold page cache and is bound by volume read throughput: 20 GiB at 100–200 MB/s is 100–200 s per open, inside the crash-restart path.
- **Impact:**
  - Linear degradation of every loop sharing the crank's thread, plus restart time that grows without limit.
  - Disk needs sizing with no ceiling.
  - No duplicate.
- **Repro:** `F-2` in the test file. 100k settled, already post-processed rows with realistic sizes; each of the 7 hot queries must run in ≤ 5 ms. Current code: 15–56 ms each, and all 7 fail. If step 3 chooses retention, call the prune entry point before timing.
- **Fix (design):**
  - (a) Indexes that match the hot predicates:
    - `tx_journal(module, state, verdict, updated_at)` for monitor-runner;
    - `tx_journal(state, updated_at)` for burn.ts;
    - replace the "NOT EXISTS marker" queries (operations.ts, holders:89) with a per-consumer high-water mark on `tx_journal.id`, as in F-1.
    - `burn.ts:38`: store gas cost in a dedicated table indexed by `at`, not `keeper_runtime LIKE`.
  - (b) Retention: archive or delete terminal rows older than R days (R ≥ 7, and longer than any finality or reorg window), together with their side rows. Respect the F-8 constraints.
  - (c) Replace the per-open `quick_check` with a size-bounded check, e.g. `PRAGMA quick_check(N)`, or only on unclean-shutdown evidence, or a periodic background check. Keep the full check in an operator command.
- **Verification:**
  - The F-2 test passes.
  - Startup test: `Store.open` on a 1 GiB DB < 1 s.
  - Soak S-a and S-f: disk growth after the retention window ≤ 1 MiB/day (flat); event-loop lag p99 < 100 ms with 1M preloaded rows.

## F-3 (M): one transient SQLITE_BUSY or SQLITE_FULL heartbeat failure kills the process and costs the 60 s lease TTL

- **Where:**
  - `src/core/supervisor/index.ts:5-9`: the first throwing `beat()` calls `onFailure`.
  - `onFailure` is `process.exit(1)` in four places:
    - `src/processes/crank.ts:45` and `:221`, before `lane.close()` at `:226`;
    - `src/processes/api.ts:11`;
    - `src/processes/holder.ts:28`;
    - `src/processes/ledger.ts:16`.
  - `busy_timeout` is 5000 (`src/core/store/index.ts:98`).
- **Trigger:**
  - Any other connection holds the write lock for more than 5 s while a beat lands. Candidates: an operator `sqlite3` session with `BEGIN`; a large ledger re-crawl `DELETE FROM ledger_logs WHERE stream=?` (`src/modules/ledger/crawler.ts:65`); a future in-place `VACUUM` after pruning (F-8); migrations of another container on a compose deploy.
  - Or one SQLITE_FULL.
  - The soak saw both: chaos #10 restarted the api child; chaos #9 caused 10 crank restarts while the volume was full.
  - The crank "tolerating" the 20 s EXCLUSIVE was timing luck. With a 30 s beat and a 20 s hold, P(beat lands with >5 s of hold left) = 15/30 = 50 %.
- **Impact:**
  - The crank exits without releasing its leases, so `LeaseHeld` makes it wait 60 s (soak M1): 60+ s of no sends per event.
  - The api restarts.
  - No duplicate.
- **Repro:** `F-3` in the test file (about 6 s). Two connections to a file DB: one holds `BEGIN IMMEDIATE` for 5.6 s, then releases. The test asserts `onFailure` was not called and heartbeats resumed. Current code: `onFailure(Error: database is locked, errcode 5)`.
- **Fix (design):**
  - Treat SQLITE_BUSY and SQLITE_FULL in the heartbeat as transient. Retry each interval, and become fatal only when the heartbeat row is older than a budget below the health/lease thresholds (e.g. 90 s), or after K consecutive failures.
  - Route fatal exits through the same shutdown path that runs `lane.close()`.
- **Verification:**
  - The F-3 test passes.
  - Soak S-b: a 6 s write lock every 40 s for 30 min gives 0 crank or api restarts and 0 `LeaseHeld`.

## F-4 (L): concurrent opens fail; the migration runner races itself

- **Where:**
  - `src/core/store/index.ts:95-98`: `journal_mode = WAL` is issued while `busy_timeout` is still 0.
  - `:114`: `done` is read outside a transaction, then `:121` takes `BEGIN IMMEDIATE` and applies `files.slice(done.length)` without re-reading.
- **Measured:**
  - 4 processes opening an up-to-date WAL DB at the same instant, 6 rounds: **8 of 24 failed with "database is locked"**.
  - Isolated with raw pragmas (`opener2.ts`): the failure is always at `PRAGMA journal_mode = WAL` (4/32). Setting `busy_timeout` first: 0/32.
  - New migration 017 (`ALTER TABLE … ADD COLUMN`), 4 concurrent openers × 6 rounds: 9 "duplicate column name" plus 6 "database is locked" failures. Fresh DB: "table wallet_leases already exists" and others.
  - In every case the failed migration rolled back, and the DB ended correct (17 applied).
  - An operator opener while a writer commits continuously: 20/20 ok.
- **Impact:**
  - At service start, Railway's `service.ts` spawns crank, api and optionally holder and ledger simultaneously; compose starts 4 containers.
  - About 1 child in 3 crash-loops once per start, and nearly all do once per deploy that adds a migration.
  - This happens before any lease is taken, so there is no TTL cost and no data risk.
- **Fix:**
  - Issue `busy_timeout` before `journal_mode`.
  - Inside the `BEGIN IMMEDIATE`, re-select `MAX(version)` and skip migrations already applied.
- **Verification:**
  - A test with 4 child processes opening concurrently, a new migration pending, over 20 rounds gives 0 failures.
  - Soak S-c.

## F-5 (L): no backup, no restore procedure; a naive copy is unsafe; restore behaviour is untested

- **Searched:**
  - `scripts/`, `deploy/`, `railway.toml`, `docs/`, `README.md` and `HANDOFF.md` for backup, snapshot and restore.
  - Nothing about the DB was found. `docs/RAILWAY.md:5` requires "one persistent volume at /state" and nothing else.
  - No `VACUUM INTO`, backup API or `wal_checkpoint` anywhere in `src/`.
- **Naive copy:** `cp /state/keeper.sqlite` without `-wal` drops every commit not yet checkpointed. The auto-checkpoint is at about 4 MiB of WAL, about 2,300 journal rows at 1.7 KB. A copy taken during a checkpoint can be torn; `quick_check` at open would refuse it (good).
- **Restore of an older snapshot, analysed against the code:**
  - **Not a duplicate path:**
    - `src/core/sender/index.ts:237-241`: chain `latest > max(journal maxNonce+1, floor)` gives a second-sender halt plus a critical alert.
    - `:244-248`: a mempool pending count above our nonce gives a halt.
    - Restored pending rows whose nonce was consumed by an unrestored tx go to the `#resolveNonce` foreign path (`:444-457`) and halt.
    - Hub top-ups (`src/core/gasmgr/manager.ts:26-32`) are journal-idempotent per hour cycle. They are covered by the same halt, since the hub's nonce moved past the restored max.
  - **Consequence:** every lane that sent after the snapshot halts and needs `scripts/lane-resume.ts`, one wallet at a time.
  - Quarantine and clear requests, wallet floors and cursors roll back. Cursors re-scan, which is safe.
  - Total volume loss: journal empty, so the chain count is the baseline (`:236` comment); there is no halt and work re-plans from chain state.
- **Fix:**
  - Add an online backup: the `node:sqlite` `backup()` API, or `VACUUM INTO '/state/backup-<ts>.sqlite'`. Run it from a keyless operator script and optionally a daily loop that keeps N copies. Railway volume snapshots, if used, must be crash-consistent (whole volume, atomic).
  - Document the restore runbook: stop service, restore, start with `KEEPER_SEND=0`, read each lane's halt, `lane-resume` per wallet, then enable send.
- **Verification:** soak S-d and S-e.

## F-6 (L): ROLLBACK after SQLITE_FULL hides the real error

- **Where:** `src/core/store/index.ts:140-143` (`tx`) and `:126-128` (`#migrate`).
- **Measured** (`e1.ts`, `max_page_count` to force SQLITE_FULL inside `Store.tx`): the thrown error is `cannot rollback - no transaction is active`. SQLite auto-rolled back on SQLITE_FULL, and the catch's `ROLLBACK` throws over the original.
  - In `#migrate` the original `StoreError("migration … failed: database or disk is full")` is likewise replaced by a raw Error.
  - The connection stays usable: a later BEGIN/ROLLBACK succeeded.
- **Impact:** logs and alerts show the wrong cause during ENOSPC, which slows incident diagnosis. No state impact.
- **Fix:** in the catch, run `ROLLBACK` only if `!db.isTransaction` (`DatabaseSync.isTransaction`), or wrap it in try/catch and always rethrow the original.
- **Verification:** a unit test using `max_page_count` asserts the error message matches /full/.

## F-7 (L/info): DB file mode on Railway

- `src/processes/service.ts` drops to uid 1000 and sets no umask. Measured under umask 022: `keeper.sqlite` is `-rw-r--r--`.
- `deploy/argus-keeper@.service` sets `UMask=0077`.
- The DB holds no key material (R5), but it does hold the operator audit trail, alert payloads and wallet inventory.
- **Fix:** `process.umask(0o077)` in `service.ts` before the first open, plus a chmod 600 of the three files in the existing root bootstrap loop.

## F-8 (L, design constraint for the L3/F-2 retention fix)

Pruning `tx_journal` naively creates real bugs:

1. **Id reuse.** `tx_journal.id` is `INTEGER PRIMARY KEY` without AUTOINCREMENT (migration 002), so deleting the max-id rows recycles ids. These all key on journal id and would then match a new row: `holder_receipts.journal_id`, `keeper_runtime p9:receipt:<id>`, `alerts p9-receipt:<id>`, and the planner cursors comparing `latest.id`. A new receipt would be treated as already processed, which is lost work. Fix: never delete the max id per table (keep the newest N), or migrate to AUTOINCREMENT.
2. **Second-sender detection** (`src/core/sender/index.ts:237`) depends on `journal.maxNonce(wallet)`. Pruning every row of a wallet makes `known` undefined, which disables the idle-foreign check. Fix: before pruning, raise `wallet_nonce_floor` to the max nonce, and keep the newest row per wallet.
3. **Action idempotency.** `tx_journal_action_once` and `actionOutcome` are the at-most-once guard for deterministic action ids (`hub:<hub>:<cycle>:<to>`). Retention must exceed every action-id reuse window: 1 h today.
4. Delete side rows in the same transaction. Never run in-place `VACUUM` while the service runs: it takes the write lock for its whole duration, which triggers F-3. Use `auto_vacuum=INCREMENTAL` or `VACUUM INTO` offline.

---

## Rejected hypotheses (with evidence)

- **R1. "synchronous=NORMAL loses the last commit on power loss."**
  - It is FULL: `src/core/store/index.ts:96`, asserted by `test/store.test.ts` (`synchronous === 2`).
  - Every connection goes through `Store.open`. The only `new DatabaseSync` in `src/` is at `src/core/store/index.ts:36`, and all processes and scripts call `Store.open` (grep).
  - In WAL mode with FULL, the journal insert is fsynced before `insert()` returns, which is before the broadcast.
- **R2. "Signed raw is not durable before eth_sendRawTransaction / a crash between broadcast and journal write re-signs the nonce."**
  - `journal.insert` (pending, `out=1`, raw stored: `src/core/journal/index.ts:181-203`) commits at `src/core/sender/index.ts:264`, before `#broadcast` at `:271`.
  - If `recordBroadcast` fails after the broadcast (ENOSPC or BUSY), the row stays `broadcasts=0, out=1`. The restart path `:465-469` rebroadcasts the **same raw and same hash**.
  - Soak chaos #9 exercised exactly this ("a recordBroadcast that failed after broadcasting") with 0 duplicates.
  - A crash between `signer.sign` and `insert` discards an unbroadcast signature, and the nonce is not consumed.
- **R3. "A migration that fails half-way leaves a partial schema / node:sqlite exec of multi-statement SQL does not roll back."**
  - Each migration runs inside `BEGIN IMMEDIATE … COMMIT` with `ROLLBACK` on throw (`:120-129`).
  - `test/store.test.ts` "a failing migration rolls back" covers it.
  - The F-4 races always rolled back cleanly (17 applied, schema intact).
  - The only defects are the masked message (F-6) and the startup crash (F-4).
- **R4. "Restoring an older backup rolls back the journal, which is the duplicate guard, so nonces are re-signed."** It halts instead. See F-5 for the three guards and their lines. Residual risk is operational: N lane halts.
- **R5. "Keys leak through the DB."**
  - `src/core/signer/keystore.ts` never touches the store.
  - No password, keystore or private key is written to any table (grep over `src` for privateKey, password and secret near db or store writes).
  - The `raw` column holds signed transactions, which are broadcast content.
- **R6. "WAL grows unbounded because a long reader pins it."**
  - API and status reads are single short statements.
  - The longest reader is a `quick_check` at an operator script's open (F-2), which is bounded.
  - The soak measured a WAL plateau of about 4 MiB.
  - Residual: there is no `journal_size_limit`, so the WAL file never shrinks below its high-water mark (MiB-scale).
- **R7. "Ledger publish can leave a torn file."** `src/modules/ledger/publish.ts:13-41` writes a temp file with `wx`, fsyncs, renames, then fsyncs the directory. Sound.
- **R8. "Operator scripts collide with the running keeper."** 20/20 `Store.open` calls succeeded while a writer committed continuously (`race2.sh`, using `test/fakes/store-writer.ts`). Opening under a held `BEGIN EXCLUSIVE` succeeded in 1 ms (WAL readers do not block).

## Soak scenario proposals (do not edit soak/; for step 3)

- **S-a history preload:**
  - Before start, preload 1M settled journal rows (realistic sizes, side rows included) and 50k settled p6p7 actions.
  - Run 1 h of steady load.
  - Metrics: crank event-loop lag p99 (target < 100 ms); dispatch tick ms (< 5); `Store.open` time per child (< 1 s); sends/min within 10 % of an empty-DB baseline.
- **S-b repeated write lock:**
  - `docker exec` a script that holds `BEGIN IMMEDIATE` for 6 s every 40 s, for 30 min.
  - Target: 0 crank or api restarts, 0 `LeaseHeld`, 0 duplicates.
- **S-c deploy with a migration:**
  - Restart the service with a no-op `017.sql` while all children start, over 10 cycles.
  - Target: 0 child crashes at startup.
- **S-d backup and restore:**
  - Take an online backup at T0, run 10 min of sends, stop, restore T0, start with `KEEPER_SEND=1`.
  - Target: 0 duplicates; every lane that sent after T0 halts with second-sender; `lane-resume` per wallet restores sending. Measure time-to-working.
- **S-e naive copy:**
  - `cp keeper.sqlite` without `-wal` mid-run, then restore it.
  - Record `quick_check`, rows lost against the live DB, and lane behaviour (expect a halt, 0 duplicates).
- **S-f disk bound (overnight, after a retention fix):**
  - Disk MiB/day after the retention window: target flat, ≤ 1 MiB/day of drift. Peak ≤ retention_days × 55 MiB at soak rate.
