# GK-1 report: Global Keeper scaffold + RPC layer

| | |
|---|---|
| **Run** | GK-1 (GK-0 plan §5). No keys, no sends, no forge. |
| **Branch** | `gk/1-scaffold`, from `origin/arc-chain` @ `bc76ca5d`. Worktree `argus-gk`. Committed, not pushed, no PR. |
| **Code head** | `b5a638cd` (code, tests, probe output). This report is the next commit. |
| **Date** | 2026-10-05. Probe taken 20:29:51–20:30:00 UTC. |
| **Runtime** | Node 22.23.2 (`/opt/homebrew/opt/node@22`). The Mac's default `node` is 26.0.0; the suite also passes on it. |

## 1. Result

- **73 / 73 tests green** on Node 22.23.2, and also on Node 26.0.0. `tsc` is clean in strict mode.
- **Every R-RPC-1…4 case is green**, and so is the per-endpoint chain-id assertion (§4).
- **Probe output recorded** in `docs/probe-2026-10-05.json` (6,294 bytes; summary in §6).
- **The probe found a defect in my own probe.** It was fixed and tested, but not re-probed, because the brief allows one probe. Details in §6.2.
- **12 mutations, all caught** (§7). One guard is redundant on its own; it is caught when its twin is also removed.

## 2. What was built (all under `keeper/`)

| Path | What |
|---|---|
| `package.json`, `package-lock.json`, `tsconfig.json`, `.npmrc` | Node 22 + TypeScript workspace. Exact pins (`save-exact`, `engine-strict`). `engines: >=22.18.0 <23`. |
| `src/core/config/index.ts` | Env + one YAML file per module. All problems are reported together; it fails closed (details below). |
| `src/core/log/index.ts` | JSON-line logger with three independent redaction mechanisms, plus `safeUrl`. |
| `src/core/store/index.ts` | `node:sqlite` store with WAL, `synchronous=FULL` and `quick_check` on open. Migrations are hashed and contiguous, and a four-method `Db` adapter wraps the driver. |
| `migrations/001.sql` | The GK-PRD §8 tables (`launches`, `cursors`, `holders`, `dirty`, `targets`, `tx_journal`, `prices`, `heartbeats`, `alerts`), all `STRICT` and with CHECK constraints. |
| `src/core/rpc/{errors,transport,health,pool}.ts` | The endpoint pool (§4). |
| `scripts/probe.ts` | The read-only mainnet probe. |
| `test/fakes/arc.ts` | A synthetic chain with fake endpoints that replay the measured refusals, plus a fake clock. |
| `test/{rpc,store,config,log}.test.ts`, `test/fakes/store-writer.ts` | `node:test` suites; the store writer is the child process for the crash test. |
| `config/keeper.env.example`, `config/modules/p6p7.yaml.example` | Examples. A test loads both. |

**How config fails closed:**
- An unknown `KEEPER_*` variable is an error.
- An unknown YAML key is an error.
- `KEEPER_SEND` is off when absent.
- A module sends only if `KEEPER_SEND=1`, `mode: CRANK` and `send: true` are all set (`maySend`).
- A secret-shaped YAML key at any depth stops the process (R-SEC-2), and its value is never echoed.
- Endpoints must be `https`; `http` is accepted only for localhost.
- An API key in an endpoint path never appears in an error.

**Stack decisions:**
- **No build step.** Node ≥ 22.18 strips TypeScript types natively. `erasableSyntaxOnly` keeps the source strippable, and `tsc --noEmit` typechecks it. The same files run in tests, scripts and production.
- **TypeScript 5.9.3, not 7.0.2.** 7.x is the new Go compiler. It is a dev-only typecheck, but I chose the long-proven line for an audited repo. A one-line bump later if Potato prefers it.
- **No viem in GK-1.** Nothing signs or ABI-encodes yet, so the RPC layer is plain `fetch` + JSON-RPC. GK-2 adds viem for the keystore signer, pinned to the same version as `service/` (`viem 2.56.0`) unless Potato wants the current `2.57.3`.
- **No vitest.** `node:test` covered every need: describe/test, timeouts, name filters and child processes.

## 3. SQLite: `node:sqlite` vs `better-sqlite3` (measured)

Both were measured on this Mac under Node 22.23.2. The benchmark was a child process committing 10-row transactions in a loop under WAL, SIGKILLed at a random moment 80–280 ms after spawn. After each kill the database was reopened and checked:
- `integrity_check`;
- no partial transaction (every batch has exactly 10 rows);
- no acknowledged commit lost;
- nothing moved backwards.

