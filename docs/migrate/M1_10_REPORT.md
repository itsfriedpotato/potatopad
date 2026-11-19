# Argus Migrate M1.10: Review 9

Branch `feat/argus-migrate-m18`, from `b107da57` (Andrew's Review 9 head). M's ruling of 2026-11-18: Andrew is taken as right, and R9-02, R9-04 and R9-05 are owner decisions. The spec is `docs/migrate/ARGUS_MIGRATE_PRD_FINAL_v2.0_2026-11-18.md` (PRD v2.0); its Review 9 table and its "M1.10 implementation notes" say what each item required and how it was built.

`contracts-migrate/src/ArgusMigration.sol` sha256 `d2aa158d6c7da35866b72187517a701406c856e6221bcf7b875c75110947fcbb` at the start and the end. Nothing was deployed or broadcast to a real chain, no key was used, nothing was pushed. Mainnet was read only through `ARC_RPC_URL`, behind the tools' loopback relay; the URL is in no file.

## 1. Every Review 9 item

"Fail before" means the named test run against the `b107da57` code (or the commit before the fix) failed, and passes after. "Docs" items carry no test, as the prompt allows.

| Item | What was done | Commits | Proof |
|---|---|---|---|
| R9-02 | Accepted risk, no code change: a stranger's direct mint on the KAIRO pool can stop the snapshot tool, loudly, before anything is signed. AR-14. | `b2061aae` | Docs. |
| R9-03 | `build-launch`: `--mine-salts` (the hook salt by the Portal's own `hookInitCodeHash` and the pinned factory, re-verified), then `launch.json` (flat, with `safeTxGas`), `approve.json` and a builder export, from live balances. Deviations in PRD v2.0's notes: flat `launch.json` because the builder format can't carry `safeTxGas`; the salt search in TypeScript, `--cross-check-miner` running the real one. | `1883c980`, `08ec0b0b`, `8c687367`, `865faddb` | `prove:build-launch` 28/28; `build-launch-lib.test.ts`; rehearse:live runs it. |
| R9-04 | The 5% below-reference check and its two flags are removed; the old flags are refused as unknown. | `bd38d231`, `8c687367` | `bundle-sell-lib.test.ts`; `prove:bundle-sell` 21/21. |
| R9-05 | Step 7 takes a fee-only plan (`parseFeePlan`); step 8 needs the full plan and repeats the fee-wallet checks against the payout wallet. Fallback flag `--ack-old-symbol`: waives LOOKS_LIKE_OLD only, only for the old token's name and symbol byte for byte. | `b2061aae`, `1883c980`, `08ec0b0b`, `865faddb` | `check-launch-lib.test.ts`; `prove:build-launch` cases 5-13. |
| R9-07 | `classify-holders` reports review rows not in `--holders` with their balance, keeps the live class on a contradiction and exits 1 only after writing; refuses bad checksums and duplicates. `holder-review.kairo.csv` line 7 corrected to EIP-55. | `d5874e50`, `c0caaa38` | `classify-holders.test.ts`: before 1 pass / 3 fail, after 5/5. **Live: exit 0 at block 31,926,000** on the snapshot's 419 holder contracts; 8 review rows absent (the 7 excluded pools, one holding 0). |
| R9-08 | The deploy script refuses anything but 1,209,600 / 7,776,000 / 2,592,000 / 2,500 on chain 5042 (`NotPinnedOnArc`). The demo deploys with the pinned windows. | `bb38debf`, `92448075` | 4 forge tests fail before, pass after; 15 new deploy-script mutants, all killed (`mutants.py --check`: 140). |
| R9-09 | The sale batch and the launch carry `safeTxGas` = ceil(1.2 x measured), refused at 0, under 1.1x for a verifier, or past the cap less 400,000; `ExecutionFailure` read as "failed inside, nonce used, re-sign"; minOut+1 must fail inside. | `c1dfeb19`, `1883c980`, `08ec0b0b`, `bd38d231` | `safe-tx.test.ts` (40/40 targeted mutants killed, 0 before); sale 230,925 gas -> 277,110; launch 11,377,874 -> 13,653,449, executed 11,377,900 (67.81% of the cap). |
| R9-10 | `check-launch --approve`: exactly `USDC.approve(Portal, spend)`, CALL, value 0, safeTxGas 0, no refund, the Safe's nonce, canonical calldata, simulated, `safeTxHash` printed. `--tx` refuses any allowance but the spend. | `1883c980` | `prove:build-launch` cases 18-23; `check-launch-lib.test.ts`. |
| R9-11 | The page checks the head's age before quoting and before sending a late claim, 60 s. | `5cd07be7` | `late.test.ts`; holder e2e. |
| R9-12 | The build reads only named `VITE_*` keys; docs say every one is public and the RPC key must be read-only, origin-restricted, rate-limited. | `92448075` | `env.build.test.ts`: a dummy secret reached `dist/` before, not after. |
| R9-13 | "As little as X, Y% below this quote"; slippage capped at 300 bps per swap. | `5cd07be7`, `ecc8bee0` (README) | `late.test.ts`. |
| R9-14 | `token-text.ts` flags, never strips: control, format, separator, tag, filler, ignorable, unassigned, combining, any non-ASCII letter; LOOKS_LIKE_OLD / LOOKS_LIKE_QUOTE after NFKD, lookalike folding (other-script and ASCII), punctuation dropped; a 4+ letter quote with a 2-character affix. `check-launch` and `build-launch` refuse any flag; the page shows the full address and the flags. Hardened by audit rounds 1 and 2 (section 4). | `c1dfeb19`, `1883c980`, `5cd07be7`, `53e91bdf`, `68738fc4`, `865faddb` | `token-text.test.ts` 7/7; round-1 and round-2 cases fail on the previous code. |
| R9-15 | postcss 8.5.32, @rolldown/pluginutils 1.1.0, @jridgewell/resolve-uri 3.1.2, rolldown 1.2.19 pinned by override; `check:ages` refuses any of the lockfile's 149 packages under 7 days old, run before every build (documented, not wired into `build`). | `92448075` | `check:ages`: exit 1 before the pins, exit 0 after (149/149). |
| R9-16 | The page's read-only panel: leaf, proof, exact approve and deposit calls for a contract holder. Offers calls only while deposits are open and never under the owner-only verdict. After the snapshot the page says not to move tokens; the pre-snapshot notice is runbook step 0 (PRD v2.0 §5). | `5cd07be7`, `ecc8bee0`, `df6bb487`, `d4d7df7e`, `865faddb` | `contract-holder.test.ts`, `contract-holder-offer.test.ts`; holder e2e submits the panel's calls. |
| R9-17 | The Safe's own 30 USDC moved out before step 5; balance re-read before each run; `/team` commands state `--ack-usdc-left`. | `b2061aae`, `92448075`, `39a66186` | Docs; `team.test.ts`. |
| R9-18 | `sell-floor`'s fallback is one batch with `safeTxHash`, `--verify-tx`, a simulation; the launch deadline is at most 3,600 s; 60 s head age in every signing tool; measurement scripts exit 1 (`NOT RUN`) without `ARC_RPC_URL`; snapshot exit codes documented; the page's figures are dated; day 44 time-aware on `/team`; the 3/4 by-hand wording. | `bd38d231`, `1883c980`, `31d9495d`, `d5874e50`, `c0caaa38`, `5031cc8f`, `92448075`, `5cd07be7` | `prove:sell-floor` 47 cases; the 6 `clientOrSkip` callers spawned (exit 0 before, 1 after); `config.test.ts`. |
| R9-19 | Fork sends use 16,777,216 gas and assert it; `rehearse:live` runs `build-launch` and `classify-holders`. The two-launch grief case in `prove:own-launch` needs 22,383,617 gas, so it can't happen on Arc; it is kept, sent beyond the cap and labelled. Docs: the harmless Safe transaction and the operation-1 import before day 0. | `1883c980`, `08ec0b0b`, `12db7949` | `prove:own-launch` 50 cases; rehearse:live (section 3). |
| R9-20 | Day 44 is a race, not a stop: PRD §1 and §5, the page and `/team`. | `b2061aae`, `92448075`, `5cd07be7` | `team.test.ts` days 10, 20, 45. |
| R9-21 | Circle's USDC blocklist: accepted risk AR-13. | `b2061aae` | Docs. |
| R9-22 | The snapshot reports EIP-7702 EOAs apart (`holder-eip7702.csv`). At block 31,926,000: 383 EOAs hold 247,506,433.74 KAIRO; 36 contracts hold 17,187,434.59. | `5031cc8f`, `a5123c23` | `eip7702.test.ts` (fails before: no `eip7702Delegate`); the live run. |
| R9-23 | `collect` with recipient 0; only a revert makes a position unvaluable, stated in `proofs.json` `unvaluable`; `open-check` checks the same list. Above 10^12 raw it still stops unless stated (PRD v2.0 notes). | `d5874e50`, `5031cc8f`, `865faddb` | `value.test.ts`; `open-check-lib.test.ts`; `prove:open-check` cases 41-44. |
| R9-24 | O13 credits V3 LPs only: disclosed. | `b2061aae`, `5cd07be7` | Docs and page wording. |
| R9-25 | Multicall3 (pinned by address and code hash) for balance and pool reads; JSON-RPC batches for logs, code, receipts, valuations, with the answer ids held to the request's. Same block before and after: every output byte-identical; HTTP requests 18,045 -> 1,646. | `5031cc8f`, `2abdf174`, `1c98317e` | `batch.test.ts`, `batch-ids.test.ts` (each fails before). |
| R9-26 | `plan-step10` forks through the shared `startFork` and gets `--verify-tx` for the deposit. | `d5874e50` | `prove:step10` 41 cases (7 new). |
| R9-27 | `AlreadyUnlocked` wording; `/team` shows the Safe's threshold and owners; the demo guard covers `demo/` and `e2e/`. | `92448075` | `errors.test.ts`, `team.test.ts`, `demo.prod.test.ts`; team e2e. |
| R9-28 | Two snapshot folders compared; "while ARC_PORTAL is unset" removed; the README's step 8 is two transactions never batched. | `b2061aae`, `8c687367` | Docs; `/team` step 2 test. |
| R9-29 | Where depositors' USDC goes besides the fee, disclosed. | `b2061aae`, `5cd07be7` | Docs and page wording. |
| R9-30 | Publish the migration address and the page's build hash; who holds the three owner keys is recorded nowhere. | `b2061aae`, hand-off v3 | Docs (open item). |
| R9-31 | The demo guard always compares lower-cased; its test runs on any file system. | `92448075` | `demo.prod.test.ts` 12/12. |
| R9-32 | Every refusal of `migration-checks.ts` against a wrong deployment on a fake chain over the real artifact; page tests for `verifyMigration`. | `31d9495d`, `c1dfeb19` | Mutation pass, section 2. |
| R9-33 | Swap math and late quote with independent anchors. | `31d9495d`, `c1dfeb19` | Mutation pass, section 2. |
| R9-34 | `prove:late-quote` passes `--rehearsal`. | `31d9495d` | **`prove:late-quote` PASSED, 14 cases.** |
| R9-35 | Unit tests for every refusal and signed value listed as unpinned (tools and snapshot). | `d5874e50`, `5031cc8f`, `bd38d231`, `1883c980` | Targeted mutants survive at base, killed now (open-check-lib, step10-plan, safe-modules, snapshot lib). |
| G1-5 | §2.4's invariants rewritten from the invariant test. | `b2061aae` | Docs. |
| G2-5, G2-10 | Covered by R9-18. | `bd38d231`, `1883c980` | As R9-18. |
| G2-9 | `exclusions.kairo.txt` in EIP-55: `0x3f0fa3bA79e1E58D831cD2d8D0FADeca7cC9aaC1` (a lower-case e after 79: the prompt and the review both printed it wrong); the parser refuses a mixed-case bad checksum. | `d5874e50`, `5031cc8f` | `exclusions.test.ts`: 2 fail before, pass after. |

## 2. Mutation passes (R9-32, R9-33)

`tools/migrate-checks/scripts/ts-mutants.py`, one textual mutant at a time on a scratch copy, unit tests only. BEFORE is the `b107da57` tree (`git archive`), AFTER this branch. None of the five files changed after `31d9495d`.

| File | Mutants | Killed before | Killed after | Survivors after |
|---|---|---|---|---|
| `tools/migrate-checks/src/migration-checks.ts` | 66 | 3 | 64 | #34, #39: equivalent |
| `tools/migrate-checks/src/v3-math.ts` | 78 | 38 | 71 | #4, #7, #15, #22, #23 (equivalent over every tick), #36, #49 |
| `tools/migrate-checks/src/v4-math.ts` | 91 | 63 | 85 | #13, #35, #42, #49, #50, #70 |
| `tools/migrate-checks/src/late-quote-lib.ts` | 119 | 20 | 114 | #14, #17, #18, #56, #58 |
| `migrate-web/src/lib/safety.ts` | 56 | 35 | 54 | #1, #2: inside an erased type |

Also: `safe-tx.ts` lines 142-194, 0/40 -> 40/40; `step10-plan.ts` 32/44 -> 64/65 (one precedence-equivalent); `safe-modules.ts` 65/96 -> 74/96 (the 22 left are in functions no Review 9 item named); the forge deploy-script group, 15/15 killed (`mutants.py --check`: 140 mutants).

## 3. Test counts, from clean (Step 5)

| Suite | Result |
|---|---|
| forge test, `ARC_RPC_URL` set (fork lane) | 222 passed, 0 failed, 0 skipped, 14 suites |
| tools/migrate-checks unit | 317 passed, 0 failed, 0 skipped |
| tools/migrate-snapshot unit | 53 passed, 0 failed, 0 skipped |
| migrate-web unit (vitest, build and demo-guard tests included) | 95 passed, 0 failed, 0 skipped, 19 files |
| tsc | clean in all three packages |
| prove:local | PASSED |
| prove:step10 | PASSED, 41 cases |
| prove:sell-floor | PASSED, 47 cases |
| prove:late-quote | PASSED, 14 cases |
| prove:own-launch | PASSED, 50 cases (after `12db7949`; failed before it, section 1 R9-19) |
| prove:build-launch | 28 of 28 |
| prove:check-launch | 66 of 66 |
| prove:bundle-sell | 21 of 21 |
| prove:audit-fixes | 20 of 20 |
| prove:fee | 25 of 25 |
| prove:open-check | PASSED, 65 cases |
| migrate-snapshot prove:local | PASSED (3 must-fail runs, 9 of 9 T15 cases) |
| check:ages | 149 of 149 at least 7 days old |
| npm run build | passed |
| Playwright run 1 | 21 passed, 0 skipped (regenerated `docs/migrate/ui/`, `d67128de`) |
| Playwright run 2 | 21 passed, 0 skipped (screenshots to scratch) |
| npm run demo | DEMO READY; SIGINT to its group: 0 processes left, 0 arc-anvil or vite |
| rehearse:live | REHEARSAL PASSED at Arc block 31,977,957 (exit 0): 23 PASS lines, 24 wrong inputs refused, 0 failures. Snapshot 1,340 holders, 789,678,074.80 KAIRO depositable, 210,321,925.20 excluded, root `0xa3d445ad…8ddc5`, other-LP include (17 credits); classify-holders exit 0 on the snapshot's holder-contracts.csv; build-launch mined salts at step 3 and built step 8; the launch used 11,372,260 gas with safeTxGas 13,646,681 (67.78% of Arc's 16,777,216 cap; every fork receipt asserted under the cap, `scripts/rehearse-live.ts:118`); 5 holders deposited 20.19%, all claimed, one late claim paid exactly its quote, burnAll at day 90; KAIRO, USDC and new-token totals reconciled. Stated by hand: the fork clock moved forward 8,987 s |

The snapshot's `prove:local` rewrites `contracts-migrate/test/fixtures/merkle-parity.json` (its `excluded` list, a gap from M1.8; the root is unchanged); the committed file was restored after the run.

## 4. Audits (Step 6)

Fresh subagents, each given PRD v2.0 and its scope only, read-only. The prompt names Tools and Page; the tools were split in two, giving three code scopes.

| Scope | Round 1 | Round 2 | Round 3 |
|---|---|---|---|
| Checks tools and `contracts-migrate/script` | 0 H, 1 M (R9-14: Cyrillic, accented and combining lookalikes passed), 5 L | 0 H, 1 M (R9-14: ASCII lookalikes `KAIR0`, `U5DC`, `U$DC`, `USDC.e` passed), 8 L | **0 H, 0 M**, 7 L |
| Snapshot tool | 0 H, 1 M (JSON-RPC batch answers handed out by position), 5 L | **0 H, 0 M**, 3 L | not needed |
| Page | 0 H, 1 M (the contract-holder panel gave deposit calls under the owner-only verdict), 12 L | 0 H, 1 M (the "move it before the snapshot" advice on a page that exists only after it), 7 L | 0 H, **1 M** (the same advice in Created, where `snapshotBlock` is still 0), 9 L |

Every Medium was fixed with a test that fails before and passes after: `53e91bdf`, `68738fc4` (tools); `2abdf174` (snapshot); `ecc8bee0`, `df6bb487`, `d4d7df7e` (page). **The page's round-3 Medium (`d4d7df7e`) is fixed and unreviewed.** After the last round in their scope, these Lows were also changed: `1c98317e` (snapshot round 2 L-2, a regression of `2abdf174`: a whole-batch rate-limit answer was read as a hard failure), `39a66186` (`/team` and the PRD example), `12db7949` (a proof harness).

Lows left open (none can sign or publish something wrong; each fails safe or is liveness only):
- Tools: the fork never runs the launch or sale at exactly its `safeTxGas` (an executor sending minimal outer gas could hit `ExecutionFailure` and force a re-sign); a negative head age passes; `plan-step10` prints a second deposit hash once the approve has executed; `sell-floor --verify-tx` can't name a MultiSend for a builder file; the payout wallet is checked only against the Safe and the fee wallet; durations exactly pinned only in the deploy script, bounds in the tools; the token name isn't character-checked; `isRevert` differs between snapshot and open-check; the launch's gas isn't projected before the sale (11.38M measured, refusal above about 13.65M).
- Snapshot: an all-unvaluable outside set records `none` and `open-check` refuses it; JSON-RPC paths can have more than one request in flight.
- Page: `/team` shows the new token's stripped symbol unflagged; late claim approves before the freshness check and its deadline can pass `burnAt`; visitor clock skew; snapshot refetch and Merkle rebuild each tick; `check:ages` not wired into `build`; R9-29's dollar figures undated; Multicall3 on the page checked for code, not its hash; the panel lacks operation-0 and batching guidance; the e2e fixture deploys with 1-day and 7-day windows rather than the pinned ones; `/team`'s heading says "PRD v1.9 §5".

## 5. What is still not proven

- No real Safe signature has been made; fork runs use pre-validated signatures and 16,777,216 outer gas, so `safeTxGas` sufficiency under a minimal-gas executor is reasoned, not measured.
- The hook-salt search runs in TypeScript; the real `mine-hook-salt` can't build in this checkout (empty `contracts-portal9` submodules), so `--cross-check-miner` was not run here.
- `classify-holders` was verified live at block 31,926,000, not at the launch block.
- Arc's position manager treating `collect` recipient 0 as itself is taken from the Uniswap V3 source, not measured on Arc.
- The page's Multicall3 is not pinned by code hash (the snapshot's is).
- `check:ages` publish times come from the npm registry at build time; nothing pins them offline.
- The page's round-3 Medium fix (`d4d7df7e`) has had no audit round.

