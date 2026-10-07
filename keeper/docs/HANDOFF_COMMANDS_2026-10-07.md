# Hand-off commands added 2026-10-07, run offline

Node 24.21.0, a scratch directory `$H` with a synthetic SEND=0 config and scratch store; no RPC endpoint, no key, no
Railway. The bootstrap mode itself cannot run on this Mac (`service.ts` requires `/state`): it is covered by
`test/handoff-fixes.test.ts` (a harness that runs `runBootstrap` as a child process) and, once CI runs, by the
`image` job. The webhook URL in `$H/webhook.json` holds the placeholder `TOKEN`.

## handoff-check with a Telegram webhook file without chatId (H-1)
```
$ node keeper/scripts/handoff-check.ts
handoff check failed: OperatorConfigError: webhook file: telegram requires chatId (a numeric chat id such as -1001234567890, or @channelname); inspect host config locally
[exit 1]
```
## same, with chatId; and with KEEPER_BOOTSTRAP=1 in the shell
```
$ node keeper/scripts/handoff-check.ts
{"chainId":5042,"endpoints":1,"modules":["p6p7"],"wallets":{"crank":0,"holder":0,"hub":0},"send":false}
[exit 0]
```
```
$ node keeper/scripts/handoff-check.ts
{"chainId":5042,"endpoints":1,"modules":["p6p7"],"wallets":{"crank":0,"holder":0,"hub":0},"send":false}
[exit 0]
```
## --help (first lines) and exit codes
handoff-check: exit 0
probe: exit 0
finality-probe: exit 0
lane-resume: exit 0
registry-quarantine: exit 0
reorg-alert-clear: exit 0
store-backup: exit 0
store-restore: exit 0
## reorg-alert-clear (H-2), scratch store with one synthetic firing loop alert
```
$ node keeper/scripts/reorg-alert-clear.ts --list
[
  {
    "key": "p9-reorg-loop:discovery:0xportal",
    "first_at": 1,
    "last_at": 1,
    "count": 1,
    "kind": "discovery",
    "subject": "0xportal",
    "recoveriesInWindow": 0,
    "refusing": false,
    "admitsAgainAt": null
  }
]
[exit 0]
```
```
$ node keeper/scripts/reorg-alert-clear.ts --key p9-reorg-loop:discovery:0xportal --operator m --reason short
reorg-alert-clear failed: --reason must say what was reviewed (at least 8 characters)
[exit 1]
```
```
$ node keeper/scripts/reorg-alert-clear.ts --key p9-reorg-loop:discovery:0xportal --operator m --reason offline transcript review
{
  "cleared": "p9-reorg-loop:discovery:0xportal",
  "auditId": 1,
  "recoveriesInWindow": 0,
  "refusing": false,
  "admitsAgainAt": null,
  "note": "the guard admits recoveries again; the alert re-fires only on a new refusal"
}
[exit 0]
```
```
$ node keeper/scripts/reorg-alert-clear.ts --audit
[
  {
    "id": 1,
    "at": 1791352426425,
    "action": "reorg-loop-alert-clear",
    "subject": "p9-reorg-loop:discovery:0xportal",
    "operator": "m",
    "reason": "offline transcript review",
    "detail": "{\"alert\":{\"severity\":\"critical\",\"first_at\":1,\"last_at\":1,\"count\":1,\"sent_at\":null},\"guard\":{\"recoveriesInWindow\":0,\"refusing\":false,\"admitsAgainAt\":null}}"
  }
]
[exit 0]
```
## store-backup / store-restore (F-5)
```
$ node keeper/scripts/store-backup.ts --out $H/backups/t.sqlite
{
  "path": "$H/backups/t.sqlite",
  "bytes": 483328,
  "sha256": "e382264133b930bcfa001f110a2a2b86f758ec3c97f457e458836cc44fa757b2",
  "integrity": "ok",
  "migrations": 19,
  "at": "2026-10-07T05:53:46.558Z"
}
[exit 0]
```
```
$ node keeper/scripts/store-restore.ts --verify $H/backups/t.sqlite
{
  "integrity": "ok",
  "keeperStore": true,
  "migrations": 19,
  "latest": "019.sql",
  "chainIds": []
}
[exit 0]
```
```
$ node keeper/scripts/store-restore.ts --from $H/backups/t.sqlite --target-unreadable
store-restore failed: --target-unreadable is accepted only in bootstrap mode (KEEPER_BOOTSTRAP present in this environment)
[exit 1]
```
```
$ node keeper/scripts/store-restore.ts --from $H/backups/t.sqlite
{
  "restored": "$H/keeper.sqlite",
  "from": "$H/backups/t.sqlite",
  "sha256": "d4edc1712b1a7cdd4dd9ea60bd7c981b10ecb5835fdafa1085a9112d711a2a5b",
  "integrity": "ok",
  "migrations": 19,
  "movedAside": [
    "$H/keeper.sqlite.pre-restore-20261007T055346Z",
    "$H/keeper.sqlite.pre-restore-20261007T055346Z-wal",
    "$H/keeper.sqlite.pre-restore-20261007T055346Z-shm"
  ],
  "note": "start with KEEPER_SEND=0 first; any lane that sent after this backup was taken halts with second-sender (expected): follow HANDOFF step 5"
}
[exit 0]
```
