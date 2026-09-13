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
