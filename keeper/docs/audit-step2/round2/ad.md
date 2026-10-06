# Keeper audit step 2, round 2: surfaces (a) sender/journal and (d) RPC pool

Reviewer: fresh, skeptical second round. Branch `codex/argus-gk5`, worktree `argus-portal9/keeper`, 2026-10-06.
Nothing under src/, scripts/, migrations/, soak/ or deploy/ was edited. No git writes, no network beyond loopback, KEEPER_SEND untouched.

## What was run

- Default: `node --test test/audit/a-sender.test.ts test/audit/d-rpc.test.ts` gives 13 tests, 13 skipped, 0 fail, 0 pass (checked again after the edits below).
- `AUDIT_RUN=1`: all 13 fail. Each fails on the assertion and message round 1 quoted:
  - A-1: `chain nonce 0, lane pending 1,1,1,1`
  - A-2: `state dropped, out 0, note refused by 2 endpoint(s): -32000,-32000`
  - A-3: `false second-sender halt`
  - A-4: `journaled as replaced (foreign)`
  - A-5: `not a quantity: null`
  - D-1: 11 hangs, 55 s of 59 s
  - D-2: 1505 ms
  - D-3: `['benched','benched']`
  - D-4: 0 logs
  - D-5: receipt accepted
  - D-6: neither healed nor wired
  - D-7: 0.037 → 0.589 ms
  - D-8: `refused`

  None of these is a harness artifact. The open question in each case is how *realistic the fault* is, and that is where the severities change.
- `npx tsc -p tsconfig.json --noEmit` exits 0 after the edits.
- Scratch experiments (scratchpad/round2/, not in the repo):
  - `d3-steady.ts` and `d3-startup.ts`: D-3 under the soak's real call mix.
  - `d7.ts`: D-7, timing `Health.view` directly.

## Verdict table

