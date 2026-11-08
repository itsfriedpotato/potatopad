# Argus Migrate M1.6 report

**Date:** 2026-11-03. **Branch:** `feat/argus-migrate`, from `8fb3530e`. Nothing was deployed, broadcast or pushed. No key was used. Mainnet was only read, through `ARC_RPC_URL`.

## 1. Status

**NOT READY TO PUSH.** Round 6, the last round allowed, found 1 Medium. It has a fix and a proof case, but the cap means no fresh auditor has seen that fix.

**What blocks it:**

1. **The final audit round wasn't clean.** Round 6: 0 High, 1 Medium, 7 Low. By the brief's rule that alone is NOT READY.
2. **The fix for that Medium has no independent review** (commit `e3501d75`). It's small, about 10 lines of logic and some output text.

**Everything else the verdict needs holds:** the contract is unchanged, every proof passes, and the suite is green with 0 skipped.

**Read these too:**

- **Neither round raised a High, and BB1 and BB2 held.** Round 5 found no way past the fee check, by substitution, rounding, ordering, another token or another sender. Round 6 found no way to widen the floor, or to leave depositors' recorded KAIRO unsold through `--verify-tx`.
- **Both Mediums came from the same place.** Round 5's was a stranger blocking `--verify-tx` with dust. Round 6's was in the fix for it. High and Medium by round are now 1 and 2, 0 and 2, 0 and 4, 0 and 3, 0 and 1, 0 and 1.
- **The griefing in round 5's Medium is more expensive now, not gone.** See section 5.
- **R4 M-1's replay window is still reduced, not closed.** Round 5 measured it again: section 5, L-8.
- **I removed something you didn't name.** `--verify-tx` had a 1% drift allowance that was itself a way to widen the floor. Removing it has a cost: section 3.
- **I fixed 5 Lows beyond the brief,** because they sat inside BB1 or BB3's own requirements: section 5.

## 2. Spec and contract

**Spec:** `ARGUS_MIGRATE_PRD_FINAL_v1.7_2026-11-03.md`, sha256 `9b554ed68329a74398916dba8e5c119aeda4e83de9e2cce62ad90bc9c7cb5589`, rulings BB1 to BB4 present. Copied unchanged (`cmp` exit 0), commit `4e4e894f`.

| When | sha256 of `contracts-migrate/src/ArgusMigration.sol` |
|---|---|
| Start | `d2aa158d6c7da35866b72187517a701406c856e6221bcf7b875c75110947fcbb` |
| End | `d2aa158d6c7da35866b72187517a701406c856e6221bcf7b875c75110947fcbb` |

`git diff --stat 8fb3530e HEAD -- contracts-migrate` is empty, so the source, script, tests and mocks are all untouched.

## 3. BB1: the flag is gone

**Count before the change:** the flag was named in 3 tool files (`bundle-sell.ts`, `bundle-sell-lib.ts`, `prove-audit-fixes.ts`) and the README, by `grep -rI`. It now appears in tools only where a test proves it's refused: `bundle-sell-lib.test.ts` and `prove-fee.ts`. The older reports and PRD still name it, as history.

