# Audit step 2, surface (a): sender, nonce, journal

Branch `codex/argus-gk5`, worktree `argus-portal9/keeper`. Read in full: `src/core/sender/index.ts` (690 lines), `src/core/journal/index.ts` (279), `src/core/rpc/pool.ts` (770), `src/modules/p9/receipts.ts`, `src/core/verify/index.ts`, `src/core/supervisor/crank.ts`, `src/core/supervisor/index.ts` `loop`, `src/core/gasmgr/manager.ts`, the submit sites in `src/processes/crank.ts` and `src/modules/p6p7/runner.ts`, `soak/REPORT_2026-10-06.md` §0 and H1, and HANDOFF L-c6…L-c10.
Repro tests: `keeper/test/audit/a-sender.test.ts`. They are skipped unless `AUDIT_RUN=1`. With `AUDIT_RUN=1`, all 5 were run and **all 5 fail for the stated reason** (messages quoted below). By default they skip: 5 skipped, 0 fail. `npx tsc -p tsconfig.json --noEmit` exits 0.

## How the pool routes calls (needed for every finding below)

- `request()` (`pool.ts:395-399`, picking at `:319-334`) always takes the **highest-priority healthy endpoint**. It moves to another endpoint only on failure, rate-limit backoff or bench. So `latest`/`pending` nonce reads normally come from one URL, and they move to a different URL exactly when Arc's public endpoints answer 429.
- `findFirst()` (`pool.ts:535-553`) asks every **active, not rate-limited** endpoint in priority order and returns the **first non-null** answer. A receipt from any one endpoint wins, with no cross-check.
- `requireAll` (`:551`) needs every endpoint *that was asked* to answer. Endpoints in a rate-limit backoff or benched are filtered out at `:540` before anything is asked, so they are **silently excluded** from a negative.
- `broadcast()` (`:566-585`) goes to every active canSend endpoint in parallel. Any JSON-RPC error with a code becomes `refused` (`:578`), so `already known` and `nonce too low` (both -32000 in geth) count as refusals.
- One URL may be a load balancer, so consecutive calls to the "same" endpoint can hit different backends. The pool cannot see this. Within one `#resolveNonce`, the receipt (any endpoint), `latest` (the priority endpoint) and visibility (any endpoint) can each come from a different view.

## Findings

### A-1 (High; confirms soak H1 and refines it). An included row whose transaction does not stay canonical wedges the lane permanently and strands its work
- **Location:**
  - `src/core/sender/index.ts:436-443`: the first receipt from any endpoint is final.
  - `src/core/journal/index.ts:232-247`: `included` is terminal.
  - `sender/index.ts:445-460`: only `latest > nonce` is handled; `latest < nonce` has no branch.
  - `sender/index.ts:508-516`: `stuck`, a **warn**, then a rebroadcast every `dropMs`.
- **Mechanism (confirmed in code):** after `markIncluded`, no code path ever reads that nonce again. The next submit takes `nextNonce` (`journal:167-178`), which skips included rows, so it signs N+1. If the chain's count stays at N, then:
  - N+1 never mines;
  - `#resolveNonce(N+1)` sees `latest = N`, which is not greater than the nonce, so it fee-bumps up to `maxReplacements` and then calls `stuck()`;
  - `stuck()` rebroadcasts the newest raw once per `dropMs`, not every tick: `#broadcast` refreshes `last_broadcast_at`, so `since < dropMs` at `:471-472` holds the next one back.
- **There is no operator path out.** `#operatorResume` (`:359-411`) refuses unless a `second-sender` alert is firing, and H1 raises none. Recovery today means editing the database by hand.
- **Refined trigger for Arc** (instant finality, so not a classic reorg):
  - A node that is **behind** cannot serve a receipt the canonical chain lacks. "Lagging" by itself does not trigger H1.
  - What does trigger it is a receipt from a **divergent** view (a minority-fork node, or an LB backend on a stuck fork) for a transaction that **no canonical mempool holds**.
  - The most plausible case is a configuration whose only send endpoint (or all of them) sits behind that divergent backend: the transaction never reached a canonical node.
  - When the transaction did reach canonical mempools, it is re-mined and the gap heals within a block. anvil drops orphaned transactions, which is why the soak saw permanent wedges.
