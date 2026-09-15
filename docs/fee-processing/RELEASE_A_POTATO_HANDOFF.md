# Argus Release A — complete Potato handoff

**Purpose:** review and rehearse Release A, then decide whether to activate it. **Current verdict: not production-ready; RPC/capacity validation remains open.** Publishing this branch is not deployment approval.

Published draft PR: https://github.com/iRedFox/ArgusPad/pull/65

Branch: `codex/fee-processing-reliability`, PR base: `arc-chain`. Implementation baseline: `33fa3a0c1f6de202cdb1a59eee8c10e8bf5f2466`. Upstream `32886fd` was integrated in merge `5910147`; the package-script conflict retained both upstream and A test suites. Record the actual PR head and deployed commit in your results.

## 1. What A does, and what is still ours to fix

A upgrades fee processing for existing launches: persistent jobs and transaction recovery, fair scheduling, separate discovery/planning/execution, monitoring and administrative controls. The creator UI separates pending processing from credited funds; claiming credited funds does not initiate a processing sale. Existing immutable contract permissions and economics do not change.

The bounded local implementation and audit work is complete for this candidate. This is **not** a claim that no engineering remains: any defect found by hosted, RPC, wallet, native-Arc or load testing comes back to us for remediation. Potato owns infrastructure facts and executing/approving the hosted rehearsal; we own code fixes and reviewing the evidence.

### Current evidence

- 118 service tests and 127 keeper tests passed, zero failures/skips, at the final code follow-up. Upstream integration did not modify those sources.
- After upstream integration, frontend tests: 1,646 passed, zero failed, 22 conditional skips. Skips are not passes. The Webpack production build (`npm run build -- --webpack`) passed. The default Turbopack build was blocked by this checkout's existing external `node_modules` symlink; validate the normal clean hosted build before rollout.
- No production Solidity change in A against the PRD baseline. Local database/Anvil tests are not production throughput evidence.
- Fresh cold discovery failed after exhausted RPC `-32603`. Full planner timed out after 300.004 seconds: 6 launches evaluated, 297 total RPC attempts. Catch-up against the older complete 228-launch inventory failed after 28.746 seconds / 26 attempts, preserving one checkpoint. These failures are not evidence of empty balances or absent launches.
- Safe read reductions include repeated fixed/historical read reuse, incremental discovery, durable history and omission of display/report-only reads. Removing token symbols saves 202 requests/cycle for the measured 202-token Portal (about 1.75 million/month at five-minute intervals). The remaining 1,465-call / 292.8-second bound is partial, not full runtime or a monthly bill estimate.

### GitHub CI configuration gate

The initial PR fork job failed before running tests because the repository Actions secret `ARC_RPC_URL` was empty. Configure that secret with the approved archive endpoint and rerun the fork job. Do not weaken the fail-on-missing-RPC gate or call this a passed fork run. The service and no-RPC contract checks run separately; inspect their final conclusions before review approval.

## 2. Return these non-secret facts before activation

- [ ] Exact currently deployed keeper/frontend commit and this PR's reviewed head.
- [ ] Active Portals, quote/reward modes, actual peak launch/job/holder counts and shared conversion routes.
- [ ] RPC chain ID 5042; provider/archive support; requests/second, bursts, concurrent-request and log-range limits; aggregate quota shared across every role.
- [ ] Explicit confirmed-block depth/reorg policy. The example's `confirmations: null` must be replaced by an approved value, not silently defaulted.
- [ ] Railway service/replica/start-command topology, resources, persistent Postgres primary, backups and restore owner.
- [ ] Every process using the sender wallet. Old/new keepers must never share it concurrently.
- [ ] Private networking, web/admin origins, alert receiver and canary token list.

Configure credentials privately on the host. Do not send signing keys, bearer secrets, signed transaction bytes, database URLs or credential-bearing RPC URLs in review comments.

## 3. Review and install in an isolated environment

Use a separate checkout/rehearsal database and keep sends disabled. Review this branch against the **currently deployed** commit; an automatically mergeable PR does not prove deployed compatibility. Review service transaction recovery and claim/UI changes, not only the latest RPC optimization.

From the repository root with Node 24+, Foundry and PostgreSQL tools installed:

```sh
npm ci --prefix contracts-ark/tools/keeper/service --ignore-scripts
make -C contracts-ark setup
forge build --root contracts-ark
```

From `contracts-ark/tools/keeper/service`, set `FEE_TEST_DATABASE_URL` privately to a disposable test database, then run:

```sh
npm test
node --test ../keeper.test.mjs
```

Require zero failures and no database-dependent skips. Never point tests at production data. Use ordinary local Foundry dependencies; do not symlink another worktree's libraries. Also run `npm ci`, `npm test`, and `npm run build` in each of `ark-web` and `ark-admin`. Record conditional skips and investigate unexpected differences.

Build the deployment image from the repository root:

```sh
docker build -f contracts-ark/tools/keeper/service/Dockerfile -t argus-fee-service .
```

A fresh hosted dependency/image build is a required check; previous local container evidence did not prove a fresh offline dependency install.

## 4. Qualify the archive RPC before hosted execution


Run these from the ArgusPad repository root with Node24+ and service dependencies already installed. `ARC_RPC_URL` must already be set privately. Do not run simultaneous diagnostic processes against the public fallback budget. Use a new output directory if another process is already using these files.

```sh
mkdir -p /tmp/argus-a-rpc-rehearsal
node contracts-ark/tools/keeper/service/discovery-benchmark.mjs /tmp/argus-a-rpc-rehearsal/discovery.json 20729786
```

Proceed only if discovery exits0 with complete, problem-free cold and warm results. Block20729786 is the comparison snapshot, whose hash must be `0x68162f95d349b9a28624859437935f5dde0ffba545bffa6a4d45b6352f49ee1d`. It is not a production finality setting.

```sh
node contracts-ark/tools/keeper/service/catchup-benchmark.mjs /tmp/argus-a-rpc-rehearsal/discovery.json /tmp/argus-a-rpc-rehearsal/history.json /tmp/argus-a-rpc-rehearsal/catchup.json
```

The command is bounded to ten minutes by default. Exit2/`complete:false` means incomplete or failed; inspect its report and resolve unavailable reads. Repeat the same command to resume the same history file. Do not delete checkpoints to make a run appear cold/clean. Only proceed when exit0, `complete:true` and `sourcesUnchanged:true`. A complete history inventory is not an eligibility or payment approval.

```sh
FEE_BENCH_HISTORY=/tmp/argus-a-rpc-rehearsal/history.json FEE_BENCH_FULL_MS=300000 node contracts-ark/tools/keeper/service/planning-benchmark.mjs full /tmp/argus-a-rpc-rehearsal/planning-1.json /tmp/argus-a-rpc-rehearsal/discovery.json 20729786
```

After a successful complete pass, repeat as a separate process to show persisted-history reuse and fresh per-run state:

```sh
FEE_BENCH_HISTORY=/tmp/argus-a-rpc-rehearsal/history.json FEE_BENCH_FULL_MS=300000 node contracts-ark/tools/keeper/service/planning-benchmark.mjs full /tmp/argus-a-rpc-rehearsal/planning-2.json /tmp/argus-a-rpc-rehearsal/discovery.json 20729786
```

Require exit0, complete population, no unresolved problems, unchanged sources and evaluation within five minutes. Save both reports and provider usage measurements. These CLI benchmarks use repository default policy, not automatically the deployed keeper settings. Follow with a hosted shadow rehearsal using the actual reviewed settings and moving confirmed snapshots; prove warm discovery≤2minutes, evaluation≤5minutes, first-attempt p95≤5minutes and recovery beginning≤5minutes at observed peak and2×that peak. Average request counts alone cannot prove burst throughput.

Then rehearse private access, monitoring/real alert delivery, backup/restore, pause, restart and fenced failover; verify representative quote/reward/wallet modes; complete the24-hour monitored canary before broad activation. Original historical incident settings and external indexer adoption remain the separate boundaries in `RELEASE_A_REVIEW_PACKAGE.md`.


## 5. Configure the paused hosted service

Set `FEE_CONFIG` to a private reviewed copy of `contracts-ark/tools/keeper/service/config.example.json`. Set `buildId` to the deployed commit, `chainId` to 5042, explicit `confirmations`, an identifiable `deploymentId`/`workerSlot`, public `keeperAddress`, reviewed economic/gas limits and an initial canary `allowedTokens` list. Preserve `allLaunches: false`. Do not interpret example gas limits as production recommendations.

Set these environment variables on the appropriate roles:

| Role/surface | Required configuration |
|---|---|
| All service roles | Private `FEE_DATABASE_URL`, `FEE_CONFIG`, `ARC_RPC_URL`; provider-approved `FEE_RPC_MIN_INTERVAL_MS` |
| API | Distinct `FEE_SERVICE_SECRET` and `FEE_CONTROL_SECRET`, each at least 32 characters; private `bindHost` and port |
| Public web | Server-only `FEE_SERVICE_URL` / `FEE_SERVICE_SECRET`, exact `FEE_PUBLIC_ORIGIN`, reviewed `FEE_HISTORY_CONFIRMATIONS`; never give it the control secret |
| Admin | Server-only service URL, status and distinct control secret; exact `ADMIN_PUBLIC_ORIGIN`; existing admin login configured |
| Alerts | `FEE_NOTIFICATIONS_ENABLED=1`, operator-owned HTTPS `FEE_ALERT_WEBHOOK`, `FEE_ALERT_SECRET` of at least 32 characters |
| Executor, only after review | `FEE_DURABLE_SEND=1`, private `FEE_DURABLE_KEY` matching `keeperAddress`, canary allowlist, approved gas limits and sole wallet ownership |

`FEE_RPC_MIN_INTERVAL_MS` is a **per-Rpc-instance** pace, not an aggregate limiter. Account for discovery, planning, history, sender, monitoring and any other application sharing the provider. Do not simply turn the public endpoint up until a test passes.

With `FEE_DATABASE_URL` pointing to the new rehearsal database, run from the repository root:

```sh
node contracts-ark/tools/keeper/service/cli.mjs migrate
FEE_OPERATOR_ID=potato node contracts-ark/tools/keeper/service/cli.mjs pause
```

Migrations are an explicit release task, not automatic worker startup. Use a migration/backup role separate from the production application role. Keep Postgres, the raw API, signed bytes and secrets private.

Configure separate long-running roles using these exact commands from the repository root:

```sh
node contracts-ark/tools/keeper/service/main.mjs discovery
node contracts-ark/tools/keeper/service/main.mjs planner
node contracts-ark/tools/keeper/service/main.mjs history
node contracts-ark/tools/keeper/service/main.mjs api
node contracts-ark/tools/keeper/service/main.mjs alerts
```

Each line is a separate service, not a sequential shell script. Do not start the executor yet. Start discovery/history first, allow metadata hydration and all required history to catch up, and inspect completed runs and canonical cursor progress. A populated table or a healthy eight-token history batch does not prove complete coverage. Standalone JSON catch-up diagnostics do not automatically populate the hosted Postgres database; the hosted roles must catch up there too.

## 6. Hosted test matrix — record evidence for every row

Use actual reviewed configuration. Perform transaction/nonce/crash fault injection on disposable local/fork infrastructure; do not deliberately lose broadcasts or keys on production. The subsequent live canary uses only the operator's approved limited scope.

| Test | Exact exercise | Pass condition and evidence to return |
|---|---|---|
| Discovery completeness | Compare full Portal registry inventory against persisted launches; interrupt/restart discovery; include pagination and new launches | All expected launches present once, failed reads visible, no skipped gaps; inventory and cursor report |
| History completeness | Restart history worker mid-catch-up, then wait for every required history | Monotonic canonical progress, no payment planned from incomplete history; before/after cursor and run reports |
| Provider outage | Disconnect/reject read requests, then restore service | Unknown/incomplete status, no invented zero balance or eligibility; visible recovery and RPC error classifications |
| Workload | Measure real peak, then replay peak and 2×peak with representative holders/routes and modeled or real node latency | Warm discovery ≤2min, evaluation ≤5min, first-attempt p95 ≤5min, recovery beginning ≤5min; counts, timings and RPC method/usage export. A 72-launch fixture is not automatically 2×production peak |
| Simultaneous workers | Start competing planners and two executors on the same isolated test wallet/database | Role/nonce locks prevent double ownership; one transaction attempt per nonce; logs and database rows |
| Lost acknowledgement/restart | In disposable execution, interrupt after preparation and around broadcast; restart | Prepared bytes/hash/nonce preserved; receipt reconciliation; any rebroadcast is identical bytes; no newly manufactured replacement |
| Uncertain consumed nonce | Model a used nonce whose receipt cannot be found | Unknown state blocks new work; visible operator intervention requirement; do not delete the row to continue |
| Pause/resume | Pause during work, inspect state, then resume deliberately | No fresh preparation/rebroadcast after in-flight submission completes; finalized reconciliation continues. Pause cannot cancel an already sent transaction |
| Database loss/failover | Disconnect database, fence original sender, recover one authoritative primary and one replacement | No new preparation without DB; no old/restored sender overlap; record fencing steps and recovery time |
| Fee accounting | Test splitter generations, native/ERC-20 quote assets, holder modes, shared routes and carried LP principal | Receipts match allocations; credited liabilities/principal preserved; failures defer only appropriate work; no bypass of gas/price/route caps |
| Creator claim | With credited funds, disable processing API/history; claim through real supported wallet | Credited claim remains accessible; only verified claim submitted, no processing/swap transaction; failed simulation sends nothing |
| UI states | Exercise pending, credited, claimed, unavailable and unknown-control-response states | Accurate amounts/status, no inferred success on timeout; screenshots and transaction references |
| Access control | Try missing/wrong secrets, status secret on controls, foreign Origin, and valid admin operation | Unauthorized controls rejected; public web cannot resume service; valid controls work and are audited |
| Alerts | Cause worker outage, stale progress, funding warning and recovery using approved test infrastructure | Actual notification arrives and resolves; receiver tolerates duplicates; no secret-bearing details |
| Backup/restore | Dump test DB, restore into a separate empty DB, compare records before starting paused recovery | Launch/job/attempt/hash/cursor counts preserved; unknown attempts retained; recovery reconciles before any fresh work |
| External attribution | Run representative processing and creator-claim transactions through the actual external indexer | Processing is classified correctly rather than silently attributed as creator trading; local helper code alone does not update the feed |