| Input that tries to widen the floor | Now |
|---|---|
| The removed flag, in either form | `FLOOR_TOO_WIDE`, exit 2 |
| Any other flag naming a floor, min-out or slippage | `FLOOR_TOO_WIDE`, without the tool holding a list of old names |
| `--floor-bps` above 100 | `FLOOR_TOO_WIDE` (it was a plain error, exit 1) |
| A proposed batch's `minOut` under W3's floor at this block | `FLOOR_TOO_WIDE`, to the raw unit |
| `--block`, for a floor that's under W3's against the head | `FLOOR_TOO_WIDE` (round 5's L-2) |

**The printed guidance** now says: "If it keeps reverting because someone sells first: re-sign privately. Nothing widens the 1% floor. cancelStale after the grace period is the last resort." It adds that each re-sign reads the pool as it is then, and that the 5% limit bounds that.

**The drift allowance, which you didn't name.** `checkGivenTerms` accepted `minOut` down to 2% below the pool, to let a co-signer verify after the price moved. That let any proposed batch carry a floor up to 2%, and passed. I removed it. **The cost:** any buy between proposal and verification, even 0.01 USDC, now refuses a default batch, because its floor is exactly 1% with no room upward. Round 5 measured this (9,468 raw past the floor). It costs a re-proposal. A proposal built with `--floor-bps 50` leaves room, and the refusal says so, but that also halves the sell needed to revert the batch.

**Still accepted, and not floor flags:** `--ack-below-reference-bps` must equal the measured shortfall and is uncapped (AA2's 5% limit, stated by hand). A deadline up to a day lets a signed floor go stale: section 5, L-8.

## 4. BB2: the fee's destination

**Where it lives: `check-launch`.** `bundle-sell` can't do it, because its batch is signed before the sale measures anything, so a fee leg couldn't be exact. `check-launch` already reads the plan file and the sale's own Swap log.

**The plan file** gains `feeWallet`, required, and `feeTx`, the step 7 hash, left out until step 7 has run. `feeWallet` can't be the Safe, the payout wallet, the migration, the Portal, USDC, zero or the burn address (Y2: a separate wallet).

**The rounding:** `fee = floor(proceeds * 250 / 10000)`, raw USDC, on the sale's measured Swap output. It rounds down, so the remainder stays with the dev buy. The same floor is in `saleAfterFee` and `checkDevBuySpend`.

**Before signing:**
- `check-launch --fee-expected --plan plan.json [--json fee.json]` prints the exact transfer and writes it as a flat Safe transaction. It checks nothing else, and says so.
- `check-launch --step7 fee.json --plan plan.json` is what each signer runs. It requires exactly `USDC.transfer(feeWallet, fee)`, a plain CALL of no value, with no refund, safeTxGas 0, the next nonce and canonical bytes. It requires the Safe to hold what the sale paid, within $1, plus only what's stated. It then runs the transfer through the Safe's real `execTransaction` on a fork, and requires that the launch check would accept that receipt.

**At the launch, reading `feeTx`'s receipt.** Exactly one USDC Transfer leaves the Safe, to exactly `feeWallet`, for exactly the fee, inside a Safe execution that logged success, after the sale and by the read block. Otherwise: `FEE_NOT_PAID`, `FEE_WRONG_RECIPIENT`, `FEE_WRONG_AMOUNT`, `FEE_ORDER` or `FEE_EXECUTION`. **No flag gets past these,** including the two that used to: `--ack-usdc-left` and `--ack-usdc-vs-sale` (M1.5's logged Low).

**The Safe's USDC at the read block** must equal the sale less the fee. That's not a new line of code: `USDC_LEFT_OVER` holds `safeUsdc − spent` to what's stated exactly, and `USDC_NOT_FROM_SALE` holds `spent` to `proceeds − fee` within $1 (`SALE_DUST_RAW`) or a stated exact difference. Together they give `safeUsdc = proceeds − fee + stated`, within that $1. With the fee itself proven from its receipt, the $1 can't be fee money.

**A native send can't stand in.** Measured on the fork: a native send of the fee's value from the Safe logs 0 events from USDC, though the wallet's balance rises, so it's `FEE_NOT_PAID`. Round 5's auditor checked the real chain: `USDC.transfer` logs one event from `0x3600…` in 6 decimals and one from `0xFFFF…FE` in 18 (n=2), and native sends log only from `0xFFFF…FE` (n=3). I didn't repeat that read.

**It compares the wallet to the plan.** Only a person can check the plan against O3, and each signer needs their own copy. The output says so. Binding the plan across signers is still logged, not fixed.

## 5. Audit

### Setup

The first round 4 fix commit is `70f344b4`. Round 5 got `git diff 70f344b4^ HEAD -- tools/migrate-checks`, PRD v1.7, the full source of `bundle-sell`, `check-launch`, `own-launch` and `migration-checks`, and five proof scripts. Round 6 got the same, with `git diff 853da82e HEAD -- tools/migrate-checks` as its focus. Each was a new subagent, sharing nothing with me or the other beyond that bundle. Each was told not to read `docs/`, `SESSION_LOG.md`, any report or git messages.

**What differs from your brief:**
- **The diff leaves out** the M1.5 report, the session log and the PRD copy, because you said no reports. README hunks stay in it, and they carry some reasoning, as do code comments.
- **They could read beyond the bundle:** other files in `tools/migrate-checks/src` and `scripts` and the contract source, because the listed files import them and the proofs need them. Code only.
- **Proof scripts carry labels.** `prove-audit-fixes.ts` names earlier findings. In round 6, `prove-fee.ts` has round 5's cases, labelled, which shows what round 5 raised. I didn't strip them this time.
- **I set a severity rule for both:** a signer deliberately typing a wrong value is at most Low unless shown otherwise. Round 5 and round 6 both rated some things Low under it, and a stricter rule might not.
- **They ran the rig with `--recent-reference-blocks 1`** for `bundle-sell`, as all the proofs do, so the hour reference is weakened in those runs.

### Totals

| Round | Scope | High | Medium | Low |
|---|---|---:|---:|---:|
| 5 | Round 4's fixes, BB1, BB2 | 0 | 1 | 10 |
| 6 | Round 5's fixes | 0 | 1 | 7 |

Each auditor's opening summary miscounted its Lows by one. These are the counts of what they listed.

### Mediums

| Finding | Before, measured | Fix | After |
|---|---|---|---|
| **R5 M-1.** A stranger sends the migration 1 wei a minute, about $0.04 an hour, and every co-signer's `--verify-tx` refuses a batch that still works. Private signing doesn't help, because the stranger needn't see the batch | `VERIFY_MISMATCH`, and no statement existed. Cases `E-M-1`, `E-M-1b` failed | The batch's amount is read from the file. It must sell all that depositors recorded, and the difference from the balance is stated exactly, `--ack-batch-sells-less` | Same batch, same hash, and it executes |
| **R6 M-1.** That flag printed "that much reached the migration after this batch was built", which nothing checks, since the file has no block. Line 3 still said "sells it all". Measured with 41.6M KAIRO (10%) donated before a hand-built proposal: 747.98 USDC, 1.7%, less reaches the launch, and every later tool passes | Exit 0. Case `F-M-1` failed | Capped at 1 bp of the sale, and past that the batch is rebuilt. The statement now says the tool can't tell when it arrived. Line 3 states what's sold and left unsold | Passes. **No fresh review** |

**So round 5's griefing is cheaper to survive, not gone.** Under 1 bp it costs nothing but a typed statement. To force a rebuild, a stranger must now send over 1 bp of the sale and lose it: 41.6k KAIRO on the 50% row, about $4 at the sale's average price (my arithmetic, not measured). Each one costs a re-proposal. That's the trade the cap makes against R6 M-1.

**A stale number remains:** one more wei after a refusal makes the number it named wrong (R6-L-2).

### Lows fixed, beyond the brief

| Finding | Fix | Case |
|---|---|---|
| R5 L-1: a tiny buy refuses a default batch, with no way forward said | The refusal says how to leave room | `E-L-1` |
| R5 L-2: `--block` gives a floor 311 bps under the head | Must be W3's against the head | `E-L-2` |
| R5 L-3: `--block` reads past a pending owner | `pendingOwner` is read at the head too. **This reaches `sell-floor` and `plan-step10`, which share the check** | `E-L-3` |
| R5 L-9: "nothing widens the floor" didn't say re-signing reads a lower pool | Printed | `E-L-9` |
| R6 L-7: `--ack-batch-sells-less 0` is accepted | Refused, with the stale text fixed | `F-L-7` |

"Before" was measured for all of these, against the unfixed code: `E-*` 0 of 6 passed, `F-*` 0 of 2. "After": all pass.

### Lows logged, not fixed

| Item | Why it's low |
|---|---|
| **R6-L-1: later tools accept a sale below what depositors recorded,** once the difference is stated. Measured: half the deposits unsold, and `check-launch` and `plan-step10` pass, with a permanent rate. **I'd fix this next: question 2** | Every signer must skip `--verify-tx`, then type the difference |
| R5 L-4: with other USDC in the Safe, the fee can be paid twice and both checks pass. Measured with 5,000 USDC | Needs a stale plan and a second quorum. Comes from the Safe's other money, and goes to the fee wallet |
| R5 L-5: `--ack-sale-below-withdrawn` on a hand-split sale shrinks the fee's base. Measured: 22 USDC short | Two statements and a hand-made split. Only the fee wallet is short |
| R5 L-6: `feeTx` may do other things besides the fee, in a batch. `--step7` refuses it, and the launch check doesn't | Needs every signer to skip `--step7` |
| R5 L-7: `feeWallet` can be KAIRO, the pool, the router or a MultiSend | A wrongly typed value. The output says check it against O3 |
| R5 L-8: a day-long deadline passes verify, with one line of warning. Measured on a default batch: reverted, then replayed for 46,215.80 USDC against a floor of 43,492.29, so up to about 5.9% for someone moving the pool down first | The output says so. **This is R4 M-1, reduced, not closed** |
| R5 L-10, R6 L-7: `--verify-tx` refuses the tool's own `--json` output | Fails closed. `--builder-json` works |
| R6-L-2: dust makes a stated number stale, and no refusal names `--block` | The batch still works, and `--block` gets past it, in a 120-block window |
| R6-L-3: `--block` exits 0 on a batch that can't execute, after a large sell, skipping the 5% refusal | The high floor protects the money. The output says the read is old |
| R6-L-4: `--block` skips the statement when a donation is already at the head | The later tools catch it |
| R6-L-5: "the same number" could mislead if more arrives after verifying. I reworded it, and the later refusal still doesn't print the number | Refused, not lost |
| R6-L-6: `--block` reads past a completed ownership transfer | The batch reverts at the head, so nothing is lost through it |

**Still open from M1.5's list:** the plan file not bound across signers; `plan-step10` with no `safeTxHash` (question 5); no tool sells leftover KAIRO; `--recent-reference-blocks` exits 0; a head up to 600 s old counts as the head; modules, guards and old allowances aren't read; duplicate JSON keys; a stub Portal while `ARC_PORTAL` is null. `--ack-usdc-vs-sale` remains unbounded, but it can no longer sweep the fee.

**No URL leak.** `grep` for the value of `ARC_RPC_URL` across docs, the tool sources, the README and the session log: 0 files. The rig fails a proof if the URL reaches a tool's output.

## 6. Proof cases

All on `arc-anvil` forks of Arc at block 29,194,401, with real KAIRO and its pool, Arc's real USDC, the Portal 9 line from pinned bytecode, and a real 2-of-2 Safe. In `prove:fee`, the sale paid 43,931.609351 USDC, so the fee is 1,098.290233.

### Changed

| Case | Change | Result |
|---|---|---|
| `prove:audit-fixes` C-M-1 | Keeps the first half: a stranger's small sell reverts the 1% floor, and the deposits stay. The 3% floor, the flag and its bounds are gone | Pass |
| `prove:audit-fixes` D-M-2 | A floor far too low is now `FLOOR_TOO_WIDE`, not `VERIFY_MISMATCH` | Pass |
| `prove:audit-fixes` L-2 | Overpaying the fee is now `FEE_WRONG_AMOUNT`. To test its point, the correct fee goes out, then other money leaves separately | Pass |
| `prove:audit-fixes`, all launch cases | The plan names `feeWallet` and the real `feeTx` | 20 of 20 |
| `prove:check-launch` case 2 | "Step 7's fee not sent" is now `FEE_NOT_PAID`, not `USDC_NOT_FROM_SALE`. Every plan names the fee | 59 of 59 |
| Unit: `bundle-sell-lib`, `check-launch-lib` | Floor, verify and plan tests updated | 127 of 127 |

### Added: `npm run prove:fee`, 25 of 25

1. BB1-1 the removed flag, in either form, is refused by name. **Pass.**
2. BB1-2 `--floor-bps` past W3 is refused by name, and at or under it still passes. **Pass.**
3. BB1-3 `--verify-tx`: a proposed floor one raw unit past W3 is refused, and W3's exact floor passes. **Pass.**
4. BB1-4 `--verify-tx`: if the pool rose after the proposal, the batch is refused. **Pass.**
5. BB1-5 `--verify-tx`: the file's own bytes must be the encoding, and a long window is said out loud. **Pass.**
6. BB1-6 the printed guidance: re-sign privately, and `cancelStale` is the last resort. **Pass.**
7. E-M-1 a stranger's 1 wei can't stop a co-signer: the same batch verifies once stated, at the same hash, and executes. **Pass.**
8. E-M-1b a batch selling less than depositors recorded is refused, whatever is stated. **Pass.**
9. E-L-1 a tiny buy refuses a default batch, the refusal says how to leave room, and a tighter floor survives it. **Pass.**
10. E-L-2 `--block` can't widen the floor past W3 against the head, proposing or verifying. **Pass.**
11. E-L-3 `PENDING_OWNER` is read at the head too. **Pass.**
12. E-L-9 the guidance says a re-sign takes the lower price. **Pass.**
13. F-M-1 `--ack-batch-sells-less` only covers dust, and says what it knows. **Pass.**
14. F-L-7 a statement of nothing is refused. **Pass.**
15. BB2-1 the correct fee passes at step 7, is what `--fee-expected` wrote, and carries through the launch to PLAN OK. **Pass.**
16. BB2-2 a wrong recipient: refused before signing, and at the launch once executed. **Pass.**
17. BB2-3 a wrong amount, one raw unit high: both. **Pass.**
18. BB2-4 a wrong amount, one raw unit low: both. **Pass.**
19. BB2-5 a missing fee before the launch: no `feeTx`, the difference stated, an unknown hash, a transaction moving no USDC, the sale itself, the fee left in the Safe and stated, and a plan with no fee wallet. All refused. **Pass.**
20. BB2-6 a fee in another token: both. **Pass.**
21. BB2-7 a stranger's transfer of the exact amount is refused. **Pass.**
22. BB2-8 a fee as native value: refused before signing, and can't stand in at the launch. **Pass.**
23. BB2-9 a fee split in two is refused. **Pass.**
24. BB2-10 a fee paid twice: `--step7` sees the money gone, a recorded fee stops it, and the launch refuses the shortfall. **Pass.**
25. BB2-11 DELEGATECALL, `transferFrom`, a refund, safeTxGas and trailing bytes at step 7 are refused. **Pass.**

**Limits of these proofs:**
- BB1 and BB2 weren't run against the code before their change: they're new behaviour, and the first run of `prove:fee` was after it. Only the `E-` and `F-` cases have a measured "before".
- `--recent-reference-blocks 1` in every `bundle-sell` proof, as in M1.5.
- Round 5's L-3 note: `--step7 --block` past an executed fee ended at exit 3 on a fork of a fork, and its auditor couldn't show that pass on a real endpoint. So it's unconfirmed either way.
- Round 6's auditor saw one rig artefact, possibly reused block numbers after `evm_revert`, and reran A2 to A4 alone. A5 to A8 ran only in a shared rig. I hit a related one: viem caches `getBlockNumber`, which gave a stale block in E-L-3, now read directly.
- Approvals stand in for real owner signatures, and nothing ran against the real signing route (O12).

## 7. Tests and proofs

| Check | Result |
|---|---|
| `forge test`, `ARC_RPC_URL` set | **213 passed, 0 failed, 0 skipped**, 12 suites |
| Fork lane | 19 of those: 7 real Portal 9 line, 3 lifecycle, 3 KairoSell, 6 SellFloor |
| `migrate-checks` unit tests | 127 of 127 (121 at M1.5) |
| `migrate-snapshot` unit tests | 12 of 12 |
| `tsc --noEmit` on `migrate-checks` | Clean |
| `prove:fee` (fork) | 25 of 25, new |
| `prove:check-launch` (fork) | 59 of 59 |
| `prove:bundle-sell` (fork) | 17 of 17 |
| `prove:audit-fixes` (fork) | 20 of 20 |
| `prove:own-launch` (fork) | 49 of 49 |
| `prove:sell-floor` (fork) | 34 of 34 |
| `prove:late-quote` (fork) | 13 of 13 |
| `prove:step10` (local) | 32 of 32 |
| `prove:local` | Pass |
| Contract source sha256 | `d2aa158d…fcbb`, unchanged |

`measure:z3` wasn't re-run: this session doesn't change its numbers. Forge doesn't cover the tools, so its 213 is the same number as M1.5's.

## 8. Runbook steps 5–8, as an operator follows them

Machine: the operator's Mac, in `tools/migrate-checks`, with `ARC_RPC_URL` set and `arc-anvil` installed. **Run the preflight again first:**
```
npx tsx src/plan-step10.ts --preflight --migration <addr> --safe <Safe> --portal <addr> --migration-deploy-tx <step 3 hash>
```

### Steps 5–6: one Safe batch, on day 14 or later

Or `cancel()` instead. **Cancel is gone once this runs.**

1. Proposer, at the head:
   ```
   npx tsx src/bundle-sell.ts --migration <addr> --safe <Safe> --portal <addr> --migration-deploy-tx <hash> --builder-json batch.json --json batch-full.json
   ```
   Add `--floor-bps 50` if the pool is trading, because any buy before a co-signer verifies refuses a default batch. It also takes a smaller sell to revert it.
2. Read each line against the plan. Look at the pool's recent swaps. If it prints LOW TURNOUT, decide now whether to cancel.
3. Make the Safe transaction: `to`, `operation 1` and `data` as printed, or import `batch.json` by the route the Portal 9 admin Safe uses (BB4, O12). **If the route shows another MultiSend, re-run with `--multi-send <that address>`.** Compare the `safeTxHash` in your wallet to the printed one.
4. **Each other signer, separately,** saves the proposed transaction as `proposed.json`, `{ "to", "value": "0", "data", "operation": 1, "nonce" }`, or uses `batch.json`, and runs:
   ```
   npx tsx src/bundle-sell.ts --migration <addr> --safe <Safe> --portal <addr> --migration-deploy-tx <hash> --verify-tx proposed.json
   ```
   It must exit 0, and the printed hash must equal the wallet's.
   - `FLOOR_TOO_WIDE`: the pool rose. The proposer rebuilds, from step 1.
   - `VERIFY_MISMATCH` naming `--ack-batch-sells-less <n>`: KAIRO reached the migration. If you're sure it's a stranger's dust, add that flag with that number. If you aren't, the proposer rebuilds. Past 1 bp, the proposer must rebuild.
5. **Collect signatures privately,** not in a public queue. **The last signer executes straight away.** The batch expires 15 minutes after the read block. `--deadline-seconds` changes that, up to a day, and the wider the window, the more a price rise can be taken.
6. **If it reverts:** the deposits are safe, but that batch and its signatures are now public and live until the deadline. Land the replacement at once, from step 1, at the same nonce, or use up the nonce with another Safe transaction.
7. **If it keeps reverting** from someone selling first: re-sign privately. Nothing widens the 1% floor. Each re-sign reads the pool as it is then, so compare it with your first read. `cancelStale`, after the grace period, is the last resort.
8. Record the execution's hash: it's `saleTx` below.

**If someone sent the migration KAIRO after the read,** the extra stays in the Safe. Steps 7, 8 and 9 need `--ack-sale-below-withdrawn <exact difference>`, and no tool sells that KAIRO.

### Step 7: send 2.5% to the fee wallet, as its own Safe transaction

1. Write `plan.json` (below), **with `feeWallet` from O3 and no `feeTx`.** Check the wallet against O3 yourself.
2. Proposer:
   ```
   npx tsx src/check-launch.ts --fee-expected --plan plan.json --json fee.json
   ```
3. **Each signer, separately, with their own plan file:**
   ```
   npx tsx src/check-launch.ts --step7 fee.json --plan plan.json
   ```
   Exit 0 only. Compare the printed `safeTxHash` to your wallet's. Sign. Execute.
4. Add the execution's hash to `plan.json` as `feeTx`.

### Step 8: the launch

1. Approve exactly what the launch spends, as its own Safe transaction, on USDC: `approve(<Portal>, <Safe's whole USDC balance>)`.
2. Build the launch: `openingBuyQuote` = the Safe's USDC − seed − launch fee, both from `previewTerms`; `openingBuyRecipient` = the Safe; taxes 100 and 100; lanes as the plan, dividends 0; wallet payout to the KAIRO team; no dev lock; `minTokensOut` within the margin; `expectedTermsHash` from `previewTerms`. Save it as `launch.json`: flat, or a builder export with one transaction and raw data.
3. **Each signer runs this separately:**
   ```
   npx tsx src/check-launch.ts --tx launch.json --plan plan.json
   ```
   ```json
   { "name": "...", "symbol": "...", "payoutWallet": "0x.. the KAIRO team's", "feeWallet": "0x.. O3", "feeTx": "0x.. step 7", "migration": "0x..", "migrationDeployTx": "0x..", "safe": "0x..", "portal": "0x..", "saleTx": "0x.. steps 5-6", "slippageMarginBps": 50, "alloc": [10000, 0, 0, 0], "maxSeedQuoteRaw": "1000000", "maxLaunchFeeRaw": "2000000", "deadlineWindowSeconds": "86400", "snipeList": [] }
   ```
4. Exit 0 only. Read all 10 lines, including that the fee went to the wallet you expect. **Check the Portal against Portal 9's deployment record** while `ARC_PORTAL` is unset. Check the team's wallet with the team.
5. Compare the printed `safeTxHash` to your wallet's. Sign. **The last signer executes straight away.**

**If a stranger's money reached the Safe:** `--ack-usdc-left <exact>` lets the same signed launch stand, and the money stays. Other money than the sale's, swept in on purpose, is `--ack-usdc-vs-sale=<exact>`: find out why first. **Neither gets past a missing or wrong fee.**

## 9. Open questions for M

1. **Run a narrow round 7 on `e3501d75`, or rule on it?** The cap stops me, and it's the only thing between this and the verdict. **I'd run one,** on only that commit and `--ack-batch-sells-less`. Rounds have kept finding Mediums in their own fixes, so a round 7 could raise another: you'd want a stop rule first.
2. **Fix R6-L-1 first?** `check-launch` and `plan-step10` accept a sale below what depositors recorded, once stated, and that rate is permanent. `--verify-tx` already refuses it with no statement, so the later tools should too. It's small, and strictly a tightening. **I'd include it in round 7's scope.**
3. **Is a 1 bp cap right?** Dust below it costs a typed statement. Above it, a stranger pays about $4 to force a rebuild. A wider cap is harder to grief, but lets more of a stranger's KAIRO go unsold. It's a tool setting, and your call.
4. **Should the deadline's hard limit come down from a day?** Round 5 measured the replay at up to about 5.9% at 15 minutes, and that grows with the window. **I'd cap it at an hour.**
5. **Should `plan-step10` get `execThroughSafe` and a `safeTxHash`?** Step 9 sets a permanent rate, and it's still the one signing step with no hash. Open since M1.5. **I'd do it.**
6. **Should PRD section 5 take section 8's text?** Step 7 now has a tool, and AR-4's "within its 1% floor" still understates the replay window and the 5% limit.

**Still open from the PRD:** O3 (the fee wallet: BB2's check needs it), O4, O6, O7, O8, O10, O12.

## Round 7

**Date:** 2026-11-04. M1.6b, on commit `e3501d75` only. **This section replaces section 1's status, and answers section 9's question 1.** Nothing was deployed, broadcast or pushed. No key was used.

**Verdict: READY TO PUSH.** Round 7 found 0 High, 0 Medium, 1 Low. M's stop rule makes that the verdict, and there is no round 8.

**The auditor's answer on the fix was "No, but only narrowly".** Everything through `--ack-batch-sells-less` is fixed. A variant survives without the flag, through `--block`: R7-L-1 below. It found nothing new in the commit that could pass a harmful transaction: each logic change only tightens.

### Setup

One new subagent, sharing nothing with this or earlier sessions. It got PRD v1.7, `git show e3501d75`, the full current source of the five files that commit touches (`README.md`, `bundle-sell.ts`, `bundle-sell-lib.ts`, `bundle-sell-lib.test.ts`, `prove-fee.ts`), and one neutral sentence stating R6-M-1. `prove-fee.ts` is also the proof covering R6-M-1.

**The limits of that review:**
- **It's a source review.** The auditor was told to run nothing, and ran nothing, so its scenario isn't measured.
- **It didn't see imported modules.** It assumed `migrationProblem` doesn't read the KAIRO balance at the head. I read `migration-checks.ts` and `bundle-sell.ts`, and that holds: the balance is read only at `--block`.
- **It saw some reasoning.** The commit message, README, code comments and labelled proof cases carry some, and `prove-fee.ts` names earlier cases.
- **I set no severity rule this round.** Rounds 5 and 6 had one. The ratings and their reasons are the auditor's.

### Finding

| Finding | Scenario | Action |
|---|---|---|
| **R7-L-1 (Low).** `--block` lets a verifier miss a large donation, and the tool still prints "It sells it all" | Batch built at block B for 416M KAIRO. At B+1, someone sends the migration 208M. Within 120 blocks a co-signer runs `--verify-tx --block B`: no difference at B, so no statement is asked for, the cap never applies, and it exits 0. On chain, `withdrawDeposits` takes 624M and the batch sells 416M, leaving 208M in the Safe. The auditor's estimate from the PRD's rows, not measured: about 2,872 USDC, or 6.5%, less reaches the launch than a rebuilt batch would deliver | **Not fixed.** The stop rule requires a fix for High and Medium only. Logged for the external audit list |

**Why the auditor rated it Low:** a signer has to choose `--block`, the tool prints that the read is old, and the unsold KAIRO is the donor's. Depositors get no less USDC than if the donation had never happened.

**What M should weigh:**
- **It has the same effect as R6-M-1, which was rated Medium.** KAIRO goes unsold, and later tools pass once the difference is stated (R6-L-1). The Low rests on needing `--block` and on the warning it prints.
- **It overlaps R6-L-4**, logged in section 5. Round 7 adds the size, and shows that the 1 bp cap depends on which block the signer reads.
- **The README is wrong on this path.** Its "past 1 bp the batch is rebuilt" doesn't hold under `--block`. Left as is, because fixing the text alone would describe a gap instead of closing it.
- **The auditor's suggested fix:** when the read block isn't the head, read the migration's balance at the head and run `checkGivenAmount` against it too, as BB1 does for the floor. I didn't make it, so there's no proof case and no fix commit.

**Considered and dismissed by the auditor:** a large donation after verifying and before execution (no pre-sign tool can see a future transfer, and the output says so), griefing just above the cap (time only, about $4.40 a round), a proposer leaving 1 bp unsold, stacking the 1 bp, and a lagging RPC head (pre-existing).

**Out of scope, unrated, for the audit list:** `--ack-safe-kairo` has no cap, so KAIRO sent to the Safe instead of the migration stays unsold for any stated amount. Its refusal calls that "a stranger's dust". The output says honestly that it stays unsold, and this commit doesn't change it.

### Proof result

No code changed in M1.6b, so no new proof case exists. The run was at `13e659bb`; `git diff e3501d75 13e659bb -- tools` is empty.

| Check | Result |
|---|---|
| `forge test`, `ARC_RPC_URL` set | **213 passed, 0 failed, 0 skipped**, 12 suites |
| `migrate-checks` unit tests | 127 of 127 |
| `migrate-snapshot` unit tests | 12 of 12 |
| `tsc --noEmit` on `migrate-checks` | Exit 0 |
| `prove:fee` (fork), including F-M-1 and F-L-7 | 25 of 25 |
| `prove:check-launch` (fork) | 59 of 59 |
| `prove:bundle-sell` (fork) | 17 of 17 |
| `prove:audit-fixes` (fork) | 20 of 20 |
| `prove:own-launch` (fork) | 49 of 49 |
| `prove:sell-floor` (fork) | 34 of 34 |
| `prove:late-quote` (fork) | 13 of 13 |
| `prove:step10` (local) | 32 of 32 |
| `prove:local` | Pass |
| Contract source sha256 | `d2aa158d6c7da35866b72187517a701406c856e6221bcf7b875c75110947fcbb`, unchanged |

No proof exercises `--block` against a donation, so nothing here measures R7-L-1. The value of `ARC_RPC_URL` appears in 0 verification logs.
