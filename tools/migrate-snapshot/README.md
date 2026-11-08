# migrate-snapshot

Builds the Argus Migrate snapshot (PRD section 3): replays `Transfer` logs from the token's creation block to the snapshot block, computes balances, and writes a Merkle tree whose leaves match `ArgusMigration.deposit` byte for byte.

```
npm ci --ignore-scripts
ARC_RPC_URL=... npx tsx src/snapshot.ts --token 0x3EAd4E80e9e5bC0e01682D7Ee74C4881b040D3EA \
    --block <snapshot block> --exclusions exclusions.kairo.txt --out output
```

Optional: `--creation-block N` (otherwise found by bisecting `eth_getCode`; both this and the replay need an archive-capable endpoint), `--chunk N` (default 10000, halved automatically when a range is refused; a rate limit is waited out).

Writes `snapshot.csv`, `excluded.csv`, `tree.json` (the `StandardMerkleTree` dump, leaf types `["address","uint256"]`), `proofs.json` and `holder-contracts.csv`.

Built-in exclusions: zero, `0x...dEaD`, the KAIRO v3 pool, the Arc v4 PoolManager. **Tolly's FeeLocker is listed in `exclusions.kairo.txt`, not built in. That file applies ruling W6: exclude only proven pools and lockers. It is measured at block 29,194,401, so re-run `tools/migrate-checks/src/classify-holders.ts` at the real snapshot block before publishing a root.**

Exit codes: 0 ok; 1 bad input or RPC failure; 2 replay inconsistent (negative balance, malformed exclusions, empty tree); 3 the supply self-check failed.

The RPC URL only ever comes from the environment and is scrubbed from every printed error.

`npm test` runs the unit tests. `npm run prove:local` (after `forge build` in `contracts-migrate`) runs the tool against a local anvil, checks every balance against the chain's own `balanceOf`, runs the three failure cases, and regenerates `contracts-migrate/test/fixtures/merkle-parity.json`.