| ID | R1 sev | Verdict | Final sev | One-line evidence |
|---|---|---|---|---|
| A-1 (= soak H1) | H | CONFIRMED-DOWNGRADED; D-5 merged in | **M** on Arc (H on any chain with reorgs) | The mechanism is exact (`journal:232-247` terminal, no `latest < nonce` branch at `sender:445-460`, no operator path at `:373`). On Arc's single-slot BFT finality a lagging backend cannot produce it. Only a faulty or divergent endpoint can, so the impact is permanent but the likelihood is very low |
| A-2 | M ("edging H") | CONFIRMED; D-8 merged in | **M** (not edging H) | `pool.ts:578` counts any coded rpc-error as refused, so geth/reth `already known` (-32000) becomes refused. `#visible` swallows errors (`sender:326-332`), which leads to `markDropped`, a re-plan and a duplicate (demonstrated). Gated by: the tx is still unmined at the next resolve (step 1 checks receipts first; Arc blocks are ~0.5 s and restart is ≥60 s) AND every endpoint hides it |
| A-3 | M | CONFIRMED-DOWNGRADED; D-13 merged in | **L** | A backend that is behind under-reports only nonces consumed *within its lag window*. Key history from hours or days ago is reported correctly by any normally-lagging backend, so the trigger needs recent untracked sends (which really are a second sender) or a backend hours behind. The halt is fail-safe |
| A-4 | M | CONFIRMED | **M** (likelihood low) | Verified: the foreign verdict comes from `latest` vs `requireAll` nulls, and `markForeign` is terminal and never re-read. Correction: the "top-up re-plan → double" sub-claim is mostly false, because the re-plan reads fresh balances that already include the canonical tx. What remains is a false critical halt plus permanent misaccounting |
| A-5 | M | CONFIRMED | **M** | Verified: `hexNum(null)` throws past `#reconcile`, which catches only `AllEndpointsFailed`, and then `crank.ts:127` `Promise.all(lanes.map(tick))` rejects before `p6?.dispatch`, so P6 stops on every lane. The trigger is one misbehaving endpoint (no fork needed), and the pool's own design treats endpoints as untrusted |
| A-6 | L | CONFIRMED, overlaps E-2 | L | The sign→broadcast window is milliseconds; merge the fix with E-2 (one fix covers both) |
| A-7 | L | CONFIRMED | L | — |
| D-1 | M | CONFIRMED | M | `pool.ts:540` sorts by priority only, serial walk, no health ordering. This is the main M3 mechanism. The repro uses soak chaos 5b's exact fault mix |
| D-2 | M | CONFIRMED | M | `Promise.all` at `pool.ts:568`. Measured 1505 ms vs a 1500 ms timeout on real loopback servers |
| D-3 | **H** | CONFIRMED-DOWNGRADED | **M** | The "every endpoint benched, permanent pool-wide outage" claim holds only on a cold pool. Under the soak mix (1 `eth_simulateV1` per ~130 calls), and even at 1:1, the priority endpoint stayed active and **no read ever waited on a bench**. What is real: one 60 s stall at cold start, the secondary endpoint repeatedly benched (failover lost), 3.5 s of backoff per failing call, and data-less reverts misreported as `rpc-unavailable` |
| D-4 | M | CONFIRMED | M | Verified: no per-endpoint head, and getLogs prefers the widest range. Clamping above head is plausible (reth-style); geth versions differ (some error instead). The loss is delay until the backstop, not lost work |
| D-5 | M | MERGED-INTO A-1 | — | Same root as H1, and needs the same divergent view. The test is kept, with its skip reason relabelled |
| D-6 | M | CONFIRMED | M | `grep reprobeIncomplete src scripts` finds only the definition (`pool.ts:742`). The trigger (429 on every getLogs rung) was measured on rpc.mainnet.arc.io on 2026-10-05 |
| D-7 | M | CONFIRMED | M | Numbers reproduced independently: `Health.view` ×2 + record = **4.28 ms at 62.4k samples** (1.15 ms at 20k, 0.29 ms at 6.2k). The 0.9 core-s/s figure is an upper bound (the call rate self-limits); the real effect is +4 ms serial latency per call, which worsens M2. With 5 endpoints the comparator runs more often, so it is worse, not better |
| D-8 | M | MERGED-INTO A-2 | — | Same chain (coded error → refused → swallowed visibility → `markDropped`). D-8's "no double execution" is **wrong**: the dropped action is re-planned at another nonce/lane, which is A-2's demonstrated duplicate. Its "second-sender halt" holds only if the nonce is reused before the original mines (`maxNonce` counts dropped rows, so afterwards there is no halt) |
| D-9 | L | CONFIRMED | L | EIP-155 protects sends; reads only |
| D-10 | L | CONFIRMED | L | `safeUrl` labels are safe; residual risk is vendor echo only |
| D-11 | L | CONFIRMED | L | — |
| D-12 | L | CONFIRMED | L | It contributes to M3 latency, not safety |
| D-13 | L | MERGED-INTO A-3 | — | Same false-halt family, same fix (remember the pre-sign read / max across endpoints) |
| D-14 | L | CONFIRMED | L | — |

Net: **0 High** on Arc as deployed. 10 Medium: A-1/H1 (with D-5), A-2 (with D-8), A-4, A-5, D-1, D-2, D-3, D-4, D-6, D-7. Lows: A-3 (with D-13), A-6, A-7, D-9..D-12, D-14.

## Notes on changed findings

### A-1 / H1 / D-5: why M on Arc, and what the trigger actually is
- The mechanism is confirmed line by line:
  - the first non-null receipt is final (`sender:436-441`);
  - `included` is terminal (`journal:232-247`);
  - there is no `latest < nonce` branch (`sender:445-460`);
  - `stuck()` is a warn with a rebroadcast once per `dropMs`;
  - `#operatorResume` refuses unless `second-sender` is firing (`sender:372-373`), so there is no operator path.
