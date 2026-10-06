# Keeper audit step 2, surface (d): RPC pool

Auditor: adversarial pass on `src/core/rpc/{pool,health,errors,transport}.ts` and the callers that depend on them: the sender (`src/core/sender/index.ts`), the head follower (`src/core/follower/index.ts`), P9 simulation and preflight (`src/modules/p9/simulation.ts`), gas (`src/core/gas/index.ts`), and pool construction in `src/processes/{crank,holder,ledger}.ts`.
Branch `codex/argus-gk5`, worktree `argus-portal9/keeper`, 2026-10-06. Nothing under src/ or soak/ was edited.

Repro tests: `keeper/test/audit/d-rpc.test.ts`. There are 8 tests, one per H/M finding (D-1 to D-8).
- Skipped by default (`node --test test/audit/d-rpc.test.ts`: 8 skipped, 0 fail).
- With `AUDIT_RUN=1`, all 8 FAIL on the current code. Verified, with these messages:
  - D-1: 11 hangs, 55 s of 59 s
  - D-2: 1507 ms
  - D-3: `['benched','benched']`
  - D-4: 0 logs, 1 expected
  - D-5: the receipt was accepted
  - D-6: no eligible endpoint, and nothing calls `reprobeIncomplete()`
  - D-7: per-call cost 0.037 → 0.563 ms
  - D-8: `refused`
- `npx tsc -p tsconfig.json --noEmit` exits 0.
- Transports: D-2 uses two real loopback servers (127.0.0.1, OS-assigned ports), closed in `finally`. The other tests use an in-process simulated transport with a virtual clock; a hang advances the clock by the pool timeout.

## Summary

| ID | Sev | One line |
|---|---|---|
| D-1 | M | `findFirst` ignores health. It asks endpoints in priority order and pays a flaky preferred endpoint's hangs on every receipt poll. This is the main mechanism of M3 |
| D-2 | M | `broadcast` is `Promise.all`. A hung send endpoint costs the lane the full timeout even after another endpoint accepted (M3) |
| D-3 | **H** | Any JSON-RPC error that every endpoint returns identically counts as an endpoint-health failure, and one such call **benches every endpoint for 60 s**. Examples: `eth_simulateV1` unsupported (-32601), a geth data-less revert (-32000), a keeper-side -32602 |
| D-4 | M | There is no per-endpoint head tracking. A lagging endpoint (one that clamps to its own head) serves `getLogs` above its head as `[]`, so the follower commits its cursor past events |
| D-5 | M | `findFirst` returns the first non-null receipt with no corroboration. A forked or lagging backend's receipt becomes terminal `included`. This is the pool-side enabler of H1 |
| D-6 | M | `reprobeIncomplete()` has no caller. A 429 burst during the startup probe leaves `logsMaxRange`/`batchMax` at 0 until restart. With one endpoint (the soak/Docker shape), `getLogs` is dead |
| D-7 | M | `Health.view()` filters and sorts the whole 5-min window, and `#pick` calls it from a sort comparator on every request. Measured 4.6 ms per pick at 62k samples (208 calls/s), about 95 % of a core with 2 endpoints |
| D-8 | M | `broadcast` maps every non-execution JSON-RPC error (including -32603 Internal error) to `refused`. All-refused on the first broadcast becomes `neverOut` and then `dropped`, although the tx may have left |
| D-9 | L | Chain id is checked only at probe and at re-admission. A batch whose `eth_chainId` disagrees only zeroes `batchMax`; it does not disable the endpoint |
| D-10 | L | Vendor error text is logged unscrubbed (HTTP-4xx body, RPC messages, probe notes), and the RPC URLs are not registered as secrets |
| D-11 | L | `fetchTransport` reads the body with `r.text()` and no size cap (time-bounded only) |
| D-12 | L | Benched-endpoint re-admission runs inline on the caller's request path, with no in-flight guard |
| D-13 | L | `latest` and `pending` nonces can come from different endpoints. With a fresh journal or a raised floor, a lagging `latest` gives a false second-sender halt |
| D-14 | L | `deadlineMs` (60 s) is not configurable and not tied to `timeoutMs`. At the 15 s default, 4 hangs consume the whole deadline |

---

## D-1 (M): `findFirst` pays a flaky preferred endpoint's hangs on every call (refines M3)

