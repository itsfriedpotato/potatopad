# Example configuration files

Copy each file, drop `.example`, and replace every placeholder. No file here holds a secret or a deploy value:
addresses of the form `0x00…08xx` (Portal 8) and `0x00…09xx` (Portal 9) are placeholders, and so is every block number
`0`. `test/examples.test.ts` loads every file below through the keeper's own validators, so they cannot go stale
(`config/keeper.env.example` is loaded by `test/config.test.ts`).

| Example | Copy to (Railway, HANDOFF 1.3) | Validated by | Placeholders to replace |
|---|---|---|---|
| `config/keeper.env.example` | not a file on Railway: the service's variables (HANDOFF 1.4; Compose: `/etc/argus-keeper/keeper.env`) | `loadConfig` | the paths for your layout (Railway: 1.4's values, e.g. `KEEPER_DB_PATH=/state/keeper.sqlite`, `KEEPER_MODULES_DIR=/state/config/modules`); `KEEPER_RPC_URLS` with the paid node first, as a sealed variable. 1.4 also needs `KEEPER_OPERATIONS_FILE` and `PORT`, which this file does not set (Compose sets the first itself). The signer variables stay commented out for the SEND=0 run |
| `deploy/operations.json.example` | `/state/config/operations.json` (`KEEPER_OPERATIONS_FILE`) | `operationsConfig` | the paths for your layout; `wallets[]`; `rpc.paidNodeHosts` (the paid node's host only: no scheme, port, path or key). Add `p9MonitorFile`, `holderFile`, `ledgerFile` only when that file exists: `holderFile` starts the holder, `ledgerFile` the ledger |
| `deploy/send.json.example` | `sendControlFile` | `SendControl`, `handoff-check` | none. Every switch is present and `false`: a missing key is not a switch-off, it is refused by name |
| `config/modules/p6p7.yaml.example` | `<KEEPER_MODULES_DIR>/p6p7.yaml` | `loadConfig` | none (`params` must stay `{}`) |
| `config/modules/p8.yaml.example` | `<KEEPER_MODULES_DIR>/p8.yaml` | `p8Config` | `portal`, `fromBlock`; failover fields when AF-25's failover goes on |
| `config/modules/p9.yaml.example` | `<KEEPER_MODULES_DIR>/p9.yaml`, **after Portal 9 deploys** (P9-H1) | `createP9Runtime` | every address, `deploymentBlock` and `floorRaw` from the deploy output. `bondRefresh` stays off. `crankSkipRunAlert` (run B13: the run of on-chain crank skips before `skip-run:p9:<target>`, default 5, 2 to 1000) keeps its default unless M decides otherwise |
| `deploy/p9-monitor.json.example` | `p9MonitorFile` | `createP9MonitorRuntime`, `parseTwapGuard` | every `0x00…09xx` address and `deploymentBlock`. **Deploy-day measurements, not defaults:** `twapGuard.band` (`warnBps`, `criticalBps`; AF-29 has no default band), `identityLargeRaw` and `routerPendingRaw` thresholds, `twapGuard.venues`. **Production values already in the file (run B11, 2026-10-25):** `priceFactories` is Arc's Uniswap v3 factory (`0xf0db…3918`, tiers 100/500/3000/10000), Aerodrome CL factory (`0xb89D…1d03`, tick spacings 1/10/50/100/200/2000) and the Uniswap v4 PoolManager (`0x8366…0951`, `kind: "v4"`, no tiers: its hookless QUOTE/USD pools come from its `Initialize` logs, read from `v4FromBlock` `"1948056"`, the PoolManager's first block on Arc (run B12, 2026-10-25): a production value, the one-time backfill's start; the keeper resumes it from its persisted cursor after a restart); the `0x00…0932` reader placeholder is the v4 reader bound to that manager. The route-monitor keys keep their defaults unless the Safe decides otherwise: `warnRatio` 1.5 (`p9:price-liquidity-warn` under `warnRatio` × `minLiquidity`; refused unless above 1), `routeThinUsd` 30000 (whole dollars a candidate must hold for `p9:route-thin`), `routeCheckBlocks` 600 (a quote's route is checked at most every this many blocks) |
| `deploy/webhook-telegram.json.example` | `webhookFile` | `validateWebhook` | `REPLACE_WITH_BOT_TOKEN`, `chatId` |
| `deploy/webhook-discord.json.example` | `webhookFile` | `validateWebhook` | the webhook id and `REPLACE_WITH_WEBHOOK_TOKEN` |
| `deploy/holders.json.example` | `holderFile` | `holderPolicy` | each portal's start block (`0` here; it must cover that portal's tracker history). The two addresses are Portals 6 and 7, the only ones accepted |
| `deploy/ledger.json.example` | `ledgerFile` | `ledgerPolicy` | `output` (a `.js` path on the state volume); `legacy` and `v3` must match the ledger modules |

JSON has no comments, so the deploy-day values in `p9-monitor.json.example` are marked here, not in the file. The webhook
files are secrets once filled in: keep them in the secrets directory (Compose: `/etc/argus-keeper/secrets/webhook.json`).
