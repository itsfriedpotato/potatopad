# migrate-checks

Read-only Arc measurements and pre-signing checks for Argus Migrate. The measurement scripts print `SKIPPED` and exit 0 when `ARC_RPC_URL` is unset; that is not a result. The pre-signing checks, `plan-step10`, `sell-floor` and `late-quote`, exit 1 instead, because a missing check must not look like a pass.

```
npm ci --ignore-scripts
ARC_RPC_URL=... npx tsx src/g1-block-timing.ts [--blocks 2000]
ARC_RPC_URL=... npx tsx scripts/g2-scan-logs.ts --address <pool> --from <creation> --to <block> --out pool.jsonl
ARC_RPC_URL=... npx tsx src/g2-pool-check.ts --block <block> --pool-logs pool.jsonl
ARC_RPC_URL=... npx tsx src/g2-recovery.ts --block <block> --depositable <raw KAIRO, from the snapshot tool> [--fixture path.json]
ARC_RPC_URL=... npx tsx src/sell-floor.ts --amount <raw KAIRO> --safe <Safe> --migration <addr> --portal <addr> --migration-deploy-tx <hash> [--ack-below-reference-bps N] [--json path.json]
ARC_RPC_URL=... npx tsx src/sell-floor.ts --rehearsal --amount <raw KAIRO> [--block <block>] [--recipient <addr>] [--json path.json]
ARC_RPC_URL=... npx tsx src/plan-step10.ts --migration <addr> --new-token <addr> --new-tokens-held <raw> --safe <addr> --portal <addr> --migration-deploy-tx <hash> --sale-tx <hash> --launch-tx <hash> [--ack-safe-supply-bps N] [--ack-held-below-dev-buy <raw>] [--ack-held-above-dev-buy <raw>] [--ack-dev-buy-short <raw>] [--ack-launch-terms buy,sell,dividends,mode] [--ack-launch-shape <launch tx hash>] [--accept-existing-balance <raw>] [--json path.json]
ARC_RPC_URL=... npx tsx src/plan-step10.ts --preflight --migration <addr> --safe <addr> --portal <addr> --migration-deploy-tx <hash>
ARC_RPC_URL=... npx tsx src/late-quote.ts --migration <addr> --amount <raw old token> [--block N] [--slippage-bps 100] [--rehearsal] [--json path.json]
ARC_RPC_URL=... npx tsx src/classify-holders.ts --block <block> --holders holder-contracts.csv --token <addr> --out out.csv [--logs token.jsonl]
```

**g1-block-timing** samples at least 2000 consecutive blocks: the share whose timestamp equals the previous block's, the interval distribution, the measured range, and an ordering indicator over blocks with two or more transactions.

**g2-pool-check** reads the KAIRO v3 pool at one stated block: `factory()`, tokens, fee, tick spacing, `slot0`, liquidity, balances, every Mint, the position NFT and its owner, the links between that owner and the launcher, and whether recent sells burned anything in their own transaction. It ends by saying which PRD G2 assumptions are CONFIRMED, REFUTED or NOT DETERMINABLE.

**g2-recovery** recomputes the PRD section 4 table from measured state with exact Uniswap V3 math (`src/v3-math.ts`) across every initialized tick read from the pool's bitmap. `contracts-migrate/test/fork/KairoSell.fork.t.sol` holds that math against a real `pool.swap`.

**g2-scan-logs** dumps one address's logs, resumably. Public Arc endpoints rate-limit `eth_getLogs` (code -32005) and refuse ranges somewhere between 5,000 and 10,000 blocks, so scans use chunks of 5,000.

**sell-floor** is runbook step 6 (ruling W3): the exact V3 output for the amount actually withdrawn, at the block the Safe signs, minus 1%. It prints the approve and the `SwapRouter02.exactInputSingle` the Safe should sign, and why it uses the router with `sqrtPriceLimitX96 = 0`.

