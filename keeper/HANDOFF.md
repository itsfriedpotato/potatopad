# Global Keeper: hand-off blanks

Everything Potato fills in at hand-off. Started in GK-2 (2026-10-05); **every later GK run appends to it**,
and nothing is removed until it is filled, with who filled it and when.

Format: one row per blank. *Source* is the run that created it. *Blocks* is what cannot happen until it is filled.

## 0. Reconciliation against the code (2026-10-06, branch `codex/argus-gk5`)

Every numbered row below was re-checked against the code on this branch. Population: **27 rows** (H1–H22 and
P9-H1–P9-H5), counted from this file's tables. Each row gets exactly one class:

- **DONE**: implemented and tested here. File:line and the proving test are cited.
- **POTATO INPUT**: a real external blank (host, keys, RPC, Telegram, addresses, cutover, live runs, the team's
  answers). No code can fill it.
- **ENGINEERING GAP**: code still owed.

| Class | At session start | After this session | Rows now |
|---|---|---|---|
| DONE | 5 | 6 | H17, H19, H21, H22, P9-H2, P9-H3 |
| POTATO INPUT | 21 | 21 | H1–H16, H18, H20, P9-H1, P9-H4, P9-H5 |
| ENGINEERING GAP | 1 | 0 | none: H22(c), a replaced **P9** launch, closed 2026-10-06c under M's ruling (§6) |

2026-10-06e: H23 was added (POTATO INPUT, audit step 2). The population is now **28 rows**, of which 22 are POTATO INPUT. The table above is the 2026-10-06 count.

2026-10-06f: H24 was added (DONE, audit step 3a: the nonce-gap operator path). The population is now **29 rows**: 7 DONE, 22 POTATO INPUT, 0 ENGINEERING GAP.

2026-10-06g (audit step 3b): no rows added or reclassified; operator changes are in item 6 below.

**M's rulings (2026-10-06, recorded 2026-10-06b):**
1. **H22a.** When a reorg replaces or removes a P6/P7 launch, the keeper does **not** delete that launch's state. It
   quarantines that one launch: no new targets and no sends for it. It raises a critical alert naming the launch, the
   index and both hashes, and keeps cranking every other launch. An operator clears the quarantine with a keyless CLI
   in the style of `scripts/lane-resume.ts`. Implemented as `scripts/registry-quarantine.ts` (§6, H22).
2. **H14.** The resume path keeps its best-effort behaviour when the endpoint does not serve the `pending` tag. The
   logged Low (a capability flag, and deferring on transient errors) is implemented **once H14 is measured on
   Potato's endpoint**, not before.
3. **Docker.** M restarted Docker Desktop for the 2026-10-06b run. The engine still answered HTTP 500 on `/version`
   in both contexts (13:44Z), so the image build and the in-container handoff-check remain unverified.
   2026-10-06c: still HTTP 500 at 15:03Z. The check moved to CI instead (ruling 5 below).

**M's rulings (2026-10-06c, recorded 2026-10-06c):**
1. **H22c.** H22a's quarantine extends to Portal 9. When the canonical chain replaces or removes a persisted P9
   launch, that one launch is quarantined: no discovery-driven work, targets, monitor-derived actions or sends for
   it, and nothing deleted. A critical alert names the portal, index, token and the old and new record hashes, and
   P9 discovery and every other P9 launch keep running. The same high-water rule applies: a read older than the
   recorded high-water never quarantines, revives or clears. The keyless clear covers P9 with the same
   durable-request pattern, applied only when the launch is live at its index again. Implemented (§6, H22).
2. **"Both hashes"** means the keccak-256 of the old and new launch records. Accepted as implemented.
3. **Finalized-block pin.** Built only after Potato's paid endpoint is measured; it stays a recommendation (§6, H22).
4. **Bulk clear.** `scripts/registry-quarantine.ts` takes `--all [--portal 0x…]` or several `--token` flags and files
   one durable request per launch, so the tail still verifies each one individually. It never makes a blanket state
   change. Implemented (§6, H22).
5. **Docker.** Because the Mac's engine answers HTTP 500, a CI job builds the Railway image and runs the offline
   handoff-check inside it (`.github/workflows/keeper.yml`, job `image`). It had not run on GitHub when written.

**M's rulings (2026-10-06d, recorded 2026-10-06d):**
1. **Q1, a P9 launch whose record changed under the same token at the same index.** It clears by token, but only
   with an explicit acknowledgment: `node scripts/registry-quarantine.ts --module p9 --token 0x… --operator NAME
   --reason "…" --ack-record-change`. Without the flag the request is refused at filing and the error prints both
   records and both hashes. The acknowledgment is bound to the keccak-256 of the new record the operator was shown
   (`registry_quarantine_clears.ack_record_hash`, `migrations/016.sql`). The crank applies it only if that exact record
   is still canonical and recorded at the index; otherwise it refuses with both records. The flag is refused for
   P6/P7, at any other index, for a launch whose record did not change in place, and in bulk (`--all` skips such a
   launch and reports both records; a `--token` list containing one is refused whole). An unacknowledged request
   that reaches the crank (one filed before 016, for example) is refused with both records. Tests:
   `test/h22c-p9-quarantine.test.ts` "Q1: …" (2), plus the migration count in `test/store.test.ts`. Verified live on
   anvil by the soak harness (`soak/`, scenario `reorg-registry-record-change-q1`).
2. **Q2, operator scripts in the image.** Approved as built on 2026-10-06c: both images ship `scripts/handoff-check.ts`,
   `lane-resume.ts`, `registry-quarantine.ts`, `probe.ts` and `finality-probe.ts`. The soak's Docker runtime runs
   them with `docker exec` (unrun here: the engine still answers HTTP 500).
3. **Soak harness (audit step 1).** `keeper/soak/` is test infrastructure only and is wired into no production
   config. Results: `soak/REPORT_2026-10-06.md`. It ran a 2 h soak with 1,964 sends, 0 duplicates and 0 lost, plus
   two chaos passes, on a local anvil with mocks; the Docker/Railway container was not run (engine HTTP 500).
   **Findings handed to step 2 (the adversarial audit), none fixed here:**
   - **H1:** an included transaction later orphaned wedges its lane: `#resolveNonce` has no `latest < nonce` branch,
     and the work it targeted is stranded.
   - **M1:** crash recovery is bounded by the 60 s lease TTL.
   - **M2:** throughput is one send per pass, with a pass of about 55 + N serial RPC round trips.
   - **M3:** a half-flaky preferred endpoint stalls sending.
   - **M4:** `assertWallets` makes O(N) calls per pass.
   - **L1–L5:** see the report.
