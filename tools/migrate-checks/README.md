# migrate-checks

Read-only Arc measurements and pre-signing checks for Argus Migrate. The measurement scripts print `SKIPPED` and exit 0 when `ARC_RPC_URL` is unset; that is not a result. The two pre-signing checks, `plan-step10` and `sell-floor`, exit 1 instead, because a missing check must not look like a pass.

```
npm ci --ignore-scripts
ARC_RPC_URL=... npx tsx src/g1-block-timing.ts [--blocks 2000]
ARC_RPC_URL=... npx tsx scripts/g2-scan-logs.ts --address <pool> --from <creation> --to <block> --out pool.jsonl
ARC_RPC_URL=... npx tsx src/g2-pool-check.ts --block <block> --pool-logs pool.jsonl
ARC_RPC_URL=... npx tsx src/g2-recovery.ts --block <block> --depositable <raw KAIRO, from the snapshot tool> [--fixture path.json]
ARC_RPC_URL=... npx tsx src/sell-floor.ts --amount <raw KAIRO> --safe <Safe> [--block <block>] [--json path.json]
ARC_RPC_URL=... npx tsx src/plan-step10.ts --migration <addr> --new-token <addr> --new-tokens-held <raw> --operator <EOA> --reserve-in-deposit <raw> \
    [--top-up-later <raw>] [--ack-total-reserve-bps N] [--ack-safe-supply-bps N] [--accept-existing-balance <raw>] [--json path.json]
ARC_RPC_URL=... npx tsx src/classify-holders.ts --block <block> --holders holder-contracts.csv --token <addr> --out out.csv [--logs token.jsonl]
```

**g1-block-timing** samples at least 2000 consecutive blocks: the share whose timestamp equals the previous block's, the interval distribution, the measured range, and an ordering indicator over blocks with two or more transactions.

**g2-pool-check** reads the KAIRO v3 pool at one stated block: `factory()`, tokens, fee, tick spacing, `slot0`, liquidity, balances, every Mint, the position NFT and its owner, the links between that owner and the launcher, and whether recent sells burned anything in their own transaction. It ends by saying which PRD G2 assumptions are CONFIRMED, REFUTED or NOT DETERMINABLE.

**g2-recovery** recomputes the PRD section 4 table from measured state with exact Uniswap V3 math (`src/v3-math.ts`) across every initialized tick read from the pool's bitmap. `contracts-migrate/test/fork/KairoSell.fork.t.sol` holds that math against a real `pool.swap`.

**g2-scan-logs** dumps one address's logs, resumably. Public Arc endpoints rate-limit `eth_getLogs` (code -32005) and refuse ranges somewhere between 5,000 and 10,000 blocks, so scans use chunks of 5,000.

**sell-floor** is runbook step 6 (ruling W3): the exact V3 output for the amount actually withdrawn, at the block the Safe signs, minus 1%. It prints the approve and the `SwapRouter02.exactInputSingle` the Safe should sign, and why it uses the router with `sqrtPriceLimitX96 = 0`. `contracts-migrate/test/fork/SellFloor.fork.t.sol` sends the printed calldata unchanged at three sizes, and shows the same swap reverting with the floor raised 2%. `scripts/sell-floor-fixture.ts` regenerates its fixture.

**plan-step10** is runbook step 10 (ruling W2, closes F-1). `amount` comes from holdings and the rate from `amount`. **It has no rate option, and it must never get one.** It reads `totalDeposited` and the owner's balance on-chain, refuses holdings that don't match, refuses a reserve above 20% of `amount` (W1), simulates approve and `depositNewToken` (and any `topUp`) from the owner on a throwaway local anvil fork, checks the result, and prints the Safe's transactions. Exit codes: 0 good, 1 bad input or RPC, 2 refused, 3 the simulation disagreed. `anvil` must be on the PATH. Nothing is sent to `ARC_RPC_URL` except reads.

**What it can't catch.** The rate is worked out from `amount`, so the contract's coverage check always passes and can't save you. These can still get a wrong rate through, and the tool can only bound them or make them visible:
- `--reserve-in-deposit` lowers the rate by up to 1.25x, by design (W1).
- `--top-up-later` lowers it by any factor, because `amount` is holdings minus that number. Above 20% of holdings the tool refuses until `--ack-total-reserve-bps` states the share, worked out by hand.
- Tokens that aren't in the Safe lower it. The tool refuses more than 0.01% of holdings on `--operator`, but that address is typed, and a wrong one passes. The Safe's share of supply is the backstop: below 70% it refuses until `--ack-safe-supply-bps` states it. Between 70% and the true figure, a rate up to about 26% too low (70% against 94.9%) can pass with no statement, and about 41% too low with a reserve of just under 20% on top. Read the "READ THESE BEFORE SIGNING" line.
- Tokens in the Safe that aren't meant for depositors raise it. Only the signers know.

It also can't know that `--new-token` is the token you launched, or that `ARC_RPC_URL` is honest: a local fork with doctored state reports chain 5042 too. And `MAX_INITIAL_SURPLUS_BPS` is a getter read, not a bytecode check: confirming the deployed contract is runbook step 3 (W7).

`npm test` runs the unit tests. `npm run prove:step10` (after `forge build`) proves `plan-step10` on a local anvil against a real `ArgusMigration` with mock tokens, and repeats the happy path over Arc's state if `ARC_RPC_URL` is set.

`npm run prove:local` (after `forge build` in `contracts-migrate`) proves the mechanics on a local anvil with mock contracts. It teaches nothing about Arc.