- **Where:** `src/core/rpc/pool.ts:535-553`. Line 540 orders by `a.priority - b.priority` only. There is no `weak()` demotion, unlike `#pick` (`pool.ts:324-332`), and no per-call timeout shorter than the transport's.
- **Callers:**
  - `sender/index.ts:437`: a receipt for every pending row, every tick;
  - `sender/index.ts:456`: `requireAll`;
  - `sender/index.ts:328`: `#visible`, after every broadcast and in every drop decision.
- **Trigger:** two endpoints; the preferred one is flaky, with a fraction of requests hanging (soak chaos 5b: 50 %, split evenly between 502, -32603 and hang).
- **Mechanism:**
  - A not-yet-mined receipt returns null from every endpoint, so `findFirst` always walks every active endpoint serially, preferred one first. Each walk has a 1/6 chance of costing `KEEPER_RPC_TIMEOUT_MS` (5 s in the soak, 15 s by default).
  - The bench is `successRate < 0.5` strictly, over the overall window (`health.ts:14,68-71`). A 50 % flaky endpoint hovers at about 0.53, so it is never benched. In the simulation it was never benched across 165 passes.
  - Hangs and fast 502s count the same: one failure each.
- **Refinement of the report's M3 explanation:** `request()` is not the main culprit.
  - In the simulation (10 × `eth_call` + `eth_blockNumber` + one `findFirst` per pass, 120 s virtual), `eth_call` on endpoint A was demoted by `weak()` after **4** samples (successRate 0.75 < 0.8). After that, `request()` never touched A for that method.
  - **All 17 of 17 hangs were in `findFirst`.** That is 85 s of the 120 s window, and 165 passes against 500 with A fully down.
  - So the report's "benching needs < 50 % over 5 min" is true but secondary. The stall is `findFirst` (this finding), plus `broadcast` (D-2), plus inline re-admission (D-12), plus the per-method `weak()` relearn after every bench/re-admit `health.reset()` (`pool.ts:306`).
- **Impact:** the lane's serial path (`send → #reconcile → findFirst`, then `#broadcast → #visible`) stalls. This reproduces "0 sends in 120 s with a healthy fallback".
- **Repro:** `AUDIT D-1` runs 120 null-receipt `findFirst` calls against A (50 % flaky) and B (healthy). It asserts at most 3 hangs on A. Current result: **11 hangs, 55 s of 59 s.**
- **Fix (design):**
  1. Order `findFirst` by the same health ranking as `#pick`.
  2. For the null/negative case, query endpoints in parallel (hedged), with a read timeout shorter than the send timeout.
  3. Count a timeout as heavier than a fast failure (for example, weighted by elapsed ms), or bench on a p95/timeout ratio as well as on the success rate.
  4. Make the bench threshold `<=`, or 0.6.
- **Verify:**
  - Un-skip D-1.
  - Soak: rerun `rpc-one-of-two-endpoints-flaky-120s` (`--endpoints 2`).
  - Target: ≥ 80 % of the "one endpoint down" throughput (≥ 19 of 24 included in 120 s), and per-pass p95 ≤ 2× baseline.
  - Add a variant with `flaky: 0.2` on endpoint 0 only: target throughput ≥ 90 % of baseline.

## D-2 (M): `broadcast` waits for the slowest send endpoint (M3 contributor)

- **Where:** `pool.ts:566-585` (`Promise.all` at :568). The caller is `sender/index.ts:305`, inside the lane's serial section.
- **Trigger:** a send endpoint hangs on `eth_sendRawTransaction` while another accepts.
- **Impact:** every send and rebroadcast blocks for the full `timeoutMs` (5–15 s), and the lane cannot submit or reconcile in the meantime. Combined with D-1, this is the M3 stall.
- **Repro:** `AUDIT D-2` uses real loopback servers. A never answers the send; B returns the hash. With timeoutMs 1500, it asserts the call returns in under 750 ms. Current result: **1507 ms.**
- **Fix (design):**
  - Resolve as soon as one endpoint returns `accepted`, plus a short grace (about 200 ms) to collect other replies.
  - Record late replies asynchronously, or as `unknown`. They cannot change an `accepted` status (`journal.recordBroadcast` already keeps `accepted` sticky).
  - Keep `Promise.all` semantics only when no endpoint accepted, because the all-refused or dropped decision needs every reply.