4. **Adversarial audit (audit step 2, 2026-10-06e).** `AUDIT_STEP2_2026-10-06.md`. Eight round-1 auditors, then four
   round-2 challengers. Result: **5 High, 19 Medium, 51 Low, 1 hand-off (H23)**. There are 47 skipped repro tests
   under `test/audit/`, run with `AUDIT_RUN=1`. Nothing in `src/` changed. Step 3 fixes in the order of that file's §5.
   - **H1 on Arc:** a lagging or load-balanced backend cannot produce it (lag yields a stale count or a null receipt,
     never a non-canonical receipt). Only a divergent endpoint can, so it is rated M on Arc and H on a chain that
     reorgs. It is still first in the fix order, because the wedge is permanent and has no operator path.
   - **The Highs:**
     - **B-1:** a lapsed lease halts lanes until a restart. About 60 s of hanging RPC is enough; one call was measured at 63.5 s against a 60 s TTL.
     - **C-1:** one launch naming a keeper wallet as payee, which is permissionless, stops all P9 planning.
     - **C-2:** dirty-queue starvation.
     - **G-1:** event alerts re-sent every 15 min forever.
     - **G-4** (was soak L1): `/healthz` is 200 through a crank crash loop.
   - **K-1 (Low), for H6:** set `KEEPER_MAX_GAS_PRICE_WEI` to about 3–5× the measured market price. The example's 200 gwei
     is 8× the measured 25 gwei, and a single endpoint's `eth_gasPrice` can move the signed price anywhere up to the
     ceiling.