## 6. Open questions for M

1. **R9-14, by choice not flagged:** the old symbol with an affix (`KAIRO2`, `WKAIRO`) and 3-letter quotes with an affix (`ETH2`, `USD1`). Flagging them would block a successor ticker and ordinary tickers. Keep, or refuse?
2. **R9-05 fallback:** `--ack-old-symbol` lets the launch reuse KAIRO's exact name and ticker. The page still shows "symbol flagged" to every holder in that case. Accept, or add a page-side acknowledgement?
3. **plan-step10's supply-share text** says 84.08% to 92.39% as Review 9's figure; no measurement of that range was found in the repo or outputs. M1.8 measured 84.41% to 92.50% (block 31,612,399); the 11-17 hand-off 83.96% to 92.34% (block 31,760,497). Which stands? (rehearse:live's own table is in section 3.)
4. **R9-03's "reusing tools/mine-hook-salt":** accept the TypeScript search, held to the CREATE2 address and the Portal's own refusal, or require `--cross-check-miner` by default?
5. **The page's round-3 Medium** is fixed and unreviewed under the 3-round rule. A fourth round before the push?

## M1.10b (2026-11-19): M's rulings GG1 to GG7, page audit round 4

From `d086e0e7`, on `feat/argus-migrate-m18`. Sections 1 to 6 above are M1.10's and are left as written; where they list open questions or Q1, the rulings below supersede them. `contracts-migrate/src` sha256 `d2aa158d6c7da35866b72187517a701406c856e6221bcf7b875c75110947fcbb` at the start and the end (`find contracts-migrate/src -type f | sort | xargs cat | shasum -a 256`). Nothing was deployed, broadcast or pushed, and no key was used. Mainnet was not read in this session.

### The rulings

| Ruling | What M decided | What was done |
|---|---|---|
| GG1 (section 6, Q1) | R9-14's affix cases (`KAIRO2`, `WKAIRO`, `ETH2`, `USD1`) stay unflagged. | No change. |
| GG2 (Q2) | Under R9-05's fallback (`--ack-old-symbol`), the page showing "symbol flagged" to holders is accepted. | No code change; stated in the hand-off. |
| GG3 (Q3) | `plan-step10`'s supply-share text is the range this branch's `rehearse:live` measured at block 31,977,957. | `b5242528`: `tools/migrate-checks/src/plan-step10.ts:343` now prints "at Arc block 31,977,957 measured 81.18% (10% turnout) to 91.37% (100% turnout)", and the comment at `src/step10-plan.ts:17-19` says the same. Source: the M1.10 run's turnout table, "New supply to depositors" (10% 81.18%, 25% 87.70%, 50% 90.11%, 75% 90.94%, 100% 91.37%), printed by `scripts/rehearse-live.ts:338-340`; section 3 records that run's pass line but not the table, so it is recorded here. No test pinned the text (`git grep` over `tools`: only the two source lines). Tools unit 317 of 317, tsc clean. |
| GG4 (Q4) | `build-launch`'s TypeScript hook-salt search is accepted; `--cross-check-miner` stays optional. | No change. |
| GG5 (Q5) | One narrow fourth page audit round. | Below. |
| GG6 | The owner Safe's two modules are not an open decision and not a gate: M1.8b showed neither can move anything out of the Safe or change its owners, threshold, modules, guard or fallback handler (`M1_8_REPORT.md:470-472`). The plan must list both (DD3). "Q1" is removed from every open-items list from here on. | Applied in this section, the session log entry and the 2026-11-19 hand-off. |
| GG7 | Ownership per the 2026-11-17 v2 hand-off: Potato owns the Safe and its signing, the subdomain, hosting and branding, the RPC, the fee wallet O3 (not in the contract, so he can change it at any time), Q11, the Safe's 30 USDC, and running the tools and the snapshot. The KAIRO team owns O4. M owns rulings, including R9-05's fallback decision if the KAIRO team misses its date. Potato and Andrew review and merge the PR. | Applied in the 2026-11-19 hand-off, section 3. |

### Page audit round 4 (GG5)

One fresh subagent that had seen no earlier reasoning, read-only, given only PRD v2.0, the diffs of the two `migrate-web` commits after round 3 (`d4d7df7e`, `39a66186`, found with `git log df6bb487..HEAD -- migrate-web`, where `df6bb487` is the round-2 fix that round 3 audited), the full current source of the four files they touch (`migrate-web/src/lib/contract-holder.ts`, `contract-holder.test.ts`, `src/views/Team.tsx`, `team.test.ts`) and the contract ABI (`contracts-migrate/out/ArgusMigration.sol/ArgusMigration.json`).

**Round 3's Medium is closed on the page.** `contractHolderWarning` (`contract-holder.ts:21-26`) gives the "do not move" text for every `snapshotBlock`, 0 included. The auditor asked what the views pass. Checked here: the only callers are `src/views/Holder.tsx:331` and `src/views/ContractHolder.tsx:109`, both passing `m.snapshotBlock`, and no view imports the pre-snapshot constant `CONTRACT_HOLDER_WARNING` (only its test does).

| Finding | Severity | What was done |
|---|---|---|
| M-1: PRD §5 step 4's announcement list (line 276) still told a contract holder to "move its KAIRO to a key-held address before the snapshot". Step 4 comes after the snapshot, so an operator copying the list into the announcement would tell contract holders to move tokens away from their snapshot address, leaving them unable to deposit on time. | Medium | `565e8699`: the bullet now says a contract holder "must not move its KAIRO away from the address that held it at the snapshot block" (the pre-snapshot notice stays step 0's), and the stale comment at `contract-holder.ts:11` is corrected. A new test in `contract-holder.test.ts` reads the PRD's step 4 and fails on the old text (run before the fix: 1 failed, 5 passed) and passes after (6 of 6). **Unreviewed:** fixed after the last round, and there is no round 5. Listed for Potato and Andrew. |
| M-2 (conditional): `/team`'s step 9 co-signer line (`Team.tsx:76-77`) says to verify only the deposit, so a tampered approve could be signed. | Low, as checked | In `--verify-tx` mode, `plan-step10` still prints the approve's spender, amount, data and `safeTxHash` and tells the signer to compare each hash with the wallet (`tools/migrate-checks/src/plan-step10.ts:372-383`), so a different approve shows a different hash. Logged; the `/team` wording could name both hashes. |
| L-1: in Created the holder text says the snapshot is taken, which the contract does not enforce (`/team` marks steps 1 and 2 manual). Fails safe. | Low | Logged. |
| L-2: Cancelled from Created, and Burned, keep the "do not move" wording. No value at risk. | Low | Logged. |
| L-3: the Created text points at the panel, which offers no calls in Created. | Low | Logged. |
| L-4: PRD step 7's commands omit `--ack-usdc-left`, which `/team` and PRD `:254` have; the flag test checks only that the option exists. | Low | Logged. |
| L-5: `/team`'s Created hint names `npm run rehearse:live`, which the flag test does not cover. | Low | Logged. |
| L-6: `/team` reads chain state once, on mount (`Team.tsx:138`); a tab left open shows a stale phase. The tools re-read the head. | Low | Logged. |
| L-7: `/team` does not show `pendingOwner`. | Low | Logged. |

