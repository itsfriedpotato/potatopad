# Argus Migrate session log

> Moved here 2026-11-08 from the root SESSION_LOG.md, where the #157 merge had appended it (the root file is frozen, contracts-portal9/Makefile session-log). Entries unchanged.

## 2026-11-02: Argus Migrate M1

Built `contracts-migrate/` (ArgusMigration, tests, deploy script), `tools/migrate-snapshot/` and `tools/migrate-checks/` on `feat/argus-migrate`, per the final PRD. Full report: `docs/migrate/M1_BUILD_REPORT.md`.

- Tests: 149 passed, 0 failed, 2 skipped. The 2 skipped are the fork lane: ARC_RPC_URL was unset, so real KAIRO, G1 and G2 were not measured.
- Self-review: no High, 1 Medium (fixed), 8 Low (L-7 fixed, L-1 checked against the Portal 9 token, the rest logged). The PRD's two-round audit gate is still open.
- Blocked on: an RPC URL, and Tolly's factory and FeeLocker addresses.
- Nothing deployed, broadcast or pushed.

## 2026-11-02: Argus Migrate M1.1

Measured real Arc for the first time, fixed round-2 audit findings and added ruling V3's bounds. Full report: `docs/migrate/M1_1_REPORT.md`.

- **M1 is not ready to push.** The PRD file named v1.1 is byte-identical to v1.0, so rulings V1, V2, V4 and V6 were never seen. One Medium (F-1) stays open until runbook step 10 gets its text.
- Tests: 157 passed, 0 failed, 0 skipped, including 6 fork tests on real KAIRO. M1's 38 mutants: 38 killed.
- G2 at block 29,194,401: 3 of 4 assumptions refuted. The factory is the shared Uniswap V3 one; the position stops at tick 198,000; a sell burns nothing itself and the locker later burns 0.8325%. FeeLocker confirmed at `0xE20E4297759597Da75c8998EE76Ec900600aD920`.
- Recovery: net 24,671 to 47,180 USDC, 7 to 9% below the PRD. Runbook step 6's minimum-out can't work at any participation level.
- G1: N+1 shares N's timestamp 49.28% of the time (93.0% if N is first in its second, 4.4% if not).
- Round 2: 0 High, 2 Medium, both addressed. The surplus bound moved from 50% to 20% and needs a ruling.
- 36 contract holders with 14.98M KAIRO remain unidentified, so no KAIRO root can be published.
- Nothing deployed, broadcast or pushed.

## 2026-11-02: Argus Migrate M1.2

Installed the real PRD v1.1 and v1.2, audited the rulings, built the step-10 planner and step-6 sell floor, and classified the 36 unidentified holders. Full report: `docs/migrate/M1_2_REPORT.md`.

- **Ready to push, with one runbook gap:** step 9 leaves the buy-in on the operator, and no step moves it to the Safe. The planner refuses that state, but the PRD needs the step.
- Contract source unchanged: `d6527548...`.
- Tests: 163 passed, 0 failed, 0 skipped, including 12 fork tests. `migrate-checks` local proof failed once in 5 runs under load, on an anvil wall-clock assertion.
- `plan-step10` closes F-1 by process (W2): 25 of 25 proof cases. A rate can still be too low through a stated `topUpLater`, or by up to about 41% with `--operator` typed wrong and tokens elsewhere. Both are in the README.
- `sell-floor`: printed calldata swapped at 3 sizes on a fork through SwapRouter02; `minOut` + 2% reverted at all 3.
- W6: 7 proven pools now excluded, launcher back in, zero ambiguous. 1,352 holders, 832,244,334.05 KAIRO, self-check PASS.
- Two audit rounds on the new tools: 1 High and 4 Mediums, all fixed.
- Nothing deployed, broadcast or pushed.

## 2026-11-02: Argus Migrate M1.3

Moved late claims into the contract per PRD v1.4 (Y6), ran the whole migration on the real Portal 9 line, and added `late-quote`. Full report: `docs/migrate/M1_3_REPORT.md`.

