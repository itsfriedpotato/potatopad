# GK-5 operations integration

The crank and API are separate Node 24 processes sharing a SQLite WAL database. The crank has independent census, tail, dispatch, gas, observation, and alert loops. Slow registry enumeration does not stop sender reconciliation or heartbeats. Portal 9 also follows configured DEX factories, recovers included crank scheduling from the journal, and exposes exact escrow balances grouped by quote asset.

## Configuration

Use the existing module YAML configuration and RPC environment documented in README. `KEEPER_OPERATIONS_FILE` names a JSON file with:

- `apiTokenFile`: a file containing an API bearer token of at least 24 characters.
- `port`: API listening port.
- `wallets`: explicit addresses with role `crank`, `holder`, or `hub`, and decimal-string `gasFloorWei`. At most one hub; duplicate addresses and the zero address are refused (AF-116). Crank-process keystores must match a unique crank or hub entry.
- `sendControlFile`: required when `KEEPER_SEND=true`. Its schema is shown in `deploy/send.json.example`, initially all false. This file and module YAML are read again before signing and broadcasting. Missing/malformed configuration fails closed. Changing an already running process's environment requires a restart; editing this JSON is the live stop mechanism.
- Optional `hubTopups`: `{ "enabled": true, "reserveWei": "..." }`; requires an inventoried hub. The effective sender floor is the maximum of the wallet floor, `KEEPER_GAS_FLOOR_WEI`, and hub reserve. Funding also reserves the configured worst-case transaction fee. Keep the `ops` live-send switch off unless funding is intended.
- Optional `rpc`: `{ "paidNodeHosts": ["<host>"] }` (AF-26b). Every `KEEPER_RPC_URLS` host must be `rpc.mainnet.arc.io` (AF-114: `rpc.drpc.mainnet.arc.io` is retired), one of these hosts, or a loopback IP literal (a local anvil); otherwise the crank, holder and ledger refuse to start with the critical `config-invalid:rpcHosts`, and `handoff-check` fails. Host names only; empty by default, like the deploy config's `rpc.paidNodeHosts` (AF-13).
- Optional `webhookFile`: JSON `{ "kind": "discord", "url": "https://..." }` or Telegram configuration supported by the alert engine. Files containing credentials are mounted read-only; URLs/tokens are redacted from logs.

Native-unit wallet thresholds follow the keeper PRD: crank below 8 refills to 20; holder below 20 refills to 35. Status labels native units as USD only on the configured Arc chain. Unknown balances never authorize a transfer. Stable hourly action identifiers and pending journal checks prevent ambiguous transfers from being repeated after restart.

## Process entrypoints and packaging

`src/processes/crank.ts` runs supported Portal 6/7 and Portal 9 modules; explicitly requested unsupported modules fail startup. `src/processes/api.ts` provides authenticated `/healthz` and `/status`. Both heartbeat every 30 seconds; either missing/stale heartbeat makes health fail at two minutes.

The Dockerfile uses Node 24.11.0 and the lockfile, runs as an unprivileged user, and copies only runtime files. Compose exposes API port 8787 on host loopback and shares persistent `/state` between processes. Its host configuration directory is `/etc/argus-keeper`; module paths in `keeper.env` must point under `/config`, and secret paths under `/secrets`. Each role sees only its own secrets (run B8): place the crank keystores and their password file in `/etc/argus-keeper/secrets/crank/` (`/secrets/crank/…` in `keeper.env`), the holder's in `/etc/argus-keeper/secrets/holder/` (`/secrets/holder/…`), the webhook file at `/etc/argus-keeper/secrets/webhook.json` and the API token at `/etc/argus-keeper/secrets/api-token`. The crank and holder containers get the webhook file and their own subdirectory; the API its token; the ledger the webhook file; `/config/secrets` is hidden in every container that mounts `/config`. The systemd template is an alternative for an operator-provisioned host with Node 24 at `/usr/bin/node`, application under `/opt/argus-keeper`, and writable state under `/var/lib/argus-keeper`. Do not run both supervisors against the same wallet/database.

Deployment to an actual host, production wallet provisioning, alert destination, and enabling sends are separate operational steps. No hosted instance was provisioned or funded by this implementation. Docker image execution is not yet verified in this workspace.

## Evidence and remaining scope

Combined integration run: 216 tests passed, 25 suites, zero failures/skips, including local Anvil 31337, crash/reopen, signing/broadcast pause, actual gas refill, floor refusal, funded-lane rerouting, and API process kill/restart. This run predates the later Portal 9 monitor module; final integration results supersede it.

Portal 9 has no supplied deployed address. Its action/state tests prove behavior against the pinned interfaces and local fixtures, not live acceptance. `/status` leaves aggregate USD escrow values null and exposes `escrowRawByQuote` only when all registered launches have observations less than one hour old; raw amounts from different quote tokens are never added. The separate holder process, event follower, other portal adapters, ledger, long-duration acceptance, and rehearsal remain later work items.