- **Verify:**
  - Un-skip D-2.
  - Soak: add a fault-proxy mode, "hang only `eth_sendRawTransaction`" on endpoint 0, and run 120 s.
  - Target: included count equal to the baseline within 10 %, and `tx broadcast` p95 latency < 1 s.

## D-3 (H): one deterministic error benches the whole pool

- **Where:**
  - `pool.ts:239-243`: every non-execution JSON-RPC error becomes `EndpointFailure("rpc-error")`.
  - `pool.ts:267-268` and `:273-279`: it is recorded as a health failure.
  - `pool.ts:355-387`: `#withFailover` retries it on every endpoint for 4 rounds. That is 8 failures across 2 endpoints, enough to pass `MIN_SAMPLES = 4` at 0 % on each one (`health.ts:15,68-71`).
- **Triggers (any of these, on every endpoint):**
  - `eth_simulateV1` unsupported (-32601). P9 preflight and planning require it (`modules/p9/simulation.ts:21`: "Endpoint support is required"), and the probe never checks for it.
  - A geth-style data-less revert. Geth returns -32000 "execution reverted" with no `data` when the revert payload is empty; `isExecutionAnswer` (`errors.ts:102-106`) needs code 3 or hex data.
  - "gas required exceeds allowance", or "insufficient funds" (-32000) on `eth_call`/`eth_estimateGas`.
  - A keeper bug that sends -32602 invalid params.
- **Impact:**
  - One call benches **every** endpoint for `BENCH_MS` (60 s). Every other read in the process then waits for the bench to lapse, or fails with `AllEndpointsFailed`: the follower, receipts and reconcile, P6/P7/P8 planning, and the holders process if it makes the same call.
  - P9 calls `eth_simulateV1` on every pass and every preflight, so the pool is re-benched every minute. The result is a self-inflicted, permanent, pool-wide outage while the condition lasts.
  - Separately, a data-less revert surfaces as `rpc-unavailable` instead of `simulated-revert` (`sender/index.ts:286`). Alerts and operators are told that the RPC is down.
  - No duplicate, but every lane and loop is wedged.
- **Repro:** `AUDIT D-3`. Two healthy endpoints both answer `eth_simulateV1` with -32601. After one rejected `request("eth_simulateV1")`, the test asserts both endpoints are still `active` and that the next `blockNumber()` does not sleep. Current: **`['benched','benched']`**, and the next read waited **60 000 ms** (measured in the scratch run).
- **Fix (design):**
  - When every endpoint that was tried answers the same JSON-RPC error code for the same call, treat it as an answer. Throw a new `ConsensusRpcError`, not `AllEndpointsFailed`, and record health as neutral (the `neutralIfAnswer` mechanism already exists for sends).
  - At minimum, never let a JSON-RPC error answer (HTTP 200, well-formed) count toward the bench. Keep benching for transport, HTTP and bad-body failures.
  - Probe `eth_simulateV1` support and record it as a capability, so P9 routes only to endpoints that support it, or fails closed with a clear alert.
- **Verify:**
  - Un-skip D-3.
  - Soak: add a proxy fault "answer method X with -32601" (all endpoints, `eth_simulateV1`) for 120 s.
  - Targets: zero `rpc endpoint benched` lines; follower lag ≤ baseline; one clear P9 alert.

## D-4 (M): a lagging endpoint silently truncates `getLogs`

- **Where:**
  - `pool.ts:476-481`: eligibility uses `head` only for `historyDepth`, and only when some endpoint is not `full`.
  - `pool.ts:330`: `getLogs` prefers the widest `logsRange`.
  - The probe measures each endpoint's head (`pool.ts:657`) but never keeps or refreshes it.
  - The caller is `follower/index.ts:94-131`: the head comes from `rpc.blockNumber()` (`crank.ts:122`), and `header(to)` and `getLogs` are separate pool picks.