- **A lagging backend cannot trigger it.** Lag gives a stale `latest`: after a real inclusion at N, a stale `latest = N` makes `nextNonce` skip the included N and sign N+1, which canonical nodes accept. Lag can only give a `null` receipt, never a receipt for a block that is not canonical.
- **A load balancer does not change this either.** Every backend that is behind still serves canonical history.
- `docs/ARC_FINALITY_2026-10-06.md` measured `finalized == latest` with no hash disagreement across 42 heights on 4 endpoints. Under single-slot BFT a non-upgraded or partitioned node halts; it does not fork.
- What remains is an endpoint that is faulty or not on the canonical chain: a provider bug, a cache serving fabricated receipts, or a config error such as a local fork with chain id 5042 set as a send endpoint.
- So: impact high (permanent wedge, stranded targets, warn-only alert, no operator path), likelihood very low, and the overall rating is **M**.
- It is **H** for any deployment on a chain with real reorgs. The soak is anvil, which is why it rated H.
- The missing operator path for a gap-wedged lane is a defect at any likelihood. Fix it with H1.
- D-5's test models exactly the divergent view (A has a receipt in block N with hash d0, B has e1 at N). That is a valid repro of the merged finding. Step 3 may retarget it at the Lane, because the fix below lives there.

### A-2 / D-8: confirmed, but gated more tightly than round 1 says
- `already known` and `nonce too low` both arrive as JSON-RPC -32000 from geth and reth.
- `pool.ts:576-579` maps any `rpc-error` with a code to `refused`, so round 1's claim is correct.
- Round 1 under-weighted one gate: `#resolveNonce` checks receipts (step 1) **before** the `broadcasts === 0` rebroadcast (step 3).
  - After a crash, the restart waits ≥ the 60 s lease TTL (soak M1).
  - On Arc (~0.5 s blocks), a fairly priced tx is mined long before that, so it resolves `included` and the bad path is never reached.
- So the trigger needs all three of:
  1. a crash or throw inside the few-statement window between `pool.broadcast` and `recordBroadcast`;
  2. the tx still unmined at the next resolve (underpriced or congested);
  3. every endpoint failing to show it: no txpool view, or every endpoint in a 429 backoff, which makes `findFirst` throw and `#visible` return false.
- The impact (duplicate execution, demonstrated by `exec-double`) is the class this keeper's rules set at must-be-0. That is why it stays M despite the low likelihood. "Edging High" is not supported.
- D-8's -32603 path has the same gates 2 and 3. Right after a first broadcast the forwarded tx is in canonical mempools, so `#visible` finds it unless visibility fails.

### A-3 / D-13: downgraded to L
- The A-3 repro is correct, but its staging is the giveaway. The 3 foreign nonces are consumed at block 1 and A lags exactly 1 block. The stale read differs from the truth only for nonces consumed *inside the lag window*.
- Round 1's headline case ("fresh deploy, 12 keys with history, one lagging LB") needs the backend to lag by more than the age of each key's last send.
- Hub top-ups do not consume the recipient's nonce.
- Other routes: the post-operator-resume path, and the A-2 follow-on (a dropped row that really mined). The A-2 follow-on is fail-safe and secondary to A-2.
- The outcome is always fail-safe: a critical halt, no duplicate, no loss.

### A-4: kept at M, one sub-claim struck
- The re-plan after a false `foreign` reads chain state. The tx *is* canonical, so cranks see the work done, and GasManager's fresh balance includes the top-up.
- The "a top-up re-plan relies only on fresh balances → double" sub-claim therefore does not hold unless the balance read is *also* lagging.
- What remains is still M: a false **critical** halt that needs an operator, plus a permanent `replaced('foreign')` for our own inclusion. Its proof is never verified, and the `reverted`/`silent-noop` alerts can never fire for it.
- Trigger realism: provider receipt indexes can lag state reads (a known phenomenon). Here the lag must exceed `foreignGraceMs` (10 s, about 20 Arc blocks) on every non-rate-limited endpoint. That makes it low likelihood, not contrived.