5. **Audit step 3a (2026-10-06f): phases 1 and 2 of the step-2 fix plan.** Commits `93e7e8ad`, `6bb810b3`,
   `ae321c8a`, `e0a98a97`, plus `d7633171` (F-4: crank and api opening the store together no longer race to apply a
   new migration; the soak hit it on the upgrade to 017). All 5 Highs and every phase 1–2 Medium are fixed; 35 of the 47 step-2 repros are
   un-skipped and pass. The other 12 (A-3, C-4 ×2, D-1/2/3/4/6/7, F-1/2, K-1) are step 3b. Status per finding:
   `AUDIT_STEP2_2026-10-06.md` §8. **What changes for whoever runs it:**
   - **A webhook is required to send (G-8).** A crank with `KEEPER_SEND=1` refuses to start without `webhookFile` (H7).
   - **`/healthz` measures work (G-4, G-7).** It is 503, with an `unhealthy` list of reasons, when the crank never
     reached its run loop, is crash-looping (3 starts in 5 min and not yet up 2 min), a lane is halted, observations or
     a progress marker (P9 discovery and planning, dispatch, a successful RPC) are over 120 s old, or the alert channel
     has failed for 5 min. The external monitor (H23) can now rely on it.
   - **Alerts (G-1, G-2, G-6, G-9).** One-off events are sent once. Conditions re-send at 15 min, 1 h, 4 h, then daily,
     and at once on re-fire or escalation. Delivery is critical-first and honours 429 `retry_after`. A message the
     channel refuses 5 times is parked with a critical `alert-undeliverable:<key>`. New criticals: `lease-lost:*`,
     `nonce-gap:*`, `unsettled:*`, `p9:r-cr-7:<token>`, `heartbeat:*`, `hub-low:*`, `keeper-unhealthy`.
   - **New env: `KEEPER_CONFIRM_DEPTH`** (default 1, Arc finalises each block as it is served). An inclusion is
     provisional until it is that deep **and a second endpoint reports the same receipt**. A critical
     `unsettled:<chain>:<wallet>:<nonce>` after 10 min means a read endpoint is not serving receipts: fix or remove it.
     Raise the depth only on a chain that reorgs.
   - **`KEEPER_LEASE_GENERATION` / `KEEPER_LEASE_DEAD_GENERATIONS`** are set by the service wrapper for its own
     children (B-3: a crashed child's leases are taken at once by its restart). Never set them by hand: a value copied
     from a live child would let that process take a live lease.
   - **Nonce gaps (A-1/H1).** A gap the lane can prove (its own inclusion is gone on every endpoint) is re-opened by
     itself with a critical `nonce-gap` alert. A gap with nothing of ours to re-open needs H24.
   - **One launch can no longer stop P9 (C-1, C-2).** A launch whose plan fails (R-CR-7 included) is isolated with
     backoff and an alert, and recovers by itself on its next good plan.

6. **Audit step 3b (2026-10-06g): phases 3–5 of the step-2 fix plan.** Commits `891c534c` (RPC), `a153ee4d`
   (throughput), `62601a9f` (storage), `564c583a` (stale nonce reads, fees, RSS), `9d93d25d` (header cache), plus the
   review and soak fixes listed in `AUDIT_STEP2_2026-10-06.md` §9 (`a0eaf4c7`, `c40d77b2`, `60bc169a`). All 47 step-2 repros now run and pass (0 skipped). Measured
   results against the step-3 targets, and what is not met: §9 of the audit. **What changes for whoever runs it:**
   - **The paid RPC (Potato's, H4) needs no capability settings.** At startup each endpoint is probed for its
     `eth_getLogs` block range, topic0 and address list sizes, JSON-RPC batch size, `eth_simulateV1` support and the
     `finalized` tag; the `rpc probe` log line and `/status` show what was measured. A cap the probe could not measure
     (a 429 burst) is re-probed every minute. A getLogs range or size error, or a timeout, halves the window and the
     working size is remembered; oversized topic or address lists are split. `KEEPER_RPC_CAPS` can only lower a
     measured cap (`host=logs:N/batch:N/topics:N/addresses:N`).
   - **`eth_simulateV1` is required for P9.** If no endpoint serves it, P9 stops planning and sending cleanly and a
     **critical `rpc:simulate-unsupported`** alert fires (not a generic warn); it resolves by itself within seconds of an
     endpoint serving it. Check the probe log on the paid endpoint before the first P9 send (H13).
   - **New env.** `KEEPER_RPC_DEADLINE_MS` (default 30000, at least `KEEPER_RPC_TIMEOUT_MS`): a hard cap on one call,
     failover included. Startup refuses `KEEPER_LEASE_TTL_MS` below twice it (B-L3). `KEEPER_MULTICALL3` (default the
     canonical address, deployed on Arc, measured 2026-10-06; `off` disables): per-pass reads are aggregated through it.
     `KEEPER_RETENTION_DAYS` (default 14, minimum 7): settled journal history older than this is pruned every 5 min;
     set `KEEPER_ARCHIVE_DIR` to keep a JSONL copy of every pruned row (that directory then grows instead of the DB).
   - **Migration 018** adds a change sequence and indexes to `tx_journal`; on first start it stamps every existing row
     once. Back up first (F-5's `VACUUM INTO`).
   - **Multi-lane dispatch (C-4).** One P9 action per idle crank lane per pass, so all lanes send. A submit that signed
     but could not broadcast (SEND switched off between the checks) now reports `journaled-unsent` (B-L4); the lane
     sends its same raw later or cancels it.
   - **Fees (K-1).** An `eth_gasPrice` more than 3× the head base fee is cross-checked against the other endpoints (the
     lowest is used) and raises a `gas-price-skew` warn. The H6 ceiling guidance (3–5× measured market) still stands.
     On anvil it fires constantly (its `eth_gasPrice` is ~30× its base fee); on Arc (measured 25 vs 20 gwei) it should
     not, so if it fires at the first host start, check the endpoints before trusting the price.
   - **Stale nonce reads (A-3).** A key with history the journal lacks (a reused key, behind a lagging load balancer)
     no longer halts its lane with a false second-sender alert; nonces consumed outside the journal still do.
   - **Memory.** Every keeper child runs with `--max-semi-space-size=2` (set by the service wrapper; compose and systemd
     pass it on the command line).
   - **The GK15 rehearsal driver (`scripts/rehearse-p9.ts`) works on a node that caps `eth_getLogs` at 1,000 blocks.**
     The contracts window's dry run failed with `AllEndpointsFailed: eth_getLogs: no endpoint can serve this call
     after 0 attempt(s)`: on the forked node, probe windows reaching pre-fork history timed out, the probe read the
     timeouts as "inconclusive" and left no usable range or history depth. Fixed in `891c534c` (a timeout on a size
     rung is "too big"; history depth decides preference, never servability); test `test/audit/step3b.test.ts`
     "the P9 rehearsal driver's pool against a node that caps eth_getLogs at 1,000 blocks" (timeout and refusal
     variants, real anvil). **How the contracts repo finds the driver:** `tools/portal9-rehearsal` `step_crank` runs
     `node "$REHEARSAL_KEEPER_ROOT/scripts/rehearse-p9.ts" …`, with `REHEARSAL_KEEPER_ROOT` defaulting to
     `"$ROOT/keeper"`. The contracts repos have no `keeper/` folder, so every recorded run (GK15 and the (f) dry run)
     pointed it at the stale `argus-gk` checkout (`codex/argus-gk15-driver`, `657b0ac1`), which does not have this fix.
     Point it at this worktree's keeper (Node 24, from the contracts repo root):

     ```sh
     export REHEARSAL_KEEPER_ROOT="$HOME/Desktop/Agent Mac/argus-portal9/keeper"
     ```

     i.e. `/Users/slabz/Desktop/Agent Mac/argus-portal9/keeper` (quoted: the path has a space; the tool quotes it). The
     commit the rehearsal runs is whatever that worktree has checked out (`codex/argus-gk5`); it is not pinned.

| Row | Class | Evidence or what is missing |
|---|---|---|
| H1–H7 | POTATO INPUT | Host + volume, fresh keys, password file, paid RPC, send endpoints, gas ceilings, Telegram/webhook. |
| H8, H9 | POTATO INPUT | Keeper address for the deploy config (from H2); legacy-keeper cutover order (M). |
| H10 | POTATO INPUT | The 72 h SEND=0 run. Offline tests cannot stand in for it. |
| H11, H12 | POTATO INPUT | Team answers: live Portal 7 converter; who runs Portal 8. |
| H13–H16 | POTATO INPUT | Code exists. The blank is the measurement on the paid/send endpoints at the first host start (`scripts/probe.ts`; first SEND=0 logs; first live send for H15/H16). |
| H17 | DONE | `src/core/sender/resume.ts` (request), `scripts/lane-resume.ts` (operator CLI), `src/core/sender/index.ts:345,358` (lane applies it on tick), `migrations/012.sql`. Tests: `test/lane-resume.test.ts:27,78,108,130,155,179`. |
| H18 | POTATO INPUT | Full P7 census and pinned historical state on the paid endpoint. |
| H19 | DONE | `src/core/supervisor/crank.ts:31-32` (separate `tail` and `full` loops), `src/modules/p6p7/census.ts:15-16,30,58` (distinct locks). Tests: `test/operations.test.ts:127`, `test/p6p7.test.ts:178`. |
| H20 | POTATO INPUT | Re-measure the rpc.mainnet.arc.io topic cap. The probe returned HTTP 429. |
| H21 | DONE | `src/modules/p6p7/runtime.ts:60,145` use `createQuotePricer` (on-chain pools → DefiLlama → last good ≤ 24 h, R-PRC-1). `src/core/pricer/index.ts:42` serves last-good only from `pool`/`defillama` rows, never from imports or fixtures. Tests: `test/planner.test.ts:70,186`. |
| H22 | DONE | P9 discovery, holder scans and factory candidates closed 2026-10-06. Closed on 2026-10-06b: (a) P6/P7 quarantine, which is `src/core/registry/quarantine.ts`, `src/core/registry/index.ts:52,57,66`, `src/modules/p6p7/census.ts:99`, `src/core/planner/index.ts:56,86`, `src/modules/p6p7/runtime.ts:44,77`, `src/modules/holders/runtime.ts:63` and `migrations/013.sql`, tested in `test/h22a-quarantine.test.ts`; (b) P9 monitor cursor recovery, which is `src/modules/p9/monitor.ts:134,150` and `migrations/014.sql`, tested in `test/h22b-monitor.test.ts`; and the round-4 Lows, tested in `test/p9-factories.test.ts` "round-4 Low …". Closed on 2026-10-06c: (c) P9 quarantine, which is `src/modules/p9/quarantine.ts`, `src/modules/p9/module.ts` (`reanchor`, `applyQuarantineClears`, `plan`), `src/modules/p9/persistence.ts` (`launches`, `recordedCount`), `src/modules/p9/reconcile.ts`, `src/processes/crank.ts` (p9 step), `src/modules/holders/runtime.ts` (`assertP9`, dispatch) and `migrations/015.sql`, tested in `test/h22c-p9-quarantine.test.ts` and `test/holders.test.ts` "H22c …"; and the bulk clear, tested in `test/h22a-quarantine.test.ts` "bulk clear …" and `test/h22c-p9-quarantine.test.ts` "H22c bulk …". Details in §6. |
| P9-H1 | POTATO INPUT | Deployed Portal 9 addresses, deployment block, confirmation policy. |
| P9-H2 | DONE | `src/modules/p9/module.ts:30-46` pages `P9Reader` into `p9_launches` with an atomic cursor and anchor (`src/modules/p9/persistence.ts:44`). It is wired in `src/processes/crank.ts:166`. Tests: `test/p9-actions.test.ts:38,352`. |
| P9-H3 | DONE | A P9 action without the semantic verifier is refused before signing (`src/core/sender/index.ts:224-225`). A P9 action without final-gas preflight is refused (`:497`). P9 receipts go only through `verifyP9`/`proveAction`, never the topic-only `verifyReceipt` (`:566`). The production plugin is `createP9Verifier` (`src/modules/p9/simulation.ts:44`), installed at `src/processes/crank.ts:86`. Tests: `test/p9-sender.test.ts:16,43,97`, `test/p9-actions.test.ts:258`, `test/rehearse-p9.test.ts:52`. |
| P9-H4 | POTATO INPUT | Real-vault and deployed-contract gas (Redbullish vault, GK-15 against the real deployment). |
| P9-H5 | POTATO INPUT | `scripts/vendor-p9.ts` and the drift tests exist. The blank is the final contract commit to re-vendor against. |
| H23 | POTATO INPUT | Added 2026-10-06e (audit step 2, G-3): an external liveness monitor. See §1. Its prerequisite G-4 was fixed in audit step 3a (2026-10-06f). |
| H24 | DONE | Added 2026-10-06f (audit step 3a, A-1/H1): the nonce-gap operator path. `scripts/lane-resume.ts --fill-gap N`, `src/core/sender/resume.ts` (`kind` `fill-gap`, `migrations/017.sql`), `src/core/sender/index.ts` (`#checkGap`, `#operatorFillGap`). Tests: `test/audit/step3a.test.ts` "A-1 operator path …", `test/audit/a-sender.test.ts` "A-1 (H1) …". See §3. |

## 1. Infrastructure and secrets (Potato's side)

| # | Blank | Source | Blocks | Notes |
|---|---|---|---|---|
| H1 | **Railway project + a persistent volume** | M, GK-2 | GK-6 | The volume holds `KEEPER_DB_PATH` (SQLite, WAL). The journal, the wallet leases and the nonce floor live in that file: **one store per host**. Two hosts must never share one key (R-SND-1); the lease cannot see across stores, so cross-host safety rests on disjoint `KEEPER_KEYSTORES` plus the on-chain second-sender halt. |
| H2 | **Fresh keys, created on Potato's side** | M, GK-2 | GK-6 | `cast wallet new <dir> <name>` per lane: 12 crank + 2 holders + 2 spare Portal 9 (R-SND-1 defaults). Mount read-only (R-SEC-2) and list them in `KEEPER_KEYSTORES`. No key from this Mac or from the legacy keeper, and no raw key in any variable: the process refuses to start if one is present. |
| H3 | **Keystore password as a mounted secret file** | GK-2 | GK-6 | `KEEPER_PASSWORD_FILE`. One trailing newline is stripped. It is never read from a variable or argv. |
| H4 | **Paid RPC** | M, GK-2 | GK-6 | Goes first in `KEEPER_RPC_URLS`. Measure it with `node scripts/probe.ts` before use: capabilities are measured, not configured. |
| H5 | **Which endpoints receive broadcasts** (`KEEPER_RPC_SEND_URLS`) | GK-2 | GK-6 | A broadcast goes to all of them in parallel (R-RPC-6). At least the paid endpoint and one independent public one. |
| H6 | **Gas ceilings** `KEEPER_MAX_GAS`, `KEEPER_MAX_GAS_PRICE_WEI` | GK-2 | GK-6 | Required; there are no defaults. Measured on Arc: base fee pinned at 20 gwei, `eth_gasPrice` 25 gwei, cranks paid 20–48 gwei, and the PRD saw 117 gwei on 09-15. A price ceiling under the market means nothing sends, by design. |
| H7 | **Telegram bot token + chat id** | M, GK-2 | GK-5 alerts delivery | GK-2 records alerts in the store (`second-sender:*` critical, `silent-noop:*`, `reverted:*`, `stuck:*`); GK-5 delivers them. **Since audit step 3a (G-8) a crank with `KEEPER_SEND=1` refuses to start without `webhookFile`**, and a channel that refuses or fails every message for 5 min turns `/healthz` red (G-7). |
| H23 | **External liveness monitor (dead-man switch)** | audit step 2 (G-3), 2026-10-06e | GK-6 | `docs/RAILWAY.md` delegates liveness to "an authenticated external monitor", but none is named in `docs/POTATO_HOST_HANDOFF_DRAFT.md`. A dead or crash-looping crank cannot alert, because only the crank delivers alerts. The monitor polls `/healthz` with the API bearer every 30 s or less and pages on a channel **separate from the keeper's own bot** after 2 consecutive non-200 answers (or no answer). Optionally the keeper also pushes a heartbeat to the monitor, sent only when healthy. **G-4 is fixed (audit step 3a, 2026-10-06f, `ae321c8a`):** `/healthz` answers 503 with an `unhealthy` list when the crank never reached its run loop, is crash-looping, has a halted lane, has stale observations or progress markers, or its alert channel has failed for 5 min. Measured on the soak: non-200 1.5 s after a crank crash loop began (`audit-b4-crank-crashloop-healthz`). After a whole-service restart it stays 503 until the new crank has run 2 min (the crash-loop rule); the monitor's page threshold should allow for that. What remains is Potato's: the monitor itself and its channel. |

## 2. Contract and cutover decisions

| # | Blank | Source | Blocks | Notes |
|---|---|---|---|---|
| H8 | **The keeper address for the Portal 9 deploy config** | M, GK-2 | Portal 9 canary | `portal9-deploy-config.json` `keeper` field (P9-PRD:334). It comes from H2, so the keys must exist first. |
| H9 | **Cutover from the legacy keeper** | M, GK-2 | GK-6 live | The legacy keeper and the GK must never sign with one key. If they do, the GK halts the lane with `second-sender:*` (a nonce consumed by a transaction it never signed). Order: stop the legacy key → start the GK lane on a fresh key. |
| H10 | **The 72 h live run (GK-6)** | M, GK-2 | GK exit | After 72 h with `KEEPER_SEND=0` (dry, plans logged). |
| H11 | **Which Portal 7 conversion call is live** | M, GK-2 | GK-4 p6p7 actions | |
| H12 | **Which code runs Portal 8** | M, GK-2 | GK-10 | Today the team's key cranks it (MONITOR). |

## 3. Measured-on-Arc items the sender depends on (GK-2)

Each was built and tested on anvil and the simulated chain. None was measured on an Arc endpoint, because GK-2 sends nothing to mainnet. The first `KEEPER_SEND=0` start on Potato's host answers all of them from the logs.

| # | Blank | What happens if it is wrong |
|---|---|---|
| H13 | `eth_createAccessList` served by the send/read endpoints (the simulated-gas source) | Every send is refused before signing (`rpc-unavailable` or a revert); fail closed. The fallback is a code change, not a config flag. |
| H14 | `eth_getTransactionCount(addr, "pending")` served | The mempool-conflict guard is skipped (best effort); nothing else changes. **M's ruling (2026-10-06):** the H17 resume path keeps this best-effort behaviour. The logged Low (a capability flag, and deferring on transient errors) waits until H14 is measured on Potato's endpoint. |
| H15 | Legacy (type 0) transactions, as `service/` sends them | Keep. Type 2 would refund the price headroom; it waits until it is measured on Arc. |
| H16 | Replacement bump accepted at +15% (`bumpPct`) | Arc's node may need more; a refused bump is recorded `dropped` and the original stays pending. |
| H24 | **Operator path for a nonce gap** (audit A-1/H1, **DONE 2026-10-06f**) | A critical `nonce-gap:<chain>:<wallet>:<N>` with `action: "operator"` means the chain's nonce for that wallet is N, the lane's next transaction waits above N, and nothing this journal signed sits at N (a re-orged transaction from outside the keeper, for example). Procedure: stop anything else that signs with the key; confirm on two endpoints that the wallet's `latest` nonce is N; then `node scripts/lane-resume.ts --wallet 0x… --fill-gap N --operator NAME --reason "…"` (`KEEPER_DB_PATH`, `KEEPER_CHAIN_ID`). No RPC call, no key. The owning lane applies it on its next tick only while that alert fires, the lane holds the lease and is not halted, sending is on for the waiting work, and the live `latest` is still N: it re-opens its own row at N if one exists, otherwise it signs a 0-value self-send cancel at N, so the queued work can mine. Otherwise it is refused with what was observed (`--status`). A gap the lane can prove by itself (its own inclusion gone on every endpoint for 30 s) needs no request: it is re-opened automatically and the alert says `action: "re-opened"`. |
| H17 | ~~Operator command to resume a halted lane~~ **DONE 2026-10-06** | `node scripts/lane-resume.ts --wallet 0x… --ack-nonce N --operator NAME --reason "…"` (with `KEEPER_DB_PATH`, `KEEPER_CHAIN_ID`) files a durable request. It makes no RPC call and opens no key. The owning crank/holder lane applies it on its next tick only if all of these hold: a second-sender alert is firing for that wallet; the lane holds the lease; none of its own nonces is unresolved; the live `latest` nonce equals N; and, **when the endpoint serves the `pending` tag (H14)**, no foreign transaction is still pending. If the `pending` read fails, that check is skipped and the request records `pending: null`, the same best effort as the send path. A transient failure is not distinguished from an unserved tag (logged Low: when H14 is measured, make it a capability flag and defer on transient errors). A request cancelled, or an alert resolved, while the lane reads nonces is not applied. Floor, alert and request change atomically; anything else is refused with what was observed (`--status`). `--cancel ID --operator NAME` withdraws a request whose lane is not running. **Operator procedure:** stop the other sender, read the chain nonce, then file. |

## 4. CI: `.github/workflows/keeper.yml` (added 2026-10-06; supersedes the proposal below)

M's later instruction (2026-10-06) added the workflow: pull requests into `arc-chain` with no paths filter (same
reasoning as `contracts-ark.yml`), Node 24.11.0 (the Docker pin), `npm ci`, typecheck, `npm test`, `npm run test:a6`,
anvil from foundry v1.7.1, actions pinned by commit SHA. On a runner `test/ledger.test.ts`'s real-snapshot test is
**skipped** (the snapshot lives outside the repository). It has not yet run on GitHub. A push needs a token with the
`workflow` scope. The historical proposal follows.

**The cost to know first.** `contracts-ark.yml` runs on **every** pull request by design. Its comment says a path
filter on a required check is a hole. So every keeper PR also pays for the forge lane. The proposal below does not
change that; an exception is Potato's decision.

```yaml
# .github/workflows/global-keeper.yml (PROPOSED, not committed)
name: global-keeper
on:
  pull_request:          # no paths filter, for the same reason contracts-ark.yml gives
  push:
    branches: [arc-chain]
    paths: ['keeper/**', '.github/workflows/global-keeper.yml']
permissions:
  contents: read
jobs:
  test:
    runs-on: ubuntu-latest
    timeout-minutes: 15
    defaults:
      run:
        working-directory: keeper
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: '24.21.0'
          cache: npm
          cache-dependency-path: keeper/package-lock.json
      # GK-2's tests start a local anvil (no fork) and call `cast wallet new`; no forge build.
      - uses: foundry-rs/foundry-toolchain@v1
        with:
          version: v1.7.1
      - run: npm ci
      - run: npm run typecheck
      - run: npm test
      - run: npm run test:a6
      - run: GK_CRASH_KILLS=100 node --test --test-name-pattern=SIGKILL test/store.test.ts
```

It has no network access to Arc and no secrets. The mainnet probe stays a manual run.

## 5. Filled

| # | Filled with | By | Date |
|---|---|---|---|
| | | | |

## 6. GK-3 registry and census (2026-10-06)

| # | Blank / integration item | Blocks | Evidence / behavior |
|---|---|---|---|
| H18 | **POTATO INPUT.** Paid endpoint's pinned historical-state support and full P7 census capacity | Full-deployment GK-3 acceptance / GK-6 | Measured 179,063 P7 +323 P6 launches. Recorded full P6 and newest3,000 P7 at24,482,332; all5 bucket comparisons matched independent dRPC exactly. Older176,063 P7 launches were not read in this bounded verification. |
| H19 | **DONE (GK-5).** Tail and full census scheduled independently | — | `runCrank` runs separate `tail` (1 s loop, 90 s gate) and `full` (30 s loop, daily/head-gap gate) loops (`src/core/supervisor/crank.ts:31-32`); distinct locks in `census.ts`. Tests: `operations.test.ts` "long full census does not starve tail, sends, observations or heartbeat"; `p6p7.test.ts` "failed full census leaves a persisted reconciliation request, tail is independently callable". |
| H20 | **POTATO INPUT.** Re-measure rpc.mainnet.arc.io topic cap | RPC capability confirmation | Probe plus minimal1-block controls all returned HTTP429 (even1 topic). The historical-32012 message is still unverified; existing topic ladder already includes10. |
| H21 | **DONE (GK-4).** Live price source wiring | — | `P6P7Runtime` prices through `createQuotePricer`: verified on-chain v3/v4 pools, then DefiLlama `prices/current`, then last good ≤ 24 h (R-PRC-1). No historical constant reaches runtime. Last-good reads only `pool`/`defillama` rows, and the fixture prices live only in the labelled `scripts/gk4-parity.ts` evidence. Tests: `planner.test.ts` "pricing order … lastgood expiry and no hardcoded USD"; "real sevenquote source replay … no historical constants". |
| H22 | **DONE (2026-10-06c).** Automated canonical reorg recovery | Unattended reorg recovery | **Closed 2026-10-06 (P9 discovery, holders, factories).** Portal 9 discovery re-anchors automatically when every persisted launch is unchanged at the new head. A P9 holder scan whose anchor left the chain rescans from the deployment block with membership kept. A P9 factory scan drops that factory/token's derived candidates with its anchor and rebuilds from the configured `fromBlock`. Every recovery raises a `p9-reorg:<kind>:<subject>` warn alert and is counted per subject (`keeper_runtime` `p9:reorg:*`). The alert resolves after the subject's next successful scan, once that raise has been delivered (a delivery older than the latest raise does not count) or after 15 min with no webhook. The guard is a **rate limit, not a latch**. A 4th recovery within an hour refuses before deleting anything and raises a critical `p9-reorg-loop:*` alert; recovery is admitted again when the window allows it. **(a) Closed 2026-10-06b, P6/P7 quarantine (M's ruling).** When a canonical `getTokens` page puts a different token at a recorded index (`replaced`), shows a recorded token at a new index (`moved`), or `tokenCount` falls below recorded indices (`removed`, which also covers the P7 tail whose prefix cursor is 0), that launch is quarantined **in the same transaction as the page**. The rest of the page commits. Only a read at or above the portal's recorded high-water block (`cursors` `hw:<portal>`) may quarantine. An older read is not evidence: the daily full pass pinned before the tail, or a lagging endpoint. Such a read never quarantines and never pulls the cursor back, and a page that disagrees fails alone with `stale read`. A pending clear that cannot be read stays pending, raises `registry-quarantine-clear:p6p7`, and does not abort the tail. `Planner.reserve` re-checks the quarantine, and so does the holder lane right before submit. Nothing about the launch is deleted: its `launches` row, targets, observations, holder source and jobs, dirty marks and journal rows stay. Only the stale `registry_positions` row moves into `registry_quarantine` (`migrations/013.sql`). A quarantined launch gets no new or rewritten target (`Planner.enqueue`), no due row (`Planner.due`), no observation (`P6P7Runtime.accept`), no holder scan, plan or send (`HolderRuntime.activeSources`), and its dirty marks wait an hour per pass. It also drops out of `LaunchRegistry.list`, so the follower's watches and the registry-gap count exclude it. A critical `registry-quarantine:p6p7:<token>` alert names the portal, index, token, cause, replacing token and block. The "both hashes" are the keccak-256 of the old and new launch records (`oldRecordHash`, `newRecordHash`; `null` when removed). P6/P7 pins reads by block number and records no block hash per position, so a block-hash pair cannot be named. **Operator clear:** `node scripts/registry-quarantine.ts --token 0x… --operator NAME --reason "…" [--index N]` (`KEEPER_DB_PATH`; also `--list`, `--status` and `--cancel ID`). It is keyless, makes no RPC call, and files a durable request. The census's next tail pass applies it only if `getTokens(N,1)` at its block returns that token. N defaults to the quarantined index, or for a `moved` launch to its new index (`nowAt`, 2026-10-06c); pass `--index` otherwise. Otherwise the request is refused with what was observed (for example `{why: "launch is still not live at that index", observed: 0x…}`) and the quarantine stays. Applying restores the position, clears every active quarantine row for the token, resolves the alert and marks the request applied, in one transaction. A launch the chain truly dropped therefore stays quarantined, which is the ruling. Tests: `test/h22a-quarantine.test.ts` covers the quarantine, other launches cranking, the alert, restart persistence, the CLI including refusal while the condition holds, `--index`, and nothing deleted. **(b) Closed 2026-10-06b, P9 monitor cursors.** Derived state, counted first by reading `monitor.ts`: 3 stream kinds (`identity:head`, `identity:history`, `buys:<token>`) in 2 rollback groups, and **6 derived fields**. Four are written by the stream consumers: identity-claim alerts, `identity:<key>`, `identity:lastPoll`, and `p9_monitor_activity` buy/uncertain-buy rows. Two are derived from activity by `cto()`: the `cto:<token>` snapshot and the `p9:cto-inactive` condition. On a hash change `scan()` walks the stream's checkpoint ring (the newest 32 committed scan ends, `p9_monitor_checkpoints`) to the newest canonical checkpoint, or to the deployment floor if none is canonical. Then, in one transaction with `admitReorgRecovery` and a compare-and-swap on the cursor, it rewinds every stream of the group and rolls back the orphaned range, using new per-block evidence (`p9_monitor_evidence`, `migrations/014.sql`): orphaned claim alerts are resolved and marked `orphanedAt`; `identity:<key>` falls back to the newest surviving claim; `lastPoll` is rewound; the activity aggregate falls back to the newest surviving buy; the `cto:<token>` snapshot is dropped; and `cto-inactive` is recomputed by the next `cto()` from canonical activity. A claim now counts as seen by its evidence, not by its alert row, so a claim that is re-included is announced again. A refused (rate-limited) recovery skips the header walk, deletes nothing, and raises `p9-reorg-loop:monitor:<group>`. State written before migration 014 is seeded as evidence once (`seedLegacyEvidence`). Activity aggregates are seeded at block 0: their block is unknown, so they are kept as canonical. Claim alerts are seeded at their recorded block. `P9MonitorRunner.pass` skips `cto()` for a launch whose buys step failed or is not caught up, and `cto()` reports `cto-inactive` as unknown when recency comes only from incomplete buy history. So a refused or failed recovery cannot clear the condition from an orphaned buy. Tests: `test/h22b-monitor.test.ts` (an orphaned buy cannot refresh `lastActive`; a refused recovery deletes nothing; identity rollback and re-announce; settle; bounded ring). **Round-4 Lows, closed 2026-10-06b:** (1) a de-approved or unconfigured factory settles its `p9-reorg[-loop]:factory:*` alerts (`settleRetiredReorgAlerts`); (2) an approval-read RPC failure fails that factory only; (3) `alertText()` withholds any `HTTP nnn:` response excerpt, drops non-printable and markup characters, and caps at 240 characters, for the `p9-factory-scan` and P9 monitor and identity alerts; (4) the crank's step is now `scanP9Factories()`, tested for raise and resolve and for the de-approved `continue`. **Logged Lows from review round 1 (2026-10-06b):** (L2) `checkGap` and `portalSnapshot` count launch rows, not canonical positions. After a quarantine, `registry-gap:p6p7` can warn and `completeCoverage` can stay false until the operator clears it. (L3) A clear for an index more than 3,000 below `tokenCount` is outside the tail. If a stale replacing token is still recorded there, the request is refused, and the operator must re-file after a full census. (L4) `alertText` withholds only `HTTP nnn:` bodies. JSON-RPC error and revert text from a node is stripped and capped but not withheld. In a multi-failure `AggregateError`, the first withheld body also hides the failures listed after it. **Logged Lows from review round 2 (2026-10-06b):** (L-R2-1) the high-water is a block *number*, not a hash. A divergent fork's read at the same or a higher height is treated as authoritative and can quarantine. There is no rate limit on this path, unlike P9, and the remedy is the operator clear. (L-R2-2) A full identity rollback (no canonical checkpoint left) re-announces every historical claim when it rescans. That is correct but noisy. **Review round 3 (2026-10-06b): Lows only.** (R3-1) Round 2's stale-read guard also rejected an older page that *agreed* with a quarantined but still-live (`moved`) launch's recorded position, failing the full census transiently. Fixed after round 3 with a test; that one-condition change was not re-reviewed. (R3-2, logged) A page from an orphaned fork, read below the high-water, can still insert a never-seen token beyond the authoritative `tokenCount` and raise the cursor. For one tick that launch can get an observation or target, and then the next authoritative tail quarantines it as `removed` with a critical alert. It heals itself. A fix needs the count stored with the high-water. **(c) Closed 2026-10-06c, P9 quarantine (M's ruling).** `P9Module.reanchor` no longer throws for every P9 launch. When the discovery anchor leaves the chain it re-reads every recorded position at the new head. A position whose canonical record differs (`replaced`, or `moved` when that launch now sits at another read index) or lies at or beyond the canonical `launchCount` (`removed`) is quarantined **in the same transaction as the anchor move, under the same reorg rate limit** (`admitReorgRecovery`). Only a read at or above the recorded anchor block may do this. The position's `p9_launches` row moves verbatim into `p9_quarantine.record` (`migrations/015.sql`), the canonical launch is recorded at that index, and the cursor follows a shrunken `launchCount`. Nothing else is touched: holders, `p9_scans`, `p9_groups`, `p9_epoch_cursors`, monitor and lane runtime, and journal rows stay. A critical `registry-quarantine:p9:<token>` alert names the portal, index, token, cause, replacing token, block and block hash, plus `oldRecordHash` and `newRecordHash` (keccak-256 of the canonical record JSON; `null` when removed). `P9Store.launches()` excludes quarantined tokens, so a quarantined launch gets no plan (`P9Module.plan` also refuses it explicitly), no send, no monitor pass, no follower watch, no lane observation in reconciliation, and no new holder job. A holder job queued before the quarantine is re-checked right before submit. Its dirty marks are deferred an hour instead of being acked by another launch's plan. Registry completeness (crank, holder `assertP9`, reconciliation) counts **recorded positions** (`recordedCount`), so every other launch keeps running. A launch the chain moved stays recorded at its new index while quarantined, so the registry stays complete. Fee history in the ledger still resolves a removed launch's pool from its quarantined record. **Clear:** `node scripts/registry-quarantine.ts --module p9 --token 0x… --operator NAME --reason "…" [--index N]` files the same durable, keyless request (`registry_quarantine_clears`, module `p9`). The crank's P9 step applies it after discovery (`applyQuarantineClears`) only if all of these hold: the read block is at or above the anchor and the quarantine block; the anchor is still canonical; the index is below the live `launchCount` (otherwise refused) and already recorded (otherwise left pending); and the canonical record there equals the quarantined record and is the one recorded. Otherwise it is refused with what was observed. A read below the high-water leaves it pending. A failed clear raises `registry-quarantine-clear:p9` and never stops P9. **Bulk clear (M's ruling 4):** `--all [--portal 0x…]` or several `--token` flags, for either module, file one request per launch at that same default index. Each is verified and applied or refused individually by the next pass, and no quarantine row, position or alert is touched when filing. A `--token` list is all-or-nothing; `--all` skips launches that already have a pending request and reports them. Tests: `test/h22c-p9-quarantine.test.ts` covers replaced (other launches discovered, planned, monitored and reconciled; the alert and its hashes; nothing deleted), removed with restart persistence, a stale read that neither quarantines, revives nor clears, the clear refused and then applied, a swap with `--index`, and bulk; `test/h22a-quarantine.test.ts` "bulk clear …" covers P6/P7; `test/holders.test.ts` "H22c …" covers the dispatch re-check. **H22c review (2026-10-06c).** Round 1: 1 High, 4 Medium, 5 Low. Fixed with tests (each fails when its fix is removed): (High) an included crank whose launch was quarantined since made `reconcileP9Receipts` throw on every pass, which stopped P9 for every launch and every clear; it now resolves the recorded or quarantined record (`P9Store.record`). (Medium) P9 status counted only active launches, so a `moved` quarantine raised `registry-gap` and `targets-stale` and hid every other launch's escrow totals; it now counts recorded positions. (Medium) a fee-bumped replacement re-signed pending work for a launch quarantined after signing (P6/P7, holders and P9); the lane now fills that nonce with a cancel (`journalWorkQuarantined`, `src/core/sender/index.ts` `#replace`). One quarantined target cancels its whole bundle, and the healthy launches' work is planned again. (Medium) a reorg that removed every launch (`launchCount` 0) failed re-anchoring and quarantined nothing. (Low) a quarantined P9 holder job is deferred an hour before any simulation. (Low) a `moved` launch's clear, single or bulk, defaults to its new index. (Low) refusals say to file a new request. (Low) the CI SEND=1 check requires the check's own failure line. Round 2: 1 Medium and Lows. The Medium predates H22c but blocked it: a crank receipt orphaned by a reorg threw ahead of `discover()` on every pass. It is now alerted (`p9-receipt:<id>`, warn) and retried per row, and never stops discovery. Also fixed: a status in which every recorded launch is quarantined is not complete (no false zero), and an unreadable `proof` no longer throws out of the lane's replacement (an unreadable `targets` still does; L-c9). **Resolved by M's ruling Q1 (2026-10-06d), formerly open:** a reorg that keeps the same token at the same index but changes its record (for example `positionId`) quarantines it as `replaced` by itself. It now clears by token with `--ack-record-change`, bound to the new record's hash (§0). **Logged Lows (2026-10-06c):** (L-c1) P9 coverage reports complete while leaving quarantined launches' escrow balances out of `escrowRawByQuote`; the critical quarantine alert is the signal. (L-c2) A launch moved to an index beyond the recorded count is labelled `replaced`/`removed` with no `nowAt`, so its default clear index is the old one; `--index` (single clears only) is the remedy. (L-c3) No test covers the ledger's fee-history fallback to a quarantined record, or the P9 escrow branch of `journalWorkQuarantined`. (L-c4) The CI base image `node:24.11.0-bookworm-slim` is pinned by tag, not digest; actions are pinned by SHA. (L-c5) A quarantined launch's dirty marks wait an hour per pass, like H22a. Round 3: Lows only. Two were fixed with tests and then reviewed by a narrow round 4, which found Lows only: an unreadable journal row now counts as quarantined work, so the lane cancels instead of re-signing; and `followerLag` is `null`, not 0, when every launch is quarantined. A test now also covers the round-2 status fix. **Logged from round 3:** (L-c6) `included` is terminal in the journal, so a crank receipt re-mined at another block fails its row every pass. The `p9-receipt:<id>` warn stays firing and costs one receipt read per pass, until a later crank of the same launch and kind supersedes it. 100 such rows (`LIMIT 100`) would starve later rows; realistically about 0. (L-c7) The orphan-receipt test calls `discover()` directly. It proves that reconciliation no longer throws, not the crank's step ordering, and no test covers a later row processed after a failing row in the same pass. (L-c8) The CI SEND=1 refusal may come from `loadConfig` rather than the `cfg.send` gate; either way SEND=1 is refused. **Logged from round 4:** (L-c9) A row whose `targets` is unreadable is classed as quarantined work, so the lane signs a cancel and then throws at `journal.insert` (`JSON.parse(newest.targets)`). The cancel is never journalled, and that wallet's fee-bump tick throws on every pass. Before 2026-10-06c the same row threw at preflight, before any signature. Rows are keeper-written with `JSON.stringify` and there is no `json_valid` CHECK, so realistically about 0. The fix is to parse `targets` before signing. (L-c10) The catch in `journalWorkQuarantined` is broad and logs nothing, so the lane's "quarantined work replaced by a cancel" line can hide the real cause. **Finalized pin (recommendation only, not implemented).** Measured 2026-10-06 (`docs/ARC_FINALITY_2026-10-06.md`): 4 of the 5 public endpoints serve `safe` and `finalized`, and `finalized` tracks `latest` with gap 0 (±1 only when concurrent requests straddle a ~0.5 s block). Census and discovery could resolve `eth_getBlockByNumber("finalized")` once per pass and pin every read to that number, at no measurable latency cost. Recovery would then fire only when an endpoint serves a *finalized* height that another endpoint contradicts. That is an endpoint fault, so it should bench the endpoint (an `RpcPool` concern) rather than rewind state, which makes H22 recovery rarer still. Prerequisites: re-measure on the paid endpoint (H4), and keep the existing hash checks as defence in depth. M's ruling (2026-10-06c): build it only after Potato's paid endpoint is measured. |

## 7. GK-12 Portal 9 read-side inputs (2026-10-06)

| ID | Blank / integration work | Blocks |
|---|---|---|
| P9-H1 | **POTATO INPUT.** Deployed Portal/executor/router/registry/desk/line-control addresses, deployment block, chain identity and confirmation/reorg policy. Undefined Portal is explicitly `not-configured`; a configured address without code is an error. | Live discovery; never report synthetic vectors as live acceptance. |
| P9-H2 | **DONE (GK-13/GK-5).** `P9Module.discover` pages `P9Reader` into `p9_launches` with an atomic cursor and block anchor, called each pass by `src/processes/crank.ts`. Since 2026-10-06 it re-anchors automatically after a reorg that left the registry unchanged (H22). | — |
| P9-H3 | **DONE (GK-13).** Every `p9` action and receipt goes through the semantic verifier (`verifyP9` → `proveAction`). The lane refuses to sign P9 work without that verifier or without the final-gas `eth_simulateV1` preflight (`createP9Verifier`). A receipt included without the plugin stays `no-proof` after restart. Tests: `p9-sender.test.ts`, `p9-actions.test.ts` "production P9 verifier …", `rehearse-p9.test.ts`. | — |
| P9-H4 | **POTATO INPUT.** Measure each actual contract action and vault gas floor in GK-15 / real-vault R13. GK-12 sim gas vectors are integration checks, not deployment measurements. Keep one action per transaction. | Crank bundling and production gas sizing. |
| P9-H5 | **POTATO INPUT** (final contract commit). Re-vendor/check ABIs on every contract merge. `scripts/vendor-p9.ts` verifies every first-party compiler input against the pinned git commit, writes hashes plus selectors/topics. Review pin changes; tests do not establish that a newer contract deployment still matches the old pin. | Contract upgrade/release integration. |

Silent no-op policy: pre-read known-empty retryLock / withdrawRouterFees / already-excluded markPool / optional bond refresh and skip dispatch. A missing event after dispatch is **no-proof**, even if an earlier pre-read was empty. A LockDeferred or BasketUnwrapFailed receipt is **deferred**, not successful completion. Creator claims require both `selfActive` and `byCreatorOfRecord` false, and match token, leg, payee and caller; GK-13 enumerates each expected leg for multi-leg calls. Optional bond refresh remains off unless enabled by the operator's final policy.

GK12-R1-01 correction: `sweepNativeDust` is silent when `balance % NATIVE_DUST_UNIT == 0`. Otherwise `NativeDustSwept` proves completed payment only with both `buybackPaid` and `teamPaid` true; either failure is deferred and must be re-read, including the one-leg-success case. Do not blindly replay amounts from the prior event.

## 8. GK-13 implementation handoff (2026-10-06)

See `docs/GK-13_REPORT.md` for the requirement map, exact runtime params and remaining acceptance. Migration004 is additive and already shared with parent; root migration005 must follow it, not replace it. GK13 uses separate P9 tables/string targets, not the shared planner targets IDs.

Production P9 lane plugin is `createP9Verifier(pool)` from `modules/p9/simulation.ts`, **not plain p9Verifier**. It requires `eth_simulateV1`, verifies completion at the exact signed gas ceiling, and refuses unavailable/partial/skipped/deferred simulation. Gas funding reserves configured maxGas plus value and balanceFloorWei. Missing plugin on restart never marks a P9 outcome proved.

`createP9Runtime` strictly binds deployment addresses/block/floors; disabled configuration must not be treated as an empty successful deployment. Persisted discovery/holder scans fail closed on canonical hash regression; operator reconciliation remains necessary. Former holders stay in membership. Source constants K10/window1200 are pinned to the contract revision, not presumed mutable parameters.

Native ops API: `nativeTopup(recipient,value)` and `nativeTopupVerifier` from `core/topup/index.ts`. The existing sender gate still controls all signing/broadcasting; root must additionally enable only its configured ops process. Positive value is refused outside the explicit native topup kind. Durable value survives replacements and resets to zero on cancel. A receipt transaction hash mismatch is a refusal.

Since done (2026-10-06 reconciliation): parent runtime wiring (`src/processes/crank.ts`), GK14 monitoring, independent reviews, and the push to PR #142. Still open: configured-factory deployment/schema verification, live/deployed GK15 and actual-vault acceptance. No live Portal9 instances measured by this slice. Optional bond refresh remains disabled.

O6 extension: `createP9Runtime` also returns `factories`. Optional `params.dexFactories` entries require address, explicit schema kind (`v2`, `v3`, `cl`, `algebra`), and decimal-string fromBlock. Run `factories.tick(confirmedBlock)` then pass `factories.candidates(launch.token)` into `module.plan`. Four upstream event ABI/topic hashes are pinned in `abi/p9/FACTORY_SOURCES.json`. No implicit factory enumeration/schema guessing; omitted configuration disables this watcher. Migration006 queues candidates atomically with scan checkpoints, and migration005 is copied byte-identical from parent. All four schemas have synthetic tests; no deployed-factory acceptance claim.

## 9. GK-4 planner/pricer integration (2026-10-06)

See `docs/GK-4_REPORT.md` and requirement map. GK-5 consumes Census.onStates, createQuotePricer, readLaunchPrice, enqueueState, dispatch, reconcileJournal. Ignore older full-pass states after newer tail observations; recover reservations only during single-owner startup. Prices are live factories with bounded fallback, never historical fixture constants. Full deployment179,386 versus recorded3,323 stays explicit. Same-pin independent target parity5/5; three ARGUS action forks proved. Native-USDC fork fidelity remains limited; direct claim read succeeds on actual RPC. Runtime integration is in `P6P7Runtime` (`src/modules/p6p7/runtime.ts`), driven by `src/processes/crank.ts`. No dependencies added. Sender gate edits now owned by parent; do not overwrite its module-aware guard changes.


### GK7 second-review recovery fixes

Recorded population remains 3,323 launches / 291 nonzero trackers at block 24482332; zero real holder-event or payable-holder observations. Synthetic holder tests now 19/19, TypeScript clean. A failed cursor validation, endpoint group, or individual source history/decoding transaction is recorded in `holders:scan.errors` and a per-source warning; unrelated groups and valid sources continue. Failed source cursors remain unchanged and `complete` stays false. Two-group endpoint failure plus same-page oldShare gap regressions prove isolation. Receipt reconciliation deletes only jobs observed strictly before the receipt block, retaining newer and equal-block observations for a fresh read; both cases have regressions.

Reorg recovery now automatically rebuilds each affected tracker in bounded pages. Canonical hash mismatch atomically retains the address candidate union while zeroing shares, resetting only the source cursor, and persisting `holders:rebuild:<source>` in keeper_runtime. Jobs and pending journal rows remain intact. Source planning/dispatch is withheld until canonical replay catches the requested head; each page retains oldShare continuity, end-hash validation and transactional cursor checks. Invalid configured history starts remain refused. Normal source failures do not prevent other sources from continuing. No live reorg or deployment acceptance is claimed.

Added synthetic tests: changed canonical history retains former holders plus newly discovered holders; restart preserves rebuild state; another tracker advances; pending jobs/receipts survive; payouts are withheld during rebuild; canonical catch-up alone clears marker; invalid replay start remains rebuilding. Holder tests 21/21 and TypeScript clean.
## GK11 checkpoint

Legacy/v3 monitor and raw ledger port: see docs/GK-11_REPORT.md and GK-11_SOURCES.json.13 new +2 import tests pass; TypeScript clean. Recorded47,411 rows/59v3 bindings/13topics, zero newly sampled live balance opportunities. Migration011 requires GK10 migration010(a276b527), copied locally byte-identical for testing but not in the GK11 commit. No shared sender/config/service edits.

Root integration API: LedgerRuntime(store,rpc,policy,logger).initialize(), then tick(chainHead); standalone process src/processes/ledger.ts POLICY.json. Policy output,confirmations,pageSpan,intervalMs,legacy,v3. No signer path, endpoints canSend:false. Root owns launcher/health/status wiring. Publication is argus-fee-ledger-raw-v3 (historical labelled aggregates + exact incremental raw assets), not old USD UI-compatible; missing pricing remains null. Old P8 per-event allocation is not exact to cumulative contract accounting and is not reproduced as fact.

GK11 R1 repair: both confirmed Medium canonical findings fixed. Post-baseline rollback atomically invalidates/requeues all dynamic bindings and aliases, preserving explicitly historical fixed V3 registry. Discovery pins block headers before/after root+alias reads. Per-stream durable coverage marker blocks publication (including force/recreated instances) after any failed canonical scan, including baseline-crossing reorg; canonical success clears it. Old published file is retained with its old timestamp, not freshly certified. Baseline-crossing history still needs explicit rebuild/import. Balance alerts explicitly describe total holdings, not certified collectable fees. Evidence: 16/16 ledger tests, zero skipped, TypeScript clean; three new synthetic regressions cover rebinding, publication refusal and discovery-pin mutation. Real provenance remains47,411 imported rows/59 fixedV3 bindings;0new live balance opportunities.
