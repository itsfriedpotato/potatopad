# Argus Migrate M1.5 report

**Date:** 2026-11-03. **Branch:** `feat/argus-migrate`, from `43a4c305`. Nothing was deployed, broadcast or pushed. No key was used. Mainnet was only read, through `ARC_RPC_URL`.

## 1. Status

**NOT READY TO PUSH.** The audit stopped at round 4, the cap M set during this session, and round 4 found 3 Mediums. All 3 have a fix and a proof case, but no fresh auditor has seen those fixes. Everything else is green: the contract is unchanged, every proof passes, and the suite has 0 skipped.

**What blocks it:**

1. **The final audit round wasn't clean.** Round 4: 0 High, 3 Mediums. By the brief's rule that alone is NOT READY.
2. **The round 4 fixes have no independent review.** That includes `bundle-sell --verify-tx`, which is new signing-path code, about 70 lines.
3. **Round 4's M-1 is reduced, not closed.** A reverted batch stays replayable until its deadline. The window is now 15 minutes by default and the output says so, but within it a price rise can still be taken. Measured before the fix, at a 1-hour window: 7,877 USDC, 14.48%, after a $12,000 buy.

**Read these too:**

- **No round reached zero.** High and Medium counts by round: 1 and 2, 0 and 2, 0 and 4, 0 and 3. Rounds 2 to 4 raised no High, but the Mediums didn't trend to zero, and some came from each round's own fixes.
- **No auditor found a way to get exit 0 on a launch or batch with a wrong recipient, operation, value, terms hash, lanes or minimum-out.** What they found was strangers blocking the flow, things signers couldn't verify, and readiness checks that were missing.
- **I changed code outside the two tools,** because the findings needed it: section 6.
- **`--ack-wider-floor-bps` departs from W3.** It's a way past griefing that only M should approve: question 1.
- **Nothing was run against the Safe web app:** question 4.

## 2. Spec and contract

**Spec:** `ARGUS_MIGRATE_PRD_FINAL_v1.6_2026-11-03.md`, sha256 `24839ddf51c1b9b32d07f20f4018dc82a50429363a0ff42cc5d12ca63a7f5298`, rulings AA1 to AA4 present. Copied unchanged (`cmp` exit 0), commit `63d1a027`.

| When | sha256 of `contracts-migrate/src/ArgusMigration.sol` |
|---|---|
| Start | `d2aa158d6c7da35866b72187517a701406c856e6221bcf7b875c75110947fcbb` |
| End | `d2aa158d6c7da35866b72187517a701406c856e6221bcf7b875c75110947fcbb` |

`contracts-migrate/src` and `script` weren't touched (`git diff --stat` empty). No finding needed a contract change. A test mock did change: section 6.

## 3. Designs

### Evidence

All Portal 9 citations are `contracts-portal9/src` at `da459cd1`.

| Fact | Where |
|---|---|
| `launch` pulls seed, fee and buy from `msg.sender`, and a contract launcher's payout wallet is the creator | `ArgusV6Portal.sol:185-204` |
| `launchWithPermit` makes the signer the launcher | `ArgusV6Portal.sol:206-218` |
| The terms hash binds fee, treasury share, price source, taxes and lanes | `ArgusV6Portal.sol:264-306`, `previewTerms` `:309` |
| Name, symbol and admitted-quote checks; dev lock rule; bound on seed | `ArgusV6Portal.sol:375` and nearby in `_validate` |
| Seed buy is fully exempt; opening buy is taxed and surcharge-exempt; a dev lock sends only the liquid part to the recipient | `ArgusV6Portal.sol:506-522`, `ArgusV6TaxHook.sol:564-580` |
| LP fee 0 on every swap; the tax comes out of the input first | `ArgusV6TaxHook.sol:274-292` |
| Start and bond ticks; one range holding the whole supply | `libraries/ArgusV6LaunchMath.sol:116-131,135-152,156-180` |
| Paused from construction, and `wired` gates every launch | `ArgusV6LineControl.sol:33-36`, `ArgusV6Portal.sol:111,221` |
| `bonded()`, set only by the public-class bond check | `ArgusV6TaxHook.sol:337-365,378-404,538` |
| `withdrawDeposits` takes the contract's whole balance | `contracts-migrate/src/ArgusMigration.sol:285-295` |

**On Arc, native value is USDC** (M1.1). So `value` and a Safe gas refund can each move the sale's money, and both are refused.

**Safe's MultiSends, read on Arc at block 29,355,197. Count: 8 addresses, 8 with code.**