### D-3: downgraded to M (measured)
- `shouldBench` uses the **overall** 5-minute rate across all methods (`health.ts:68-71`).
- The D-3 repro starts from a cold pool, where the only samples are the probe's. There, one failing call (4 rounds = 4 failures per endpoint) outweighs them.
- `d3-steady.ts` adds warm-up traffic, then runs 300 failing `eth_simulateV1` calls interleaved with the soak's ratio (≈1:130, `REPORT §2.2`: simulateV1 2,415 of 318,634/h). Pattern: `request()` → priority endpoint, plus one null-receipt `findFirst` per cycle.

  | Mix | Endpoint A (priority) | Endpoint B (secondary) | Reads that waited on a bench |
  |---|---|---|---|
  | warm, 1:130 | always active | benched | 0 (max wait 40 ms) |
  | warm, 1:10 | always active | oscillates benched/active | 0 |
  | warm, 1:1 | the two flip, never both benched | the two flip | 0 |
  | cold, 1:130 | — | — | the first read after the first failing sim waited **60 020 ms**, then B was permanently benched and A stayed active |

  Why B goes: it sees only findFirst walks and failovers, so the 4 failures per sim dominate its window.
- So the real impact is:
  - a one-off 60 s pool stall at start, and again only if both are re-benched after a fresh `health.reset()`;
  - the secondary endpoint is repeatedly benched, so the failover redundancy D-1/M3 rely on is lost;
  - each failing call costs ~3.5 s of in-pool backoff sleeps;
  - a data-less revert surfaces as `rpc-unavailable`.
- Trigger realism:
  - `eth_simulateV1` support on the Arc endpoints is **unmeasured**: GK-13_REPORT row "eth_simulateV1 availability … pending"; GK-2 notes it is "less widely served".
  - rpc.arc-scan.org fronts a gateway (`arcscan-rpc-gateway/1`), so -32601 is plausible there.
  - The geth data-less revert (-32000 with no data) is real for geth. The Arc execution client and the gateway's revert shape are not measured in the repo, so its likelihood is unknown.
- The fixes round 1 proposed are right: don't count a well-formed JSON-RPC error answer toward the bench, and add a probe capability for `eth_simulateV1`.
- The D-3 test is still a valid repro of the corrected finding (cold-start bench) and is unchanged.

### D-7: the numbers are honest
- `d7.ts` times `Health.view` directly (two views plus one record, eth_call at 78 % of samples): 0.286 ms at 6,240 samples, 1.153 ms at 20,000, **4.278 ms at 62,400**.
- That matches round 1's 4.56 ms within noise, and the growth is linear.
- Caveat: "95 % of a core" assumes the 208 calls/s rate survives the added cost. In practice the serial paths slow down instead, so it shows up as M2-style throughput loss rather than CPU saturation.

## Lows spot-check
- None is misrated upward. D-12 (inline re-admission, concurrent `health.reset()`) and D-14 (non-configurable 60 s deadline) are latency contributors to M3/D-1 and belong in the same fix batch, but neither is a safety issue on its own.
- A-6 should be fixed with E-2: one fix applies `journalWorkQuarantined` plus preflight before any first broadcast of a row with `broadcasts = 0`.
- No Low is false. D-10's residual risk (a vendor echoing the key in an error body) is theoretical but cheap to close.

## Test edits made (test/audit/d-rpc.test.ts only)
- D-5 skip reason → `'AUDIT D-5: merged into A-1 (H1) in round 2; repro, un-skip in step 3 or retarget at the Lane'`.
- D-8 skip reason → `'AUDIT D-8: merged into A-2 in round 2; repro, un-skip in step 3'`.
- The skip pattern `{ skip: RUN ? false : 'AUDIT X-n: ...' }` and `const RUN = process.env.AUDIT_RUN === '1';` are kept.
- No test was deleted: no finding was dropped outright. All dispositions are merges or severity changes, and every repro fails for its stated mechanism.
- No test body was changed.

## Proposed fix for the merged H1 root cause (A-1 + D-5): design only

Goal: a row whose receipt does not hold up is re-opened and resolved **at its own nonce**. A lagging or load-balanced backend must never re-open a row that really is included. No path may re-sign the work at a different nonce.

