# GK-10 Portal 8 monitor and disabled failover

One live Portal at `0xeed7559b8a6abf64427dc41cb5cc6400109c5d93` reports **2,558 launches** at Arc block **24,492,888**, hash `0xdf79024579ac238f9b878ba0a01e80b52aedcf8346377476bc586ef55df6247b`. Ten serial read-only calls are retained in GK-10_LIVE_CENSUS.json. A nine-call sample resolves one actual escrow and records six positive balances at the same pin in GK-10_SAMPLE.json. One sample is not full-population coverage or live failover acceptance. No transactions, deployment or real signing occurred.

Source pin12535a83dcca186544c24bee689aa5e48f1502b7 is origin/feat/portal8-keeper; integration pin90bc8f5ef98d30c48c85cfed56dc313500ae94ae. GK-10_SOURCE_PINS.json records paths, byte counts and SHA-256 for seven Solidity sources and three legacy keeper modules. Portal, escrow and three executors have no diff between these references. Production team keeper code is not attested.

## Integration interface

`new P8Runtime(store, rpc, input, logger?)` requires RpcPool-compatible request and typed getLogs. Configuration requires portal, fromBlock and thresholds mapping quote addresses to positive raw-unit strings. Optional failover defaults disabled; enabling requires enabled:true, nonempty teamDecision and explicit per-quote floors. No unspecified dollar threshold is invented.

- discover(block, span=1000): one canonical atomic event page; verifies source launch tuple, token/escrow/locker, pool key/hash and executor bindings. Complete requires count equality plus cursor at requested block. Repeat bounded pages while catching up. Any count mismatch persisting five minutes warns. Reorg refuses and requires reconciliation.
- reader.followHolders(launch, block, span=1000): atomic canonical Transfer pages retain participants. Schedule bounded pages independently; candidates are reread through pendingOf before planning.
- monitor(block, now?): six raw fields per registered launch, at most hourly. aggregate3 uses allowFailure; partial/failed reads preserve values and warn. Positive balances unchanged/increasing for24 observed hours warn. Decrease, zero or observation gap over2h restarts the clock. Thresholds use raw quote units and verified decimals.
- snapshot(now?): returns registry coverage and quote-separated totals. Totals are null when any known launch lacks six fresh fields. Expose registry.complete alongside totals: partial discovery is not full coverage.
- plan(launch,wallet,block,mode='MONITOR',send=false): no actions unless config plus CRANK plus send enable failover. Requires complete current registry. Builds claimTreasury, buyAndBurn, buyAndAdd, buyAndLock, claimDividendsFor only. At most one executor and25 holder actions per launch pass. Known sizing errors permit bounded halving and one extra passing margin half; unknown errors never trigger guessed sizing.
- Register runtime.verifier under sender semanticVerifiers.p8. It binds intent to registered launch/calldata and requires positive emitter-bound event proof. Holder fallback to a different asset refuses. Stable target identities suppress already-pending journal targets. Root must enforce live failover gates on queued/retried sends as well as new plans.

Migration010 persists launch records, canonical cursors and observation clocks. Holder candidates reuse shared holders. No dependency changes.

## Requirement/test map

| Requirement | Focused test evidence |
| --- | --- |
| R-OBS-3 six fields/hourly/threshold/24h | Hourly skip, exact24h, decrease, errors preserve; restart/long-gap; recorded six-field replay |
| O5 off default, explicit decision | Mode/send/config/decision refusal tests |
| Permissionless failover | Five receipt proofs, emitter/recipient/calldata/fallback/zero mutations |
| Bounded sizing | Known error halve/margin and unknown fault refusal |
| Discovery/holders | Source tuple/pool binding; page atomic rollback and reorg refusal |
| Honest raw totals | Mixed quote isolation and stale-null snapshot |

Validation:10/10 focused tests and TypeScript check passed using Node24.21.0. Tests are synthetic mechanism checks except the recorded raw response replay. No full chain backfill, process wiring or live failover fork acceptance is claimed. Raw floors do not claim the legacy USDC-only100x-gas profitability calculation; price/gas integration remains an obligation before enabling failover. No actual threshold or team decision was supplied. Automatic P8 reorg rebuild is not implemented; canonical reconciliation is required before affected scans resume. Two independent reviews remain pending.

## Process integration

The crank now runs discovery and monitoring in independent loops. Monitoring reserves a rotating slice of 40 launches before reads every 30 seconds; failures cannot permanently starve later launches. The status API exposes quote-separated raw totals only with a complete, fresh registry and all six observations. Failover policy is re-read at every lane gate, including retries: disabling it or changing the recorded decision, floors or bindings revokes the cached plan until restart.

Treasury/executor actions use crank wallets. Portal8 holder pushes run only in the separate holder process when its optional `p8` policy flag is true, with the holder master, Portal8 send switch and live failover policy all required. The two planning scopes cannot cross. No active deployment configuration or team decision has been created.

Validation after integration: 12 Portal8 tests and 21 holder tests pass; TypeScript passes. These include bounded failed-source rotation, partial-registry status, and live policy revocation. Process integration is under independent review. Full live backfill and hosted acceptance remain open.