- **Trigger:** the getLogs-preferred endpoint lags. It is load-balanced or a node catching up, and it clamps `toBlock` to its own head, as geth does, returning `[]` for unseen blocks. Meanwhile `blockNumber()` or `header()` comes from a current endpoint.
- **Impact:** the follower finds no tokens in `[from, to]`, the `header(to)` check passes (it went to the up-to-date endpoint), and the cursor commits past the events. The dirty marks are lost. They are recovered only by the round-robin planning backstop (about 13 min per launch at N=50, report M2), so work is delayed, not lost.
- **Related:** a lagging *preferred* endpoint answers `eth_getBlockByNumber(n > its head)` with `null`. That is a success, so there is no failover; the follower throws "missing follower block" every tick until it catches up.
- **Repro:** `AUDIT D-4`. A has range 10 000 and is 100 blocks behind; B has range 1 000 and is current, with a log at HEAD-10. `getLogs(HEAD-50..HEAD-1)` should return 1 log. Current: **0.**
- **Fix (design):**
  - Track `ep.head` from every `eth_blockNumber` answer, and refresh it cheaply (a batch of `[eth_blockNumber, eth_getLogs]` to the same endpoint, or a per-pass head check).
  - Exclude an endpoint from a window whose `toBlock > ep.head`.
  - Treat `null` for a block ≤ the pool's max known head as a failure of that endpoint, so it fails over.
  - Optionally, flag an endpoint more than K blocks behind the pool's median as `lagging`, so it is not preferred.
- **Verify:**
  - Un-skip D-4.
  - Soak: add a proxy fault "lag N blocks". The proxy rewrites `eth_blockNumber` to head−N and clamps `eth_getLogs` and `eth_getBlockByNumber` to head−N; apply it to endpoint 0 only, which also needs the widest range.
  - Target: zero follower dirty marks missed (compare against the anvil event log), and zero `missing follower block` streaks longer than 2 ticks.

## D-5 (M, feeds H1): an uncorroborated receipt becomes terminal

- **Where:** `pool.ts:535-553`, which returns the first non-null receipt from any active endpoint. The caller `sender/index.ts:436-441` calls `#included(...)` on it, and `included` is terminal (report H1).
- **Precise answer to "receipt from A, nonce from B":** yes, and the two picks are independent.
  - The receipt comes from `findFirst`: every active endpoint that is not rate-limited, in priority order, first non-null wins.
  - `latest` comes from `request("eth_getTransactionCount")` via `#withFailover` (`sender/index.ts:291-293`): one endpoint picked by `weak()`/priority, possibly a different one.
  - Nothing compares the receipt's `blockHash` with any other endpoint's header at that height, or checks the receipt endpoint's head against the nonce endpoint's.
- **Cases:**
  1. A (forked or lagging backend) serves a receipt for an orphaned block, and B (canonical) later serves `latest` = nonce. The row is `included` and the lane signs nonce+1 behind a gap, which wedges it. This is **H1 via the pool.**
  2. `latest` comes from a lagging endpoint (≤ nonce) while the tx is actually mined, and the receipt reads failed or came back null. Step 3 rebroadcasts or replaces at the same nonce. Safe: only one transaction can land at a nonce.
  3. A negative: with `requireAll` (`sender/index.ts:456`), a lagging endpoint that answers null counts as "answered". The `foreignGraceMs` grace is the only guard.
- **Repro:** `AUDIT D-5`. A serves a receipt at block N with hash `0xd0…`. B is past N, has no receipt, and has `0xe1…` at N. `findFirst` should return null or defer. Current: **the receipt is returned.**
- **Fix (design):**
  - Before accepting a receipt as final, confirm `eth_getBlockByNumber(receipt.blockNumber).hash == receipt.blockHash` on the endpoint that serves the nonce, or on a quorum of answering endpoints whose head is ≥ the receipt block.
  - Defer when they disagree.
  - Alternatively, do it in `Lane.#included` and keep `findFirst` raw. In that case, retarget the D-5 test at the Lane.
  - Pair this with the H1 fix: re-open `included` rows when `latest < nonce`.
- **Verify:**
  - Un-skip D-5.
  - Soak: add a proxy fault "stale fork". The proxy records receipts, and after `anvil_reorg` it keeps serving the pre-reorg receipt (and block hash) for orphaned hashes on endpoint 0 for 60 s.
  - Target: zero wedged lanes (`latest < journal next nonce` for more than 2 × T_DROP), and zero `stuck` warns.

## D-6 (M): incomplete probes are never re-run

- **Where:** `pool.ts:742-752`. `reprobeIncomplete()` says "GK-5's supervisor calls this on a timer", but a grep of `src/` and `scripts/` finds **no caller**. Only `start()` is called (`crank.ts:71`, `holder.ts:42`, `ledger.ts:18`).
- **Also:**
  - `#readmit` (`pool.ts:304-315`) re-checks only the chain id. An endpoint benched at startup ("probe failed before chain id was established", `pool.ts:663`) is re-admitted with all caps still 0 and `measured` undefined.