- **Correction to the report's "No duplicate resulted":** that is an artifact of anvil dropping orphaned transactions.
  - On a chain that re-includes them, the planner re-plans the orphaned work through another lane during the gap. The H1 note in the report says this happens. The orphan can then land too, so the work executes twice. For idempotent cranks the repeat reverts or is a silent no-op.
  - For `ops/native-topup` the repeat is a **double transfer**. GasManager re-plans from fresh balances (`gasmgr/manager.ts:27-31`), and the balance does not yet show the orphaned top-up.
- **Severity:** High kept. The consequence is permanent and unattended: a wedged lane, stranded targets that every other lane skips (`crank.ts:210`), a warn-only alert and no operator path. Likelihood on Arc is low.
- **Repro:** `A-1 (H1): an included row whose transaction leaves the canonical chain must not wedge the lane forever`. With `AUDIT_RUN=1` it fails with `the gap at nonce 0 was never filled: chain nonce 0, lane pending 1,1,1,1`: four rows at nonce 1, the original plus three bumps.
- **Proposed fix (design):**
  1. In `#resolveNonce`, when `latest < nonce` and the lowest pending nonce is above `latest`, treat `[latest, nonce)` as suspect. For each `included` row in that range, query `eth_getTransactionReceipt` with `requireAll`, and also `eth_getTransactionCount(wallet, receipt.blockNumber)` to confirm the count passed N at that block.
  2. If no endpoint has the receipt, re-open the row:
     - Use a new journal transition `included → pending` with a note and the old block kept. This needs a migration, because the CHECK and UNIQUE constraints govern included rows.
     - Rebroadcast the **same raw** first. It is the only option that is not a new signature, so it cannot bypass quarantine.
     - If the work is no longer valid (re-simulation reverts, the target is quarantined, or another lane has a pending or included row for the same targets since), fill the nonce with a cancel instead.
  3. Raise a **critical** `nonce-gap:<chain>:<wallet>:<N>` alert.
  4. Add an operator resume path for a gap (not only for a second sender).
- **Verification:**
  - Un-skip A-1.
  - Soak: `reorg-plain-depth5` as it exists, plus a new variant `reorg-reinclude-depth5` that re-sends the orphaned raw transactions after `anvil_reorg`. That variant checks the duplicate side: count `exec-double` / topup double-credit.
  - Metrics:
    - `keeper_lane_gap{wallet}` = 1 when `latest < min(pending nonce)` for more than 2×`dropMs`;
    - a count of rebroadcasts per stuck nonce;
    - `nonce-gap` alerts raised and resolved.

### A-2 (Medium, edging High). A row that is out is written off as `dropped` when the restart's first broadcast is refused as `already known` and no endpoint shows the hash. Its work is then re-sent elsewhere and executes twice
- **Location:**
  - `sender/index.ts:465-469`: `broadcasts === 0` is treated as "never broadcast".
  - `sender/index.ts:310-319`: all refused plus not visible gives `neverOut`, then `markDropped`.
  - `sender/index.ts:326-332`: `#visible` swallows every error as "not seen".
  - `journal/index.ts:210-219`: `out = 0` whenever `broadcasts = 0`.
  - `pool.ts:578`: -32000 counts as a refusal.
- **Trigger:**
  - `broadcasts` is incremented only **after** `pool.broadcast` returns. A crash, or the soak's ENOSPC in `recordBroadcast`, between the broadcast and the record leaves `broadcasts = 0` on a transaction that is out.
  - On restart, `#resolveNonce` treats it as a first broadcast. Every node answers -32000 `already known`, which `broadcast()` counts as `refused`.
  - The row is then saved only by `#visible`. That check fails when the answering backend has no txpool view of pending transactions (common behind LBs), or when every read endpoint is in a 429 backoff: `findFirst` then throws, and `#visible` turns that into `false`.
  - The row becomes `dropped` with `out = 0`, and its nonce is reused.