| Contract | Address | keccak of runtime |
|---|---|---|
| MultiSend 1.3.0 | `0xA238CBeb142c10Ef7Ad8442C6D1f9E89e07e7761` | `0x0208282b…` |
| MultiSendCallOnly 1.3.0 | `0x40A2aCCbd92BCA938b02010E17A5b8929b49130D` | `0xa9865ac2…` |
| MultiSend 1.3.0 eip155 | `0x998739BFdAAdde7C933B942a68053933098f9EDa` | `0x81db0e4a…` |
| MultiSendCallOnly 1.3.0 eip155 | `0xA1dabEF33b3B82c7814B6D82A79e50F4AC44102B` | `0xa9865ac2…` |
| MultiSend 1.4.1 | `0x38869bf66a61cF6bDB996A6aE40D5853Fd43B526` | `0x0e4f7fc6…` |
| MultiSendCallOnly 1.4.1 | `0x9641d764fc13c8B624c04430C7356C1C7C8102e2` | `0xecd5bd14…` |
| MultiSend 1.5.0 | `0x218543288004CD07832472D464648173c77D7eB7` | `0xca1147a1…` |
| MultiSendCallOnly 1.5.0 | `0xA83c336B20401Af773B6219BA5027174338D1836` | `0xcdbdcec3…` |

Full hashes are in `src/safe-tx.ts`. **SwapRouter02's `multicall(uint256,bytes[])`:** selector `5ae401dc` is a PUSH4 in the router's code on Arc. Round 3 read it live, the tool checks it at every run, and the proofs run it.

### check-launch (AA3)

`npx tsx src/check-launch.ts --tx launch.json --plan plan.json`. It reads everything at one block, then:

1. **Reads the file strictly.** A flat Safe transaction, or a builder export with exactly one transaction and raw `data`. A `contractMethod` is refused, because the builder app encodes from it, so what's signed need not be `data`. Unknown fields, another chain or another Safe are refused.
2. **Checks the deployment** (the M1.4 checks, plus `PENDING_OWNER`), Withdrawn, and that the owner is a Safe.
3. **Decodes the call.** It re-encodes the decoded launch and requires the exact bytes, so another decoder can't read something else. It also refuses a nonzero `safeTxGas`, because anyone could use up the signed nonce with too little gas.
4. **Checks every term** against the plan and the read block, each with a named refusal: README, or case list below.
5. **Works out the curve before the launch exists.** `src/launch-curve.ts` copies `anchorTicks` and `seedRange`, buys the seed, then buys `opening − ceil(1%)` from what the seed left. minimum = `ceil(curve × (10000 − margin) / 10000)`. **The margin's hard limit is 100 bps**, because the pool doesn't exist until the launch, so nobody can move it first. That only holds for a $1 quote, so a price other than 1e18 is refused.
6. **Holds the USDC to the sale.** The spend must be what `saleTx` paid less 2.5%, within $1, the same reading `plan-step10` uses. That catches step 7 skipped, and the Portal 9 admin Safe's other money being swept in.
7. **Runs the exact transaction** through the Safe's real `execTransaction` on an `arc-anvil` fork at the read block, with the Safe's real owners and threshold, and asserts: success; `Launched.launcher` and `OpeningBuy`'s recipient are the Safe; creator is the plan's wallet; output ≥ `minTokensOut` and equal to the curve to the raw unit; USDC left is exactly what was stated; `bonded()` is false; Safe holds exactly the dev buy; and `checkOwnLaunch`, `checkDevBuySpend` and `checkHoldingsComplete` pass on that receipt.
8. **Prints** a 10-line summary, the math, and the `safeTxHash` from the Safe.

**Decision to note:** by the brief, `to` must be the Portal and the operation CALL, so the USDC approval is its own Safe transaction before this. `plan-step10` still also accepts the batched form from M1.4.

### bundle-sell (AA2)

`npx tsx src/bundle-sell.ts --migration --safe --portal --migration-deploy-tx`. A DELEGATECALL to the MultiSendCallOnly for the Safe's `VERSION()`, with three CALLs of no value:

1. `withdrawDeposits(safe)`
2. `approve(SwapRouter02, amount)`
3. `multicall(deadline, [exactInputSingle(KAIRO → USDC, fee 10000, recipient safe, amount, minOut, limit 0)])`

