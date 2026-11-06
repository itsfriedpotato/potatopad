# GK-3 requirement / evidence map

All code paths below are under `keeper/`. Verification population is **323/323 P6 + 3,000/179,063 P7**, block **24,482,332**, chain 5042. The fixture is a full P6 census and a P7 tail; it is **not** a full P7 census. Both providers read the same block hash.

| Requirement | Implementation | Test/evidence |
|---|---|---|
| R-REG-1 persisted immutable registry | `src/core/registry/index.ts`; launch rows and index identities committed atomically with cursor | restart opens SQLite without any RPC; immutable-field, repeated-page, same-count replacement rollback tests |
| R-REG-2 gap >5 min | `Census.checkGap`, persisted first observation, firing/resolved alert row | gap timer test; delivery belongs to GK-5 |
| R-REG-3 metadata | `buckets.QUOTES`, seven quote assets, explicit decimals + price source | cirBTC 1e8 = one token; missing price stays unknown |
| R-DET-2 allowFailure / chunking | `core/rpc/multicall.ts`, 400 cheap /40 collect, explicit caller, fixed block, only eth_call | 81 collect calls→3 requests; short aggregate response retried three times then thrown; persistent subcall failures remain null |
| R-DET-3 tail/full | `Discovery.run(false)` newest3000; `Census.tick`90s; separate `Census.fullCensus` daily/initial/head-gap | persisted cadence and head-gap failure tests; separate locks permit tail while full pass runs; incomplete full read does not advance daily checkpoint |
| R-DET-4 token-side visibility | `readStates` reads token balance/accounted/creator-credit; summary counts positive token unallocated | token-only pitfall test; pricing/capping is GK-4, not claimed here |
| §7.2 five buckets | current eth_call balances, quote leg sorted by numeric token address; holder reserve uses tracker payout asset; principal excluded from backlog | pitfall test; exact 3,323-row wire replay; independent dRPC decoder arithmetic delta $0 for each bucket |
| Historical swarm parity | original10 census JSONL rows, source log has21 census rows; ARGUS .014 from start.cfg | derived three historical summary buckets each within $1 after original rounding; no claim historical source had holders/principal |
| Probe -32012 | `docs/probe-2026-10-06*.json` | NOT VERIFIED: HTTP429 at every attempted topic count including1; ladder already had10; no guessed classifier change |

`LaunchRegistry.Launch` is a **P6/P7 shape**, despite its core location. Portal9 requires an adapter/separate shape; no cross-module compatibility is asserted.

Startup uses `Census.restored()` to read SQLite only. GK-5 must schedule `tick(pin, now)` and `fullCensus(pin, now)` independently, and call `markHeadGap()` after follower discontinuities. A lost full pass leaves `full_at=NULL`, so a restart retries it. A new gap during a running full pass survives completion. Replaced enumeration indices hard-refuse; automatic canonical reorg replacement is not implemented.

`summary.complete` concerns availability/valuation of the **five quote/payout buckets** only. It does not certify token-side USD pricing or full deployment coverage. The saved prices are fixed historical reference values, not live market observations. GK-4 supplies live prices and caps token-side value against pool quote reserves.
