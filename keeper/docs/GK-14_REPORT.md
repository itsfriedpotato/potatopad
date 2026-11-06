# GK14 — keyless Portal9 monitors

## Evidence boundary and source population

Base: `91ac67ee9454a5a6384d4a724d4f90faa01b748f` (GK13/O6). This change consumes the 11 full production ABIs in `keeper/abi/p9/SOURCES.json`, pinned to Portal9 source `3dab81aca0862be8262bc2c61ba117fe8b81d718`. Nine of those contract interfaces are monitored directly: IdentityClaims, CreatorRegistry, TakeoverDesk, Escrow, Token, LaneExecutor, TaxHook, FeeRouter and QuoteRegistry. Two event families are ingested directly (IdentityClaims.Claimed and Token.Transfer); canonical PoolManager.Swap is corroborating receipt evidence. No deployed Portal9 addresses were supplied to this run and no live census/RPC/notification was performed. Tests instantiate synthetic bindings; they prove mechanisms, not live coverage or the under-one-minute delivery acceptance.

Requirements read: Global Keeper PRD A7/O9; Portal9 PRD v2.24 §§8.2–8.4b; GK0 GK14. Actual pinned sources opened for liability, activity, application and bucket semantics. v4 PoolManager Swap and StateLibrary were opened from the checked-out v4 dependency. V3 harmonic liquidity follows upstream OracleLibrary.consult (`https://raw.githubusercontent.com/Uniswap/v3-periphery/main/contracts/libraries/OracleLibrary.sol`); deployments must explicitly bind reader addresses to supported implementations. TickMath BigInt arithmetic is adapted from the independently reviewed GK4 implementation at e26b8db4, preserving its GPL source attribution.

## Implementation / requirement audit map

| Requirement | Implementation | Meaningful automated evidence |
|---|---|---|
| A7/R-ID-11 identity Claimed visibility | Separate short-loop runner; head scan before independent historical scan; durable atomic cursor + alert + recipient history; event IDs deduplicate head/history | Head prioritized, replay deduplicated, cursor-write failure rolls alerts back, reorg hard-refuses |
| Large/unusual claims, no identity keys | Raw per-quote thresholds; changed recipient and unknown threshold warn; every claim recorded; no signing calls | Exact encoded Claimed vector, atomic failure regression |
| O9 current payees / activity / payout changes | Reads current payees, creator, identity key and canonical lastActive each pass; payee buys require canonical-pool buy Swap + positive Transfer in same transaction | Payout set replacement excludes former payee activity; plain payout is not buy; incomplete buy history cannot certify inactivity |
| O9 notice, lapse, contested | Reads pending applications/snapshot periods and isContested, persists derived timestamps and booleans | Notice boundary and contested snapshot |
| §8.4 backlog / empty bucket | Exact own-position depth and reference-price orientation; full immutable theta/2 CAP (not rounded group shares); group empty persists 30 minutes | Integer rounding, both currency orders, durable exact 30-minute boundary, unknown preserves condition; no ROOM alarm exists |
| §8.4b keeper ages | Included/proved P9 journal timestamp + completed monitor pass timestamp | Empty population refuses completion; stale clocks alert; per-target errors prevent pass completion |
| §8.4b router pending | Two legs per quote/constituent, exact raw persisted with configured threshold | Shared condition mechanism; unknown thresholds explicitly persisted as null and raise configuration warning |
| R-QR-4b price liquidity | Registered reader binding: V3/CL harmonic TWAP L or V4 current L; per-pool minimum; approved factory same-pair alternatives | Harmonic vector, V4 packed storage, missing reader refusal, factory approval/identity checks, strict config |
| R-QR-4b deeper alternatives | Enumerates explicitly configured V3 fees / CL tick spacings at the same block; confirms factory, token pair and approval; same reference window | Auto enumeration positive vector, unapproved factory omitted, unsupported schemas refused; atomic incomplete-pass regression |
| §8.4b daily solvency | ERC20 + 6909 held versus treasury + undrawn creator + forfeits + dividend surplus + token raw liability + BURN/LIQ/LOCK budgets | All liability components, 24-hour boundary, undercollateralization alarm |
| Durable state | Migration007 cursors/state/conditions/current-payee buy evidence | New monitor instance retains pending threshold, transactional rollback, cursor hash validation |