- **Impact:**
  - `actionOutcome` is `dropped` (`journal:270-278`). Per `SubmitResult` this means "the work may be retried anywhere": P6 requeues it after 1 s (`p6p7/runner.ts:54`), P9 re-plans it next pass, and GasManager re-submits a top-up.
  - Another lane signs the same work at its own nonce, and both land. **Duplicate execution**: a double transfer for native top-ups.
  - If instead the same lane reuses nonce N, the `pending` count check (`:245-248`) sees our own transaction and raises a **false second-sender halt**.
  - If the reuse is a higher-priced replacement that some node accepted, our own row is later called `foreign` (A-4 path).
  - The receipt of a `dropped` row is never read again: `#resolveNonce` only looks at pending rows, so a dropped transaction that mines leaves the journal wrong for good.
- **Repro:** `A-2: a row that was broadcast before a crash is not written off as 'dropped' …`
  - The `afterInsert` hook puts the raw into the shared mempool and throws, standing in for a crash after the broadcast. A transport override answers `eth_getTransactionByHash` with null.
  - With `AUDIT_RUN=1` it fails with `row was written off: state dropped, out 0, note refused by 2 endpoint(s): -32000,-32000`.
  - With that first assertion commented out, the second one fails with `the work was executed twice` (`exec-double` = 1). The duplicate is demonstrated, not inferred.
- **Proposed fix (design):**
  1. Persist the broadcast intent **before** sending. Either `UPDATE … SET broadcasts = broadcasts + 1, last_broadcast_at = now` in its own write before `pool.broadcast` (keeping the send_status update after), or a separate `attempted_at` column. `neverOut` may then be set only when that attempt row shows this is the first attempt **of the process lifetime that wrote it**. A restart rebroadcast is never a first broadcast.
  2. Never set `neverOut` from a negative obtained by swallowing errors. `#visible` should return `true | false | unknown`, and `unknown` keeps the row out.
  3. Before `markDropped`, also require `eth_getTransactionCount(wallet, "pending") <= nonce` on every endpoint (`requireAll`). A higher pending count means something holds our nonce.
- **Verification:**
  - Un-skip A-2. It also asserts that `exec-double` stays 0.
  - Soak: extend `kill9-crank-mid-send` with a proxy fault `hideTxByHash: true` (answer `eth_getTransactionByHash` with null), held across the kill and release.
  - Metrics:
    - `dropped` rows whose hash later has a receipt: a daily check `SELECT … WHERE state='dropped'` plus `eth_getTransactionReceipt`. It must be 0.
    - Duplicate executions per target.

### A-3 (Medium). A stale-low `latest` turns our own `nonce too low` refusal into a false critical second-sender halt
- **Location:**
  - `sender/index.ts:234-243`: an empty journal takes the chain count as its baseline, and `nextNonce` (`journal:167-178`) returns any nonce at or above `latest` that the journal does not hold.
  - `sender/index.ts:271-276`: after a drop, `latest` is re-read, and `now > nonce` with no included row means `#foreign`.
- **Trigger:**
  - The key has history the journal lacks. That covers:
    - first deploy on a reused key;
    - nonces below the floor after an operator resume;
    - nonces marked `replaced('foreign')`;
    - an A-2 dropped row that actually mined.
  - The priority endpoint serves a stale-low `latest` for the submit read, then a synced value for the re-read: an LB switching backends, or a 429 moving `request()` to another endpoint.
- **Impact:**
  - The lane signs a nonce that was consumed long ago. Every node refuses it with `nonce too low`, the row is `dropped` (correctly), and the re-read sees `latest > nonce`. The lane then halts with a **critical** `second-sender` alert: "nonce 0 was consumed while our transaction was being refused".
  - Fail-safe (no duplicate), but the lane is out of service until an operator files a resume.
  - On a fresh deploy with 12 keys that have history, behind one lagging LB, several lanes can halt at once.
- **Repro:** `A-3: a stale-low 'latest' …`. Endpoint A lags 1 block, 3 foreign nonces were consumed at block 1, and `afterInsert` sets A's lag to 0. With `AUDIT_RUN=1` it fails with `false second-sender halt: second sender suspected: nonce 0 was consumed while our transaction was being refused`.
- **Proposed fix (design):**
  - Remember the `latest` read before signing. After a drop, call `#foreign` only if `now > nonce` **and** `latestBeforeSign <= nonce`, which proves the nonce was free when we signed.
  - Otherwise log it as a stale read, and do not halt.
  - Separately, read `latest` from two endpoints (or take `max` across `findFirst`-style answers) when the journal has no row at or above it.