**The 1% floor only covers movement after the read.** Anyone holding KAIRO can sell first, and the floor follows them down. A real holder's 13M sold ahead of the 50% row's sale costs depositors 14.3% and still clears a 1% floor. So the tool also:
- runs every check on the deployment (`--preflight` below), then requires Withdrawn and `withdrawnAmount == --amount`;
- refuses a head over 600 seconds old (`STALE_HEAD`);
- compares this sale to what the same amount would have paid at the migration's snapshot block, which nobody can move now and which the announcement's numbers came from, and about an hour ago, because a rise during the window is otherwise room for a sell ahead of the read. More than 5% below the higher of the two is refused (`BELOW_REFERENCE`) until the exact shortfall in bps, rounded up, is stated with `--ack-below-reference-bps`.

**What that leaves:** a sell over an hour before the read, with the price left down, gets past the recent half: only the snapshot then applies. And a sell ahead of the read that stays under the 5% can still be taken. On the 50% row, measured: 4M KAIRO ahead passes at 484 bps, which is $2,123 less for depositors. Look at the pool's recent swaps before signing. Honest price falls during the 14-day window use up the same 5%, and then need the statement.

`--recent-reference-blocks` shortens the hour, which weakens the check, and the output says so. It exists because a fork can't mine an hour of blocks in a proof: don't use it for signing.

`--rehearsal` gives a number at any block, with none of those checks, and prints NOT FOR SIGNING. `scripts/sell-floor-fixture.ts` builds with it, and `contracts-migrate/test/fork/SellFloor.fork.t.sol` sends those bytes unchanged at three sizes and shows the same swap reverting with the floor raised 2%. `npm run prove:sell-floor` holds the checks to real swaps on a fork.

**plan-step10** is PRD v1.4 runbook step 9 (ruling W2, closes F-1; the tool keeps its old name). `amount` is every new token the Safe holds, and `rateWad = floor(amount * 1e18 / totalDeposited)`, so the only surplus is the rate's rounding. **It has no rate option, and it must never get one.** It reads `totalDeposited` and the owner's balance on-chain, refuses holdings that don't match, refuses a Safe below 70% of supply unless the share is stated by hand (X2), simulates approve and `depositNewToken` from the owner on a throwaway local anvil fork, checks the result including `outstanding`, and prints the Safe's transactions. It also requires `--portal` to equal the migration's `portal()` and `--safe` its `owner()`, the runtime code at `--migration` to match `src/argus-migration.pin.json` with immutables and metadata masked (`MIGRATION_CODE`), and `--migration-deploy-tx` to be a plain creation of that address from the pinned creation code (`MIGRATION_PROVENANCE`). **The runtime check alone can't bind it:** storage comes from init code, so the pinned runtime behind hand-written init code can be Withdrawn and owned by the Safe from birth. With the real constructor proven, a stranger's genuine copy naming the Safe as owner stays in Created, because only the owner can move it. Record the deployment's hash at runbook step 3. On chain 5042 it also reads back oldToken, sourcePool, poolManager, the 25% penalty and ruling V3's duration bounds, and requires the Portal's `lineControl().safe()` to be the owner (Y7, `OWNER_NOT_LINE_SAFE`). **`--portal` is stated by the operator until O6 gives an address.** Then set `ARC_PORTAL` in `src/migration-checks.ts` to the deploy script's value, which a unit test holds equal, and any other Portal is refused (`PORTAL_NOT_PINNED`). Until then a stub Portal naming the Safe would pass, and every tool's output says THE PORTAL IS NOT PINNED: check the address against Portal 9's deployment record. **Setting it is a launch gate.** Exit codes: 0 good, 1 bad input or RPC, 2 refused, 3 the simulation disagreed or a stray balance needs stating. `anvil` must be on the PATH. Nothing is sent to `ARC_RPC_URL` except reads.

**Own-launch check (ruling Z2, `src/own-launch.ts`).** R-5 can only prove "a Portal 9 launch quoted in USDC", so a stranger's look-alike sent to the Safe passes the contract, for good. `--launch-tx` is required. The planner reads that transaction and its receipt at the plan's block and refuses, exit 2, with a named reason, unless all of this holds:

