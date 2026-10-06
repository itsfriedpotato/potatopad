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