- **`amount`** is the contract's KAIRO balance at the read block. **`minOut`** is `sell-floor`'s `computeFloor` output less 1%. **The 5% limit** is `sell-floor`'s own `checkAgainstReference`, unchanged.
- **The path differs from `sell-floor`** in one way: the same `exactInputSingle` on the same router and pool, wrapped in the router's `multicall` for a deadline (round 3's M-4). The brief said "the same path". I kept the swap and added the wrapper: say if you'd rather not have it.
- **Refuses:** the migration's checks (wrong owner included), not Open, window not over, no deposits, Portal unwired or paused, a sale that can't pay the seed, KAIRO already in the Safe unless stated, and any MultiSend that isn't canonical **with the measured code**.
- **Simulates** through the real `execTransaction`: first with the floor one raw unit above the output, asserting the whole batch reverted and nothing moved; then the printed batch, asserting Withdrawn, Safe with no KAIRO, USDC exactly the math and ≥ minOut, contract with no KAIRO, no allowance left, and that `plan-step10`'s sale check reads the receipt as the sale.
- **Prints** the MultiSend, encoded data, each inner call decoded, the `safeTxHash`, the builder JSON, and what share of supply the sale buys at step 8, with LOW TURNOUT below 70%.
- **`--verify-tx <file>`** is for other signers: rebuild all three legs from what this migration must do, compare bytes, require `minOut` within 1% of what the floor would allow at this block, and simulate that exact batch.

## 4. Proof cases

All on an `arc-anvil` fork of Arc at block 29,194,401, with real KAIRO and its pool, Arc's real USDC, the Portal 9 line from pinned bytecode, and real Safes from Arc's own singletons (2 of 2 by default). Executions use approveHash and the pre-validated signature form, so no key exists. `ARC_PORTAL` is null in the repo, so the pin's refusal is proven by unit test, and the warning is asserted on the fork.

### `prove:check-launch`

1. the launch before the withdrawal: WRONG_PHASE. **Pass.**
2. step 7's fee not sent, so the buy would include it: USDC_NOT_FROM_SALE. **Pass.**
3. the correct launch, quote as currency0, 2 of 2 owners: passes. Curve 943674507344341713593362027 = fork 943674507344341713593362027, to the raw unit. **Pass.**
4. the correct launch, quote as currency1: passes, the curve matches the fork. **Pass.**
5. a transaction-builder export of the same bytes: passes, and the printed safeTxHash is the Safe's own. **Pass.**
6. to isn't the Portal: NOT_PORTAL. **Pass.**
7. to is a MultiSend: NOT_PORTAL. **Pass.**
8. launchWithPermit: LAUNCH_WITH_PERMIT. **Pass.**
9. another function on the Portal: NOT_LAUNCH. **Pass.**
10. trailing bytes after the launch: NON_CANONICAL_CALLDATA. **Pass.**
11. operation DELEGATECALL: DELEGATECALL. **Pass.**
12. native value, which is USDC on Arc: NONZERO_VALUE. **Pass.**
13. a gas refund paid from the Safe: REFUND_FIELDS. **Pass.**
14. a nonce that isn't next: STALE_NONCE. **Pass.**
15. a quote that isn't USDC: QUOTE_NOT_USDC. **Pass.**
16. an opening buy one raw unit short: USDC_LEFT_OVER. **Pass.**
17. an opening buy of more than the Safe can pay: OVERSPEND. **Pass.**
18. openingBuyRecipient isn't the Safe: RECIPIENT_NOT_SAFE. **Pass.**
19. a dev lock: DEV_LOCK. **Pass.**
20. minTokensOut of 1: MIN_OUT_TOO_LOW. **Pass.**
21. minTokensOut one raw unit under the margin: MIN_OUT_TOO_LOW. **Pass.**
22. minTokensOut above the curve: MIN_OUT_ABOVE_CURVE. **Pass.**
23. buy tax 2%: TAXES_NOT_RUNBOOK. **Pass.**
24. sell tax 5%: TAXES_NOT_RUNBOOK. **Pass.**
25. a dividends lane: DIVIDENDS_LANE_NOT_ZERO. **Pass.**
26. another split of the lanes: ALLOC_NOT_PLAN. **Pass.**
27. payout to a stranger's wallet: PAYOUT_NOT_TEAM. **Pass.**
28. a split payout: PAYOUT_NOT_TEAM. **Pass.**
29. a look-alike name: NAME_NOT_PLAN. **Pass.**
30. a symbol with a hidden character: SYMBOL_NOT_PLAN. **Pass.**
31. an admitted quote's symbol: SYMBOL_IS_QUOTE. **Pass.**
32. a terms hash from other terms: TERMS_HASH. **Pass.**
33. maxSeedQuote above the plan's bound: SEED_BOUND. **Pass.**
34. maxLaunchFee above the plan's bound: FEE_BOUND. **Pass.**
35. a deadline at the read block: DEADLINE_PAST. **Pass.**
36. a deadline past the plan's window: DEADLINE_TOO_FAR. **Pass.**
37. a snipe list the plan doesn't list: SNIPE_LIST. **Pass.**
38. a snipe entry, with the plan's list empty: SNIPE_LIST. **Pass.**
39. a snipe list the plan lists: passes. **Pass.**
40. a plan naming another team wallet: PAYOUT_NOT_TEAM. **Pass.**
41. a plan naming another name: NAME_NOT_PLAN. **Pass.**
42. a sale hash that isn't the sale: SALE_TX. **Pass.**
43. a margin above the hard limit: PLAN_FILE. **Pass.**
44. a plan naming another Safe: MIGRATION. **Pass.**
45. a builder file for another chain: TX_FILE. **Pass.**
46. a builder file for another Safe: TX_FILE. **Pass.**
47. a builder file with two transactions: TX_FILE. **Pass.**
48. a builder file whose contractMethod could override its data: TX_FILE. **Pass.**
49. a field this tool doesn't know: TX_FILE. **Pass.**
50. an approval one raw unit short: ALLOWANCE_SHORT. **Pass.**
51. a stranger's dust in the Safe: USDC_LEFT_OVER. **Pass.**
52. the same dust, stated exactly: passes, and the simulation holds it to that. **Pass.**
53. other money in the Safe, swept into the buy: USDC_NOT_FROM_SALE. **Pass.**
54. the fee rose after building: the old buy can't be paid: OVERSPEND. **Pass.**
55. a real nonzero launch fee, rebuilt: passes, and all of it adds up on the fork. **Pass.**
56. the same fee, above what the plan states: FEE_BOUND. **Pass.**
57. terms drift: the fee changed under an old terms hash: TERMS_HASH. **Pass.**
58. a hook salt that isn't mined: the launch reverts on the fork: SIM_REVERTED. **Pass.**
59. the checked bytes through the real Safe: 943674507344341713593362027 tokens, 0 USDC left, what the check printed. plan-step10 says PLAN OK on the bundled sale and this launch. **Pass.**