| Reason | What it means |
|---|---|
| `TX_NOT_FOUND` | The endpoint has no such mined transaction, or the receipt's block isn't on the chain being read |
| `NOT_A_SAFE` | The migration's owner has no code, or doesn't answer `getThreshold` |
| `TX_FAILED` | The transaction reverted |
| `SAFE_EXECUTION_FAILED` | The owner Safe logged `ExecutionFailure`: with a nonzero `safeTxGas` the outer transaction can succeed while the call failed |
| `NO_LAUNCH_EVENT` | No `Launched` from the migration's own `portal()`. The same event from any other contract doesn't count |
| `MORE_THAN_ONE_LAUNCH` | Two launches naming the Safe. A stranger's own launch bundled beside the Safe's is ignored |
| `TOKEN_MISMATCH` | The event's token isn't `--new-token` |
| `LAUNCHER_NOT_OWNER` | `Launched.launcher` isn't the owner. `creator` is never used for this: a contract launcher's payout wallet can name anyone |
| `NOT_EXECUTED_BY_SAFE` | What the owner Safe executed, read from SafeL2's own `SafeMultiSigTransaction` log before the launch or else from the transaction's input, isn't `launch` on the Portal, alone or through a canonical MultiSend of only the USDC approve and the launch. A relayed `launchWithPermit`, a module, a MultiSend with any other leg, or a look-alike MultiSend is refused. A nested owner or a batch executor passes on a SafeL2's log. A shape this can't read, such as a non-L2 Safe's wrapped execution or a fee and launch in one batch, has one way past: the transaction's hash, stated with `--ack-launch-shape`, which still needs `launcher == owner`, one launch naming the Safe and the Safe's `ExecutionSuccess` after it. A relayed `launchWithPermit` would pass that too, so the output says STATED BY HAND. Be sure |
| `QUOTE_NOT_USDC` | The event's quote isn't the migration's `quoteToken` |
| `RECORD_MISMATCH` | `launches(newToken)` disagrees with the event on quote, hook or pool id, the key doesn't hash to that pool id, or the orientation is wrong |
| `LAUNCH_BEFORE_WITHDRAWAL` | At the launch's block the migration hadn't reached Withdrawn, so the sale can't have paid for it |
| `TERMS_NOT_RUNBOOK` | Not buy tax 100, sell tax 100, dividends lane 0, wallet payout (step 8). The launch can't be repeated, so the exact terms stated with `--ack-launch-terms` get past it |
| `SALE_TX` | `--sale-tx` doesn't have exactly one swap in the migration's `sourcePool` paying the Safe for exactly `withdrawnAmount`, after the withdrawal and before the launch. A stranger's swap bundled beside it is ignored. This reads the swap's recipient, not who paid: a stranger's swap of exactly that size paying the Safe would pass, if someone gave its hash |
| `DEV_BUY_SHORT` | The seed, dev buy and launch fee spent more than a dollar less than the sale paid after the 2.5% (Y3, Y4). Half the money costs under 5% of the tokens, so the 70% floor can't see this. Only the exact shortfall, stated with `--ack-dev-buy-short`, gets past it |
| `NO_DEV_BUY` | Not exactly one `OpeningBuy` for this token in the transaction (Y3) |
| `DEV_BUY_NOT_TO_SAFE` | The dev buy was delivered to someone else (Y3) |
| `HOLDINGS_DIFFER_FROM_DEV_BUY` | The Safe doesn't hold exactly the dev buy's output. A dev lock or a transfer, and the rate would be too low for good. Only the exact difference, stated with `--ack-held-below-dev-buy` or `--ack-held-above-dev-buy`, gets past it |
| `PLANNED_TOKEN_MISMATCH` | The token in the printed `depositNewToken` isn't the event's token topic, compared as bytes |

**Runbook step 3, and again before step 5:** `plan-step10 --preflight`. It runs only the checks on the deployment, in any phase, takes no launch or sale, and prints the phase and every immutable. Read each against the plan: ruling V3's bounds allow a 30-day claim window where the PRD says 90, and only a person reading the number can see that. They have no override, and `cancel()` is gone once step 5 runs, so find out now. `sell-floor` runs them too, before the sale.

**Runbook step 8:** execute `launch` from the Safe, alone or batched with only the USDC approve, with no other leg, and send the fee (step 7) separately. On a non-L2 Safe, call `execTransaction` directly, not through a relayer or batch executor. Execute right after the last signature: `execTransaction` is permissionless once signed. Check the calldata's terms, recipient, dev lock (none) and amount before signing: nothing here can see them until the launch has happened, and it can't be repeated.

