# GK-4 requirement/test map

Evidence scope:3,323/179,386 real launches;251 independent response records;7 live quotes/14 positive observations;3 successful local real-state action forks. Synthetic unit cases are mechanisms, not deployed coverage.

| Requirement | Implementation | Evidence |
|---|---|---|
| R-PLN-1 immediate enqueue | core/planner; Census/read onStates callback | planner.test streaming40-before-nextchunk and callback failure; GK-5 owns runtime consumption |
| R-PLN-2 cent floor | Planner.enqueue, p6p7/planner | .009/.01 boundary, no gas-multiple; GK-4_TARGET_PARITY.json5/5 |
| R-PLN-3 normal/big/tail, age alert | core/planner | priority/age,120s cadence, durable cooldown after complete/reobserve, atomic reservation; alertOldest implementation |
| R-PLN-4 pool-local gate | PriceGate; runner.priceNow |3%/15% thresholds and unrelated pool unaffected; persisted pause |
| R-PLN-5 guarded P9 | separate P9 module | P9 semantic tests owned GK13; P6/P7 gate never applied by generic sender |
| R-SND-3/3b simulation/gas/proofs | core/gas, existing sender/verify, action topics | gas-refund/journal/P9 tests; real fork3/3 event proofs; refund proof |
| R-SND-4 bundles | p6p7/actions | caps25/100/20, distribute>$25 alone, distinct logs required |
| R-PRC-1 source priority | core/pricer, p6p7/quote-pricer, price | same-pin7quote wire replay, fallback24h expiry, lowest price and per-asset failure; live source fixture |
| R-PRC-2 token cap | tokenSideValue, locked-position reserve | reserve/3×quote cap, missing/zero/NaN, credible zero-USD dust exception, TickMath boundaries |
| R-DET-4 raw token opportunity | enqueueState | token-only mechanism with truthful0USD; unpriced/missing reserve withheld |
| GK0 GK-4 real fork actions | scripts/gk4-fork.ts | GK-4_FORK_EVIDENCE_ARGUS.json collect/claim/distribute proved; native-USDC limitations retained |
| GK0 swarm target superset | scripts/gk4-parity.ts | manual independent dRPC decoding, same block/hash, 2collect3distribute0claim all planned |
| Durable dedup/restart | core/planner journal correlation | pending beyond cooldown,0→positive identity, nonrecycled IDs, actionId reconciliation, reservations recovery |

Commands — local Mac, run from keeper directory (no remote connection):

```sh
cd '/Users/slabz/Desktop/Agent Mac/argus-gk/keeper'
PATH=/opt/homebrew/opt/node@24/bin:$PATH npm run typecheck
PATH=/opt/homebrew/opt/node@24/bin:$PATH npm test
PATH=/opt/homebrew/opt/node@24/bin:$PATH node scripts/gk4-parity.ts
```

Fork script requires coordination with the sole public-RPC/Forge lane; it only broadcasts to guarded loopback31337. No public-chain signer exists in these scripts.
