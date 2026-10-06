# GK-13 Portal 9 scheduling and semantic sender integration

2026-10-06. Local implementation for independent review; **not live Portal 9 acceptance**.

## Population and provenance

- **11 production ABIs, 18 action kinds, 2 crank groups, 4 skip reasons.** Counted from `abi/p9/SOURCES.json`, `src/modules/p9/events.ts`, and source-pinned LaneExecutor/Types. Contract source pin is `3dab81aca0862be8262bc2c61ba117fe8b81d718`; GK-12 verified every first-party compiler input against that git revision. ABI drift tests remain mandatory.
- **0 configured deployed Portal 9 instances in this delivery.** No Portal 9 network RPC was queried and no claim of live opportunity/coverage is made. Behavior vectors exercise the mechanism, not real launches. A configured address with no code refuses discovery.
- Native value integration used **one local Anvil**, disposable public Anvil accounts, no fork, and an actual recipient balance delta. No keys, broadcasts or contract operations on an external network. No Forge campaign.
- Base: GK-12 `ebfd96e7`, reviewed GK-3 core `1d2b72e5`, additive schema `24ca1dd6`. GK-3 module/GK-4/GK-5 integration remains parent-owned. Existing unrelated contract/tool directories were preserved.

## Changes

`persistence.ts` stores unique Portal index/token/pool identities, atomic page cursor and block anchors, holder membership plus canonical scan checkpoints, per-group next block/reason, and rotating creator epoch cursors. Holder membership keeps zero-balance former holders because they may retain dividends. A canonical hash change or count regression fails closed for operator reconciliation; there is no automatic destructive rewind.

`planner.ts` reads current budgets and buckets, separates BUY and LIQUIDITY, simulates from the intended wallet, and handles DUST/RATE/ROOM/BUCKET independently. RATE uses source K=10. BUCKET uses integer ceiling arithmetic and conservatively waits for the current cap to refill over source window1200; actual sizing stays on-chain. ROOM retries on the next head and simulation checks whether pressure cleared. A failed vault simulation never turns a deferred retryLock into useful work. Dividends use pendingOf, creators rotate all epochs including old ones, and every keeper wallet is checked against current creators/payees and visited historical payees. Keeper creator receipts require both activity flags false.

Treasury actions are independent: escrow push, claim redemption, unallocated distribution, and each router withdrawal. Basket constituent allocations are enumerated from QuoteRegistry, so exhausted basket balance does not strand constituent payouts. Expiry reads each application's PENDING status and snapshotted lapse. Desk router fees, native dust and supplied pool candidates have explicit preconditions. One action per transaction avoids ambiguous per-target completion.

`receipts.ts` persists exact semantic identity in the journal proof descriptor. CrankSkipped group/reason is durable **no-proof**, never completed work; deferred lock/basket/native payout events also remain incomplete. Each proof consumes a distinct matching log. Sender receipt hashes must match the queried journal hash. Restart without the semantic plugin cannot upgrade a P9 receipt to proved.

`simulation.ts` uses read-only `eth_simulateV1` with one next-block call, exact gas and log validation, no state overrides, and no eth_call-only fallback. Production sender plugin `createP9Verifier(rpc)` performs final-gas semantic simulation before initial and replacement signing. P9 sends reserve configured maxGas because gasUsed×margin can undershoot gasleft guards protecting capped vault/price calls. Funding re-check includes that ceiling. A semantic skip/defer at replacement cancels with zero value. Endpoint support is a deployment prerequisite, not established by offline vectors.

Shared native transfer extension: only explicit `ops/native-topup` actions carry positive native value. `nativeTopup(to,value)` binds recipient/value/empty calldata in its descriptor. Value is journaled durably, restored for replacements, and zeroed for cancellation. Receipt success proves only this exact signed transfer; arbitrary empty event proofs are not accepted. Gas funding requires balance ≥ gas cost + transferred value + configured reserve floor. Root config/ops scheduling integrates the floor; default zero preserves prior behavior.

## Requirement-to-evidence map

| Requirement | Code / executable evidence | Acceptance boundary |
|---|---|---|
| GK0 GK-13 discovery/restart | persistence/module; `persisted discovery index/pool/token uniqueness...`, holder canonical hash test | Synthetic SQLite/log vectors; no deployed registry |
| R-PLN-5 groups/reasons | planner cranks/reschedule; all four skip tests, RATE boundary and BUCKET ceil | No keeper price/sizing gate; real crank/vault gas pending GK-15/R13 |
| R-SND-3b exact completion | receipts; sender skip journal, restart missing plugin, final-gas preflight/cancel regressions | Synthetic P9 receipts, actual ABI decoding |
| R-CR-7 creator inactivity | planner assertWallets/creators; serialized claim flag/caller/leg checks and epoch rotation | All configured wallets/current payees; historical epochs checked as visited |
| Dividends / holder sets | Transfer membership, pendingOf; sold-out holder regression | Full historical scan from explicit deployment block required |
| Treasury / basket / blocked leg | planner treasury; constituent withdrawal regression; deferred evidence inherited GK12 | Full contract chain canary not yet run |
| CTO expiry | PENDING=1, snap.lapse test | Synthetic snapshot boundary |
| Pool marking O6 | planner markPools validates supplied candidate factory, allowed list, token registration, exclusion and simulation | Automatic four-schema follower implemented; configured factory deployment/source verification remains required |
| Optional bond refresh | GK12 ABI/event catalog; no automatic scheduler | Disabled, optional policy not inferred |
| Native topup/floor | topup/gas/sender/journal; actual Anvil recipient delta + replacement, negative/mismatch/floor boundaries, zero-value cancel | Local-only integration; production topup cadence root GK5 |
| R-SND-3 final gas | sender P9 ceiling + createP9Verifier; exact gas RPC vector + missing-preflight refusal | `eth_simulateV1` availability and real contract deployment pending |

