# GK-2 report: sender pool + transaction journal

| | |
|---|---|
| **Run** | GK-2 (GK-0 plan §5). Anvil (no fork) and a simulated chain only; anvil's default keys only; no forge; nothing outside `keeper/`. |
| **Branch** | `gk/2-sender`, stacked on `gk/1-scaffold` @ `039a190d`. Worktree `argus-gk`. Committed, not pushed, no PR. |
| **Date** | 2026-10-05. Probe taken 21:30:21–21:30:31 UTC. |
| **Runtime** | Node 24.21.0 (`/opt/homebrew/opt/node@24`, installed this run). Foundry 1.7.1 (`anvil`, `cast`). |

## 1. Result

- **129 / 129 tests green** on Node 24.21.0, and also on Node 26.10.0. `tsc` is clean in strict mode.
- **A6 in miniature: green.** 10,000 work items, 10,352 signed transactions, 3 lanes, every fault class on at once (including 48 foreign transactions on our keys and 32 restarts). Every invariant holds: no row left pending, no nonce used twice, no gap, **zero double executions**, and every fault class fired (§6).
- **16 mutations, all caught** (§7). The first pass left 3 alive; each one exposed a missing test, and the tests were added.
- **The one authorized probe** confirmed the GK-1 429 fix: `rpc.mainnet.arc.io` measured a **10,000-block getLogs range**. It also found a new unknown, `-32012` on topic0 lists (§2.2).
- **Five defects of my own** were found and fixed during the run (§8). One of them is a gap in the second-sender guard.

## 2. GK-1 answers from M, applied

### 2.1 Node 24 LTS

| | Measured |
|---|---|
| `engines` | `>=24.11.0 <25` (was `>=22.18.0 <23`). README updated. |
| GK-1 suite on 24.21.0 | 73 / 73, before any GK-2 change |
| `node:sqlite` warning | **None on 24.21.0.** Node 22.23.3 still prints `ExperimentalWarning: SQLite is an experimental feature`. |
| Type stripping warning | None on 24.21.0 |
| `@types/node` | 22.20.5 → 24.19.1 |

🔴 **Side effect on this Mac, caused by me and repaired.** `brew install node@24` upgraded the shared `simdjson` (4.6 → 5.0.2) and auto-cleanup deleted the old library. That left **both `node` 26.0.0 and `node@22` 22.23.2 unable to start** (`dyld: Library not loaded: libsimdjson.33.dylib`).
- Repair: `brew upgrade node node@22`, with cleanup off. **`node` is now 26.10.0 and `node@22` is now 22.23.3**, both working.
- That upgrade also moved these formulae: abseil, fmt 12.2.0, ada-url 4.0.0, libffi, llhttp, merve, simdutf. node@24's own install had already moved hdrhistogram_c, libnghttp2, ca-certificates, openssl@3 3.6.5, libuv, readline and xz.
- `brew linkage --test` across all formulae afterwards reported no broken or missing libraries.
- **Anything else on this Mac that pins Node 26.0.0 exactly now runs 26.10.0.**

### 2.2 The probe (`docs/probe-2026-10-05b.json`, 6,354 bytes)

Taken once, read-only, with Node 22, 46 requests in total.

| Endpoint | Outcome | logs range | topic0 | history | batch | Notes |
|---|---|---|---|---|---|---|
| `rpc.mainnet.arc.io` | active | **10,000** | **unmeasured** | full | 50 | **No 429 this time.** The 32-topic rung answered `-32012` three times. |
| `rpc.arc-scan.org` | benched | — | — | — | — | HTTP 530 on `eth_chainId` (as in GK-1) |
| `rpc.drpc.mainnet.arc.io` | active | 100 | ≥ 32 | full | 10 | HTTP 400 ×5; batch 50 → HTTP 500 |
| `5042.rpc.thirdweb.com` | active | 1,000 | ≥ 32 | full | 50 | -32005 ×3 |
| `arc.drpc.org` | active | 100 | ≥ 32 | full | 10 | Same as the drpc row |