Round 4: **0 High, 1 Medium (fixed, unreviewed), 7 Low, and the conditional M-2 rated Low.**

### Re-run from clean after `565e8699` (the page changed)

| Suite | Result |
|---|---|
| migrate-web unit (vitest, build and demo-guard tests included), after removing `dist/` and `test-results/` | 96 passed, 0 failed, 0 skipped, 19 files |
| migrate-web tsc | clean |
| npm run build | passed |
| Playwright run 1 | 21 passed, 0 skipped (screenshots to scratch through `MIGRATE_WEB_SHOTS_DIR`; `docs/migrate/ui/` untouched) |
| Playwright run 2 | 21 passed, 0 skipped (screenshots to scratch) |
| tools/migrate-checks unit, after `b5242528` | 317 passed, 0 failed, 0 skipped; tsc clean |

### Open items from here on

- `565e8699` (round 4's Medium fix) is unreviewed; Potato and Andrew check it in the PR review.
- Before any deposit: Q11 and O3 (Potato), O14 (M, Potato and Andrew), O4 (the KAIRO team, with a date; R9-05's fallback is M's if the date passes), O12 and R9-19's two Safe web-app tests (Potato).
- Still not proven: as section 5, except that the page's round-3 fix has now been reviewed.

Hand-off v3.1 for Potato, outside the repo: `outputs/argus/ARGUS_MIGRATE_HANDOFF_2026-11-19.md`. One doc-audit round (a fresh subagent given only the corrected sections, read access to the repo, the rulings and the Playwright logs) reported 7 errors. Each was checked at `ad91e3e1`. Three were real and fixed: the 36 contract holders cited to the R9-07 row, which says 419 holders with code; `plan-step10.ts:343` cited without naming `b5242528`; and a stale push-state line. The other four, wrong line numbers in `M1_8_REPORT.md:512`, `tools/migrate-checks/README.md:24` and `:164` and `migrate-web/README.md:29`, were the auditor's off-by-two: each cited line says what the hand-off claims. Its range note on `M1_8_REPORT.md:470-472` was the same off-by-two.
