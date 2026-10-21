# Example configuration files

Copy each file, drop `.example`, and replace every placeholder. No file here holds a secret or a deploy value:
addresses of the form `0x00…08xx` (Portal 8) and `0x00…09xx` (Portal 9) are placeholders, and so is every block number
`0`. `test/examples.test.ts` loads every file below through the keeper's own validators, so they cannot go stale.

| Example | Copy to (Railway, HANDOFF 1.3) | Validated by | Placeholders to replace |
|---|---|---|---|
| `deploy/operations.json.example` | `/state/config/operations.json` (`KEEPER_OPERATIONS_FILE`) | `operationsConfig` | the paths for your layout; `wallets[]`; `rpc.paidNodeHosts` (the paid node's host only: no scheme, port, path or key). Add `p9MonitorFile`, `holderFile`, `ledgerFile` only when that file exists: `holderFile` starts the holder, `ledgerFile` the ledger |
| `deploy/send.json.example` | `sendControlFile` | `SendControl`, `handoff-check` | none. Every switch is present and `false`: a missing key is not a switch-off, it is refused by name |
| `config/modules/p6p7.yaml.example` | `<KEEPER_MODULES_DIR>/p6p7.yaml` | `loadConfig` | none (`params` must stay `{}`) |
| `config/modules/p8.yaml.example` | `<KEEPER_MODULES_DIR>/p8.yaml` | `p8Config` | `portal`, `fromBlock`; failover fields when AF-25's failover goes on |
| `config/modules/p9.yaml.example` | `<KEEPER_MODULES_DIR>/p9.yaml`, **after Portal 9 deploys** (P9-H1) | `createP9Runtime` | every address, `deploymentBlock` and `floorRaw` from the deploy output. `bondRefresh` stays off |
| `deploy/p9-monitor.json.example` | `p9MonitorFile` | `createP9MonitorRuntime`, `parseTwapGuard` | every address and `deploymentBlock`. **Deploy-day measurements, not defaults:** `twapGuard.band` (`warnBps`, `criticalBps`; AF-29 has no default band), `identityLargeRaw` and `routerPendingRaw` thresholds, `priceFactories` tiers, `twapGuard.venues` |
| `deploy/webhook-telegram.json.example` | `webhookFile` | `validateWebhook` | `REPLACE_WITH_BOT_TOKEN`, `chatId` |
| `deploy/webhook-discord.json.example` | `webhookFile` | `validateWebhook` | the webhook id and `REPLACE_WITH_WEBHOOK_TOKEN` |
| `deploy/holders.json.example` | `holderFile` | `holderPolicy` | each portal's start block (`0` here; it must cover that portal's tracker history). The two addresses are Portals 6 and 7, the only ones accepted |
| `deploy/ledger.json.example` | `ledgerFile` | `ledgerPolicy` | `output` (a `.js` path on the state volume); `legacy` and `v3` must match the ledger modules |

JSON has no comments, so the deploy-day values in `p9-monitor.json.example` are marked here, not in the file. The webhook
files are secrets once filled in: keep them in the secrets directory (Compose: `/etc/argus-keeper/secrets/webhook.json`).