| | `node:sqlite` (built in) | `better-sqlite3` 13.0.3 |
|---|---|---|
| SQLite version | 3.53.4 | 3.53.4 |
| SIGKILLs / bad reopens (bench, `synchronous=NORMAL`) | 200 / **0** | 200 / **0** |
| SIGKILLs / bad reopens (the committed test, `synchronous=FULL`, real `Store`) | 200 / **0** (80.8 s); 25 in the default suite | not run |
| Install | nothing | 27 MB: 8 prebuilt native binaries (darwin, linux, linuxmusl, win32 × x64/arm64), plus node-addon-api |
| Node 22 status | ExperimentalWarning on first use (stability 1.1) | stable |
| Node 26 status | No warning (checked: `require('node:sqlite')` prints nothing) | n/a |
| API | Sync. No `.transaction()` helper (the store has its own `tx()`). Rows have a null prototype. | Sync, mature |

**Pick: `node:sqlite`.**
- Crash safety measured identical: it is the same SQLite library underneath.
- It removes the only native dependency, and with it 27 MB of prebuilt binaries from an audited package.
- It is the library the GK-0 plan preferred "if GK-1 measures it stable enough".

**Accepted risks:**
- The ExperimentalWarning on Node 22.
- Possible API drift between Node lines.

**Mitigations:**
- Every driver call goes through the four-method `Db` interface in `store/index.ts`, so switching to `better-sqlite3` is one class.
- The same suite passes on Node 26, where the module no longer warns.

## 4. RPC layer: requirements, code and tests

| Requirement | Implementation (`src/core/rpc/`) | Tests (`test/rpc.test.ts`) |
|---|---|---|
| **R-RPC-1** capability tags | `Capabilities {logsMaxRange, logsMaxTopics, historyDepth, batchMax, canSend}`, measured by `start()`. Probe ladders: range 10k → 1, topic0 list 32 → 1, history (block 1, then 1k / 100k / 1M back), batch 50 → 1. Config can only lower a cap (`KEEPER_RPC_CAPS`, keyed by host). `canSend` is configured, because it cannot be measured without sending. | Probe per model; config lowers but never raises; dRPC never first for logs; routing by range, history depth and topic0 cap; 429 and 530 during the probe (the live cases) |
| **Startup probe** | `start()` probes every endpoint in parallel. It throws if no endpoint is active on the chain (fail closed). Each `ProbeRecord` carries `measuredAt`, `incomplete` and `notes`. `reprobeIncomplete()` re-measures endpoints that were left unmeasured. | As above |
| **R-RPC-2** health | `health.ts`: rolling 5-min success rate and p95, per endpoint and per method. Below 50% over ≥ 4 samples, the endpoint is benched for 60 s. Re-admission requires `eth_chainId` again. An endpoint under 80% on a method loses preference for that method. A range refusal is neutral (it is our window, not their health). | Bench at 50% / re-probe / re-admit at exactly 60 s; min samples; window ageing and p95; demotion |
| **R-RPC-3** error classes | `errors.ts`, classified **by status and code only, never message text** (lifted from legacy `lib/rpc.mjs`). The answer (`ExecutionRevert`) is code 3 or hex revert data, and is never retried. Everything else is an `EndpointFailure` that fails over. 429 and -32005 back the endpoint off 1–2 s. | One test per class: 530, 429, -32005, timeout, network, HTML 200, garbage, empty batch, short batch. Plus: revert thrown once with no failover; revert per batch item; -32005 on `eth_call` is never a revert; backoff window; lone endpoint waits; all-fail lists every attempt |
| **R-RPC-4** getLogs windowing | Windows are capped at min(measured range, learned range, 10k). A range-suspect refusal (HTTP 4xx, -32005, -32614, -32602, -32600) on a window wider than one block halves it. The halved size is remembered for 10 min, then the measured cap returns. A one-block refusal fails over. Logs outside the window are a bad body. Results are de-duplicated by (blockHash, txHash, logIndex) and sorted. A partial range is never returned. | thirdweb 25k / 1k; drpc 2.5k / 100; thirdweb -32005 halving 1000 → 500 → 250; drpc HTTP 400 halving 100 → 50 → 25; TTL expiry; one-block failover; thirdweb handoff; no partial range; mixed-fault pool exact; liar endpoint; duplicates |
| **eth_chainId per endpoint (5042)** | Asserted at the probe and on every re-admission. A mismatch **disables** the endpoint for the process; it is never benched and retried. | Wrong chain disabled at start and never used; all wrong means start throws; a chain change while benched means disabled on re-admission |
| **Read-only** | `READ_METHODS` allowlist. `eth_sendRawTransaction` is refused before a byte leaves. GK-2 widens it in review. | Send refused, zero transport calls |