## Integration API

`createP9MonitorRuntime(p9.module, monitorConfig)` returns `{monitor, runner, identityPollMs}`. Keep config outside transaction `params` (which has its own strict schema). Schedule `runner.identity(confirmedBlock)` independently, never behind the launch pass. Schedule `runner.pass(confirmedBlock)` separately. Identity polling config must be 1..30000ms; operator RPC latency, confirmation depth and notification transport must additionally fit the <1 minute end-to-end target. A polling number alone is not acceptance evidence.

Required config fields: `identityClaims` address; `deploymentBlock` decimal string; `identityLargeRaw` and `routerPendingRaw` maps from asset address to positive decimal string; `maxTxAgeMs`, `maxPassAgeMs`, `identityPollMs` integer milliseconds; `identityHeadLookbackBlocks` decimal string (1..10000); `readers` mapping reader addresses to `{mode:'v3'}` or `{mode:'v4',manager}`; `priceFactories` array of `{factory,kind:'v3'|'cl',tiers:number[]}`. Unknown keys, duplicates, malformed tiers and unsupported adapters refuse startup. An explicit empty factory list provides no alternative discovery coverage.

Status integration reads `monitor.get('lanes:'+token)` for `{block,buy,liquidity,levels,depth,threshold}`, `monitor.get('solvency:'+token)` for `{at,block,held,owed}`, and `monitor.get('cto:'+token)` for activity and applications. BigInts persist as decimal strings. Sum raw balances only within the same quote; do not label heterogeneous raw sums as USD.

## Validation and remaining acceptance

Strict TypeScript passes. Fourteen focused GK14 tests pass. The broader run passes 165/165 tests across 22 suites (13 test files), zero skips/failures, in 10.34 seconds; log `/tmp/argus-gk14-tests.log`. Existing keeper tests were run separately with the shared store test excluded because that test currently asserts exactly six migration rows; migration007 makes seven. Root owns that integration expectation update. Initial sandbox execution blocked loopback listen and process inspection, so the unchanged broader tests require the local-test permission environment.

No notification delivery occurred. Root owns daemon scheduling and alert transport. Live monitoring requires actual Portal9 deployment bindings, approved factory/reader inventory, raw thresholds and RPC access. Generic open-ended/custom readers (including Algebra-specific readers) require a verified adapter; unsupported bindings fail explicitly. Configured V3/CL tiers are a bounded census, not a claim that every venue/tier exists. A historical buy scan advances 1000 blocks per pass; incomplete history remains unknown for inactivity and prevents declaring a complete pass. Reorgs fail closed pending reconciliation; there is no automatic canonical rollback. Full independent review rounds remain required before push.

## Independent R1 follow-up — payee-buy attribution

Parent found that a canonical Swap and any same-transaction payee Transfer could coexist without the payee receiving that swap's output. The original positive vector itself used a third-party Transfer sender, confirming the gap. The monitor now requires direct PoolManager-to-payee output, only canonical positive-output swaps in that receipt, and equality between aggregate direct token output and canonical swap output. It decodes the actual receipt transfers, not a detached getLogs transfer as proof. Third-party pushes, routed payouts and ambiguous/mixed outputs do not advance lastEffectiveActivity. They persist `uncertain-buy` separately; recent uncertainty keeps inactivity unknown rather than falsely declaring either activity or inactivity. This conservative monitor cannot certify routed buy attribution without a future verified trace/router adapter.

Focused suite now16/16, strict TypeScript passes. Added regressions: canonical buy to a stranger plus third-party push to payee; direct manager payout amount mismatch. Direct correctly accounted manager-to-payee output remains a positive control. No live claims changed; no notifications or RPC calls occurred.