- **Trigger:** a 429/5xx burst during the startup probe. This was measured on 2026-10-05: rpc.mainnet.arc.io returned 429 on every getLogs rung (`pool.ts:615-617`).
- **Impact:** `logsMaxRange = 0` (and/or `batchMax = 0`) stays until the process restarts.
  - With one getLogs-capable endpoint (the soak/Docker shape is one endpoint), every `getLogs` throws `AllEndpointsFailed("no endpoint can serve this call")` forever. That covers the follower, holders, P8 and the ledger.
  - The only signal is `loop-failed` logs.
- **Repro:** `AUDIT D-6`. One endpoint returns 429 on `eth_getLogs` during the probe and is healthy after that. Half an hour later, the test asserts that `getLogs` works, OR that some process calls `reprobeIncomplete(` (the assertion is design-neutral). Current: **neither.**
- **Fix (design):**
  - Wire `reprobeIncomplete()` into each process's supervisor loop (for example, every 60 s while any endpoint is incomplete).
  - Also call it lazily from `#withFailover` when no endpoint is eligible and some endpoint is incomplete.
  - Make `#readmit` run the full `#probe` when `ep.measured === undefined`.
- **Verify:**
  - Un-skip D-6.
  - Soak: start the keeper with endpoint 0 returning 429 on `eth_getLogs` for its first 30 s (a new proxy fault scoped to one method), then heal it.
  - Target: follower lag back to ≤ 2 blocks within 90 s of the heal, with no restart.

## D-7 (M, scale): health bookkeeping costs O(window) per request

- **Where:**
  - `health.ts:53-61`: `view()` prunes, filters, maps and **sorts** all of the window's successful samples (for p95) on every call.
  - `pool.ts:324-332`: `weak()` calls `view(now, method)` from inside the `sort` comparator, twice per comparison, on every `#pick`. With one endpoint the comparator never runs, which is why the single-endpoint soak never saw this.