- **Ready to push.** Two fresh audit rounds on the new source: 0 High, 0 Medium in both, and no finding changed the contract or script.
- Tests: 213 passed, 0 failed, 0 skipped, including 19 fork tests, 7 of them on the real Portal 9 line from pinned bytecode at `da459cd1`.
- On the fork, 800M KAIRO recovered 48,191 USDC, and the opening buy took 94.83% of supply without latching the bond. The first public swap does latch it.
- A late claim pays about 0.41% of the on-time rate, not the PRD's "roughly 1%". Gas about 450,000 on real USDC.
- `late-quote` matched real swaps to the raw unit at 3 sizes in both pool orientations, on `arc-anvil` with Arc's real USDC.
- Invariants 1 to 9: 1,382,400 calls, 11,182 real late claims. Mutants: 125, with 1 that can't be killed.
- Open: `ARC_PORTAL` isn't pinned, so Arc deployment refuses. R-5 accepts a stranger's launch if signed. Y7's "creator of record" doesn't match Portal 9.
- Nothing deployed, broadcast or pushed.

## 2026-11-03: Argus Migrate M1.4

Built Z2's own-launch check, ran the operator-tool audits (Z4) and re-measured Z3, per PRD v1.5. Full report: `docs/migrate/M1_4_REPORT.md`.

- **Ready to push, not ready to launch.** Contract source unchanged: `d2aa158d...`. Tests: 213 passed, 0 failed, 0 skipped, including 19 fork tests.
- Z2 proven on a fork with real Safes (v1.3.0, v1.4.1, v1.5.0) and the real Portal 9 line: `prove:own-launch` 49 of 49.
- Audits took four full rounds and a narrow fifth: 2 Highs and 14 Mediums, all closed or, for the unpinned Portal, printed and gated. Round 2's High let a forged migration take every new token. The last commit has had no fresh review.
- Launch gate: `ARC_PORTAL` needs O6. Until then a stub Portal naming the Safe would pass, and every tool's output says so.
- `sell-floor` now bounds a sell ahead of the read to 5% instead of nothing; 4M KAIRO ahead still costs $2,123 on the 50% row.
- Z3 at block 29,311,021: late claims pay about 3.5 to 3.9% of the on-time rate at d = 10%, 0.79 to 0.81% at 50%, 0.40% at 100%. PRD's 0.41% is the 100% figure.
- Nothing deployed, broadcast or pushed.

## 2026-11-03: Argus Migrate M1.5

Built AA3's `check-launch` and AA2's `bundle-sell`, per PRD v1.6, and ran the audits. Full report: `docs/migrate/M1_5_REPORT.md`.

- **Not ready to push.** Audit stopped at M's cap of 4 rounds, and round 4 found 3 Mediums. Each has a fix and a proof case, with no fresh review. Its M-1, a reverted batch staying replayable until its deadline, is reduced, not closed.
- Rounds, High and Medium: 1 and 2, 0 and 2, 0 and 4, 0 and 3. No auditor got exit 0 on a wrong recipient, operation, value, terms hash, lanes or minimum-out.
- Contract source unchanged: `d2aa158d...`. Tests: 213 passed, 0 failed, 0 skipped, including 19 fork tests. Unit 121 and 12. `prove:check-launch` 59, `prove:bundle-sell` 17, `prove:audit-fixes` 20.
- Curve math matched the real pool to the raw unit, in both orientations. The whole path from the bundled sale through the launch to `PLAN OK` ran on the fork through a real 2-of-2 Safe.
- Changed beyond the two tools, from findings: `own-launch`, `plan-step10`, `migration-checks`, `late-quote`, one test mock.
- For M: `--ack-wider-floor-bps` departs from W3; a narrow round 5; the fee's destination; whether Safe's web app supports chain 5042.
- Nothing deployed, broadcast or pushed.

## 2026-11-03: Argus Migrate M1.6

Ran BB1, BB2 and BB3, per PRD v1.7. Full report: `docs/migrate/M1_6_REPORT.md`.

