# GK-4 planner, pricing and P6/P7 actions

Implementation ready for independent review; no push or deployment performed. GK-5 owns process/sender integration. GK-3 reviewed base is `88f5ddac`; initial GK-4 integration checkpoint `06bf0af8`, pending identity follow-up `3c305d4d`, shared P9 checkpoint merged at `6bc137ac`, gas correction `a9cbef26`. No new dependencies or GK-4 migrations.

## Measured populations and limits

- Real deployment tokenCount: P6 323 + P7 179,063 = **179,386**. Recorded bounded population: **3,323** (all P6 plus latest3,000 P7), block **24,482,332**, hash `0x899a1452982bd3593d3c6a7c3e3be32e4777ab73f39dbfa2fa32d4ecae97db05`. The other176,063 launches are outside acceptance evidence.
- Independent target comparator re-decodes **251 dRPC aggregate responses** manually, separately from production bucket/planner code. Same pin, same historical price inputs, reference swarm rules at a stricter common **$0.01** threshold: expected **2 collect,3 distribute,0 claim**; planned **5**, missing **0**. Original swarm default thresholds (collect$2,distribute/claim$1) select3 distributions, all included. `GK-4_TARGET_PARITY.json` records exact target addresses. This does not prove a positive claim opportunity at the cent floor.
- Current quote-source measurement at block24,484,914: all **7** configured quote assets had positive evidence, **13 canonical pool observations plus1 verified USDC unit**. `GK-4_PRICE_EVIDENCE_drpc.json`; first rate-limited source retained separately. USDC is an accounting unit after live decimals verification, not a claim of an external fiat-peg oracle.
- Local Anvil chain31337, real pinned state: **3 ARGUS-quoted action candidates**, collect/claim/distribute, all status1 with required event proofs; gas360,543/112,506/349,962. `GK-4_FORK_EVIDENCE_ARGUS.json`. Claim entry-point proof uses sub-cent credit, explicitly distinct from an actionable cent-floor claim target. No agent mainnet signatures or sends.
- Native-USDC fork differences remain: first claim returns TransferFailed in Anvil, but identical from/calldata/pin succeeds on real read-only dRPC; successful ARGUS control is also recorded. `GK-4_CLAIM_RPC_DIAGNOSTIC.json`. First USDC distribution's computed gas42,368,988 exceeds30M and is refused. Those cases are not reported as successful fork coverage.

## Behavior and integration

`Census` awaits `onStates(states,block)` after each40-launch read batch. GK-5 can enqueue/dispatch immediately while full discovery/read continues. Tail/full scans have distinct locks. Runtime must ignore older full-pass observations after newer tail blocks.

`Planner.enqueue` persists positive targets immediately, applies default$0.01 without a gas multiple, and preserves pending/reserved IDs even on zero observations. Normal ranks value/age; big distributes≥$5,000 have120s minimum spacing; tail ranks oldest. Durable per-token/kind cooldown survives successful deletion and later re-observation. Atomic reservations and pending journal membership prevent cross-wallet duplication. `recoverReservations()` is startup-only before workers. `reconcileJournal()` resolves by durable actionId and individual proved target IDs, never outer receipt status alone; missing events requeue. Oldest>$100 waiting>1h raises an alert.

Distribute gates compare fresh price with read price per pool only: normal3%/15min pause, big15%/10min. No quote-wide outage gate. Bundles allowFailure with caps25collect/100claim/20distribute; distribute>$25 goes alone. Claim event filters bind creator recipient. Existing sender owns nonce, simulation, gas, journal and receipt proofs.

`createQuotePricer` discovers canonical v3/v4 USDC pairs, verifies pool assets/fees, liquidity and reserve evidence, takes lowest positive observation, then DefiLlama, then persisted lastgood≤24h. Per-pin memoization avoids rediscovering each quote per launch. Launch price reads actual PoolManager slot0 through extsload and live decimals. Quote reserve uses the locked launch position's bounded principal as a conservative lower bound, excluding other liquidity and fees; it is not virtual liquidity or the singleton's aggregate balance.

Token USD=min(spot value, measured quote reserve,3×quote-side USD). Pure token-side cap can truthfully equal0; positive raw tokens with credible positive spot and reserve receive explicit `floorEligible`, permitting a dust crank without inflating metric USD. Missing price/reserve/RPC is not positive evidence. Parent approved this interpretation of R-DET-4/R-PRC-1. Historical constants are restricted to replay fixtures, not runtime pricing.

Gas correction is documented in `GK-4_GAS_CORRECTION.md`: refunds/access-list effects are corrected before margin; exact-gas legacy call checked before signing; P9 exact semantic preflight preserved. Local20-slot synthetic proof reproduces the old120% failure and corrected120% success. Synthetic evidence proves mechanism only.

## Validation and remaining acceptance

Typecheck passes. Full keeper regression suite **188/188** (including merged P9 tests), zero skipped. Independent offline parity script passes. Three real-state action forks have event proofs. Requirement/test map: `GK-4_REQUIREMENTS.md`.

Still required before outward handoff: two independent adversarial reviews, GK-5 integration testing, full-population census capacity evidence, native-USDC fork fidelity diagnosis or chain-native rehearsal, operational endpoint/keystore configuration. P9 has no measured live deployment in this slice. No claim of complete deployed end-to-end keeper operation.
