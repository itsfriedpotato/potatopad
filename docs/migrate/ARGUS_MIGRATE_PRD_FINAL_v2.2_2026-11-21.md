# Argus Migrate: Product Requirements Document (FINAL v2.2)

**Date:** 2026-11-21 · **Owners:** M and Potato · **Reviewer:** Andrew · **Repo:** iRedFox/ArgusPad, `contracts-migrate/`, `tools/migrate-*` and `migrate-web/`; this version from branch `feat/argus-migrate-m18` (PR #158 pushed at `86d8a10c`; M1.11 and M1.12 local on top of it), off `arc-chain` `3e8d060c`
**First case:** KAIRO (Tolly, Arc) → a new Portal 9 launch
**Supersedes:** v2.1 and every earlier version. All kept for the record; v2.1 (sha256 `8fbae7a57c9d16274927ccfc4a6ad9348459007fd47cc06ad041395c983c8e83`) is unchanged, and this file began as a byte-for-byte copy of it. **The contract changes again in v2.2 (HH5):** `contracts-migrate/src/ArgusMigration.sol` was sha256 `fc2b0960da71989185d11daef56c4352d40860efb1487e9b02ed3bd1364edead` after M1.11 (runtime 16,762 bytes) and is `cfcc00430d3712317869fdcde96d9e39ebbbfddde24b9c58aa48b18e35d1320c` after M1.12 (runtime 13,144 bytes). **NOT READY FOR LAUNCH until Andrew's contract audit round on this head passes.** C2 is no longer open (HH5 supersedes HH4).

## v2.2 rulings (M, 2026-11-20): C2 and the C1 checkpoint
Built in the M1.12 session, recorded in `docs/migrate/M1_12_REPORT.md`. Recorded verbatim. HH5 supersedes HH4 (below, kept for the record).

| ID | Ruling | Effect |
|---|---|---|
| HH5 | HH5 (M, 2026-11-20): C2 is fixed with Andrew's recommended fix from Review 10, as written. Late claims are paid from new tokens reserved at launch, at the on-time rate less the 25% penalty. The reserve is sized from the sale checkpoint: L = the total KAIRO held through the sale and not deposited. With D the KAIRO deposited on time and C the new tokens the opening buy delivered to the migration, the on-time rate is C / (D + L), the same for every KAIRO held through the sale. The reserve covers every late quota in full, so late claims are never first come, first served. A late claimer is paid 75% of the on-time rate; the 25% penalty stays in the contract. The late claimer's KAIRO goes to 0x000000000000000000000000000000000000dEaD; there are no swaps in a late claim. At day 90 burnAll burns whatever is left: unclaimed reserve and held penalties. The dev buy is unchanged: all of the sale's USDC (less the fee, 0 for KAIRO) goes into the launch. This supersedes HH4. | Contract change (§2.3 R-5, R-7, R-8, R-9, R-12, R-14; §2.4): `addEligibilityRoot(root, checkpointBlock, lateTotal)` (a later root may not state a larger `lateTotal`, `LateTotalRises`); `depositNewToken` needs a root (`NoEligibilityRoot`), computes `rateWad = floor(C × 1e18 / (D + L))` from the latest root's `lateTotal` and requires the stated rate to equal it (`RateMismatch`), refuses D + L = 0 (`NothingToMigrate`), ring-fences `outstanding = floor(D × rate)` and `lateReserve = floor(L × rate)`; `lateDepositAndClaim(amount, snapshotBalance, proof, eligibility)` sends the credited KAIRO to dEaD, draws `floor(credited × rate)` from the reserve (a draw above it reverts, `LateReserveExhausted`), pays 75% and holds 25%. The swaps, `minUsdcOut`, `minNewOut`, `deadline`, `poolManager`, `newTokenPoolKey` and `MAX_INITIAL_SURPLUS_BPS` are removed. Tools: `checkpoint` writes `lateTotal`; `eligibility-root` carries and recomputes it; `plan-step10` plans the rate over D + L; `late-quote` prints the fixed payout. Page: the fixed amount ("You will receive <n> new tokens, 75% of the on-time rate"), no quote, no slippage. |
| HH6 | HH6 (M, 2026-11-20): the C1 checkpoint uses Andrew's rule. Each address's checkpoint amount is the lowest KAIRO it held between the start of the checkpoint window and the Safe's sale transaction (exclusive), plus what it deposited on time. The window starts at the block of the Safe's withdrawDeposits unless the operator states an earlier block. The contract mechanism from HH3 stays: addEligibilityRoot, append-only, and the contract enforces the minimum across roots, which is stronger than Review 10's single overwritten root; record this as a deliberate variant for Andrew to rule on. | Tools only (§3, §5 step 6a): `tools/migrate-snapshot checkpoint --sale-tx <hash> [--window-start N]` replays KAIRO Transfer logs from the window start up to the sale's first log and takes each wallet's lowest balance, plus the lower LP credit of the window start and immediately before the sale, plus the on-time deposit, capped at the snapshot amount and every earlier root. **Deliberate variant for Andrew to rule on (O18):** Review 10's recommended fix overwrote one root; the contract keeps HH3's append-only roots and enforces the minimum across all of them, so an upload can only lower a limit. |
| ACC (HH6) | Accepted by the owner (2026-11-20, from Review 10): holders who move KAIRO between their own wallets after the snapshot lose late-claim rights for what they moved; an untouched LP position can lose quota as its KAIRO amount moves with price. The page tells holders to keep KAIRO in the snapshot wallet until the sale. | §6 AR-15; the page's `KEEP_KAIRO_WARNING`. M1.12 adds one consequence of the same family to the record: the wallet and the LP minimums are taken separately, so an LP holder who removes liquidity into the same wallet inside the window also loses the removed amount's quota (`M1_12_REPORT.md` §7). |

## v2.1 rulings (M, 2026-11-20): Review 10
Built in the M1.11 session, recorded in `docs/migrate/M1_11_REPORT.md`. Recorded verbatim. HH2 supersedes HH1 (below, kept for the record) and Review 10's R10-01.

| ID | Ruling | Effect |
|---|---|---|
| HH2 | HH2 (M, 2026-11-20): The migration fee is configurable and the baseline is 0. KAIRO launches at 0. The configurable fee built earlier stays, so a future migration can set a fee without a code change. This supersedes Review 10's recommendation of a fixed constant (R10-01). Andrew's safety intent is kept: one shared module is the only source of the fee rules, and a stale plan cannot silently bring a fee back. | `tools/migrate-checks/src/fee.ts` is the only definition (`DEFAULT_FEE_BPS = 0`, `MAX_FEE_BPS = 500`, `feeOf`, `launchSpendOf`, `isFeeWaived`); `fee-consumers.test.ts` fails on a fee rate anywhere else in the tools, the page or the e2e kit. A plan's `feeBps` is 0 to 500; absent is 0. Every tool that spends or checks the Safe's USDC takes `--fee-bps <n>` typed by the signer and refuses `FEE_BPS_MISMATCH` (naming both) when it isn't the plan's; out of range is `FEE_BPS_OUT_OF_RANGE`; each prints `MIGRATION FEE: <n> bps (<pct>%)` first. At 0 there is no step 7, `feeWallet`/`feeTx` are refused (`FEE_FIELDS_AT_ZERO`), `--fee-expected`/`--step7` refuse `FEE_IS_ZERO`, and `USDC_NOT_FROM_SALE`/`DEV_BUY_SHORT` hold the launch to 100% of the sale's USDC within $1. The page says exactly "No migration fee is taken from the USDC the sale recovers." |
| HH3 | HH3 (M, 2026-11-20): C1 is fixed with Andrew's design: the Safe can upload additional snapshot roots (balance checkpoints); a holder's late-claim limit is the minimum of the original snapshot amount and every checkpoint amount, where a checkpoint amount is KAIRO held at the checkpoint block plus KAIRO already deposited into the migration contract at that block. The contract enforces the minimum, so an upload can only lower a limit. | Contract change (§2.3, R-7 and R-14 below): `addEligibilityRoot(root, checkpointBlock)`, owner-only, append-only, at most 8, from deployment until the claim window closes; `lateDepositAndClaim` takes one proof per root and holds the claim to `min(snapshot, every checkpoint) - (deposited + lateDeposited)`; no root, no late claim. Runbook step 6a: one checkpoint at the end of the sale's block, before `depositNewToken`. Tools: `migrate-snapshot checkpoint`, `migrate-checks eligibility-root`; `plan-step10` refuses step 9 without it. |
| HH4 (superseded by HH5) | HH4 (M, 2026-11-20): C2 (late claim pays 1-10% of the on-time rate) is OPEN. M leans toward option A (a reserve bought in the dev buy, on-time rate minus 25%, penalties and unclaimed reserve returned to on-time depositors at day 90) but has not decided between A and B (KAIRO team funds the reserve). Do not implement either. Keep the current late-claim payout path, penalty (2,500 bps) and swap route unchanged. Leave a clean seam and list in the report exactly which functions and tests C2 will touch. | Nothing in the payout path changed. The seam is listed in `M1_11_REPORT.md` §C2. **The migration is not ready for launch while C2 is open.** |
| DEAD | Dead address (owner ruling 2026-11-20, from Review 10 Accepted risk): the snapshot and every checkpoint skip balances and LP positions owned by 0x000000000000000000000000000000000000dEaD instead of stopping with DIRECT_POSITION; it gets no credit, its KAIRO in the pool's account counts as excluded, and the run neither stops nor reports it as unexplained. | `tools/migrate-snapshot`, both commands. |

**Review 10's other findings, as M1.11 settled them** (each fix and its test: `M1_11_REPORT.md`): R10-02 the figures re-measured at blocks 32,112,712 and 32,119,482 (late range at 0%: 1.09% to 9.52% of the on-time rate; supply to depositors at 0%: 80.75% to 91.29%); R10-11 O16 is closed by GG6; R10-13 **the hand-off's §5 (`outputs/argus/ARGUS_MIGRATE_HANDOFF_2026-11-20.md`) is the runbook of record**, and §5 below is aligned with it; R10-29 AA2's "the sell floor's 5% limit stays" is superseded (below); R10-31 the "Paper market cap" column is FDV.

## v2.1 rulings (M, 2026-11-19): HH1, superseded by HH2
Built in the first M1.11 run, not pushed. **Superseded by HH2 (2026-11-20):** absent `feeBps` is now 0, not refused; `--announced-fee-bps`/`FEE_CHANGED`/`FEE_NOT_ANNOUNCED` became `--fee-bps`/`FEE_BPS_MISMATCH`/`FEE_BPS_REQUIRED`; `FEE_NOT_STATED`/`FEE_ABOVE_CAP`/`FEE_INVALID` became `FEE_BPS_OUT_OF_RANGE`; `FEE_WAIVED_BUT_STATED` became `FEE_FIELDS_AT_ZERO`; `FEE_WAIVED` became `FEE_IS_ZERO`; O17 is closed (KAIRO's fee is 0).

| ID | Ruling | Effect |
|---|---|---|
| HH1 (superseded by HH2) | **The migration fee is configurable per migration.** The contract has no fee and does not change: the fee is the Safe's own USDC transfer at runbook step 7. Each migration's plan file carries a required field `feeBps`: an integer from 0 to 500 (5%, the cap). There is no default; a missing or out-of-range value is refused. **0 means the fee is waived:** there is no step 7, no fee wallet and no fee transfer, and all of the sale's proceeds go into the launch. The Safe signers decide `feeBps`: Potato and the Argus team. It is set before `openDeposits`, printed for every signer at step 3, announced to holders, shown on the page, and treated as locked from then on. KAIRO's fee is undecided: an open item for the Argus team, due before deposits open (O17). *[History: O17 is closed by HH2, KAIRO's fee is 0; see §7.]* | Tools, page and docs. Every fixed 2.5% below is now the plan's `feeBps`; where an example is needed, 2.5% (250 bps) is used and says so. §1, §4, §5 steps 3, 4, 7, 8 and 9, §7 O3 and O17, §9. |

*(History, superseded by HH2: not the current behaviour.)* **HH1 as built (M1.11):** every tool that takes a plan reads `feeBps` through one shared module (`tools/migrate-checks/src/fee.ts`: `MAX_FEE_BPS = 500`, `feeOf(proceeds, feeBps)` rounding down, and the plan's fee terms). A plan is refused `FEE_NOT_STATED` without `feeBps`, `FEE_ABOVE_CAP` above 500 and `FEE_INVALID` if it is negative or not a whole JSON number. With `feeBps` above 0, `feeWallet` is required (as before); with `feeBps` 0, a plan that states `feeWallet` or `feeTx` at all is refused `FEE_WAIVED_BUT_STATED`, so a waived fee can't be mixed up with a paid one. With the fee waived, step 7's two modes refuse `FEE_WAIVED`, and every step 8 and 9 tool refuses any USDC Transfer out of the Safe from the sale's transaction until the launch (`FEE_WAIVED_USDC_OUT`). Tools without a plan file (`g2-recovery`, `rehearse:live`) take a required `--fee-bps`. Every signing tool prints the fee on its own line. Because a paid fee's line names its wallet, a plan with `feeBps` above 0 needs `feeWallet` (O3) from step 3 on.

*(History, superseded by HH2: not the current behaviour.)* **After M1.11's audits:** every signing tool after step 3 takes `--announced-fee-bps`, the figure holders were told, and refuses a plan whose `feeBps` differs (`FEE_CHANGED`), so the fee is held to the announcement, not only to the plan file. With the fee waived the launch must spend every raw unit the sale paid, with no dust and no flag; a USDC transfer out of the Safe the signers know about is stated exactly (`--ack-usdc-out <tx>:<raw>`) only once the Safe holds the whole sale again. The page stamps `VITE_FEE_BPS` into its `index.html`, and `npm run check:fee -- --plan ../tools/migrate-checks/plan.json --announced-fee-bps <the announced bps>` (in `migrate-web`) refuses a build whose fee is not the plan's, or a plan whose fee is not the announced one.

## v2.0 rulings (M, 2026-11-18): Review 9
Andrew's Review 9 of PR #158 at `b107da57`, with the 2026-11-17 hand-off, found no Critical and no High. `ArgusMigration.sol` is byte-identical to round 8's and showed no defect; every finding is in the operator tools, the snapshot tool, the tests, the runbook, the page and the docs. **M's ruling (2026-11-18): take every Review 9 recommendation and fix it exactly as written. Andrew is assumed correct.** The three items Review 9 records as "owner decision 2026-11-18" (R9-02, R9-04, R9-05) stand as M's rulings. Built in the M1.10 session, recorded in `docs/migrate/M1_10_REPORT.md`. The contract is unchanged.

| ID | Ruling | Effect |
|---|---|---|
| R9-02 | **Accepted risk (owner decision 2026-11-18), no change.** A stranger's direct mint on the KAIRO pool can stop the snapshot tool (`scanPool` classes the pool's Mint logs by owner alone). It fails loudly before anything is signed. If it occurs, change the tool to also require `sender` to be the position manager, and re-run at the same block; never fall back to an earlier block. | §6 AR-14. No code change. |
| R9-03 | **A `build-launch` command** in `tools/migrate-checks` exports the rehearsal's salt mining and `launchParams` as `launch.json`, in the Safe transaction-builder format `check-launch` accepts, reusing `tools/mine-hook-salt` with the hook factory `0x8033Bba586BE79603cF20AF094ae4b7F21A14aBF` and the Portal's `hookInitCodeHash(Safe, partsSalt, USDC, 100, 100)`. The salts depend only on the launcher (the Safe), name, symbol, quote and taxes, so the runbook mines them and dry-runs the launch on a fork before the sale, at the first post-window nonce. `check-launch --tx` must pass on its output. | Tools. §5 step 8. |
| R9-04 | **Owner decision 2026-11-18: remove the 5% below-reference check from the day-14 sale** (`checkAgainstReference`, `MAX_BELOW_REFERENCE_BPS`, `RECENT_REFERENCE_BLOCKS`, `--ack-below-reference-bps`, `--recent-reference-blocks`, and the snapshot-block and hour-earlier pool reads that feed them). Keep the 1% `minOut` from the current pool, `SALE_BELOW_DEPOSITS` and every other refusal. | Tools. §5 steps 5-6, §6 AR-4. |
| R9-05 | **Owner decision 2026-11-18: step 7 no longer needs O4.** `check-launch --fee-expected` and `--step7` accept a plan without `name`, `symbol` and `payoutWallet`; `feeWallet` (O3) stays required. Every step-8 mode (`build-launch`, `check-launch --tx`) still requires the full plan and repeats the `feeWallet != payoutWallet` check. O3 is settled before the sale; step 8 is dry-run end to end on a fork with a placeholder name, ticker and payout wallet before deposits open; the KAIRO team gets a date for name, ticker and payout wallet; if the date passes, the owner decides whether to keep waiting or launch under KAIRO's current name and ticker with a payout wallet the KAIRO team names (the tools refuse the Safe as payout wallet, Z1). In Withdrawn, `depositNewToken` has no deadline and the 90-day clock starts only when it runs, so the USDC waits in the Safe; say publicly that the launch is pending the new token's details. | Tools and docs. §5 steps 7-8, §7 O4. |
| R9-07 | **`classify-holders` reports excluded or absent review rows instead of throwing, and writes its output first.** Run it at a recent block and show it exits 0. | Tools. |
| R9-08 | **The deploy script pins 1,209,600 / 7,776,000 / 2,592,000 / 2,500 on chain 5042**, with tests. | `contracts-migrate/script` and tests. |
| R9-09 | **The sale batch and the launch carry `safeTxGas` of about 1.2x the gas measured on the fork, under Arc's 16,777,216 cap.** An `ExecutionFailure` receipt means the nonce is used: re-sign. Every `safeTxHash` proof updated. | Tools. §5 steps 5-6 and 8, §6 AR-4. |
| R9-10 | **`check-launch --approve`** requires `USDC.approve(Portal, exactly the spend)`, with the usual field, nonce and simulation checks, and prints its `safeTxHash`; `--tx` mode refuses any allowance other than the spend. | Tools. §5 step 8. |
| R9-11 | **The page calls `staleHeadProblem` before quoting a late claim and before sending one,** with the 60 s limit. When it fails it shows "data is N seconds old, refresh" instead of a quote. | Page. |
| R9-12 | **The page reads named `VITE_*` keys only.** The RPC endpoint is public in the built page and must be an origin-restricted, read-only key. | Page and docs. |
| R9-13 | **The page shows "as little as X, Y% below this quote" for the combined late-claim floor,** and caps slippage near 300 bps or requires a confirmation above it. | Page. |
| R9-14 | **The page shows the new token's full address next to its symbol, and flags, rather than strips, any symbol with format, separator, tag or filler characters, or one that matches the old symbol or a quote symbol after normalisation. `check-launch` refuses the same.** | Page and tools. |
| R9-15 | **The page's build tools are pinned to versions at least 7 days old,** or an age check is re-run before `npm run build` and documented. | Page. |
| R9-16 | **Contract holders are told before the snapshot to move KAIRO to a key-held address,** and the page gets a read-only panel with the leaf, the proof and the exact approve and deposit calldata for Safe or ERC-4337 holders. | Docs and page. |
| R9-17 | **The Safe's own 30 USDC is moved out before step 5,** and the balance is re-read before each run. | Docs. §5. |
| R9-18 | **Smaller tool and page defects, each fixed:** `sell-floor`'s Withdrawn fallback prints its `safeTxHash` and gets `--verify-tx` and a simulation; a signed launch's deadline is at most 3,600 s; a head counts as fresh only within 60 s; `g2-recovery` and `classify-holders` exit non-zero without `ARC_RPC_URL`; the snapshot's exit codes are documented as they are; the stale figures corrected (§5 step 4's carry-over, `plan-step10`'s supply share, `g2-recovery`'s cap column); the build-time texts dated or a rebuild documented; the page re-reads the account before a send; the page batches its reads through Multicall3, reads immutables once and backs off on 429; `/team`'s time-aware day-44 text and `--ack-usdc-left`; holders told a late claim pays 3/4 of doing the same two swaps by hand. | Tools, page and docs. |
| R9-19 | **What `rehearse:live` does not prove, closed where tools can:** simulations send with gas 16,777,216 and assert it; `rehearse:live` uses `build-launch` and runs `classify-holders`. **Docs: before day 0, the real owners execute one harmless Safe transaction and import one harmless operation-1 MultiSend through the chosen route.** It still never uses real EIP-712 signatures or Safe's web app. | Tools and docs. §5, §7 O12. |
| R9-20 | **Day 44 is a race, not a stop.** `withdrawDeposits` has no upper time bound; after day 44 it works until someone calls `cancelStale`. Treat day 44 as the deadline. | PRD (§1, §5 steps 5-6), the hand-off and the page. |
| R9-21 | **Circle's USDC blocklist is an accepted risk.** If the migration is blocklisted, every late claim reverts; claim, refund and `burnAll` still work. If the Safe is blocklisted between the sale and `depositNewToken`, the migration stays in Withdrawn. | §6 AR-13. |
| R9-22 | **The snapshot summary prints EIP-7702 delegated EOAs separately from contracts.** At block 31,760,497, 297 EIP-7702 EOAs hold 165,426,822.12 KAIRO and can use the page normally. | Snapshot tool. |
| R9-23 | **Positions are valued by `collect` with recipient `0x0000000000000000000000000000000000000000`, and an unvaluable position is non-fatal,** in the snapshot and `open-check`. | Snapshot tool and tools. |
| R9-24 | **O13 credits V3 LPs only: disclosed.** The prediction-market AMM `0xE0d05c1FF11f663e36E2D1bffE62B73879FebFA7` (167,151.96 KAIRO) and five fixed-product market makers (about 2,066) are excluded with no credit to their LPs. | §3, §5 step 4, the hand-off and the page's warnings. |
| R9-25 | **The snapshot batches its reads through Multicall3.** | Snapshot tool. |
| R9-26 | **`plan-step10` uses the shared `startFork`** (not plain `anvil` on the PATH) and gets `--verify-tx` for the deposit. | Tools. §5 step 9. |
| R9-27 | **Page wording:** `AlreadyUnlocked` says retrying never works for a holder contract that calls from inside an unlock; `/team` shows the Safe's owners; the demo guard covers `demo/` and `e2e/` as well as `src/demo/`. | Page. |
| R9-28 | **Hand-off and docs text:** step 0 names the launch commit; the two snapshot runs go into two folders and their roots are compared; §5 step 8 no longer says "while `ARC_PORTAL` is unset"; the tools README no longer says step 8 may be batched with the approval. | Docs. |
| R9-29 | **Where depositors' USDC goes besides the 2.5% fee (v2.1, HH1: the plan's fee, which may be waived), disclosed:** the dev buy's 1% buy tax ($135 to $310), the seed (0.01 USDC, burned) and the launch fee (0 today). With `alloc` `[10000, 0, 0, 0]` the creator lane of every future tax goes to the KAIRO team's payout wallet for as long as the token trades. | §5 step 4, the hand-off and the page's warnings. |
| R9-30 | **Publish the migration address and the page's build hash on the Argus site and X.** Who holds each of the three owner keys (`0x7d613c6316eDe9d257f3BF512777Cb4Ea4A6beE4`, `0x80e550d91e6b018C8618ac8bF16480859fC25C02`, `0x9d8E7171CEA1B2619859c526B01085FA45B444a7`) is recorded nowhere, and the page host is the holders' only interface. | Docs. §5 step 4. |
| R9-31 | **The demo guard folds case whenever the file system ignores case,** or always compares lower-cased, and its test never skips. | Page. |
| R9-32 | **Unit tests run each refusal of `migration-checks.ts` against a deliberately wrong deployment on a fake chain over the real artifact, with matching page tests for `verifyMigration`.** Mutation pass before and after, with killed and surviving counts and each equivalent mutant named. | Tests only. |
| R9-33 | **The swap math and the late-claim quote get tests with independent anchors** (Uniswap's MIN and MAX sqrt ratios, 1.0001^(t/2) at every tick bit, the hook's tax worked by hand, the v4-core storage layout written by the test, the rehearsal's measured 886,127,214.57 new tokens for a 19,894.138495 USDC dev buy). Mutation pass before and after. | Tests only. |
| R9-34 | **`prove:late-quote` passes `--rehearsal`** in both runs (its output is already NOT FOR SENDING), so it can pass at the PR head. | Tools. |
| R9-35 | **Unit tests for every refusal and signed value Review 9 lists as unpinned** (fee denominator, step-9 constants, pool key, price limit, zero gas and refund fields, gasPrice 1, modules, checksums, the 1 bp batch, the fee moving USDC twice, ExecutionFailure before success, dev-lock fields, snipe origins, the undecodable MultiSend, a sale paying 0, `open-check`'s supply and position checks, the page's phase enum, chain and receipt checks, the snapshot's retry, range, duplicate and credit rules). | Tests only. |
| G1-5 | **Round 8: §2.4's invariant list was stale.** Rewritten in full. | §2.4. |
| G2-5, G2-10 | **Round 8: `sell-floor` and the launch deadline.** Covered by R9-18. | Tools. |
| G2-9 | **Round 8: the checksum case in `exclusions.kairo.txt`** is written in its EIP-55 form. | Snapshot tool. |

**Recorded here as a ruling (round M1.9 page audit, round 3 Info):** `burnAll` on the page, built in M1.9, is M's ruling; §9.3 now says so.

**M1.10 implementation notes (2026-11-18; built to the table above; each is in `docs/migrate/M1_10_REPORT.md` with its commit):**
- **R9-03, deviations.** `launch.json` is a flat Safe transaction (`to`, `data`, `nonce`, `safeTxGas`), because the transaction-builder format can't carry `safeTxGas` (R9-09); `--builder-json` also writes the builder form, and `check-launch --tx` then takes `--safe-tx-gas`. The hook salt is mined in TypeScript with `tools/mine-hook-salt`'s search (`build-launch-lib.ts`), because that tool can't build in this checkout; `--cross-check-miner` runs the real one, and `check-launch` holds the salts to the CREATE2 address and flags either way. Build mode needs a Withdrawn migration, so the pre-deposit dry run of step 8 is a fork run (`rehearse:live` or `arc-rig`).
- **R9-05 fallback, implemented.** `--ack-old-symbol` (build-launch and check-launch) waives LOOKS_LIKE_OLD only, and only when the plan's name and symbol are byte for byte the old token's live `name()` and `symbol()`; anything else is `OLD_SYMBOL_ACK_MISMATCH`.
- **R9-14, as built after the code audits.** The comparison form is NFKD with marks dropped, other-script and ASCII lookalikes folded (`0 1 l | ! 5 $ 2 8`, Cyrillic and Greek capitals), punctuation dropped. Any character outside ASCII is flagged (NON_ASCII), as is a combining mark. A quote of 4 or more letters with at most 2 characters around it reads as that quote. Not flagged, by choice: a 3-letter quote with an affix, and the old symbol with an affix (`KAIRO2`, `WKAIRO`), because a successor ticker may carry the old name; that is open for M.
- **R9-16, timing.** The page exists only once the snapshot block is fixed (step 3), so the "move it before the snapshot" notice is published **before step 2**, with the announcement of the snapshot block; from step 3 on the page says the opposite: do not move KAIRO away from the address that held it at the snapshot block. The page's contract-holder panel offers calls only while deposits are open and never under the owner-only verdict.
- **R9-23, scope of "non-fatal".** An unvaluable position is credited 0, listed and warned about. Its KAIRO stays in the pool's account, so above 10^12 raw the snapshot still stops with POOL_UNEXPLAINED unless stated with `--ack-pool-unexplained-raw`, which leaves that LP's KAIRO uncredited.
- **R9-25, batch answers.** JSON-RPC batch answers are refused unless their ids are exactly the request's, each once (viem hands them out by position); a whole-batch error object goes back to viem so a rate limit is still waited out.

## v1.9 rulings (M, 2026-11-15)
Built in the M1.8 session, recorded in `docs/migrate/M1_8_REPORT.md`.

| ID | Ruling | Effect |
|---|---|---|
| DD1 | **C5 stays as accepted on 2026-11-08. No contract change.** The previous session's local commit `8a0735d5`, which added a dividend-share check to `contracts-migrate/src`, is not taken. | `ArgusMigration.sol` unchanged. `check-launch`'s `DIVIDENDS_LANE_NOT_ZERO` and `plan-step10`'s `TERMS_NOT_RUNBOOK` stay the guard. |
| DD2 | **Pin Arc's Portal `0x4B3E00D773BF865804acDb956aFB5993285d50EB` and the owner Safe `0xf5A088fd51f93f798AD3f11e13B737DeD990eeEB` in the deploy script and the tools.** On chain 5042, refuse unless `MIGRATE_OWNER_SAFE` equals the pinned Safe and the live line reports the same Safe. Skip anything `arc-chain` already has. | Deploy script and tools change. Supplies O6 and O10 (§7). |
| DD3 | **No tool prints, builds or passes a Safe transaction unless the plan file states the owner Safe's enabled modules exactly.** | Every Safe-transaction tool refuses `MODULES_NOT_STATED` unless the plan file's required `allowedModules` equals the Safe's live module set, order-insensitive; `[]` requires zero modules. No flag skips it. |
| DD4 | **A full fork rehearsal of the KAIRO migration on the live line and the real admin Safe,** as a re-runnable script, with re-measured numbers. | `tools/migrate-checks/scripts/rehearse-live.ts`, `npm run rehearse:live`. O8 (§7). |
| DD5 | **Holder and team page v1 in `migrate-web/`,** a reference implementation for Potato to port into his `arguspad` repo. | §9 below. O7 (§7). |

**v1.8's changes from v1.7 (kept as recorded):**
- §5 step 3: **the Safe calls `openDeposits`** (it is `onlyOwner`); v1.7 named Potato. Each signer runs `open-check` first, and **Q11 is a gate** (O14). (Round 8 T14)
- §5 carries the M1.6 report's §8 operator text for steps 5 to 8, plus step 9 with `plan-step10`'s two `safeTxHash`es. (Q6, Q5)
- §6 AR-4 corrected: the 5% limit before the read, the 1% floor after it, and the replay window. (Q6) *(R10-29: the 5% limit is superseded; the 1% floor is the only one.)*
- Q2 (no override for a sale below the deposits) and Q4 (an hour at most) in §5 steps 5 to 9.
- §2.1 and §5: durations are in seconds; `cancelStale` opens to anyone on day 44 (v1.0's C5, unchanged). (Round 8 T18)
- §3: the snapshot's reconciliation and the other-LP decision. (Round 8 T15)
- §7: O13 (other LPs, include or exclude, for the owner), O14 (the Q11 gate), O15 (the next review round).

## v1.8 rulings (M, 2026-11-04, on the M1.6 report's §9; built 2026-11-08)
Source: the hand-off pack of 2026-11-04, `05_M_RULINGS.md`, its "Argus Migrate" table, restated in `04_ARGUS_MIGRATE.md` §10 "Decided, not yet built (M1.7)". Built in the round 8 session, recorded in `docs/migrate/R8_FIXES.md`.

| ID | Ruling | Effect |
|---|---|---|
| Q2 (R6-L-1) | **`check-launch` and `plan-step10` refuse a sale below what depositors recorded, with no override,** as `bundle-sell --verify-tx` already does. | Tool change: `SALE_BELOW_DEPOSITS`. `--ack-sale-below-withdrawn` can still state a stranger's KAIRO left unsold beyond the deposits, and never any of the deposits. |
| Q3 | **Keep the 1 bp dust cap** on `--ack-batch-sells-less`. | No change. |
| Q4 | **Cap the sale batch's deadline at 1 hour** (it was a day). | `bundle-sell` and `sell-floor`: 15 minutes after the read block by default, 3,600 s at most. |
| Q5 | **`plan-step10` gets `execThroughSafe` and a `safeTxHash` check,** like the other signing tools. | Step 9's two Safe transactions are simulated through the Safe's own `execTransaction`, and the planner prints each one's `safeTxHash` from the Safe. |
| Q6 | **Fold the M1.6 report's §8 runbook text into the PRD, and correct AR-4** (the replay window and the 5% limit). | §5 and §6 below. |
| O3 | The fee wallet address is supplied at run time, in the operator plan file. | Unchanged (BB2). |
| R7-L-1 | Not ruled for a fix. | Logged Low for the next review round (O15). |

## v1.8 corrections (round 8, 2026-11-08)
Round 8 is the internal review of the 2026-11-04 hand-off pack (`docs/portal9/audit/round8/ROUND8_FINDINGS.md`). Its Migrate items, as handled:

| ID | Finding | Effect |
|---|---|---|
| C5 | The launch's dividend share isn't checked on chain. | **Accepted by the owner, 2026-11-08.** `check-launch`'s `DIVIDENDS_LANE_NOT_ZERO` stays the guard. No contract change. (Unrelated to v1.0's ruling C5, which is `cancelStale`.) |
| T13 | The proof tools left a read-only relay to the paid node running. | Tools only. |
| T14 | `openDeposits` is irreversible and unchecked, and §5 step 3 named Potato as its caller. | §5 step 3 corrected: **only the Safe can call it** (`onlyOwner`). New pre-signing tool `open-check`. Q11 is a gate (O14). |
| T15 | The snapshot's supply check missed dropped or repeated logs; `sell-floor` signed a sale with no deadline; about 17.3M KAIRO in other LPs' ranges of the pool was outside the snapshot; viem was pinned a day after its release. | §3; §5 step 6; O13. viem 2.57.13. |
| T18 | The deploy test assumed `ARC_PORTAL` unset; durations are in seconds; `cancelStale` opens to anyone on day 44. | §2.1 and §5 say seconds. `cancelStale` is v1.0's ruling C5, unchanged: §5 steps 5-6 say when it opens. No contract change. |

## v1.7 rulings (M, 2026-11-03, after M1.5; report `docs/migrate/M1_5_REPORT.md`)
| ID | Ruling | Effect |
|---|---|---|
| BB1 | **Remove `--ack-wider-floor-bps`.** W3's 1% margin stays. If a stranger keeps reverting the sale by selling first, the answer is private signing and re-signing. Griefing costs only time; a wider floor costs depositors money. | Tool change. `cancelStale` remains the last-resort backstop. |
| BB2 | **Check the 2.5% fee's destination** (v2.1, HH1: the fee is the plan's `feeBps`, and there is no transfer to check when it is 0). The fee transfer (runbook step 7) must go to the fee wallet named in the operator plan file, for exactly 2.5% of the measured sale proceeds. The address itself is supplied at run time (O3). | Tool change. The plan file gains a required fee-wallet field. |
| BB3 | **Round 4's fixes get a narrow fifth audit round** (`bundle-sell --verify-tx`, `PENDING_OWNER`, the replay window), plus BB1 and BB2. | Gate before push. |
| BB4 | **Signing route.** Safe's contracts work on Arc unmodified (Arc docs). Whether Safe's web app supports chain 5042 is unverified. The signers use whatever route the Portal 9 admin Safe already uses on Arc, and O8's rehearsal must prove the builder JSON imports into it. | Open item O12 for Potato. |

## v1.6 rulings (M, 2026-11-03, after M1.4; report `docs/migrate/M1_4_REPORT.md`)
| ID | Ruling | Effect |
|---|---|---|
| AA1 | **Potato supplies Portal 9's Arc Portal address** (`ARC_PORTAL`), alongside the Portal 9 admin Safe address (O6). | Launch gate. Until it is set, every tool prints the unpinned-Portal warning, and the deploy script refuses Arc. |
| AA2 | ~~**The sell floor's 5% limit stays.**~~ **Superseded (R10-29):** the floor is 1% (`MAX_FLOOR_BPS` 100 bps, tighten-only `--floor-bps`, in both `bundle-sell` and `sell-floor`); the 5% figure is history. Runbook steps 5 and 6 become **one bundled Safe transaction**: `withdrawDeposits(safe)`, the approval and the sale, together. | New tool `bundle-sell` builds and simulates that batch. It shrinks the window for anyone to sell ahead of the Safe's read. |
| AA3 | **A pre-sign check for the Portal 9 launch (runbook step 8)** is required before launch, with its own two audit rounds. The launch is the largest transaction in the flow and can't be repeated. | New tool `check-launch` (§5 step 8). |
| AA4 | **Late-claim payout is a range, not one number.** Measured in M1.4 at block 29,311,021: about **3.5-3.9%** of the on-time rate at 10% turnout, **0.8%** at 50%, and **0.4%** at 100%. This supersedes Z3's single 0.41%. | The announcement gives the range, re-measured at launch. |

## v1.5 rulings (2026-11-02, after M1.3; report `docs/migrate/M1_3_REPORT.md`)
| ID | Ruling | Effect |
|---|---|---|
| Z1 | **Y7 corrected.** The Portal 9 admin Safe is the **launcher** of the new token. Because a contract launcher names a payout wallet, Portal 9 makes that payout wallet (the KAIRO team's) the **creator of record** (`src/ArgusV6Portal.sol:194` at pin `da459cd1`). Y7's "and so the creator of record" was wrong. | Text only. Ownership of the migration contract is unchanged: the Portal 9 admin Safe only. |
| Z2 | **Own-launch check.** R-5 can't tell the Safe's own launch from a stranger's look-alike USDC-quoted Portal 9 launch (M1.3 L-1), and `depositNewToken` can't be undone. | **Tool requirement, no contract change:** the step-10 planner takes the Safe's launch transaction hash. It refuses unless that transaction was executed by the owner Safe, called the pinned Portal, succeeded, and emitted the launch event for exactly `newToken`, and unless the token in the planned call equals that one. |
| Z3 | **Late-claim payout, measured.** On the M1.3 fork, a late claim paid about **0.41%** of the on-time rate per KAIRO, not the "roughly 1%" estimated in v1.4. | The announcement uses the measured figure, re-measured at launch. |
| Z4 | **The operator tools get two independent audit rounds** (`late-quote`, `plan-step10`; `sell-floor` re-checked) before launch, because a Safe signs what they print. | Gate before launch day. Does not block review of the contract. |

**Portal 9 reference:** the current line, spec v2.32. Not v2.28, which earlier versions of this PRD cited by mistake.

---

## v1.4 rulings (Andrew's non-negotiables, relayed by M 2026-11-02, plus M's rulings the same day)
| ID | Ruling | Effect |
|---|---|---|
| Y1 | **The owner can cancel at any time before withdrawing, including during the 14-day deposit window.** | Already true in the code (R-4). It is now explicit. |
| Y2 | **A 2.5% fee** on USDC sale proceeds, sent to a separate fee wallet. | Unchanged (D3). **Superseded by v2.1, HH1:** the fee is each migration's plan `feeBps`, 0 to 5%, and 0 waives it. |
| Y3 | **The whole buy is one dev buy.** The Safe sells all the deposited KAIRO, takes the fee, and puts all the remaining USDC into the Portal 9 opening (dev) buy at launch. | Portal 9 already allows an uncapped dev buy (ruling J10, 2026-10-17; commit `c3981e95`, AF-100). The bonded flag is unchanged and is never set by the dev buy. **No Portal 9 change.** |
| Y4 | **There is no leftover USDC.** | The second-0 buy-in, O1 and runbook steps 9 and 9b are removed. |
| Y5 | **R-5's surplus bound is 20%** (fixes v1.3, where R-5's text still said 50% while W1 said 20%). | Text fix. The code already uses `MAX_INITIAL_SURPLUS_BPS = 2,000`. |
| Y6 | **Late deposits are swapped inside the contract, in one transaction:** the late claimer's old KAIRO → USDC on the source pool → the new token on its Portal 9 pool. The claimer receives **75%**. The **25% penalty stays in the contract and is burned at day 90** with everything else. Nothing goes to on-time depositors, and nobody can withdraw it. | **Contract change** (R-7). Replaces the late reserve: `topUp`, `lateReserve` and `LateReserveExhausted` are removed. Late claims no longer dilute depositors. |
| Y7 | **The owner is the Portal 9 admin Safe (Argus's), and only that Safe.** | The deploy script requires the owner to be that address (R-13). It is also the launcher of the new token. The creator of record is the payout wallet (Z1). |

**Superseded by v1.4:**
- V2 / AR-8: late-claim arbitrage is gone, because late claims now pay market value minus 25%.
- W8 / O1 / AR-3: there is no second-0 buy-in.
- X1 / step 9b: the dev buy goes straight to the Safe.
- C4's "late claims are paid only from the surplus": there is no surplus to draw from.

**Still in force:** V3-V7, W1-W7, W9, X2, X3, C1-C3, C5-C9, D1-D7.

---

## 1. Summary
1. The Portal 9 admin Safe builds the snapshot and deploys `ArgusMigration` with itself as owner.
2. The Safe calls `openDeposits(root, snapshotBlock, uri)`, which starts the 14-day clock.
3. Holders deposit up to their snapshot balance. Deposits are final; only a cancel refunds them.
4. At day 14 the Safe either:
   - withdraws every deposited KAIRO, or
   - cancels (it can cancel at any time before withdrawing), and depositors pull refunds.
   If it has done neither by day 44 (`depositEnd + cancelGrace`), anyone can cancel (C5). **(v2.0, R9-20) Day 44 is the deadline, and it is a race, not a stop:** `withdrawDeposits` has no upper time bound, so after day 44 it still works until someone calls `cancelStale()`.
5. The Safe, in order:
   - sells all the withdrawn KAIRO in one transaction against a curve floor;
   - sends the plan's fee (`feeBps`, 0 to 5%, set before `openDeposits`; HH1) to the fee wallet, unless `feeBps` is 0, when there is no fee transfer;
   - launches on Portal 9 with **all** remaining USDC as one dev buy, delivered to the Safe (all of the sale's proceeds when the fee is waived);
   - **(v2.2, HH6)** uploads the balance checkpoint built at its sale (each holder's lowest KAIRO from the window start up to the sale, plus its deposit), with **(HH5)** `lateTotal` L, the KAIRO held through the sale and not deposited;
   - deposits every new token it received into the contract. **(v2.2, HH5)** The contract fixes the rate at `C / (D + L)`, the same for every KAIRO held through the sale, and reserves `D × rate` for depositors and `L × rate` for late claims.
6. Depositors claim `deposited × rate`.
7. **(v2.2, HH5)** Snapshot holders who missed the window late-claim in one transaction, up to their checkpoint limit: their KAIRO goes to `0x…dEaD`, and they are paid 75% of the on-time rate from the reserve; 25% stays in the contract. No swaps. The reserve covers every late quota in full, so late claims are never first come, first served.
8. 90 days after claims open, anyone calls `burnAll()`. Everything left in the contract goes to `0x…dEaD`: unclaimed entitlements, the unclaimed reserve, the penalties and the dust.

## 2. Contract: `ArgusMigration`
**Build settings:** solc 0.8.26, EVM cancun, optimizer 200 runs, OpenZeppelin v5.6.1, forge-std v1.16.2. No proxies, no `delegatecall`, no `selfdestruct`.

### 2.1 Constructor (all immutable)
- `oldToken`, `initialOwner`
- `depositDuration`, `claimDuration`, `latePenaltyBps` (≤ 5,000; KAIRO: 2,500), `cancelGrace`. **The three durations are in seconds** (v1.8, T18), as is every `MIGRATE_*_DURATION` and `MIGRATE_CANCEL_GRACE` the deploy script reads: KAIRO's are 1,209,600 (14 days), 7,776,000 (90 days) and 2,592,000 (30 days).
- **v1.4 additions:**
  - `quoteToken`: USDC on Arc, `0x3600000000000000000000000000000000000000`;
  - `sourcePool`: the old token's USDC pool, a Uniswap V3 pool (KAIRO: `0xe59c7FaDA87C866cfFC9261c4E7Cb19848f0F3Db`);
  - `portal`: the Portal 9 Portal, from which the new token's pool is read in R-5.
  - The constructor checks that `sourcePool`'s two tokens are exactly `oldToken` and `quoteToken`.
  - **(v2.2, HH5)** The constructor still checks that `portal.poolManager()` has code (`InvalidPortal`), but no longer stores it: with the swaps gone the migration needs no PoolManager. `sourcePool` stays: the constructor's pool check binds it, and the tools' sale checks read it.

The constructor stays chain-agnostic. The owner check, the duration bounds (V3) and the Safe-address check (R-13) live in the deploy script.

### 2.2 State machine
`Created → Open → (Withdrawn → Claiming → Burned) | Cancelled`. Unchanged.

### 2.3 Requirements
- **R-1 `openDeposits(root, snapshotBlock, uri)`:** `onlyOwner`, `Created → Open`, once. **R-2 `deposit`, R-3 `withdrawDeposits`.** Unchanged from v1.3.
- **R-4 `cancel()`:** `onlyOwner`, in `Created` or `Open`, **at any time, including before `depositEnd`** (Y1). `cancelStale()` and `refund()` are unchanged: `cancelStale()` is open to anyone, in `Open`, once `depositEnd + cancelGrace` has passed (v1.0's C5). No cancel after withdraw.
- **R-5 `depositNewToken(address newToken, uint256 amount, uint256 rateWad)`:** `onlyOwner`, `Withdrawn → Claiming`.
  - `newToken` must be nonzero and not `oldToken` or `quoteToken`.
  - **v1.4:** `newToken` must be a Portal 9 launch quoted in `quoteToken`: the contract reads the launch record from `portal`, rebuilds the v4 pool key and requires it to hash to the recorded pool id. **(v2.2, HH5)** The key is no longer stored.
  - **(v2.2, HH5)** At least one eligibility root exists (`NoEligibilityRoot`); L = the latest root's `lateTotal`, D = `totalDeposited`; D + L > 0 (`NothingToMigrate`).
  - Credits the balance delta C. **(v2.2, HH5)** `rate = floor(C × 1e18 / (D + L))`, > 0 (`ZeroRate`); the stated `rateWad` must equal it (`RateMismatch(stated, computed)`): it is not an input, it makes the signed transaction state the rate.
  - Sets `outstanding = floor(D × rate / 1e18)` (on-time claims draw only this), `lateTotal = L`, `lateReserveInitial = lateReserve = floor(L × rate / 1e18)` (late claims draw only this), `claimStart = now` and `burnAt = now + claimDuration`.
  - **(v2.2, HH5)** `InsufficientCoverage`, `ExcessiveSurplus` and `MAX_INITIAL_SURPLUS_BPS` (Y5) are removed: with the rate computed on chain nothing can be under-covered, and the only unreserved surplus is rounding, `C − outstanding − lateReserve ≤ floor((D + L) / 1e18) + 2` base units, burned at day 90.
- **R-6 `claim()`:** unchanged.
- **R-7 `lateDepositAndClaim(uint256 amount, uint256 snapshotBalance, bytes32[] proof, EligibilityProof[] eligibility)` (v2.2, HH5; the HH3 limit unchanged):** `Claiming`, `now < burnAt`.
  1. **(v2.1, HH3, unchanged)** At least one eligibility root exists (`NoEligibilityRoot`). Verify the snapshot proof (same leaf as R-2), then one `(amount, proof)` per eligibility root in root order (`EligibilityProofCount`, `InvalidEligibilityProof(index)`). `limit = min(snapshotBalance, every checkpoint amount)`.
  2. Pull the old tokens and credit the balance delta. Require `deposited + lateDeposited + credited ≤ limit` (`ExceedsEligibleBalance(limit, alreadyDeposited, requested)`).
  3. **(HH5)** `gross = floor(credited × rateWad / 1e18)`; `payout = floor(gross × (10,000 − latePenaltyBps) / 10,000)`, > 0 (`ZeroPayout`); `gross ≤ lateReserve` (`LateReserveExhausted(remaining, required)`).
  4. Update `lateDeposited`, `totalLateDeposited`, `lateReserve −= gross`, `totalLatePaid += payout`, `totalPenaltyHeld += gross − payout`, then send the credited old tokens to `0x…dEaD` and the payout to the caller. Emits `LateClaimed(holder, oldIn, gross, payout, penalty)`.
  - **No swaps** (HH5): no pool, router, callback, price, `minUsdcOut`, `minNewOut` or `deadline`. The payout is fixed when R-5 runs, so a deadline protects nothing (a claim that lands after `burnAt` reverts, losing nothing) and is removed with the min-outs.
  - **The reserve can't fall short, by construction:** a draw above what is left reverts, so it is never overdrawn; and with the tools' L (the sum of every quota, §3) every honest claim fits, because a sum of floors is at most the floor of the sum and a later root only lowers quotas. If the Safe states L too low, the claims that would overdraw are refused (first come, first served only among the overstated quotas) and on-time claims are untouched; if too high, everyone's rate is diluted and the excess reserve burns. Both are the Safe's statement (§6 AR-16), held by `eligibility-root`.
- **R-8 `burnAll()`:** unchanged in shape. It burns the full old and new balances: unclaimed on-time tokens, **(v2.2, HH5)** the unclaimed late reserve, the penalties and the dust, and zeroes `outstanding`, `lateReserve` and `totalPenaltyHeld`.
- **R-9 `rescue`:** refuses `oldToken` and `newToken`. **(v2.2, HH5)** `quoteToken` is no longer refused: v1.4 protected it because R-7 held USDC mid-swap; with the swaps gone, USDC sent here by mistake would otherwise be stranded for good.
- **R-14 `addEligibilityRoot(bytes32 root, uint64 checkpointBlock, uint256 lateTotal)` (v2.1, HH3; v2.2, HH5):** owner only; in every phase but Burned and Cancelled, and in Claiming only before `burnAt`; `root ≠ 0`; at most `MAX_ELIGIBILITY_ROOTS` (8, `TooManyEligibilityRoots`); `snapshotBlock ≤ checkpointBlock < block.number` (`CheckpointBeforeSnapshot`, `CheckpointNotPast`; `openDeposits` refuses a snapshot block after a checkpoint added in Created). Append-only: nothing removes or replaces a root. **(HH5)** A root after the first may not state a larger `lateTotal` than the previous root (`LateTotalRises(previous, stated)`); R-5 reads the latest one, and a root added after R-5 changes nothing reserved. Emits `EligibilityRootAdded(index, root, checkpointBlock, lateTotal)`; `eligibilityRoots(i)` returns `(root, checkpointBlock, lateTotal)` and `latestLateTotal()` the latest (reverting before any root). A checkpoint leaf is `keccak256(bytes.concat(keccak256(abi.encode(ELIGIBILITY_TAG, rootIndex, account, amount))))`, `ELIGIBILITY_TAG = keccak256("ArgusMigration.eligibility.v1")`, its own domain and index, so a snapshot proof or another root's proof never verifies. `lateClaimLimit(holder, snapshotBalance, proof, eligibility)` is the same limit as a view. On-time deposits (R-2) are not held to checkpoints.
- **R-10 No other exits.** No function moves `newToken` except R-6 claims, R-7 payouts and R-8. No function moves `oldToken` except R-3, R-4 refunds, **(v2.2, HH5) R-7's transfer to `0x…dEaD`** and R-8. **The owner can never take new tokens, the reserve or the penalty.**
- **R-11:** `renounceOwnership` reverts.
- **R-12 Views:** `phase`, `entitlementOf`, `totalPenaltyHeld` and every counter. **(v2.2, HH5)** `rateWad`, `lateTotal`, `lateReserveInitial`, `lateReserve` (the late reserve not yet drawn: the name returns with this meaning), `latePayoutOf(oldIn)` (the draw, payout and penalty at the fixed rate, without the limit or reserve checks) and `latestLateTotal()`. `lateQuote` and `topUp` stay removed.
- **R-13 Deploy script (v1.4, Y7):** refuses unless `initialOwner` equals the configured Portal 9 admin Safe address (`MIGRATE_OWNER_SAFE`, supplied by Potato) and that address has code. It also checks that `sourcePool`, `quoteToken` and `portal` match the expected deployed addresses for the chain. The V3 duration bounds are unchanged.

### 2.4 Invariants
**(v2.0, G1-5) The full list, as `contracts-migrate/test/invariant/ArgusMigration.invariant.t.sol` asserts it** (v1.9 said "1-6 are unchanged from v1.0 §2.4", whose 3 and 6 predate v1.4's late swap and penalty):
1. While `Open`: `oldToken.balanceOf(this) ≥ totalDeposited`.
2. While `Cancelled`: `oldToken.balanceOf(this) ≥` the sum of unrefunded deposits.
3. While `Claiming`: `newToken.balanceOf(this) ≥ outstanding + lateReserve` **(v2.2)**, and `outstanding ≥` the real unpaid sum, `Σ floor(deposited × rateWad / 1e18)` over unclaimed depositors, for every call sequence including late claims.
4. For every address, `deposited + lateDeposited ≤` its snapshot balance.
5. On-time claims: each address is paid at most once, exactly `floor(deposited × rateWad / 1e18)`, and the total is at most `floor(totalDeposited × rateWad / 1e18)`. Each address is refunded at most once.
6. In every state, the old token leaves the contract only to `withdrawDeposits`' recipient, a snapshot holder's refund, or `0x…dEaD` (**v2.2:** R-7 sends there; there is no `sourcePool` sell); the new token leaves only to a snapshot holder's claim or late payout, or `0x…dEaD`. The owner never receives either, except old tokens as `withdrawDeposits`' recipient.
7. While `Claiming`: `newToken.balanceOf(this) ≥ outstanding + lateReserve + totalPenaltyHeld` **(v2.2)**, and the balance equals what went in less what was paid out.
8. After every R-7 call, the contract holds no more `quoteToken` and no more `oldToken` than before the call, and **(v2.2)** the reserve lost exactly payout + penalty = `floor(credited × rateWad / 1e18)`. USDC moves only by `rescue`.
9. `Burned` leaves zero balances of the old and new tokens, and `lateReserve = 0`.
10. **(v2.2, HH5-a)** While `Claiming`: `totalClaimed + outstanding = floor(totalDeposited × rateWad / 1e18)`: on-time claimed plus owed never exceeds D × rate.
11. **(v2.2, HH5-b)** While `Claiming`: `totalLatePaid + totalPenaltyHeld + lateReserve = lateReserveInitial = floor(lateTotal × rateWad / 1e18)`: late paid plus penalty never exceeds L × rate.
12. **(v2.2, HH5-c)** No late claim inside its limit is ever refused `LateReserveExhausted` when the roots are honest, whatever lowering roots are added after launch; and `totalLateDeposited ≤ lateTotal`.

---

## 3. Snapshot tool
Replays Transfer logs, applies W6 exclusions, self-checks against `totalSupply` (v1.2/v1.3). At the M1.2 pin: 1,352 holders, 832,244,334.05 KAIRO.

**(v2.2, HH6) The checkpoint (`npm run checkpoint -- --sale-tx <hash>`).** Every snapshot address gets a leaf (zero allowed, none added): its lowest wallet KAIRO from the window start up to the Safe's sale transaction, exclusive (Transfer logs replayed in (block, logIndex) order from the end of the block before the window, stopping at the sale's first log), plus the lower credited LP KAIRO of the window start and immediately before the sale (the snapshot's own rules; a position the manager touched anywhere in the window before the sale, by DecreaseLiquidity, Collect (a fees-only collect included) or an ERC-721 Transfer, is credited 0 (M1.12 tools audit round 1, L-1); a price move from other swaps earlier in the sale's block is not seen), plus its on-time deposit, capped at its snapshot amount and every earlier root. The window starts at `DepositsWithdrawn`'s block (with `bundle-sell` the sale's own block) unless `--window-start` states an earlier one. It refuses a transaction that isn't the Safe's sale (KAIRO from the migration's owner to its `sourcePool`), a wrong earlier root, and a sale block whose logs don't replay to `balanceOf`. **(HH5)** It writes `lateTotal` = Σ max(0, amount − deposited − lateDeposited), which `eligibility-root` recomputes before anyone signs.

**v1.8 (round 8 T15):**
- It refuses a log returned twice (by transaction hash and log index) or outside the range asked for, and compares **every address any log touched with `balanceOf` at the snapshot block.** A dropped or repeated transfer between two holders leaves the supply total unchanged, so the old check couldn't see it.
- **KAIRO in other LPs' positions in the excluded pool** (about 17.3M at block 29,194,401, in six ranges below the price) belongs to those LPs. The tool values every position the shared position manager holds in the pool at the snapshot block, by the manager's own `decreaseLiquidity` and `collect` read from the owner, and proves the list whole against the pool's balance. **It builds no root until `--other-lp include` (each owner's amount added to their leaf) or `--other-lp exclude` is given.** That is O13, ruled include by the owner on 2026-11-08.
- `proofs.json` records the decision and every credit, and `open-check` re-derives each credit from the chain before anyone signs `openDeposits`.
- **(v2.0, R9-24) O13 credits V3 LPs only.** The prediction-market AMM `0xE0d05c1FF11f663e36E2D1bffE62B73879FebFA7` (167,151.96 KAIRO) and five fixed-product market makers (about 2,066 KAIRO) are excluded with no credit to their LPs. This is disclosed in §5 step 4's announcement and on the page.
- **(v2.0, R9-23)** Positions are valued by the position manager's `collect` with recipient `0x0000000000000000000000000000000000000000`, so a position whose owner is blocklisted can still be valued; a position that can't be valued is credited 0, listed and warned about, not fatal. **(R9-22)** The summary prints EIP-7702 delegated EOAs separately from contracts. **(R9-25)** Reads are batched through Multicall3.

## 4. KAIRO numbers (measured on-chain, M1.1/M1.2, block 29,194,401)
Pool state and exclusions: as in v1.2 §4. About $48.4k of USDC was reachable before any fee at M1.1's block; see the v2.0 note under the table for the current figures.

**Every row is one dev buy (Y3).** The table was measured with a 2.5% fee; **(v2.1, HH1) the fee is the plan's `feeBps`, so 2.5% is an example here:** with the fee waived the fee column is 0 and the net is the whole recovery. Net × 0.99 (1% buy tax) goes into Portal 9's single-sided curve from its $2.5k start. There is no cap and no leftover USDC.

| d (of 832.4M) | Recovered | Fee (example: 2.5%; KAIRO's is 0, HH2) | Net into the dev buy | New supply to depositors | FDV (spot price × 1,000,000,000 supply; R10-31) | Rate |
|---|---|---|---|---|---|---|
| 10% | 25,304 | 633 | 24,671 | 90.7% | ~$290k | 10.90 |
| 25% | 37,105 | 928 | 36,178 | 93.5% | ~$587k | 4.49 |
| 50% | 43,936 | 1,098 | 42,837 | 94.4% | ~$807k | 2.27 |
| 75% | 46,808 | 1,170 | 45,637 | 94.8% | ~$909k | 1.52 |
| 100% | 48,389 | 1,210 | 47,180 | 94.9% | ~$969k | 1.14 |

**(v2.0, R9-18) This table is M1.1's, at block 29,194,401, and is stale.** M1.8 re-measured it on the live line at block 31,612,399 (`M1_8_REPORT.md` section 5): 14,198.71 to 32,354.22 USDC recovered and 84.41% to 92.50% of the new supply to depositors from 10% to 100% turnout; M1.10's `rehearse:live` re-measures it again (`M1_10_REPORT.md`). The announcement uses the figures re-measured at the snapshot block.

**(v2.2, HH5) Late claims now pay 75% of the on-time rate, fixed at launch, from a reserve sized by `lateTotal`; the on-time rate is `C / (D + L)`. Measured by `rehearse:live --fee-bps 0` at Arc block 32,119,482 (`M1_12_REPORT.md` §6; worst case, every non-depositor holds through the sale), new tokens per KAIRO on time / late: 1.0286 / 0.7714 at 10% turnout, 1.1144 / 0.8358 at 25%, 1.1462 / 0.8597 at 50%, 1.1573 / 0.8679 at 75%, 1.1629 / none at 100%; each rounds to Review 10's two-decimal figure, so nothing differs by more than rounding.** *(History, before HH5:)* **Late claims (Y6)** paid the market value of the claimer's own KAIRO, swapped into the new token, minus 25% (and minus the pool fee and the buy tax). Because the migration drains the old pool, that is a small amount: **about 0.4-3.9% of the on-time rate per KAIRO depending on turnout, measured in M1.4 (AA4)**. The announcement must say so, re-measured at launch. *(v1.9, M1.8: re-measured on the live line at block 31,612,399, each quote held to a real late claim: 7.39% at 10% turnout, 3.16% at 25%, 1.62% at 50%, 1.09% at 75%, 0.82% at 100%, so about 0.8-7.4%. M1_8_REPORT section 5.)*

## 5. Operator runbook (owner = the Portal 9 admin Safe)
**(v2.1, R10-13) The runbook of record is the hand-off's §5** (`outputs/argus/ARGUS_MIGRATE_HANDOFF_2026-11-20.md`), which gives every command with the machine it runs on. This section states what each step must do and is kept aligned with it; where the two differ, follow the hand-off and report the difference. **(v2.1, HH2)** Every tool that spends or checks the Safe's USDC takes `--fee-bps <n>` (KAIRO: `0`), typed from the step 4 announcement, and `--ack-usdc-left <raw>` while the Safe holds its own USDC (0 once it is moved out before step 5, R9-17). **(v2.1, HH3)** The Safe's nonce sequence from the sale: n the bundled sale (steps 5-6); n+1 `addEligibilityRoot` (step 6a); [n+2 the fee transfer, only when `feeBps` > 0 (step 7)]; then the USDC approval and the launch (step 8); then the new token's approval and `depositNewToken` (step 9).
v1.8 folds in the operator text of the M1.6 report's §8 (Q6), updated for M1.7 and round 8. **(v1.9, DD2, DD3)** On Arc every tool takes only the pinned Portal and the pinned owner Safe. Every tool that builds, prints or checks a Safe transaction takes `--plan plan.json`, and the plan's required `allowedModules` must equal the owner Safe's enabled modules exactly, or it refuses `MODULES_NOT_STATED`: write it at step 3 and keep it through step 9. The Safe holds 30 USDC of its own (read 2026-11-15). **(v2.0, R9-17) Move it out before step 5, and re-read the Safe's USDC balance before each run;** if any remains, steps 7 and 8 state it with `--ack-usdc-left <exact>`. **(R9-18)** A head more than 60 s old is refused as stale. **(R9-19)** Before day 0, the real owners execute one harmless Safe transaction and import one harmless operation-1 MultiSend through the chosen signing route (O12). `npm run rehearse:live` runs the whole runbook on a fork; run it on launch day. Machine: the operator's Mac, in `tools/migrate-checks` (and `tools/migrate-snapshot` for step 2), with `ARC_RPC_URL` set and Circle's `arc-anvil` installed. Every tool exits 0 only when every check passed; read every line it prints against the plan. Each signer runs each check separately, compares the printed `safeTxHash` with their wallet's, and signs privately, not in a public queue. **The last signer executes straight away.**

0. **(v2.0, R9-16) Before the snapshot block:** publish the contract-holder notice: a Safe, an ERC-4337 account or another contract holding KAIRO should move it to a key-held address before the snapshot block, or plan to deposit through the page's calldata panel from the contract itself. After the snapshot block nothing should move.
1. **Re-measure the pool at the snapshot block** with `tools/migrate-checks`, and re-run §4.
2. **Snapshot** with `tools/migrate-snapshot` at the snapshot block, **(v2.0, R9-28) twice, into two folders, and compare the roots,** after re-running `classify-holders` (R9-07: it reports excluded or absent review rows and exits 0), with `--other-lp` as ruled (O13). Publish the CSV, tree and root where Q11 says. *(2026-11-08: O13 is ruled include by the owner, so the flag is `--other-lp include`. Before any root is published, compare the run's `other-lp.csv` with M1.1's six ranges, and read its pool account: `POOL_UNEXPLAINED` must not be stated away without knowing why.)* *(v1.9, M1.8: re-run first, since a dropped position shows as a different figure each run, then `scripts/explain-pool-inflow.ts`. `proofs.json` now lists its exclusions, and `open-check` holds each to `balanceOf`.)*
3. **Deploy through the script only** (R-13), with owner = the Portal 9 admin Safe and the durations in seconds. Record the deployment's hash. Potato reads every immutable and `owner()` on-chain and checks them against the plan:
   ```
   npx tsx src/plan-step10.ts --preflight --migration <addr> --safe <Safe> --portal <addr> --migration-deploy-tx <step 3 hash>
   ```
   **Then the Safe calls `openDeposits(root, snapshotBlock, uri)`.** It is `onlyOwner`, so only the Safe can, it runs once, and it fixes the root, the snapshot block and the URI for good. Before signing, each signer runs:
   ```
   npx tsx src/open-check.ts --migration <addr> --migration-deploy-tx <hash> --safe <Safe> --portal <addr> --snapshot proofs.json --uri <exact URI> --plan plan.json --tx proposed.json
   ```
   (`--expected --json tx.json` builds the transaction to propose.) **(v2.1, HH2)** `plan.json`'s `feeBps` (0 to 500; absent is 0; KAIRO's is 0) is fixed from here on, with `feeWallet` only when it is above 0; open-check prints `Migration fee: none (0 bps), so there is no step 7` or `Migration fee: X% (N bps) to <feeWallet>` for every signer, with "this is the fee holders are told at step 4; it must not change after openDeposits". The signers (Potato and the Argus team) decide it before this step; from `openDeposits` on it is locked. It rebuilds the root, holds every leaf to `balanceOf` at the snapshot block plus any LP credit, re-derives every credit, checks the URI and that the Safe is the caller, and simulates the call through the Safe. It prints when deposits close and when `cancelStale` opens. **Gate (Q11, O14): until `open-check` is reviewed and signed off, and Q11 says what the URI points to, nobody signs `openDeposits`.**
4. **Announce:**
   - deposits are final, but the Safe can cancel and refund everyone before withdrawing;
   - there is no minimum;
   - what carries over, re-measured at the snapshot block (v2.0, R9-18: v1.9's "about $48k" was M1.1's figure; M1.8 measured about $14.2k at 10% turnout to about $32.4k at 100%, block 31,612,399, `M1_8_REPORT.md` section 5);
   - you can deposit up to your snapshot balance;
   - non-depositors keep far less, and a late claim pays your KAIRO's market value minus 25%;
   - the migration fee, **(v2.1, HH2)** exactly as the plan's `feeBps` states it: for KAIRO, "No migration fee is taken from the USDC the sale recovers." (never "Argus takes no fee": the Portal's treasury share of the new token's 1% buy tax still goes to the treasury), and **(v2.0, R9-29)** where else depositors' USDC goes: the dev buy's 1% buy tax (R10-02: $107.25 to $268.04 at 0%, re-measured on launch day; the page shows no dollar figure), the seed (0.01 USDC, burned) and the launch fee (0 today); with `alloc` `[10000, 0, 0, 0]` the creator lane of every future tax goes to the KAIRO team's payout wallet for as long as the token trades;
   - **(v2.0, R9-24)** LPs of the prediction-market AMM and the five fixed-product market makers get no credit (§3);
   - **(v2.0, R9-16)** a contract holder (a Safe, an ERC-4337 account, an escrow) must not move its KAIRO away from the address that held it at the snapshot block, and deposits through the page's read-only calldata panel from its own wallet (M1.10b, audit round 4 M-1: this announcement comes after the snapshot; the earlier notice to contract holders is step 0's);
   - **(v2.0, R9-18)** a late claim pays 3/4 of doing the same two swaps by hand;
   - **(v2.1, HH3)** "Keep your KAIRO in your snapshot wallet until the migration sale. Moving or selling it before then lowers what you can late-claim.";
   - **(v2.0, R9-05)** if the new token's details aren't settled when the sale runs, that the launch is pending them;
   - **(v2.0, R9-30)** the migration address and the page's build hash, on the Argus site and X;
   - the 90-day burn;
   - the custody window (AR-1);
   - the date `cancelStale` opens to anyone if the Safe hasn't withdrawn (day 44, the deadline; R9-20).
5-6. **Day 14 or later, as one bundled Safe transaction (AA2):** `withdrawDeposits(safe)`, the approval, and the sale of all the withdrawn KAIRO with the `sell-floor` minimum-out (W3), built and simulated by `bundle-sell`. Or `cancel()` instead. **(v2.0, R9-04)** The 5% below-reference check and its flags are removed; the 1% `minOut` from the current pool, `SALE_BELOW_DEPOSITS` and every other refusal stay. **(R9-09)** The batch carries `safeTxGas` of about 1.2x the gas measured on the fork, under Arc's 16,777,216 cap: a batch that fails inside now uses the nonce (`ExecutionFailure`), so its signatures are spent and the answer is to re-sign. **Cancel is gone once this runs. Day 44 (`depositEnd + cancelGrace`) is its deadline.** From then on, while the migration is still Open, anyone can call `cancelStale()` (C5). **(v2.0, R9-20)** It is a race, not a stop: `withdrawDeposits` has no upper time bound and still works after day 44 until someone calls `cancelStale()`, but nothing may be planned on that. Run the preflight again first.
   1. Proposer, at the head:
      ```
      npx tsx src/bundle-sell.ts --migration <addr> --safe <Safe> --portal <addr> --migration-deploy-tx <hash> --plan plan.json --fee-bps <announced> --builder-json batch.json --flat-json batch.flat.json --json batch-full.json
      ```
      Add `--floor-bps 50` if the pool is trading, because any buy before a co-signer verifies refuses a default batch. It also takes a smaller sell to revert it.
   2. Read each line against the plan. Look at the pool's recent swaps. If it prints LOW TURNOUT, decide now whether to cancel.
   3. Make the Safe transaction: `to`, `operation 1` and `data` as printed, or import `batch.json` by the route the Portal 9 admin Safe uses (BB4, O12). **If the route shows another MultiSend, re-run with `--multi-send <that address>`.** Compare the `safeTxHash` in your wallet to the printed one.
   4. **Each other signer, separately,** saves the proposed transaction as `proposed.json`, `{ "to", "value": "0", "data", "operation": 1, "nonce" }`, or uses `batch.json`, and runs:
      ```
      npx tsx src/bundle-sell.ts --migration <addr> --safe <Safe> --portal <addr> --migration-deploy-tx <hash> --plan plan.json --fee-bps <announced> --verify-tx batch.flat.json
      ```
      It must exit 0, and the printed hash must equal the wallet's.
      - `FLOOR_TOO_WIDE`: the pool rose. The proposer rebuilds, from step 1.
      - `VERIFY_MISMATCH` naming `--ack-batch-sells-less <n>`: KAIRO reached the migration. If you're sure it's a stranger's dust, add that flag with that number. If you aren't, the proposer rebuilds. Past 1 bp (Q3), the proposer must rebuild.
   5. **Collect signatures privately.** **The last signer executes straight away.** The batch expires 15 minutes after the read block. `--deadline-seconds` changes that, **up to an hour** (Q4), and the wider the window, the more a price rise can be taken.
   6. **If it reverts:** the deposits are safe, but that batch and its signatures are now public and live until the deadline. Land the replacement at once, from step 1, at the same nonce, or use up the nonce with another Safe transaction.
   7. **If it keeps reverting** from someone selling first: re-sign privately. Nothing widens the 1% floor. Each re-sign reads the pool as it is then, so compare it with your first read. `cancelStale`, after the grace period, is the last resort.
   8. Record the execution's hash: it's `saleTx` below.

   **If someone sent the migration KAIRO after the read,** the extra stays in the Safe. Steps 7, 8 and 9 need `--ack-sale-below-withdrawn <exact difference>`, and no tool sells that KAIRO. **That statement only covers KAIRO beyond what depositors recorded: a sale below the deposits is refused, `SALE_BELOW_DEPOSITS`, with no override (Q2).**

   If the migration is already Withdrawn, `sell-floor` builds the approval and the sale as one batch on the same router (`sell-floor.ts:8-12`), with the same deadline rules (T15) and, since M1.11 (R10-08), the same tighten-only `--floor-bps` and `--multi-send` under `--verify-tx` as `bundle-sell`.
6a. **(v2.1, HH3; v2.2, HH6 and HH5) The eligibility checkpoint and `lateTotal`, after the sale and before step 9.** The checkpoint is built at the Safe's sale transaction: every snapshot address's lowest KAIRO from the window start (`withdrawDeposits`' block, which with `bundle-sell` is the sale's own block, so the start balances are the end of the block before it) up to the sale, exclusive, plus what it deposited on time, capped at its snapshot amount, zero allowed. Any holder who sold before the sale, in its block or earlier in the window, is capped at what it kept, whatever it bought back after. `lateTotal` L is the sum of what every leaf holds beyond its deposit: it sizes the late reserve, and the contract can't check it. More checkpoints are optional, can only lower limits, and may not state a larger `lateTotal`; without one, `depositNewToken` refuses.
   1. `tools/migrate-snapshot`: `npm run checkpoint -- --snapshot <snapshot folder> --migration <addr> --sale-tx <the sale's hash> --out checkpoint-0`. It prints the sale's hash, block and first log index, the window, and `lateTotal`. A second person runs it into another folder and compares the roots and `lateTotal` (the output is byte-identical).
   2. Proposer: `npx tsx src/eligibility-root.ts --migration <addr> --migration-deploy-tx <hash> --safe <Safe> --portal <addr> --checkpoint ../migrate-snapshot/checkpoint-0 --snapshot proofs.json --plan plan.json --sale-tx <hash> --json root-tx.json`.
   3. Each signer: the same with `--verify-tx root-tx.json`; exit 0, and the printed `safeTxHash` equals the wallet's. It recomputes `lateTotal` from the leaves and the migration's deposits and refuses one that isn't the manifest's or the calldata's (`CHECKPOINT_LATE_TOTAL`, `CALLDATA_LATE_TOTAL`). Sign; execute.
   4. Publish `checkpoint-0/proofs.json` beside the snapshot's `proofs.json` as `checkpoint-0.json`: the page loads it from there.
7. **Only if `feeBps` > 0 (v2.1, HH2; KAIRO: 0, so skipped): send the plan's fee to the fee wallet, as its own Safe transaction (BB2).** The fee is `floor(proceeds × feeBps / 10,000)` of the sale's measured proceeds (with 250 bps, for example, 2.5%). **With `feeBps` 0 there is no step 7:** `check-launch --fee-expected` and `--step7` refuse `FEE_WAIVED`, the plan has no `feeWallet` and no `feeTx`, and step 8 follows the sale directly; steps 8 and 9 refuse any USDC transfer out of the Safe between the sale and the launch (`FEE_WAIVED_USDC_OUT`).
   1. Write `plan.json` (step 8), **with the `feeBps` stated at step 3, `feeWallet` from O3 and no `feeTx`.** Check the wallet against O3 yourself. **(v2.0, R9-05)** Step 7 needs no O4: the plan may omit `name`, `symbol` and `payoutWallet`. O3 is settled before the sale.
   2. Proposer:
      ```
      npx tsx src/check-launch.ts --fee-expected --plan plan.json --fee-bps <announced> --json fee.json --ack-usdc-left <raw>
      ```
   3. **Each signer, separately, with their own plan file:**
      ```
      npx tsx src/check-launch.ts --step7 fee.json --plan plan.json --fee-bps <announced> --ack-usdc-left <raw>
      ```
      Exit 0 only. Compare the printed `safeTxHash` to your wallet's. Sign. Execute.
   4. Add the execution's hash to `plan.json` as `feeTx`.
8. **Portal 9 launch** from the Safe. **(v2.0, R9-05)** Step 8 is dry-run end to end on a fork with a placeholder name, ticker and payout wallet before deposits open. The KAIRO team gets a date for name, ticker and payout wallet (O4). If the date passes, the owner decides whether to keep waiting or launch under KAIRO's current name and ticker with a payout wallet the KAIRO team names (the tools refuse the Safe as payout wallet, Z1). In Withdrawn, `depositNewToken` has no deadline and the 90-day clock starts only when it runs, so the USDC waits in the Safe; say publicly that the launch is pending the new token's details. **(R9-03)** `build-launch` mines the salts (they depend only on the Safe, name, symbol, quote and taxes) and builds `launch.json`; mine them, and dry-run the launch on a fork at the first post-window nonce, before the sale. **(R9-10)** The approval is checked by `check-launch --approve`. **(R9-09)** The launch carries `safeTxGas` of about 1.2x the measured gas. **(R9-18)** A signed launch's deadline window is at most 3,600 s. **(R9-14)** A symbol with invisible, separator, tag or filler characters, or one that reads as KAIRO's or a quote's, is refused. **Before signing, each signer runs `check-launch` on the exact Safe transaction (AA3):** it decodes the call, checks every term against the plan, and simulates it from the Safe on a fork.
   - **the opening (dev) buy = all remaining USDC** (Y3, Y4), minus only the seed and any launch fee; **(v2.1, HH2)** the tools hold the spend to `launchSpendOf(proceeds, feeBps)`: the full proceeds at 0 (KAIRO);
   - `openingBuyRecipient` = the Safe, and `minTokensOut` from Portal 9's `previewTerms` and the curve;
   - taxes 1%/1%, dividends lane 0;
   - creator payout to the KAIRO team's wallet (O4).
   1. **Build both with `build-launch`** (R10-13: no hand-built launch): `npx tsx src/build-launch.ts --plan plan.json --fee-bps <announced> --salts salts.json --out launch.json --approve-json approve.json --approve-builder-json approve.builder.json --builder-json launch.builder.json --ack-usdc-left <raw>`. It runs every check `check-launch` runs (R10-16). The launch's 3,600 s deadline runs from build-launch's read: rebuild after the approval executes, then sign the launch (R10-18).
   2. The approval, its own Safe transaction: exactly `USDC.approve(<Portal>, the spend)`, checked with `check-launch --approve approve.json --plan plan.json --fee-bps <announced> --ack-usdc-left <raw>`. Then the launch: `openingBuyQuote` = the spend − seed − launch fee, both from `previewTerms`; `openingBuyRecipient` = the Safe; taxes 100 and 100; lanes as the plan, dividends 0; wallet payout to the KAIRO team; no dev lock; `minTokensOut` within the margin; `expectedTermsHash` from `previewTerms`.
   3. **Each signer runs this separately:**
      ```
      npx tsx src/check-launch.ts --tx launch.json --plan plan.json --fee-bps <announced> --ack-usdc-left <raw>
      ```
      ```json
      { "name": "...", "symbol": "...", "payoutWallet": "0x.. the KAIRO team's", "feeBps": 250, "feeWallet": "0x.. O3", "feeTx": "0x.. step 7", "migration": "0x..", "migrationDeployTx": "0x..", "safe": "0x..", "portal": "0x..", "saleTx": "0x.. steps 5-6", "slippageMarginBps": 50, "alloc": [10000, 0, 0, 0], "maxSeedQuoteRaw": "1000000", "maxLaunchFeeRaw": "2000000", "deadlineWindowSeconds": "3600", "snipeList": [], "allowedModules": ["0x.. every module enabled on the owner Safe, exactly; [] for none (DD3)"] }
      ```
      (`feeBps` 250 is an example. **(v2.1, HH2)** KAIRO's is 0: `"feeBps": 0` or no `feeBps` at all, and then no `feeWallet` and no `feeTx` keys.)
   4. Exit 0 only. Read every line, including the `Fee:` line and, when the fee isn't waived, that it went to the wallet you expect. **(v2.0, R9-28)** The Portal is pinned (DD2) and the tools refuse any other; check the team's wallet with the team.
   5. Compare the printed `safeTxHash` to your wallet's. Sign. **The last signer executes straight away.**

   **If a stranger's money reached the Safe:** `--ack-usdc-left <exact>` lets the same signed launch stand, and the money stays. Other money than the sale's, swept in on purpose, is `--ack-usdc-vs-sale=<exact>`: find out why first. **Neither gets past a missing or wrong fee, and nothing gets past a sale below the deposits (Q2).**
9. **Set the rate and deposit** with the step-10 planner (W2, Z2, Q5):
   ```
   npx tsx src/plan-step10.ts --migration <addr> --new-token <addr> --new-tokens-held <raw> --safe <Safe> --portal <addr> --migration-deploy-tx <hash> --sale-tx <hash> --launch-tx <hash> --plan plan.json --fee-bps <announced> --json plan9.json
   ```
   **(v2.1, HH3)** It refuses until step 6a's root is on chain at the sale's block (`NO_ELIGIBILITY_ROOT`, `CHECKPOINT_NOT_SALE_BLOCK`, for the first and the latest root). Each other signer runs the same with `--verify-tx proposed-deposit.json` (R9-26). **(v2.2, HH5)** If a root is added between the plan and the deposit, the contract computes another rate and refuses the planned one (`RateMismatch`): plan again.
   ```
   ```
   - give the planner the Safe's launch transaction hash; it refuses unless the new token is the one that transaction launched;
   - **(v2.1, HH2)** it reads `feeBps` from `plan.json` (absent is 0), requires `--fee-bps` to match, holds the launch's spend to `launchSpendOf(proceeds, feeBps)`, and at 0 refuses any USDC transfer out of the Safe between the sale and the launch;
   - `amount` = every new token the Safe holds;
   - **(v2.2, HH5)** `rateWad = floor(amount × 1e18 / (D + L))`, D = `totalDeposited`, L = the latest root's `lateTotal`; it prints `outstanding = D × rate` (depositors), `lateReserve = L × rate` (late claims, each paid 75% of its draw) and the rounding dust;
   - it runs the two Safe transactions, `approve(migration, amount)` at the Safe's nonce n and `depositNewToken` at n + 1, **through the Safe's own `execTransaction` on a fork** (Q5), asserts `outstanding` and the rest, and prints each one's `safeTxHash` from the Safe. Each signer runs it separately and compares both hashes with the wallet. The rate is for good.
10. **Claims and late claims run for 90 days.** **(v2.2, HH5)** A late claim's amount is fixed: `late-quote --holder` (and the page) print "You will receive <n>, 75% of the on-time rate", and the claim sends the KAIRO to `0x…dEaD`. Then anyone calls `burnAll()`, which burns the unclaimed entitlements, the unclaimed reserve, the penalties and the dust.

## 6. Trust model and accepted risks
- **AR-1 Custody:** from `withdrawDeposits` until `depositNewToken`, the Portal 9 admin Safe holds the depositors' value. Nothing on-chain forces the deposit. Disclosed.
  - **v1.4:** this is Argus's protocol Safe, so a mistake or compromise there touches both Portal 9 and the migration (M's ruling, Y7, made knowing this).
- **AR-2** No threshold.
- **AR-4 (v1.8, Q6) The step 5-6 sale can be taken from three ways,** and only one of them is the 1% floor:
  - **before the read:** anyone holding KAIRO can sell first, and the floor follows the pool down. **(v2.0, R9-04, owner decision 2026-11-18)** The 5% below-reference check (`BELOW_REFERENCE`) is removed: nothing bounds a fall before the read except the signers reading the pool's recent swaps. (v1.9 measured, on the 50% row, 4M KAIRO sold ahead at 484 bps, $2,123 less for depositors, inside the old 5%.);
  - **after the read:** a sell can take up to the **1% floor** (W3);
  - **a replay:** a signed batch that reverts doesn't use the Safe's nonce and publishes its signatures, so anyone can execute it until its **deadline (15 minutes by default, an hour at most, Q4)**, after moving the pool down to its floor, at a moment they choose. Measured on a default batch (M1.6, R5 L-8): replayed for up to about 5.9% less than its floor's reference. **(v2.0, R9-09)** With `safeTxGas` about 1.2x the measured gas, a batch that fails inside uses the nonce instead of reverting, so its signatures can't be replayed; an outer revert (too little gas for the Safe's own check) still leaves it live, so the replacement rule stands.
  Private signing, executing at once, landing a replacement at the same nonce, and short windows reduce these. They don't remove them.
- **AR-5** Snapshot trust.
- **AR-6** The burn takes unclaimed entitlements, **(v2.2)** the unclaimed late reserve, and the penalty.
- **AR-7** Unchanged: as worded in v1.7 §6, not restated here.
- **AR-9** Ownership can later move to an EOA.
- **AR-10** Rounding dust.
- **AR-11 (v1.4) Late-claim swaps.** **Closed by HH5 (v2.2):** a late claim has no swap and no minimums, so it can't be sandwiched. Audit round 1's L-2 (a late claim inside the launch's 3-second surcharge window) is closed with it (`test_fork_HH5_surchargeWindow_changesNothing`).
- **AR-12 (v1.4) External calls inside R-7.** **(v2.2, HH5)** Only the two token transfers remain (the old token to dEaD, the new token to the caller), after every state write, under `nonReentrant`.
- **AR-13 (v2.0, R9-21) Circle's USDC blocklist.** **(v2.2, HH5)** A late claim no longer receives USDC, so a blocklisted migration no longer stops late claims; claim, refund and `burnAll` still work. If the Safe is blocklisted between the sale and `depositNewToken`, it can't launch and the migration stays in Withdrawn, with the depositors' value in the Safe (AR-1).
- **AR-14 (v2.0, R9-02, owner decision 2026-11-18) A stranger's direct mint on the KAIRO pool can stop the snapshot tool**, which classes the pool's Mint logs by owner alone. It fails loudly before anything is signed. If it occurs, change the tool to also require `sender` to be the position manager, and re-run at the same block; never fall back to an earlier block.
- **AR-15 (v2.2, HH6, accepted by the owner 2026-11-20)** Holders who move KAIRO between their own wallets after the snapshot lose late-claim rights for what they moved; an untouched LP position can lose quota as its KAIRO amount moves with price; and (M1.12) because the wallet and LP minimums are separate, an LP holder who removes liquidity into the same wallet inside the window loses the removed amount's quota, and a position the manager touched anywhere in the window (a fees-only Collect included) counts as 0 for the window. The page tells holders to keep KAIRO in the snapshot wallet until the sale. Not seen inside the sale's block: a price move from other swaps before the sale, for an untouched position (§3).
- **AR-16 (v2.2, HH5) `lateTotal` is the Safe's statement.** The contract can't check L against the tree. Too low, and the late claims that would overdraw the reserve are refused (never anyone else's tokens); too high, and everyone's rate is diluted and the excess burns at day 90. `eligibility-root` recomputes L from the published leaves and the chain's deposits before anyone signs (runbook step 6a), as AR-5 trusts the snapshot; the leaf amounts themselves are checked only by a second person's re-run with the same root. **Owner-only, from M1.12's contract audits (Lows, for Andrew):** a root added before step 6a with a low `lateTotal` caps every later root's L for good (`LateTotalRises`; with D = 0 and L = 0, `NothingToMigrate`), and a root added after launch can lower every late quota, to 0, so the reserve burns unclaimed. **Runbook rule:** no root before step 6a; after launch, a root only to lower a quota for a reason published beforehand.

## 7. Open items
| ID | Item | Owner |
|---|---|---|
| O2 | Penalty confirmed at 25% (Y6) | Done |
| O3 | Fee wallet address: supplied at run time in the operator plan file (M, 2026-11-04). **(v2.1, HH1)** Needed only if the fee isn't waived (`feeBps` > 0), and then from step 3 on, because open-check prints it | M |
| O4 | New token name and ticker; the creator payout wallet. **(v2.0, R9-05)** Needed for step 8 only, with a date set for the KAIRO team; the fallback is the owner's decision (§5 step 8) | KAIRO team |
| O6 | The Portal 9 admin Safe's address, for `MIGRATE_OWNER_SAFE` (Y7). **(v1.9, DD2) Supplied:** `0xf5A088fd51f93f798AD3f11e13B737DeD990eeEB`, pinned in the deploy script (`ARC_OWNER_SAFE`) and the tools, subject to M1.8 Step 2's live reads (Safe v1.4.1, 2-of-3, and every `safe()` getter on the live line returning it), recorded in `M1_8_REPORT.md` | ~~Potato~~ Supplied (DD2) |
| O7 | A holder-facing page (deposit, claim, late claim with min-out quotes). **(v1.9, DD5) v1 built** in `migrate-web/`, as specified in §9: a reference implementation for Potato to port into `arguspad` | v1 built; the port is Potato's |
| O8 | A testnet or fork rehearsal of the full flow, Portal 9 launch included. **(v1.9, DD4) Rehearsed on a fork** of Arc on the live line and the real admin Safe, `npm run rehearse:live`, subject to M1.8 Step 4's result, recorded in `M1_8_REPORT.md`. Re-run it on launch day | Rehearsed on a fork (DD4); re-run at launch |
| O9 | Two independent audit rounds on the operator tools (Z4) | Done in M1.4 |
| O10 | Portal 9's Arc Portal address, for `ARC_PORTAL` (AA1). **(v1.9, DD2) Supplied:** `0x4B3E00D773BF865804acDb956aFB5993285d50EB`, the live line whose runtime is `contracts-portal9` at `da459cd1` (matched by CBOR metadata), pinned in the deploy script and the tools, subject to M1.8 Step 2's live reads | ~~Potato~~ Supplied (DD2) |
| O11 | `check-launch` and `bundle-sell`, each with two audit rounds (AA2, AA3) | Built in M1.5; rounds through 7 in M1.6, ready to push |
| O12 | How the Portal 9 admin Safe signs on Arc, and whether the tools' builder JSON imports into it (BB4). **(v2.0, R9-19)** Before day 0, the real owners execute one harmless Safe transaction and import one harmless operation-1 MultiSend through the chosen route | Potato |
| O13 | **(v1.8, T15)** KAIRO in other LPs' positions in the excluded pool, about 17.3M at block 29,194,401: credit it to those LPs' leaves (`--other-lp include`) or leave it out with the pool (`--other-lp exclude`). The snapshot tool builds no root until one is given. **Ruled 2026-11-08 (the owner): include.** The runbook flag is `--other-lp include` (§5 step 2). The tool still refuses a run with no flag, so nothing defaults silently. Before any root is published, compare the real `other-lp.csv` with M1.1's six ranges | ~~M~~ Ruled (the owner, 2026-11-08) |
| O14 | **(v1.8, T14)** Q11 is a gate for `openDeposits`: a review and sign-off of `open-check`, and an answer to Q11 itself (hand-off pack `04_ARGUS_MIGRATE.md` §11 question 11: what `snapshotUri` points to, one file or a folder, who hosts it, and whether `proofs.json` must be published) | M / Potato / Andrew |
| O15 | **(v1.8)** For the next review round, unfixed by ruling: R7-L-1 (`--verify-tx --block` can miss a large donation) and `--ack-safe-kairo` with no cap (M1.6 Round 7); and every round 8 tool change (round 8 T1) | The next review round |
| O18 | **(v2.2, HH6)** Andrew to rule on the deliberate variant: append-only roots with the minimum enforced across all of them (HH3's mechanism) instead of Review 10's single overwritten root | Andrew |
| O19 | **(v2.2)** Andrew's contract audit round on the M1.12 head (sha256 `cfcc0043…`). The migration is not ready for launch until it passes | Andrew |
| O17 | **Closed by HH2 (M, 2026-11-20):** KAIRO's fee is 0, the baseline. The plan may state `"feeBps": 0` or leave it out; either way there is no step 7. | closed |
| O16 | **Closed by GG6 (M, 2026-11-19; R10-11):** the owner Safe's two modules are not an open decision and not a gate (M1.8b: neither can move anything out of the Safe or change its owners, threshold, modules, guard or fallback handler). The plan file's `allowedModules` must still state them exactly, or every Safe-transaction tool refuses `MODULES_NOT_STATED` (v1.9, DD3). | closed |

## 8. Test plan and audit gate
- **All existing suites pass, updated** for the removed `topUp` and `lateReserve`.
- **R-7 unit and fuzz tests** with mock pools.
- **A fork test against real KAIRO** for the V3 leg.
- **An integration test of the v4 leg against the real Portal 9 contracts,** deployed on a fork from the current Portal 9 src tree (pinned commit recorded).
- **Invariants 1-9.**
- **The contract source changes, so two fresh adversarial audit rounds before push.**
- **(v1.8)** Every tool change from M1.7 and round 8 gets a re-test round before the KAIRO run, the fork proofs included.

## 9. Holder and team page (v1.9, DD5)
`migrate-web/` at the repo root: a reference implementation of O7 for Potato to port into `arguspad`. **It is not deployed by this repo.**

### 9.1 Build
- Vite, React, TypeScript, viem and wagmi, each at an exact pinned version, with a committed lockfile.
- **Arc only** (chain 5042; gas is USDC). The RPC comes from `VITE_ARC_RPC_URL` at build time only; `.env.example` holds a placeholder. **No RPC URL in any file.** **(v2.0, R9-12)** The page reads named `VITE_*` keys only; the endpoint is public in the built page, so it must be an origin-restricted, read-only key.
- The migration address and the snapshot URL (`proofs.json`) come from config.
- **(v2.1, HH2)** The fee comes from a build-time setting, `VITE_FEE_BPS`, 0 to 500, unset meaning 0, read as a named key (R9-12) through `src/fee.ts`, and refused like every other bad setting when out of range. It must equal the plan's `feeBps` (`npm run check:fee -- --fee-bps <announced>`).
- **(v2.1, HH3)** The late claim loads one checkpoint file per on-chain eligibility root (`checkpoint-<i>.json` beside the snapshot's `proofs.json`), holds each to the on-chain root, shows "You can late-claim up to <limit> KAIRO" with one sentence, and sends one proof per root; before any root it shows "Late claims open after the team publishes the pre-sale balance check." and offers nothing.
- **No analytics, and no network calls except the RPC and the snapshot URL.**

### 9.2 Safety, before any action is offered
1. Refuse a wrong chain.
2. Verify the migration's runtime code against the tools' pinned code (`tools/migrate-checks/src/argus-migration.pin.json`) and its Portal against the pin, **by importing the tools' own modules, not copies of them.**
3. Verify the connected wallet's leaf and proof against the contract's on-chain Merkle root, so a tampered `proofs.json` can't produce a bad deposit.
4. Render token names and symbols as plain text.

### 9.3 Holder view
- The phase and its countdowns (deposit window, claim window, burn), the wallet's snapshot balance and what it has deposited, and the one action that fits the phase.
- **Deposit** uses an exact-amount approval, never unlimited. **Refund** on Cancelled. **Claim** on Claiming.
- **Burn what's left (v2.0, recorded as M's ruling; built in M1.9):** once `block.timestamp ≥ burnAt` in Claiming, any connected wallet, in the snapshot or not, is offered `burnAll()` behind a confirmation tick; before `burnAt` the page says when it opens and offers no button.
- **Late deposit and claim (v2.2, HH5):** the page shows the fixed amount, "You will receive <n> new tokens, 75% of the on-time rate", from the same arithmetic as `late-quote` (imported, `latePayout`), and re-checks it with `quoteLateClaim` at the head before sending; there is no quote, no slippage, no minimum and no deadline. It shows the reserve left, refuses before the wallet an amount that pays nothing or that the reserve can't cover, and holds the claim to the HH3 limit. The deposit page and the warnings say the on-time rate is shared with everyone who holds through the sale, and that late claimers get 75% of it until day 90. A warning shows as day 90 nears.
- Every custom error the contract or the Portal can raise is decoded into a plain sentence.
- Every warning this PRD says users must be shown is shown: §5 step 4's announcement list, W9, and AA4's late-claim range. **(v2.1, HH1)** The fee is shown as "an X% fee on the sale's proceeds goes to Argus", or "no fee: the fee is waived for this migration".

### 9.4 Team view (`/team`), read-only
- Every immutable, the phase and totals, the owner Safe's address, threshold and modules (any module not in a stated list is flagged), the source pool's state, and the runbook (§5) as a checklist.
- Each step's status is read on chain, and the exact CLI command for the next step is shown. **(v2.1, HH2)** `/team` shows the fee; at 0 there is no step-7 row and no step-7 command. **(HH3)** It shows step 6a and its commands.
- **It builds no transaction and signs nothing.**

### 9.5 What a port must not change
The verifications in 9.2, the shared modules it imports from `tools/migrate-checks`, exact approvals, and `minOut` on every late claim. `migrate-web/README.md` says how to run and port it.

## Sources
- v2.1: M's rulings HH2, HH3, HH4 and the dead-address ruling of 2026-11-20 (Review 10), superseding HH1 of 2026-11-19; built in M1.11, `docs/migrate/M1_11_REPORT.md`
- v2.0: Andrew's Review 9 of PR #158 at `b107da57`, and M's ruling of 2026-11-18 to take every recommendation; built in M1.10, `docs/migrate/M1_10_REPORT.md`
- Andrew's notes, relayed by M, 2026-11-02 (Y1-Y6); M's rulings, 2026-11-02 (Y6 burn, Y7 Safe)
- M1.2 Portal 9 step-0 finding: AF-100 / J10, commit `c3981e95`, spec v2.32
- v1.3 and earlier: `docs/migrate/`; measurements: `docs/migrate/M1_1_REPORT.md`, `M1_2_REPORT.md`
- v1.9: M's rulings of 2026-11-15 (DD1 to DD5), built in M1.8, `docs/migrate/M1_8_REPORT.md`
- v1.8: M's rulings of 2026-11-04, hand-off pack `ARGUS_HANDOFF_PACK_2026-11-04/05_M_RULINGS.md` (restated in its `04_ARGUS_MIGRATE.md` §10); the M1.6 report's §8 and §9; round 8, `docs/portal9/audit/round8/ROUND8_FINDINGS.md`; the owner's acceptance of C5, 2026-11-08; `docs/migrate/R8_FIXES.md`