- **Not ready to push.** Round 6, the last allowed, found 1 Medium. It has a fix and a proof case, commit `e3501d75`, with no fresh review.
- Rounds, High and Medium: 5 was 0 and 1, 6 was 0 and 1. Both Mediums were about `--verify-tx` and a stranger's KAIRO reaching the migration. The second was in the fix for the first.
- BB1: the flag is gone, any input widening the floor is `FLOOR_TOO_WIDE`, and `--verify-tx` lost a drift allowance that let a floor sit 2% under the pool. Any buy before a co-signer verifies now refuses a default batch.
- BB2: `feeWallet` and `feeTx` in the plan, `check-launch --step7` and `--fee-expected`, and the launch reads step 7's receipt. No flag gets past it.
- Contract source unchanged: `d2aa158d...`. Tests: 213 passed, 0 failed, 0 skipped, including 19 fork tests. Unit 127 and 12. `prove:fee` 25, `prove:check-launch` 59, `prove:bundle-sell` 17, `prove:audit-fixes` 20, `prove:own-launch` 49, `prove:sell-floor` 34, `prove:late-quote` 13, `prove:step10` 32, `prove:local` pass.
- For M: a narrow round 7 and its stop rule; R6-L-1, where later tools accept a sale below what depositors recorded; the 1 bp cap; the deadline's limit.
- Nothing deployed, broadcast or pushed.

## 2026-11-04: Argus Migrate M1.6b

Ran the narrow audit round 7 on `e3501d75`, then the verdict. Full report: the Round 7 section of `docs/migrate/M1_6_REPORT.md`.

- **READY TO PUSH**, by M's stop rule. Round 7: 0 High, 0 Medium, 1 Low. No round 8.
- The auditor's answer on the fix was "No, but only narrowly". R7-L-1: `--verify-tx --block` can miss a large donation, so the 1 bp cap doesn't apply. Not fixed, logged for the external audit list. It's a source review, and its 6.5% is an estimate, not measured.
- No code changed. Contract source unchanged: `d2aa158d...`. Tests: 213 passed, 0 failed, 0 skipped. Unit 127 and 12. `prove:fee` 25, `prove:check-launch` 59, `prove:bundle-sell` 17, `prove:audit-fixes` 20, `prove:own-launch` 49, `prove:sell-floor` 34, `prove:late-quote` 13, `prove:step10` 32, `prove:local` pass. `tsc` exit 0.
- Nothing deployed, broadcast or pushed.

## 2026-11-08: Argus Migrate, round 8 fixes and M1.7

Fixed round 8's Migrate items and built M's rulings of 2026-11-04 (M1.7: Q2, Q4, Q5, Q6) on `fix/r8-migrate`, from `arc-chain` `675734cb`, with `arc-chain` `7a01986a` merged in. Full record: `docs/migrate/R8_FIXES.md`. PRD now v1.8.

