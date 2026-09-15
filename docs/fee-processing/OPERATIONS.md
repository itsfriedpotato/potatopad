# Release A operator handoff (development, not activation approval)

No production infrastructure or credentials are needed to build. Potato supplies hosting, endpoint/finality policy, reviewed configuration, signer ownership and activation when the tested release is handed off.

## Local/runtime layout

From `contracts-ark/tools/keeper/service`, `npm ci --ignore-scripts`. Set `FEE_DATABASE_URL` privately and run `node cli.mjs migrate`. Schema starts paused. Use separate Railway roles for `node main.mjs discovery`, `node main.mjs planner`, `node main.mjs executor`, and `node main.mjs api`; run from `contracts-ark` when using repository keeper caches/seed paths. Set `FEE_CONFIG` to a private reviewed copy of config.example.json. Explicit confirmations are required; the null example deliberately does not claim an Arc finality policy.

Planner needs `ARC_RPC_URL` and the existing `tools/keeper/pads.json` trusted deployer seed. It uses existing revision-aware discovery, valuation and planning; supports the existing holder/quote modes, and persists observations before scheduling. It sends nothing. Execution uses separate `FEE_DURABLE_SEND=1`, `FEE_DURABLE_KEY` and matching public `keeperAddress`, reviewed gas ceilings, plus database resume. Never use the same wallet with the old keeper or another automation. Production key storage is an operator responsibility, not a checked-in .env file.

API uses `FEE_SERVICE_SECRET` >=32 characters. Bind localhost by default; set `bindHost` to the private network binding for separated Railway roles. Expose only the web/admin proxies, never Postgres or raw signed transactions. Configure FEE_SERVICE_URL/FEE_SERVICE_SECRET server-side in each app. The public request accepts only a known token address and is deduplicated per token for60 seconds. It does not enqueue user-provided calls or reset job age.

`FEE_OPERATOR_ID=operator-name node cli.mjs pause|resume` audits the change. Pause prevents fresh work/preparation and rebroadcast; finalized receipt reconciliation continues. `ack ALERT_KEY` acknowledges; `reevaluate TOKEN` requests another read without clearing pending transactions or bypassing safety checks. Database credentials are the authority for these CLI operations; keep them out of browsers.

## Recovery and failover

One session-level Postgres advisory lock owns each chain/wallet. Jobs additionally have generation-fenced leases. Prepared transactions and nonces are durable before broadcast; restarted workers first look for pending attempts. Uncertain outcomes rebroadcast only identical signed bytes, after checking for a receipt and a consumed nonce. A used nonce with missing receipt becomes unknown and blocks new work. No automatic fee replacement policy is enabled. Investigate unknowns instead of deleting them or creating another nonce.

Before operator failover, pause and fence the old process/key, reconcile every prepared/broadcast/unknown attempt, then start one replacement. Database connectivity loss must stop new attempts. The single-wallet lock assumes one authoritative Postgres primary; split-brain databases are not a supported failover mode.

## Backup/restore and retention

Use Railway automated encrypted backups plus external periodic Postgres dumps under operator-controlled access. Exact command: `pg_dump --format=custom --file=fee-backup.dump "$FEE_DATABASE_URL"`. This includes signed transaction bytes, which are replayable transaction authorizations: treat backups as sensitive, keep them private and encrypted. They do not include signer keys.

Restore into a new isolated database with `pg_restore --no-owner --dbname="$FEE_RESTORE_DATABASE_URL" fee-backup.dump`. Start paused, reconcile against the live chain, confirm attempt counts/hashes and never run the old and restored senders simultaneously. Exercise this using a non-production DB before canary. Do not purge unresolved attempts/jobs. Proposed90-day detailed retention/12-month transaction summaries remain capacity-review targets; no automatic deletion is enabled.

## Release checks still requiring production facts

Approved Arc finality/reorg policy and RPC limits; original deployment config inventory; measured peak workload and2x load replay; backed-up DB restore; funded/fenced standby; notifications wired to operator-owned alert channels;24h representative canary; verified indexer classification integration. The initial service keeps automatic sends paused until this configuration and review exist. Missing logs do not establish that INDEX10 was undiscovered; the supplied historical replay is a separate observation.