**The ambiguity worth knowing.** thirdweb refuses a too-wide range with **-32005**, the same code it uses for rate limiting. The pool does not read the message to tell them apart (that rule came from a real outage). So a -32005 on a multi-block getLogs both halves the window and backs the endpoint off for 1–2 s, and another endpoint takes the half. If it really was a rate limit, the cost is narrower windows for 10 minutes. The learned TTL bounds that.

**The fakes replay these measured refusals** (`test/fakes/arc.ts` header cites each source):
- thirdweb: HTTP 200 with -32005 above 1,000 blocks.
- drpc free: HTTP 400 "ranges over 10000…" above 100 blocks. The JSON-RPC code inside that 400 was never recorded, so the fake's code is a placeholder; the pool reads the status only.
- arc.io: -32614 above 10k.
- Cloudflare 530 HTML, 429, an empty batch, and a wrong chain id.

## 5. Store

- **Migrations.** Each file is applied in its own `BEGIN IMMEDIATE` transaction and recorded in `schema_migrations` with its SHA-256. On open, the store refuses:
  - an applied file that changed;
  - an applied version whose file is gone (a database newer than the code);
  - a numbering gap.
- **A failed migration** rolls back and leaves no partial schema.
- **Cursors only move forward.**
- **Crash/reopen test:** a child process journals 10 rows and moves a cursor in one transaction, prints only after commit, and is SIGKILLed. After every kill the test checks that:
  - integrity is ok;
  - no transaction is partial;
  - the cursor equals the journal maximum;
  - the cursor is ≥ the last acknowledged commit;
  - nothing went backwards;
  - every child died by signal.

  25 kills run by default (≈ 4 s). `GK_CRASH_KILLS=200` passed in 80.8 s.

## 6. Mainnet probe (read-only, run once)

`node scripts/probe.ts > docs/probe-2026-10-05.json`, at 2026-10-05 20:29:51Z.
- Endpoints: the three named in the brief, plus thirdweb and `arc.drpc.org`. GK-0 plan §2.4 says to add those two, and they are the sources of the measured refusals.
- Totals: 49 requests, all read methods.

### 6.1 Measured

| Endpoint | Outcome | Head | logs range | topic0 | history | batch | Notes |
|---|---|---|---|---|---|---|---|
| `rpc.mainnet.arc.io` | active | 24,446,765 | **0 (mis-measured, §6.2)** | — | — | 50 | 8 × HTTP 429, one per getLogs rung; chainId, blockNumber and batch answered |
| `rpc.arc-scan.org` | benched | — | — | — | — | — | **HTTP 530 on the first call** (eth_chainId) |
| `rpc.drpc.mainnet.arc.io` | active | 24,446,766 | 100 | ≥ 32 | full | 10 | 5 × HTTP 400 (10k, 5k, 2k, 1k, 500); batch 50 → HTTP 500 |
| `5042.rpc.thirdweb.com` | active | 24,446,766 | 1,000 | ≥ 32 | full | 50 | 3 × -32005 (10k, 5k, 2k) |
| `arc.drpc.org` | active | 24,446,766 | 100 | ≥ 32 | full | 10 | Same as the drpc row above: probably the same backend |

Windowed read on real data:
- Query: native USDC `Transfer` over blocks 24,444,758–24,446,757 (2,000 blocks).
- Result: **4,239 logs** in 2 windows of 1,000 on thirdweb, 0 splits, 0 failovers, 7.2 s.
- Not independently cross-checked (no `cast logs` in this run), so the count is the pool's, unverified.

**Against GK-PRD R-RPC-1's table:**
- thirdweb 1,000 and drpc 100 confirm the eventscan measurements.
- drpc's batch limit measured 10; the PRD says 3–10.
- arc-scan's intermittent 530 is still present.
- arc.io's 10k / ≤ 10 topic0 could not be re-measured today (§6.2).
- "≥ 32" topic0 means the top rung passed; the true limit is above 32 and was not searched.

### 6.2 Defect the probe exposed, and its fix