**The arc.io getLogs cap it measures is 10,000 blocks.** That matches `lib/rpc.mjs`'s `MAX_LOG_SPAN` and the PRD, and it confirms the GK-1 fix: the first rung answered, so the range is no longer recorded as 0. The 429s did not recur, so whether they were per-method or per-IP is still open.

**The new unknown.** `-32012` is not in the range-suspect set, so the topic ladder read it as transient, retried, and stopped as `incomplete`.
- Consequence: `logsMaxTopics` stays 0 for arc.io, so **the pool sends arc.io no getLogs at all**. The 2,000-block USDC read (6,028 logs, 2 windows, 0 splits) ran on thirdweb.
- That is exactly M's rule 4 ("getLogs stays off an endpoint until a probe measures it"), so no override was added.
- The PRD says arc.io takes ≤ 10 topic0. `-32012` is very likely that refusal, but the probe did not record the message text.
- **Fixed for next time:** probe notes now keep the first 100 characters of a JSON-RPC error's text, for a human; nothing branches on it.
- Re-measuring needs one more probe (Question 1).

### 2.3 viem pinned to 2.56.0

The same version as `service/`. One viem in the repo.

### 2.4 getLogs stays off an endpoint until a probe measures it

Unchanged behaviour. The probe above shows it working on arc.io.

### 2.5 CI

No workflow added. **`keeper/HANDOFF.md` started**, with M's nine blanks plus eight from GK-2 (H13–H17 are the Arc behaviours the sender depends on, unmeasured on Arc). It also holds the CI proposal, updated for Node 24 and Foundry, and the forge-lane cost note.

## 3. What was built (all under `keeper/`)

| Path | What |
|---|---|
| `src/core/signer/keystore.ts` | Web3 Secret Storage v3 decryption. scrypt and AES-128-CTR from `node:crypto`; keccak for the MAC from viem. Only scrypt + aes-128-ctr; scrypt n ≤ 2^18, r ≤ 16, p ≤ 4. Derived key and plaintext buffers are zeroed. |
| `src/core/signer/index.ts` | `Signer`: in-process, legacy type 0, value 0. Kill-switch gate before every signature; `eth_chainId` before the first. Renders as its address everywhere. `openKeystore`, `readPasswordFile`. |
| `src/core/signer/env.ts` | Refuses raw keys in the environment, by name or by a bare 32-byte hex value. viem-free, so config runs it at startup. |
| `src/core/gas/index.ts` | `GasPlanner`: simulate from the signer (`eth_call`, then `eth_createAccessList` gasUsed) → × margin → gas ceiling. Price = `eth_gasPrice` × headroom → price ceiling. Then balance ≥ gas × price. |
| `src/core/journal/index.ts` | The `tx_journal` state machine (§4.3) |
| `src/core/sender/index.ts` | `Lane` (one wallet, one serial nonce sequence) and `SenderPool` |
| `src/core/sender/lease.ts` | `WalletLease`: store-backed, heartbeat, TTL takeover |
| `src/core/verify/index.ts` | `verifyReceipt` and the `ActionRegistry` (deny by default) |
| `src/core/alerts/index.ts` | `raiseAlert`: records and dedups into `alerts`. Delivery is GK-5's. |
| `src/core/rpc/pool.ts` | `broadcast()` (the send path), `findFirst()` (receipt "on any endpoint", `requireAll` for negatives), `sendEndpoints()`. `eth_createAccessList` added to the read list. Refused broadcasts are health-neutral. Probe notes now keep JSON-RPC error text. |
| `src/core/config/index.ts` | `KEEPER_KEYSTORES`, `KEEPER_PASSWORD_FILE`, `KEEPER_MAX_GAS`, `KEEPER_MAX_GAS_PRICE_WEI`, `KEEPER_GAS_MARGIN_PCT`, `KEEPER_GAS_PRICE_HEADROOM_PCT`, `KEEPER_TX_DROP_MS`, `KEEPER_LEASE_TTL_MS` (§4.7) |
| `migrations/002.sql` | Rebuilds `tx_journal` with its invariants in the schema; adds `wallet_leases` and `wallet_nonce_floor` |
| `HANDOFF.md`, `README.md`, `config/keeper.env.example` | Docs |
| `test/fakes/chain.ts` | Simulated chain + endpoints with fault injection, seeded PRNG |
| `test/fakes/anvil.ts` | Local anvil per test; the hand-assembled prover contract (no forge); `FaultyWire` |
| `test/fakes/rig.ts` | Builds the full stack over any transport |
| `test/fakes/{signer,lease}-child.ts` | Child processes for the argv and second-process tests |