Build from the repository root: `docker build -f contracts-ark/tools/keeper/service/Dockerfile -t argus-fee-service .`. Planner is the default command. Postgres migrations run as a separate release task, never automatically at worker startup. Do not grant the executor schema ownership in production. The application only needs the migrated tables, sequences and advisory locks; backups/restore use a separate operator role.

Admin control calls require a distinct FEE_CONTROL_SECRET >=32 characters in the service and admin server; the public web server receives only the read/request secret. This keeps a leaked status credential from resuming execution. The admin session represents the shared operator login, not individual named team-member identity; use the CLI with FEE_OPERATOR_ID for named audit actions.

The discovery role polls events on authenticated known Portals in bounded ranges and independently reconciles the existing registry/deployer readers. Events only prompt discovery; their payloads cannot authorize jobs. Newly found Portals are fully reconciled even when their earlier events predate the current event cursor. The planner retains its own registry reconciliation as a recovery path. Catch-up cursor lag is explicitly recorded.

Optional notification role: `node tools/keeper/service/main.mjs alerts`, with FEE_NOTIFICATIONS_ENABLED=1, an operator-owned HTTPS FEE_ALERT_WEBHOOK and FEE_ALERT_SECRET >=32 characters. Notifications contain condition/subject/details and a recovery flag; the endpoint maps them to the chosen channels. Failed delivery does not mark an alert notified. Delivery is at least once, so the receiving integration should deduplicate by alert key/transition. This build does not send messages to Potato or configure an external channel.

## Audit hardening notes

Apply the updated reviewed migration before running this version: alert delivery now requires `fee_alerts.revision`. Pause waits for an in-flight authorized RPC submission to finish, then prevents new submissions; it cannot cancel a transaction already sent to the network. A send failure keeps the exact prepared bytes for reconciliation. Healthy planner/discovery replicas are serialized by database role locks; signing still requires the independent key-fencing/failover procedure described above.

Status polls every30 seconds; the planner checks due reevaluation hints every5 seconds while idle. Neither is a processing latency guarantee. Fresh conversion routes are checked again at preparation; route changes may defer work. Notification delivery is at least once, with revision-checked transition acknowledgment; receivers should tolerate duplicates. See AUDIT.md for evidence and remaining integration limits.

## Completed A tooling and required configuration

Set `ADMIN_PUBLIC_ORIGIN` to the exact external admin origin (scheme + host + optional port, no trailing slash/path) and `FEE_PUBLIC_ORIGIN` to the web origin. Next may expose an internal hostname in Request.url behind a proxy. These settings preserve same-origin control/request checks; forwarded headers never supply the trust anchor. Verify both legitimate submissions and foreign-Origin rejection after deployment.

Set `FEE_HISTORY_CONFIRMATIONS` in ark-web to the reviewed chain confirmation depth. Until configured, withdrawal history displays unavailable. History includes confirmed withdrawal events from the authenticated launch vault, separately from automatic payouts and legacy tax-processor withdrawals. Failed reads or a detected reorganization invalidate history rather than showing stale totals as current.

Executor startup requires either a nonempty `allowedTokens` canary list or explicit `allLaunches: true`; the example deliberately enables neither. This restricts fresh work only: reconciliation still covers every unresolved transaction for the configured signer. Start shadow discovery/planning first, compare reports, then enable only reviewed canary tokens. A database resume alone does not create an executor or provision a key.

Give each deployment a stable `deploymentId` and each replica a distinct `workerSlot`. Worker identity survives restarts; the reported build updates on upgrade. Heartbeats continue during long passes and idle polling while retaining failure/funding state. A missing role that has never started has no row: deployment supervision must also check the expected role inventory, not just existing heartbeat rows.