- **Measured** (scratch benchmark, Health alone, 208 calls/s = the soak's 749 520/h at N=50, 62 400 samples in the window): **4.56 ms per pick** (2 views + record). With 2 endpoints that is about 0.95 core-seconds per second of event-loop time, which also adds to M2's serial latency.
- **Repro:** `AUDIT D-7`, through the pool with 2 endpoints. The per-call cost should stay flat as the window fills (late < max(0.25 ms, 4× early)). Current: **0.037 → 0.563 ms** at 20k samples, and it grows linearly.
- **Fix (design):**
  - Keep per-method ring buckets (for example 10 s × 30) of counts and successes. `successRate` then costs O(1).
  - Compute p95 only in `snapshot()`, from a bounded histogram.
  - Compute `weak` once per endpoint before sorting.
- **Verify:**
  - Un-skip D-7.
  - Soak: run `scale-n50` with `--endpoints 2`.
  - Target: crank CPU within 10 % of the `--endpoints 1` run, and pass p50 unchanged.

## D-8 (M): a server error on send is read as a refusal

- **Where:** `pool.ts:577-579`. Any `EndpointFailure` with cls `rpc-error` and an `rpcCode` becomes `{kind: "refused"}`.
  - This contradicts the module's own contract: `pool.ts:67-70` says "the node processed the request and refused it"; `errors.ts:11-14` says any other JSON-RPC error means "try the next endpoint, never the call failed".
- **Consequence chain:**
  - `sender/index.ts:309-319`: all replies refused on the first broadcast, plus `#visible` false, sets `neverOut`, and the row is `markDropped`. `#visible` returns false on any read failure (`:326-332`).
  - `journal.nextNonce` excludes dropped rows (`journal/index.ts:167-178`), so the nonce is reused by the next action.
- **Trigger:** a gateway that forwarded the tx and then failed, answering -32603 "internal error" or "upstream timeout". Or a crash between `pool.broadcast` and `recordBroadcast`, where the replay's first broadcast gets -32000 "already known" and the visibility read fails or hits a backend without the tx.
- **Impact:** if the original tx lands, the reused-nonce row never mines, and the lane takes the second-sender halt (operator needed). The journal also records the executed action as `dropped`, so its proof/verdict accounting is lost. No double execution, because only one tx can occupy a nonce.
- **Repro:** `AUDIT D-8`. The single send endpoint answers -32603; the reply should be `failed`. Current: **`refused`.**
- **Fix (design):**
  - Classify as `refused` only the codes that mean "not accepted": -32000 is ambiguous ("nonce too low" vs "already known"), and the module refuses to read text, so the safe default is `failed`.
  - Better: keep `refused` for ExecutionRevert (code 3/data) and an explicit allowlist of measured vendor refusal codes, and make everything else `failed`.
  - The sender then records `unknown`, which already rebroadcasts the same raw safely.
- **Verify:**
  - Un-skip D-8.
  - Soak: add a proxy fault "forward `eth_sendRawTransaction` upstream, then answer -32603".
  - Target: zero `dropped` rows whose hash later has a receipt; zero second-sender halts.

## Lows

- **D-9 (L), chain id is checked only at probe and re-admission** (`pool.ts:296-315`, `:652-656`). An endpoint behind a load balancer whose backend set changes chain later is never re-checked while it stays active.
  - The batch probe raises `chain-mismatch` on a disagreeing batch `eth_chainId` (`pool.ts:710-711`). The rung classifies it as "refused" (`:715`), so the only effect is `batchMax = 0`, and the endpoint stays active.
  - Sends are protected by EIP-155 (the signer's `chainIdOf`, `crank.ts:80`, also goes through the pool). Reads from the wrong chain produce false halts, not losses.
  - **Fix:** disable on any `chain-mismatch`, and re-assert `eth_chainId` on a timer (cheap; it can ride on the D-4 head refresh).
- **D-10 (L), vendor error text is logged unscrubbed.**
  - The text appears in three places: the HTTP-4xx body (`pool.ts:225`, 160 chars), RPC error messages (`:242`), and probe notes (`:631`, 100 chars).
  - The scrubber only redacts registered secrets (`log/index.ts:55-68`), and RPC URLs are never registered (only webhook URLs and tokens, `supervisor/config.ts:60,69`).
  - Labels are safe: `safeUrl` gives scheme + host, with no userinfo, path or query (`log/index.ts:71-78`), and the transport never echoes the URL (`transport.ts:36-38`).
  - Residual risk: a vendor that echoes the key in an error body, or a key in the hostname.
  - **Fix:** `registerSecret` each RPC URL's full string, its path segments and its query values at config load.
- **D-11 (L), unbounded response body.** `transport.ts:32`, `await r.text()`. It is bounded by `AbortSignal.timeout`, which covers the body stream, but not by size, so a hostile or broken endpoint can push hundreds of MB within the timeout.
  - **Fix:** stream with a byte cap (for example 32 MiB), and classify an overrun as `bad-body`.
- **D-12 (L), inline re-admission.** `pool.ts:321-322`: the first caller after `benchedUntil` pays `eth_chainId` on the benched endpoint, the full timeout if it hangs (part of M3). Concurrent callers each start their own re-admission, which calls `health.reset()` mid-flight.
  - **Fix:** a single-flight background re-admission.
- **D-13 (L), split nonce reads.** `sender/index.ts:234` (`latest`) and `:245` (`pending`) are separate picks. With an empty journal, or right after an operator floor, a lagging `latest` gives `nonce < truth`, and `pendingCount` from another endpoint is greater than that nonce, which raises a false second-sender halt.
  - **Fix:** read both in one batch to the same endpoint, or take the max `latest` across endpoints.
- **D-14 (L), deadline not configurable.** `pool.ts:208` defaults `deadlineMs` to 60 s and config has no knob (`config/index.ts:259` has only the timeout). With `KEEPER_RPC_TIMEOUT_MS` = 15 s (the default), 4 hangs consume the whole deadline of one call.
  - **Fix:** derive the deadline from the timeout (for example 3×), or add a separate shorter read timeout.

## Rejected hypotheses (with evidence)

- **`eth_sendRawTransaction` reaches a failover or retry path.** Rejected.
  - `request`, `batch` and `findFirst` all call `#allow`, which accepts only `READ_METHODS` (`pool.ts:40-59,391-393,413,536`).
  - `broadcast` (`:566-585`) is one-shot and parallel, with no `#withFailover` and no retry.
  - A timed-out send becomes `{kind: "failed"}`, which the sender records as `unknown` (`sender/index.ts:310-316`). Later it rebroadcasts the **same raw** (`:483-486`, `#rebroadcast` at `:489`) or replaces it at the **same nonce** (`#replace`).
  - The pool never re-signs, and no path re-signs at a new nonce for an `unknown` row. No duplicate path was found in the pool.
- **The pool sends while `KEEPER_SEND=0`.** Rejected for the pool's callers. The pool has no gate of its own; the gate is in the sender (`sender/index.ts:304`, `gate()` and the lease before `pool.broadcast`, plus the signer gate at `:261`). `grep` shows `broadcast(` is called only at `sender/index.ts:305`.
- **The RPC URL or API key leaks via the endpoint label, transport errors or config errors.** Rejected.
  - The label is `safeUrl` (`pool.ts:204-205`).
  - The transport logs only `cause.code` (`transport.ts:36-38`).
  - Config problems use `safeUrl` (`config/index.ts:165-170,264`).
  - `redirect: "error"` prevents a redirect from leaking the key to a third host.
  - Residual risk: D-10.
- **AbortController or timer leak.** Rejected. `AbortSignal.timeout` (`transport.ts:30`) needs no cleanup, and the signal also aborts the body read.
- **Unbounded growth of the health or metrics maps.** Rejected as a memory leak.
  - Samples are pruned on every `record` and `view` (`health.ts:39,42-51`).
  - `byMethod` keys are bounded by `READ_METHODS` + `batch` + the send method.
  - `stats` holds 4 counters; `probes` is bounded by the endpoint count (`reprobeIncomplete` replaces in place).
  - The cost is CPU, not memory: D-7.
- **A real revert is hidden as transient and retried forever.** Rejected for code 3 / data reverts: `ExecutionRevert` is never retried (`pool.ts:262-266`, `#withFailover` rethrows at :380). Every retry path is bounded by 4 rounds and the deadline (`:366-373`), and `RangeHalved` is bounded by halving. The data-less-revert variant is not infinite, but it is misclassified *and* benches the pool: D-3.
- **Batch id mismatch or duplicate ids returning wrong data.** Rejected. Answers are matched by id (`pool.ts:441-452`); a missing id or a short array is `empty-batch` and fails over, and extra items are ignored. `batch()` has **no production caller** (grep), so the remaining concerns (an item-level rpc-error failing the whole chunk) are moot today.
- **`getLogs` returns a partial range.** Rejected for in-pool windowing. Each window is validated (`pool.ts:494-497`), the cursor advances only by a window that was served, and the result is deduplicated and sorted. The exception is the lagging-endpoint case: D-4.
- **A wrong-chain endpoint at startup carries traffic.** Rejected. `#probe` disables it before any other call (`pool.ts:652-656`), and `start()` fails closed when none is active (`:596-597`). The later-change case is D-9.

## Soak scenarios (soak/lib/proxy.ts additions, for step 3; soak/ not edited)

1. `rpc-one-of-two-endpoints-flaky-120s`: rerun after the D-1 and D-2 fixes. Target: ≥ 19 included (80 % of "one down").
2. A new `Faults.hangMethods: string[]` on endpoint 0 with `["eth_sendRawTransaction"]` (D-2), and a second run with `["eth_getTransactionReceipt", "eth_getTransactionByHash"]` (D-1). Target: throughput within 10 % of baseline.
3. A new `Faults.errorMethods: Record<string, number>` that answers `{eth_simulateV1: -32601}` on **all** endpoints (D-3). Targets: zero `rpc endpoint benched` lines, follower lag ≤ baseline, one clear P9 alert.
4. A new `Faults.lagBlocks: number` on endpoint 0, with endpoint 0 configured with the widest `logsMaxRange` (D-4). It rewrites `eth_blockNumber` and clamps `eth_getLogs` and `eth_getBlockByNumber`. Target: zero missed dirty marks against the anvil event log.
5. A new `Faults.staleFork` on endpoint 0 that keeps serving pre-reorg receipts and blocks for 60 s after `reorg-plain-depth5` (D-5, H1). Target: zero wedged lanes and zero `stuck` warns.
6. A start-up `errorMethods` of `{eth_getLogs: 429}` for the first 30 s, then heal (D-6). Target: follower healthy within 90 s of the heal, with no restart.
7. A new `Faults.forwardThenError: -32603` for `eth_sendRawTransaction` (D-8). Target: zero `dropped` rows whose hash has a receipt, and zero second-sender halts.
8. `scale-n50 --endpoints 2` vs `--endpoints 1` (D-7). Target: crank CPU within 10 %.