- C5 accepted by the owner, not fixed. Contract source unchanged: `d2aa158d...`.
- T13: the relay is node with the tsx loader, takes the endpoint on stdin, and exits when its parent goes; every fork proof waits for its children and exits. Proven with mutants on Linux and Windows.
- T14: new `open-check` for `openDeposits`, which with `--other-lp include` re-derives every LP credit from the chain. PRD v1.8 §5 step 3: the Safe calls it. Q11 (what `snapshotUri` points to) is a gate.
- T15: the snapshot refuses repeated logs and reconciles every address with `balanceOf`; `sell-floor` signs a sale with a deadline; KAIRO in other LP positions is valued, proven whole and needs `--other-lp include|exclude` (O13, for M); viem 2.57.13.
- T18: the deploy test holds with `ARC_PORTAL` pinned or not; durations are seconds; `cancelStale` on day 44 is ruling C5, documented.
- M1.7: Q2 `SALE_BELOW_DEPOSITS` with no override; Q4 the sale's deadline an hour at most; Q5 `plan-step10` through the Safe's `execTransaction` with both `safeTxHash`es; Q6 PRD v1.8 with the runbook text and AR-4 corrected. Q3 unchanged, R7-L-1 open.
- Tests: forge 194 passed, 0 failed, 20 skipped (fork lane, no RPC). Unit 141 and 20. Linux: snapshot `prove:local` pass, `prove:step10` 34, `prove:open-check` 49; checks `prove:local` fails as it did before (anvil's `anvil_mine`). Fork proofs not run (no real RPC).
- Nothing deployed, broadcast or signed. Only this branch pushed.
## 2026-11-16: Argus Migrate M1.8

Built M's rulings of 2026-11-15 (DD1 to DD5) on `feat/argus-migrate-m18`, from `arc-chain` `3e8d060c`. Full report: `docs/migrate/M1_8_REPORT.md`. PRD now v1.9.

- **NOT READY.** The final audit round in both scopes, page and tools, found 1 Medium each. Both are fixed with tests that failed before and pass after, but they are unreviewed: the stop rule allows no round 5. The snapshot's receipt retry (`7f7df218`) also came after the last round.
- DD1: contract source unchanged, `d2aa158d...`, at the start and the end. DD2: the deploy script and every tool pin Arc's Portal `0x4B3E...50EB` and owner Safe `0xf5A0...eeEB`, and check the live line's Safe; every fork proof runs on the live line. The live line has 8 `safe()` getters, not 9 (accepted). DD3: every Safe-transaction tool refuses `MODULES_NOT_STATED` unless the plan's `allowedModules` equals the Safe's live modules. Those are the two with leaked keys, which the owner kept through the Portal 9 deploy (Q1 for M). DD4: `npm run rehearse:live` passed from clean at block 31,612,399, money reconciled to the raw unit. DD5: `migrate-web/`, holder and team page.
- Found by running it: the snapshot dropped LP positions on transient RPC errors, so two runs at the same block disagreed by 143.71 and then 52.8M KAIRO. Fixed. The 143.71 KAIRO was position #49399, not a transfer: the inflow query found 0 raw sent straight to the pool. No `--ack-pool-unexplained-raw` is needed.
- Re-measured late-claim range: 0.82% to 7.39% of the on-time rate (PRD §4 said about 0.4 to 3.9%).
- Tests: forge 218 passed, 0 failed, 0 skipped, fork lane on. Unit 172 and 28; page unit 29 and e2e 17. Proofs: step10 34, sell-floor 39, late-quote 13, own-launch 50, check-launch 59, bundle-sell 19, audit-fixes 20, fee 25, open-check 61, local pass; measure:z3 pass.
- Nothing deployed, broadcast or pushed. No key used.
## 2026-11-16: Argus Migrate M1.8b (round 5 and the modules)

This round reviewed the three changes no one had reviewed, on `feat/argus-migrate-m18`, from `96e2d811`. Report: `docs/migrate/M1_8_REPORT.md` sections 10 and 11.

- **NOT READY.** Round 5 found no High and no Medium. What blocks it is the Playwright e2e suite, 16 of 17. The late-claim test reads the new balance before the page's asynchronous refresh (`e2e/holder.spec.ts:185-186`). The fix is a one-line retrying assertion, which needs M's go-ahead.
- **Round 5** was one fresh subagent given only the PRD, the three diffs, the touched files and the ABI. Tools round 4 M-1, page round 4 M-1 (with round 3 M-1) and `7f7df218` all close their findings. Logged, not fixed:
  - L-a: owner-only mode drops to a full refusal on one transient read (`Holder.tsx:45`);
  - I-a: a lagging backend shows as owner-only;
  - I-b: the warning heading's wording.
- **The modules**, read at block 31,629,713: both still enabled, and the only two. Both match their source by CBOR:
  - attest: the `portal8-baseline` std-json on arc-chain;
  - admission: `32c14368`, which is **not on arc-chain**.

  Neither key can move Safe assets or change owners, threshold, modules, guard or handler. The attest key can divert unbound identities' fees on Portal 8's escrow. The admission key can only influence `approveQuote` on ARK Portal #6. Both leaked keys are still live; neither module is paused or halted (Q1 stands).
- **Tests from clean:** unit 172, 28 and 29; tsc clean in all three. e2e: run 1 11 of 17 (cold vite cache; the Open server served a blank page), run 2 16 of 17. prove:open-check 61 of 61. rehearse:live passed at block 31,633,549. 0 skipped anywhere. Contract sha256 `d2aa158d…fcbb` at the start and the end.
- **Nothing deployed, broadcast or pushed.** No key used. No code changed.
## 2026-11-16: Argus Migrate M1.8c (the late-claim race)

One authorised change on `feat/argus-migrate-m18`, from `14c108cf`. Report: `docs/migrate/M1_8_REPORT.md` section 10, "M1.8c".

- **READY TO PUSH.** `683bbb4b` swaps the one-time read of `new-balance` in `e2e/holder.spec.ts:185-186` for the retrying `not.toHaveText(/^0 /)` assertion. Nothing else changed.
- The old line, run alone, failed with `"0 KAIRON2"`. With the change, the full e2e suite passed 17 of 17 twice in a row, with 0 skipped. migrate-web tsc is clean and its unit tests pass 29 of 29.
- Contract sha256 `d2aa158d…fcbb` at the start and the end. Screenshots restored. Q1 (the leaked-key modules) still stands before any deposit.
- Nothing deployed, broadcast or pushed. No key used.
## 2026-11-17: Argus Migrate M1.9 (the Argus look, Burn what's left, the demo, the hand-off)

On `feat/argus-migrate-m18`, from `b9313275`. Report: `docs/migrate/M1_8_REPORT.md` section 12. M's rulings EE1 to EE4.

- **READY TO PUSH.** Contract sha256 `d2aa158d…fcbb` at the start and the end. Nothing pushed.
- **Branding (EE1):** one theme module from the live Argus site (`argus.world`, reached from `ARGUS_INTEGRATION.md:5`), with Inter and the Argus mark bundled, and a header linking back to the site. No logic change.
- **Burn what's left:** `burnAll()` after `burnAt` for any connected wallet, behind a tick, simulated first. Before `burnAt` the page refuses with a sentence. Unit and e2e tests.
- **`npm run demo` (EE2):** a fork, the deploy script's 5042 path, and four scenarios, built on the e2e fork kit. A DEMO banner and an impersonating wallet. `demoGuard` makes the production build refuse demo code, proven by 9 tests.
- **Page audit:** round 1 found 1 Medium; round 2 found 2 Mediums. All were fixed with tests that failed before and pass after. Round 3 found 0 High and 0 Medium; its Lows were fixed afterwards and are unreviewed.
- **Tests:** unit 42 and 172. e2e 19 of 19 in all four runs, 0 skipped. The demo reached DEMO READY at block 31,758,476. rehearse:live PASSED at block 31,760,497, with 418 holder contracts. Screenshots were regenerated once (`8b582698`).
- **Hand-off** for Potato, outside the repo, at `outputs/argus/ARGUS_MIGRATE_HANDOFF_2026-11-17.md`.
  - Doc audit round 1: 1 High, 6 Medium, 6 Low.
  - Round 2: 1 High (step 8's approval while the Safe holds its own 30 USDC), 3 Medium, 8 Low.
  - All fixed; the round 2 fixes are not re-audited.
- Nothing deployed or broadcast to a real chain. No key used.
## 2026-11-18: Argus Migrate M1.10 (Review 9, under M's 2026-11-18 ruling)

On `feat/argus-migrate-m18`, from `b107da57`. Report: `docs/migrate/M1_10_REPORT.md`. PRD v2.0.

- **NOT READY TO PUSH.** The blocker: the page scope's audit round 3 found a Medium (pre-snapshot advice in Created), fixed in `d4d7df7e` with a fail-before test, and unreviewed after the 3-round limit. Everything else holds.
- Contract sha256 `d2aa158d…fcbb` at the start and the end. Nothing deployed, broadcast or pushed. No key used. Mainnet read only through `ARC_RPC_URL`, never written down.
- **Review 9:** every item fixed or documented; R9-02, R9-04 and R9-05 recorded as owner decisions. New: `build-launch` (R9-03), `classify-holders` (R9-07), `token-text` symbol flags (R9-14), measured `safeTxGas` (R9-09), Multicall3 and checked JSON-RPC batches in the snapshot (R9-25), the EIP-7702 split (R9-22), the contract-holder panel (R9-16), the demo guard (R9-31).
- **Tests from clean:** forge 222 passed, 0 failed, 0 skipped (fork lane). Unit 317, 53 and 95; tsc clean in all three. Every proof passed, prove:late-quote included (14). Playwright 21 of 21 twice, 0 skipped. `npm run demo` reached DEMO READY and stopped with 0 processes. rehearse:live PASSED at block 31,977,957 with build-launch and classify-holders: launch 11,372,260 gas, 67.78% of Arc's cap.
- **Mutation (R9-32, R9-33):** migration-checks 3 to 64 of 66 killed; v3 38 to 71 of 78; v4 63 to 85 of 91; late-quote-lib 20 to 114 of 119; safety 35 to 54 of 56.
- **Audits:** tools 1 M, 1 M, then 0 H/0 M; snapshot 1 M, then 0 H/0 M; page 1 M, 1 M, 1 M (the last unreviewed). Each Medium fixed with a fail-before test.
- **Hand-off v3** for Potato, outside the repo, at `outputs/argus/ARGUS_MIGRATE_HANDOFF_2026-11-18.md`.
  - Doc audit round 1: 12 errors, 13 missing, 19 unclear.
  - Round 2: 14 errors, 11 missing, 18 unclear, 1 low.
  - All fixed; the round 2 fixes are not re-audited.
- Still before any deposit: Q1 (the leaked-key modules), Q11/O14, O3, O4, O12 and R9-19's two Safe web-app tests.
## 2026-11-19: Argus Migrate M1.10b (M's rulings GG1 to GG7, page audit round 4)

On `feat/argus-migrate-m18`, from `d086e0e7`. Report: `docs/migrate/M1_10_REPORT.md`, section M1.10b.

- **READY TO PUSH.** Round 4 found no High. Its one Medium is fixed with a fail-before test and is unreviewed, so Potato and Andrew should check it in the PR review. Contract sha256 `d2aa158d…fcbb` at the start and the end. Nothing deployed, broadcast or pushed. No key used. Mainnet not read.
- **Rulings:** GG1, GG2 and GG4 need no change. GG3: `plan-step10` now cites 81.18% to 91.37% at block 31,977,957 (`b5242528`). GG6: the owner Safe's two modules are not an open decision and not a gate, and Q1 is gone from the open items from here on. GG7: ownership as in the hand-off's section 3.
- **Page audit round 4 (the last):** 0 High, 1 Medium, 7 Low. Round 3's fix (`d4d7df7e`) closes its finding on the page. The Medium: PRD §5 step 4 still said "move before the snapshot". Fixed in `565e8699`, with a test that failed before and passes after. The conditional M-2 was checked against `plan-step10.ts:372-383` and rated Low.
- **Re-run from clean:** page unit 96, tsc clean, build passed, Playwright 21 of 21 twice with 0 skipped, screenshots kept out of `docs/migrate/ui/`. Tools unit 317.
- **Hand-off v3.1** for Potato, outside the repo, at `outputs/argus/ARGUS_MIGRATE_HANDOFF_2026-11-19.md`. One doc-audit round: 7 reported; 3 real, fixed; 4 were wrong line reads by the auditor.
- **Still before any deposit:** Q11, O3, O14, O4, O12 and R9-19's two Safe web-app tests.
## 2026-11-19: Argus Migrate M1.11 (HH1, the configurable fee)

On `feat/argus-migrate-m18`, from `86d8a10c`. Report: `docs/migrate/M1_11_REPORT.md`. PRD v2.1.

- **NOT READY TO PUSH.** The last audit round in both code scopes (tools, page) found a Medium. Each is fixed with a fail-before test (`3b60a294`, `5fbde279`) and is unreviewed after the 3-round limit. Everything else holds.
- Contract sha256 `d2aa158d…fcbb` at the start and the end; `contracts-migrate/script` unchanged. Nothing deployed, broadcast or pushed. No key used. Mainnet read only through `ARC_RPC_URL`, never written down.
- **HH1:** every plan states a required `feeBps`, 0 to 500, with no default. 0 waives the fee: there is no step 7 and no fee wallet, and no USDC may leave the Safe between the sale and the launch. The fee lives in a shared `src/fee.ts`. Every signing tool prints the fee line. After step 3, `--announced-fee-bps` locks the fee. The page requires `VITE_FEE_BPS`, and `check:fee` ties the build to the plan and the announcement. No fixed fee is left (`git grep`: 7 hits, all examples or records).
- **Tests from clean:** forge 222 passed, 0 skipped (fork lane). Unit 333, 53 and 105; tsc clean in all three. Every proof passed (prove:fee 32). Playwright 23 of 23 twice, 0 skipped. `npm run demo` reached DEMO READY. `rehearse:live --fee-bps 0` PASSED at block 32,113,230 (launch at 67.78% of the cap) after a harness fix (`7df53dfd`).
- **Audits:** tools 2 M, then 1 M, then 1 M (conditional); page 1 M, 1 M, 1 M. Each Medium was fixed with a fail-before test.
- **Hand-off v3.2** for Potato, outside the repo, at `outputs/argus/ARGUS_MIGRATE_HANDOFF_2026-11-19_v2.md`. One doc-audit round; its findings are fixed.
- **Still before any deposit:** KAIRO's `feeBps` (O17, the Argus team), O3 if the fee is paid, Q11, O14, O4, O12, and R9-19's two Safe web-app tests.
## 2026-11-20: Argus Migrate M1.11 (HH2, HH3, Review 10; C2 open under HH4)

On `feat/argus-migrate-m18`, from `11dc7c30` (the HH1 run, superseded). Report: `docs/migrate/M1_11_REPORT.md` (rewritten for HH2/HH3). PRD v2.1, dated 2026-11-20.

- **NOT READY FOR LAUNCH, NOT PUSHED.** C2 is open (HH4): the late-claim payout is unchanged, 1.09% to 9.52% of the on-time rate. The contract changed (HH3) and has had no audit round. No independent audit round ran on this session's tools, page or documents.
- Contract sha256 `d2aa158d…fcbb` → `fc2b0960da71989185d11daef56c4352d40860efb1487e9b02ed3bd1364edead`; runtime 14,834 → 16,762 bytes. Nothing deployed, broadcast or pushed. No key used. Mainnet read only through `ARC_RPC_URL`, forks only, never written down.
- **HH2:** the fee is configurable with baseline 0 through `src/fee.ts`; KAIRO's fee is 0, so O17 is closed. At 0 there is no step 7 and no USDC may leave the Safe between the sale and the launch.
- **HH3 (C1):** `addEligibilityRoot` and a per-address late-claim limit, min(snapshot, checkpoints) less what was deposited. Runbook step 6a builds the checkpoint at the end of the sale's block (`tools/migrate-snapshot checkpoint`) and the Safe uploads its root. late-quote, plan-step10 and the page enforce and explain the limit.
- **Review 10:** R10-02 to R10-32 each fixed or recorded with a proof (report §4).
- **Tests from clean, at `378ce42f`:** forge 254 passed, 0 failed, 0 skipped (5 fork suites, 26 tests). Unit 371, 69 and 112; tsc clean in all three; page build passed. Playwright 27 of 27. Every proof passed (`prove:audit-fixes` 20 of 20 run alone, after one receipt timeout in a run that shared the machine with the rehearsal).
- **rehearse:live --fee-bps 0 at block 32,112,712 PASSED** (`68153f05`), with the HH3 capped attacker: it moved 3/4 of its KAIRO away before the sale and back after, its whole-balance late claim reverted, `late-quote --holder` refused `LATE_LIMIT`, and its claim of exactly what it kept passed. Launch 11,372,288 gas, 67.78% of the cap. One harness fix on the way: the money check now reconciles both late claims.
- **Deferred to the C2 session:** rehearse:live at block 32,119,482 and with `--fee-bps 250`; C2 changes every late figure.
- **Not proven:** the checkpoint is the balance at the end of the sale's block, so a same-block sell-and-buy-back around the sale keeps a full limit; the next session moves it to each address's lowest balance up to the sale's first transaction (Andrew's recommended fix). Also: the dEaD direct-position valuation against a real position, and `--move-safe-usdc-out` (R10-30) in a run.
- **Hand-off v3.2 (HH2/HH3/HH4)** for Potato, outside the repo, at `outputs/argus/ARGUS_MIGRATE_HANDOFF_2026-11-20.md`. It opens NOT READY FOR LAUNCH. The 11-19 and 11-19_v2 hand-offs are unchanged.
## 2026-11-21: Argus Migrate M1.12 (HH5: C2 fixed with a late reserve; HH6: the lowest-balance checkpoint)

On `feat/argus-migrate-m18`, from `32a53fd8`. Report: `docs/migrate/M1_12_REPORT.md`. PRD v2.2 (v2.1 kept).

- **NOT READY FOR LAUNCH, NOT PUSHED.** The contract changed. Andrew's audit round on this head must pass before anything is deployed.
- Contract sha256 `fc2b0960…edead` → `cfcc00430d3712317869fdcde96d9e39ebbbfddde24b9c58aa48b18e35d1320c`. Runtime 16,762 → 13,144 bytes.
- Nothing was deployed, broadcast, signed or pushed, and no key was used. Mainnet was read only through `ARC_RPC_URL`, on forks only, and the URL was never written down.
- **HH5 (C2):**
  - `depositNewToken` computes `rate = floor(C·1e18/(D+L))`, and the stated rate must equal it.
  - It sets `outstanding = D·rate` and `lateReserve = L·rate`.
  - A late claim pays a fixed 75% of the on-time rate from the reserve and sends the KAIRO to dEaD. There are no swaps, no min-outs and no deadline.
  - `addEligibilityRoot` takes `lateTotal`, which may not rise.
  - `burnAll` burns the unclaimed reserve.
- **HH6 (C1):**
  - `checkpoint --sale-tx` takes each holder's lowest KAIRO from `withdrawDeposits`' block to the sale's first log, plus deposits, capped by the snapshot and by earlier roots.
  - M1.11's same-block gap is closed.
  - HH3's append-only roots are kept, as the deliberate variant for Andrew (O18).
- **Tests from clean at `0ca0ef81`:**
  - forge 250 passed, 0 failed, 0 skipped (16 suites, fork lane).
  - Unit tests: tools 363, snapshot 81, page 112. tsc is clean in all three and the page build passed.
  - Playwright 29.
  - Every `prove:*` passed.
- **rehearse:live:**
  - A (fee 0, block 32,112,712): PASSED.
  - B (fee 0, block 32,119,482): PASSED.
  - C (fee 250, block 32,119,482): PASSED on the second attempt. The first attempt stopped on an endpoint 'receipt not found' for a mined Mint (M1.8's flake); no code changed.
  - A and B match to the raw unit: KAIRO emitted no log between the two blocks.
  - The B table is 1.03/1.11/1.15/1.16/1.16 on time and 0.77/0.84/0.86/0.87/none late. Each figure rounds to Review 10's, so nothing differs by more than rounding.
- **Audits, two rounds per scope:**
  - Contract: 0 High, 0 Medium. The Lows are owner-only and recorded in PRD AR-16, for Andrew.
  - Tools and page, round 1: 1 Medium (the sell-floor fallback couldn't be signed), fixed with a fail-before test.
  - Tools and page, round 2: Lows only, fixed or logged.
- **Hand-off v3.3** for Potato is outside the repo, at `outputs/argus/ARGUS_MIGRATE_HANDOFF_2026-11-21.md`. It opens NOT READY FOR LAUNCH. v3.2 is unchanged.
- **Not proven:**
  - LP price moves inside the sale's block without a manager touch.
  - The sell-floor fallback end to end; it is unit-proven only.
  - A real Safe signature.
  - `measure:z3`, and the HH5 mutant group (checked, not run).
