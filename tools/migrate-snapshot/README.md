# migrate-snapshot

Builds the Argus Migrate snapshot (PRD section 3): replays `Transfer` logs from the token's creation block to the snapshot block, computes balances, and writes a Merkle tree whose leaves match `ArgusMigration.deposit` byte for byte.

```
npm ci --ignore-scripts
ARC_RPC_URL=... npx tsx src/snapshot.ts --token 0x3EAd4E80e9e5bC0e01682D7Ee74C4881b040D3EA \
    --block <snapshot block> --exclusions exclusions.kairo.txt --out output --other-lp include
```

**KAIRO runs use `--other-lp include`** (O13, ruled by the owner on 2026-11-08). The flag is never optional: without it the tool refuses, exit 4, so a run can't default silently. Before any root is published, compare the run's `other-lp.csv` with M1.1's six ranges (`docs/migrate/M1_1_REPORT.md` §3).

Optional: `--creation-block N` (otherwise found by bisecting `eth_getCode`; both this and the replay need an archive-capable endpoint), `--chunk N` (default 10000, halved automatically when a range is refused; a rate limit is waited out), `--lp-pool <addr>|none` (default the KAIRO v3 pool), `--position-manager <addr>` (default Arc's shared Uniswap V3 position manager `0x39654A85A4C05127f5Fd6ED22CAeC077A0fB1377`), `--ack-pool-unexplained-raw N`.

Writes `snapshot.csv`, `excluded.csv`, `tree.json` (the `StandardMerkleTree` dump, leaf types `["address","uint256"]`), `proofs.json`, `holder-contracts.csv`, `other-lp.csv` (every live position in the LP pool) and `lp-credits.csv`.

Built-in exclusions: zero, `0x...dEaD`, the KAIRO v3 pool, the Arc v4 PoolManager. **Tolly's FeeLocker is listed in `exclusions.kairo.txt`, not built in. That file applies ruling W6: exclude only proven pools and lockers. It is measured at block 29,194,401, so re-run `tools/migrate-checks/src/classify-holders.ts` at the real snapshot block before publishing a root.**

## Round 8 T15: what the replay is checked against

**Dropped or repeated logs.** The supply check sums every balance and compares it to `totalSupply`. A transfer between two holders doesn't move that sum, so a dropped or repeated one passed it. Now:
- no log may come back twice, by transaction hash and log index, and no two logs may claim the same place in a block (`DUPLICATE_LOG`, exit 2). Log indexes count every log in a block, so a token's own logs are never consecutive and a gap in them proves nothing; that is why the next check exists;
- a log outside the block range it was asked for, or a removed one, stops the run (exit 2);
- after the replay, **every address any log touched, including those it leaves at zero, is compared with the token's own `balanceOf` at the snapshot block** (`RECONCILE FAILED`, exit 3). A dropped or repeated transfer moves two balances, so it can't pass. With the supply check, an address no log names must hold nothing. `proofs.json` records the count as `reconciled`.

**KAIRO in other LPs' positions.** The KAIRO v3 pool is excluded, and with it every KAIRO in it, including about 17.3M (block 29,194,401, M1.1's hand estimate) in six ranges that belong to other LPs, not to the FeeLocker. Now the tool:
1. finds every position Arc's position manager holds in the pool: each of the pool's `Mint` logs by the manager, matched to the manager's `IncreaseLiquidity` after it in the same transaction;
2. values each at the snapshot block exactly as its owner would get it back, principal and fees, by the manager's own `decreaseLiquidity` and `collect` in one `multicall`, read-only (`eth_call`) from the owner;
3. **proves the list is whole:** the pool's balance must equal every position plus the protocol fees, within 10^12 raw of rounding. Anything more is either a position the scan missed or a plain transfer into the pool, which no tool can tell apart: it stops the run (`POOL_UNEXPLAINED`, exit 3) until someone finds out which and states the exact amount with `--ack-pool-unexplained-raw`. A live position minted on the pool itself rather than through the manager can't be valued this way and stops the run (`DIRECT_POSITION`, exit 2). M1.1 measured every KAIRO pool mint as the manager's;
4. positions whose owner is excluded (the FeeLocker's launch position) stay out with the pool. **If owners who aren't excluded hold any, there is no root without a decision** (`DECISION NEEDED`, exit 4): `--other-lp include` adds each owner's amount to their leaf (wallet plus position, one leaf per address), moving it out of the pool's excluded balance so included plus excluded is still `totalSupply`; `--other-lp exclude` leaves it out with the pool. The owner credited is `ownerOf` at the snapshot block. An LP credited can deposit after closing the position. It is a ruling, not a setting: record who made it.

`proofs.json` records the decision in `otherLp`: the pool, the manager, every other-LP position, the credits, the excluded owners' positions and the pool's account. `tools/migrate-checks/src/open-check.ts` requires it, and holds every leaf to `balanceOf` plus its credit before anyone signs `openDeposits`.

Exit codes: 0 ok; 1 bad input or RPC failure; 2 replay inconsistent (negative balance, a repeated or stray log, malformed exclusions, an empty tree, a position that can't be named or valued); 3 a self-check against the chain failed (supply, a balance, the pool's account); 4 a decision is needed (`--other-lp`).

The RPC URL only ever comes from the environment and is scrubbed from every printed error.

`npm test` runs the unit tests. `npm run prove:local` (after `forge build` in `contracts-migrate`) runs the tool against a local anvil, checks every balance against the chain's own `balanceOf`, runs the three failure cases, regenerates `contracts-migrate/test/fixtures/merkle-parity.json`, and runs round 8's nine T15 cases: an endpoint (a loopback proxy in front of anvil) that drops one transfer between two holders passes the supply check and is stopped by the reconciliation; one that repeats a transfer is refused; and against mock pool and position-manager contracts (`contracts-migrate/test/mocks/MockLpVenue.sol`), no decision, exclude, include, a position sold before the snapshot, a transfer into the pool, a direct position and a pool that isn't excluded. Children are node with the tsx loader, not npx (round 8 T13). On Windows, Node 24.14 can crash in `process.exit()` after HTTP traffic, so run it on macOS or Linux.
