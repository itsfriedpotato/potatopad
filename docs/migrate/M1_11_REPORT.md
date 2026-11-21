# Argus Migrate M1.11: Review 10 (HH2, HH3, HH4 and the dead-address ruling)

Branch `feat/argus-migrate-m18`, from `86d8a10c` (pushed; PR #158 into `arc-chain`; the head Andrew's Review 10 reviewed). Spec: `docs/migrate/ARGUS_MIGRATE_PRD_FINAL_v2.1_2026-11-20.md` (PRD v2.1; v2.0 is unchanged). Hand-off: `outputs/argus/ARGUS_MIGRATE_HANDOFF_2026-11-20.md` (v3.2), outside the repo.

**NOT READY FOR LAUNCH.** C2 is open (HH4). `ArgusMigration.sol` changed (HH3), so it needs a new contract audit round before anything is deployed.

| Measured | `86d8a10c` | after M1.11 |
|---|---|---|
| `shasum -a 256 contracts-migrate/src/ArgusMigration.sol` | `d2aa158d6c7da35866b72187517a701406c856e6221bcf7b875c75110947fcbb` | `fc2b0960da71989185d11daef56c4352d40860efb1487e9b02ed3bd1364edead` |
| runtime bytes (`forge build --sizes`) | 14,834 | 16,762 (EIP-170 margin 7,814) |
| creation bytes | 16,587 | 18,515 |

`tools/migrate-checks/src/argus-migration.pin.json` is regenerated from the new build (`scripts/pin-migration-code.ts`). Nothing was deployed or broadcast to a real chain, no key was used, nothing was pushed. Mainnet was read only through `ARC_RPC_URL`, behind the tools' loopback relay; the URL is in no file.

## 0. What the earlier, unpushed M1.11 run built, and how it was reworked

The first M1.11 run (ruling HH1 of 2026-11-19, superseded) left 17 local commits, `b7e46e99` to `11dc7c30`. It built a configurable fee through one module, `tools/migrate-checks/src/fee.ts`, with these HH1 rules: `feeBps` required with no default (`FEE_NOT_STATED`), out of range `FEE_ABOVE_CAP` or `FEE_INVALID`, a waived plan naming a wallet `FEE_WAIVED_BUT_STATED`, step 7 at 0 `FEE_WAIVED`, `--announced-fee-bps` after step 3 (`FEE_NOT_ANNOUNCED`, `FEE_CHANGED`), a no-dust spend rule at 0 only (`checkWaivedSpend`), a required `VITE_FEE_BPS`, and KAIRO's fee as open item O17, which HH2 closes: KAIRO's fee is 0. Its three audit rounds reviewed that HH1 code (section 5). Its report counted forge 222, tools 333, page 105 and Playwright 23; those were HH1-era counts and are replaced by section 6.

This session kept the module, its consumers, `check:fee`'s stamp and the zero-fee USDC-out checks (`checkNoUsdcOut`, `--ack-usdc-out`), and reworked the rest to HH2 (section 2). Every HH1-era name above survives only here and in PRD v2.1's labelled history.

## 1. Owner rulings (verbatim in PRD v2.1 and the hand-off)

- **HH2 (M, 2026-11-20):** the migration fee is configurable and the baseline is 0; KAIRO launches at 0. Supersedes R10-01's fixed constant; one module is the only source of the fee rules, and a stale plan cannot silently bring a fee back. **O17 is closed: KAIRO's fee is 0.**
- **HH3 (M, 2026-11-20):** C1 is fixed with Andrew's design: balance checkpoints, the limit is the minimum, the contract enforces it.
- **HH4 (M, 2026-11-20):** C2 is open. The late-claim payout path, penalty (2,500 bps) and swap route are unchanged.
- **Dead address (owner ruling 2026-11-20):** the snapshot and every checkpoint skip dEaD's balances and LP positions; no credit, its KAIRO in the pool counts as excluded, no stop, not reported unexplained.

## 2. HH2: the configurable fee at baseline 0 (no contract change)

`tools/migrate-checks/src/fee.ts` is the only definition: `DEFAULT_FEE_BPS = 0n`, `MAX_FEE_BPS = 500n`, `EXAMPLE_PAID_FEE_BPS = 250n` (proofs, e2e and demo paid case only), `feeOf`, `launchSpendOf`, `isFeeWaived`, `feeBpsFromJson` (absent is 0), `feeBpsFromText` (the required flag), `feeBpsFromSetting` (`VITE_FEE_BPS`, unset is 0), `feeTermsOf`, `feeHeadline`, `checkFeeBpsFlag`, `requirePaidFee`. Codes: `FEE_BPS_OUT_OF_RANGE`, `FEE_BPS_REQUIRED`, `FEE_BPS_MISMATCH` (naming both values), `FEE_FIELDS_AT_ZERO`, `FEE_IS_ZERO`, `FEE_WALLET`, `FEE_WAIVED_USDC_OUT`. Every tool that spends or checks the Safe's USDC (`check-launch`, `build-launch` except `--mine-salts`, `plan-step10` except `--preflight`, `bundle-sell`, `sell-floor`, `g2-recovery`) takes `--fee-bps` and prints `MIGRATION FEE: <n> bps (<pct>%)` first. One spend rule at every fee: `USDC_NOT_FROM_SALE` (nothing below, $1 above unless stated) and `DEV_BUY_SHORT` ($1 below unless stated). At 0 there is no step 7 and `readFeePaid` is skipped.

| Requirement | Test |
|---|---|
| No fee rate outside the module (tools/src, rehearse-live, measure-z3, migrate-web src, e2e, demo, scripts; ≥60 files; two allowed lines are v1.0's historical table) | `tools/migrate-checks/src/fee-consumers.test.ts` "no hard-coded fee rate…", "the grep catches a planted fee rate" |
| Every consumer computes the same spend (0, 1, 250, 500 bps × 6 proceeds) | `fee-consumers.test.ts` "every consumer computes the same launch spend…" |
| `--fee-bps` required, mismatch, range | `fee.test.ts` "HH2 anti-stale…", "--fee-bps text is required…", "feeBps from the plan…" |
| First line | `fee.test.ts` "the printed percentage and the first line" |
| At 0: `FEE_FIELDS_AT_ZERO`, `FEE_IS_ZERO` | `fee.test.ts`; `check-launch-lib.test.ts` "HH2: absent feeBps is 0…" |
| Spend arithmetic at 0 and 250 (kills the surviving mutants at `86d8a10c` `check-launch-lib.ts:352`, `:353`, `:369`) | `check-launch-lib.test.ts` "HH2: saleDifferenceFor at 0 and 250 bps…" |
| `DEV_BUY_SHORT` at 0 within $1 | `own-launch.test.ts` "HH2: the launch must spend…" |
| Page: "No migration fee is taken from the USDC the sale recovers." at 0; never "Argus takes no fee"; no buy-tax dollar figure | `migrate-web/src/lib/wording.test.ts`; e2e "HH2: built with the default fee (0)…" |
| `/team`: no step-7 row at 0 | `team.test.ts` "HH2: /team shows the fee…"; e2e team "HH2: team view at the default fee (0)…" |
| `VITE_FEE_BPS` defaults to 0 | `config.test.ts`; `fee-check.test.ts` |
| Proofs at 0 and 250 | prove:fee (32), prove:build-launch, prove:check-launch, prove:own-launch, prove:audit-fixes; forge `test_fork_fullMigration_*` (0) and `test_fork_fullMigration_feeBps250` |

## 3. HH3: C1, the late-claim eligibility limit (contract change)

**Contract API** (`contracts-migrate/src/ArgusMigration.sol`):
- `addEligibilityRoot(bytes32 root, uint64 checkpointBlock)`: owner only; every phase but Burned and Cancelled, and in Claiming only before `burnAt` (`ClaimWindowClosed`); `root ≠ 0` (`ZeroRoot`); at most `MAX_ELIGIBILITY_ROOTS = 8` (`TooManyEligibilityRoots`); `snapshotBlock ≤ checkpointBlock < block.number` (`CheckpointBeforeSnapshot`, `CheckpointNotPast`); `openDeposits` refuses a snapshot block after a checkpoint added in Created. Append-only: `eligibilityRoots(i)` has no setter. Emits `EligibilityRootAdded(index, root, checkpointBlock)`.
- Leaf: `keccak256(bytes.concat(keccak256(abi.encode(ELIGIBILITY_TAG, rootIndex, account, amount))))`, `ELIGIBILITY_TAG = keccak256("ArgusMigration.eligibility.v1")`.
- `lateDepositAndClaim(amount, snapshotBalance, proof, EligibilityProof[] eligibility, minUsdcOut, minNewOut, deadline)`: `NoEligibilityRoot`; the snapshot proof first (`InvalidProof`); one `(amount, proof)` per root in root order (`EligibilityProofCount`, `InvalidEligibilityProof(i)`); `limit = min(snapshot, every checkpoint)`; `ExceedsEligibleBalance(limit, alreadyDeposited, requested)`.
- `eligibilityRootCount()`, `lateClaimLimit(holder, snapshotBalance, proof, eligibility)` returning `(limit, alreadyDeposited, available)`.
- Unchanged: on-time deposits, the payout, the penalty, the swaps, `burnAll`, `cancel`, `cancelStale` (HH4). 7 new errors, 51 in the ABI.

| Requirement | Test (`contracts-migrate`) |
|---|---|
| auth, zero root, event and storage, append-only, cap 8, future block, before snapshot, Created then openDeposits, phases | `test/ArgusMigration.eligibility.t.sol` `test_HH3_add_*` (9), `test_HH3_tagIsTheContracts` |
| on-time deposits not held to checkpoints | `test_HH3_onTimeDepositIgnoresCheckpoints` |
| `NoEligibilityRoot` | `test_HH3_late_noRootRefused` |
| the minimum across 1, 2 and 3 roots; a checkpoint above the snapshot can't raise it | `test_HH3_late_oneRoot_…`, `_twoRoots_…`, `_threeRoots_…`, `_checkpointAboveSnapshotDoesNotRaise` |
| a zero leaf | `test_HH3_late_zeroLeaf_claimsNothing` |
| a snapshot proof replayed as a checkpoint proof | `test_HH3_late_snapshotProofReplayedAsCheckpointRefused` |
| root-index swap (order, and index 0's tree uploaded at index 2) | `test_HH3_late_rootIndexSwapRefused` |
| a partial on-time depositor gets exactly the rest | `test_HH3_late_partialOnTimeDepositor_getsExactlyTheRest` |
| repeated late claims can't pass the limit; a later root lowers only what is left | `test_HH3_late_repeatedClaimsCannotExceedTheLimit`, `_laterRootOnlyLowersWhatIsLeft` |
| proof count, wrong amount, someone else's leaf, snapshot proof checked first | `_proofCountMustMatch`, `_wrongAmountRefused`, `_someoneElsesLeafRefused`, `_snapshotProofStillRequired` |
| the payout is unchanged | `test_HH3_late_payoutUnchanged` |
| the limit is the minimum, fuzzed | `testFuzz_HH3_limitIsTheMinimum` |
| the tool's leaf is the contract's (24 tool-built leaves, 4 zero) | `test/EligibilityParity.t.sol` (fixture from `tools/migrate-snapshot/scripts/eligibility-fixture.ts`) |
| **Arc fork, real pools:** dave sells all before the sale and erin half, both buy back after; dave is capped to 0 and erin to half; carol, who held through, is unaffected. dave bought back 182,979,613 KAIRO with the USDC from his 5,000,000 | `test/fork/Portal9Migration.fork.t.sol` `test_fork_C1_dumpBeforeTheSale_buyBackAfter_isCappedByTheCheckpoint` |

The pre-HH3 suites keep their meaning with a neutral checkpoint (`test/utils/MigrationTestBase.sol` `_addNeutralRoot`); the invariant handler uploads one before `depositNewToken`, and its campaign still makes about 2,765 successful late claims per run.

**Tools.** `tools/migrate-snapshot`: `npm run checkpoint` (`src/checkpoint.ts`, `src/checkpoint-lib.ts`); the credit rules moved verbatim into `src/credit.ts`, which the snapshot and the checkpoint share; every snapshot address gets a leaf, zero allowed; byte-identical output; `src/checkpoint.test.ts` (16: reproducibility, the dEaD skip, zero leaves, an LP-held balance, deposited + lateDeposited, OZ parity). `tools/migrate-checks`: `src/eligibility.ts` (shared with the page; `eligibility.test.ts`, the leaf pinned against `cast`); `src/eligibility-root.ts` (the Safe's `addEligibilityRoot`: `--json`, `--verify-tx`, fork simulation, the forked contract's own `lateClaimLimit` on sample accounts, the `safeTxHash`); `plan-step10` refuses step 9 until the first root is on chain at the sale's block (`NO_ELIGIBILITY_ROOT`, `CHECKPOINT_NOT_SALE_BLOCK`; read at the head); `late-quote --holder --snapshot --checkpoint` holds the amount to the same limit (`LATE_LIMIT`); `rehearse:live` runs step 6a for real and a capped attacker (section 6). The proofs that aren't about the checkpoint get a stub root written into storage at the sale's block (`scripts/checkpoint-stub.ts`; no transaction, so no USDC-as-gas moves).

**Page.** `migrate-web/src/lib/eligibility.ts` (`lateLimit`, `checkpointUrl`, the two exact sentences), `src/lib/reads.ts` (the roots at the same block), `src/views/Holder.tsx` (`checkpoint-<i>.json` beside `proofs.json`, each held to the on-chain root; "You can late-claim up to <limit> KAIRO" with one sentence; "Late claims open after the team publishes the pre-sale balance check." before any root; "Keep your KAIRO in your snapshot wallet until the migration sale. Moving or selling it before then lowers what you can late-claim." on the deposit form and in the warnings; one proof per root sent), `src/lib/errors.ts` (51 errors). Tests: `src/lib/eligibility.test.ts` (4), `src/lib/reads.test.ts`; e2e "HH3: before any balance check…", "HH3: a holder who moved KAIRO away…; the honest holder isn't", "HH3: a tampered checkpoint file is refused".

**Runbook.** Step 6a, between the sale and step 9; the Safe's nonce sequence: sale, `addEligibilityRoot`, [the fee, only above 0], the USDC approval, the launch, the new token's approval, `depositNewToken` (PRD v2.1 §5, hand-off §5).

## C2. The seam (HH4: nothing implemented)

`_lateLimit` is separate from the payout and runs first; C2 changes only what happens after `credited` is accepted. Andrew's recommended fix is a late reserve at the on-time rate less 25%.
- **Contract:** `lateDepositAndClaim` (after the `ExceedsEligibleBalance` check), `_buyAndPay`, `_sellOldTokens`, `uniswapV3SwapCallback`, `unlockCallback` (a reserve pays at a fixed rate, so the swaps may go), `depositNewToken` (the reserve beside `outstanding` and `MAX_INITIAL_SURPLUS_BPS`), `burnAll` (option A returns penalties and unclaimed reserve to on-time depositors at day 90), `claim` and `entitlementOf` (a day-90 share), `totalPenaltyHeld`, `latePenaltyBps`, `LateClaimed`, invariants R-10 and §2.4 items 6 to 9.
- **Forge tests:** `ArgusMigration.late.t.sol` (all), `ArgusMigration.eligibility.t.sol` `test_HH3_late_payoutUnchanged`, `ArgusMigration.fuzz.t.sol` `_latePhase`, `ArgusMigration.unit.t.sol` late and reentrancy cases and the `depositNewToken` surplus cases, `invariant/MigrationHandler.sol` `lateDepositAndClaim` and `_settleLate` with the invariants, `fork/Portal9Migration.fork.t.sol` late tests, `fork/ArgusMigration.fork.t.sol` `_claimAndLate`, `MerkleParity.t.sol` late case.
- **Tools:** `late-quote-lib.ts` `quoteLateClaim`, `late-quote.ts`, `step10-plan.ts` `computePlan`, `plan-step10.ts`, the dev-buy sizing in `build-launch` and `check-launch` (option A buys the reserve; the 70% supply rule), `rehearse-live.ts`'s late range, `measure-z3.ts`, `prove-late-quote.ts`.
- **Page:** `Holder.tsx` `LateClaim`, `src/lib/late.ts`, `wording.ts`, `VITE_LATE_RANGE_TEXT`.
- **Unchanged under either option:** the eligibility roots, the limit, `eligibility-root`, `checkpoint`, and their tests.

## 4. Every other Review 10 finding

| ID | Fix | Proof |
|---|---|---|
| R10-02 | rehearse:live re-run at 32,112,712 with `--fee-bps 0` (section 6); `plan-step10`'s supply share is 80.75% to 91.29% at 0%, the late range 1.09% to 9.52%; the page's buy-tax figure dropped; screenshots regenerated. The runs at 32,119,482 and with `--fee-bps 250` are deferred (section 6) | section 6 |
| R10-03 | `classify-holders --snapshot <folder>` reads snapshot.csv and excluded.csv too and labels every row it wasn't given (EXCLUDED, INCLUDED WITH NO CODE, NOT A HOLDER); `0x50Cb023F47433D4089949c44DB29cE5348585c57` comes out included | `classify-holders.test.ts` "R10-03: …0x50Cb comes out included", "…the folder's files must be from one run" |
| R10-04 | the page refuses an absolute head age over 60 s and names both causes; the e2e and demo clocks follow the fork | `late.test.ts`; e2e "R10-04: a head more than 60 s off…" (both directions) |
| R10-05 | the late claim checks the head before `approveExact`; after a mined approval, each refusal says it stands | `Holder.tsx`; e2e late-claim cases |
| R10-06 | rehearse:live prints `VITE_LATE_RANGE_TEXT`, `VITE_CARRY_OVER_TEXT` and both `*_MEASURED_AT`, and writes `page.env` | section 6 |
| R10-07 | `POOL_UNEXPLAINED` names the unvaluable token ids, says the figure is direct transfers plus unvaluable positions, that an owner ruling comes first and that LP is credited 0 (snapshot, `open-check`, `explain-pool-inflow.ts`) | `checkpoint.test.ts` "R10-07…"; `open-check-lib.test.ts` "R10-07…" |
| R10-08 | `sell-floor --floor-bps` (tighten-only, bundle-sell's parser); `--multi-send` with a builder file under `--verify-tx` | `sell-floor-lib.test.ts` (3), `bundle-sell-lib.test.ts` `namedMultiSend`; prove:sell-floor |
| R10-09 | re-encoded-file and other-nonce cases in prove:bundle-sell and prove:sell-floor; one head-age rule (`src/head-age.ts`: older than 60 s is stale) with boundary tests; a verified deadline is judged at the head | `head-age.test.ts` (4), `bundle-sell-lib.test.ts` R10-09; prove:bundle-sell (24), prove:sell-floor (55) |
| R10-10 | `safeTxGas` bounded by max(floor(S×64/63), S+2,500) + 500 + 300,000 ≤ 16,777,216, so ≤ 16,219,268 | `safe-tx.test.ts` R10-10 (2) |
| R10-11 | "and M has decided Q1" removed; O16 and the tools README closed by GG6 | PRD O16 |
| R10-12 | the build hash is published after every build with its date and commit | `migrate-web/README.md` "Publish the build's hash"; hand-off |
| R10-13 | the hand-off's §5 is the runbook of record; PRD §5 aligned (step 6a, step 7 only above 0, `--fee-bps`, `--ack-usdc-left`, build-launch, the nonce sequence) | PRD §5 |
| R10-14 | porting rules 8 to 11 (the 60 s check before quote and send, the account re-read before a send, the contract-holder panel's rule, the late limit) | `migrate-web/README.md` |
| R10-15 | tools README `:158`, `:164` (GG2), `:39` (prove:open-check has 75 cases at HEAD), `:20` | `tools/migrate-checks/README.md` |
| R10-16 | build-launch runs check-launch's checks through one shared `src/launch-fork-check.ts` | `launch-fork-check.test.ts` (5) |
| R10-17 | `--mine-salts` needs only the Safe, name, symbol, quote and taxes (`parseSaltPlan`) | `build-launch-lib.test.ts` R10-17; prove:build-launch |
| R10-18 | the 3,600 s deadline runs from build-launch's read: documented in its header, output, README and `fork-sim.ts` | `build-launch-lib.test.ts` R10-18 |
| R10-19 | `--nonce` removed; `--approve-builder-json` for the approval | `build-launch-lib.test.ts` R10-19 |
| R10-20 | proofs send at most 16,777,216 gas (`prove-step10.ts:81`, `:87`; `prove-open-check.ts:103`) | the proofs |
| R10-21 | the tools hold the durations to exactly 1,209,600 / 7,776,000 / 2,592,000 on Arc; a test reads them from the deploy script; the e2e fixture and the Arc-fork proofs moved to the pins | `migration-checks.test.ts` |
| R10-22 | classify-holders refuses unknown class text; EIP-7702 code compared case-insensitively | `classify-holders.test.ts` R10-22 (2) |
| R10-23 | the orphan-mint refusal (`ORPHAN_MINT`) cites AR-14's same-block rule; the snapshot README explains it | `checkpoint.test.ts` R10-23 |
| R10-24 | `--ack-pool-unexplained-raw` normalised before it is written; open-check accepts only that form | `checkpoint.test.ts`, `open-check-lib.test.ts` R10-24 |
| R10-25 | the panel re-reads on every Show; the wrong-checksum sentence is reachable (strict check) | `contract-holder-offer.test.ts` R10-25 |
| R10-26 | `check:ages` compares real paths, so it runs through a symlink | `scripts/check-ages.mjs` |
| R10-27 | `/team` flags a stripped symbol; the parseArgs test parses each `/team` command with the tool's own options in strict mode | `team.test.ts` (2) |
| R10-28 | `contract-holder.test.ts` reads the newest PRD | `contract-holder.test.ts` |
| R10-29 | AA2's "the sell floor's 5% limit stays" marked superseded | PRD v1.6 table and v1.8 list |
| R10-30 | `rehearse:live --move-safe-usdc-out` dry-runs X = 0 | rehearse-live.ts (not exercised by run 1; section 7) |
| R10-31 | the column is FDV (spot price × 1,000,000,000 supply) | rehearse-live, PRD §4 |
| R10-32 | the late claim's deadline never passes `burnAt` | `Holder.tsx` |
| Dead address | `tools/migrate-snapshot/src/credit.ts`; open-check counts `otherLp.deadDirectPositions` in the pool's account | `checkpoint.test.ts` (4), `open-check-lib.test.ts` "dead-address ruling…" |
| Hand-off accuracy | push state, the `012ed108` citation, the Safe in full, no unreviewed-commits note, the gas share 67.817% in both places | hand-off header |

## 5. Audit rounds, by the ruling they reviewed

| Ruling reviewed | Rounds | Result |
|---|---|---|
| **HH1** (the first M1.11 run, before this session) | tools 3, page 3 | tools 2 M, then 1 M, then 1 M (conditional); page 1 M, 1 M, 1 M; each Medium fixed with a fail-before test. These reviewed HH1 code; the parts HH2 kept (the module, `checkNoUsdcOut`, `--ack-usdc-out`, `check:fee`) were reviewed there, the parts HH2 changed were not |
| **HH2, HH3, Review 10 lows (this session)** | **0** | **No independent audit round was run in this session.** The contract change needs Andrew's new audit round; the tools, page and documents need the two-round adversarial review the repo's rule asks for before hand-off |

## 6. Runs and counts

**From clean, at HEAD `378ce42f` (+ only `scripts/rehearse-live.ts` uncommitted, which no gate below imports):**

| Gate | Count |
|---|---|
| `forge clean && forge test` (ARC_RPC_URL set; 16 suites, the 5 fork suites included) | 254 passed, 0 failed, 0 skipped (fork lane: 26 tests in 5 suites) |
| `tools/migrate-checks` `npm test` / `npx tsc --noEmit` | 371 passed, 0 failed / clean |
| `tools/migrate-snapshot` `npm test` / `npx tsc --noEmit` | 69 passed, 0 failed / clean |
| `migrate-web` `npx vitest run` / `npm run build` | 112 passed in 21 files / built |
| Playwright e2e | 27 passed, 0 failed, 0 skipped (6.8 min), at `378ce42f`; an earlier run of the same source also 27 of 27 (7.6 min) |

**Proofs, all at `378ce42f`:** every one passed.

| Proof | Result |
|---|---|
| `prove:local` | PROOF PASSED (G2 confirm, not-determinable and refute; G1 counts on a known population; exit 1 with no URL; no URL leak) |
| `prove:step10` | 51 cases |
| `prove:sell-floor` | 55 cases |
| `prove:late-quote` | 14 cases |
| `prove:own-launch` | 50 cases |
| `prove:build-launch` | 34 of 34 |
| `prove:bundle-sell` | 24 of 24 |
| `prove:check-launch` | 66 of 66 |
| `prove:audit-fixes` | 20 of 20, run alone. In the batch run it was 19 of 20: case B-L-7 timed out waiting for a transaction receipt while rehearse:live and Playwright were running on the same machine. Rerun alone with no other fork running, it passed with no code change |
| `prove:fee` | 32 of 32 |
| `prove:open-check` | 75 cases |

**rehearse:live run 1** (Arc block 32,112,712, `--fee-bps 0`): **REHEARSAL PASSED**, exit 0, at `378ce42f` + the harness as committed in `68153f05`. The launch used 11,372,288 gas, 67.78% of Arc's cap. This is the third attempt at the same block:

1. The first run PASSED, but it predated the HH3 attacker in the harness, so it is not the run of record.
2. Run 1b ran the attacker; the attacker's checks all passed, and section 13's money check failed because it counted only the honest late claim's payout and penalty. Harness fix (in `68153f05`): the attacker's payout and penalty are measured and reconciled.
3. Run 1c PASSED, every section. The HH3 lines: `0x4e35dF79638dD38576D46C9Ae7e16905c596C7F1` moved 9,033,817.39 KAIRO away before the sale and got it back after; its late claim of its whole 12,045,089.86 reverted; `late-quote --holder` refused `LATE_LIMIT` (up to 3,011,272.46, the min of its snapshot and its checkpoint); its late claim of exactly the 3,011,272.46 it kept passed, paying 652,093.01 new tokens with 217,364.34 penalty kept. New tokens reconcile to the raw unit: 863,780,835.40 deposited + 7,422,003.30 bought late (two late claims) = on-time claims + 5,566,502.47 paid late + 1,855,500.82 burned at day 90. The Safe executed 7 transactions (nonce 23 to 30); its owners, threshold, modules, fallback handler, guards and singleton are unchanged.

Measured by run 1c (the first run's figures are the same): snapshot 1,339 holders, 785,037,066.05 KAIRO depositable, root `0x0e5b9082…a6e3c`; 5 depositors, 159,477,833.68 KAIRO; the sale paid 16,211.09 USDC, all of it into the launch (fee 0); the launch used 11,372,288 gas, 67.78% of the cap; the Safe held 86.37% of supply. Turnout table at 0%: new supply to depositors **80.75%** (10%) to **91.29%** (100%); a late claim of 1,000,000 KAIRO pays **9.52%** (10%) to **1.09%** (100%) of the on-time rate; carry-over $10.7k to $26.8k; the dev buy's buy tax $107.25 to $268.04. The page's texts (R10-06): `VITE_LATE_RANGE_TEXT=about 1.09% to 9.52% of the on-time rate per KAIRO, from 10% to 100% turnout`, `VITE_CARRY_OVER_TEXT=about $10.7k (10% turnout) to $26.8k (100% turnout) of USDC carries over into the new token's dev buy`, both `2026-11-19T21:01Z`.

**Deferred to the C2 session:** `rehearse:live` at block 32,119,482 and once with `--fee-bps 250`. C2 (Andrew's recommended fix: a late reserve at the on-time rate less 25%) changes every late-claim figure, so these runs come after it.

**The end-to-end deploy and late-claim flow on one fork** (deploy through the script, deposit, withdraw and sale, the checkpoint at the sale's block, the root uploaded through the Safe, `depositNewToken`, on-time claims, one honest late claim, one capped attacker late claim) is rehearse:live run 1's second pass (step 6a and step 10); the same flow on the real pools is the forge fork test `test_fork_C1_…`.

## 7. Not proven

- **The checkpoint is the balance at the end of the sale's block.** A holder who sells in the sale's block before the sale transaction and buys back after it in the same block keeps a full limit. The next session moves the checkpoint to each address's lowest balance up to the sale's first transaction (Andrew's recommended fix).
- C2's payout (HH4).
- The new contract has had no audit round; nothing in this session was independently audited (section 5).
- The dEaD direct-position valuation (the pool's own `burn`, read from dEaD) has not run against a real dEaD position; none was read.
- `rehearse:live --move-safe-usdc-out` (R10-30) exists and typechecks, but no run used it.
- The proofs that run `plan-step10` use a storage stub for the eligibility root (`scripts/checkpoint-stub.ts`); the real upload path is proven by rehearse:live run 1 and the forge tests.
- open-check takes the snapshot's figure for dEaD's direct positions inside the pool's account sum; it does not re-value each position.
- The `--block` path of `plan-step10` reads the roots at the head, by design (the root must exist when `depositNewToken` executes).
- No real Safe signature has been made (unchanged from M1.10).

## 8. Commits

After `86d8a10c`, this session's (HH2/HH3/Review 10), oldest first:

- `009a55c9` tools, page: HH2, the migration fee is configurable with baseline 0 (KAIRO: 0)
- `f906827e` contract, tools, page: HH3, C1's late-claim eligibility limit (balance checkpoints)
- `378ce42f` tools, page: Review 10's other findings (R10-03 to R10-32)
- `68153f05` tools, docs/migrate/ui: rehearse:live under HH2/HH3; screenshots regenerated
- this report, PRD v2.1 and SESSION_LOG.md (the documents commit)

The HH1-era commits before `009a55c9` (`b7e46e99` to `11dc7c30`) are section 0's history.
