# Argus Migrate: round 8 fixes

**Date:** 2026-11-08. **Branch:** `fix/r8-migrate`, from `arc-chain` `675734cb` (the merge of #157), with `arc-chain` `7a01986a` merged in, so the root `SESSION_LOG.md` stays the frozen blob `90ece721` and this session is logged in `docs/migrate/SESSION_LOG.md`. **Findings:** `docs/portal9/audit/round8/ROUND8_FINDINGS.md`, the Migrate part (C5, T13, T14, T15, T18). **Rulings built with them (T15's "M1.7 as ruled"):** M's rulings of 2026-11-04 on the M1.6 report's §9, in the hand-off pack of 2026-11-04, `ARGUS_HANDOFF_PACK_2026-11-04/05_M_RULINGS.md` lines 57-64 (outside git), restated in its `04_ARGUS_MIGRATE.md` §10 "Decided, not yet built (M1.7)". **The PRD is now v1.8** (`ARGUS_MIGRATE_PRD_FINAL_v1.8_2026-11-08.md`); v1.7 is left exactly as recorded.

Nothing was deployed, broadcast, signed or sent. No real RPC was used: every proof here ran on a local anvil, and the relay tests use a loopback stand-in for the endpoint. **`contracts-migrate/src/ArgusMigration.sol` is unchanged**, sha256 `d2aa158d6c7da35866b72187517a701406c856e6221bcf7b875c75110947fcbb`. Round 8 asked for a re-test round after any code change (T1): every tool change below needs one before the KAIRO run.

## Status

| Item | Status |
|---|---|
| C5, the launch's dividend share not checked on chain | **Accepted by the owner, 2026-11-08** ("C5 should be fine"). Not fixed, by ruling |
| T13, the relay left running | Fixed and proven, Linux and Windows |
| T14, `openDeposits` unchecked | New tool `open-check`; PRD v1.8 corrected (the Safe calls it); Q11 is a gate (O14) |
| T15 (a), dropped or repeated logs | Fixed and proven |
| T15 (b), `sell-floor` with no deadline | Fixed, an hour at most (Q4); fork cases added but not run (no real RPC) |
| T15 (c), 17.3M KAIRO in other LP ranges | Detected, valued, proven whole, and a decision required. ~~**Needs M's ruling (O13)**~~ **O13 ruled 2026-11-08 by the owner: include** (`--other-lp include`) |
| T15 (d), viem pinned a day after release | Pinned 2.57.13, published 2026-10-28 |
| T15, "M1.7 as ruled": Q2, Q4, Q5, Q6 | Built and proven (below) |
| M1.7 Q3, the 1 bp dust cap | Kept, by ruling: no change |
| R7-L-1 | **Open by ruling:** a logged Low for the next review round (PRD v1.8 O15) |
| T18, `ARC_PORTAL` and the deploy test | Fixed, proven with the pin set |
| T18, durations in seconds | Script header, PRD and README say so |
| T18, `cancelStale` on day 44 | Intended (PRD v1.0 ruling C5, still in force). Documented, no contract change |

## C5

Recorded only. The owner accepted it on 2026-11-08: no change to `ArgusMigration`, and the tool checks that prevent a nonzero dividend share at launch stay the only guard: `check-launch` refuses `DIVIDENDS_LANE_NOT_ZERO` before signing (`check-launch-lib.ts:270`) and `plan-step10` refuses `TERMS_NOT_RUNBOOK` after. The dividends lane is the share: `dividendShareBps = (10000 - treasuryBps) * alloc[DIVIDENDS] / 10000` (`contracts-portal9/src/ArgusV6Escrow.sol:211-213`), so it is zero exactly when the lane is. The AF row (AF-408 in `docs/portal9/audit/P9_AUDIT_FINAL_CHANGES.md`) is not edited here: that file belongs to the Portal 9 records.

Naming: round 8's C5 is the dividend share. PRD v1.0's ruling C5 is `cancelStale` (T18 below). They are unrelated.

## T13: the proof tools left a relay to the paid node running

**Cause.** `scripts/relay-process.ts` started the relay as `npx tsx`, with `ARC_RPC_URL` in its environment, and `stop()` was `child.kill()` on npx. The kill reached npx, not the relay, which stayed alive listening on loopback, and its stdout pipe kept the proof's event loop open, so the proof never exited. On Windows, npx is a `.cmd` that spawn can't start without a shell, so none of the proofs ran there at all.

| Change | Where |
|---|---|
| Every child node is `process.execPath --import <tsx loader>`, one process with the script's own pid, on every OS | `tools/migrate-checks/scripts/children.ts:17` |
| `stopChild` resolves only once the child has exited; SIGKILL after 3 s | `children.ts:26` |
| The relay is that node. The endpoint goes to it **on stdin**, never in argv or the environment (`scrubbedEnv`) | `scripts/relay-process.ts:30`, `:46` |
| **Lifeline:** stdin stays open. When it ends, for any reason (the parent killed with SIGKILL included), the relay exits by itself | `relay-process.ts:53-55` |
| `stop()` closes the lifeline, kills, and waits for the exit | `relay-process.ts:31` |
| One place starts and stops arc-anvil and the relay for every fork proof, and exits only once both are gone. A fork that dies at once fails the proof now, not after a minute of polling | `scripts/arc-fork-node.ts:24`, `:32`, `:38`, `:50` |
| The rig proofs (`prove:fee`, `prove:check-launch`, `prove:bundle-sell`, `prove:audit-fixes`) end through `endRig` instead of a 200 ms timer | `scripts/arc-rig.ts:52-59` |
| `prove:own-launch`, `prove:sell-floor`, `prove:late-quote` and `measure:z3` use the shared helper, and every tool they run is node with the loader, not npx | those four files |
| `prove:local` and `prove:step10` wait for anvil, then exit | `scripts/prove-local.ts`, `scripts/prove-step10.ts` |
| migrate-snapshot's `prove:local` runs the tool the same way | `tools/migrate-snapshot/scripts/prove-local.ts:35` |

**Tests,** `scripts/relay-process.test.ts`, in `npm test` (the test glob now covers `scripts/*.test.ts`):
1. `:49` the relay forwards reads, refuses a write, and after `stop()` its pid is gone **and its port refuses**. The port is the check that sees the relay itself: under npx the pid the parent knew was the wrapper's.
2. `:71` a parent (`relay-parent.fixture.ts`) starts a relay and is killed with SIGKILL: the relay is gone within 15 s.
3. `:96` all eight scripts that start the relay run with `ARC_RPC_URL` set to the stand-in and `ARC_ANVIL` set to node itself, which refuses anvil's flags at once: each exits 1 by itself, its relay's pid is gone, and it never prints the endpoint.

**Mutation checks** (each mutant on a copy, then restored):

| Mutant | Linux | Windows |
|---|---|---|
| No lifeline | test 2 fails | passes: libuv's job object also ends a child with its parent there |
| The original bug: a wrapper between parent and relay (`sh -c`, `cmd /c`), no lifeline | tests 1 and 2 fail | test 1 fails |

The lifeline matters on POSIX, which is where the operator runs these.

## T14: `openDeposits` is irreversible and unchecked

**New tool, `tools/migrate-checks/src/open-check.ts`, with the rules in `src/open-check-lib.ts`.** Same style and exit codes as `check-launch`: 0 good, 1 bad input or RPC, 2 refused with a named reason, 3 the simulation disagreed. `--expected` builds the Safe transaction; each signer runs `--tx` on the one that will really be signed.

| Check | Where |
|---|---|
| The deployment checks every tool shares (pinned code, provenance, owner is `--safe`, no pending owner; on Arc the immutables and the Portal's line Safe) | `open-check.ts:128` |
| Phase Created, the only one `openDeposits` runs in; the Safe answers `getThreshold` | `open-check.ts:132-133` |
| The root rebuilt from the file's leaves with viem only (the OpenZeppelin algorithm), equal to the file's root; every proof verifies; no duplicate; counts and totals; chain, token (`oldToken()`), snapshot block | `open-check-lib.ts:83`, `:138`, `:211`; `open-check.ts:138` |
| `totalSupply` at the snapshot block; **every leaf equals `balanceOf` there plus its LP credit**; a snapshot without the round 8 fields is refused (`SNAPSHOT_OLD`) | `open-check-lib.ts:189`, `:292`; `open-check.ts:142` |
| **With `include`, every credit is re-derived from the chain, never taken from the file.** A credit moves old tokens from the pool's excluded side into a leaf, and the supply check can't see that move because both sides are in the file. So the credits' pool must be the migration's own `sourcePool()`, on Arc the manager must be `0x39654A85A4C05127f5Fd6ED22CAeC077A0fB1377`, and every credited position must be its owner's at the snapshot block (`ownerOf`), sit in that pool, and give back exactly the credited amount through the manager's own `decreaseLiquidity` and `collect`, read-only from the owner: `SNAPSHOT_LP_CHAIN` | `open-check-lib.ts:236`, `:260`, `:265`; `open-check.ts:61`, `:147-149` |
| The URI: printable ASCII, no spaces, ipfs:// or https://, at most 512 bytes; printed with its length and keccak | `open-check-lib.ts:303` |
| **The caller is the Safe:** a CALL to the migration, value 0, no refund fields, safeTxGas 0, the Safe's nonce, and bytes exactly `openDeposits(root, block, uri)` | `open-check-lib.ts:318`; `open-check.ts:177` |
| Through the Safe's real `execTransaction` on a fork: `ExecutionSuccess`, one `DepositsOpened` with exactly those values, phase Open, the values read back, `depositEnd` = block time + `depositDuration`; prints the deposit end and when `cancelStale` opens | `open-check.ts:181`, `:199`; `open-check-lib.ts:348` |

**Proofs.** `src/open-check-lib.test.ts`: 10 tests, including the root builder against `merkle-parity.json` (built by the OpenZeppelin library), tampered lists, and every way a credit can disagree with the chain. `npm run prove:open-check` (`scripts/prove-open-check.ts`): 49 of 49 on a local anvil with a real Safe 1.4.1 from `tools/deploy-config/fixtures/safe141-runtime.json`, ending with the checked transaction executed for real and the check refusing it afterwards. Its `include` cases use a real position in a mock pool and manager (`MockLpVenue.sol`) that a second migration sells into (`:150`), and refuse five self-consistent files: a credit one raw unit above the position, the real position credited to someone else, a position that doesn't exist, a pool that isn't `sourcePool()`, and a manager that isn't one (`:276` on). **Mutation checks:** turning off the balance check fails the proof; turning off the credit re-derivation lets the inflated credit through, exit 0, and fails it. **Cross-check:** the snapshot tool's own output, from its local proof (decisions none, exclude, include, and include with a stated pool transfer), passes `open-check`'s file checks.

**Docs.** PRD v1.7 §5 step 3 named Potato as the caller. It is `onlyOwner`, so only the Safe can call it. Corrected in **PRD v1.8** §5 step 3 (`ARGUS_MIGRATE_PRD_FINAL_v1.8_2026-11-08.md:176`), with the gate. **Q11** is the hand-off pack's `04_ARGUS_MIGRATE.md` §11 question 11: what `snapshotUri` points to (one file or a folder), who hosts it, and whether `proofs.json` must be published. `open-check` checks the URI's form and prints its keccak, but can't check what it points to. So **Q11 is a gate (v1.8 O14): nobody signs `openDeposits` until `open-check` is reviewed and signed off and Q11 is answered.** v1.7 is unchanged, sha256 `9b554ed68329a74398916dba8e5c119aeda4e83de9e2cce62ad90bc9c7cb5589`, as `M1_6_REPORT.md` records it.

## T15

### (a) The supply check missed dropped or repeated logs

A transfer between two holders doesn't move the sum of balances, so dropping or repeating one passed the old check. Log-index continuity can't catch it: log indexes count every log in a block, so a token's logs are never consecutive. So:

| Change | Where |
|---|---|
| No log twice, by transaction hash and log index, and no two at the same place in a block: `DUPLICATE_LOG`, exit 2 | `tools/migrate-snapshot/src/lib.ts:42`; `src/snapshot.ts:263` |
| A log outside the range asked for, or a removed log: exit 2 | `lib.ts:57` |
| **Every address any log touched, zero balances included, against `balanceOf` at the snapshot block:** `RECONCILE FAILED`, exit 3. Recorded in `proofs.json` as `reconciled` | `lib.ts:65`, `:84`; `snapshot.ts:286`, `:343` |

Proven in `prove:local` (`scripts/prove-local.ts:254`) with a loopback proxy in front of anvil that rewrites `eth_getLogs`: one dropped transfer between two holders **passes the supply check** and is stopped by the reconciliation, exit 3; one repeated transfer is refused, exit 2. Unit tests in `src/lib.test.ts`.

### (b) `sell-floor` signed a sale with no deadline

`SwapRouter02.exactInputSingle` has no deadline, so the signing output now wraps it in the router's `multicall(deadline, [exactInputSingle])`, as `bundle-sell` does: 15 minutes after the head by default, an hour at most since M1.7 Q4 (`--deadline-seconds`), with bundle-sell's own bounds. The router's bytecode must carry `multicall(uint256,bytes[])`. Rehearsal output keeps the bare call, because it isn't for signing and the fork fixture replays it at old blocks. The "NO DEADLINE" line is gone. `tools/migrate-checks/src/sell-floor.ts:50`, `:100`, `:161`, `:176`, `:196`, `:202`; JSON gains `deadline`, `deadlineSeconds`, `innerSwapData`.

Added, **compiled but not run** (no real RPC): `prove-sell-floor.ts:133-149` (the printed sale is the wrapper, within 15 minutes, reverts one second past it with the KAIRO left in the Safe, and bad `--deadline-seconds` values are refused) and `contracts-migrate/test/fork/SellFloor.fork.t.sol:148` (the fixture's call wrapped the same way pays the same to the raw unit, and expires with "Transaction too old").

### (c) About 17.3M KAIRO in other LP ranges of the excluded pool

**What I chose:** detect it exactly, prove the detection is complete, and refuse to build a root until someone decides. Both answers are built, so the decision is a flag, not more code. I did not pick one, because who may claim is a ruling.

1. Every position Arc's position manager (`0x39654A85A4C05127f5Fd6ED22CAeC077A0fB1377`) holds in the pool: each of the pool's `Mint` logs by the manager, matched to the manager's `IncreaseLiquidity` after it in the same transaction (`lib.ts:161`, `snapshot.ts:119`).
2. Each valued at the snapshot block as its owner would get it back, principal and fees, by the manager's own `decreaseLiquidity` and `collect` in one `multicall`, read-only from the owner (`snapshot.ts:177`).
3. **The list is proven whole:** the pool's balance must be every position plus the protocol fees, within 10^12 raw of rounding. More is a missed position or a plain transfer into the pool, which no tool can tell apart: `POOL_UNEXPLAINED`, exit 3, until the exact amount is stated with `--ack-pool-unexplained-raw` (`lib.ts:115`, `:122`; `snapshot.ts:187`). A live position minted on the pool itself can't be valued this way: `DIRECT_POSITION`, exit 2 (`snapshot.ts:141`). M1.1 measured every KAIRO pool mint as the manager's.
4. Positions of excluded owners (the FeeLocker's launch position) stay out with the pool. **If owners who aren't excluded hold any: `DECISION NEEDED`, exit 4.** `--other-lp include` adds each owner's amount to their leaf, one leaf per address, moved out of the pool's excluded balance so included plus excluded is still `totalSupply`; `--other-lp exclude` leaves it out. The owner is `ownerOf` at the snapshot block (`lib.ts:134`, `:144`; `snapshot.ts:305`, `:308`).
5. `proofs.json` records it all in `otherLp` (`snapshot.ts:344`), and `other-lp.csv` and `lp-credits.csv` list it. `open-check` requires it, and with `include` **re-derives every credit from the position manager at the snapshot block** rather than trusting the file (T14 above).

**Ruling (the owner, 2026-11-08): include.** The runbook flag is `--other-lp include` (PRD v1.8 O13 and §5 step 2), and the tool still refuses a run with no flag, so a run never defaults silently. Before any root is published, the real `other-lp.csv` is compared with M1.1's six ranges. What follows was the recommendation, kept as written. **My recommendation for M: include**, now that `open-check` re-derives every credit from the chain (without that, a wrong credit would have passed every check). Those LPs hold the KAIRO, just inside a position, and can deposit it after closing the position. Excluded, they get nothing, not even a late claim, because a late claim needs a leaf too. Including them changes no one's rate per KAIRO deposited; the only cost to others is the sale's curve, if they deposit. This is O13 in the PRD.

Proven in `prove:local` (`scripts/prove-local.ts:284`) against mock pool and manager contracts (`contracts-migrate/test/mocks/MockLpVenue.sol`): no decision is exit 4 with every live position listed, the locker's marked and the closed one gone; exclude; include (wallet plus position, 355 and 225; the locker gets nothing; the supply still sums); a position sold before the snapshot credits its buyer; a transfer into the pool is refused unless stated exactly; a direct position is refused; a pool that isn't excluded is refused. **Not proven against the real pool and manager on Arc** (no real RPC): run the snapshot at the real block and compare `other-lp.csv` with M1.1's six ranges before publishing a root.

### (d) viem

Both tool folders pinned viem 2.57.14, published 2026-11-01 and committed a day later. Now **2.57.13**, published 2026-10-28, 11 days before today (`npm view viem time --json`). Its dependencies are identical to 2.57.14's, so each lockfile diff is viem's version, URL and integrity only. `npm ci`, the unit tests and `tsc` were re-run on it.

### "M1.7 as ruled"

**Source:** M's rulings of 2026-11-04, `ARGUS_HANDOFF_PACK_2026-11-04/05_M_RULINGS.md` lines 57-64, restated in `04_ARGUS_MIGRATE.md` §10 "Decided, not yet built (M1.7)". They answer the M1.6 report's §9 questions 2 to 6, tools and docs only, no contract change. They aren't in git; the lead pointed to them after my first report.

| Ruling | Change | Where | Proof |
|---|---|---|---|
| **Q2** (R6-L-1): `check-launch` and `plan-step10` refuse a sale below what depositors recorded, with no override | `checkSale` takes `totalDeposited` and refuses a sale below it, `SALE_BELOW_DEPOSITS`, before any statement is considered. `--ack-sale-below-withdrawn` now only covers KAIRO beyond the deposits (a stranger's). Both tools read `totalDeposited`, and so does `bundle-sell`'s own sale check | `tools/migrate-checks/src/own-launch.ts:333`, `:354`; `check-launch.ts:36`, `:63`, `:118`; `plan-step10.ts:223`; `bundle-sell-lib.ts:258` | `own-launch.test.ts:247` (one unit of the deposits, R6-L-1's half, both stated exactly: refused); `prove-step10.ts:276-282` (a sale 5 raw short: refused unstated, refused stated). Mutant without the check: 2 unit tests fail |
| **Q3**: keep the 1 bp dust cap | None | | |
| **Q4**: cap the sale batch's deadline at 1 hour | `MAX_DEADLINE_SECONDS` 86,400 to 3,600, which `bundle-sell` and `sell-floor` share | `bundle-sell-lib.ts:59` | `bundle-sell-lib.test.ts` (3,600 passes, 3,601 and a day refused; a proposed batch an hour and a second out refused); fork cases in `prove-fee.ts`, `prove-audit-fixes.ts` and `prove-sell-floor.ts` updated, not run |
| **Q5**: `plan-step10` gets `execThroughSafe` and a `safeTxHash` check | Step 9's two Safe transactions, `approve` at the Safe's nonce n and `depositNewToken` at n + 1, run through the Safe's own `execTransaction` on the fork, owners approving, instead of sends from an impersonated owner. Both are checked to have logged `ExecutionSuccess` (11 checks, from 9). The planner prints each one's `safeTxHash` from the Safe at the read block, and `--json` carries them | `plan-step10.ts:145`, `:381-383`, `:398` | `prove-step10.ts:184-190`: the printed hashes equal the Safe's own `getTransactionHash` at n and n + 1. The local proof's Safe is `MockLaunchingSafe`, given the reads `execThroughSafe` makes (`contracts-migrate/test/mocks/MockSwapVenues.sol:290`); `prove-own-launch.ts:415-418` checks the same against real Safes on a fork, not run |
| **Q6**: fold the M1.6 report's §8 runbook text into the PRD, and correct AR-4 | **PRD v1.8**, a new version per the folder's convention. §5 carries the §8 operator text, updated for Q2, Q4, Q5, `open-check` and day 44; AR-4 now names all three ways the sale can be taken from (a sell before the read up to the 5% limit, a sell after it up to the 1% floor, and a reverted batch replayed until its deadline, measured at up to about 5.9%) | `ARGUS_MIGRATE_PRD_FINAL_v1.8_2026-11-08.md:7`, `:171`, `:262` | |
| **R7-L-1**: not ruled for a fix | Logged for the next review round, with `--ack-safe-kairo`'s missing cap | PRD v1.8 O15 | |

v1.8 opens with a short list of its changes from v1.7. It leaves AR-7's wording alone: it says AR-7 is unchanged, as worded in v1.7 §6, rather than restating it.

## T18

**`ARC_PORTAL` broke `DeployScript.t.sol`.** It is a constant in the deploy script, not an environment value. The test ran the unmodified script on Arc and expected `ExpectedAddressNotPinned`, so setting the pin, a launch gate (AA1), would have failed the whole test. Now the not-pinned case runs through a harness pinned to zero, and the real script's pin is read through `ReadArcPin`: unpinned, it must refuse; pinned, it must refuse any other Portal by name and deploy with its own (`contracts-migrate/test/DeployScript.t.sol:26`, `:200`). **Proven with the pin set** to a nonzero address for the run, then reverted: the old test fails (`UnexpectedAddress` where it expected `ExpectedAddressNotPinned`), the new one passes; and it passes unpinned. `migration-code.test.ts` still holds the tools' pin equal to the script's.

**Durations are in seconds.** The script's header now says so, with the values (`1209600`, `7776000`, `2592000`) and that `14` means 14 seconds and is refused (`DeployArgusMigration.s.sol:20`); PRD v1.8 §2.1 and the README say so too. The tools already print seconds and days. No test mislabelled them.

**`cancelStale` opens to anyone on day 44: intended.** PRD v1.0 ruling C5, "Anyone may cancel if the owner has not withdrawn 30 days after the deadline", carried into every later version as still in force, and the contract implements it (`ArgusMigration.sol:308-314`). 14 + 30 days with the PRD's durations. Documented in the script header (`:26`), PRD v1.8 §1 and §5 steps 5-6, the README and `open-check`'s output: the bundled sale must execute before then, because once anyone calls `cancelStale`, `withdrawDeposits` is gone. No contract change.

## Tests

Before: `arc-chain` `675734cb`. After: this branch. Windows unless marked; `ARC_RPC_URL` unset throughout, so every fork test skips itself.

| Suite | Before | After |
|---|---|---|
| `forge test`, contracts-migrate | 194 passed, 0 failed, 19 skipped | **194 passed, 0 failed, 20 skipped** (the new SellFloor fork test) |
| of which unit / fuzz / invariant / late / parity / deploy | 107 / 13 / 27 / 39 / 7 / 1 | the same |
| of which fork lane | 19 skipped, no RPC | 20 skipped, no RPC: **not run** |
| migrate-checks `npm test` | 127 of 127 | **141 of 141**, Windows and Linux (+3 relay, +10 open-check, +1 Q2) |
| migrate-snapshot `npm test` | 12 of 12 | **20 of 20**, Windows and Linux |
| `tsc --noEmit`, both folders | exit 0 | exit 0 |
| migrate-snapshot `prove:local` | fails on Windows at its first tool run (npx) | **pass on Linux**, 9 of 9 T15 cases; the regenerated `merkle-parity.json` only gains the two new fields, same root and leaves |
| migrate-checks `prove:step10` | fails on Windows (npx) | **34 of 34 on Linux** (+ Q2, + Q5) |
| migrate-checks `prove:open-check` | did not exist | **49 of 49 on Linux** (44 of 44 twice on Windows before the credit re-derivation was added) |
| migrate-checks `prove:local` | fails on Windows (npx) | **fails** at "expected 100 intervals of 2 seconds". Pre-existing: the unmodified file fails the same way on Linux (anvil 1.7.1), so it's the newer anvil's `anvil_mine` interval, not this change |
| Fork proofs (`prove:own-launch`, `prove:sell-floor`, `prove:late-quote`, `prove:fee`, `prove:check-launch`, `prove:bundle-sell`, `prove:audit-fixes`, `measure:z3`) | not run | **not run** (no real RPC by rule). Their start, failure and exit are proven by the relay test |

Linux runs used a private Node 24.14.0 (checksum verified) and Foundry's anvil in WSL, on a copy of the tools with Linux `node_modules`.

**Windows note.** Node 24.14 on Windows crashes in `process.exit()` after HTTP traffic (`Assertion failed: !(handle->flags & UV_HANDLE_CLOSING)`, exit 3221226505), measured with plain node, `node --import tsx` and the tsx CLI alike. A tool that hits it exits nonzero, so it fails closed, but local proofs can't read the real codes there: run them on macOS or Linux. `open-check` sets `process.exitCode` and leaves by itself to avoid it; the other tools are unchanged.

## Left open, or needing a decision

1. ~~**O13 (M):** `--other-lp include` or `exclude` for the KAIRO run. I recommend include.~~ **O13 ruled 2026-11-08 (the owner): include.** Still to do before any root is published: run the snapshot at the real block with `--other-lp include` and compare its `other-lp.csv` with M1.1's six ranges.
2. **O14 / Q11 (M, Potato, Andrew):** a review round on `open-check`, and Q11's answer (what `snapshotUri` points to, who hosts it, whether `proofs.json` is published). Until both, nobody signs `openDeposits`.
3. **O15, by ruling:** R7-L-1 and `--ack-safe-kairo`'s missing cap go to the next review round. A fork case for Q2 on real Safes isn't written: Q2 is proven by unit tests and `prove:step10`.
4. **A re-test round** on every tool change here (T1), including the fork proofs on a real fork, which this session couldn't run.
5. **Before the KAIRO run:** the snapshot at the real block, its `other-lp.csv` against M1.1's six ranges, and its `POOL_UNEXPLAINED` result.
6. The AF rows for C5 and T13 to T15 (AF-408, AF-421 to AF-423) and AF-426's Migrate part, in `docs/portal9/audit/P9_AUDIT_FINAL_CHANGES.md`, are not updated here.
