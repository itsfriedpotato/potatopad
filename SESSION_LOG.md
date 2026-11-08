# Argus Portal 9 / Global Keeper — session log

## 2026-10-06 — Codex continuation (in progress)

User authorized continued implementation toward reviewable PRs. Base remote heads confirmed: Portal9 3dab81ac, keeper6a579407, arc-chain bc76ca5d. Five relevant worktrees were clean before work; old branches preserved. Three workers plus coordinator, sole Forge campaign IA-V-C2.

- Local Portal integration44069382: v2.25 spec, source IDs preserved, two independent review rounds with Low precision fixes applied; arc-chain workflow trigger; audit snapshot63 files534327 bytes,342 index rows resolved.
- GK12 head ebfd96e7:11 ABIs464 pins,18 action kinds;139 total expected after final test addition,138 full regression run before final fix and10/10 focused afterward. Independent two-round review closed Medium native-dust false-proof bug.
- GK3 in progress: P6 population323/P7 population179063; sample3323 at block24482332 independently read within$1 per bucket (all deltas0), not full P7 acceptance.
- IA-V-C2 running on separate scratch branch. No G-IA declaration, no new PR, no mainnet signing/broadcast/deploy. External dependencies unchanged.

Reports and continuation state: outputs/argus/, outputs/portal9-audit-log/, control/status/argus/STATUS.md and build plan v1.30.

## 2026-10-06 — evidence closeout

Portal integration branch `codex/argus-portal9-integration` now merges IA-V-C2 at `b001ee97`; production Solidity/deploy settings remain byte-identical to `3dab81ac`. Fresh audit evidence: core 559/559, fork 146/146, 18 full-depth invariants, inflow fuzz 5,000, mutation 46/46 killed with named tests, fixed registry and 17-contract build-environment replays passed. The report `docs/portal9/audit/IA_V_C2_REPORT.md` keeps G-IA open because a scratch basket fork hit public RPC 429. Evidence manifest: `outputs/portal9-audit-log/ia_v_c2_20261006/final-evidence-manifest.json` (187 hashed entries).

Safe 1.4.1 two-owner local EVM helper and keeper-driver hook are committed; full seven-launch fork rehearsal has not run. Keeper branch `codex/argus-gk5` has a completed one-hour simulated 530 outage drill (360/360 proved sends), JSONL import/restart checks, and focused keeper tests. The post-integration full keeper suite remains unverified because the default sandbox refuses localhost binding. `gh auth status` reports the `degenanddreams` token invalid; no branch has been pushed and no PR was created. Network-enabled test escalation was rejected by automatic approval due to account usage limit. No mainnet transaction or signing occurred.

## 2026-10-06 — spec v2.26, configurable CI runner (docs and CI config only; no forge run)

- Spec v2.26 (`docs/portal9/ARGUS_PORTAL9_PRD_FINAL_v2.26_2026-10-06.md`, §0.18), documentation only: UI gas figures are estimates (§8.1); no relayer in v1 (§8.1 clause removed, 8 contract-level passages flagged); Permit2 ships in v1 (§0 item 8, R-POR-13); §8.1 trading-UI bullet; IA3-005 accepted without a measured pre-fix red; Zap address only from `portal9-predicted-addresses.json` `.line.Zap` (R-BSK-5). Not ruled: the USDC/ARGUS Zap buy gap, open as Q-26-1 (no written wording or scope found; `test_fork_usdcArgusBasket` shows the buy passing). `tools/check-reqs --strict` exit 0 against v2.26. README points at v2.26; copy in `outputs/` is `cmp` identical.
- CI: run 37481904241 at `f6989e76` (read with `gh`): gate and invariants each ended at used=7913MB avail=24MB swap_used=12287MB/12287MB, then exit 143. Memory exhaustion proven; swap does not fix it. `gate`, `invariants`, `fork` now `runs-on: ${{ vars.PORTAL9_RUNNER || 'ubuntu-24.04' }}`; unset = unchanged. Compiler settings untouched. Runner is Potato's to provide. contracts-ark run 37481904132: `fork lane` and `verify` fail for the missing `ARC_RPC_URL`; 4 gate shards pass.
- PR body: `outputs/argus/PR143_BODY_2026-10-06d.md`.

## 2026-10-06 (e) — Q-26-1 closed; deferred Arc-fork e2e tests (Claude, forge window w3)

