# migrate-checks

Read-only Arc measurements and pre-signing checks for Argus Migrate. The measurement scripts print `SKIPPED` and exit 0 when `ARC_RPC_URL` is unset; that is not a result. The pre-signing checks, `plan-step10`, `sell-floor` and `late-quote`, exit 1 instead, because a missing check must not look like a pass.

```
npm ci --ignore-scripts
ARC_RPC_URL=... npx tsx src/g1-block-timing.ts [--blocks 2000]
ARC_RPC_URL=... npx tsx scripts/g2-scan-logs.ts --address <pool> --from <creation> --to <block> --out pool.jsonl
ARC_RPC_URL=... npx tsx src/g2-pool-check.ts --block <block> --pool-logs pool.jsonl
ARC_RPC_URL=... npx tsx src/g2-recovery.ts --block <block> --depositable <raw KAIRO, from the snapshot tool> [--fixture path.json]
ARC_RPC_URL=... npx tsx src/sell-floor.ts --amount <raw KAIRO> --safe <Safe> [--block <block>] [--json path.json]
ARC_RPC_URL=... npx tsx src/plan-step10.ts --migration <addr> --new-token <addr> --new-tokens-held <raw> [--ack-safe-supply-bps N] [--accept-existing-balance <raw>] [--json path.json]
ARC_RPC_URL=... npx tsx src/late-quote.ts --migration <addr> --amount <raw old token> [--block N] [--slippage-bps 100] [--json path.json]
ARC_RPC_URL=... npx tsx src/classify-holders.ts --block <block> --holders holder-contracts.csv --token <addr> --out out.csv [--logs token.jsonl]
```

**g1-block-timing** samples at least 2000 consecutive blocks: the share whose timestamp equals the previous block's, the interval distribution, the measured range, and an ordering indicator over blocks with two or more transactions.

**g2-pool-check** reads the KAIRO v3 pool at one stated block: `factory()`, tokens, fee, tick spacing, `slot0`, liquidity, balances, every Mint, the position NFT and its owner, the links between that owner and the launcher, and whether recent sells burned anything in their own transaction. It ends by saying which PRD G2 assumptions are CONFIRMED, REFUTED or NOT DETERMINABLE.

**g2-recovery** recomputes the PRD section 4 table from measured state with exact Uniswap V3 math (`src/v3-math.ts`) across every initialized tick read from the pool's bitmap. `contracts-migrate/test/fork/KairoSell.fork.t.sol` holds that math against a real `pool.swap`.

**g2-scan-logs** dumps one address's logs, resumably. Public Arc endpoints rate-limit `eth_getLogs` (code -32005) and refuse ranges somewhere between 5,000 and 10,000 blocks, so scans use chunks of 5,000.

**sell-floor** is runbook step 6 (ruling W3): the exact V3 output for the amount actually withdrawn, at the block the Safe signs, minus 1%. It prints the approve and the `SwapRouter02.exactInputSingle` the Safe should sign, and why it uses the router with `sqrtPriceLimitX96 = 0`. `contracts-migrate/test/fork/SellFloor.fork.t.sol` sends the printed calldata unchanged at three sizes, and shows the same swap reverting with the floor raised 2%. `scripts/sell-floor-fixture.ts` regenerates its fixture.

**plan-step10** is PRD v1.4 runbook step 9 (ruling W2, closes F-1; the tool keeps its old name). `amount` is every new token the Safe holds, and `rateWad = floor(amount * 1e18 / totalDeposited)`, so the only surplus is the rate's rounding. **It has no rate option, and it must never get one.** It reads `totalDeposited` and the owner's balance on-chain, refuses holdings that don't match, refuses a Safe below 70% of supply unless the share is stated by hand (X2), simulates approve and `depositNewToken` from the owner on a throwaway local anvil fork, checks the result including `outstanding`, and prints the Safe's transactions. The simulation also carries R-5's refusals: a token with no Portal 9 launch, or quoted in another token, fails it. Exit codes: 0 good, 1 bad input or RPC, 2 refused, 3 the simulation disagreed. `anvil` must be on the PATH. Nothing is sent to `ARC_RPC_URL` except reads.

**What it can't catch.** The rate is worked out from `amount`, so the contract's coverage check always passes and can't save you. These can still get a wrong rate through, and the tool can only bound them or make them visible:
- Tokens that aren't in the Safe lower it. Below 70% of supply the tool refuses until `--ack-safe-supply-bps` states the share. Between 70% and the true figure, a rate up to about 26% too low (70% against 94.9%) can pass with no statement. Read the "READ THIS BEFORE SIGNING" line.
- Tokens in the Safe that aren't meant for depositors raise it. Only the signers know.

It also can't know that `--new-token` is the token you launched, beyond R-5's check that it is a Portal 9 launch on USDC, or that `ARC_RPC_URL` is honest: a local fork with doctored state reports chain 5042 too. And `MAX_INITIAL_SURPLUS_BPS` is a getter read, not a bytecode check: confirming the deployed contract is runbook step 3 (W7).

**late-quote** computes R-7's numbers for a given old-token amount at one block: the source pool's exact output (`src/v3-math.ts`), the buy tax and any live surcharge, the new token's exact output (`src/v4-math.ts`, read through `PoolManager.extsload`), and the payout and penalty. It prints `minUsdcOut` and `minNewOut` with a stated slippage margin, 100 bps per swap by default. `minNewOut` is what the buy pays for `minUsdcOut`, less the margin again, because a sell that comes in at its own minimum leaves the buy that much less to spend. It refuses an amount that either swap can't fully take, because R-7 reverts on a partial fill. The holder page should use the same numbers, and quote again right before sending: the numbers are only right at the block they were read, and a claim can be sandwiched inside its minimums (AR-11). `v3-math` only sells token1, which is KAIRO's direction, so the tool refuses an old token that is token0.

**build-portal9-fixture.sh** regenerates `contracts-migrate/test/fixtures/portal9/` from the pinned Portal 9 commit, from a `git archive` and its own pinned submodule commits, with Portal 9's own compiler settings. `--check` rebuilds and fails unless the committed fixture comes out byte-identical.

`npm test` runs the unit tests. `npm run prove:step10` (after `forge build`) proves `plan-step10` on a local anvil against a real `ArgusMigration` with mock tokens, and repeats the happy path over Arc's state if `ARC_RPC_URL` is set.

`npm run prove:late-quote` (after `forge build`) holds `late-quote` to real swaps. On a local `arc-anvil` fork of Arc, where USDC's precompile really runs, it deploys the Portal 9 line from the fixture, launches and runs real late claims with the printed minimums, at three sizes in both pool orientations. Every number must match to the raw unit. Everything is sent to the local fork by impersonation. It needs Circle's `arc-anvil` at `~/.arc-foundry/v0.8.0-2/bin`, or `ARC_ANVIL`.

`npm run prove:local` (after `forge build` in `contracts-migrate`) proves the mechanics on a local anvil with mock contracts. It teaches nothing about Arc.
