# Keeper audit step 2, surface (e): registry and quarantine. Round 1

Auditor: adversarial, read-only on src/scripts/migrations/soak/deploy. Branch `codex/argus-gk5` at HEAD 4da52026 (Q1 = 2bf906ea).
Repro tests: `keeper/test/audit/e-registry.test.ts`. There are 5 tests, all skipped by default. With `AUDIT_RUN=1` all 5 FAIL on current code, each for the intended reason. Verified 2026-10-06. `npx tsc -p tsconfig.json --noEmit` exits 0.

Files opened: src/core/registry/index.ts, src/core/registry/quarantine.ts, src/modules/p9/quarantine.ts, src/modules/p9/module.ts, src/modules/p9/reconcile.ts, src/modules/p9/persistence.ts (first 80 lines), src/modules/p9/factories.ts, src/modules/p9/planner.ts (treasury/desk/singleton/markPools), scripts/registry-quarantine.ts, migrations/013.sql, migrations/015.sql, migrations/016.sql, migrations/004.sql (p9_launches), src/core/store/index.ts, src/core/sender/index.ts (submit, broadcast, tick, replace), src/core/planner/index.ts (enqueue/due/reserve), src/modules/p6p7/{runtime,runner,discover,census}.ts, src/modules/holders/runtime.ts (dispatch), src/processes/{crank,service}.ts, src/core/supervisor/crank.ts, src/core/alerts/{index,engine}.ts, the h22a/h22c tests, soak/REPORT_2026-10-06.md §3 and §6, and HANDOFF.md (rulings).

## Summary

| ID | Sev | One line |
|---|---|---|
| E-1 | M | The first signature of new work has no quarantine check at sign time. The only checks run at plan, reserve and simulate time, and there are awaited RPCs between them and `signer.sign`. |
| E-2 | M | A tx already journaled for a launch quarantined since then is rebroadcast with the same raw. A tx that was journaled but never broadcast gets its first broadcast after restart. Only a fee bump turns into a cancel. |
| E-3 | H | A P9 launch the reorg **moved** (or replaced and then restored) **with a changed record** has no clear path. The crank says "file with --ack-record-change", and filing refuses the flag. The launch is quarantined permanently. |
| E-4 | M | Q1 acknowledgment bypass. After a later remove-and-restore (or move) reorg, a keyless clear applies and clears the unacknowledged Q1 row together with the others. |
| E-5 | L | Migration race: children open the DB concurrently on deploy, so a second process re-runs 016, hits "duplicate column", and crashes once. |
| E-6 | L | No down-migration. A rolled-back image refuses to start on a DB that has 016 applied. |
| E-7 | L | Clear verification reads are pinned by block number, not block hash, so endpoints on different forks can be mixed. |
| E-8 | L | Alert volume: one critical alert per token, re-delivered every 15 min indefinitely. A storm of N quarantines means N messages per 15 min. |
| E-9 | L | A pending clear or ack request never expires. It can apply hours or days later after intervening reorgs. |
| E-10 | L | P6/P7 discovery never re-reads a known token's record, so a same-token record change (the P9 Q1 class) passes silently. The CLI's claim that "P6/P7 positions carry no record to change" is an assumption. |
| E-11 | L | The quarantine and clear tables grow without bound. Each event stores the full record and detail. Only the reorg rate limit bounds it. |

---

## E-1 (M): no quarantine check when new work is signed

- **Where:** `src/core/sender/index.ts:214-261` (`#submit`). `journalWorkQuarantined` is called only in `#replace` (`:524`), never before the `signer.sign` at `:261`. Upstream checks:
  - `src/core/planner/index.ts:92` (reserve);
  - `src/modules/p6p7/runner.ts:39` (reserve), then `:25` `await deps.priceNow(row)` for later rows of the same bundle, then `:49` submit;
  - `src/modules/holders/runtime.ts:188,198` (re-check after simulation), then `:201` submit;
  - `src/modules/p9/module.ts:167` (plan start).
- **Trigger:** a quarantine commits after the caller's last check and before `signer.sign`. The window is real:
  - P6/P7: the `tail` and `full` loops (which quarantine) run concurrently with `dispatch` (`src/core/supervisor/crank.ts:31-33`). The runner reserves row 1 and then awaits a price RPC for row 2.
  - Holders: the holder process is a different OS process from the crank, which writes the quarantine.
  - Every caller: `#submit` itself awaits `#reconcile`, two `eth_getTransactionCount` calls, `gas.plan`, and the P9 `preflight` before signing.
  - For P9 inside the crank, the only quarantine writer (`reanchor`) is in the same `p9` job as plan and submit, so that path cannot race. The P9 holder path can.
