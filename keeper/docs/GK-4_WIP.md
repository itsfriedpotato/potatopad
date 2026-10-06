# GK-4 implementation checkpoint — NOT final acceptance

Base GK-3 head88f5ddac; branchcodex/argus-gk4. This checkpoint unblocks GK-5 integration while the sole public-RPC/fork lane belongs to the Portal9 audit.

Implemented: persisted streaming queue with explicit floorEligible; normal/big/tail selection; per-pool drawdown; caps25/100/20 and$25; atomic reservations; pending-journal exclusion beyond cooldown; proof-aware durable action reconciliation; monotonic targetIDs; live canonical v3/v4 quote discovery; DefiLlama/24h lastgood fallback; locked-position quote reserve cap; rawtoken cap preserving cappedUSD0 while floorEligible remains true only with positive price/reserve evidence; action encoding and receipt topics; Census per40-launch onStates callback.

No dependency or migration changes. Source TickMath port retains GPL-2.0-or-later identifier of the repository source.

Offline:typecheck clean;24/24 GK3+GK4 targeted tests. Real quote replay:7 quotes,13 canonical pool observations plus verifiedUSDC accounting unit (14positive observations), block24484914. Historical census planner parity:5/5 independent cent-floor swarm targets (2collect,3distribute,0claim) included among3323recorded launches of179386deployment total.

Fork state is **incomplete**: a real collect succeeded at simulatedgas×150% with event proof;120%failed. Investigating possible gasrefund bound, not declaring rootcause yet. First chosen claim simulation returned TransferFailed(); distribute not yet reached. RPC work paused for prioritized audit. Full end-to-end sender/fork acceptance and two independent reviews are pending.

APIs: `new Census(store, reader, {onStates: async(states, block)=>...})`; `createQuotePricer(store,rpc,pin)`; `readLaunchPrice(rpc,launch,pin,quoteUsd)`; `enqueueState(planner,state,valuation,now)`; `dispatch({planner,registry,submit,priceNow},lane,now)`; `planner.reconcileJournal(now)` after sender ticks. Call `recoverReservations()` only during single-owner process startup before dispatch workers. All signing remains behind existing Lane.

## Offline follow-up

156/156 regression tests, zero skipped, passed after pending/reserved identity preservation, failed-big-action cadence and early40-row callback tests. Seven-quote runtime factory memoizes canonical discovery perasset/pin. Pending observations0→positive retain the same targetID, so another wallet cannot bypass the unresolved journal.

A **synthetic mechanism proof**, not live-deployment evidence, isolated the gas problem without using public RPC:20SSTORE clears; access-list simulation reports95,616 netgas; legacy120%limit114,740 runs out of gas;150%limit143,424 succeeds with96,896 netreceiptgas. Opcode-derived gross121,120 produces receipt exactly80% after refund. Access-list simulation itself is1,600grossgas cheaper than the legacy transaction (generated list is not attached to legacy sends).

References: [EIP-3529 refund cap](https://eips.ethereum.org/EIPS/eip-3529), [EIP-2930 access-list charges](https://eips.ethereum.org/EIPS/eip-2930), [EIP-2929 cold accesses](https://eips.ethereum.org/EIPS/eip-2929). Root coordinates correction of GK-2 gas accounting; simply increasing the configured multiplier is not claimed as a completed fix.

## Review-ready successor

This checkpoint history is superseded by `GK-4_REPORT.md`, `GK-4_REQUIREMENTS.md` and `GK-4_GAS_CORRECTION.md`. Three ARGUS action forks now proved, corrected refund/access-list gas model tested, same-pin independent parity5/5 recorded. Native-USDC limitations and full-population gap remain explicit.