**What the first probe code did.** It treated **any** failure on a ladder rung as "too big, descend". `rpc.mainnet.arc.io` answered HTTP 429 to every getLogs rung, so the endpoint with the widest documented range was recorded as `logsMaxRange 0`. The pool then (correctly, given that record) routed no logs to it. The result was safe but wrong, and it would silently have put all log traffic on thirdweb and drpc.

**The fix (in `b5a638cd`):**
- A rung now **descends only on a refusal**: range-suspect codes for range and topics; non-transient failures for history and batch.
- A transient failure (429, -32005 outside getLogs, 5xx, timeout, network, bad body) is retried twice, after 1.5 s and then 3 s.
- If it is still failing, the cap is marked **`incomplete`** and left at 0, the ladder stops, and `reprobeIncomplete()` re-measures it later.
- The ladder's own -32005 backoff is cleared at the end of the probe.

**Tests that hold the fix:**
- `live 2026-10-05: getLogs 429s…` replays the 429s. The cap measures 10,000 after retries.
- `persistent 429…` covers the case where the 429s never stop: the cap is left incomplete, the endpoint still serves plain calls and gets no logs, and `reprobeIncomplete()` restores 10,000.
- `arc-scan 530 on identity` covers the arc-scan row: the endpoint is benched with `incomplete: ["identity"]`, and the re-probe admits it.
- Mutation M12 (descend on every failure) turns 2 tests red.

**Not re-probed.** The brief allows one probe, so `docs/probe-2026-10-05.json` is the pre-fix output, kept as recorded. To confirm the fix on mainnet, the re-probe is one command (Mac, `argus-gk/keeper`):

```sh
cd ~/Desktop/"Agent Mac"/argus-gk/keeper && PATH=/opt/homebrew/opt/node@22/bin:$PATH node --no-warnings scripts/probe.ts > docs/probe-2026-10-05b.json
```

**Open question (not answered here).** Is the arc.io 429 on getLogs a per-method limit, or a per-IP limit triggered by the other probes sharing the IP? It answered `eth_chainId`, `eth_blockNumber` and a 50-item batch in the same second.

## 7. Mutation checks

Each mutation was applied, the full suite run, and the file restored.

| # | Mutation | Red |
|---|---|---|
| M1 | -32005 counted as an execution answer | 6 |
| M2 | no getLogs halving | 4 |
| M3 | no chain-id check on re-admission | 1 |
| M4 | no chain-id check at the probe | 2 |
| M5 | HTTP 429 not classified | 3 |
| M6 | empty-batch length check removed | **0**: the missing-id check catches the same answer. Removing both turns 2 red. |
| M7 | never bench | 2 |
| M8 | no rate-limit backoff | 3 |
| M9 | `tx()` commits on throw | 1 |
| M10 | `Secret` leaks through `toJSON` | 1 |
| M11 | `KEEPER_SEND` defaults on | 2 |
| M12 | probe descends on every failure | 2 |

## 8. Lifted from `service/` (and legacy `lib/`): what and where it lands

GK-1 holds no keys and sends nothing, so the signer and webhook are **specified here for GK-2 and GK-5, not coded**. I read:
- `contracts-ark/tools/keeper/service/chain.mjs`;
- `notifications.mjs`;
- `main.mjs`;
- `package.json`;
- the legacy `lib/rpc.mjs`.

| Pattern | Source | Lands in |
|---|---|---|
| Classify by code and status, never by text. An HTML body is a failure. A JSON-RPC error is an answer only if code 3 or revert data. | `lib/rpc.mjs:6-38, :53-58` | **GK-1** `errors.ts` (done) |
| `safeUrl`: never print an RPC path | `lib/rpc.mjs:160` `safeUrlOf` | **GK-1** `log` (done) |
| Assert `eth_chainId` before signing | `chain.mjs:31-32` | GK-2 signer, in addition to the pool's per-endpoint check |
| Final simulation **from the signer**; `estimateGas × 1.2`; explicit gas and gas-price ceilings; balance ≥ gas × price | `chain.mjs:35-45` | GK-2 `gas` and `sender` |
| Hash = keccak(raw) and compared with the node's answer. "Already known" is success only if `getTransactionByHash(hash)` finds it. | `chain.mjs:62-71` | GK-2 journal: same-raw rebroadcast |
| Refuse a second sender on the same key (the nonce-collision guard) | `main.mjs:80-101` | GK-2 sender pool: disjoint key sets per process |
| Webhook: HTTPS only, bearer secret ≥ 32 chars, 10 s timeout, `redirect: "error"`, and detection durable even when delivery fails | `notifications.mjs:3-21` | GK-5 alerts |
| **Not lifted:** a raw private key from env into `privateKeyToAccount` | `chain.mjs:9` | GK-2 decrypts a Foundry keystore in process instead (R-SND-5 MUST, R-SEC-2) |