Decision reports record inherited economic/price defaults, seed-file SHA256, build, block evidence and transaction outcomes. Dashboard exact search supports token, splitter, job UUID, transaction hash or nonce. Exports are bounded to 90 days and 10,000 records per section; split larger exports. Queue/evaluation browsing is capped at 100 rows and reports truncation. Carry trends compare each asset separately between confirmed distributions; they are not dollar accrual or a processing SLA. Dashboard carry sampling is bounded to 2,000 rows and explicitly flags truncation. Operational growing-carry alerts evaluate all recent histories; validate query cost against the production workload. Never infer system-wide capacity from a quiet truncated dashboard sample.

`node tools/keeper/service/cli.mjs retention-plan` previews evaluation-detail pruning at `FEE_DETAIL_RETENTION_DAYS` (minimum 90). Apply only after backup and review with `FEE_RETENTION_APPROVED=1 ... retention-apply`. Active unresolved jobs retain their evaluation evidence; transaction and audit summaries are not deleted. No automatic startup pruning is enabled.

Local validation uses ordinary installed Foundry dependencies and relative remappings (`make -C contracts-ark setup`). Do not symlink the Foundry library directory from another worktree: absolute remappings change metadata and invalidate pinned CREATE2 fixtures even when contract logic is unchanged.

## Pre-push audit additions

Database connection configuration is now mandatory; libpq defaults are not an acceptable fallback. The API refuses identical status/control secrets. Creator processing history includes only attempts whose confirmed receipt has positive processing evidence; older records without that evidence remain unknown. A control response that cannot be confirmed is shown explicitly in the admin UI: inspect current state before retrying, since a timeout cannot establish non-execution.

Schema upgrade and restoration were exercised against the original Package1 schema. Keep the same one-primary/one-sender fencing rules during an application rollback; re-running old additive DDL is not a license to run both versions concurrently. See RELEASE_A_AUDIT.md for actual coverage and external gates.

### Discovery completeness and cold starts

Registry reads are paginated beyond500 launches. Authenticated pages persist before subsequent registry walking, so a later failure need not erase earlier observations. Failed Portal/launch reads must appear as run problems; a partial launch table is never proof of completed discovery. An interrupted run may retain its running record until operational reconciliation. Monitor completed runs/cursor progress as well as row counts. The live audit persisted four launches within a120-second probe but did not complete the cold registry walk; set no production capacity or startup-latency claim from this result. Benchmark with the actual inventory, provider and measured peak before rollout.

### Startup versus ordinary discovery

See DISCOVERY_FOLLOWUP.md. Start with sends paused, allow the exhaustive cold scan to finish, inspect reported problems and keep the anchored Postgres cursor. The observed cold scan took309.6seconds; the final warm service pass took69.1seconds. The discovery loop defaults to30seconds between completed passes unless `pollSeconds` is explicit. A changed anchor forces reconciliation; do not bypass it for speed.

Discovery stores tagged registry metadata for newly appended launches. The planner still refreshes detailed balances/safety/eligibility and rechecks before sends; registry-only rows cannot overwrite richer observations. Launch counts are anchored, shrink-reset and failure-retrying. Readonly batch pages must have the exact expected ABI offset/length and unique nonzero token addresses. A failed deployer nonce is retried, not skipped by the saved high-water mark.

Benchmark with `node contracts-ark/tools/keeper/service/discovery-benchmark.mjs OUTPUT.json [BLOCK]` and the configured read-only ARC_RPC_URL. Use separate databases, not just schemas, when running multiple test/shadow campaigns: role locks are database-wide. Public RPC errors recovered during the observed benchmark; validate combined role load/provider limits before enabling targets.

## Resumable history backfill and provider pacing

Run one additional `history` role alongside discovery/planner, using the same non-secret config and database plus read-only `ARC_RPC_URL`. From `contracts-ark`:

```sh
FEE_RPC_MIN_INTERVAL_MS=200 node tools/keeper/service/main.mjs history
```

