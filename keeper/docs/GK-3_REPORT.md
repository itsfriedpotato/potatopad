# GK-3 report — persisted P6/P7 registry and census

**Code implemented; bounded live verification passed. Full-deployment P7 census acceptance remains unverified.**

Date: 2026-10-06. Branch `codex/argus-gk3`, base `gk/2-sender` at `6a579407`. Core commit `1d2b72e5`; module/evidence commit is the next commit containing this report. No push, PR, merge, mainnet signature, broadcast, or Forge invocation. Runtime Node24.21.0; dependency changes **none**.

## Real population and measured coverage

`tokenCount()` on thirdweb and rpc.mainnet.arc.io independently returned **P6=323, P7=179,063** before implementation. The pinned recording repeats both counts at block **24,482,332**, hash `0x899a1452982bd3593d3c6a7c3e3be32e4777ab73f39dbfa2fa32d4ecae97db05`.

- Full P6: **323/323** launches.
- P7 tail: **3,000/179,063** launches, indices176,063–179,062 inclusive.
- Combined: **3,323/179,386**, leaving176,063 older P7 launches **not verified**. No extrapolation to the full deployment.
- Primary: thirdweb,254 recorded RPC calls (251 aggregate calls plus chain/head/header).
- Independent: dRPC,251 aggregate calls; same pin/header; manually decoded ABI words and separately written arithmetic, no imports of production registry/read/bucket modules.

| Bucket | Primary USD | Independent absolute delta | Acceptance margin |
|---|---:|---:|---:|
| Collectable | 4.3620589568703885 | 0 | $1 |
| Unallocated | 30.453606018865777 | 0 | $1 |
| Creator credit | 0.13104817738169197 | 0 | $1 |
| Holder reserve | 437.87323175086044 | 0 | $1 |
| Parked principal (not backlog) | 6.791924097937031 | 0 | $1 |

Prices are **fixed historical swarm-reference inputs**, explicitly labeled in the recording. They establish arithmetic parity, not current market USD. **2,946** sampled launches had positive unallocated launch-token amounts; GK-4 must value/cap those. The five quote/payout buckets all decoded and had known valuation metadata in this sample; `summary.complete` does not certify full economic coverage.

## Implementation

- Atomic immutable registry rows, contiguous portal cursor, and unique index/token bindings in SQLite. Failure or replacement rolls back the entire page. Restart `Census.restored()` uses the store only.
- `getTokens` pages200; exact11-word launches; creator/locker/hook/splitter/quote; splitter rewardTracker; tracker payoutAsset; hook poolId.
- Tail newest3,000 every90s; separate daily/initial/head-gap full runner. Full and tail locks are independent. A failed/incomplete full pass retries; checkpoint invalidation makes crashes retry; newly detected gaps during a running full pass survive.
- Multicall3 `aggregate3`, every subcall `allowFailure=true`, pinned block and explicit outer from,400 cheap/40 collect limit. Empty/partial aggregate response retries three times then throws. Persistent individual read failures remain null with failure labels, never silently zero.
- Five buckets, numeric quote-leg ordering, quote decimals/source table for all7 currencies, token-side raw amounts, principal excluded from backlog. Unknown metadata/price remains unknown.
- Durable >5-minute registry-gap alert detection; delivery is GK-5.

`LaunchRegistry.Launch` is P6/P7-specific. P9 needs its own adapter; sharing the store does not imply identical schemas.

## Probe result

Authorized probe saved as `docs/probe-2026-10-06.json`. rpc.mainnet.arc.io verified chain5042 and batch50; its getLogs range probe hit HTTP429 on all retries. A minimal single-block control at32,10,1 topics also returned HTTP429/-32005, recorded in `docs/probe-2026-10-06-topics.json`.

Therefore **-32012 text/topic cap was not measured**. The ladder already includes10. No speculative code classification change. The independent census initially tried arc.io but its header request became rate limited; dRPC completed.

## Tests and review

- GK-3 suite: **13/13**; exact replay of all3,323 recorded launches and251 aggregate calls.
- Full keeper regression: **142/142**, zero skipped (including existing2,000-send property and25 SIGKILL checks). `tsc` clean.
- Archived swarm: source log contains21 real census rows; first10 copied verbatim. Golden reconstructs three reported buckets using original start.cfg ARGUS_USD=.014 and source defaults, all within$1 despite rounded currency summaries. It does not invent historical holder/principal fields.
- Review R1 identified an index-binding weakness: a repeated page could certify a larger cursor. Fixed by `registry_positions`, unique module/token and immutable module/portal/index mapping. Regression proves repeated-page and same-count reorg replacement refusal and rollback. Parent coordinates independent R2 before any outward handoff.
- Initial full regression in sandbox failed on blocked loopback listeners/process inspection; the authorized local-only run passed. This was an execution-permission issue, not ignored failing tests.

Requirement/test map: `docs/GK-3_REQUIREMENTS.md`. Raw outputs: `docs/gk3-test-output.txt`, independent summary JSON, two gzipped wire fixtures.

## Recorded artifacts (bytes / SHA-256)

| Artifact | Bytes | SHA-256 |
|---|---:|---|
| `test/fixtures/census-2026-10-06.json.gz` | 2,406,546 | b710d609df9f791cbf9801dd8efee9b49d248e58e65b94b73b668662df5545bd |
| `test/fixtures/census-independent-2026-10-06.json.gz` | 1,775,805 | 7fe2ee4c7969447985b92c760e127bd2056c5b6c9cd89069a42dc7a143d345a1 |
| `test/fixtures/swarm-census-golden.json` | 10,208 | 3d91c8f5b431b81b40486fa5ba7d319ed092f2b822b5768f2053ce693b01161a |

## Remaining acceptance / integration

1. Full179,063-launch P7 census + independent comparison has not run. `scripts/census.ts <output> --full` supports it; keep separate from this bounded result. Paid RPC historical-state/rate capability remains H18.
2. GK-5 schedules both runners independently and wires follower gaps/alerts. Constructor performs no chain calls; no process supervisor is added here.
3. GK-4 provides live price fallbacks and token-side pool-reserve caps; this run exposes raw values only. No action planner/sender added.
4. On an enumeration replacement/shrink the registry fails closed. Automated canonical reorg rollback is not implemented; reconciliation policy is H22.
5. Re-measure the arc.io topic error once the endpoint serves the minimal control (H20).

No user decision blocks continued code integration. These are explicit acceptance limits and downstream items, not a request for keys or mainnet authorization.