- **Q-26-1 (M's ruling):** no separate USDC/ARGUS Zap buy limitation; the note meant the v1 sell limitation (v2.16 R12 Q6, IA2 U-1). Closed in place in v2.26 §0.18 (item 4, Q-26-1 row, header, Appendix A); no version bump. 245,291 bytes, SHA-256 `ff0d93a5b090b91a1d1738bfa6ddb90902bbea972cc5c1ed8fea2743c931e6e7`; README re-hashed; `outputs/` copy `cmp`-identical; `check-reqs --strict` pass. Commit `3a01b23a`.
- **Deferred fork e2e — scope.** This branch's records defer no fork test. The §13 E3b "still needed" line is stale: `test_fork_E3b_burnThenTakeInsideOneUnlock_{EURC,USDC}` exist, and §0 item 9 marks E3b answered. The only written deferrals are two site items, in the site branch's `SESSION_LOG.md` 2026-10-06 and (b). Asked M; M ruled: implement them as site tests on the #144 side.
- **Where:** a site session was live in `argus-portal9-site` (HEAD `74edfc0f`, uncommitted `portal9ClaimRead.ts`), so the work went into a new worktree `argus-portal9-site-e2e` on new branch `codex/argus-portal9-site-fork-e2e` at `1cd7b2bf`. It is additive: `ark-web/lib/fork/portal9ForkE2e.test.ts`, `ark-web/tools/portal9-fork-e2e/run.sh`, `npm run test:fork`, and a site log entry.
- **Fixture:** a loopback anvil fork of Arc at 23,926,200 through the free `arc.drpc.org`, with `--compute-units-per-second 50`, `--retries 20`, `--fork-retry-backoff 2000` and the Foundry fork cache. `tools/portal9-rehearsal` steps node…canary ran in a scratch copy; then the impersonated Safe set a 2 USDC launch fee and unpaused. **0 HTTP 429** across every run.
- **Results:** 7 tests, **5 pass, 1 fail, 1 skip**, identical in run 3 and in an unattended `run.sh` reproduction on port 8612.
  - Pass: Permit2 batch launch end-to-end, including the index row; raw `V4TooLittleReceived` on a Portal 9 pool; USDC buy and sell fills equal to the preview at the same block, with `FeeBooked` equal to the preview fee; the bond headroom (bare estimate 0 `BondLevelUpdated`, site limit 1).
  - **FAIL, a site bug:** `loadPortal9Basket` decodes the Aero Lite CL USDC/EURC pool's 6-word `slot0()` with the 7-word v3 ABI. The pool is in the mainnet `zapPoolWhitelist`. Scratch-only with the decoder narrowed, every Zap assertion passes.
  - Skip: USDC EIP-3009; anvil cannot run Arc USDC's precompile.
- **Mutation:** 11 site-code mutants (K1–K10, K4b), 11 killed, each by its intended assertion. Scratch copies were restored by file copy.
- **Gate on this branch:** `make ci-fork FORK_THREADS=1`: 146/146, 23 suites, 0 transport errors. `env -u ARC_RPC_URL make ci`: 559/559, 61 suites, exit 0. The 512×500 invariant campaign was not re-run (no contract change).
- **Docs:** `AUDIT_TEST_INDEX.md` §9 (6 rows; not resolved by `check.py`, population still 353) and an `AUDIT_CHANGELOG.md` 2026-10-06 (e) entry. PR body: `outputs/argus/PR143_BODY_2026-10-06e.md`. No push, merge, mainnet signing or broadcast.

## 2026-10-06 (f) — Portal 9 deploy handoff pack for Potato (Claude, forge window w3)

- **Inventory first.** The P7 sequence already exists as `docs/portal9/PORTAL9_DEPLOY_SCRIPTS_REPORT.md` §5.3. Also existing: `tools/portal9-deploy`, the forge gate (`Portal9DeployBase.sol`), stages A/B, bundles, checker, canary scripts, `safe_creation.py`, `measure.py`, the event scan and `tools/portal9-rehearsal`. None was duplicated. No standalone config checker existed (forge `_requireReady` stops at the first failure).
- **New:** `docs/portal9/deploy/DEPLOY_RUNBOOK.md`, which cites §5.3 and adds the inputs (§1), preflight (§2), Safe-nonce table (§3), predicted-address rule (§4), verification by hand (§5), canary and unpause (§6), A4 forwarding (§7), abort points (§8) and the dry run (§9). Also new: `tools/deploy-config/preflight.py` and `test_preflight.py` (14 tests).
- **Preflight on the real config:** REFUSED, 12 problems. Nine addresses are null: safe, safeCreationTx, pauser, deployer, buybackWallet, teamWallet, lockVault, canaryTrader and keeper. Also: measuredAtBlock is still 23,926,200, the signers list is empty, and no `--rpc-url` was given. With two public RPCs: 11. The anvil config: 19.
- **Dry run:** a loopback anvil 1.7.1 fork (port 8571; 8556 belongs to another session's node and was left alone), Arc 23,926,200 via thirdweb, cu/s 100, retries, fork cache reused. All rehearsal steps ran, plus `portal9-deploy check` at nonce 3 and 12 (240/0 plain, 26/0 linked), event scans configured (48 logs) and final (132 logs), both CLEAN. Stages A+B: 41,966,239 gas over 25 transactions. Safe `nonce()` reached 1, 2, 3, 10, 11, 12, then 13 after the unpause. There were 0 failed sends.
- **Keeper driver failed:** `argus-gk/keeper/scripts/rehearse-p9.ts` (`657b0ac1`) failed twice with `AllEndpointsFailed: eth_getLogs`. On this node, getLogs over >1,000 blocks takes 62 s and fails upstream. It is not a deploy script and was not changed. The runbook's step 12.7 (`CanaryPortal9Crank`) ran instead: 7 transactions, all status 1.
- Evidence: `outputs/argus/R18_RUNBOOK_DRYRUN_2026-10-06f/`. The committed `.anvil.*` files were restored byte for byte, and my node was stopped.
- **Regression:** `env -u ARC_RPC_URL make ci` exit 0, 559/559, reqs 107/107, audit-index 353/0 misses, pytests 52 + 33.
- STATUS now carries the next-spec-bump list (spec not edited). PR body: `outputs/argus/PR143_BODY_2026-10-06f.md`. No push, merge, mainnet signing or broadcast.

## 2026-10-06 (g) — site e2e re-run, per-launch verification tool, runbook rulings (Claude, forge window w3)

Branch `codex/argus-portal9-integration` from `98414b05`. Only this window ran anvil/forge, one campaign at a time. No push, merge, signing or broadcast; nothing on mainnet. `argus-portal9-site`, `argus-portal9` and `argus-gk` were not touched.

- **Part 1, site fork e2e (E2E-g).** `argus-portal9-site-e2e` was clean; detached at `47f8d78e` (#144 head; the e2e branch was merged into #144 at `43247e25`). `run.sh 8611`, free `arc.drpc.org`, block 23,926,200, `--compute-units-per-second 50`, fork cache, `PORTAL9_FIXTURE_SRC` = this branch (fixture inputs byte-identical to `47f8d78e`'s except `preflight*.py`). **7 tests, 6 pass, 0 fail, 1 skip; E2E-ZAP passes.** No site code edited. Worktree returned to `codex/argus-portal9-site-fork-e2e` `1cd7b2bf`, clean. `AUDIT_TEST_INDEX.md` §9 and `AUDIT_CHANGELOG.md` (g) updated.
- **Part 2, `tools/portal9-deploy etherscan-launch`** + `tools/deploy-config/launch_verify.py` + `test_launch_verify.py` (20 tests, fixture `fixtures/launch-verify-usdc-canary.json`). Per launch: standard-JSON + constructor args for token, hook, escrow, locker; read-only; two proofs per part (factory init-code hash; runtime vs `eth_getCode`, immutables masked), repeated on solc's recompilation with `--verify`. Local fork (rehearsal node…canary in a scratch copy, port 8612): **28/28 `recompiledEqual: true`**. Runbook §5 item 4 and step 12.10.
- **Part 3, runbook rulings.** §6.1 / 12.12 manual trader sell-back (site panel, or `cast` with Universal Router calldata), after the unpause; the `cast` recipe and return loop proven on a second fork (port 8612, rehearsal through `trade`): 7/7 sells, fill = simulated fill exactly, 7/7 returns, balances 0. §7: Portal 1–7 treasury EOA `0x934DEA9A…0705` and Portal 8 treasury Safe `0x1D79DF4e…767f` (3-of-4) found and cited; key holder and owners are Potato inputs (not config, so no preflight change); Portal 8 pays its treasury in ERC-20; 6909 claims can be transferred to the FeeRouter and redeemed there if on its PoolManager (Portal 8's not recorded in the repo; read-only check given). §9: how the rehearsal locates the keeper driver (`REHEARSAL_KEEPER_ROOT`, `scripts/rehearse-p9.ts`, no commit pin; failing runs used `argus-gk` `657b0ac1`); failure routed to keeper step 3b.
- **Gate:** `env -u ARC_RPC_URL make ci` exit 0, 559/559; pytests 72 + 33.
- Evidence: `outputs/argus/LAUNCH_VERIFY_E2E_2026-10-06g/`. PR body: `outputs/argus/PR143_BODY_2026-10-06g.md`.

## 2026-10-06 (h) — pre-handoff audit of the deploy and verification tooling (Claude, forge window w3)

Branch `codex/argus-portal9-integration` from `9da470ef`. Only this window ran forge, one campaign at a time (an anvil on 8556, pid 25297, belonged to another session and was left alone). No push, merge, signing or broadcast; mainnet saw only read-only `eth_call` / `eth_getCode`. `argus-portal9-site`, `argus-portal9-site-e2e` and `argus-portal9` were not touched.

- **Portal 8 (runbook §7, §1 row 18), block 24,639,000, thirdweb and drpc identical:** `poolManager()` on the Portal 8 Portal (`ArgusV5Portal.sol:119`), a sample hook (`ArgusV5TaxHook.sol:136`) and the HookFactory (`ArgusV5Factories.sol:83`) = `0x8366…0951`, the FeeRouter's: forwarded 6909 claims are redeemable. Treasury Safe `0x1D79…767f`: v1.5.0, threshold 3, 4 owners (runbook §7), nonce 0, no module or guard, 77,381.696544 USDC, 0 USDC 6909. Key holders: Potato.
- **Delta since G-IA (`f6989e76`):** 14 files; 0 on-chain, 0 scripts (`git diff --quiet … -- contracts-portal9/` exit 0); tools 4, CI 2, docs.
- **Review:** fresh reviewers, round 1 ×3 (tool / scripts / config + runbook), round 2 ×2 (verify + fresh sweep), round 3 ×1 (round 2 found a Medium). No High. **8 Medium fixed** in `428a9dfb`: PH-1 compiler-env pin, PH-2 cwd-relative foundry.toml assert + `$AUDIT` binding in the tool, PH-3 `_addr` malformed addresses, PH-4 preflight deleted keys, PH-5 `headCheck` null, PH-6 buybackWallet as Safe owner (gate check 12 too), PH-7 canonical `safeChecks`, N1 git config / submodules hiding edits. Lows fixed or logged (`PRE_HANDOFF_DELTA_2026-10-06.md` §3).
- **Mutation (new, deploy-tool guards):** `tools/mutate/pymutate.py` 53 → 51 killed, 2 equivalent; `deploygates` 20 → 19 killed, 1 equivalent. Survivors on first runs (4 Python, 5 Solidity) each got a killing test, or a recorded equivalence argument.
- **Evidence:** `make ci` 562/562 (559 + 3), pytests 114 + 33; `make ci-fork` 146/146 (before and after); invariants 18/18 at 512 × 500, 0 reverts, 1,648.99 s; `IA3_003_build_env.sh` exit 0. Raw: `outputs/argus/PRE_HANDOFF_2026-10-06/`.
- **Docs:** `PRE_HANDOFF_DELTA_2026-10-06.md`; `AUDIT_CHANGELOG.md` (h) + master-table section; `AUDIT_TEST_INDEX.md` §10 (45 rows) and evidence codes PH-ci / PH-pym / PH-gates; runbook §1, §2, §3, §6.1, §7, §8, §9; scripts report §5.3. PR body: `outputs/argus/PR143_BODY_2026-10-06h.md`.

# Argus Migrate session log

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

## 2026-11-08: Argus Migrate, round 8 fixes

Fixed round 8's Migrate items on `fix/r8-migrate`, from `arc-chain` `675734cb`. Full record: `docs/migrate/R8_FIXES.md`.

- C5 accepted by the owner, not fixed. Contract source unchanged: `d2aa158d...`.
- T13: the relay is node with the tsx loader, takes the endpoint on stdin, and exits when its parent goes; every fork proof waits for its children and exits. Proven with mutants on Linux and Windows.
- T14: new `open-check` for `openDeposits`, which with `--other-lp include` re-derives every LP credit from the chain; PRD §5 step 3 corrected in place (the Safe calls it); Q11 is a gate until open-check is signed off.
- T15: the snapshot refuses repeated logs and reconciles every address with `balanceOf`; `sell-floor` signs a sale with a deadline; KAIRO in other LP positions is valued, proven whole and needs `--other-lp include|exclude` (O13, for M); viem 2.57.13.
- T18: the deploy test holds with `ARC_PORTAL` pinned or not; durations are seconds; `cancelStale` on day 44 is ruling C5, documented.
- "M1.7 as ruled" isn't written down anywhere: open, asked the lead.
- Tests: forge 194 passed, 0 failed, 20 skipped (fork lane, no RPC). Unit 140 and 20. Linux: snapshot `prove:local` pass, `prove:step10` 32, `prove:open-check` 49; checks `prove:local` fails as it did before (anvil's `anvil_mine`). Fork proofs not run (no real RPC).
- Nothing deployed, broadcast, signed or pushed but this branch.