This role never creates transaction jobs, loads a signer or broadcasts. A database role lock prevents duplicate history workers. Each pass attempts up to eight known holder histories or registered tokens with a recorded nonzero holder tracker, at most40,000blocks/four RPC log pages per token. Failed histories rotate by a separate persisted attempt timestamp; they cannot monopolize the front of the batch. Role result counts describe the selected batch, not completion of every history. Partial/unavailable batches report incomplete in worker monitoring. The existing poll interval applies (default60seconds).

The planner records launch/tracker metadata as it encounters tokens. The backfill worker can now create the first history checkpoint from that registered token when a first scan failed before saving; it also resumes existing checkpoints without rerunning all token metadata. A separate attempt ledger rotates failures even before a checkpoint exists. `bootstrapAttempts` counts starts/restarts from no usable prefix. Registry-only launches whose tracker has not been read still await planner metadata. Duplicate registrations are deduplicated by token, other chains and future discovery records are excluded, and malformed existing checkpoints are reported unavailable rather than silently reset. Keep sends paused during initial inventory/backfill and verify required histories have caught up before activation. An incomplete candidate history cannot produce a holder payment plan. Owed balances and current eligibility are still read fresh after history is complete.

Holder/collection checkpoints live in `fee_cursors` under `history:<chain>:...`; scheduling attempts live under `history-attempt:<chain>:...`. They are included in the existing database backup/restore. Canonical hashes are checked before reuse and persistence. Reorged prefixes are rebuilt; unavailable anchors fail closed. Concurrent stale writers cannot replace a longer canonical prefix. Future checkpoints are not reused after a rewind. No history checkpoint advances the full planner/discovery completion cursor.

`FEE_RPC_MIN_INTERVAL_MS` controls the **per-Rpc-instance** request spacing, defaults to200ms, and accepts integers1–60,000. It is not a global provider quota or a guarantee of throughput. Set it consistently across approved deployments after measuring the provider and aggregate load from discovery, planner, sender, monitoring and history workers. The effective value is included in run settings and keeper reports. The JSON config's similarly named field is not an override; startup records the actual environment-derived setting. No faster public-endpoint value was enabled in this work.

The general reader previously required at least333.2seconds for limited metadata categories at200ms. The fee-only follow-up below supersedes that bound. Full five-minute reevaluation remains unverified; provider capacity, historical catch-up, action evaluation and shared-role workload must be measured together before activation.


### Fee-only planning metadata

Current addition: fee-only records also omit launch-token `symbol`/`symbolUnreadable`. Use the token address as the stable identity; general reports retain fresh symbols. No quote/payout decimals or tracker/mode observation is omitted. The current read-only capacity/catch-up sequence is in `POTATO_RPC_REHEARSAL.md`; earlier timing figures below are historical.

Pinned observed planning and targeted revalidation record `metadataScope: "fees"`. These records intentionally omit launch-token decimals/total supply and hook bond status; they do not assert values for those report-only observations. The general keeper CLI still reads them. Quote/payout decimals and every fee-relevant target, mode and economic input retain their original reads. Do not use fee-worker health as certification of general bond status.

The earlier333.2-second general-reader metadata floor is historical. The current fee-only reader removes four report-only calls per ten/eleven-word hooked launch (two token quantities plus two hook observations). This reduces that limited-category202-launch lower bound to171.6seconds, not total runtime. Actual full-population planning, shared RPC load and production peak measurements remain release gates.


Worker failure details now include `failureKind` and, for a recognized RPC cause, `rpcCode` and `retriesExhausted`. These fields distinguish RPC failures from unclassified worker failures without storing provider messages, URLs, stacks or error data. A missing RPC code is unknown, not proof the provider was healthy. Full-planner benchmark failures include the same classifier; `completed:false` and missing completion cursors remain failures.


### Current capacity gate

`RPC_CAPACITY_GATE.md` records the current source-derived1,667required-request lower bound for metadata plus splitter state on the older202-token Portal6 population alone. At the default200ms pace that is333.2seconds before other required processing. The prior171.6/212-second figures are partial metadata bounds, not total runtime. Obtain a supported aggregate provider budget and validate completed warm full cycles before activation; increasing the public rate or treating isolated successful reads as full qualification does not satisfy the gate.
