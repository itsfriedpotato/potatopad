# migrate-checks

Read-only Arc measurements for Argus Migrate. Both scripts print `SKIPPED` and exit 0 when `ARC_RPC_URL` is unset; that is not a result.

```
npm ci --ignore-scripts
ARC_RPC_URL=... npx tsx src/g1-block-timing.ts [--blocks 2000]
ARC_RPC_URL=... npx tsx src/g2-pool-check.ts [--tolly-factory 0x..] [--fee-locker 0x..]
```

**g1-block-timing** samples at least 2000 consecutive blocks: the share whose timestamp equals the previous block's, the interval distribution, the measured range, and an ordering indicator over blocks with two or more transactions.

**g2-pool-check** reads the KAIRO v3 pool: `factory()`, tokens, fee, tick spacing, `slot0`, liquidity, balances, the first Mint's tick range and the LP owner (through the position manager when one was used), and the burn share of sampled sells. It ends by saying which PRD G2 assumptions are CONFIRMED, REFUTED or NOT DETERMINABLE. Tolly's factory and FeeLocker addresses are in neither the PRD nor this repo, so those two stay NOT DETERMINABLE until they are passed in.

`npm run prove:local` (after `forge build` in `contracts-migrate`) proves the mechanics on a local anvil with mock contracts. It teaches nothing about Arc.