1. **Provisional inclusion (Lane, journal).**
   - On the first receipt, record `block`, `block_hash` and the serving endpoint label, and mark the row `included` with `settled = 0`.
   - The row becomes `settled = 1` when **either**:
     - (a) `latest > nonce` is read from an endpoint *other than* the receipt's (or from the same endpoint on a later tick, after another endpoint's head ≥ block); or
     - (b) `eth_getBlockByNumber(block).hash == block_hash` on a second endpoint whose head ≥ block.
   - On Arc (`finalized == latest`) this settles within one tick.
   - `actionOutcome` reports `pending` for an unsettled row. Planners and GasManager therefore never re-plan the work while it is provisional, so nothing duplicates during the window. Verification and alerts may run provisionally.
2. **Gap detection with lag immunity.**
   - In `#reconcile`, before resolving pending nonces: if some `included` row at nonce n has `latest ≤ n`, start a gap clock (`gap_seen_at`). Then re-open only when **all** of these hold:
     - the gap persists for G (default 30 s, ≫ observed lag; configurable);
     - **every** configured, non-disabled endpoint answered. A rate-limited or benched endpoint makes the negative *incomplete* and defers. This also fixes A-4's `requireAll` hole;
     - only endpoints with `eth_blockNumber ≥ row.block` count. An endpoint that is behind abstains, so lag can never vote for re-opening;
     - each counted endpoint reports `latest ≤ n` and either no receipt for `row.hash` or a different hash at `row.block`.
   - When any counted endpoint returns a receipt whose block hash matches its own header, keep the row included and clear the clock.
3. **Re-open at the same nonce.**
   - Transition `included → pending` in one journal transaction: keep the same id, raw and hash; clear `block`/`verdict`; append a note; increment a `reopened` counter.
   - The existing `#resolveNonce` then handles it unchanged:
     - rebroadcast the same raw (same hash);
     - or a fee-bumped replacement that re-simulates and becomes a cancel if the work is done or quarantined.
   - Every action stays bound to nonce n, so **at most one transaction can ever land there**, and the work cannot be executed twice.
   - Pending rows at n+1.. are resolved after n (ascending order already holds) and mine once n lands.
4. **A false re-open is harmless by construction.** If the row was in fact canonical:
   - the rebroadcast is refused (`nonce too low`/`already known`);
   - a replacement is refused;
   - the receipt re-resolves the row to `included` on the next tick.
   - This requires the A-2 fix: a refused first broadcast of a re-opened row must not be `dropped`. Re-opened rows have `broadcasts > 0`, so `neverOut` can never apply. Assert this in the journal.
5. **Alerting and operator path.**
   - Raise `nonce-gap:<chain>:<wallet>` as **critical** when `latest < min(pending nonce)` for > 2 × `dropMs`, and when a row is re-opened. Keep `stuck` (warn) for fee-stuck only.
   - Add an operator `lane_reopen_requests(wallet, nonce, ack_latest)`, applied under the same lease and nonce checks as `#operatorResume`, but keyed on `nonce-gap` rather than `second-sender`. That gives a non-DB-edit escape hatch for a case the automatic path defers on.
6. **Pool support (D-5 side, optional).** `findFirst` returns `{ result, endpoint, head? }` so the Lane can apply rules 1(b) and 2 without extra calls. Keep `findFirst` raw: corroboration belongs in the Lane, which knows the nonce.
7. **Verification.**
   - Un-skip A-1 (the gap is filled; the lane is not wedged).
   - Retarget D-5 at the Lane: a divergent receipt stays provisional and does not settle.
   - New unit tests:
     - a lagging endpoint (head < block, `latest` stale) never re-opens a settled row;
     - a false re-open resolves back to `included` with 0 extra executions.
   - Soak: run `reorg-plain-depth5` plus the round-1 "staleFork" proxy fault. Targets:
     - 0 lanes with `latest < journal next nonce` for > 2 × `dropMs`;
     - `exec-double` = 0;
     - 0 `nonce-gap` alerts in the no-fault baseline.