### `prove:bundle-sell`

1. too early, inside the deposit window: DEPOSIT_WINDOW_OPEN. **Pass.**
2. the migration's owner isn't --safe: OWNER_NOT_SAFE. **Pass.**
3. owned by a Safe, but not the Portal's admin Safe: OWNER_NOT_LINE_SAFE (Y7). **Pass.**
4. a real migration whose owner isn't this Safe: OWNER_NOT_SAFE. **Pass.**
5. a MultiSend that isn't canonical: MULTISEND_NOT_CANONICAL. **Pass.**
6. the canonical address with other code: MULTISEND_NOT_CANONICAL. **Pass.**
7. a stranger's KAIRO already in the Safe: SAFE_HOLDS_KAIRO, and the exact statement passes. **Pass.**
8. a large sell ahead of the read: BELOW_REFERENCE, so the 5% limit stands. **Pass.**
9. the batch: MultiSendCallOnly, three legs, minOut 44332864, 0 bps below the reference, 2 of 2 owners. **Pass.**
10. the printed safeTxHash is the one the Safe computes for this nonce. **Pass.**
11. a real sell after the read, past the 1% floor: the printed batch reverts as a whole, still Open, nothing moved. **Pass.**
12. KAIRO sent to the migration after the read: it stays in the Safe, SALE_TX until stated exactly, then accepted. **Pass.**
13. the printed batch through the real Safe: Withdrawn, Safe 0 KAIRO, contract 0 KAIRO, 44780671 raw USDC, exactly the math and >= minOut, and step 9 reads it as the sale. **Pass.**
14. already Withdrawn: WRONG_PHASE. **Pass.**
15. Safe v1.3.0: passes, and its printed batch executes, through 0x40A2aCCbd92BCA938b02010E17A5b8929b49130D. **Pass.**
16. Safe v1.5.0: passes, and its printed batch executes, through 0xA83c336B20401Af773B6219BA5027174338D1836. **Pass.**
17. the builder file's three legs can't be mistaken for one transaction. **Pass.**

### `prove:audit-fixes`