Pause/resume commands from the repository root:

```sh
FEE_OPERATOR_ID=potato node contracts-ark/tools/keeper/service/cli.mjs pause
FEE_OPERATOR_ID=potato node contracts-ark/tools/keeper/service/cli.mjs resume
```

Resume is deliberate operator authorization of fresh work under the configured executor controls. Do not run the resume line during the read-only phase.

Backup/restore commands, only after setting the correct isolated database variables:

```sh
pg_dump --format=custom --file=fee-backup.dump "$FEE_DATABASE_URL"
pg_restore --no-owner --dbname="$FEE_RESTORE_DATABASE_URL" fee-backup.dump
```

Backups include replayable signed transaction bytes. Keep them encrypted/private and do not attach them to the PR. Start a restored deployment paused, fence the old sender, and reconcile receipts/nonces before resuming. One authoritative Postgres primary is required; split-brain databases are unsupported.

## 7. Canary and activation decision

After code review, RPC/load tests and rehearsal pass, Potato may provision the funded canary wallet and approved token list. Stop/fence every older process using that wallet before starting:

```sh
node contracts-ark/tools/keeper/service/main.mjs executor
```

Keep scope limited and observe for at least 24 hours. Record workload, request costs, timing, queue age, carry by asset, worker health, unknown transactions, alerts and recovery. Require no unexplained duplicate spends, missing jobs, accounting discrepancies or unresolved security/unknown-transaction failures. Low canary activity does not replace the peak/2×peak test.

On failure: pause, fence as required, preserve evidence and reconcile existing attempts. Do not erase the database, switch senders blindly, or deploy B as a workaround. Return the failure for remediation. Broad activation is a separate approval after the canary; review any change from `allowedTokens` to `allLaunches: true` explicitly.

## 8. Results to return

Return a single non-secret results folder containing:

- Reviewed PR head and deployed commit; configuration summary and infrastructure diagram.
- Exact population/peak counts, supported quote/reward/route matrix and confirmation policy.
- Discovery, catch-up and both planner JSON reports, plus sanitized logs and source hashes.
- Provider latency/error/requests/compute-unit usage and projected monthly usage, separately for startup and steady operation.
- Completed hosted matrix above with timestamps, pass/fail, deviations and evidence links.
- Backup/restore reconciliation counts, sender-fencing record and alert delivery confirmation.
- Canary start/end times, limited scope, metrics and unresolved findings.
- Original INDEX10 keeper report/settings if available; identify native-client trace and external-indexer checks that remain unavailable.

Use PASS / FAIL / NOT RUN for each item. Missing evidence is NOT RUN, not PASS. Send failures to us; we will fix and retest the affected code. This is the remaining collaboration, not a transfer of all engineering responsibility to Potato.

## 9. Release B sequencing

A is independently useful and must not wait for B. Review/rehearse A now. B is a separately reviewed new contract family for **new launches only**, with its own accounting, authorization, callback, fork and security audit.

We can prepare B's implementation/test design while A is tested. Keep B code on a separate branch/PR. Before policy-dependent implementation, agree whether queued conversions remain in the intended payout mode during an outage (credited claims stay available) and select independently enforced price-guard sources/freshness/depth bounds. Do not silently inherit/remove the old stale-release behavior. Resolve any A findings that affect shared interfaces before B integration or deployment.
