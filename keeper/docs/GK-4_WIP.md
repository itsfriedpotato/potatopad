# GK-4 implementation checkpoint — NOT final acceptance

Base GK-3 head88f5ddac; branchcodex/argus-gk4. This checkpoint unblocks GK-5 integration while the sole public-RPC/fork lane belongs to the Portal9 audit.

Implemented: persisted streaming queue with explicit floorEligible; normal/big/tail selection; per-pool drawdown; caps25/100/20 and$25; atomic reservations; pending-journal exclusion beyond cooldown; proof-aware durable action reconciliation; monotonic targetIDs; live canonical v3/v4 quote discovery; DefiLlama/24h lastgood fallback; locked-position quote reserve cap; rawtoken cap preserving cappedUSD0 while floorEligible remains true only with positive price/reserve evidence; action encoding and receipt topics; Census per40-launch onStates callback.

No dependency or migration changes. Source TickMath port retains GPL-2.0-or-later identifier of the repository source.

Offline:typecheck clean;24/24 GK3+GK4 targeted tests. Real quote replay:7 quotes,13 canonical pool observations plus verifiedUSDC accounting unit (14positive observations), block24484914. Historical census planner parity:5/5 independent cent-floor swarm targets (2collect,3distribute,0claim) included among3323recorded launches of179386deployment total.

Fork state is **incomplete**: a real collect succeeded at simulatedgas×150% with event proof;120%failed. Investigating possible gasrefund bound, not declaring rootcause yet. First chosen claim simulation returned TransferFailed(); distribute not yet reached. RPC work paused for prioritized audit. Full end-to-end sender/fork acceptance and two independent reviews are pending.

APIs: `new Census(store, reader, {onStates: async(states, block)=>...})`; `createQuotePricer(store,rpc,pin)`; `readLaunchPrice(rpc,launch,pin,quoteUsd)`; `enqueueState(planner,state,valuation,now)`; `dispatch({planner,registry,submit,priceNow},lane,now)`; `planner.reconcileJournal(now)` after sender ticks. Call `recoverReservations()` only during single-owner process startup before dispatch workers. All signing remains behind existing Lane.