1. H-1 a stranger's 1 raw KAIRO to the migration after the read: check-launch passes when it's stated, and the plan follows. **Pass.**
2. L-5 a statement larger than the KAIRO the Safe actually holds is refused, by both tools. **Pass.**
3. M-1 a stranger wraps the signed batch with a same-size swap paying the Safe: only the Safe's own swap is the sale. **Pass.**
4. M-1b a stranger's swap paying the Safe, alone, isn't the sale. **Pass.**
5. M-2 low turnout: bundle-sell says so before cancel is gone, and check-launch has the same statement as the planner. **Pass.**
6. L-1 a nonzero safeTxGas, which lets anyone burn the signed launch's nonce, is refused. **Pass.**
7. L-2 the summary doesn't claim the dev buy matches the sale when that check was stated away. **Pass.**
8. L-7 nobody deposited, and a stranger's KAIRO is all there is: refused before cancel is gone. **Pass.**
9. B-M-1 a stranger bundles a failing Safe transaction after the launch: the launch still plans. **Pass.**
10. B-M-1b a failure right after the launch that is the launch's own execution is still refused. **Pass.**
11. B-M-2 a stranger's dust every block can't hold plan-step10 back: --block reads a pinned block, and its amounts still work at the head. **Pass.**
12. B-L-1 a sale that can't even pay the seed is refused before cancel is gone. **Pass.**
13. B-L-7 plan-step10 marks each statement in its output. **Pass.**
14. C-M-1 a stranger's small sell reverts a 1% floor, and a wider floor gets past it only as an exact statement, up to the 5%. **Pass.**
15. C-M-2 a stranger's USDC gift of over $1 after a clean pass: the same signed launch passes when it's stated, and plans. **Pass.**
16. C-M-3 bundle-sell refuses while launches are paused, because cancel is gone once it runs. **Pass.**
17. C-M-4 the signed batch has a deadline: past it, the printed batch reverts whole. **Pass.**
18. D-M-1 the output says a reverted batch stays live, and the default window is minutes. **Pass.**
19. D-M-2 a co-signer verifies a proposed batch later, and a tampered one is refused. **Pass.**
20. D-M-3 a pending ownership transfer is refused by every check on the deployment. **Pass.**

Case names in `prove:audit-fixes`: no prefix is round 1, `B-` round 2, `C-` round 3, `D-` round 4.

**Limits of these proofs:**
- **Simulation assertions:** a real Portal can't be made to break most of them, so of the `SIM_*` refusals only `SIM_REVERTED` comes from a mutated transaction on the fork. `SIM_LAUNCHER`, `SIM_RECIPIENT`, `SIM_OUTPUT`, `SIM_CURVE`, `SIM_USDC_LEFT`, `SIM_BONDED`, `SIM_HOLDINGS` and `SIM_CREATOR` are unit tested with crafted results, in `src/check-launch-lib.test.ts`. So are `SIM_KAIRO`, `SIM_USDC`, `SIM_CONTRACT`, `SIM_ALLOWANCE` and `SIM_NOT_ATOMIC` for `bundle-sell`.
- **`--recent-reference-blocks 1`** in every `bundle-sell` proof run. Mining an hour of blocks on `arc-anvil` takes over 5 minutes. The default hour ran in M1.4's `measure:z3`, not here.
- **Signatures:** approveHash stands in for real owner signatures.
- **The real Portal 9 admin Safe:** O6 is open. v1.3.0, v1.4.1 and v1.5.0 are covered, 2 of 2 on v1.4.1.
- **Not run:** the Safe web app, and a full migration with real depositors (O8).

## 5. Audit

### Setup

Each round was a new subagent with no prior context, given PRD v1.6, `tools/migrate-checks` in full with READMEs and tests, `git diff 3ab80af3^..HEAD` for the tools, the ArgusMigration ABI, and the pinned Portal 9 sources.

**What differs from your brief:**
- **More than interfaces.** I also gave Portal, TaxHook, LaunchMath, FeeMath and SwapCases, because tax math can't be checked from interfaces, plus compiled artifacts and fixtures so proofs ran.
- **Not fully blind.** I stripped finding labels from the copies, and removed `prove-audit-fixes.ts` from rounds 2 to 4. PRD v1.6 and the README still carry some past results and earlier reasoning, and the code comments explain why guards exist.
- **Severity rule added to all four rounds:** a signer deliberately typing a wrong value is at most Low unless shown otherwise. Without it, some Lows might have been rated Medium.
- **Round cap:** M capped it at 4 during the session. The brief's rule was to go on until a round came back clean.

### Totals

| Round | Scope | High | Medium | Low |
|---|---|---:|---:|---:|
| 1 | Full | 1 | 2 | 11 |
| 2 | Full, after round 1's fixes | 0 | 2 | 12 |
| 3 | Full, after round 2's fixes | 0 | 4 | 11 |
| 4 | Full, after round 3's fixes | 0 | 3 | 13 |