- **Verification:**
  - Un-skip A-3.
  - Soak: a new scenario `rpc-stale-nonce`, where the proxy answers `eth_getTransactionCount` with `real - k` on alternate calls, run on a key pre-used by the harness.
  - Metric: `second-sender` alerts that are later resumed with `ack_nonce` equal to the journal's own next nonce. These are false positives and must be 0.

### A-4 (Medium; likelihood low). An included transaction whose receipt lags its nonce is journaled `replaced('foreign')` permanently, and the lane halts
- **Location:**
  - `sender/index.ts:445-458`: the foreign verdict rests on `latest` from the priority endpoint against "no receipt" from every *eligible* endpoint.
  - `pool.ts:540,551`: rate-limited or benched endpoints are not asked.
  - `journal/index.ts:250-256`: `markForeign` is terminal, and nothing re-reads a foreign row.
- **Trigger:**
  - `latest` comes from a synced backend while every receipt-serving view lags by more than `foreignGraceMs` (10 s, about 20 Arc blocks). Two ways this happens:
    - an LB whose nonce and receipt calls hit different backends;
    - the only fresh endpoint sitting in a 429 backoff at the `requireAll` moment, which excludes it without asking it.
- **Impact:**
  - A false **critical** halt.
  - Our own inclusion is recorded as foreign for good: its proof is never verified, `silent-noop` and `reverted` alerts never fire for it, and the holder and P9 receipt reconcilers never see it as included.
  - The work is believed not done, so it is re-planned. Chain state usually makes the re-send revert, but a top-up re-plan relies only on fresh balances.
- **Repro:** `A-4: an included transaction whose receipt lags its nonce …`. With `AUDIT_RUN=1` it fails with `our included transaction is journaled as replaced (foreign)` after the receipts catch up.
- **Proposed fix (design):**
  1. A null counts toward the foreign verdict only from an endpoint whose `eth_blockNumber` is at or above the block at which `latest > nonce` was first seen. Store that block with `nonce_passed_at`.
  2. Rate-limited or benched endpoints make the negative **incomplete**, not absent: `requireAll` should defer when any configured, non-disabled endpoint was skipped.
  3. Keep re-reading receipts for `replaced('foreign')` rows for a bounded window (say 1 h). If one appears, convert the row to `included` and, if that explains every foreign row, resolve the alert and clear the halt through the same path as the operator resume.
- **Verification:**
  - Un-skip A-4.
  - Soak: a proxy fault `receiptLagBlocks: 40` on the priority endpoint only, with nonce reads unaffected, for 120 s.
  - Metric: foreign rows later found included. It must be 0.

### A-5 (Medium). One endpoint's malformed receipt throws out of every tick: a permanently wedged lane, and P6 dispatch stopped on every lane, with only a log line
- **Location:**
  - `sender/index.ts:437-441`: the first non-null receipt is used. A hash mismatch is `throw new Error`.
  - `sender/index.ts:584`: `hexNum(rc.blockNumber)` throws on `null`.
  - `sender/index.ts:421-427`: only `AllEndpointsFailed` is caught.
  - `crank.ts:127,130`: `dispatch` runs `Promise.all(lanes.map(l => l.tick()))` before `p6?.dispatch`.
  - `supervisor/index.ts:16`: a loop failure is a log line with backoff, and no alert.
- **Trigger:** the highest-priority endpoint returns, for our hash, a receipt with `blockNumber: null`. Some clients and LB caches serve pending-style receipts; reth and Nethermind behaviour should be checked on the paid endpoint. A receipt with a different `transactionHash` has the same effect. `findFirst` never asks the next endpoint, because it got a non-null answer.
- **Impact:**
  - That lane's tick and submit reject on every pass, so the lane never resolves.
  - The crank's `dispatch` step rejects every pass, so **P6/P7 dispatch stops for every lane** (the `p6?.dispatch` line is never reached). P9 still runs, because it uses `idle()`.
  - The only signal is `send-idle` after 15 min (`alerts/engine.ts:25`).
