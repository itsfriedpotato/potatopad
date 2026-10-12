# Portal 9 audit: findings list (complete, 2026-10-07)

Started 2026-10-07. Read-only review: nothing pushed, signed or broadcast.

| PR | Branch | Audited head |
|---|---|---|
| #143 contracts, deploy tooling | `codex/argus-portal9-integration` | `0105ca95` |
| #144 site, indexers, claim monitor | `codex/argus-portal9-site` | `b3fdee41` |
| #142 Global Keeper | `codex/argus-gk5` | `419eed02` |

**All 7 reviewers are done:** launch and swap core, fees and rewards, pricing, identity and admin, deploy tooling, keeper, and site. Every check is closed.

**Totals:** 6 High, 23 Medium, about 39 Low, plus F1 and a few Info items.
- The contracts are in good shape: 0 High, and only 1 Medium (PRICE-1, a config fix). CORE-3 was tested and downgraded to Low (FEES-7).
- The risk sits in the keeper cutover (4 High), the deploy signing flow (1 High) and the site deploy plan (1 High).

## Start here: the fix order for tonight

1. **Decide first:**
   - D1, DEPLOY-5 and DEPLOY-6: never use the treasury Safe `0x1D79` as Portal 9's team or buyback wallet, and take USDC out of runbook §7's A4 forward;
   - F1 / Q-28-1: keep the runbook's 150k rule, or make it the on-chain floor.
2. **Never deploy #144 onto `argus-web` (H1).** Give Portal 9 its own service, or port it into arguspad.
3. **Keeper cutover blockers, all needed before the cutover:**
   - KEEP-2 (stopgap: `KEEPER_MAX_GAS=15000000`);
   - KEEP-50 and KEEP-52 (Portal 8 dividends);
   - KEEP-53 (Portal 8 buybacks);
   - KEEP-54 (the alert flood that fails C.4);
   - KEEP-73 and KEEP-74 (the blind health check);
   - KEEP-1 (the treasury `split()` duty);
   - KEEP-3 (the shared key and the swapBack owner);
   - KEEP-4 (a real send rehearsal);
   - KEEP-70 and KEEP-72 (Railway variables: `RAILWAY_DOCKERFILE_PATH`, `RAILWAY_DEPLOYMENT_DRAINING_SECONDS=30`);
   - KEEP-30 and KEEP-31 (RPC failover).
4. **Deploy tooling, before the mainnet deploy:**
   - DEPLOY-1's `verify-batch`, plus an out-of-band anchor sheet with the SafeTx hashes. This also covers DEPLOY-2, 3 and 4. Use the same approach as today's treasury-split owner bundle.
   - DEPLOY-9 (the RPC key leak);
   - DEPLOY-15 and DEPLOY-17 (bind the approved config);
   - DEPLOY-10 (gas limits).
5. **Contracts and config:**
   - PRICE-1: config only, price EURC and ARGUS from the TWAP alone;
   - FEES-7 (was CORE-3; Low): an exact-debit check in the escrow's `_pay`. Cheap hardening.
6. **Site, before Portal 9's site ships:**
   - SITE-30 and SITE-31 (split getLogs on refusal);
   - SITE-50 (claim-monitor rules);
   - SITE-1 (proxy hops = 2);
   - SITE-4 (events API limits);
   - SITE-3 (correct the handoff's `argus-keeper` premise).

Each reviewer's full notes and repro tests are copied to the Desktop folder `portal9-audit-details`.

## Background and reviewer notes

Since the handoff's cited heads (`d2e7467e`, `2a9b75f2`, `2da61d50`), all three PRs changed docs only (spec v2.28, runbook §6.3, soak result).

The contract sources (`contracts-portal9/src`) are unchanged since the internal audit's verdict (`git diff f6989e76 0105ca95`, empty). The deploy scripts did change after it: `Portal9ArcConstants.sol` (+153), `Portal9DeployBase.sol` (+277), and the Canary, DeployLine, DeployPortal and SafeBundle scripts. That is the least-reviewed code, and the deploy reviewer has it.

**ARGUS as a quote:** ARGUS's 1% tax applies only to transfers to and from its main pool `0x6a3b`. No launch or swap path moves ARGUS through that pool. An escrow dividend payout to the pool can, but only matters after an outside donation (FEES-7, was CORE-3).
- The fees reviewer confirmed on a mainnet fork that ARGUS has no on-chain dividend tracker (`dividendTracker()` = 0x0). Normal Portal 9 ARGUS flows (PoolManager to escrow or router, payouts, settles, distribute, withdraws) are exact to the wei (`test/audit-lead/fees/FeesArcFork.t.sol`, 4/4).
- The payout-to-the-pool question (CORE-3) was tested on a fork and downgraded to Low (FEES-7).

**Launch and swap core: DONE.** 0 High, 0 Medium, 2 Low. Its escrow candidate CORE-3 was downgraded to Low after a fork test (FEES-7).
- Clean:
  - exact pulls with no refunds needed;
  - no quote left behind;
  - both unlock callbacks reject outside callers;
  - one mint, seeded into the pool;
  - pause reaches launches only;
  - no native value in core;
  - `tx.origin` only in the snipe list.
- Not covered: the real vault, and the executor's buyback economics (it relied on the internal audit's fork evidence).

