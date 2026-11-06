# Offline verification of the Potato checklist's commands (2026-10-06h)

Every command the checklist at the top of `HANDOFF.md` names, run on this Mac with Node 24.21.0 and Foundry 1.7.1,
against a scratch store and synthetic config under `$H` (a scratch directory; no key, no secret, no Arc contact).
The probes ran against a local `anvil --chain-id 5042` on a random port (`$ANVIL`), once directly and once behind a
local proxy that answers -32601 to `eth_simulateV1`. The API check ran `src/processes/api.ts` alone on the scratch
store. Nothing here ran against a Railway service or an Arc endpoint.

Synthetic config: `operations.json` `{apiTokenFile, port 18787, wallets [], webhookFile, sendControlFile}`,
`send.json` all false, `modules/p6p7.yaml` `mode: MONITOR, send: false, params: {}`, `KEEPER_CHAIN_ID=5042`,
`KEEPER_SEND=0`, two placeholder `KEEPER_RPC_URLS`.

*Note (run B10, 2026-10-21): a record of what ran then. Since run B9 item 1 every `handoff-check` refusal is named:
the `KEEPER_SEND=1` run below now prints `handoff check failed: SendNotOffError: first host run must use
KEEPER_SEND=0: KEEPER_SEND is 1 (…); inspect host config locally` (`HANDOFF.md` step 3.2).*

## Operator scripts

```text
$ node scripts/handoff-check.ts
{"chainId":5042,"endpoints":2,"modules":["p6p7"],"wallets":{"crank":0,"holder":0,"hub":0},"send":false}
[exit 0]

$ KEEPER_SEND=1 node scripts/handoff-check.ts
handoff check failed: Error; inspect host config locally
[exit 1]

$ node scripts/lane-resume.ts --wallet 0x00000000000000000000000000000000000000a1 --status
[]
[exit 0]

$ node scripts/lane-resume.ts --wallet 0x00000000000000000000000000000000000000a1 --fill-gap 7 --operator potato --reason "offline CLI check"
lane-resume failed: no nonce-gap alert is firing for this wallet at nonce 7; nothing to fill
[exit 1]

$ node scripts/lane-resume.ts --wallet 0x00000000000000000000000000000000000000a1 --cancel 1 --operator potato
lane-resume failed: no pending request 1 for this wallet
[exit 1]

$ node scripts/lane-resume.ts --wallet 0x00000000000000000000000000000000000000a1 --ack-nonce 7 --fill-gap 7 --operator potato --reason x
lane-resume failed: give --ack-nonce (resume) or --fill-gap (nonce gap), not both
[exit 1]

$ node scripts/lane-resume.ts --help
lane-resume failed: Unknown option '--help'
[exit 1]

$ node scripts/registry-quarantine.ts --list
{
  "quarantined": [],
  "pendingClears": []
}
[exit 0]

$ node scripts/registry-quarantine.ts --module p9 --list
{
  "quarantined": [],
  "pendingClears": []
}
[exit 0]

$ node scripts/registry-quarantine.ts --module p9 --token 0x00000000000000000000000000000000000000b2 --status
{
  "quarantine": [],
  "requests": []
}
[exit 0]

$ node scripts/registry-quarantine.ts --module p9 --token 0x00000000000000000000000000000000000000b2 --operator potato --reason "offline CLI check"
registry-quarantine failed: 0x00000000000000000000000000000000000000b2: this launch is not quarantined; nothing to clear
[exit 1]

$ node scripts/registry-quarantine.ts --module p9 --all --operator potato --reason "offline CLI check"
registry-quarantine failed: no quarantined p9 launch
[exit 1]

$ node scripts/lane-resume.ts --wallet 0x00000000000000000000000000000000000000a1 --ack-nonce 7 --operator potato --reason "offline CLI check"
lane-resume failed: no second-sender alert is firing for this wallet on this chain; nothing to resume
[exit 1]
```

## probe.ts