**Rounds to a clean result: none in 4.**

"Before" below was measured: `prove:audit-fixes` ran against the unfixed code before each fix, and those cases failed (round 1: 8 of 8; round 2: 4 of 5, the fifth being a guard that was meant to hold already; round 3: 4 of 4; round 4: 3 of 3). "After": 20 of 20.

### Highs and Mediums

| Finding | Before | Fix | After |
|---|---|---|---|
| **R1 H-1.** 1 raw KAIRO to the migration blocks `check-launch` for good | Exit 2, and the flag its message named was an unknown option. About $42.8k stuck in the Safe. **My own fix for this race reached only `plan-step10`** | `--ack-sale-below-withdrawn` on `check-launch` too, checked against what the Safe held | Pass when stated |
| **R1 M-1.** A stranger wraps the signed batch with a same-size swap paying the Safe | "2 swaps": no flag could pass it, at either step | A sale is the swap the Safe paid for: the old token's Transfer from the Safe to the pool just before the Swap log. Also closes M1.4's logged "reads recipient, not who paid" | The Safe's own swap is read, and PLAN OK. A stranger's alone is `SALE_TX` |
| **R1 M-2.** Low turnout: `bundle-sell` passes, then `check-launch` has no way past 70% | Unknown option | `--ack-safe-supply-bps`; LOW TURNOUT printed before cancel is gone | Pass when stated |
| **R2 M-1.** A stranger bundles a failing Safe transaction into the launch's transaction: refused for good. Needed a signed queued transaction with nonzero `safeTxGas` | `SAFE_EXECUTION_FAILED`, no flag. **M1.4's test pinned this as intended** | Only the launch's own execution end counts | PLAN OK. A failed launch is still refused |
| **R2 M-2.** Dust every block keeps typed numbers stale at step 9 | No `--block` | `plan-step10 --block`, 120 blocks back at most | PLAN OK at the pinned block, and the printed calls run at the head |
| **R3 M-1.** A sell of about 1% reverts a signed batch for about $9 (800k KAIRO, 50% row), repeatable at each re-sign | Unknown option | Private signing procedure printed. `--ack-wider-floor-bps`, 101 to 500. **Departs from W3: question 1** | A 3% floor takes the same sell. **Griefing itself stays possible: `cancelStale` is the backstop** |
| **R3 M-2.** Over $1 of USDC from a stranger: refused, no statement, and a false claim that step 9 would refuse | Refused | Compare the spend to the sale, not the balance. Extra stays if stated. Claim removed | Passes when stated, PLAN OK |
| **R3 M-3.** `bundle-sell` passes while launches are paused, and cancel is then gone | Exit 0 | `LAUNCH_NOT_READY` | Refused |
| **R3 M-4.** A signed batch never expires | No deadline | Router `multicall` with a deadline | Past it, the printed batch reverts whole |
| **R4 M-1.** A reverted batch stays live, and its signatures are public. Output said "costs nothing but a re-sign" | Auditor's proof: 7,877 USDC (14.48%) less, after a $12,000 buy, within a 1-hour window | Claim replaced, the procedure printed, default window 15 minutes | **Reduced, not closed.** No fresh review |
| **R4 M-2.** A co-signer can't check a batch after a minute: a re-run gets a new hash, and the output called any difference "don't sign" | No verify mode | `--verify-tx` | Same hash after 130 blocks. Six tampered forms refused. **No fresh review** |
| **R4 M-3.** No tool read `pendingOwner` | Auditor's proof: a stranger accepted, withdrew all 416M. It needs an earlier Safe signature. Exit 0 | `PENDING_OWNER` in every deployment check | Refused. **No fresh review** |

### Lows

**Fixed:** nonzero `safeTxGas` refused; "the dev buy matches the sale" printed only when compared; statement checked against held KAIRO; zero deposits refused; sale too small to pay the seed refused; creator asserted against the plan; price other than 1e18 refused, at both tools; treasury share printed; `plan-step10` marks every statement; the "for good" claim removed; the exact flag value no longer in the `USDC_NOT_FROM_SALE` refusal; `late-quote` prints the Portal warning (AA1); a Safe app's other MultiSend has a procedure.

**Logged, not fixed:**

