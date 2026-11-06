# Lane removal (2026-10-10): the LOCK lane is gone from Portal 9

**Owner decision (M, 2026-10-10):** no buyback-and-lock in Portal 9. Buyback-and-burn, buyback-and-LP (the LIQUIDITY
group) and holder / creator distributions stay. **Design:** [`VAULT_AND_LANE_REMOVAL_DESIGN.md`](VAULT_AND_LANE_REMOVAL_DESIGN.md)
§A and §F.1 (the lane part only). **Branch:** `portal9/lane-removal`, cut from `portal9/vault-design` (`8002ff1`). Not
pushed; no PR; nothing merged. The vesting vault (§C/§D, §F.2) is the next window and is **not** built here.

## 1. What changed

| Area | Before | After |
|---|---|---|
| `enum Lane` | `CREATOR, BURN, DIVIDENDS, LIQUIDITY, LOCK` | `CREATOR, BURN, DIVIDENDS, LIQUIDITY`. `LOCK` was the **last** member (index 4), so indices 0–3 are unchanged: `drawn[Lane]` keys, the `ExecutorDraw` / `ExecutorRefund` `Lane indexed` topics and `laneBudget(1 \| 3)` reads keep their values. An old caller passing lane 4 reverts on enum decoding |
| `alloc` | `uint16[5]` (creator, burn, dividends, liquidity, lock) | **`uint16[4]`** (creator, burn, dividends, liquidity), sum 10,000, in `LaunchParams`, `EscrowBinding`, `Launched`, `Bound`, `previewTerms`, `Escrow.alloc()`, the Portal's `_terms` / `_validate` and the escrow's `bind` (loops `i < 4`) |
| Escrow | `receipts()` included `drawn[LOCK]`; `ExecutorNotWired` ORed the LOCK share | R-ESC-1 identity without `drawn[LOCK]` (same commit as the enum: the escrow cannot drift); `ExecutorNotWired` on BURN \| LIQUIDITY. Storage: `_alloc` still one slot (64 of 256 bits), so `minCrankRaw` onwards keep their slots |
| Lane executor | BUY = burn + lock in one swap, tokens split pro rata, lock share to the vault (`_lock`, try/catch, `lockPending`, `retryLock`) | **BUY = burn only:** one `drawBudget(size, BURN)`, one swap with the tokens **straight to `0x…dEaD`**, one-lane refund (`_refund(c, lane, amount)`), `_commit`, `Burned(token, spent, got)`. Deleted: `_lock`, `retryLock`, `lockPending`, `BuyLegs`, `Ctx.budgetLock`, `LOCK_VAULT_GAS`, `LOCK_VAULT_RESERVE`, `InsufficientGasForVault`, `Locked`, `LockDeferred`, the `lockVault` immutable, the `t.vault() != lockVault` clause of `_auth`, the `IArgusLockVault` import. Constructor `(poolManager, positionManager, deployer)`. `_addLiquidity` uses `balanceOf` (no pending share to subtract). `Bucket` is 160 bits. **`bucketState(token)` returns the 4-tuple `(levelBuy, levelLiq, bucketBlock, cap)`** (design E item 16) |
| Group budgets | BUY group budget = `laneBudget(BURN) + laneBudget(LOCK)` (in `_read`, `_evaluate`, `_bucketPlan`, `bucketLevelsNow`) | `laneBudget(BURN)`. R-EX-2's per-group bucket is unchanged |
| Portal | `wire` cross-checked `laneExecutor.lockVault() == w.lockVault` (`IExecutorWiring`) | That check and `IExecutorWiring` deleted. **Kept:** the tenth wiring slot `PortalWiring.lockVault` (slot 7): non-zero, pairwise distinct (I8a's 45 pairs), excluded at §5 step 6, bound as the token's `vault`, reserved by `isReserved`. A comment says it now belongs to the vesting vault; the field is renamed `vestingVault` with the vault commit (design E item 18), not here |
| Token | binds and requires an excluded `vault` | **Unchanged** (the vesting vault takes the slot); interface NatSpec reworded |
| `IArgusLockVault` | the placeholder | **Deleted** (design A.2). `test/mocks/MockLockVault.sol` is replaced by `test/mocks/MockVestingVault.sol`, an empty stand-in that only has to exist (excluded, bound, reserved; nothing calls it). No vault interface was invented |
| NatSpec | "five lanes", "burn + lock", R-LV-1 couplings | four lanes; BUY = burn; the vault slot's new owner; CreatorRegistry: no registry path reaches a lock's beneficiary |

`CrankGroup { BUY, LIQUIDITY }` is kept as is (design A.1). `ArgusV6TaxHook` and `ArgusV6FeeRouter` are not involved.

## 2. Bytes (runtime, contracts-only build, frozen settings: 0.8.26, via-IR, 200 runs)

Before: `8002ff1`. After: this branch. Both from `forge build --skip test --skip script --sizes`; the src-only build
(`forge build src --skip test --skip script --sizes`) gives the same figures. They equal the design's §A.2 measurement.

| Contract | Before | After | Δ | Margin vs 24,576 | Margin vs the 24,000 gate |
|---|---|---|---|---|---|
| ArgusV6LaneExecutor | 20,011 | **17,465** | −2,546 | 7,111 | 6,535 |
| ArgusV6Escrow (per launch) | 14,962 | 14,900 | −62 | 9,676 | 9,100 |
| ArgusV6PartsFactory (embeds the escrow) | 22,992 | 22,930 | −62 | 1,646 | 1,070 |
| ArgusV6Portal | 22,694 | **22,646** | −48 | 1,930 | **1,354** |
| ArgusV6LaunchMath | 8,264 | 8,267 | +3 | 16,309 | 15,733 |
| ArgusV6Token / TaxHook / HookFactory / TokenFactory | 7,853 / 15,429 / 18,354 / 11,806 | unchanged | 0 | — | — |

Everything is under 24,576 and under the repo's 24,000 gate. The Portal stays **below R-POR-12's 1,500-byte audit-fix
margin** against 24,000 (1,354; it was 1,306): the design's E item 1, an owner decision for the vault window.

## 3. Files

**Contracts (commit 1):** `src/types/ArgusV6Types.sol`, `src/ArgusV6Escrow.sol`, `src/ArgusV6LaneExecutor.sol`,
`src/interfaces/IArgusV6LaneExecutor.sol`, `src/ArgusV6Portal.sol`, `src/interfaces/IArgusV6Portal.sol`,
`src/interfaces/IArgusV6Token.sol`, `src/interfaces/IArgusV6CreatorRegistry.sol`; deleted
`src/interfaces/IArgusLockVault.sol`, `test/mocks/MockLockVault.sol`; added `test/mocks/MockVestingVault.sol`.

**Scripts and tools (commit 2):** `script/Portal9DeployBase.sol` (executor constructor; the `lockVault` input stays until
V5, commented), `script/CheckPortal9.s.sol` (the `LaneExecutor.lockVault()` check dropped; the vault-slot checks
reworded), `script/CanaryPortal9.s.sol` (4-share literal; the `laneBudget(LOCK)` log dropped),
`script/DeployPortal9Line.s.sol` (log line); `tools/deploy-config/launch_verify.py` (`Launched` `uint16[4]`, 19 data words,
`alloc = w[10:14]`, later indices shifted) and its test; `tools/portal9-eventscan/` (`Locked` / `LockDeferred`
dropped from the executor's classes; README; `Launched` topic0 in the codec test; the synthetic `clean_logs.json`
re-encoded: only its four `Launched` logs changed); `tools/mutate/mutants/executor.json` (X6, X12–X16 deleted: lock-only;
X5 re-anchored; **X35** BUY tokens kept instead of burned, **X36** BUY refund dropped: added, not yet run) and
`escrow.json` (E1, E2 re-anchored); `tools/portal9-rehearsal` (stand-in `MockVestingVault`, same CREATE address);
`tools/portal9-deploy` (print line); `tools/deploy-config/README.md`.

Checked, no change needed: ArcK (`script/Portal9ArcConstants.sol`, `tools/deploy-config/arc_constants.py`), the Safe
bundle builder (`script/Portal9SafeBundle.s.sol`), `script/Portal9PortalStage.sol` (wires the kept slot),
`tools/check-sizes`, `tools/portal9-broadcast`, `preflight.py` / `measure.py` / `test_preflight.py` (the `lockVault` input
and PH-6 change with the stage-A vault, V5), `tools/p4b-crank-replay` and `tools/portal8-baseline` (Portal 8 evidence),
`docs/portal9/deploy/portal9-deploy-config.json` (its approved hash is not touched; the input stays until V5).

**Tests (commit 3):** see §4. **Docs (commit 4):** this file, the spec (v2.29 §0.21 item 10 and the lane sections),
`audit/AUDIT_CHANGELOG.md`, `audit/AUDIT_TEST_INDEX.md`, `SESSION_LOG.md`.

## 4. Tests

**Literals.** The 57 five-share `alloc` literals in 24 test files (plus the canary's one) became four-share literals by
one rule: `[c, b, d, q, l] → [c, b + l, d, q]`. The old LOCK share joins BURN, its BUY-group partner. So creator, dividends
and liquidity shares, and the **BUY group's budget**, are unchanged: the executor's bucket and `cap_g` expectations
and the Portal's `AllocationSum` / `DividendShareNotExact` vectors still hold. The default allocation is now
`[2,000, 4,000, 2,000, 2,000]`.

**Recomputed numbers:** `p1b/ArgusV6Escrow.t.sol`: BURN budgets 140,000 → 280,000 (`test_R_ESC_1_receiptsBalanceDerivedWithReclassified`,
`test_R_ESC_7_drawAndRefundBudget`); the donation tests check LIQUIDITY 154,000 / 155,400 (LOCK's old figures) and BURN
308,000 / 310,800; the drain draws BURN 280,000 + LIQUIDITY 140,000; `test_R_ESC_1_sharesFloorOnIndivisibleReceipts`
(mutants E3/E4) loops four lanes, BURN 2, the others 1. `p1b/ArgusV6EscrowInvariant.t.sol`: `laneSeed % 2`, LOCK out of
I-3 and I-4. `p1d/ArgusV6Portal.t.sol`: loop bound 4. `p1d/ArgusV6PortalPermit.t.sol`: the hard-coded `launchWithPermit`
signature string is `uint16[4]`. `p4c/ArgusV6P4cBucketSplit.t.sol`: the `laneBudget(LOCK)` mocks dropped, `Lane[2]`.
`p4a/ArgusV6LaneExecutor.t.sol::test_R_EX_2_bucketFairShareThreshold`: BUY's level is pinned at its measured `cap_g`. It
was pinned at `cap − fairUnits`, which equalled `cap_g` only by rounding: BURN's budget is now one floored figure, not
two, and the two `cap_g` floors land one unit apart. `bucketState` decoders: 4-tuple everywhere.

**Deleted (lock-only; none cited by the audit test index):** `test/p0/MockLockVault.t.sol` (the whole `p0` group);
`p4a`: `test_R_LV_1_vaultFailureNeverRevertsCrankBurnStillExecutes`, `test_R_LV_1_retryLock`,
`test_R_LV_1_retryLockGasStarvedReverts`, `test_R_LV_1_gasStarvedCallerReverts`, `test_R_LV_1_pendingLockNotUsedByLiquidity`,
`test_R_EX_0_buyBurnOnlyAndLockOnly` (replaced, below); `integration`: `test_e2e_retryLockAfterFailingVault_bothOrderings`,
`test_R_POR_11_wrongVaultRefused`; `p1d/ArgusV6PortalWiring.t.sol`: the "executor's vault differs" cases (the slot's
zero and duplicate cases stay; `_checkTriangleAndVault` → `_checkTriangle`).

**Renamed (none cited by the audit test index, so no index row changes):**
`test_R_EX_0_buyBurnAndLockInOneSwap_allOrderingsDecimals` → `test_R_EX_0_buyBurnInOneSwap_allOrderingsDecimals`;
`test_R_LV_1_pendingLockNotUsedWhenTokensBind` → `test_R_EX_4_tokensBindEveryBoughtTokenAdded` (kept as the R-EX-4
"tokens bind" case, no pending share); fork `test_fork_buyCrankBurnAndLockOneSwap_{EURC,USDC}` →
`test_fork_buyCrankBurnOneSwap_{EURC,USDC}`.

**New:**

| Test | Proves |
|---|---|
| `p4a/ArgusV6LaneExecutor.t.sol::test_LaneRemoval_buyCrankSendsEveryBoughtTokenToDead` | Both orderings, a burn-heavy and a burn-light allocation, full and partial fills: the PoolManager's token balance falls by exactly what dEaD gains, `Burned` reports the whole output, and the executor, vault slot, escrow, locker and Portal stand-in hold no more launch tokens than before |
| `p4a/ArgusV6LaneExecutor.t.sol::test_LaneRemoval_noFunctionRoutesQuoteIntoALock` | `retryLock`, `lockVault`, `LOCK_VAULT_GAS`, `lockPending`, `budgetLock` all revert (no such selector); the escrow refuses lane 4 on `drawBudget`, `refundBudget` and `laneBudget`; a full `crank` emits neither old lock topic, gives the vault slot no token, no quote and no allowance, and leaves the executor no quote |
| `p1d/ArgusV6Portal.t.sol::test_LaneRemoval_allocSumEnforcedOverFourLanes` | `AllocationSum(9,999)`, `(10,001)` and `(8,000)` (the old default without its fifth share); each lane alone at 10,000 launches and the escrow binds the same four shares; the five-share `previewTerms` selector is gone |
| `p1b/ArgusV6Escrow.t.sol::testFuzz_LaneRemoval_bindSumsExactlyFourShares` | Fuzz: any four shares not summing to 10,000 → `SharesInvalid`; otherwise `DividendShareNotExact` / `ExecutorNotWired` exactly when they apply, else it binds |

**Runs** (this machine, one group or file at a time, Foundry 1.7.1, default profile; fork suites with `ARC_RPC_URL`):

All at `6163ef3` (tests commit; `src/` as at `077f682`). Pass / fail / skip; "fork" = of which need `ARC_RPC_URL`.

| Group or file | Pass | Fail | Skip | Of which fork |
|---|---|---|---|---|
| `test/p1a/*` | 99 | 0 | 0 | 15 |
| `test/p1b/*` | 58 | 0 | 0 | 8 |
| `test/p1c/*` | 44 | 0 | 0 | 8 |
| `test/p1d/*` | 59 | 0 | 0 | 7 |
| `test/p2a/*` | 41 | 0 | 0 | 0 |
| `test/p2b/*` | 90 | 0 | 0 | 8 |
| `test/p3/*` | 39 | 0 | 0 | 2 |
| `test/p4a/*` | 41 | 0 | 0 | 8 |
| `test/p4b/*` | 36 | 0 | 0 | 36 |
| `test/p4c/*` | 8 | 0 | 0 | 0 |
| `test/p8diff/*` | 18 | 0 | 0 | 11 |
| `test/fullline/*` | 32 | 0 | 0 | 8 |
| `test/integration/*` | 28 | 0 | 0 | 3 |
| `test/ia/IA1Coverage.t.sol` | 1 | 0 | 0 | 0 |
| `test/ia/IA1Findings.t.sol` | 1 | 0 | 0 | 0 |
| `test/ia/IA1RegistryFindings.t.sol` | 1 | 0 | 0 | 0 |
| `test/ia/IA2Findings.t.sol` | 4 | 0 | 0 | 0 |
| `test/ia/IA2R2Gas.t.sol` | 1 | 0 | 0 | 0 |
| `test/ia/IA2R2Inflow.t.sol` | 6 | 0 | 0 | 0 |
| `test/ia/IA2R2Info.t.sol` | 4 | 0 | 0 | 0 |
| `test/ia/IA3Findings.t.sol` | 2 | 0 | 0 | 0 |
| `test/ia/IAR1DonationRefused.t.sol` | 3 | 0 | 0 | 0 |
| `test/ia/IAR1Gas.t.sol` | 1 | 0 | 0 | 0 |
| `test/ia/IAR1LockerCredit.t.sol` (2 suites) | 7 | 0 | 0 | 0 |
| `test/ia/IAR1Reserved.t.sol` | 2 | 0 | 0 | 0 |
| `test/ia/IAVAFindings.t.sol` | 3 | 0 | 0 | 0 |
| `test/ia/IAVAInflowGas.t.sol` | 2 | 0 | 0 | 0 |
| `test/ia/IAVAPosmSweep.t.sol` | 3 | 0 | 0 | 0 |
| `test/ia/fork/IA3FindingsFork.t.sol` | 2 | 0 | 0 | 2 |
| `test/ia/fork/IAVAFork.t.sol` | 2 | 0 | 0 | 2 |
| `test/deploy/fork/ArgusV6DeployConfig.t.sol` | 5 | 0 | 0 | 5 |
| `test/deploy/fork/SafeProxyCodeFork.t.sol` | 3 | 0 | 0 | 3 |
| `test/deploy/fork/SafeSetupDelegatecallFork.t.sol` | 4 | 0 | 0 | 4 |
| `test/deploy/fork/SafeVersionsFork.t.sol` | 13 | 0 | 0 | 13 |
| `test/deploy/fork/ToolingD1GateFork.t.sol` | 12 | 0 | 0 | 12 |
| **Total** | **675** | **0** | **0** | **163** |

`test/arc/*` and `test/rehearsal/*` have no tests (helpers and fixtures only). **Compile note:** `test/integration`
first failed to compile (via-IR "stack too deep", 1 slot). The frame was in
`fork/ArgusV6LaneExecutorIntegrationFork.t.sol`: `_launch` (unchanged but for the `uint16[4]` literal) inlined into the
two-ordering loops. Fixed in test code only: `_launch` split into `_launchParams` / `_hookSalt`, the loops unrolled into
helpers. `LaneIntegrationBase._crank`'s log parsing and the permit / skip / same-block tests were also split into
helpers (event data decoded into memory structs) while the frame was being located; that file compiled either way.

**Not run, and why:** `test/deploy/fork/ArgusV6DeployScripts.t.sol` and `test/ia/IA3DeployChecks.t.sol`: too big for this
machine (8 GB + 12 GB swap); both updated (the first's literals, sums and mock; the second needed no change, its
`lockVault` input stays) and must run on a larger machine. `make ci` / `make test`: never run here (memory). The
mutation lists: `make mutate-check` passes for every lane-touched list; the new X35 / X36 have **not been run**.

## 5. Pending (not done here, by instruction)

- **Pending regeneration** (do **not** trust until regenerated, once, after the vault's V5, design F.3): every CREATE2
  prediction (the executor's constructor changed, so its address, the PartsFactory's and the hook init code move; the
  Portal's bytecode changed); `docs/portal9/deploy/portal9-predicted-addresses*.json`; the SafeTx anchor sheet
  (`portal9-safe-tx-anchors.json`); the `.anvil` bundles and their hashes; the rehearsal fixture and log
  (`portal9-rehearsal-log.anvil.txt`, `portal9-deploy-config.anvil.json`'s MockLockVault notes, historical);
  `tools/deploy-config/fixtures/launch-verify-usdc-canary.json` (five-lane `Launched`; its test re-shapes the one log
  until then); the keeper's and site's ABIs and PINS.
- **The vesting vault** (design §C, §D, §F.2): `ArgusV6VestingVault`, the dev lock in `LaunchParams`, the
  `lockVault` → `vestingVault` rename, the stage-A deploy, `CheckPortal9` pins, preflight / measure / config, eventscan's
  vault events, the dev-lock canary. The spec's vault sections (§0 item 1, §6.13 R-LV-1, §7, §10 step 3.4, §15's
  dependency entry, DEC-4's vault part) stay **PENDING**.
- REQUIREMENTS rows (R-LV-1, R-EX-0, R-EX-5, the LV-qN blockers) and the decisions register: not edited here (the
  design's L6 lists them; this window's brief named the spec, the changelog, this file and the session log).
- `tools/mutate/mutants/deploygates.json` G37 is stale **at the base commit** (its `find` string predates `fb2f551`'s
  reworded comment); not lane-related, not fixed here.

## 5a. Status of §4–§5 after the vesting vault (2026-10-12)

Closed by later work on `portal9/vesting-vault` (cited by commit); the rest stays open with its owner.

| Item (§) | Status | Where |
|---|---|---|
| The vesting vault (§5) | **Closed**: `ArgusV6VestingVault`, the partial dev lock, the `lockVault` → `vestingVault` rename, the stage-A deploy, `CheckPortal9` pins, preflight / measure / config, eventscan's vault events, the dev-lock canary | V0 `4181b9f`, V1 `6d553f4`, V2 `81ff841`, V3 `3757dcb`, V5 `b10654b`, `163fabf`, `51f1b44`; `V5.md` |
| The spec's vault sections (§5: §0 item 1, §6.13 R-LV-1, §7, §10 step 3.4, §15, DEC-4's vault part) | **Closed**: spec v2.30 (§0.22; R-LV-1 removed, R-VV-1…R-VV-13) | `66f046f` |
| REQUIREMENTS rows R-LV-1, R-EX-0, R-EX-5 and the LV-qN blockers; the decisions register (§5) | **Closed**: R-LV-1 REMOVED, R-EX-0 DECIDED, the LV-qN blockers retired; register DR-C-64 done, DR-C-65…DR-C-89 | `66f046f`; the register commit of session (aa) |
| X35 / X36 not run (§3, §4) | **Closed**: both KILLED | `e742707`; `audit/mutation/vesting-vault/RESULTS.md` |
| `deploygates.json` G37 stale (§5) | **Closed**: re-anchored; `make mutate-check` 20 lists, 382 mutants, valid | `1a06624` |
| `ArgusV6DeployScripts.t.sol`, `IA3DeployChecks.t.sol` not run (§4) | **Closed**: 8 / 8 and 59 / 59 (the 16 IA3 failures were a test-setup bug since `d6027722`, fixed in `a08bab1`) | `SESSION_LOG.md` (z); `V5.md` §3, §7 |
| Pending regeneration (§5): predictions, the SafeTx anchor sheet, the `.anvil` bundles, the rehearsal fixture and log, `launch-verify-usdc-canary.json`, the keeper's and site's ABIs and PINS | **OPEN** (the dev team; M approves the regenerated config hash, DEPLOY-15) | `V5.md` §8 |
| Keeper and site (§6) | **OPEN** (the dev team; Potato reviews): re-inventory against PR #145; the site on PR #144 | spec v2.30 §0.22 D (C6) |

## 6. What `keeper/` and `ark-web/` will need (not touched here)

**Keeper** (read from `portal9/keeper-day1`, head `b0e5c96`; re-inventory against PR #145 first, design A.6):
- `src/modules/p9/planner.ts`: drop `LOCK_DEFERRED_TOPIC`, the `lockPending` branch (`lock-pending` / `lock-deferred`
  alerts) and the `retryLock` push; BUY budget = `laneBudget(BURN)` alone (was burn + lock).
- `read.ts`: `bucketState` is a **4-tuple** `(levelBuy, levelLiq, bucketBlock, cap)`; read `laneBudget` for lanes 1 and 3
  only (not 4); drop `budgets.lock`. `status.ts`, `monitor.ts`, `events.ts`, `receipts.ts`, `dispatch.ts`, the p9 `Action`
  union (`retryLock` out), `scripts/rehearse-p9.ts`.
- Regenerate `abi/p9/ArgusV6LaneExecutor.json` (constructor 3 args; no `lockVault`, `retryLock`, `LOCK_VAULT_GAS`,
  `Locked`, `LockDeferred`, `InsufficientGasForVault`), `ArgusV6Portal.json`, `ArgusV6Escrow.json`, `PINS.json`, `SOURCES.json`.
  New selectors / topics: `launch` 0x59a8d3e5 → **0xe4bb3709**; `launchWithPermit` 0xe1616dda → **0xad996317**;
  `previewTerms(address,uint16,uint16,uint16[4])` 0x81c219cc → **0x78a639da**; `bind` 0xc0586e0e → **0x81fdf1fe**;
  `Launched` 0x46ecfa7c… → **0xbeab4017325c44f2a1b045bfaae7f7b9beb9852acc7ebbe0a1620cb79dc24a4c**; `Bound` 0x630c570c… →
  **0x4e3e21a314cd47ce8f9b195ddaa43f8c014292650ad828504ddab09f639bb02e**. `alloc()` and `bucketState` keep their
  selectors but return shorter tuples.
- `soak/contracts/SoakMocks.sol` (`retryLock`, the 5-tuple, `uint16[5]`) and the soak artifact; tests: delete
  `test/lock-signals.test.ts`, edit `test/p9.test.ts`, `test/rehearse-p9.test.ts`; `HANDOFF.md` item 3 (lock alerts)
  retired. The Portal 8 `buyAndLock` / `lockExecutor` code in `src/modules/p8/*` stays.

**Site** (`ark-web/`): no Portal 9 code on any local branch (its create page launches Portals 6/7 with four shares; nothing
reads a lock lane). The Portal 9 site is PR #144: four-share allocation in the launch form and `launchDigest` builder
(it encodes `p`, so only the `uint16[4]` type changes), regenerated ABIs (the selectors above), no lock-lane UI or
`Locked` / `LockDeferred` decoding; the dev-lock UI comes with the vault (design E item 19).