**Runbook step 9:** take the hash of the Safe's step 8 execution from the Safe's transaction history and pass it as `--launch-tx`, the step 6 sale's as `--sale-tx`, and the step 3 deployment's as `--migration-deploy-tx`. The planner prints the transaction, block, Safe, Portal, token, quote, pool id, creator, terms and dev buy above the plan. Read them. The simulation also asserts that the pool the contract stores is the event's pool.

**What it can't catch.** The rate is worked out from `amount`, so the contract's coverage check always passes and can't save you. These can still get a wrong rate through, and the tool can only bound them or make them visible:
- Tokens that aren't in the Safe lower it, if someone states the difference by hand. Below 70% of supply the tool also needs `--ack-safe-supply-bps`.
- Tokens in the Safe that aren't meant for depositors raise it. Only the signers know.

Z2 proves the Safe launched this token, not that the launch's name, creator wallet or terms are the intended ones: those are printed for the signers to read. It also can't know that `ARC_RPC_URL` is honest: a local fork with doctored state reports chain 5042 too. And `MAX_INITIAL_SURPLUS_BPS` is a getter read, not a bytecode check: confirming the deployed contract is runbook step 3 (W7).

**late-quote** computes R-7's numbers for a given old-token amount at one block: the source pool's exact output (`src/v3-math.ts`), the buy tax and any live surcharge, the new token's exact output (`src/v4-math.ts`, read through `PoolManager.extsload`), and the payout and penalty. It refuses a v4 protocol fee on the swap's side, which its math leaves out, and runtime code at `--migration` that isn't the pin. That's the runtime check only: a holder page should hold the address as a constant, because this tool doesn't take a deployment hash. It prints `minUsdcOut` and `minNewOut` with a stated slippage margin, 100 bps per swap by default. `minNewOut` is what the buy pays for `minUsdcOut`, less the margin again, because a sell that comes in at its own minimum leaves the buy that much less to spend. It refuses an amount that either swap can't fully take, because R-7 reverts on a partial fill. The holder page should use the same numbers, and quote again right before sending: the numbers are only right at the block they were read, and a claim can be sandwiched inside its minimums (AR-11). `v3-math` only sells token1, which is KAIRO's direction, so the tool refuses an old token that is token0.

**build-portal9-fixture.sh** regenerates `contracts-migrate/test/fixtures/portal9/` from the pinned Portal 9 commit, from a `git archive` and its own pinned submodule commits, with Portal 9's own compiler settings. `--check` rebuilds and fails unless the committed fixture comes out byte-identical.

`npm test` runs the unit tests. `npm run prove:step10` (after `forge build`) proves `plan-step10` on a local anvil against a real `ArgusMigration` with mock tokens.

`npm run prove:own-launch` (after `forge build`) proves Z2 on a local `arc-anvil` fork of Arc, with the Portal 9 line from the fixture, real KAIRO, Arc's real USDC, and real Safes (Arc's own SafeL2 v1.4.1 and v1.3.0 singletons). Each Safe executes through `execTransaction` with the pre-validated signature form, sent by an impersonated owner, so no key exists. Its `arc-anvil` requirement is the same as `prove:late-quote`'s.

`npm run prove:late-quote` (after `forge build`) holds `late-quote` to real swaps. On a local `arc-anvil` fork of Arc, where USDC's precompile really runs, it deploys the Portal 9 line from the fixture, launches and runs real late claims with the printed minimums, at three sizes in both pool orientations. Every number must match to the raw unit. Everything is sent to the local fork by impersonation. It needs Circle's `arc-anvil` at `~/.arc-foundry/v0.8.0-2/bin`, or `ARC_ANVIL`.

**The proofs reach `ARC_RPC_URL` only through `scripts/relay-process.ts`**, a read-only loopback relay in its own process, so the URL isn't in anvil's argv and a tool's synchronous run can't deadlock the fork behind it.

`npm run measure:z3` (after `forge build`) runs ruling Z3's measurement on a fork at the current head, with `sell-floor`'s printed calldata and `late-quote`'s printed minimums, and holds each quote to a real late claim. Run it again at launch.

`npm run prove:local` (after `forge build` in `contracts-migrate`) proves the mechanics on a local anvil with mock contracts. It teaches nothing about Arc.