```text
$ KEEPER_RPC_URLS=$ANVIL node scripts/probe.ts --blocks 5        # exit 0; probes[0]:
{"outcome":"active","chainId":5042,"caps":{"logsMaxRange":10000,"logsMaxTopics":32,"logsMaxAddresses":100,"historyDepth":"full","batchMax":50,"canSend":false,"simulate":"supported","finalized":true},"incomplete":[],"notes":[]}
$ KEEPER_RPC_URLS=$NOSIM_PROXY node scripts/probe.ts --blocks 5  # exit 0
{"simulate":"unsupported","finalized":true,"incomplete":[],"snapshotUnsupported":["eth_simulateV1"]}
$ KEEPER_RPC_URLS=http://127.0.0.1:9 node scripts/probe.ts --blocks 5   # exit 1
{"error":{"name":"AllEndpointsFailed","message":"start: no endpoint is active on chain 5042 after 0 attempt(s): "}}
```

## finality-probe.ts

```text
$ SAMPLES=2 SPACING_MS=500 node scripts/finality-probe.ts out.json $ANVIL   # exit 0
http://127.0.0.1:$PORT chain=0x13b2 safe-gaps=[32,32] finalized-gaps=[34,35]
```

## /healthz and /status

```text
$ curl -sS -w '\nHTTP %{http_code}\n' -H "Authorization: Bearer $(cat $H/secrets/api-token)" http://127.0.0.1:18787/healthz
{"healthy":false,"unhealthy":["heartbeat:keeper-crank","observations-stale"],"heartbeat":[{"process":"keeper-crank","at":null,"healthy":false},{"process":"keeper-api","at":1791346211471,"healthy":true}]}
HTTP 503
$ curl -sS -w '\nHTTP %{http_code}\n' -H "Authorization: Bearer $(cat $H/secrets/api-token)" http://127.0.0.1:18787/status
{"at":1791346220419,"healthy":false,"unhealthy":["heartbeat:keeper-crank","observations-stale"],"heartbeat":[{"process":"keeper-crank","at":null,"healthy":false},{"process":"keeper-api","at":1791346211471,"healthy":true}],"observationsAt":null,"observationsStale":true,"portals":[],"wallets":[],"dailyBurnUsd":null,"ledger":{"tick":null,"publication":null,"feeCoverage":null,"transferCoverage":null},"sends":[],"successRate10m":null,"resolved10m":0,"lastSuccessfulSendAt":null,"alerts":[],"alertsFiring":0}
HTTP 200
$ curl -sS -w "\nHTTP %{http_code}\n" http://127.0.0.1:18787/healthz   # no token
{"error":"unauthorized"}
HTTP 401
$ node -e 'fetch("http://127.0.0.1:"+process.env.PORT+"/healthz",{headers:{authorization:"Bearer "+require("fs").readFileSync(process.argv[1],"utf8").trim()}}).then(async r=>console.log(r.status,await r.text()))' $H/secrets/api-token   # PORT=18787
503 {"healthy":false,"unhealthy":["heartbeat:keeper-crank","observations-stale"],"heartbeat":[{"process":"keeper-crank","at":null,"healthy":false},{"process":"keeper-api","at":1791346623115,"healthy":true}]}
```

## Telegram webhook test (checklist 1.5)

```text
$ node -e "<checklist 1.5>" $H/secrets/webhook-local.json    # url points at a local fake Telegram
telegram ok
$ node -e "<checklist 1.5>" $H/secrets/webhook-nochat.json   # no chatId
Error: webhook file: kind telegram and chatId required          (exit 1)
```

## Foundry

```text
$ cast wallet new --help
Create a new random keypair

Usage: cast wallet new [OPTIONS] [PATH] [ACCOUNT_NAME]
$ cast nonce --help
Get the nonce for an account

Usage: cast nonce [OPTIONS] <WHO>
  -B, --block <BLOCK>
  -r, --rpc-url <URL>
$ cast block --help
Get information about a block

Usage: cast block [OPTIONS] [BLOCK]
  -f, --field [<FIELDS>...]
  -r, --rpc-url <URL>
```

Not verified: the Railway CLI (`railway ssh`) and Railway dashboard settings (the CLI is not installed here and no
Railway deployment exists).
