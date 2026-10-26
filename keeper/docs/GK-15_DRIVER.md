# GK15 local Portal9 keeper driver

## Population and scope

Source rehearsal templates in argus-portal9-w3 contain five admitted quotes (USDC,EURC,cirBTC,WETH,ARGUS) and two baskets (USDC/EURC andUSDC/ARGUS). *(Note, 2026-10-25, keeper run B12: that was the template of 2026-10-06. The deploy population is now six quotes at deploy, USDC, EURC, cirBTC, XAUM, ARGUS, GBPA, with WETH admitted later by the Safe, plus the two baskets: eight canary launches, nine once WETH is admitted. The driver takes the count from the deploy config.)* There are zero newly deployed Portal9 launches in this implementation run. The current preparation template Safe is zero and retained predicted artifacts reference an older Safe; the driver correctly refuses those until the local rehearsal regenerates them. No Forge or public RPC was used for this slice.

Four focused tests and TypeScript check pass. A disposable local Anvil runs on chain5042 with its public default account0. One manually assembled EVM fixture emits TreasuryPushed: the actual production Lane, GasPlanner, P9 exact-gas simulation and receipt verifier sign/broadcast/prove it. Replacing its code with a silent STOP causes refusal before another journal entry. A second fixture exposes zero launchCount through the actual production discovery path: the full driver refuses before signing, with unchanged keeper nonce. Synthetic URL/identity tests refuse nonloopback endpoints, client/chain drift and unapproved RPC mutations. These tests prove mechanisms, not seven real Portal9 duties.

## Entry point and safeguards

`scripts/rehearse-p9.ts` exports runRehearsal(options), plus bounded local transport/driver helpers. CLI arguments are RPC, deployment config, predicted addresses, deployment block, SQLite path, report path, passes. *(Note, 2026-10-25, keeper run B12 item 4: an optional eighth argument names the canary manifest contracts run A12's `tools/portal9-deploy bundle` writes at deploy step 12.2; otherwise `PORTAL9_CANARY_MANIFEST`, which `tools/portal9-rehearsal` exports, else `portal9-canary-manifest<variant>.json` beside the predicted file, the `.anvil` one in a rehearsal. When a manifest exists the launches expected are its `canaries`, a skipped or dropped canary not among them; without one, the config's admitted quotes and baskets as before. A manifest of another chain, Safe or config is refused: its quotes must be this config's, its tokens the launches found on this deployment.)* Passes1..300; between passes the driver mines10 local blocks at1second each. It never starts Anvil, deploys contracts, funds wallets, impersonates authorities or reads private-key files. The only signing identity is Anvil's public account0, required to equal configured keeper and differ from the actual Safe creator.

Only literal HTTP127.0.0.1:port URLs are accepted. Transport has a fixed endpoint and refuses redirects. Anvil client and chain5042 are checked before constructing the signer, before every signature and every raw broadcast (including retries). Local mining is separately guarded and capped20blocks per call. No unguarded transaction RPC method is exposed through the pool. Signature guard observations print only client and chain, not signed bytes or keys.

The driver compares generated prediction Safe/vault against actual rehearsal config, then uses production createP9Runtime/P9Module discovery and planning. It requires exactly seven actual launches and exactly one each of the five quotes plus two configured constituent sets. *(2026-10-25 note: the count and the sets are the canary manifest's when one exists, else the deploy config's admitted quotes and baskets; eight today, keeper run B12 items 3 and 4.)* Every creatorOfRecord must equal the configured nonzero Safe; production assertWallets also rejects current/historical keeper payees. Basket floors are added only after reading their actual on-chain addresses/parts. Floors are one raw unit for this local functional exercise, not a production economic policy.

Actions pass through production Lane, Journal, WalletLease, GasPlanner and createP9Verifier. Included transactions count only with proved semantic events. Silent no-ops refuse. Production receipt reconciliation preserves crank scheduling. Holder candidates come from actual Transfer backfill from the explicit deployment block. Each pass replans all launches; later passes permit treasury redeem/distribute/withdraw dependencies to progress. Refused actions remain recorded rather than becoming success. SQLite retains transaction evidence across driver exits; an unresolved prior transaction blocks a new run pending explicit resolution.

Report completed=true means the requested bounded passes ended, not GK15 acceptance. Reports contain discovered launches, per-action outcomes/hashes, refusal reasons, journal verdict counts and per-launch counts for five duty categories. Zero duty counts are not passes. No fake complete label is inferred from an empty plan. Final reports are written on ordinary errors; transaction journal remains the durable evidence if the process is killed.

## Exact root wiring still needed

1. Run the revised w3 rehearsal standins, then predict and deployment/configuration steps. Preserve real local Safe creation proof and regenerate predicted addresses after Safe/vault creation. Existing stale predictions must not be reused.
2. Record the actual local deployment block from a deployment receipt, fund public Anvil account0 using the existing local-only gas step, and complete seven canary launches/trades/convergence *(2026-10-25 note: seven was that template's five quotes plus two baskets; the count is the deploy config's, eight today)*. The keeper remains distinct from Safe creator. Stop any other sender using account0.
3. Replace the old Forge CanaryPortal9Crank invocation for this acceptance pass with this driver. Use a fresh rehearsal SQLite path and report path, and the w3 generated config/prediction files. The driver does not edit those files.
4. Run enough explicit bounded passes to exercise available duties. Inspect actual positive proof counts per launch and global router actions. Creator-claim, dividend, treasury, buy/liquidity and basket constituent obligations need explicit evidence; missing opportunity is not successful acceptance. Identity recovery/CTO, delayed lock and other edge duties need separately prepared opportunities/tests.
5. Review the report and retained DB, then continue the Safe-only rehearsal stages. Do not treat later Safe creator claims returning zero after keeper payouts as independent positive payout evidence.

Machine: local Mac. Connect by opening the project directory first. The deployment-block variable must come from the actual local receipt; this command intentionally refuses if it was not supplied. The w3 rehearsal wrapper derives it from the successful Stage B receipt automatically and passes `REHEARSAL_KEEPER_ROOT` when this code lives in its separate worktree.

```sh
cd '/Users/slabz/Desktop/Agent Mac/argus-portal9/keeper'
: "${PORTAL9_DEPLOYMENT_BLOCK:?set from actual local deployment receipt}"
PATH=/opt/homebrew/opt/node@24/bin:$PATH node scripts/rehearse-p9.ts \
  http://127.0.0.1:8545 \
  '/Users/slabz/Desktop/Agent Mac/argus-portal9-w3/docs/portal9/deploy/portal9-deploy-config.anvil.json' \
  '/Users/slabz/Desktop/Agent Mac/argus-portal9-w3/docs/portal9/deploy/portal9-predicted-addresses.anvil.json' \
  "$PORTAL9_DEPLOYMENT_BLOCK" \
  /tmp/argus-gk15.sqlite /tmp/argus-gk15-report.json 30
```

Root owns integration and two independent reviews. Full fork execution waits for the audit lane release. Arc native-USDC stand-in and MockLockVault limitations remain those of the rehearsal; this driver cannot remove them. No hosted rollout, public transaction or seven-day availability was demonstrated.