- **Repro:** `A-5: one endpoint's malformed receipt …`. With `AUDIT_RUN=1` it fails with `Got unwanted rejection … not a quantity: null`.
- **Proposed fix (design):**
  - Validate the receipt shape inside `findFirst` callers: hash matches, `blockNumber` is a quantity, status is `0x0` or `0x1`. Treat a malformed answer as an `EndpointFailure("bad-body")` for that endpoint, so `findFirst` moves to the next one, and count it against health.
  - In `crank.ts` dispatch, use `Promise.allSettled` for the lane ticks, and raise a `lane-tick:<wallet>` warn when a lane fails N consecutive ticks.
- **Verification:**
  - Un-skip A-5.
  - Soak: a proxy fault `badReceipt: "null-block"` on endpoint 0 for 60 s with 2 endpoints. Expect P6 dispatch to continue and the lane to resolve via endpoint 1.
  - Metric: consecutive tick failures per lane, plus the alert.

### A-6 (Low). A row that was signed but never broadcast is broadcast later with no quarantine re-check and no preflight
- **Location:** `sender/index.ts:465-469` (`broadcasts === 0` means the same raw is sent unconditionally) and `:304` (`#broadcast` returns without sending when SEND is off or the lease is lost).
- **Trigger:** a crash between `journal.insert` and the broadcast, or KEEPER_SEND turned off between signing and broadcast. Meanwhile the launch is quarantined (H22) or the work goes stale; then the process restarts or SEND turns back on.
- **Impact:**
  - Work that never left is sent for a launch now quarantined. H22's rule ("a replacement is a new signature, not re-signed") is honoured only literally, because this first send is effectively a new send.
  - A P9 action can also revert at final gas. The loss is bounded to one transaction's gas.