`tsconfig` `skipLibCheck` is now `true`. viem's `ox` types need the DOM lib; adding DOM globals to a server codebase is worse, and our own `.ts` is still checked in full strict mode.

## 4. Design

### 4.1 Signer (R-SND-5, R-SEC-2)

- **The format was measured, not assumed.** `cast wallet new` on Foundry 1.7.1 writes v3 with scrypt n = 8192, r = 8, p = 1, dklen 32, aes-128-ctr, and **no `address` field**. So the address is derived after decryption. Nothing in the file can be compared against.
- **Dependencies.** The brief preferred `@noble/hashes` + `@noble/ciphers` over ethers. I went one step further: `node:crypto` has scrypt and AES-128-CTR built in, native, with nothing added to the tree. The only primitive it lacks is keccak-256 (Node's `sha3-256` is not keccak), and viem exports that. **No new dependency beyond viem itself.** The noble packages are present only as viem's transitive dependencies.
- **Password.** It comes from a file path or an in-process `Secret`, never a variable (an unknown `KEEPER_PASSWORD` is a config error) and never argv.
  - `src/` imports no `child_process`, which a test asserts.
  - The password is registered with the logger's value scrubber the moment it is read.
- **Raw keys refused** (R-SND-5).
  - Refused by name: `*PRIVATE_KEY*`, `MNEMONIC`, `SEED_PHRASE`, and the legacy keeper's `ARK_KEEPER_KEY` / `FEE_DURABLE_KEY`.
  - Refused by value: any variable whose value is a bare 32-byte hex string.
  - The check runs in `loadConfig`, so the process does not start. Messages name the variable, never the value.
- **Chain.** `eth_chainId` is asserted before the first signature (`service/chain.mjs:31`), on top of the pool's per-endpoint check.
- **Key hygiene.**
  - The key sits in a private field of a viem account.
  - The `Signer` renders as `Signer(0x…)` in JSON, template strings and `util.inspect` (including `showHidden`).
  - The key's hex is registered with the scrubber both with and without `0x`.

### 4.2 Gas on Arc, against `service/` (R-SND-3, R-SND-3b, R-SND-6)

| | `service/chain.mjs` | GK-2 |
|---|---|---|
| Tx type | legacy | legacy (the only type with a sending record on Arc in this repo) |
| Simulation from the signer | `eth_call` | `eth_call`, then `eth_createAccessList` |
| Gas limit | `eth_estimateGas × 1.2` | **simulated `gasUsed` × 120%** (`KEEPER_GAS_MARGIN_PCT`) |
| Gas price | `eth_gasPrice × 1.00` | `eth_gasPrice × 110%` (`KEEPER_GAS_PRICE_HEADROOM_PCT`), capped at the ceiling |
| Ceilings | `maxGas`, `maxGasPriceWei` required | same, required (`KEEPER_MAX_GAS`, `KEEPER_MAX_GAS_PRICE_WEI`) |
| Market above the price ceiling | signs nothing ("Gas ceiling exceeded") | signs nothing (`gas-price-ceiling`) |
| Balance | ≥ gas × price | ≥ gas × price |

**How Arc prices gas, and what that means for this code:**
- **Gas is native USDC.** `eth_getBalance` reports 18 decimals, so gas × price in wei compares directly with the balance: 1,000,000 gas at 40 gwei = 0.04 USDC (`contracts-ark/ARC_KEEPER_REPORT.md:145`).
- **The base fee was measured pinned at 20 gwei**, at min, p50, p90 and max over 200 blocks; `eth_gasPrice` read 25 gwei; real cranks paid 20–48 gwei. The PRD saw 117 gwei on 09-15. So the price is read live on every send and every replacement, never assumed.
- **Why not `eth_estimateGas`.** It binary-searches the least gas at which the outer call succeeds. In a failure-tolerant Multicall3 batch, that limit makes the last inner call run out of gas under a green receipt: the 721 lost Portal 8 actions. `eth_createAccessList` returns the `gasUsed` of a full execution at the block gas limit.
  - Measured on anvil: `{"accessList":[],"gasUsed":"0x5208"}` for a plain transfer.
  - Executing without the access list can cost up to 100 gas more per cold slot. The 20% margin covers that.
- **The cost of legacy on an EIP-1559 chain.** The whole gas price is paid, headroom included: 2.5 gwei per gas at 25 × 1.10. Type 2 would refund it; it waits for a measurement on Arc (H15).

### 4.3 The journal (R-SND-2, the §8 `tx_journal` table)

One row per **signed** transaction, written **before** the broadcast.

| State | Meaning here | Terminal |
|---|---|---|
| `pending` | Signed; may still be included. `out = 1` is set in the insert itself, before the broadcast. | no |
| `included` | A receipt for this hash. Carries the block, the receipt status and the verdict (§4.6). | yes |
| `replaced` | The nonce was consumed by another transaction: our fee bump or cancel (`replaced_by` = its hash), or one this journal never signed (`'foreign'`). | yes |
| `dropped` | **Never reached a node.** Every endpoint refused the first broadcast with an answer, or there was no send endpoint. The nonce is free and is reused. | yes |

🔴 **Why `dropped` is narrow.** A transaction that may sit in some mempool can land at any time. Writing it off and re-signing its work at another nonce is the double send (the handoff's $20 incident). So once a row may be out, **only its nonce being consumed resolves it**. The PRD's "dropped after `T_DROP`" is implemented as the trigger for the same-raw rebroadcast or the same-nonce replacement; it is not a terminal state.

**The schema enforces the invariants, not just the code:**
- `CHECK (state <> 'dropped' OR out = 0)`;
- one `included` row per (chain, wallet, nonce);
- one `included` row per `action_id`;
- a hash unique among non-dropped rows;
- `included` ⇔ block + receipt status + verdict;
- `replaced` ⇔ `replaced_by`.

**Crash window.** A crash between the insert and the broadcast leaves `out = 1, broadcasts = 0`. On restart that row is broadcast, same raw and same hash, so it can only ever land once (tested on anvil).

### 4.4 Lanes and resolution (R-SND-1, R-SND-2, R-RPC-6)

- **Serial lanes.** A lane holds at most one unresolved nonce, plus same-nonce replacements of it. That removes nonce gaps as a class: nothing is ever stuck behind an earlier nonce, so there is no gap filler to get wrong. Throughput comes from the number of lanes (12 for the crank process).
  - This also makes the PRD's "unknown → never re-sign new work for that wallet until it resolves" automatic.
  - The cost: one transaction in flight per wallet (Question 3).
- **Submit:**
  1. kill switch;
  2. lease;
  3. reconcile;
  4. busy? refuse;
  5. a proving event is declared;
  6. nonces consumed beyond the journal? halt;
  7. nonce = lowest free ≥ the chain's `latest`;
  8. a foreign transaction in the mempool at that nonce? halt;
  9. simulate → gas → price → balance;
  10. sign;
  11. lease re-checked;
  12. **journal**;
  13. broadcast to every send endpoint;
  14. record the result.
- **Broadcast result** (no error text is read):
  - any endpoint accepted, or the hash is visible on any endpoint → `accepted`;
  - every endpoint refused on the first broadcast → `dropped`;
  - otherwise → `unknown`, and the row stays out.
- **Resolution** (`tick`, and before every submit):
  1. **A receipt for any of our hashes at that nonce, on any endpoint** (`findFirst`) → `included`, then verify. Siblings → `replaced`.
  2. **Else the chain's nonce has passed ours** → note it and look again. After `foreignGraceMs`, if **every** endpoint answers "no receipt" (`requireAll`; one lagging endpoint's null decides nothing) → `replaced('foreign')`, **the lane halts**, and a critical `second-sender:*` alert fires.
  3. **Else, `T_DROP` after the last broadcast:**
     - visible in a mempool and fairly priced → wait;
     - not visible → **same-raw rebroadcast**;
     - after `maxRebroadcasts` (2), or when the market price is above ours, or when the row is stale → **same-nonce replacement**: price ≥ max(old × 115% + 1 wei, market × headroom), re-simulated. If the work now reverts, a **0-value self-send cancel** fills the nonce instead.
     - After `maxReplacements` (3), or when a bump would cross the price ceiling → `stuck:*` alert, and rebroadcasts continue.
- **Kill switch off.** Nothing signs and nothing is broadcast: no new work, no rebroadcast, no replacement. Receipts are still read, so the journal still resolves.

### 4.5 Second-sender guard (R-SND-1)

| Layer | Catches |
|---|---|
| `WalletLease` (store-backed, one `BEGIN IMMEDIATE`, heartbeat, TTL 60 s) | A second process on the same key and the same store. A stale lease is taken only after the TTL; the old owner finds out at its next heartbeat and halts. Checked before every signature and every broadcast. |
| Same key configured twice | Config and `SenderPool.open` refuse it |
| A foreign tx consumed **our pending** nonce | Resolution step 2: `replaced('foreign')`, halt, critical alert |
| Foreign txs consumed nonces **while the lane was idle** | At allocation: the chain's nonce is ahead of everything this journal ever signed → halt, critical alert. Added this run (§8, D2). |
| A foreign tx **in the mempool** at our next nonce | `eth_getTransactionCount(pending)` > our nonce → halt before signing |
| The halt survives a restart | A firing `second-sender:*` alert keeps a reopened lane halted. `Lane.resume()` resolves it and records the acknowledged nonces as a floor (§8, D3). |

The lease cannot see across hosts with separate stores. That case is caught on chain by the last four rows (H1, H9).

### 4.6 Per-action event verification (R-SND-3b)

- **Deny by default.** An action kind declares, per target, the event(s) that prove it (`ActionRegistry.declare`). An undeclared kind, an empty declaration or a malformed one cannot be sent, and the sender refuses an action whose `proof` is empty.
- **Each requirement consumes its own log.** Two targets that need the same event need two logs.
- **Verdicts:**
  - `proved`;
  - `partial` (the unproved targets are re-queued);
  - **`no-proof`: included, receipt status 1, and no proving event.** The silent no-op is a distinct outcome and raises `silent-noop:<module>:<kind>`;
  - `reverted` (status 0) raises `reverted:*`;
  - `cancel`, our own nonce filler, which proves nothing by design.
- The proof spec is stored in the row, so verification after a restart needs nothing in memory.

### 4.7 Configuration (all fail closed)

- `KEEPER_KEYSTORES` requires `KEEPER_PASSWORD_FILE`, both gas ceilings (no defaults) and a non-empty `KEEPER_RPC_SEND_URLS`.
- Paths are comma- or newline-separated, because they may contain spaces.
- The same file listed twice is refused.
- Tuning variables without `KEEPER_KEYSTORES` are refused.
- Defaults: margin 120%, headroom 110%, `T_DROP` 30 s, lease TTL 60 s.

## 5. Tests

| File | Tests | Covers |
|---|---|---|
| `test/sender.anvil.test.ts` | 15 | Real anvil (no fork). Proved action with explicit gas; silent no-op; simulated revert; kill switch (also mid-flight); **drop** (same hash rebroadcast); **timeout-after-submit**; **5xx-after-submit**; 5xx-before-submit; fairly priced → wait, stale → bump; **nonce-passed** with a missing receipt; **nonce taken by another tx** (a second signer on the same key) → `replaced('foreign')`; **replacement** under a rising base fee; **two lanes in parallel**; **restart mid-flight** ×2 (crash before the broadcast; crash with a tx in the mempool) |
| `test/journal.test.ts` | 21 | Schema invariants; migration 002 refuses GK-1-era rows; verify verdicts; deny by default; the pool's send path; `findFirst`; gas math and the four refusals; sender config. Simulated-chain-only paths: whole-network refusal → dropped and reused (same bytes); evicted and then refused everywhere → still pending; cancel replacement; idle-time foreign → halt / resume / halt again; halt survives a restart; lost lease; mempool conflict |
| `test/signer.test.ts` | 13 | **A `cast wallet new` keystore decrypts to cast's address**; Secret password; wrong password and tampered ciphertext → MAC refusal without echo; kdf, cipher and parameter bounds; password file; raw env keys refused (name and value; the value never printed); config refuses them; signer rendering; key scrubbing; gate and chain id before the first signature; **child process: the password is absent from `ps` argv, `ps -E` environment and all output**; no `child_process` in `src/` |
| `test/lease.test.ts` | 3 | TTL takeover, heartbeat, `LeaseLost`; per (chain, wallet); **a second process on the same key is refused** |
| `test/property.test.ts` | 1 | §6 (2,000 items in `npm test`; 10,000 in `npm run test:a6`) |
| `test/log.test.ts` | 11 (8 + **3 new**) | GK-2 redaction: file password, keystore errors, the signer key in both forms |
| `test/rpc.test.ts`, `store.test.ts`, `config.test.ts` | 44, 11, 10 | GK-1, unchanged apart from migration counts and the crash writer's new columns |
| **Total** | **129** | ≈ 10 s on Node 24.21.0 |

The anvil tests start one anvil per test on a free port, using `--silent` and Foundry's public default keys. The prover contract is 65 bytes assembled by hand in `test/fakes/anvil.ts`:
- `0x01` → `LOG1`;
- `0x02` → revert;
- anything else → stop, with no event.

## 6. A6 in miniature (`test/property.test.ts`)

3 lanes, 2 endpoints (the second lags one block), and a seeded PRNG. Faults, all on at once:
- **Broadcast faults** (both endpoints, independently): refusals per endpoint; refusals by every node at once; 5xx and timeouts both **before** and **after** the node took the transaction.
- **Read faults:** 5xx on reads.
- **Mempool faults:** eviction; base-fee flips 20 ↔ 60 gwei, which force replacements.
- **Execution faults:** on-chain reverts (1%); silent no-ops (1%).
- **Interference:** work done behind our back (forces simulated reverts and cancels); foreign transactions on our keys; process restarts that rebuild everything from the SQLite file.

Rare events also run on a fixed schedule, so a short run still exercises them. Then the faults stop and the chain drains.

**Invariants asserted:**
1. no row left pending;
2. at most one included row per (wallet, nonce), and it is the chain's hash at that nonce;
3. every nonce the chain consumed for our wallets is accounted for (ours → included; foreign → every row we had there is `replaced('foreign')`);
4. no journal nonce at or above the chain's (no gaps);
5. every dropped row has `out = 0`;
6. **zero double executions**, and every work item done exactly once;
7. **every fault class and every outcome path fired at least once**, with counts printed. n = 0 is a failure, not a pass.

**The acceptance run** (`npm run test:a6`, seed 1, Node 24.21.0):

**Green in 146.5 s.** 10,000 work items; 6,332 steps; **10,352 signed transactions** in the journal: 10,192 submitted, 48 dropped, and 112 same-nonce replacements and cancels.

| Fault injected | Count | | Outcome path | Count |
|---|---|---|---|---|
| read 5xx | 988 | | included, proved | 9,966 |
| refused by one endpoint | 323 | | included, **no-proof** (silent no-op, alert) | 102 |
| 5xx **after** the node took it | 267 | | included, reverted (alert) | 107 |
| timeout **after** the node took it | 294 | | dropped (never reached a node; retried) | 48 |
| 5xx before | 213 | | replaced (cancel, or foreign) | 17 |
| timeout before | 103 | | refused before signing: simulated revert | 34 |
| refused by **every** node | 84 | | lane halts (second sender) → operator resume | 47 |
| mempool eviction | 112 | | refused while halted | 30 |
| base-fee flip (forces replacements) | 119 | | process restarts from the SQLite file | 32 |
| same-nonce replacement accepted by the pool | 106 | | | |
| on-chain revert | 107 | | | |
| silent no-op | 102 | | | |
| work done behind our back | 34 | | | |
| **foreign tx on our keys** | 48 | | | |

**Result: zero double executions (`exec-double` = 0); 10,000 / 10,000 items done exactly once; zero rows pending; zero gaps; every included row is the chain's transaction at its nonce.**

Default `npm test` runs 2,000 items (≈ 10 s). Six seeds (1–6) passed at 2,000.

## 7. Mutation checks

Each mutation was applied, the full suite run, and the file restored. The runner is in my scratchpad, not committed.

| # | Mutation | Red |
|---|---|---|
| M1 | A `pending`/unknown outcome reported as `dropped` (work re-queued while it may land) | 1 |
| M2 | Foreign verdict without the grace period | 2 |
| M3 | `included` does not mark same-nonce siblings `replaced` | 2 |
| M4 | A later all-refused rebroadcast resets `out = 0` (writes off a tx that may be out) | 1 |
| M5 | Replacement without a fee bump | 2 |
| M6 | Kill switch not checked before rebroadcast or replace | 1 |
| M7 | Signer skips the chain-id check | 1 |
| M8 | Raw-key value rule removed | 2 |
| M9 | Lease ignores a live owner | 3 |
| M10 | Green receipt = proved | 4 |
| M11 | No idle-time foreign-nonce check | 2 |
| M12 | `requireAll` ignored (one lagging null decides "foreign") | 1 |
| M13 | Broadcast ignores `KEEPER_RPC_SEND_URLS` | 1 |
| M14 | Gas from `eth_estimateGas` | 9 |
| M15 | Nonce allocator ignores the journal | 2 |
| M16 | Mempool check skipped (rebroadcast or bump by count only) | 1 |

**First pass: M1, M4 and M16 survived.**
- M1: the property run reaches an unknown-and-still-pending action only about 0.6 times per 2,000 items.
- M4 and M16: no test reached the path at all.

Three tests were added (the "pending, never dropped" assertion; "once out, never written off"; "fairly priced → wait"), and all three mutants now go red.

**My own runner defect.** The first full pass reported every mutant "1 red" because `node --test test/` treats a directory as one file and fails it. I caught it from the identical counts and re-ran with the suite's real glob. The table above is the corrected run.

## 8. Defects found in this run's own work, and fixed

| # | Defect | Found by | Fix |
|---|---|---|---|
| D1 | The probe recorded `-32012` with no text, so it cannot be diagnosed | The probe | Probe notes keep JSON-RPC error text (human-only) |
| D2 | **A foreign transaction that consumed a nonce while the lane was idle went unnoticed.** The allocator just used the higher count. 17 foreign txs were injected and only 3 halted a lane. | The property run's counts | Allocation halts when the chain's nonce is ahead of everything the journal signed |
| D3 | D2's fix livelocked. After `resume()` the chain was still ahead, so the lane re-halted on every submit (238k halts on seeds 2 and 3). | The property run (seeds 2, 3) | `resume()` records a persisted per-wallet nonce floor; new foreign use still halts |
| D4 | **A re-send of a dropped action with the same nonce, gas and price is byte-identical** (RFC 6979 legacy signatures). `UNIQUE(hash)` then refused the journal write. | A unit test | Hash unique among non-dropped rows (partial index); `byHash` prefers the live row |
| D5 | The test helper read a deploy receipt before anvil had one | The first anvil run | The helper polls |

## 9. Not done, limits, and what is not measured

| Item | Status |
|---|---|
| Anything measured on an Arc endpoint for **sending** | None, by the brief (anvil and simulated only). H13–H16 in `HANDOFF.md` list what the first `KEEPER_SEND=0` start must confirm: `eth_createAccessList`, the `pending` tag, legacy tx, the bump size. |
| `T_DROP` 30 s, grace 10 s, bump 115%, 2 rebroadcasts, 3 replacements | Chosen, not measured on Arc. Each is one constant or variable. |
| Multicall3 bundles (R-SND-4) | GK-4. The verification framework already handles one proof per target inside a bundle. |
| Operator command for `resume()` | GK-5 (H17). |
| Alert delivery | GK-5. GK-2 records alerts in the store. |
| Cross-host lease | Not possible with per-host stores. The on-chain guard covers it (§4.5). |
| `SenderPool` wired into a process (`keeper-crank`) | GK-5. GK-2 delivers the library and its tests. |

---

## Head, tests, dependencies, probe, questions

**Head.** Code `00403ee4`, with this report committed on top of it, on `gk/2-sender`, stacked on `gk/1-scaffold` @ `039a190d`. Not pushed, no PR.

**Tests.** **129 / 129** on Node 24.21.0 (≈ 10 s) and on Node 26.10.0. A6 acceptance at 10,000 items: green (§6). 16/16 mutations caught. The GK-1 crash test still runs 25 SIGKILLs by default.

| File | Tests |
|---|---|
| `test/rpc.test.ts` | 44 |
| `test/journal.test.ts` | 21 |
| `test/sender.anvil.test.ts` | 15 |
| `test/signer.test.ts` | 13 |
| `test/store.test.ts` | 11 |
| `test/log.test.ts` | 11 |
| `test/config.test.ts` | 10 |
| `test/lease.test.ts` | 3 |
| `test/property.test.ts` | 1 |

**Dependencies** (exact, from `package-lock.json`; 17 packages, 102 MB installed). **Direct:** `viem` and `yaml` (runtime); `typescript` and `@types/node` (dev).

| Package | Version | Kind |
|---|---|---|
| `viem` | 2.56.0 | runtime, direct (new; = `service/`) |
| `yaml` | 2.9.1 | runtime, direct |
| `ox` | 0.14.34 | runtime, via viem |
| `abitype` | 1.2.3 | runtime, via viem |
| `@noble/curves` | 1.9.1 | runtime, via viem |
| `@noble/hashes` | 1.8.0 | runtime, via viem |
| `@noble/ciphers` | 1.3.0 | runtime, via ox (not imported by the keeper) |
| `@scure/bip32` | 1.7.0 | runtime, via viem |
| `@scure/bip39` | 1.6.0 | runtime, via viem |
| `@scure/base` | 1.2.6 | runtime, via @scure |
| `@adraffy/ens-normalize` | 1.11.1 | runtime, via ox |
| `eventemitter3` | 5.0.1 | runtime, via ox |
| `isows` | 1.0.7 | runtime, via viem |
| `ws` | 8.21.0 | runtime, via viem |
| `typescript` | 5.9.3 | dev, direct (the lockfile also lists it as viem's optional peer) |
| `@types/node` | 24.19.1 | dev, direct (was 22.20.5) |
| `undici-types` | 7.24.6 | dev, via @types/node |

Built-ins used: `node:crypto` (scrypt, AES-128-CTR, `timingSafeEqual`), `node:sqlite`, `node:test`, `fetch`. **No ethers, and no direct `@noble/*` import.**

**Probe.** `docs/probe-2026-10-05b.json`.
- `rpc.mainnet.arc.io` getLogs range: **10,000 blocks** (the GK-1 fix is confirmed).
- `rpc.mainnet.arc.io` topic0: unmeasured (`-32012` ×3), so it serves no getLogs (rule 4).
- thirdweb 1,000; drpc ×2 100; arc-scan 530.
- No 429s this time.

**Questions for M:**
1. **arc.io topic0.** Authorize one more read-only probe? It would now record the `-32012` text, and if that is the ≤ 10-topic refusal, add `-32012` to the range-suspect codes so the ladder descends to 10. Otherwise arc.io, the widest-range endpoint, carries no logs.
2. **The brew side effect** (§2.1). `node` is now 26.10.0 and `node@22` is 22.23.3, and shared libraries moved. Linkage is clean. Is anything on this Mac pinned to 26.0.0 that you want re-checked?
3. **Serial lanes.** Is one unresolved nonce per wallet acceptable at 12 crank lanes? It removes nonce gaps as a class. Pipelining is a later change if throughput needs it.
4. **Gas source.** Is `eth_createAccessList` acceptable as the "simulated gas", given the PRD forbids `eth_estimateGas`? If the paid RPC does not serve it, the alternative is `eth_simulateV1`, which is less widely served.
5. **Legacy (type 0)** as in `service/`, until type 2 is measured on Arc? Legacy pays the 10% headroom in full.
6. **Property-test sizing.** `npm test` runs 2,000 items (≈ 10 s) and `test:a6` runs 10,000 (≈ 2–3 min), and the HANDOFF CI proposal runs both. Keep that split, or make 10,000 the default?