- **Impact:** a signed and broadcast tx for a launch under H22a/H22c "no sends for it". For a replaced launch it is a call to contracts from the stale record, at best a revert that burns gas, at worst work against whatever now sits there.
- **Repro:** `E-1: a new send for a launch quarantined since the caller's last check is refused at sign time`. The test quarantines a P6/P7 launch, then calls `Lane.submit` with an action carrying its target id. Current result: `submitted`, and the work executes when mined.
- **Fix (design):** in `#submit`, immediately before `signer.sign`, evaluate the same predicate the replacement path uses (`journalWorkQuarantined` on `{module, to_addr: a.to, targets, proof}`) and refuse with a new `RefusalReason` `"quarantined"`. Ideally evaluate it inside the transaction that inserts the journal row, so a commit between check and insert is impossible. Then a crash between sign and insert discards the signed bytes, as the lease-lost path already does. Callers should requeue with a long delay, not 1 s.
- **Verification:**
  - Test: E-1.
  - Soak idea: "quarantine-during-dispatch". Inject an `eth_call` delay on the price RPC, fire a registry reorg in the window, and assert zero `tx_journal` rows for the quarantined token created after its `quarantined_at`.
  - Metric: `keeper_quarantined_sends_total` (rows whose token was quarantined at insert time). Must be 0.

## E-2 (M): same-raw rebroadcast, and first broadcast after restart, of quarantined work

- **Where:** `src/core/sender/index.ts:465` (`broadcasts === 0`, restart path) and `:482` (`!visible`, rebroadcast). Neither consults `journalWorkQuarantined`. Only `#replace` (`:524`) does. The header comment at `:20-30` treats a rebroadcast as harmless because it is "same hash".
- **Trigger:**
  - (a) A tx is out, drops from the mempool, and the launch is quarantined. Before `maxRebroadcasts` (2) the next tick rebroadcasts the same raw, and it lands.
  - (b) A crash between journal insert and broadcast, with the quarantine committing before restart. The restart tick gives it its **first** broadcast.
- **Impact:** quarantined work reaches the chain after the quarantine. Case (b) is a send that was never visible to any node before the quarantine. A pending tx for a newly quarantined launch is **left** in place and **rebroadcast**. It is cancelled only if a fee bump is triggered.
- **Repro:** `E-2: …rebroadcast…` and `E-2 (restart variant): …`. Both currently show the work executed (`chain.done = 1`).
- **Fix (design):** in `#resolveNonce` step 3, if `journalWorkQuarantined(newest)`, skip the rebroadcast and the first broadcast and go straight to `#replace`, which already substitutes a 0-value cancel. That costs the bump price. If the row was never out (`broadcasts === 0`, `send_status` null), the cancel can be signed at the original price because no node has seen the original. If the original is still visible in a mempool, accept that it may land and alert. A cancel cannot beat an already-propagated tx without a bump.
- **Verification:**
  - Tests: E-2 (both variants).
  - Soak idea: "quarantine-while-dropped". The proxy swallows a send (scenario 7) and the registry reorg fires before T_DROP. Assert the nonce is filled by `kind='cancel'`.
  - Metric: count of `rebroadcast same raw` log lines for quarantined work. Must be 0.

## E-3 (H): a moved or restored P9 launch with a changed record can never be cleared