- **Fix:**
  - For `broadcasts === 0` with no attempt record (see A-2's intent write), apply `journalWorkQuarantined` and the semantic preflight before the first send.
  - If either refuses, fill with a cancel. Do not discard the row: the nonce is ours and is signed.
- **Verification:** a unit test with `afterInsert` that quarantines the target and then throws, followed by a tick. No soak scenario is needed.

### A-7 (Low). Dropped replacements are invisible to the replacement counter and to receipt lookup; the journal grows without bound
- **Location:**
  - `sender/index.ts:508`: `replacements` counts only pending rows in `group`.
  - `sender/index.ts:436`: only pending rows are checked for receipts.
  - No pruning of `tx_journal` exists anywhere: a grep for DELETE or prune on `tx_journal` in `src/` and `migrations/` finds only a `targets` delete.
- **Trigger:**
  - A replacement whose first broadcast is refused everywhere (for example `nonce too low` while `latest` is stale-low, or `replacement underpriced` against a hidden A-2 transaction) becomes `dropped`. It does not count, so the next `dropMs` signs and inserts another. That is one new signature and one row (with raw) per `dropMs` per lane while the condition holds.
  - Separately, P6 requeues every dropped submit after 1 s.
- **Impact:**
  - Journal growth and signer churn while the network refuses everything. The `send-success` alert does fire.
  - A dropped replacement that in fact got out and mined is then judged `foreign` (A-4 path).
- **Fix:** count every row at the nonce, dropped included, toward `maxReplacements`. Include dropped rows that ever reached a `broadcast()` reply other than `refused` in the receipt lookup. Add retention for terminal rows older than N days, archived rather than deleted, following the project's history rule.

## Hypotheses checked and REJECTED (with evidence)

1. **A stale-low `latest` makes the lane re-sign a different transaction at a new nonce while the old one is included (duplicate).** Rejected.
   - `nextNonce` (`journal:167-178`) skips every `pending` or `included` row at or above `latest`, so a stale-low read cannot re-issue a nonce the journal holds.
   - Inside `#resolveNonce`, every rebroadcast, replacement or cancel is at the **same nonce** (`:479`, `:560`), so at most one can land.
   - A replacement of an already-consumed nonce is refused (`nonce too low`) and dropped harmlessly, and the original's receipt resolves the group next tick.
   - Only A-3 (the empty-journal or foreign-gap case) and A-7 (churn) remain.
2. **A stale-low `latest` lets a replacement change *what* is done at that nonce in a way that loses work.** Rejected as a loss.
   - If the original is in fact included, a replacement cannot land.
   - If it is not, the replacement either re-signs the same calldata (`:518-520`) or a cancel. A cancel yields `actionOutcome = replaced`, and the planner re-plans from chain state.
3. **A stale-HIGH count is misread as a foreign send.** Rejected as a distinct case. A node that is behind cannot report a higher count, so "stale-high" needs a divergent view. The real false-halt paths are A-3 (a stale-low read followed by a fresh one), A-4 (receipts lagging the nonce) and A-2 (our own hidden transaction counted by `pending`).
4. **`pending` and `latest` from different backends produce a false foreign halt at `:245-248`.** Rejected for the normal flow. The lane is serial and `reconcile` runs first (`:231-233`), so no transaction of ours is unresolved when `pending` is read. `pending` greater than `nonce` therefore means a transaction the journal does not track. That is correct, unless the journal wrongly wrote it off (A-2).
5. **A receipt from a *lagging* node marks a transaction included that then gets re-planned.** Rejected for lag: a node that is behind serves only canonical history. Accepted only for a *divergent* view, which is A-1.
6. **Sending while KEEPER_SEND = 0.** Rejected. The gate is checked:
   - at submit (`:219`);
   - inside `signer.sign` through the gate callback (`:261`, `:560`);
   - in `#broadcast` (`:304`);
   - before the rebroadcast and replace branch (`:464`).
   `stuck()` rebroadcasts go through `#broadcast`, so they are gated too. No path sends with the gate off. A-6 is the gate-flip timing issue (signed before off, sent after on).
7. **Lease bypass.** Rejected. The lease is checked:
   - before signing (`:220`);
   - after signing, before the journal write (`:262`, `:561`);
   - at every broadcast (`:304`);
   - and `tick` halts on `LeaseLost` (`:340-343`).
8. **Key leak through the journal or logs.** Rejected for this surface. The journal stores the signed raw (public once broadcast) and never the key. Log lines in the sender carry hashes, nonces, prices and endpoint replies. `pool.ts:205` labels endpoints by host, so URL paths with API keys never appear.
9. **A fee-bumped replacement for quarantined work re-signs it.** Rejected: `journalWorkQuarantined` turns it into a cancel (`:524-533`). Only A-6 (a first broadcast of a raw that never left) remains.
10. **Unbounded rebroadcast every tick in the H1 state (the report says "every tick").** Refined: once per `dropMs`, because `last_broadcast_at` is refreshed (`journal:215`, gate at `sender:471-472`). It is bounded per unit time, but continues forever.
11. **`markIncluded` can double-include or leave siblings pending.** Rejected: one transaction (`journal:234-246`) plus the UNIQUE constraints exercised in `test/journal.test.ts`.
12. **`SenderPool.idleLane` and crank `idle()` race two submits onto one lane.** Rejected. `#serial` (`:163-167`) plus the journal's "one pending per wallet" check inside the insert transaction (`journal:185-188`) refuse the second.

## Soak scenarios proposed (not implemented; soak/ untouched)

| Finding | Scenario name | Steps with `soak/soak.ts` | Pass metric |
|---|---|---|---|
| A-1 | `reorg-reinclude-depth5` | Like `reorg-plain-depth5`, but after `anvil_reorg` re-send every orphaned keeper raw transaction via the chain client. Also keep the existing scenario as the "drop" variant. | No lane with `latest < min(pending nonce)` for more than 2×dropMs; `exec-double`/topup double-credit = 0 |
| A-2 | `kill9-crank-mid-send-hidden` | `faults({ holdSends: true, hideTxByHash: true })` (new proxy fault: answer `eth_getTransactionByHash` with null), kill the crank, release, keep `hideTxByHash` on for 60 s. | 0 `dropped` rows whose hash has a receipt; 0 duplicate executions |
| A-3 | `rpc-stale-nonce` | Proxy answers `eth_getTransactionCount` with `real − 3` on every other call for 120 s, on a harness key with prior history and a fresh journal. | 0 `second-sender` alerts |
| A-4 | `rpc-receipt-lag` | Proxy endpoint 0: `eth_getTransactionReceipt` returns null for receipts newer than head − 40; endpoint 1 is out; nonces unaffected; 120 s. | 0 rows `replaced('foreign')` that have a canonical receipt |
| A-5 | `rpc-bad-receipt` | `--endpoints 2`; proxy 0 rewrites receipt `blockNumber` to null for 60 s. | P6 included count keeps rising during the window; no lane stuck after it |