## 9. Proposed GitHub workflow (not added)

**Existing triggers:**
- `contracts-ark.yml` runs on **every** pull request by design. Its comment says a path filter on a required check is a hole, so keeper PRs will pay for the forge lane.
- `fee-orchestration.yml` is filtered to `contracts-ark/tools/keeper/**` and others, so it will not run on `keeper/`.

GK-0 §3 assumed contract CI would get path filters. That repo's own rule says no, and the call is Potato's.

The proposal is a separate, cheap job:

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
    timeout-minutes: 10
    defaults:
      run:
        working-directory: keeper
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: '22.23.2'
          cache: npm
          cache-dependency-path: keeper/package-lock.json
      - run: npm ci
      - run: npm run typecheck
      - run: npm test
      - run: GK_CRASH_KILLS=100 node --test --test-name-pattern=SIGKILL test/store.test.ts
```

It has no network access to Arc and no secrets; the mainnet probe stays a manual run.

## 10. Choices I made that M or Potato may want to change

| Choice | Value | Why |
|---|---|---|
| Bench threshold minimum | 4 samples | Stops one early failure from benching an endpoint |
| Per-method demotion | below 80% | A soft preference under the 50% bench line |
| Learned-range TTL | 10 min | Bounds the cost of the -32005 ambiguity |
| Per-call failover deadline | 60 s, at most 4 rounds, with a 0.5 / 1 / 2 s pause between rounds | — |
| `historyDepth` | measures **log** history only | State history (`eth_call` at old blocks) is not probed. GK-3's census needs it if it reads at pinned old blocks. |
| `synchronous` | FULL, not NORMAL | `tx_journal` durability is worth the fsync |

## 11. Not done (by design or scope)

| Item | Status |
|---|---|
| R-RPC-5 (paid primary) | Open item O1; config-ready |
| R-RPC-6 (broadcast fan-out) | GK-2 |
| Periodic `reprobeIncomplete()` and a probe timer | GK-5 supervisor |
| Persisting probe records to the store | Not in §8; could be a `002` migration if wanted |
| A `cast logs` cross-check of the 4,239-log probe read | Not done |

---

## Head, tests, dependencies, questions

**Head.**
- `b5a638cd`: code, tests, probe output.
- This report is committed on top of it. The final hash is in the hand-off message.
- Branch `gk/1-scaffold`, base `bc76ca5d`. Not pushed.

**Tests.** 73 / 73 on Node 22.23.2 and on Node 26.0.0. 12 suites, ≈ 3.7 s.

| File | Tests |
|---|---|
| `test/rpc.test.ts` | 44 |
| `test/store.test.ts` | 11 |
| `test/config.test.ts` | 10 |
| `test/log.test.ts` | 8 |

**Dependencies** (exact, from `package-lock.json`; 4 packages installed in total):

| Package | Version | Kind |
|---|---|---|
| `yaml` | 2.9.1 | runtime; the only one |
| `typescript` | 5.9.3 | dev |
| `@types/node` | 22.20.5 | dev |
| `undici-types` | 6.21.0 | dev, transitive via @types/node |

Built-ins used: `node:sqlite`, `node:test`, `fetch`.

**Questions for M:**
1. **Re-probe.** Authorize one more read-only probe (§6.2 command) to confirm the fix against `rpc.mainnet.arc.io`, ideally with nothing else hitting the free RPCs from this IP?
2. **SQLite.** Is `node:sqlite` acceptable given the ExperimentalWarning on Node 22? Or move to Node 24 LTS, where it is further along? That needs `engines` widened, and `service/` already requires Node ≥ 24.
3. **CI.** Add the §9 workflow in GK-2's PR, or leave CI to Potato? Should keeper PRs keep paying for the `contracts-ark.yml` forge lane (that repo's stated rule), or does Potato want an exception?
4. **viem pin for GK-2.** Match `service/` at 2.56.0, or take the current 2.57.3?
5. **arc.io getLogs 429.** Should GK-3 treat `rpc.mainnet.arc.io` as non-logs until a re-probe shows it serves getLogs? (The pool already does exactly that automatically.)