## Runtime integration contract

`createP9Runtime({rpc,store,params,wallets,maxGas})` returns `{module,store,reader,deploymentBlock,verifier}`. Register `semanticVerifiers: {p9: runtime.verifier, ops: nativeTopupVerifier}` on sender lanes. Plain `p9Verifier` handles proof decoding only and deliberately cannot authorize P9 sends without final-gas preflight.

Strict params:
- nonzero addresses `portal`, `executor`, `router`, `creatorRegistry`, `desk`, `lineControl`, `quoteRegistry`;
- `deploymentBlock`: decimal string;
- `floorRaw`: quote **and basket constituent** address → positive decimal string, supplied by configured pricing/floor policy;
- optional `creatorEpochPage` integer1..100, default2. Unknown fields refuse startup.

On a confirmed block, call `module.discover(block,100)` until caught up, then tail it each pass. `store.launches()` gives the persisted population. For each launch run `module.followHolders(launch,deploymentBlock,block)` before `module.plan(launch,wallet,block,poolCandidates?)`. Dispatch returned single actions through that wallet's Lane. `refused` contains simulation non-completions/errors. `module.receipt(action,receipt,launch)` applies skip/executed schedules; fresh planning also re-reads state. Keep stable targets/action IDs or parent queue reservations to avoid concurrent duplicate dispatch. P9 does not write the shared planner `targets` table.

## Validation and remaining work

Node24 strict TypeScript passed. Core checkpoint full keeper suite: **157 tests,25 suites,157 pass,0 fail,0 skipped** (includes local Anvil and existing SIGKILL/property coverage); log `/tmp/argus-gk13-final-tests.log`. New GK13 files contain18 focused tests; inherited GK12 contains10.

Still required: independent R1/R2 reviews before push; parent daemon/config integration and cross-module tests; deployment address/code/source confirmation, confirmation policy and actual endpoint simulation support; GK-15 seven-launch rehearsal; actual-vault R13 integration. This is a tested implementation slice, not a declaration that GK-13/GK-15 live acceptance is complete.


## O6 factory-event ingestion extension

Population: **4 opened upstream factory event schemas**, matching the four pinned Portal9 VenueKind values; **0 deployed factories queried**. Sources are the official [Uniswap V2 v1.0.1 interface](https://raw.githubusercontent.com/Uniswap/v2-core/v1.0.1/contracts/interfaces/IUniswapV2Factory.sol), [Uniswap V3 v1.0.0 interface](https://raw.githubusercontent.com/Uniswap/v3-core/v1.0.0/contracts/interfaces/IUniswapV3Factory.sol), [Slipstream CL interface at f8717faa](https://raw.githubusercontent.com/aerodrome-finance/slipstream/f8717faaae6e6717db3c8e3850149c01a79c0603/contracts/core/interfaces/ICLFactory.sol), and [AlgebraV1 interface at 789384bc](https://raw.githubusercontent.com/cryptoalgebra/AlgebraV1/789384bc5084dd694f3d1e189250491086e44653/src/core/contracts/interfaces/IAlgebraFactory.sol). `abi/p9/FACTORY_SOURCES.json` records the full minimal event ABI, ABI SHA256 and topic for each. This is coverage of these exact event schemas, not every fork sharing a lookup function.

`factories.ts` checks each explicitly configured factory against current LineControl approval **and kind**, scans both indexed token orderings, rejects foreign/removed/out-of-range/malformed logs, checks canonical block anchors before and after scans, and saves pool candidates plus checkpoint atomically. Per-factory **per-token** cursors prevent a newly discovered launch from inheriting an older launch's cursor and missing its historical pools. Each tick scans at most one configured chunk per token/factory. Candidate rows survive worker restart and remain safe to re-read; Token.isExcluded and final semantic simulation prevent repeated completed marks. Pool identities remain subject to Token.markPool's on-chain factory lookup confirmation; event discovery alone cannot authorize a mark.

Migration005 is a byte-identical dependency copied from parent64e9aad1 (SHA256 `fce41a58d40503aa83609f44a0808f82b09ddd5a58de80cea40c7270280b0c13`). Migration006 adds the durable candidate queue.

Additional runtime param: `dexFactories: [{address, kind, fromBlock}]`, optional empty by default. `kind` is exactly `v2`, `v3`, `cl`, or `algebra`; `fromBlock` is a decimal string identifying the historical scan start. Use the verified factory deployment block to include counterfactual pools created before a token launch. Wrong schema/kind bindings refuse; omission means factory watching is disabled, not an empty live acceptance pass. Runtime returns `factories`; call `await runtime.factories.tick(confirmedBlock)` and pass `runtime.factories.candidates(launch.token)` to `module.plan`.

Five focused tests cover ABI/topic pins, all four schema decoders, both token orderings, persistent replay/deduplication, late-discovered launch history, approval/kind mismatch, foreign/removed events, reorg refusal, and injected checkpoint failure proving queue/cursor rollback. Full suite after this extension: **162/162 tests,25 suites,0 fail,0 skipped**; `/tmp/argus-gk13-o6-tests.log`. Strict typecheck passed. Parent GK4 gas correction is concurrent and not included in this worktree's evidence.
