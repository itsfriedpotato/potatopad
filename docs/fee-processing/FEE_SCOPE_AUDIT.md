# Release A fee-only reader audit

Local follow-up to `86d8f29933ced295392d28fbfe7e92a8de114752`. No push, deployment, production database or public transaction. Production contracts, frontend, admission policy and fee economics are unchanged.

## Change and trust boundary

Pinned observed full planning and targeted job revalidation now request fee-only metadata. The reader omits launch-token `decimals()` and `totalSupply()`, plus the two report-only `hook.bonded()` / `hook.bondBound()` calls on supported hooked revisions. Source inspection found these returned fields were only report observations, not inputs to fee planning. This is selective reading, not a cache or assumption that these fields are immutable.

Token symbols still come from chain, so operator labels remain available. Portal authentication, registry membership/shape/bounds, token and splitter tracker consistency, reward mode, quote/payout decimals, conversion configuration, prices, balances, history, simulation, routing and pre-send validation retain their reads and existing checks. The optimization does not change how launch-token prices are scaled by the pre-existing planner.

Records carry `metadataScope: "fees"`. Omitted observations have no value; they are never represented as false, zero, stale cached data or successfully measured. Fee-worker health does not certify general hook bond status. The legacy CLI, including report/send paths, retains the full metadata reader. The fee-only switch is used by `runKeeper` only for pinned read-only observers.

## Audit and remediation

Five new tests cover v3/v4/hooked fee-field parity; fresh tracker changes; refusal of unreadable tracker data; scope propagation across streamed pages and authenticated targeted reads; omission of hook report reads; and continued quote-decimal/splitter-tracker failure reporting. The hooked-page test compares all retained fields between readers.

The first full service run found an interface regression: targeted default reads received an extra `feePlanning: false` property. The default argument shape is now preserved; explicit fee scope is passed only when selected. No test was weakened to accept the changed default.

Benchmark review found its first canonical check used `Rpc.block()`, whose result does not contain a hash. Equality of two missing values was not evidence of canonicality. Those initial measurements are retained as unbound intermediate evidence only. The corrected probe requires a 32-byte hash from `eth_getBlockByNumber`, checks it before/after each reader, and checks identical anchors across both runs. Reader source hashes are also checked before/after. Provider errors are counted separately from distinct request payloads.

Final service suite: **106 passed, 0 failed, 0 skipped**, including disposable PostgreSQL/Anvil fixtures. Legacy keeper: **127 passed, 0 failed, 0 skipped**. The five new tests are included in106, not additional to it. No dependency change; earlier frontend/contract/container evidence remains prior evidence rather than a new run this turn.

## Total planning implications

For the previously verified202 distinct Portal6 tokens/hooks, the earlier limited-category lower bound was1,667requests. Removing four report reads per launch removes808requests, leaving859 and an ideal200ms pacing floor of `(859-1)*200ms = 171.6seconds` for those same limited categories.

**This supersedes the old333.2-second impossibility argument for the fee-only reader. It does not establish a five-minute complete planning cycle.** The calculation omits other necessary metadata, other Portals, history catch-up, action evaluations, pricing/simulation, canonical checks, latency, retries and other workers. Including the separately required splitter-tracker read for each of those202 launches raises even this partial metadata minimum to1,061requests/212seconds. Four-launch metadata timing cannot be extrapolated into complete-population or production-peak certification.

The next capacity gate remains a completed planner cycle with caught-up history, followed by shared-role load at the observed production peak and2xthat peak. Provider-budget/finality/settings inventory and hosted rehearsal remain Potato handoff inputs; no keys are needed for inventory. Default public pacing remains200ms. Release A remains a local review candidate with throughput unverified; Release B remains design-only.


## Final-source live comparison

Four Portal6 launches at block20729786; canonical hash `0x68162f95d349b9a28624859437935f5dde0ffba545bffa6a4d45b6352f49ee1d`. Both readers used separate pinned transports with default200ms pacing. All retained fields matched, including read problems (none). The source hash was unchanged throughout.

| Reader | Duration | Distinct request payloads | RPC attempts | Retryable errors | Transport failures |
|---|---:|---:|---:|---:|---:|
| General | 35.935s | 46 | 66 | 20 | 0 |
| Fee-only | 24.498s | 30 | 40 | 10 | 0 |

The16 distinct-read reduction is four omitted observations per launch. Timing is a single sequential pair of probes with provider retries, not p95 or an isolated provider-latency comparison. An earlier corrected attempt exhausted public RPC retries with error-32603 (`unreachable`); its log is retained as failed evidence. Initial probes with the defective hash assertion are explicitly unbound and not the final result. No failed read was converted into an empty launch or successful measurement.

Evidence and source manifest: `FEE_SCOPE_MANIFEST.json`; local artifacts under `outputs/ARGUS_FEE_RELIABILITY_2026-09-13/fee-scope/` in the Agent Mac workspace.
