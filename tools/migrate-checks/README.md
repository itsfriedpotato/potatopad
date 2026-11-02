# migrate-checks

Read-only Arc measurements for Argus Migrate. Both scripts print `SKIPPED` and exit 0 when `ARC_RPC_URL` is unset; that is not a result.

```
npm ci --ignore-scripts
ARC_RPC_URL=... npx tsx src/g1-block-timing.ts [--blocks 2000]
ARC_RPC_URL=... npx tsx scripts/g2-scan-logs.ts --address <pool> --from <creation> --to <block> --out pool.jsonl
ARC_RPC_URL=... npx tsx src/g2-pool-check.ts --block <block> --pool-logs pool.jsonl
ARC_RPC_URL=... npx tsx src/g2-recovery.ts --block <block> --depositable <raw KAIRO, from the snapshot tool> [--fixture path.json]
```

**g1-block-timing** samples at least 2000 consecutive blocks: the share whose timestamp equals the previous block's, the interval distribution, the measured range, and an ordering indicator over blocks with two or more transactions.

**g2-pool-check** reads the KAIRO v3 pool at one stated block: `factory()`, tokens, fee, tick spacing, `slot0`, liquidity, balances, every Mint, the position NFT and its owner, the links between that owner and the launcher, and whether recent sells burned anything in their own transaction. It ends by saying which PRD G2 assumptions are CONFIRMED, REFUTED or NOT DETERMINABLE.

**g2-recovery** recomputes PRD section 4.3 from measured state with exact Uniswap V3 math (`src/v3-math.ts`) across every initialized tick read from the pool's bitmap. `contracts-migrate/test/fork/KairoSell.fork.t.sol` holds that math against a real `pool.swap`.

**g2-scan-logs** dumps one address's logs, resumably. Public Arc endpoints rate-limit `eth_getLogs` (code -32005) and refuse ranges somewhere between 5,000 and 10,000 blocks, so scans use chunks of 5,000.

`npm run prove:local` (after `forge build` in `contracts-migrate`) proves the mechanics on a local anvil with mock contracts. It teaches nothing about Arc.