| Item | Why it's low |
|---|---|
| The 2.5% fee's destination is never checked (raised in all 4 rounds) | Printed, and the amount is about $1.1k on the 50% row. O3 is still open: **see question 3** |
| A stranger can keep reverting until `cancelStale` | Must get ahead of every execution for 30 days, depositors are then refunded. Printed |
| `--ack-usdc-vs-sale` is unbounded and sweeping the fee into the buy passes with it | Needs a typed value. Printed |
| `--ack-sale-below-withdrawn` is unbounded; held KAIRO can include other KAIRO; only checked at the sale's block | Needs a typed value, and a hand-built sale |
| No tool sells leftover KAIRO | Only what strangers sent |
| `--recent-reference-blocks` exits 0 and writes an unmarked builder file | Proof-only flag, prints NOT FOR SIGNING. Proofs rely on it |
| A head up to 600 s old counts as "(head)" for the signing tools | Shortening makes fork proofs flaky |
| Safe modules, guards and old USDC allowances aren't read | Simulation runs any guard. AR-1 |
| Duplicate JSON keys: last wins, against `safe-tx.ts`'s header | The Safe app is JS too. Hostile-file case |
| `plan-step10` prints no `safeTxHash` and simulates without the Safe | Signers compare raw calldata. **I'd fix this next** |
| The plan file isn't bound across signers | Print a hash? Needs a procedure |
| `--ack-launch-shape` needed if a non-L2 Safe is wrapped | Not permanent, no warning printed |
| `getThreshold` RPC failure reads as `NOT_A_SAFE` | Fails closed, wrong name |
| `late-quote`: margin to 9,999, `--block` skips the stale check, runtime pin only, chain 31337 exits 0 | The holder page needs its own audit |
| Sale split in tranches, or another router, has no way past | Off-runbook |
| Over-approval to the Portal only prints | The Portal pulls only from `msg.sender` |
| Stub Portal passes while `ARC_PORTAL` is null | **Launch gate, AA1** |

**No URL leak found** in any round. The tools reach the endpoint from a fork only through the read-only relay, and proofs fail if the URL reaches the output. `grep` for it across docs, tools and tests: 0 files.

### Other changes the fixes forced

- `MockSourcePool` gained `announceSale`, and `prove:step10` uses it, because the sale check now needs the Safe's Transfer.
- `src/own-launch.test.ts` now builds Transfer logs.

## 6. Changes beyond the two tools

Your scope was the two tools and their proofs. Each of these came from a finding:

| File | Change | Why |
|---|---|---|
| `src/own-launch.ts` | `checkSale` needs the Safe's Transfer, `ackBelowWithdrawn`, `checkUnsoldHeld`; only the launch's own execution end counts | R1 H-1, R1 M-1, R2 M-1 |
| `src/plan-step10.ts` | `--ack-sale-below-withdrawn`, `--block`, statement markers | R1 H-1, R2 M-2 |
| `src/migration-checks.ts` | `PENDING_OWNER`, pending owner in the summary. Reaches `sell-floor` too | R4 M-3 |
| `src/late-quote.ts` | Portal warning | AA1 |
| `contracts-migrate/test/mocks/MockSwapVenues.sol` | `announceSale` | The sale check |

`prove:own-launch`, `prove:sell-floor`, `prove:late-quote` and `prove:step10` all re-ran and pass.

## 7. Tests and proofs

| Check | Result |
|---|---|
| `forge test`, `ARC_RPC_URL` set | **213 passed, 0 failed, 0 skipped**, 12 suites |
| Fork lane | 19 of those: 7 real Portal 9 line, 3 lifecycle, 3 KairoSell, 6 SellFloor |
| `migrate-checks` unit tests | 121 of 121 (89 at M1.4) |
| `migrate-snapshot` unit tests | 12 of 12 |
| `tsc --noEmit` on `migrate-checks` | Clean |
| `prove:check-launch` (fork) | 59 of 59 |
| `prove:bundle-sell` (fork) | 17 of 17 |
| `prove:audit-fixes` (fork) | 20 of 20 |
| `prove:own-launch` (fork) | 49 of 49 |
| `prove:sell-floor` (fork) | 34 of 34 |
| `prove:late-quote` (fork) | 13 of 13 |
| `prove:step10` (local) | 32 of 32 |
| `prove:local` | Pass |
| Contract source sha256 | `d2aa158d…fcbb`, unchanged |

`measure:z3` wasn't re-run: this session doesn't change its numbers, and AA4 says it's re-measured at launch. Forge doesn't cover the new tools, so its 213 is the same number as M1.4's.