- **Where:**
  - `src/core/registry/quarantine.ts:92-99` (`p9RecordChange` returns undefined unless the **newest** active row is `cause='replaced' AND replaced_by = token` and the token is recorded at that same idx);
  - `:124-127` (`fileClear` refuses `--ack-record-change` when `change` is undefined);
  - `src/modules/p9/quarantine.ts:77-87` (`applyP9Clear` compares fresh with the newest row's record and refuses any same-token, changed-record request without an ack);
  - `src/modules/p9/module.ts:88` (cause `moved` when the token is now at another index).
- **Trigger:** any P9 reorg where a launch's index **and** its record change together. Example: two launches swap order, and `positionId` follows mint order. The position manager's id is minted in transaction order, so it moves with the index, not with the launch. Also: T replaced by U, then restored at the same index with a changed record (newest row has `replaced_by = U`).
  1. The keyless request goes to the new index, and the crank refuses it: "the same token is live at that index but its record changed; file a new request with --ack-record-change".
  2. Filing with the flag is refused: "--ack-record-change applies only to a launch whose record changed under the same token at the same index; this one did not".
  3. `--index` does not help.
- **Impact:** the launch stays quarantined forever. All its crank, dividend, treasury and holder work is stranded, and there is no operator path short of hand-written SQL. A swap strands **both** launches. The critical alert keeps firing, so this is not silent, but it is a wedge. The existing test (`test/h22c-p9-quarantine.test.ts` "launches the chain swapped…") passes only because its fixture carries `positionId` with the launch (`positionId: BigInt(n)`).
- **Repro:** `E-3: a launch the reorg moved AND re-recorded (positionId follows mint order) has a clear path`. The keyless request is refused with the `--ack-record-change` hint, and the ack request then throws.
- **Fix (design):** generalise Q1 from "replaced by itself at the same idx" to "the token is recorded now at idx X, with a record different from the quarantined one".
  - `p9RecordChange` should look up the token's current `p9_launches` row at any index (token is UNIQUE, `migrations/004.sql:5`), not just at `q.idx`.
  - `fileClear` should bind `ack_record_hash` to that record and set `idx = X`, keeping the same hash binding.
  - `applyP9Clear` already verifies `at.token` and the record at `req.idx` against the fresh read, so it needs no change beyond accepting the ack.
  - Make the crank's refusal text consistent with what filing will accept.
- **Verification:**
  - Test: E-3.
  - Soak idea: "reorg-registry-swap-with-positionId". `anvil_reorg` reorders two launch transactions so the position NFT ids swap. Assert both launches are cleared within 180 s of acknowledged requests.
  - Metric: oldest active quarantine age per token, alerting at more than 24 h.

## E-4 (M): Q1 acknowledgment bypassed after a later reorg

- **Where:** `src/core/registry/quarantine.ts:94-95` (`p9RecordChange` looks only at the **newest** active row), `src/modules/p9/quarantine.ts:72,77` (`activeP9Quarantine` takes the newest row, and `sameRecord` compares only against it) and `:95` (`UPDATE p9_quarantine SET cleared_at … WHERE token=? AND cleared_at IS NULL` clears **every** active row).
- **Trigger:**
  1. The Q1 reorg changes R1 to R2 at idx k (row q1, record R1; ack required).
  2. A later reorg removes idx k (launchCount shrinks; row q2, `removed`, record R2) or moves T.
  3. The chain grows again with T(R2) at k.
  4. A keyless request is filed: `change` is undefined because the newest row is `removed`. The crank sees fresh R2 equal to q2's record R2, applies the clear, and clears q1 too.
- **Impact:** the control M ruled on (Q1: "clears by token, but only with an explicit acknowledgment") is bypassed. The R1-to-R2 change is never shown to or acknowledged by the operator, and sending resumes on R2.
- **Repro:** `E-4: an unacknowledged Q1 record change cannot be cleared keylessly after a later remove-and-restore reorg`. Currently the request state is `applied`.
- **Fix (design):** the clear's reference record is the **oldest** active row's record, the last record the keeper sent against, not the newest. If the oldest active record differs from the fresh record, require an ack bound to the fresh record's hash. That holds whatever the newest row's cause is, and it subsumes E-3's generalisation. Alternatively, clear only the rows whose records the request verified, and require one request per distinct record.
- **Verification:**
  - Test: E-4.
  - Soak idea: "Q1 then shrink-and-regrow". Run the Q1 reorg, then an `anvil_reorg` that drops the launch tx, then re-mine it with the same params. Assert that the keyless clear is refused.
  - Metric: count of `registry_quarantine_clears` rows `applied` with null `ack_record_hash` where some cleared row's record differs from the applied record. Must be 0.

## Low findings

- **E-5 (L), migration race:** `src/core/store/index.ts:114-121` reads `schema_migrations` **before** `BEGIN IMMEDIATE` and does not re-read it inside the transaction. `src/processes/service.ts:38-47` starts crank, api, holder and ledger together, and each calls `Store.open` (`crank.ts:44`, `api.ts:9`, `holder.ts:27`, `ledger.ts:12`). On the first boot after an image with 016, a loser waits on busy_timeout and then re-executes `ALTER TABLE … ADD COLUMN`. That throws "duplicate column name", the process exits with `StoreError`, and the supervisor restarts it. The failure is transient, but it adds a restart and a heartbeat alert at every deploy that carries a migration. A non-DDL migration would also fail, on the schema_migrations PK, but it rolls back, so there is no data corruption.
  - Fix: re-read `max(version)` inside `BEGIN IMMEDIATE` and skip the migration if it is already applied.
  - Soak idea: deploy with a pending migration and assert zero child restarts.
- **E-6 (L), no down path:** `src/core/store/index.ts:117` refuses "database has migration 16 … refusing to run on a newer schema". Rolling the image back past 016 therefore bricks the keeper until manual schema surgery. This is by design, but it is undocumented in HANDOFF as a rollback constraint.
  - Fix: a documented rollback runbook, or a forward-compatible "ignore unknown additive migrations" allowlist.
- **E-7 (L), clear reads not hash-pinned:** `src/modules/p9/module.ts:118-134` and `src/modules/p6p7/census.ts:106-120` verify with calls at a block **number**. The `header()` before and after is compared, but the pool may serve `header` and `discover` from different endpoints, and endpoints on different forks are not detected. A clear could apply on a minority-fork read. A later re-anchor re-quarantines, but sends may occur in between.
  - Fix: EIP-1898 `{blockHash}` on the verification `eth_call`s, or require the verification read and the header from the same endpoint.
- **E-8 (L), alert fatigue:** `quarantineAlertKey` gives one critical alert per token (`src/core/registry/quarantine.ts:72`, `src/modules/p9/quarantine.ts:49`). `deliverAlerts` re-sends firing alerts every 15 min (`src/core/alerts/engine.ts:57`, `LIMIT 25 ORDER BY first_at`). A tail-shrink reorg that quarantines N launches produces N critical messages every 15 min until each is cleared.
  - Fix: one aggregate `registry-quarantine:<module>` alert carrying a count and token list, with per-token rows kept for the CLI.
  - Soak metric: alert messages per hour per incident.
- **E-9 (L), no expiry on pending requests:** `registry_quarantine_clears` pending rows wait indefinitely (`src/modules/p9/module.ts:116-130` `continue`s on several conditions). An operator's acknowledgment from days ago can apply after an intervening history, as long as the record hashes match.
  - Fix: an expiry such as `requested_at + 24h`, after which the request is refused as "stale; file again".
- **E-10 (L, unverified on chain), P6/P7 record drift undetected:** `src/modules/p6p7/discover.ts:46` reads `launches(token)` only for tokens missing from the registry. `src/core/registry/index.ts:44-46` throws "immutable launch changed" only if a changed record is re-read, which never happens. A reorg that keeps a token address but changes its creator, hook or quote (the P9 Q1 class) is never detected, and the keeper continues on the stale record. Whether P6/P7 token addresses can survive a reorder depends on the portal's CREATE or CREATE2 scheme, which I did not open.
  - Fix: the daily full pass re-reads and compares records, and quarantines on mismatch.
- **E-11 (L), growth:** `p9_quarantine` stores the full record plus detail per event, and `registry_quarantine` and `registry_quarantine_clears` have no retention. Growth is bounded only by the reorg rate limit (`recoverWithLimit`). It is negligible at soak rates (about 4 reorgs per 2 h), but unbounded in principle.
  - Fix: prune cleared rows older than N days into an archive table.

## Rejected hypotheses (with evidence)

- **Stale ack (record changed again after the ack) clears the quarantine.** Rejected. `applyP9Clear` requires `p9RecordHash(fresh) === req.ack_record_hash` (`src/modules/p9/quarantine.ts:81`) and that `p9_launches` at idx equals fresh (`:93`). Covered by the existing test "Q1: … an acknowledgment is bound to the exact new record" (`test/h22c-p9-quarantine.test.ts:422`). The only bypass is E-4, via a later reorg plus a keyless request, not the stale ack itself.
- **Ack comparison is case- or checksum-sensitive.** Rejected.
  - `canonicalJson` lowercases every `0x` string and sorts keys (`src/modules/p9/persistence.ts:9`).
  - keccak from viem is lowercase.
  - `016.sql` CHECKs `ack_record_hash = lower(...)` and length 66.
  - Tokens are lowercased at filing (`src/core/registry/quarantine.ts:142`) and in the CHECK (`013.sql:30`).
- **Ack not bound to index or chain.** Rejected. `fileClear` forces `idx === change.idx` (`:127`). `applyP9Clear` checks the record at `req.portal, req.idx`. `applyQuarantineClears` refuses another portal (`module.ts:109`). Chain binding is implicit: one DB per chain, and the lane checks chainId.
- **Bulk or another script bypasses the ack.** Rejected. The CLI refuses the flag in bulk (`scripts/registry-quarantine.ts:51`). A token list containing a Q1 launch throws (`quarantine.ts:128-129` via `fileClear`), and `--all` skips it (`:182`). The only writers of `registry_quarantine_clears` are `src/core/registry/quarantine.ts` and `src/modules/p9/quarantine.ts`; `soak/soak.ts` only reads. Checked by grep over scripts, src and soak.
- **Replay of an old applied or refused row.** Rejected. `clearRequests(module)` returns only `state='pending'` (`quarantine.ts:199`). `applyP9Clear` and `applyClear` re-check `state='pending'` inside `BEGIN IMMEDIATE` (`p9/quarantine.ts:66`, `quarantine.ts:215`). A partial unique index allows one pending request per token (`013.sql:41`).
- **TOCTOU between the CLI's chain read and the DB write; CLI reading from a lagging endpoint.** Rejected. The CLI makes no RPC (`scripts/registry-quarantine.ts:2-3`, and no pool is imported). The ack hash is taken from `p9_launches` inside the same IMMEDIATE transaction as the insert (`quarantine.ts:141-144`). The chain is read only by the crank at apply time, gated on `block >= anchor`, `block >= q.block`, and anchor canonicality (`module.ts:116-122`). The residual is E-7.
- **Reconcile loop races the crank to quarantine a P9 launch between plan and send.** Rejected for the crank. `reconcileP9` never quarantines (`src/modules/p9/reconcile.ts:32-33` throws instead). The only P9 quarantine writer is `reanchor`, reached from `discover` (`module.ts:39`), which runs in the same `p9` job before `plan` and `submit` (`crank.ts:168-226`). It does apply cross-process (holders) and to P6/P7: see E-1.
- **Fee-bumped re-sign of quarantined work.** Rejected. `#replace` substitutes a 0-value cancel (`sender/index.ts:524-531`), and an unreadable row counts as quarantined (`quarantine.ts:241-246`). Tested by the existing "H22c review 3" test.
- **Sending while KEEPER_SEND=0.** Rejected. `#submit` gate (`:217`), `#broadcast` gate (`:165` region), `#resolveNonce` step-3 gate (`:464`), and the signer's gate callback on every `sign`.
- **Migration 016 not idempotent, or unsafe on a populated DB.** Rejected. It is a nullable `ADD COLUMN`, so existing rows are NULL and pass the CHECK. It is recorded with its sha256 and is never re-run sequentially (`store/index.ts:115-120`). The only concurrency issue is E-5.
- **Quarantine never alerts, or a re-quarantine after a clear is silent.** Rejected. `raiseAlert` upserts `state='firing'` (`alerts/index.ts:21-23`). Delivery re-sends whenever `sent_at <= now - 15 min` (`engine.ts:57`), so a re-raise after a clear is delivered within 15 min. `evaluateAlerts` never resolves `registry-quarantine:*` keys.
- **The P9 plan for launch L includes actions for a quarantined launch.** Rejected for the paths opened. `markPools` refuses tokens outside `store.launches()`, the active set (`planner.ts:234-238`). `treasury`/`desk` are keyed to `l`. `singletonActions` are router- or desk-global, not launch-specific.
- **Factory scans continue for quarantined launches.** Rejected. `P9FactoryFollower.tick` iterates `store.launches()` (active only, `factories.ts:87`). Candidates are retained and resume from the anchor on clear.

## Soak scenario proposals (do not edit soak/; for step 3)

1. `quarantine-during-dispatch` (E-1): delay the price `eth_call` by 2 s and fire a P6/P7 registry reorg inside the window. Pass when no journal row for the quarantined token has `created_at > quarantined_at`.
2. `quarantine-while-dropped` and `quarantine-across-restart` (E-2): swallow a send, then reorg the registry. Separately, SIGKILL between insert and broadcast, reorg, and restart. Pass when the nonce is filled by a cancel and no Done event fires for that work.
3. `reorg-registry-swap-with-positionId` (E-3): reorder two launch transactions so the positionIds swap. Pass when both launches are cleared via acknowledged requests within 180 s.
4. `q1-then-shrink-regrow` (E-4): Q1 reorg, then drop and re-include the launch. Pass when the keyless clear is refused and the ack is required.
5. `deploy-with-migration` (E-5): start all children against a DB that is one migration behind. Pass with 0 child restarts.
