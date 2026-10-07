# keeper/soak — simulated-Railway soak and chaos harness (audit step 1)

**Harness only.** Nothing here is referenced by `railway.toml`, `deploy/compose.yaml`, `deploy/Dockerfile*`,
`config/` or any CI job. The only keeper-suite file that imports it is `test/soak-guard.test.ts`, which pins the guard.

## What it runs

- **The keeper, unchanged.** The production child set (`src/processes/crank.ts` + `api.ts`, supervised by
  `src/core/supervisor/service.ts`'s `superviseServices`) with `KEEPER_SEND=1`, real Foundry-format keystores,
  a password file, `operations.json`, a live `send.json`, `modules/p9.yaml` in CRANK mode, and a P9 monitor file.
- **Chain:** a local anvil (`--chain-id 31337`, 1 s blocks by default) on an OS-assigned loopback port, never 8545.
  Keys are anvil's default dev keys only.
- **Contracts:** narrow mocks (`contracts/SoakMocks.sol`), deployed from the committed artifact
  `artifacts/SoakMocks.json`. The soak compiles nothing. `node soak/build-mocks.ts` rebuilds the artifact with a
  standalone svm `solc` 0.8.28, not forge; `--check` verifies the committed artifact. The real ArgusV6 contracts
  cannot be deployed without compiling the Portal 9 tree and a Uniswap v4 stack. `lib/fidelity.ts` (and the test)
  checks that every mocked function and event keeps the committed `abi/p9/ArgusV6*.json` selector and layout
  (77 items).
- **Proxy:** `proxy-main.ts` sits between the keeper and anvil. It counts every JSON-RPC call by method and hour,
  and injects outage, latency, flakiness, held sends and dropped sends.

### Safety gate (`lib/guard.ts`, no override)

The keeper does not start unless all of these hold:

- every RPC URL is http(s) to 127.0.0.0/8, ::1 or `localhost` (in Docker, the container's own loopback);
- the chain answers `eth_chainId` 31337 and `web3_clientVersion` `anvil/…`, is not forking, and is not 5042 or any
  other known live id;
- no parent `KEEPER_RPC_*` variable points elsewhere;
- every signer is an anvil dev account.

The keystore writer refuses any key that is not an anvil dev key.

### What is mocked (exactly)

| Real contract | Mock | Kept faithful | Not modelled |
|---|---|---|---|
| ArgusV6Portal | SoakPortal | `launchCount`, `tokenAt`, `launches` (9-field record), `Launched` | fees, pool creation, hook mining |
| ArgusV6LaneExecutor | SoakExecutor | `crankBuy`/`crankLiquidity` → `Cranked`/`CrankSkipped`, the K=10-block rate, `launchState`/`bucketState`/`bucketLevelsNow`, `poolManager`, `positionManager`, `theta` | swaps, buckets, ticks, locks (`retryLock` is a no-op, `bucketState[4]` is 0) |
| ArgusV6Escrow | SoakEscrow | lane budgets, `minCrankRaw`, epochs/legs, treasury, the dividend/creator/treasury claim events, every view the keeper reads | real accounting and quote custody |
| ArgusV6Token | SoakToken | `Transfer`, `isExcluded`, `pendingOf`, `rawLiability`, `markPool`/`PoolMarked` | tax, transfer hooks |
| ArgusV6FeeRouter | SoakRouter | `distribute`/`withdraw` → `Distributed`/`Withdrawn`, `allocated`, `pending`, `poolManager` | baskets, redeem (no-op), native dust (no-op) |
| ArgusV6TakeoverDesk | SoakDesk | `pendingOf`, `applicationOf`, `isContested`, `expire` → `Expired` | the takeover economics |
| CreatorRegistry, QuoteRegistry, LineControl | SoakRegistry | the views the planner and monitor read (USD quote, no price pools, no factories) | registration, pricing |
| ArgusV6TaxHook | SoakHook | `FeeBooked` (feeds the head follower), `effectiveRefTick`, `totalFeeBps` | the hook itself |
| v4 PoolManager / PositionManager | SoakPoolManager | `balanceOf(address,uint256)`=0, `extsload`=2^96, `getPositionLiquidity` | everything else |

Every mock counts work it was given (`created`), work the keeper settled (`settled`) and keeper calls that found
nothing owed (`noops`).

- **duplicate actions** = keeper no-ops on chain, plus journal action ids included more than once;
- **lost actions** = created − settled on the canonical chain after the drain, attributed to escrow, launch and leg
  (`soak/lib/accounting.ts`) and split three ways: **active** (keeper-reachable: any left is an H finding),
  **quarantined by design** (an uncleared `p9_quarantine` row, waiting for an operator: reported, not a finding) and
  **harness-orphaned** (a dividend owed to a holder with no canonical balance, which no keeper can learn of: a
  harness error). The drain waits for active work only.

## Runtimes

- `--runtime local` (default; what ran on 2026-10-06):
  - the keeper runs as its own process group, restarted 1 s after any exit (Railway `ALWAYS`);
  - the state dir is a size-limited HFS+ disk image (`hdiutil`), so volume-full is real ENOSPC;
  - **memory** is enforced by a watchdog that SIGKILLs the group above `--memory`, which is what a cgroup OOM kill
    does;
  - **CPU is not capped** on macOS: it is measured and compared with `--cpus`.
- `--runtime docker`:
  - builds `deploy/Dockerfile.railway`, then `soak/Dockerfile.soak` (Railway image + anvil + this folder);
  - starts a chain container (anvil + proxy; ports published to host loopback only);
  - runs the unchanged `node src/processes/service.ts` with `--cpus`, `--memory`, `--memory-swap`,
    `--restart always`, a size-limited tmpfs volume at `/state`, and `--network container:<chain>`, so the RPC is
    container-local `http://127.0.0.1:8546`;
  - operator scripts and DB probes run with `docker exec`, which also exercises Q2 (the scripts ship in the image);
  - **not run on 2026-10-06**: this Mac's engine answered HTTP 500 on `/version` in both contexts.

## Commands

The soak runs on M's Mac, from the keeper folder: `cd ~/Desktop/"Agent Mac"/argus-portal9/keeper`.

```sh
# 2-hour soak (steady load, one 300-item burst at 30 min, 2 registry reorgs per hour)
node soak/soak.ts --mode soak --duration 2h --burst-at 30m --burst-size 300 --reorgs-per-hour 2

# one full chaos pass (every scenario once)
node soak/soak.ts --mode chaos

# overnight (10 h), detached, report in soak/runs/overnight/report.json
nohup node soak/soak.ts --mode soak --duration 10h --burst-at 1h --burst-size 1000 --reorgs-per-hour 2 \
  --volume-size 2g --out soak/runs/overnight > soak/runs/overnight.out 2>&1 &

# the same in the Railway-like container, once Docker answers
node soak/soak.ts --mode soak --runtime docker --cpus 1 --memory 1g --volume-size 512m --duration 10h --out soak/runs/overnight-docker
```

Node 24 is required (`/opt/homebrew/opt/node@24/bin` on M's Mac; the default `node` there is v26).

Options:

- `--rates fund=6,dividend=6,creator=1,treasury=1,router=0.5,desk=0.5,trade=6,launch=0.1` (per minute)
- `--lanes 1..3`, `--drop-ms`, `--block-time`, `--drain-timeout`, `--sample-s`
- `--only <scenario,…>` (chaos mode)
- `--initial-launches N` (default 5)
- `--latency-ms MS`: base RPC latency added by the proxy, for throughput at realistic latency
- `--endpoints 2`: two keeper endpoints, both to the same anvil, so the one-of-two failover scenarios run
- `--confirm-depth N` (default 6): `KEEPER_CONFIRM_DEPTH` for the keeper, above the depth-5 reorgs the chaos run injects

### Alert channel (audit step 3a)

A sending crank refuses to start without an alert channel (G-8), and a channel that fails for 5 min turns `/healthz`
red (G-7). The harness therefore runs `lib/alert-sink.ts`: a loopback HTTPS stand-in for the Telegram Bot API, with a
self-signed certificate for 127.0.0.1 generated per run (`openssl`) and trusted by the keeper only through
`NODE_EXTRA_CA_CERTS`. It answers `{"ok":true}` and counts messages per key and severity; the report carries them as
`alertsDelivered`. Local runtime only: `--runtime docker` refuses to start until it has an equivalent channel.

Step 3a's runs on the final code: `runs/step3a-final-chaos` (13 named scenarios) and `runs/step3a-final-soak30`. Results
against the targets are in `AUDIT_STEP2_2026-10-06.md` §8.

### Audit step 3b (2026-10-06g)

- **Multicall3.** The keeper batches per-pass reads through Multicall3, which Arc has at the canonical address. The
  harness places Arc's exact runtime code there (`artifacts/Multicall3.arc.json`, read-only `eth_getCode` from two Arc
  endpoints, 3,808 bytes, sha256 `2756d7c5…`) and refuses to start if the code does not match (`report.multicall3`).
- **`--retention-days D`** sets `KEEPER_RETENTION_DAYS` for the keeper (the anvil chain may go below the 7-day
  production floor). The report then carries `resources.retention`: the state volume's growth fitted over samples
  taken at least 5 min after the window, and the pruned row counts.
- Runs on the final code (`runs/step3b-*`, gitignored; commands in `AUDIT_STEP2_2026-10-06.md` §9): scale at 5, 50
  and 150 launches (0 ms), the same at 150 ms latency for 5 and 50, the two-endpoint scenarios, a full chaos pass and
  a 60-minute soak with a 300-item burst and retention at 0.01 days.

## Chaos scenarios (in order)

1. `kill9-crank-mid-send`: SIGKILL the crank child while the proxy holds its `eth_sendRawTransaction` reply (the tx
   has reached anvil).
2. `kill9-service-mid-send`: the same, but the whole service.
3. `rpc-outage-60s`. With `--endpoints 2`, two more scenarios run: one of two endpoints down for 120 s, and one of
   two at 50 % flaky for 120 s.
4. `rpc-slow-120s`: 1.5 s ± 1.5 s latency.
5. `rpc-flaky-120s`: 20 % of requests fail as a 502, a -32603 error or a hang.
6. `reorg-plain-depth5`
7. `reorg-registry-replace`: a launch replaced by a different token.
8. `reorg-registry-record-change-q1`: the same token, new record; exercises `--ack-record-change`.
9. `stuck-tx-fee-bump`: mining paused for 4× `T_DROP`.
10. `dropped-tx-rebroadcast`: a send swallowed by the proxy.
11. `nonce-gap-foreign-send`: a foreign tx from a keeper wallet. It must halt with `second-sender`, then resume via
    `scripts/lane-resume.ts`.
12. `volume-full`: the state volume filled to ENOSPC for 90 s.
13. `db-locked-20s`: an external `BEGIN EXCLUSIVE`.
14. `restart-with-backlog`: the keeper is down while 200 items queue.

### Audit step 2 scenarios (`keeper/AUDIT_STEP2_2026-10-06.md`)

Each one is named after the finding it reproduces. It records `auditPass` against the step-3 target and does not call
`fail()`, because a red result is the expected state before the fix. Run them with `--only <name>,...`.
`reorg-audit-a1-…` sorts with the other reorgs, so it runs last.

| Scenario | Finding | Fault (new proxy or runtime option) | Step-3 target |
|---|---|---|---|
| `audit-a3-stale-nonce-120s` | A-3 | endpoint 0: `staleNonceBy: 3` | 0 second-sender alerts |
| `audit-a4-receipt-lag-60s` | A-4 | `hideReceipts` for 60 s | 0 `replaced` rows with a canonical receipt |
| `audit-d3-simulate-unsupported-120s` | D-3 | `errorMethods: { eth_simulateV1: -32601 }` | 0 bench log lines |
| `audit-d2-send-hang-endpoint0-120s` | D-2, M3 | endpoint 0: `hangMethods: [eth_sendRawTransaction]`; needs `--endpoints 2` | included within 10 % of baseline |
| `audit-d8-send-forward-then-error-120s` | D-8 | `sendForwardThenError: -32603` | 0 `dropped` rows whose hash mined |
| `audit-c1-one-launch-read-reverts-120s` | C-1 | `revertCalls: creatorOfRecord(<launch 0>)` | other launches keep sending |
| `audit-f3-db-lock-6s-repeat-5min` | F-3 | 7 × `tools.ts lock 6000`, 40 s apart | 0 restarts, 0 `LeaseHeld` |
| `audit-b1-crank-sigstop-70s` | B-1 | `Runtime.signalCrank(SIGSTOP)` for 70 s (TTL 60 s) | 0 "lease lost" lines; every lane sends after SIGCONT |
| `audit-b4-crank-crashloop-healthz` | B-4 / G-3 / G-4 (soak L1) | kill the crank, then `tools.ts hold-lease` on lane 0 for 180 s | `/healthz` non-200 within 30 s |
| `reorg-audit-a1-reinclude-depth5` | A-1 (soak H1) | `anvil_reorg 5`, then re-send the orphaned keeper raws (a re-including chain) | 0 wedged lanes, 0 noops |

Notes:

- anvil **drops** the transactions of orphaned blocks, so a reorg here is harsher than a real chain, which usually
  re-includes them.
- The registry reorgs pause and quiesce the workload first (no workload transaction in an orphaned block: a dropped
  `mint` whose holder is later accrued to is owed work no keeper can find, and a workload transaction left in the
  pool across a reorg wedges the workload's nonce), pause mining around `anvil_reorg`, read the head raw
  (`eth_blockNumber`; viem's `getBlockNumber` caches for 4 s and misapplied 6 of 20 overnight reorgs), verify the
  result on chain and retry up to 3 times (`soak/lib/reorg.ts`). A reorg that still does not apply is a
  **harness error** (`report.harnessErrors`), never a keeper finding; every reorg's `applied` and `attempts` are in
  `results.reorgs`, totals in `results.reorgSummary`.
- Discovery recovery is rate-limited (H22: a 4th within an hour refuses), so soak mode caps registry reorgs at
  3 per hour.

## Output

`soak/runs/<stamp>-<mode>/` (gitignored) holds:

- `report.json`: guard, startup, results, findings (`failures`, keeper) and `harnessErrors` (the harness's own), ledger, duplicates, lost work, gas by action, RPC by method and hour,
  resources, keeper alerts, journal, loop failures, runtime events;
- `events.jsonl`, `samples.jsonl` and `keeper.log`.