**Keeper (#142): DONE.** 4 High, 10 Medium, 15 Low, after removing the duplicate KEEP-71.
- Clean:
  - no viem transport, so retries don't multiply;
  - JSON-RPC batches only in the startup probe, which handles both of Infura's refusal shapes;
  - `eth_simulateV1` fails closed;
  - gas comes from `eth_createAccessList`, so the last call isn't starved by design;
  - no double-send path in the journal;
  - one USDC balance, with no double count;
  - a balance check before every signature;
  - the USDC log filter includes `0xffff…fffe`.
- Not covered: anything on Railway; live QuickNode support for `eth_simulateV1`, `eth_createAccessList` and the `pending` tag; real gas drift; real Portal 8 throughput.

**Site (#144): DONE.** 0 new High (SITE-2 adds to H1), 6 Medium, 10 Low.
- Not covered:
  - `argus-keeper`'s production logs (the read was refused; your command is in SITE-3);
  - #144's PnL keeper changes;
  - a Docker build of the supervisor;
  - QuickNode's real getLogs cap;
  - the TradingView chart under the new CSP;
  - a re-audit of the trade and launch money paths;
  - the SDK's routes.

**Pricing, basket, Zap and TakeoverDesk: DONE.** 0 High, 1 Medium (PRICE-1), 1 Low plus F1, 1 Info.
- No price that decides money can be moved within one block on the configured routes. The v4 pool can block a launch, but never set its price.
- The Zap, Basket, BasketFactory and TakeoverDesk had no new findings. 8 repro tests pass, with the fork tests at Arc block 24,788,436.
- Not covered: the hook's bond-latch math, and a re-measure of TWAP manipulation costs.

**Fees, hook and rewards: DONE.** 0 High, 0 Medium, 0 Low, 6 Info.
- The hook's deltas balance in all four swap shapes, and every callback accepts only the PoolManager.
- Fee rounding leaks and traps nothing, and the dividend coverage check can't falsely revert.
- The FeeRouter matches the brief: 8,000 by default, Safe-only setters, permissionless withdraw.
- FEES-1: the dust sweep's 100k-gas stipend has about 15× headroom. A real Safe 1.5.0 proxy on Arc needs 6,665 gas, which closes the "not measured" risk in DR-D-07.
- FEES-4 (Info, optional fix): an escrow can't recover anything except its quote token. Wrong tokens or force-sent value stay there forever. The fix would be a sweep to the router.
- It tested CORE-3 on a fork and downgraded it to Low (FEES-7). It also logged FEES-8 (Info).

**Deploy tooling: DONE.** 1 High, 6 Medium, 10 Low.
- The deploy script changes made after the internal audit only tighten the gate, and the (j) full rehearsal exercised every changed check.
- The code-hash checks are fine. They run only in forge's local simulation before broadcasting, and Arc's EXTCODEHASH opcode returns the real hash anyway (a read-only probe on mainnet matched every pinned value).
- The "empty code hash" we had noted is specific to `cast codehash`, which uses `eth_getProof`, and Arc refuses that call.
- Clean:
  - CREATE2 front-running;
  - no procedure relies on `cast wallet sign --no-hash`;
  - `0x1D79` can't be used as `addresses.safe`;
  - none of the accepted items is worse than stated.
- Not covered: no forge or fork runs.

**Identity, creator registry, locker, LineControl and factories: DONE, 0 High, 0 Medium, 2 Low.**
- Clean: the EIP-712 domain, nonces, expiry, signature malleability, signer order and duplicates, rotation races, recipient binding, the locker (no withdraw, approve, permit or 1271 path), CREATE2 salts and squatting, and one-shot inits.
- 13 repro tests pass.
- Not covered: the real Redbullish vault, and the real MetaMask and Coinbase delegate bytecode on Arc.

**Legend.**
- **Severity:** High (funds or control at risk), Medium (breaks a feature, or a risk under plausible conditions), Low (hardening, clarity).
- **Status:** CONFIRMED (a repro test or trace) or PLAUSIBLE (read from the code, not yet reproduced).
- **Format:** each item gives file:line at the audited head, the failure scenario, and a suggested fix.


---

## Decisions for you (cross-cutting)

- **D1. Portal 9's team wallet vs the treasury split.**
  - Runbook §1 row 7 lets `teamWallet` be a Safe. If the Portal 9 team wallet, or any Safe that receives Portal 9 USDC, is the Portal 8 treasury Safe `0x1D79…767f`, the new 80/20 add-on splits that USDC again. The team's 20% would become about 4%, with 16% more going to the dev wallet.
  - Canary funding, sell-back proceeds or refunds that land in `0x1D79` get split too.
  - **Fix:** use a different team Safe for Portal 9, or accept the double split knowingly. Before any Portal 9 batch spends from `0x1D79`, put the add-on's `split()` first in the same batch.
  - **The deploy reviewer confirmed it**, as DEPLOY-5, DEPLOY-6 and DEPLOY-7 below. No committed config or batch hard-codes `0x1D79`. Setting `addresses.safe` to `0x1D79` is already refused by the gate's checks for an enabled module and for nonce 0.
- **D2. Keeper cutover vs the treasury split.**
  - The Global Keeper cutover stops the old keeper (keeper8). The automatic `split()` call after Portal 8 treasury claims was going to live in keeper8.
  - If the cutover happens first, splits stop being cranked. No funds are lost, but USDC sits unsplit in the Safe until someone calls `split()`.
  - **Fix:** add the `split()` crank to the Global Keeper's Portal 8 path, as a cutover prerequisite. Otherwise, skip the keeper8 change and crank by hand until then.

## High

- **H1. #144 would deploy the old ark-web app over the live site.** CONFIRMED (read).
  - **Where:** `ark-web/DEPLOYING.md:28-68` (`railway service argus-web`, then `railway up`) and `:201-211` (the indexers and a volume inside `argus-web`).
  - **Scenario:** argus.world's `argus-web` service runs the separate `itsfriedpotato/arguspad` app, with its `src/` layout. #144 builds the Portal 9 pages, APIs and indexers in `ark-web`, an older app in the ArgusPad repo. Following DEPLOYING.md replaces the live site with ark-web: chat, filters, buybacks and everything else shipped there would disappear.
  - **Also:** a Railway volume forces one instance. Production `argus-web` runs 1 instance today (it ran 4 in September), so a volume would block scaling out again.
  - **Fix:** port the Portal 9 pages, APIs and claim views into `arguspad`. Run the four indexers as their own Railway service with the volume, never inside `argus-web`. Rewrite DEPLOYING.md to match.
  - **It would also break live callers, not just pages** (SITE-2). CONFIRMED (route lists from both trees: arguspad `7fbd22d4` vs ark-web `b3fdee41`).
    - Wallets: the live site gives wallets `https://argus.world/rpc` (arguspad `src/lib/contracts/rpc-endpoints.ts:42`), and every wallet that added Arc through the site, plus Privy embedded wallets, polls it forever. ark-web has no `/rpc` route, so all of them would get 404.
    - PLAUSIBLE: the chat worker, and probably the SDK, read `/api/board`, `/api/tokens/[address]/*` and `/api/health`, and none of those exist in ark-web. The SDK's routes weren't checked.
    - arguspad's healthcheck path is `/api/health`, so if the service settings carry it, ark-web would fail every health check.
    - The keeper and the integrations call no site API.
    - **Shared environment variables mean different things.** `ARC_RPC_URL`, `PINATA_JWT`, `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` exist in both apps.
      - arguspad keeps its keyed server RPC in `ARC_RPC_URL_SERVER` and treats `ARC_RPC_URL` as a public default (`src/lib/contracts/chains.ts:22`, `rpc-endpoints.ts:96`).
      - ark-web uses `ARC_RPC_URL` as its keyed server endpoint (`lib/rpc.ts`).
      - On `argus-web`, ark-web's server reads would go to arguspad's public value, possibly `argus.world/rpc` itself, which ark-web doesn't serve.
    - **The setup steps alone change the live site:** `railway volume add`, then 14 `railway variables --set` commands, all run on the live `argus-web` before any ark-web code is uploaded. The volume forces one instance with downtime on every redeploy, and each variable set redeploys the live arguspad site.
    - **Fix, more specifically:** never `railway up` ark-web to `argus-web`. Give Portal 9 its own service, such as `argus-portal9`, on its own domain or path. Port the pages and APIs into arguspad if they must live on argus.world.
- **KEEP-50. After cutover, Portal 8 dividend claims mostly fail, silently.** High for operations: no funds are lost, but holder dividends stall. CONFIRMED (unit test).
  - **Where:** `keeper/src/modules/p8/runtime.ts:147-149` throws "P8 failover registry incomplete" unless `cursor('launches').block` equals the holder's own head block. `keeper/src/processes/holder.ts:91-96` reads its own `eth_blockNumber`.
  - **Scenario:** only the crank writes the launches cursor, about once a second. Arc makes a block every ~0.5 s, so the holder's block matches the cursor only about 1 time in 3 to 6.
    - Every mismatch throws, and the loop backs off up to 60 s.
    - A success sends only ONE `claimDividendsFor` per tick, after ~100 sequential reads.
    - Result: a few thousand claims a day, against the old keeper's ~17,305 a day.
    - Nothing alerts, and `/healthz` stays green. The 72 h shadow cannot catch it, because at SEND=0 the gate returns before the check runs.
    - The shipped test always plans at the cursor block, which hides the bug.
  - **Fix:**
    - Plan at the crank's committed cursor block, accepting a cursor within K blocks of head.
    - Batch several claims per tick across the idle holder lanes, using multicall `pendingOf` reads.
    - Alert after N consecutive holder-loop failures.
  - **Confirmed twice:** a second keeper reviewer found it independently as KEEP-71, with its own harness: block 100 equal to the cursor plans, blocks 101 and 102 throw. It adds two fix notes: send all of a launch's planned claims (up to 25) across idle lanes, and re-measure claims per hour against the old keeper during the shadow.
- **KEEP-54. With Portal 8 enabled, the "stagnant" alert fires for every launch holding unclaimed dust, so cutover criterion C.4 (quiet alerts) can never pass.** High for operations. CONFIRMED (code, and the shipped test for the per-launch behaviour; the count of affected launches is an estimate, but C.4 fails on a single alert).
  - **Where:** `keeper/src/modules/p8/runtime.ts:116`, `:122`: a field counts as stagnant when it is above 0 and hasn't dropped in 24 h, ignoring floors and thresholds. `keeper/src/core/cutover/store.ts:81`, `:141-142`, `:169`: only three alert types count as informational.
  - **Scenario:**
    - The Portal 8 monitor watches six fields on all 2,558 launches, during the shadow too. Several stay positive and flat for days by design:
      - unclaimed creator fees, which the old keeper never claims (0 of 162);
      - treasury and buy budgets below the floor;
      - dust holder balances.
    - That means hundreds to thousands of alerts that never resolve, at about 50 messages a minute against Telegram's ~20 a minute per group. Real warnings get buried.
    - C.4 counts every one of them, so `cutover-compare acceptance` fails for as long as Portal 8 is configured.
  - **Fix:**
    - Count a field as stagnant only when it is above its floor, meaning work the keeper would actually do. Never apply it to creator fees, which creators claim themselves.
    - Send one alert per quote and field, with a count and the top tokens, not one per launch.
    - Decide in the runbook whether Portal 8 monitor alerts count for C.4.
- **KEEP-52. Even with KEEP-50 fixed, the new keeper's Portal 8 dividend lane is 10-100× too slow for Portal 8's real size, and its holder scan can fall behind for good.** High for operations. CONFIRMED (code structure; the figures are computed from it, not measured).
  - **Where:** `keeper/src/processes/holder.ts:88-101` handles ONE launch per tick in round robin, ONE claim per tick, on one lane. `keeper/src/modules/p8/reader.ts:84`, `:143-157`: each launch's Transfer scan starts at the Portal 8 deploy block and advances one page per visit.
  - **Scenario:**
    - Portal 8 has 2,558 launches, so each launch gets a visit once every 2,558 ticks. That gives about 700-1,400 claims a day, against the old keeper's ~17,305 a day across 41 escrows.
    - **Cold start:** every launch scans from block ~22.25M, about 6.3M pages in total. That takes months at one page per tick, or ~70 h at the maximum settings.
    - **Steady state:** the head moves about 2 blocks/s, so a short scan span falls behind forever and new holders never get dividend pushes.
    - If the holder file is first set at cutover, all of this starts cold then. No cutover criterion measures Portal 8 dividend throughput.
  - **Fix:**
    - One global Portal 8 Transfer scan over all tokens, with a single cursor.
    - A due-queue of holders, as the P6/P7 holder code already does: multicall the `pendingOf` reads and send many claims per tick across all lanes, or bundle them like the old keeper (aggregate3 with a per-call gas budget).
    - Run the holder process during the shadow so the scan is current before cutover.
    - Add a dividend-backlog criterion and alert.
- **KEEP-2. Portal 6/7 bundles exceed the keeper's gas ceiling and get refused forever, so after cutover the normal and tail lanes stop sending.** High for operations. CONFIRMED (repro using the real Planner, LaunchRegistry, runner and GasPlanner with the measured gas: `gk-test-core/keeper/test/zz-core-bundle-ceiling.test.ts`).
  - **Where:** `keeper/src/modules/p6p7/actions.ts:24` caps bundles by count (collect 25, claim 100, distribute 20). `runner.ts:15-55` requeues the same set 1 s later on any refusal. `core/gas/index.ts:201-204` refuses anything over `KEEPER_MAX_GAS`.
  - **Scenario:**
    - Measured gas per call is collect 232k, claim 72k and distribute 226k, planned at about 1.5×. At the documented `KEEPER_MAX_GAS` of 3,000,000, at most 8 collects, ~26 claims or 8 distributes fit.
    - With the old keeper stopped there are thousands of due targets. The runner builds the top-value bundle of 25, gets refused, and requeues it; the identical set comes back, forever.
    - Other kinds are skipped, so the lane makes no progress, and the tail lane fails the same way. Only big distributes, sent alone, still go.
    - No alert. The shadow can't see it, because at SEND=0 the gate refuses before gas planning. The soak used cheap mock calls.
    - Result: the P6/P7 backlog grows from §B step 4, criterion C.1 fails, and the team rolls back.
  - **Fix:**
    - Size bundles by gas, not count, or halve on a gas-ceiling refusal and retry at once. Never requeue an over-ceiling set unchanged.
    - Give P6/P7/P8 their own gas ceiling, separate from O-15's Portal 9 signing gas.
    - Add a fork test with 25 or more real collects at the production ceiling. Use the forge fork harness with `ArcPrecompiles`, or non-USDC launches: a collect on a USDC-quoted launch moves USDC, so it reverts on anvil.
  - **Stopgaps if the cutover can't wait for the real fix:**
    - **(a) Config only:** set `KEEPER_MAX_GAS=15000000` before §B.
      - Planned gas at full caps: 25 collects ≈ 8.93M, 100 claims ≈ 11.65M, 20 distributes ≈ 6.97M. All fit, with ~29% headroom on claims.
      - Cost: at most 1.875 USDC reserved per top-up at a 125 gwei ceiling, far below the 8 USDC top-up threshold, and Arc charges gas used.
      - The 100-claim figure is extrapolated from one single-call receipt, not measured on a fork.
    - **(b) Code, one line:** set `BUNDLE_CAPS` to collect 8, claim 26, distribute 8 in `keeper/src/modules/p6p7/actions.ts:24`.
    - Either way, the real fix stays: size bundles by gas, and split on a gas-ceiling refusal.
- **DEPLOY-1. No Safe signer checks what they actually sign, and the batching contract is never pinned or code-checked** (the same class as today's treasury-split fixes). CONFIRMED (absence, in every production path); exploiting it needs a compromised signing surface.
  - **Where:** `docs/portal9/PORTAL9_DEPLOY_SCRIPTS_REPORT.md:263-266`; `docs/portal9/deploy/DEPLOY_RUNBOOK.md:130`, `:172-188`; `tools/portal9-deploy:527-545`.
  - **Scenario:**
    - Each batch is Transaction Builder JSON (to, value, data), and the Safe web app chooses the outer target, operation, gas fields and nonce.
    - A compromised UI, browser extension, proposer or transaction service can point the target at a look-alike MultiSendCallOnly with a delegatecall. Signers see the expected inner calls, or raw hex, since Portal 9 is unverified until step 11, and sign.
    - The delegatecall can write a hidden module or owner entry: the IA-F3b class, already shown in `SafeSetupDelegatecallFork.t.sol`. It is invisible to `getModulesPaginated` and `getOwners`, so every gate check and the event scan pass.
    - `safe` is immutable in all 8 Safe-owned singletons (`ArgusV6SafeOwned.sol:14`), so the backdoor owns the line forever: wallets, recoverLeg, price config, unpause.
    - Only MultiSendCallOnly 1.4.1 is pinned, and only in a test and the rehearsal. The runbook allows 1.5.0 Safes, which the rehearsal never ran.
  - **Fix:** a new `tools/portal9-deploy verify-batch <file> --rpc-url --safe-nonce N` that:
    - reads `nonce()` and `VERSION()` live;
    - pins MultiSendCallOnly 1.4.1 `0x9641…02e2` (code keccak `0xecd5…9939`) or 1.5.0 `0xA83c…1836` (`0xcdbd…6663`), using keccak of the code, never EXTCODEHASH;
    - requires operation 1, value 0 and all five gas fields at 0;
    - prints the domain hash, message hash and SafeTx hash, cross-checked with the Safe's own `getTransactionHash`.
    - A second person regenerates the batches on a second machine from a fresh clone at `$AUDIT`.
    - Signers get an anchor sheet out of band: the Safe, chain 5042, the MultiSend address and keccak, and the expected SafeTx hash per nonce. They compare it on their wallet screen and stop on any mismatch.
    - This also covers DEPLOY-2 to DEPLOY-4.

## Medium

- **KEEP-1. The Global Keeper never calls the treasury split, so cutover drops it** (this confirms D2). CONFIRMED (grep).
  - **Where:** `keeper/src/modules/p8/runtime.ts:160-170`: `claimTreasury` is the only treasury duty. `keeper/src/modules/p8/actions.ts:9`: the P8 action kinds include no split.
  - **Scenario:** after cutover, the keeper claims treasury USDC into Safe `0x1D79` and nothing calls `0x2b02…500D.split()`. The dev wallet's 80% stops arriving as fees come in.
    - An owner spend of X before a manual split cuts the dev wallet's share by 0.8·X, and by the whole share if X is larger than the unsplit inflow.
    - No alert fires, and no cutover criterion sees it.
  - **Fix:** add a Portal 8 `split` duty to the keeper:
    - After a treasury claim, or once per pass: if the module is active and `pending()` > 0, send `split()` as its own transaction, not inside an allowFailure multicall.
    - Use a fixed gas limit of at least 1.5× 114,489, and confirm by the module's Split event.
    - Isolate it so a failure never blocks claims.
    - Warn when 0.10 USDC or more stays unsplit for over 1 h.
    - Until it ships, the cutover runbook names who calls `split()` by hand.
- **SITE-50. The claim monitor never flags a signer-compromise drain, in any configuration.** CONFIRMED (scratch probe).
  - **Where:** `ark-web/lib/portal9ClaimMonitor.ts:362-367`. The large-claim rule checks one Claimed row at a time, and no rule groups by recipient or time window.
  - **Scenario:** a compromised signing service (option A: one service holds 2 of the 3 keys) signs one claim per identity, all paying one attacker address, each claim below the threshold.
    - Measured: 6 identities × 40,000 USDC = 240,000 USDC to one recipient gives 0 findings, both with the shipped config (no threshold) and with the README's 50,000 USDC threshold.
    - A single 60,000 USDC claim is flagged.
    - The register accepts "silent until thresholds are set", but setting thresholds doesn't close it, because claims can be split.
  - **Fix:** add rules that are on by default:
    - one recipient paid by 2 or more identities within N blocks (high);
    - a per-recipient sum over a window;
    - a burst of more than K identities claiming within N blocks.
    - Also say in the GOV-02 note that event-only monitoring cannot see a forged-signature claim.
- **SITE-30. A few dollars of `crank()` spam stalls the executor index for good.** CONFIRMED (code path and chain parameters; the per-call gas is an estimate).
  - **Where:** `ark-web/lib/portal9ExecutorIndexer.ts:50`: a fixed 9,000-block page (`:31`, `:46`) with a hard cap that throws (`:52`). There is no range split and no page-size setting.
  - **Scenario:** `LaneExecutor.crank(token)` is open to anyone. A skip never reverts and emits two CrankSkipped events (`ArgusV6LaneExecutor.sol:202-207`, `:271-275`).
    - Batching ~10,000 cranks into a few blocks costs about 4-16 USDC and puts 20,000 or more logs into one page.
    - The RPC then refuses the getLogs call, or the runner's own cap throws, and every later pass retries the same page.
    - After 900 s, `/portal9/buybacks` and `/api/portal9/executor-events` return 503 permanently. Only a code change recovers.
    - Normal volume can do the same: `rpc.mainnet.arc.io` refuses above 2,000 results.
  - **Fix (primary):** when the RPC refuses or the cap is hit, halve the getLogs range down to one block, then split the query by address or topic.
    - A topic filter alone doesn't close it: `retryLock(token)` is also open to anyone and emits LockDeferred on every call while the lock vault refuses (`ArgusV6LaneExecutor.sol:210-212`, `:375-395`).
    - Dropping CrankSkipped from the query is only an optimization.
    - Add a page-size setting.
- **SITE-31. The same spam stalls the event index, which blinds the claim monitor, and each recovery needs a redeploy.** CONFIRMED (code path and contract source).
  - **Where:** `ark-web/lib/portal9EventIndexer.ts:202-203` queries the singleton contracts by address with no topic filter. The cap and refusal wrapper at `:184-199` only throws "lower PORTAL9_EVENTS_PAGE_BLOCKS".
  - **Scenario:**
    - 20,000 or more CrankSkipped logs inside one 2,000-block page make every event-index pass fail.
    - After 900 s, `/api/portal9/events` and every claims read (`lib/portal9ClaimRead.ts:53-54`: anomalies, the identity page and its API) return 503. The claim monitor is blind the whole time.
    - Recovery means lowering `PORTAL9_EVENTS_PAGE_BLOCKS`, which redeploys with downtime because of the volume, then raising it again. The attacker can repeat this at will.
  - **Can be permanent too:** the page-size lever only works if a single block stays under the RPC's result cap. Batched cranks fit about 2,400 logs in one 30M-gas block, and `rpc.mainnet.arc.io` caps results at 2,000, so there SITE-31 is as permanent as SITE-30. QuickNode's cap is unmeasured, because measuring it needs the key. A read-only probe for you is in the scratchpad `p9-findings/site-indexers.md`, under SITE-31.
  - **Fix:** the same as SITE-30. Split automatically when the RPC refuses, by range down to one block and then by address or topic. Log volume should never need a redeploy.
- **KEEP-30. On a hung RPC, the keeper's getLogs ignores its deadline and never fails over.** KNOWN-WORSE: step-3b item D-14 is marked fixed as "a hard cap". CONFIRMED (repro on the real RpcPool).
  - **Where:** `keeper/src/core/rpc/pool.ts:740-769`, `:278`, `:749`.
  - **Scenario:** QuickNode's getLogs hangs while a healthy second endpoint is configured.
    - The inner loop reuses a 15 s per-request timeout and never checks the 30 s deadline.
    - Timeouts on wide windows count as "neutral", so the loop halves the window from 10,000 down to 1 on the SAME endpoint: 14 × 15 s ≈ 210 s. It then fails without ever trying the healthy endpoint.
    - Every getLogs caller stalls about 3.5 min: the P6/P7 tail, P9 discovery, holder scans, the ledger and the monitors.
    - The stall repeats about every 10 min, and `/healthz` flaps.
    - Repro: with a hung primary and a healthy secondary, 14 requests went to the hung one, 0 to the healthy one, and the call failed.
  - **Fix:**
    - Per request, use min(timeout, deadline − now).
    - Cap halvings per endpoint at about 3, then count the timeout as a real hang and fail over.
    - Test that a hung primary plus a healthy secondary succeeds within the deadline.
  - **Second root cause (the fix needs both):** near the chain head, the secondary can't take over even with a generous deadline. CONFIRMED (repro `kp-rpc-stalehead.ts`: 4 attempts on the hung primary and 0 getLogs to the healthy secondary until the primary was benched).
    - The pool refreshes an endpoint's head only from the startup probe and from `eth_blockNumber` answers (`pool.ts:391-394`), and `eth_blockNumber` always goes to the primary (`:503-507`).
    - So the secondary keeps its startup head and is ineligible for any recent window (`:734`). The head re-read happens outside the failover loop (`:738-739`).
    - **Fix:** inside the getLogs failover, re-read the heads of the head-ineligible endpoints before giving up. Or refresh every active endpoint's head periodically.
- **KEEP-51. A Portal 8 quote missing from `failover.floors` silently stops all Portal 8 duties for that quote.** CONFIRMED (unit test).
  - **Where:**
    - `keeper/src/modules/p8/runtime.ts:150-152` throws "P8 failover quote floor missing";
    - `keeper/src/modules/p8/config.ts:76-78` only requires the floors list to be non-empty;
    - `crank.ts:196`, `holder.ts:96`.
  - **Scenario:** a launch's quote is left out of `p8.yaml` floors. That covers a quote forgotten from the list, and a quote the Safe adds later with `setQuoteEconomics`.
    - For every launch on that quote, the treasury claim, buys and dividends stop.
    - The only trace is a "loop-failed" log line. There is no alert or health marker, and a generic stagnant warning comes about 24 h later.
    - The old keeper has no such gate, so the cutover quietly stops that quote's money flow.
  - **Fix:** on every discover pass, compare the registry's quotes with the floors. A quote with no floor raises a critical `p8:floor-missing:<quote>` alert, shown on `/healthz`. Alternatively, apply a conservative default floor and warn.
- **KEEP-31. An endpoint missing one RPC method (e.g. `eth_simulateV1`) is fully re-probed every 60 s forever. One blip during a re-probe benches it, the primary included.** CONFIRMED (repro on the real RpcPool).
  - **Where:** `keeper/src/core/rpc/pool.ts:1163-1166`, `:1127-1131`, `:1042-1047`, `:1142-1147`; `keeper/src/core/supervisor/crank.ts:50`.
  - **Scenario:**
    - **Cost:** once any endpoint answers "method not found", the full startup probe reruns on it every minute: 58 RPC calls each time, including a 50-call batch and a 10,000-block getLogs. That is about 83k calls a day per endpoint, billed per call on QuickNode.
    - **Benching:** one 503, 429 or timeout during a re-probe benches the endpoint for 60 s. Normal traffic needs 4 or more bad samples.
    - **State loss:** each re-probe also wipes the endpoint's health, learned getLogs windows and 429 backoff.
    - **The primary:** under HANDOFF step 2 option 2 (QuickNode lacks simulate, so a second endpoint is added for it), QuickNode itself gets re-probed every minute, and each blip benches the PRIMARY for 60 s.
  - **Fix:**
    - Re-ask only the missing method, with backoff.
    - Don't count a deterministic "method not found" as due for a re-probe.
    - Never bench an active endpoint on a re-probe failure, and don't reset its state.
- **KEEP-53. The Portal 8 crank sends one action per launch per rotation, treasury claim first, so buybacks and liquidity adds starve.** CONFIRMED (code; the rotation time is computed from the 2,558-launch census, not measured).
  - **Where:** `keeper/src/processes/crank.ts:193-201` handles one launch per tick and stops after the first action sent. `keeper/src/modules/p8/runtime.ts:160-170` puts the treasury claim before the buys (pinned by `test/p8.test.ts:118`).
  - **Scenario:**
    - A launch gets revisited only after the other 2,557, about every 1.5 h. On an active launch the treasury is above the floor again at every visit, so the claim always wins and the burn and liquidity budgets pile up unbought.
    - When a buy finally runs, it is sized to the whole backlog, and the tick-move limit forces repeated halving.
    - The old keeper bundled these and did about 7-9 buy actions per token per day.
    - Visits while every lane is busy are skipped entirely, because the index advances before the idle check.
  - **Fix:**
    - Send every planned action for the visited launch, one per idle lane, as the Portal 9 dispatch does. Or put the buy first when its budget is large or has waited longer.
    - Advance the index only when the launch was actually planned.
    - Consider a due-queue of launches with work instead of a blind round robin.
- **KEEP-70. Every keeper redeploy on Railway is an instant kill: it holds leases, crash-loops, and pages a critical alert each time.** CONFIRMED (Railway docs, a scratch harness, and the soak's measured kill timings).
  - **Where:** `keeper/railway.toml:7-10` sets no drain time. `keeper/src/processes/crank.ts:342-345` releases leases only after every loop returns. `service.ts:72` kills children after 20 s. `status.ts:87-90` has the crash-loop rule.
  - **Scenario:**
    - Railway's default drain time is 0 s: a SIGTERM is followed immediately by SIGKILL. HANDOFF step 4 assumes a clean 0.5 s drain.
    - Each deploy takes the measured kill path instead: 63.6 s of no sends, crash loops on held leases, and `/healthz` healthy only after ~3 min.
    - With sends on before AND after, a critical `keeper-unhealthy` fires on every redeploy. That covers enabling Portal 9, a `p8.yaml` change, adding a lane, a config fix and an image upgrade, and it also fails cutover criterion C.4, which requires quiet alerts. Redeploys to or from SEND=0 hold no leases and aren't affected: the shadow restart, the §B switch-on and the §D rollback.
    - Even with a drain set, leases are freed only after all loops finish, and a long scan outlasts the 20 s kill.
  - **Fix:**
    - Set the service variable `RAILWAY_DEPLOYMENT_DRAINING_SECONDS=30`. CLI deploys ignore `railway.toml`, but this variable works; we used it on the chat worker.
    - On SIGTERM: stop new sends, finish the queued sends, release the leases and log `shutdown: leases released`, then wait on scans.
    - Document the expected 1-minute send gap per redeploy.
- **KEEP-73. The keeper's health check and alerts can't see Portal 8 work stopping, so a cutover can pass with Portal 8 doing nothing.** CONFIRMED (code trace at the cited lines; KEEP-71's harness shows the throw reaching only the loop's log line).
  - **Where:**
    - `keeper/src/core/api/status.ts:55`: progress markers cover only P9, dispatch and rpc-ok.
    - `crank.ts:196-201` and `holder.ts:96-101` throw away plan errors.
    - `supervisor/index.ts:57`: a loop failure is only a log line.
    - `crank.ts:164`: a halted holder lane never shows as halted.
    - `holder.ts:32`: the holder heartbeat is a bare timer.
  - **Scenario:** all of these leave `/healthz` green with no Telegram alert:
    - the dividend-path refusals (KEEP-50/71);
    - a quote missing from the floors (KEEP-51);
    - a cursor that committed a block hash from a diverged endpoint. Every later discover then throws "P8 reorg requires reconciliation" (`reader.ts:82-83`), and since the reorg rebuild isn't implemented and there's no operator tool, every Portal 8 crank stops for good;
    - claim and buyback simulation errors, which are dropped without even a log line.
    - The external dead-man monitor never sees any of it. The only backstops are two warnings, one of which takes 24 h.
  - **Fix:**
    - Add Portal 8 progress markers to `/healthz`, for the crank and for the holder lanes.
    - Surface holder-lane halts as unhealthy.
    - Raise `p8:plan-error:<token>` after N consecutive plan errors, as Portal 9 already does.
    - Raise `loop-failing:<name>` after consecutive failures, critical for the Portal 8 and holder loops.
    - Add a Portal 8 throughput criterion to cutover acceptance §C, against the old keeper's baseline.
    - The same fixes cover two folded-in Lows: KEEP-57 (Portal 8 plan errors dropped) and KEEP-56 (a Portal 8 cursor reorg stops Portal 8 for good; add a rewind or an alert).
- **PRICE-1. Anyone can block every EURC or ARGUS launch for about $14 (EURC) or $905 (ARGUS) by pushing a hookless pool's price out of band.** CONFIRMED (a fork test at Arc head 24,788,436: `test/audit-lead/pricing/PricingBandVetoFork.t.sol`).
  - **Where:** `contracts-portal9/src/ArgusV6QuoteRegistry.sol:442-446`: when the two price sources disagree beyond the band, the price comes back as unavailable. `:406-411`: a basket fails if any constituent fails. The deploy config sets the bands at 25 bps (EURC) and 500 bps (ARGUS).
  - **Scenario:**
    - EURC: selling 9,702 EURC (~$10.9k) into the hookless v4 USDC/EURC pool moves its spot 35 bps below the Aerodrome TWAP. Every EURC launch and every bUSDC-EURC basket launch then reverts with PriceUnavailable. Swapping back restores it, so the round trip costs about $13.60 plus gas.
    - ARGUS: about $42.6k moves the v4 spot 5.2%, a round trip of about $905. At head the ARGUS pair is already 101 bps apart on its own.
    - An attacker can front-run a specific launch, or leave the pool pushed.
    - The band protects nothing: the price always comes from the TWAP, and a TWAP manipulator can line up the v4 spot in the same transaction for about $14. The internal audit only calls the band a sanity check; the veto side isn't recorded or accepted.
    - The same push timed with the Safe's baskets bundle makes `admitBasket` revert BadConstituent (`QuoteRegistry.sol:255-256`), so deploy-time basket creation can be griefed too. It can be retried.
  - **Fix:**
    - **Config only, before deploy:** register EURC and ARGUS with the TWAP alone (band 0).
    - Widening the band does NOT fix it. The veto costs about twice the v4 pool fee on the amount pushed, so even a 10% band on EURC's 0.05% pool is only a ~$300 veto.
    - **Code option:** when a TWAP and a spot pool disagree, drop the spot pool and use the TWAP instead of refusing. Keep the band check for pairs of two TWAPs.
- **KEEP-74. A crash-looping holder process keeps `/healthz` green, because it heartbeats before it can fail.** CONFIRMED (code trace: the heartbeat comes before every fallible startup step, and the 30 s restart backoff is under the 120 s heartbeat window).
  - **Where:** `keeper/src/processes/holder.ts:32` writes the heartbeat before `rpc.start` (`:45`), `openKeystore` (`:53`) and `lane.open` (`:60`). `status.ts:75` counts a fresh beat as healthy. `service.ts:92-94` caps the restart backoff at 30 s.
  - **Scenario:** the holder fails at startup and restarts forever while staying green. Causes include:
    - a wrong keystore password;
    - a keystore whose address isn't a holder wallet;
    - a held lease;
    - an RPC start failure.

    Nobody gets paged, and P6/P7 holder dividends plus every Portal 8 dividend claim stop. The ledger process (`ledger.ts:15`) has the same shape.
  - **Fix:** use the crank's pattern for the holder and the ledger: a "boot" heartbeat until the lanes are open, then "running". Track restarts and flag `holder-restarting` like `crank-restarting`. Add holder progress markers (KEEP-73).
- **DEPLOY-2. The Safe gas fields are never checked, and on Arc a gas refund drains the Safe's USDC.** CONFIRMED (absence); exploiting it is PLAUSIBLE (needs a compromised signing surface).
  - **Where:** `DEPLOY_RUNBOOK.md:172-188` names none of the five gas fields. `tools/portal9-deploy:527-545`.
  - **Scenario:**
    - A tampered batch file can't set the gas fields; the UI, the proposer or the transaction service can, and no signer is told to read them.
    - A non-zero gasPrice ALONE is enough. The Safe only reverts a failed call when `safeTxGas` and `gasPrice` are both 0, and with `safeTxGas` 0 the inner call gets no gas, fails, and the refund still pays.
    - The Safe pays that refund in native coin, which on Arc is its USDC, to whoever executes. The decoded calls can look exactly right.
    - Signatures are public in the transaction service, so anyone can execute.
    - Exposure: the Safe's USDC at each step, such as the ~840 USDC canary fund and creator claims. If the team wallet is the Safe, the whole 20% leg is exposed indefinitely.
  - **Fix:** DEPLOY-1's verify-batch asserts all five fields are zero, and the runbook adds a STOP rule for any non-zero gas field in the wallet's typed data.
- **DEPLOY-3. The signers' batch check is self-referential.** CONFIRMED (PoC and code).
  - **Where:** `tools/portal9-deploy:511-545`, `:473-492`; `DEPLOY_RUNBOOK.md:507-512`; `CanaryPortal9.s.sol:294-321`.
  - **Scenario:**
    - The .md summary comes from the same run and folder, and shows only the target, the selector and prose, never the arguments. `meta.checksum` is just a keccak of the file's own content.
    - The PoC (`p9-findings/poc/tamper_batch.py`) swaps call 18, `setLaunchFee(0)`, for `changeThreshold(1)` on the Safe, re-checksums the file, and it still validates.
    - Etherscan verification comes at step 11, after bundles 1 and 2, so the Safe UI can't decode any Portal 9 call during those signings.
    - `canaryTrader` and `keeper` aren't bound by the predictions check. Editing `addresses.canaryTrader` after the preflight sends the canary fund, about $2.9k in the rehearsal, to the new address.
    - Nobody reads `nonce()` before signing.
  - **Fix:**
    - DEPLOY-1's out-of-band hashes, plus regenerating the batches on a second machine.
    - Decode every argument in the .md.
    - Verify on Etherscan right after stage B.
    - Record the approved config's sha256 and have the tool refuse any other file.
  - **Strongest instance: the identity signer set.**
    - Step 9's `setSignerSet` is built by hand from the config's signer list (`DEPLOY_RUNBOOK.md:175`), and the checker compares the chain with that same config (`CheckPortal9.s.sol:352-368`).
    - Nothing binds the list after M's approval; the preflight checks only its shape.
    - Editing the 3 signers before step 9 hands an attacker 2 of 3. IdentityClaims pays the whole owed balance to the signed recipient immediately, with no limit or cooldown, across up to 50 tokens per claim. That covers every identity-lane payout from the unpause on, and the checker stays green.
    - **Fix:** you confirm the 3 signer addresses to each Safe signer directly, out of band. The anchor sheet carries the expected `setSignerSet` calldata hash, plus the bound config hash.
- **DEPLOY-4. No inner-call allowlist: Safe owner and threshold changes pass the gate, the checker and the event scan.** CONFIRMED (code; the PoC batch carries a Safe self-call with a valid checksum).
  - **Where:** `Portal9DeployBase.sol:530-552`; `CheckPortal9.s.sol:152-156`; `tools/portal9-eventscan/eventscan.py:39-41`.
  - **Scenario:**
    - A call to the Safe itself, such as `changeThreshold(2)` on a 3-of-N Safe or `removeOwner`, adds no new address and passes every check permanently.
    - `swapOwner` or `addOwnerWithThreshold` with an attacker address also pass, because no expected owner set exists.
    - The event scan never reads the Safe's owner or threshold events.
  - **Fix:**
    - verify-batch refuses any inner call to the Safe, and any target or selector outside the bundle's set.
    - Add the expected Safe owners and threshold to the config and compare them in the preflight, the gate and the checker.
    - Scan the Safe's events, refusing any except ExecutionSuccess, SafeReceived and ApproveHash.
- **DEPLOY-5. Runbook §7 (A4) forwards the treasury Safe's USDC into the FeeRouter, splitting it twice once the 80/20 add-on is on.** CONFIRMED (runbook text and the module source).
  - **Where:** `DEPLOY_RUNBOOK.md:571-651`, the ERC-20 bullet at `:615-618`; spec v2.28 §8.4 and §11.
  - **Scenario:** after the add-on splits, what stays in `0x1D79` is the team's 20%. §7 then sends that to the FeeRouter, which splits it 80/20 again into the buyback wallet, the dev wallet `0x7d61`.
    - One §7 forward at the planned balance moves about 12,385 USDC of the team's share to the dev wallet, making it 96% dev and 4% team.
    - It is also a USDC spend with no `split()` first.
  - **Fix:** decide whether USDC from `0x1D79` goes through A4 at all, since the add-on already splits it 80/20. Keep A4 for `0x1D79`'s non-USDC tokens. Any `0x1D79` batch that moves USDC starts with `split()`. Update §7 and spec §8.4.
- **DEPLOY-6. Setting the team or buyback wallet to `0x1D79` isn't refused, and the team's share drops to 4%.** CONFIRMED (code).
  - **Where:** `tools/deploy-config/preflight.py:173-187`; `Portal9DeployBase.sol:621-638`; `DEPLOY_RUNBOOK.md:65` (row 7).
  - **Scenario:**
    - Row 7 ("a NEW team treasury… may be the Safe itself") invites the existing treasury Safe. With the team wallet at `0x1D79`, Portal 9's 80/20 becomes 96/4.
    - With the buyback wallet at `0x1D79`, it becomes 64% dev, 16% Safe, 20% team.
    - Each split is final.
  - **Fix:** the preflight and the gate refuse `0x1D79` for both wallets. Live, they also refuse any wallet with add-on `0x2b02…500D` enabled, and the checker repeats the test.
- **DEPLOY-9. The event-scan reports the runbook says to commit include the raw RPC URL, with its key.** CONFIRMED (code). Medium if the repo or a mirror is public, otherwise Low.
  - **Where:** `tools/portal9-eventscan/eventscan.py:652` writes the endpoints unredacted; `PORTAL9_DEPLOY_SCRIPTS_REPORT.md:289-293`, `:351-356`; `DEPLOY_RUNBOOK.md:293`.
  - **Scenario:** steps 10 and 12.11 scan with the paid QuickNode URL, which carries its token in the path, and the runbook then commits the report. The key ends up in git history. The second-endpoint report may expose a LAN node.
  - **Fix:** use the existing `redact()` (`tools/portal9-deploy:339-350`) in the report, and never commit an unredacted one.
  - **A second, more likely leak path.** CONFIRMED.
    - `measure.py` builds its RPC client from `$ARC_RPC_URL` plus the free defaults (`tools/deploy-config/measure.py:953`, `rpc.py:31-32`), then writes those endpoints into the config's `rpc.endpoints` (`measure.py:1013-1014`).
    - The preflight runs with `$ARC_RPC_URL` set in the same shell, so step 1's `measure.py ... --write` puts the paid, keyed URL into `portal9-deploy-config.json`. That file gets committed with the diff M approves (`DEPLOY_RUNBOOK.md:167`).
    - Runbook row 8 (`:66`) says `rpc.endpoints` holds only free public endpoints, which contradicts the code. The verbose mode also prints the URL on every retry.
    - Nothing has leaked yet: the committed config lists only thirdweb and drpc, and no paid URL appears in history.
    - **Fix:** `measure.py` writes only the free defaults, or refuses `--write` while `ARC_RPC_URL` is set. The preflight refuses any endpoint outside the free list.
- **SITE-1. The default `PORTAL9_TRUSTED_PROXY_HOPS=1` keys every limiter on Railway's proxy instead of the visitor.** KNOWN-WORSE than residual Low #24 and R3-M4. CONFIRMED (header shape measured on production `argus-web`; the proxy pool size, and so the bypass rate, is PLAUSIBLE).
  - **Where:** `ark-web/lib/apiGuard.ts:71`, default at `:77`; `DEPLOYING.md:339-344`.
  - **Scenario:** on Railway, X-Forwarded-For is "client, proxy". With hops=1 the code reads the last entry, which is the proxy.
    - Visitors behind the same proxy share one 60/min page bucket and one 600/min `/api/rpc` bucket. Normal traffic gets "Busy" pages and RPC errors in the trade panel.
    - One client opening a new connection per request spreads over the proxy pool, escapes its limit, and alone fills the 300/min global page cap, locking everyone out of the token and identity pages.
  - **Fix:** default to 2, so the visitor is the second entry from the right; arguspad fixed the same bug in 6b84ad4f. With fewer than 2 entries, never fall back to the proxy entry.

- **KEEP-3. The cutover runbook treats "the old keeper" as one Railway service, but key `0x9452` signs for three. The new keeper has no swapBack duty.** The service-to-key map is PLAUSIBLE (from Railway reads on 2026-09-23 and on-chain traffic on 2026-09-30); the new keeper's side (no swapBack, a single service name) is CONFIRMED by grep.
  - **Where:** `keeper/docs/CUTOVER_RUNBOOK.md:11-13`, `:178-193` (§B steps 1-2), `:249-250` (§D.4); `keeper/HANDOFF.md:622-623` (rows C1 and C2).
  - **Scenario:** in production, `0x9452` signs for:
    - fee-keeper (P6/P7);
    - portal8-keeper (keeper8: every Portal 8 burn, liquidity add, treasury claim and dividend pack);
    - ark-keeper (`sweep.mjs`: bond, swapBack and dispatch, about every 5 min).

    A staging fee-keeper also holds the key, with sends on. §B step 1 stops only the ONE service named in C2.
    - **Step 2 never passes:** it requires the old wallet's nonce to stop moving, and ark-keeper keeps signing.
    - **The obvious workaround breaks something:** stopping ark-keeper too silently ends the ARGUS and ARCASH tax swapBack, bond and dispatch. The new keeper has none of those duties.
    - **Duplicates:** if portal8-keeper isn't the named service, keeper8 keeps cranking Portal 8 beside the new keeper, and every duplicate counts against C.2.
    - **The shadow can't pass:** ark-keeper's swapBack transactions show as unclassified, and §A.2 row 1 requires zero unclassified while row 4 allows some.
    - **Rollback:** §D.4 restarts only one service.
    - The new keeper itself is safe: at SEND=0 it opens no keystore, and a shared key halts its lane.
  - **Fix:**
    - List every service, production and staging, that signs with each old wallet.
    - Before the shadow, move ark-keeper's swapBack, bond and dispatch to its own fresh key.
    - Name who owns swapBack, bond and dispatch after cutover.
    - In §B.1, stop fee-keeper AND portal8-keeper, and disarm the staging fee-keeper.
    - Make the unclassified rule in §A.2 consistent.
- **KEEP-4. The new keeper has never signed a Portal 6/7, Portal 8 or holder transaction under production settings. Its first such sends happen live, after the old keeper is stopped.** CONFIRMED (docs and code at the cited lines).
  - **Where:**
    - `keeper/soak/REPORT_2026-10-06.md:9-14`: the soak ran Portal 9 crank mode on mocks only, with mock gas.
    - `keeper/scripts/gk4-fork.ts:31`: the only P6/P7 fork test used a 30M gas ceiling and single action calls, never bundles.
    - `CUTOVER_RUNBOOK.md:152-153`: the shadow never reaches the sender.
    - `CUTOVER_RUNBOOK.md:165-176`: the old keeper stops before any new-keeper send.
  - **Scenario:**
    - The 72 h shadow costs three days but can't surface any sending bug, because at SEND=0 the gate refuses before simulation, gas or balance checks.
    - KEEP-2 and KEEP-50/52/53 would first appear during §C, with no keeper serving those portals, and the only remedy is the §D rollback.
    - No funds are at risk, but cranking and dividends stop for the length of the attempt.
  - **Fix:**
    - Before §B step 1, rehearse sending with the exact production config:
      - `KEEPER_MAX_GAS` and margins;
      - P6/P7 crank mode;
      - `p8.yaml` in crank mode, with failover;
      - the holder file;
      - the live store copied from the shadow.
    - Gate §B on drain rates per kind at or above the old keeper's on-chain rates.
    - **Lead's caveat:** the reviewer suggests an anvil fork, but an anvil fork of Arc cannot move USDC: `0x3600` forwards every transfer to a native precompile anvil doesn't have, so every payout and buy would revert. Use forge fork suites with the `ArcPrecompiles` shim. Or run a short SEND=1 trial on mainnet with a fresh funded key, limited to a few launches while the old keeper is paused for them.
- **SITE-4. One unauthenticated `/api/portal9/events` request freezes the whole site for 0.2-1.8 s.** KNOWN-WORSE than residual Low #12 (API-L3): now measured, and a volume forces a single instance. CONFIRMED (timed with the store's own schema and the reader's exact SQL, on synthetic data: `scratchpad/p9-sqlite-timing/time.mjs`).
  - **Where:** `ark-web/app/api/portal9/events/route.ts:34-78` has no rate limit and allows offsets up to 100,000 (`:54`). `lib/portal9EventIndexRead.ts:95-98` runs a synchronous SQLite `COUNT(*)` plus `ORDER BY … LIMIT … OFFSET` over a 50,000-block window.
  - **Scenario:**
    - The query runs on the Next server thread, so while it runs no other route answers.
    - Timings: 184-341 ms at one event per block, and 0.76-1.8 s at four per block. A busy address with a large offset takes 1.3-1.4 s.
    - The 10 s cache doesn't help, because each different offset is a new URL.
    - A few requests a second from one client keep the single process busy, stalling every page, `/api/rpc` and the health check.
  - **Fix:**
    - Put the events, launches, executor-events and launch-companion routes behind `lib/apiGuard`.
    - Cap the offset at about 1,000, or switch to keyset pagination on (block, log_index).
    - Replace the exact `COUNT(*)` with a bounded count.
    - Optionally, run reads in a worker thread.
- **SITE-3. `railway.json` is never applied on CLI deploys, so the `argus-keeper` question in the handoff rests on a false premise.** CONFIRMED (the deployment manifest, read-only); production keeper writes being ON is PLAUSIBLE (the log read was refused).
  - **Where:** `ark-web/railway.json:5-9`; `ark-web/DEPLOYING.md:42-46`, `:101-105`, `:207-210`, `:288`; `ark-web/tools/portal9-service/start.sh:10-19`; handoff (b) item 5 and DR-OPS-31.
  - **Scenario:**
    - Production `argus-keeper`'s active deployment shows an empty file manifest and no start command, so `railway.json` has never applied. The image's CMD runs instead.
    - `container-entrypoint.sh`'s keeper branch then runs `tools/pnl-keeper/index.ts --loop 300`, with Supabase writes.
    - The handoff says this service "has run next start, never the keeper branch", and asks M whether to turn production keeper writes on. They are most likely already on.
    - The start path stays the same, but redeploying `argus-keeper` from #144's tree ships #144's keeper-side code with production writes on. That includes at least the `ARC_RPC_URL` userinfo refusal (`DEPLOYING.md:143`). This audit didn't review that diff.
    - For `argus-web` it means no health check and 10 retries, not the documented settings. The Portal 9 supervisor still starts, through the CMD.
  - **Fix:**
    - Correct handoff (b) item 5, DR-OPS-31 and DEPLOYING.md: on `railway up`, the image CMD is the start path.
    - Confirm with `railway logs --service argus-keeper --environment production`, looking for "[entrypoint] SERVICE_ROLE=keeper".
    - Set any needed health check or retry count in the service settings.

## Low

- **DEPLOY-7. Canary funding and its return may go through the treasury Safe.**
  - **Where:** `DEPLOY_RUNBOOK.md:75`, `:173`, `:178`, `:355-383`.
  - **Scenario:** if the wallet that funds step 12.1 is `0x1D79`, the funding is a spend with no `split()` first, and the returned principal (about 840 USDC) gets re-split 80% to the dev wallet. Bounded at about $700.
  - **Four more places depend on who "the treasury" or "the 12.1 funder" is:**
    - row 17 (`:75`) funds the deploy key's ~42M gas and the trader's gas "from the treasury";
    - §6.1's hand return of the gas reserve (`:388`);
    - §6.2 row 1's leftover from the panel buy and sell goes back to the 12.1 funder (`:401`);
    - §6.3 step 3.2 has the 12.1 funder top up a short Safe (`:532-537`).
  - **Fix:** name the funder in the runbook. If it is `0x1D79`, call `split()` before every spend, and decide where returned USDC goes.
- **ID-2. Pausing doesn't invalidate signatures already issued.** KNOWN-WORSE.
  - **Scenario:** after a pause and unpause, every issued identity signature is still valid, including ones signed ahead of the nonce with no expiry. Only `setSignerSet` kills them.
  - A forged claim also survives a rotation in two ways:
    - `claimedFrom` stays set for good, so the reassignment is lost;
    - zero-amount claims keep `lastActive` fresh, so `desk.approve` reverts PayeeStillActive for up to 3 days.
  - **Fix:** a runbook rule to rotate the signer set before unpausing after any incident, and a cap on expiry in the signing service.
- **ID-1. `heartbeatBySig` routes any payee with code, including a 7702-delegated EOA, to ERC-1271 only** (the OZ 5.6.1 SignatureChecker). The payee's own ECDSA signature is refused unless its delegate accepts a raw digest. It only affects staying active; plain `heartbeat()` still works.
- **Info, from the identity reviewer:**
  - ID-5: a worst-case claim (50 tokens, each with the key and 4 inherited keys) costs 21.5M gas measured cold, above the spec's 15M ceiling. It still fits a 30M block, and a claim can list fewer tokens.
  - ID-3: `Portal.wire` doesn't check `identityClaims.registry()`; the step-10 checker catches it.
  - ID-4: zero-amount Claimed events fire for unrelated tokens.
  - ID-6: treasuryBps granularity can break dividend launches.
  - ID-7: the vault ABI and gas aren't gated; this belongs in the real-vault review.
- **DEPLOY-8. §7's live table expects the treasury Safe as it is today:** no modules, nonce 0, 77,381 USDC (`DEPLOY_RUNBOOK.md:585-607`), and says the re-read "must equal" it. After the add-on is enabled it will STOP, or invite a doc edit.
  - **Fix:** expect module `0x2b02` and nonce of at least 1.

- **DEPLOY-10. Gas limits: the `cast send` steps and the Safe executions use bare estimates.** CONFIRMED (code, and the rehearsal's own comment).
  - **Where:** `DEPLOY_RUNBOOK.md:335-346`, `:380`, `:663`; `rehearsal_safe.py:101-103`.
  - **Scenario:** the rehearsal forces 30M gas on every Safe execution because a wallet estimate undershot a ~10.7M canary batch. In production that reverts with GS013, and §6.3 then reads it as a stop. The §6.1 sell goes through the hook's gas-dependent bond read, so a bare estimate picks the degraded path.
  - **Fix:** an explicit `--gas-limit` (simulated × 1.5, under 30M) on every `cast send`, and a stated gas limit per Safe execution.
- **DEPLOY-11. Canary buys have no slippage bound** (`CanaryPortal9.s.sol:443-445`, minimum out 0). Fresh pools seeded at one cent can be sandwiched, bounded by the ~$2.8k canary fund. PLAUSIBLE.
  - **Fix:** a minimum out from the simulated fill, as §6.1 B already does with its 1% bound.
- **DEPLOY-12. `CANARY_*` environment overrides reach the canary batches unchecked** (`tools/portal9-deploy:400-408`; `CanaryPortal9.s.sol:77`, `:82`, `:461`). A stale variable in the deploy shell silently changes the amounts sent to the hot trader wallet.
  - **Fix:** refuse any `CANARY_*` for the production config, and print USD totals in the .md.
- **DEPLOY-13. A `_standIns` key turns the production config into a rehearsal config** (`tools/portal9-deploy:294-297`, `:305-310`, `:369-370`). It skips the audit binding and the chain check. The preflight refuses it, but runs only at steps 1-2.
  - **Fix:** refuse `_standIns` in any file named `portal9-deploy-config.json`.
- **DEPLOY-14. Key handling** (`PORTAL9_DEPLOY_SCRIPTS_REPORT.md:256`, `:260`, `:334`, `:339`; `DEPLOY_RUNBOOK.md:184`).
  - Nothing forbids `--private-key` or `--mnemonic`, which end up in shell history and `ps`.
  - Step 12.7 signs as the production keeper from M's Mac. If the hosted keeper runs on the same key, they race on the nonce, as `0x9452` did.
  - **Fix:** allow only `--ledger`, `--trezor` or `--account`, and stop the hosted keeper during 12.7.
- **DEPLOY-15. The approved config isn't bound after M's approval** (`tools/portal9-deploy:237-239`). Values that aren't constructor arguments (canaryTrader, keeper, priceReadGasCap) are bound to nothing after the preflight.
  - **Fix:** record the approved config commit and refuse any other (see DEPLOY-3).
- **DEPLOY-16. The lock vault is only checked for having code** (`Portal9DeployBase.sol:247`; `preflight.py:373-376`). The vault is immutable in the LaneExecutor and receives every lock-lane deposit, so a substituted address with any code passes every tool.
  - **Fix:** record the verified vault's runtime keccak in the config, and check it in the preflight, the gate and the checker.
- **PRICE-2. Adding a v4 cross-check beside two TWAPs removes the band check entirely.** The v4 pool then lets the median land on the manipulated TWAP, 5.1% off in the test (`test/audit-lead/pricing/PricingMedian.t.sol`). This only happens if the Safe adds such a route; the deploy config has none.
  - **Fix:** in code, refuse a third, non-TWAP route on a pair of two TWAPs, or keep the band check in that case. Until then, add a runbook rule never to add one.
- **PRICE-3 (Info). The internal audit's IA2 U-1 is wrong about ARGUS.** On the fork, a Zap-style sell of ARGUS works and pays no tax. A buy paid in ARGUS loses 1% of the leg from the basket share, so the site must over-fund such a buy by 1% (`PricingArgusSurchargeFork.t.sol`).
- **DEPLOY-17. The oracle-strength settings aren't pinned** (`Portal9DeployBase.sol:282-376`; `QuoteRegistry.sol:561`, `:378`). CONFIRMED (code).
  - **Scenario:** bundle 1 sends `twapWindow`, `minLiquidity`, `minCrankRaw` and `priceReadGasCap` from the config, and none is pinned. The contract only requires `minLiquidity` ≠ 0 and the gas cap within 120k-500k, yet the spec names the TWAP window and floor as the manipulation bound.
    - An edit after approval (window from 600 s to 1 s, floor to 1, cap to 120k against the 150k interim rule) flows straight into bundle 1.
    - The checker passes, because it compares the chain with the same config.
  - **Fix:** add floors in `_requireMeasuredPins` (TWAP windows of at least 600 s, `priceReadGasCap` of at least 150,000), or bind the approved config hash (DEPLOY-15).
- **FEES-7 (was CORE-3). An ARGUS payout to ARGUS's own pool can make an escrow's receipts drop, but only after an outside donation.** Downgraded from Medium. CONFIRMED as a mechanism, REFUTED for the normal crank flow (fork at Arc block 24,790,080: `test/audit-lead/fees/Core3ArgusSurchargeFork.t.sol`, 3/3).
  - **Where:** `ArgusV6Escrow.sol:557-572` (`_pay`), with `ArgusTaxToken.sol:375-435`.
  - **Scenario:** the crank leaves the escrow with only about 1 wei of spare ARGUS. ARGUS caps its surcharge at what the sender has left, so the surcharge is 0 and the receipts hold. It fires only when someone donates spare ARGUS to the escrow first.
    - With a donation, `pushTreasury` can underflow, the last holder's claim can revert, and with a donation larger than the crank's whole draw the crank reverts. One more trade clears all of it.
    - The drop is at most 1/101 of the donation, and the donation itself is income to the launch worth at least 100x the drop. The lasting effect is a tiny dividend shortfall for whoever claims last.
  - **Fix (cheap, still worth it):** in `_pay`, revert unless the escrow's actual ERC-20 debit equals the amount paid.
- **FEES-8 (Info). ARGUS's pool tax also charges the PoolManager.** A take to `0x6A3b` that leaves the caller's delta flat costs the PoolManager 1% of its own ARGUS, which backs every ARGUS claim and pool. This is existing ARGUS and v4 behaviour, not Portal 9 code (`FeesArcFork.t.sol::test_fork_takeToArgusMainPoolChargesThePoolManager`).
- **CORE-1. A router that takes custody of a seller's tokens before the swap collects the seller's dividend share of that sell** (`ArgusV6Portal.sol:520-531`; `ArgusV6Token.sol:321-338`). It is the same mechanism IA-2 proved for the Zap. The amount per sell is tiny, and the site's own Universal Router path and the Zap aren't affected. PLAUSIBLE.
  - **Fix:** an integrator note to sell through a settle-after-swap path.
- **CORE-2. One-signature launches (`launchWithPermit`) from 7702-delegated wallets depend on the delegate supporting ERC-1271** (`ArgusV6LaunchMath.sol:157-196`). Revert only, no loss. PLAUSIBLE.
  - **Fix:** the site falls back to a plain approve and launch when the signer has code and the permit simulation reverts.

- **SITE-5. DEPLOYING.md's production URL and post-deploy check point at arguspad.io, which redirects** (`ark-web/DEPLOYING.md:37`, `:408`). `curl -s https://arguspad.io/ | grep -c` has no `-L`, so it greps the redirect body and prints 0 for every deploy, good or bad.
  - **Fix:** use https://argus.world, or the service's own domain once H1 is resolved, with `curl -sL`.
- **SITE-32. The read-only database handles have no busy timeout, so reads fail as spurious 503s.**
  - **Where:** `lib/portal9IndexRead.ts:14`, `:55`, and the other `*IndexRead.ts` files. The writers set `busy_timeout=5000`; the readers set nothing.
  - **Scenario:** each runner pass opens, commits and closes. A reader that opens during the close or reopen gets "database is locked" and the page returns 503. Locally, with a paced writer, 1 of 970 reads failed, and during catch-up it gets far worse. Measured on Windows with Node 24; the container runs Linux with Node 22, where it is unmeasured.
  - **Fix:** `PRAGMA busy_timeout=2000` on every read-only handle.
- **SITE-33. Index freshness is the time of the last commit, not the distance from head** (`lib/portal9IndexHalt.ts:58-61`, `:73-85`). A lagging but progressing index reads as current: after an outage or a long backfill, each page re-stamps "now" while the index trails by hours. This is the "stale value, fresh clock" pattern.
  - **Fix:** stamp the page's last block timestamp, and refuse when it is older than the maximum age.
- **SITE-34. The 20,000-result cap is assumed, not checked, and the endpoint requirement isn't documented.**
  - **Where:** `lib/portal9Indexer.ts:9`, `portal9ExecutorIndexer.ts:33`, `portal9LaunchCompanions.ts:15`, `portal9EventIndexer.ts:31`; `DEPLOYING.md:325-328`.
  - **Scenario:** `rpc.mainnet.arc.io` refuses above 2,000 results. Arc RPCs refuse instead of truncating, so the `>= 20,000` checks are dead code.
  - **Fix:** document the getLogs range and result-cap requirements next to `PORTAL9_INDEX_RPC_URL`, and better, split on refusal (SITE-30).
- **SITE-35. The runners need an ARCHIVE endpoint, which isn't documented** (`lib/portal9EventIndexer.ts:100-106`, `:309-318`, `:323-336`). On a pruned endpoint, the event index never starts. QuickNode is full archive, so this only bites with another provider.
  - **Fix:** say "archive" in the docs, and run the start-block `getCode` check once per database instead of on every pass.
- **SITE-36. The executor index's start block isn't validated** (`tools/portal9-indexer/executor.ts:17`, `:26`). A start block set too high, for example the Portal's block instead of the executor's, silently drops all earlier buyback history.
  - **Fix:** require `getCode(executor, start-1) == 0x` once on a new database.
- **SITE-51. A claim flood pushes earlier claims out of the judged window** (`lib/portal9ClaimRead.ts:205-217`). About 11 claims of 50 zero-amount tokens exceed the default cap of 500 Claimed rows, so the window jumps past the real theft. It matters once SITE-50's rules exist.
  - **Fix:** the poller reads explicit ranges from its cursor and bisects on a 400. It never treats the default window as coverage.
- **SITE-52. The planned cold-key check can't see relayed or nested claims.** A claim sent through a relayer, a multicall or someone else's unlock carries its signatures in an internal call, so decoding the top-level calldata finds none. PLAUSIBLE; this is a design note for the follow-up PR.
  - **Fix:** recover signatures from call traces (check Arc's trace support first), or flag every claim whose top-level target isn't IdentityClaims as unverifiable.
- **SITE-53. Safe emergency sweeps of identity balances raise no finding** (`lib/portal9ClaimRead.ts:112-113`; `lib/portal9ClaimMonitor.ts:255-420`). They are the only identity outflow besides claims, and a compromised Safe signer set could drain identities silently, as far as the monitor goes.
  - **Fix:** a finding for every IdentityEmergencySweep or IdentitySwept event.
- **SITE-54. One operator token does four jobs, one of them inside a third-party uptime checker** (`lib/portal9ClaimApi.ts:59-70` and others). `PORTAL9_CLAIM_MONITOR_TOKEN` is the anomalies bearer, the operator login secret and session key, the health bearer and the debug bearer. The copy stored in the uptime service also opens the operator page. The impact is read-only.
  - **Fix:** a separate `PORTAL9_SERVICE_HEALTH_TOKEN`, and a fresh token per environment.

- **KEEP-72. The keeper's Railway settings live only in `keeper/railway.toml`, which CLI deploys don't apply** (`keeper/railway.toml:3-9`; `HANDOFF.md` 1.1; `docs/RAILWAY.md:5`, `:11`).
  - With root `/keeper` there is no `/keeper/Dockerfile`, so a `railway up` build falls back to auto-detection instead of `deploy/Dockerfile.railway`. It either fails, or runs an unaudited image if someone sets a start command by hand.
  - The restart policy also becomes ON_FAILURE × 10.
  - **Fix:** set the service variables `RAILWAY_DOCKERFILE_PATH` (to the Railway Dockerfile) and `RAILWAY_DEPLOYMENT_DRAINING_SECONDS=30` (KEEP-70). Set the health check and restart policy in the service settings. We already learned this on the chat setup.
- **KEEP-55. The cutover retires the old key `0x9452` but never revokes its on-chain roles** (`CUTOVER_RUNBOOK.md:229-231`). It is still the Portal 8 converter's `keeper()` and a Portal 7 forwarder keeper, though the new keeper needs neither role, and the key sat in several services' env vars. PLAUSIBLE (roles from the 2026-09-23/30 notes).
  - **Fix:** a retirement step: the Safe calls `rotateKeeper` on the converter (to a cold address) and revokes the forwarder role.
- **KEEP-5. The final gas check on an allowFailure aggregate3 bundle ignores the per-call success flags** (`core/gas/index.ts:181-189`, `:228`; `sender/index.ts:960`; `p6p7/actions.ts:41`). A starved or reverting inner call can be signed anyway in residual cases. Deterministic starvation of the last call is avoided by design, because gas comes from `eth_createAccessList` with margins.
  - **Fix:** decode the aggregate3 result and refuse if any inner call failed in the final check.
- **KEEP-32. During an `eth_simulateV1` outage, a lane holding a Portal 9 row that needs a fee bump or resend freezes for ALL modules, with no `stuck` alert** (`sender/index.ts:955-964`, `:872-878`, `:649-658`; `rpc/errors.ts:115`).
  - **Fix:** let the stuck path rebroadcast the same raw transaction without the simulation preflight, and alert.
- **KEEP-33. `eth_createAccessList` is required for every send, but it is never probed and has no alert of its own** (`core/gas/index.ts:149-173`; `sender/index.ts:406`; `rpc/pool.ts:1126-1136`). With endpoints that lack it, the keeper signs nothing, and reports only a generic "rpc-unavailable".
  - **Fix:** probe it at startup, as with `eth_simulateV1`, and raise a critical alert if no endpoint supports it.
- **KEEP-34. A lagging endpoint's "header not found" isolates a Portal 9 launch with backoff instead of retrying** (`rpc/errors.ts:100`, `:106`; `p9/isolation.ts:43`; `p9/simulation.ts:51`).
  - **Fix:** treat a top-level -32000 with no data as a transient endpoint error, and retry on another endpoint.
- **KEEP-35. The startup probe's `eth_simulateV1` call has a different shape from the production call** (`rpc/pool.ts:1128` vs `p9/simulation.ts:21`). The production call also leaves the simulated block's timestamp to the provider default.
  - **Fix:** probe with the production shape, and set the timestamp explicitly.
- **KEEP-36. Outer retries and receipt polls bypass the RPC deadline** (`rpc/pool.ts:802-834`; `rpc/multicall.ts:32-48`). With 2 hung endpoints out of 3, one receipt poll takes 30-45 s inside the lane's serial section, and a failing chunk takes up to 90 s.
  - **Fix:** pass the remaining deadline through `findFirst` and the multicall retries.
- **KEEP-37 and KEEP-76. RPC tokens are protected only by never building a message that contains a URL.**
  - **Where:** `supervisor/index.ts:57`, `rpc/pool.ts:348-349`, `log/index.ts:55-68`; `config/index.ts:178-194`, `:208`, `:305`; `alerts/index.ts`; `alerts/engine.ts:107`.
  - **Scenario:** the URLs aren't registered with the log scrubber, provider error bodies reach the logs, and alert payloads skip scrubbing. A URL pasted into `KEEPER_RPC_CAPS` is echoed in the crash output on every restart.
  - **Fix:** register every RPC URL and its token as secrets at config load, and scrub alert payloads.
- **KEEP-58. The shadow's expected-alert list misses Portal 8's own warm-up alerts** (`CUTOVER_RUNBOOK.md:112-120`). `p8:registry-gap` doesn't match the `registry-gap:*` pattern, and `p8:threshold-missing:*` isn't listed.
  - **Fix:** list both as expected during warm-up.
- **KEEP-75. Switching off one module in `send.json` wedges every lane holding a pending row of that module** (`sender/index.ts:794`, `:329`; `crank.ts:127`, `:131`). Lanes are shared, so a stuck Portal 9 row blocks P6/P7 and P8 on that lane until Portal 9 is switched back on, and the runbook's Portal 9 rollback does exactly this.
  - **Fix:** let a switched-off module's pending rows still be rebroadcast, bumped or cancelled.
- **KEEP-77. A malformed `send.json` or module YAML stops ALL signing silently** (`supervisor/send-control.ts:9-26`; `p8/operations.ts:11-17`). Failing closed is right, but the first signal comes 15 minutes later, and only for P6/P7.
  - **Fix:** a critical `send-control-invalid` alert when the file fails to parse.

## Known risks from the handoff: re-confirmed, or worse than stated

- **F1, the price-read write reserve (Q-28-1): re-confirmed, no worse than stated.** Reproduced in `test/audit-lead/pricing/PricingF1.t.sol`.
  - At the 120,000 floor, a price read using 107,169 gas or more makes the bond write revert, and griefed reads use about 110k. A 3-constituent basket with a smaller stipend lost its one refreshed constituent at 309,500.
  - At the 150,000 default, a revert needs a 137,016 read, so none happen.
  - The impact is the "bonded" badge only; swaps never revert.
  - The Safe's setter does enforce a floor, but it is 120k. The ≥ 150k rule lives only in the runbook.
  - **Your decision (Q-28-1):** keep the runbook rule, or make the on-chain floor 150,000 (a QuoteRegistry change plus a re-audit delta). Either way, pin it in the deploy config (DEPLOY-17).
- **KNOWN-WORSE items, listed above in their severity sections:** KEEP-30 (the getLogs deadline, which step-3b item D-14 marks fixed), SITE-1 (the proxy-hops default, worse than residual Low #24 and R3-M4), SITE-4 (the events API blocking, worse than residual Low #12) and ID-2 (held signatures surviving a pause).