## 8. Runbook steps, as an operator follows them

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
2. Read each line against the plan. Look at the pool's recent swaps. If it prints LOW TURNOUT, decide now whether to cancel.
3. Make the Safe transaction: `to`, `operation 1` and `data` as printed, or import `batch.json` into the transaction builder. **If the app shows another MultiSend, re-run with `--multi-send <that address>`.** Compare the `safeTxHash` in your wallet to the printed one.
4. **Each other signer, separately,** saves the proposed transaction as `proposed.json`, `{ "to", "value": "0", "data", "operation": 1, "nonce" }`, and runs:
   ```
   npx tsx src/bundle-sell.ts --migration <addr> --safe <Safe> --portal <addr> --migration-deploy-tx <hash> --verify-tx proposed.json
   ```
   It must exit 0, and the printed hash must equal the wallet's.
5. **Collect signatures privately,** not in a public queue. **The last signer executes straight away.** The batch expires 15 minutes after the read block: `--deadline-seconds` changes that, up to a day, and the wider the window, the more a price rise can be taken.
6. **If it reverts:** the deposits are safe, but that batch and its signatures are now public and live until the deadline. Land the replacement at once, from step 1, at the same nonce, or use up the nonce with another Safe transaction.
7. Record the execution's hash: it's `saleTx` below.

**If it keeps reverting** from someone selling first: `--ack-wider-floor-bps` is there only if M has approved it (question 1).

**If someone sent the migration KAIRO after the read,** the extra stays in the Safe. Steps 8 and 9 need `--ack-sale-below-withdrawn <exact difference>`, and no tool sells that KAIRO.

### Step 7: send 2.5% to the fee wallet, as its own Safe transaction

Nothing checks the destination. Read the address against the plan.

### Step 8: the launch

1. Approve exactly what the launch spends, as its own Safe transaction, on USDC: `approve(<Portal>, <Safe's whole USDC balance>)`.
2. Build the launch: `openingBuyQuote` = the Safe's USDC − seed − launch fee, both from `previewTerms`; `openingBuyRecipient` = the Safe; taxes 100 and 100; lanes as the plan, dividends 0; wallet payout to the KAIRO team; no dev lock; `minTokensOut` within the margin; `expectedTermsHash` from `previewTerms`. Save it as `launch.json`: flat, or a builder export with one transaction and raw data.
3. Write `plan.json` (below). **Each signer runs this separately:**
   ```
   npx tsx src/check-launch.ts --tx launch.json --plan plan.json
   ```
   ```json
   { "name": "...", "symbol": "...", "payoutWallet": "0x.. the KAIRO team's", "migration": "0x..", "migrationDeployTx": "0x..", "safe": "0x..", "portal": "0x..", "saleTx": "0x.. steps 5-6", "slippageMarginBps": 50, "alloc": [10000, 0, 0, 0], "maxSeedQuoteRaw": "1000000", "maxLaunchFeeRaw": "2000000", "deadlineWindowSeconds": "86400", "snipeList": [] }
   ```
4. Exit 0 only. Read all 10 lines. **Check the Portal against Portal 9's deployment record** while `ARC_PORTAL` is unset. Check the team's wallet with the team.
5. Compare the printed `safeTxHash` to your wallet's. Sign. **The last signer executes straight away.**

**If a stranger's money reached the Safe:** `--ack-usdc-left <exact>` lets the same signed launch stand, and the money stays. Other money than the sale's, swept in on purpose, is `--ack-usdc-vs-sale=<exact>`: find out why first.

## 9. Open questions for M

1. **Keep `--ack-wider-floor-bps`?** It departs from W3's 1% and lets a sell after the read take up to 5%, stacked on the 5% limit before it. Without it, a stranger can keep reverting batches at about $9 a go until `cancelStale`, after 30 days, which refunds everyone. **I'd remove it** and rely on private signing: griefing costs only time, and a wider floor costs money. It's one flag, and your ruling.
2. **Run a round 5 on the round 4 fixes?** That's what would clear the verdict. It should be narrow: `--verify-tx`, `PENDING_OWNER` and the replay window. **I'd run it.**
3. **Should the fee's destination be checked?** All four rounds raised it. It needs O3's address in `plan.json`, and the step 7 hash. It's a small change.
4. **Does Safe's web app support chain 5042?** The builder JSON's format comes from what I know of the app, unverified, and I couldn't run it from a fork. If it doesn't, signers need another way to make and sign the transaction. O8's rehearsal should cover this. **Owner not named in the PRD.**
5. **Should PRD section 5 take section 8's text?** Also, AR-4's "within its 1% floor" understates things, as M1.4 said: the replay window and the 5% limit both go beyond it.
6. **Should `plan-step10` get `execThroughSafe` and a `safeTxHash`?** Step 9 sets a permanent rate, and it's now the one signing step with no hash. **I'd do it next.**

**Still open from the PRD:** O3, O4, O6, O7, O8, O10.
