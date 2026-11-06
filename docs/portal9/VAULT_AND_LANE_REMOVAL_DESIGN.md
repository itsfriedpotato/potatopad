# Design: lock lane removal and the dev-supply vesting vault

**Status:** design only, for the owner's review. No `src/`, `script/`, `tools/`, `keeper/` or `ark-web/` change on this
branch. **Branch:** `portal9/vault-design`, cut from `portal9/spec-v2.29` (`b23ed4d`), which sits on
`portal9/deploy-tooling-d1` and `portal9/delta-decided`. **Date:** 2026-10-10.

**Owner decisions this design follows (M, 2026-10-10; not re-opened here):**

1. **Remove the LOCK lane** from Portal 9. There is no buyback-and-lock. These fee features stay:
   - buyback and burn;
   - buyback and LP (the LIQUIDITY group);
   - distributions to holders and creators.
2. **A vesting vault** locks dev supply at launch. It is optional, inside the existing one-signature launch. The launcher
   picks the schedule within limits. There are two schedule types:
   - (a) everything at one unlock time;
   - (b) equal amounts per interval over N intervals, optionally after a cliff.
3. **The beneficiary** defaults to the wallet that made the lock. The locker may name another wallet **at lock time**.
   After that it is **fixed forever**: no transfer, no redirect, no admin override. A later, separate lock can name
   another wallet.
4. **General-purpose:** anyone can lock any ERC-20 later under the same rules. The launch-time dev lock is one user of it.
5. **I7** (bond badge timing) is an accepted risk and out of scope here.

**How the numbers were measured.** Every byte figure below comes from a **contracts-only** build, `forge build src --skip test
--skip script --sizes`, with the frozen settings (0.8.26, via-IR, 200 runs). Each build ran on a **throwaway local
branch**. That branch was deleted afterwards and nothing from it is committed. Its code was a minimal working edit, not
production code:
- the lane removal;
- then a sketch of the vault and of integration option 1 in three variants.

Gas figures are **estimates** (cold-slot arithmetic, explained where they appear). No test was compiled (memory).

**Two Portal margins.** The brief's "~1,882 bytes" is the margin to EIP-170 (24,576). The repo's CI gate and
R-POR-12's "≥ 1,500 bytes for audit fixes" are measured against **24,000**: P1d-2 reported 22,191 bytes as "a margin of
1,809", and 22,191 + 1,809 = 24,000. Against 24,000, the Portal has been at **1,306** since Delta D1, **already below
1,500**. Both margins are given everywhere below.

---

## A. Lane removal inventory

### A.1 Does removing `Lane.LOCK` shift enum indices or storage?

- **Enum indices: no shift.** `Lane { CREATOR, BURN, DIVIDENDS, LIQUIDITY, LOCK }` (`src/types/ArgusV6Types.sol:20-26`).
  `LOCK` is the **last** member (index 4). Deleting it leaves CREATOR=0, BURN=1, DIVIDENDS=2, LIQUIDITY=3 unchanged.
  The same holds for:
  - `drawn[Lane]` keys in the escrow;
  - the `ExecutorDraw` / `ExecutorRefund` event topics (`Lane indexed`);
  - the keeper's `laneBudget(1|3)` reads.
  
  `CrankGroup { BUY, LIQUIDITY }` is **kept as is**: BUY becomes burn-only, but renaming it would change no number and
  would only churn ABIs and the keeper.
- **Storage: no layout shift in any contract that keeps state across launches.**
  - **Escrow** (per launch): `uint16[5] _alloc` (80 bits) → `uint16[4]` (64 bits). Both fill exactly one slot, and a
    fixed array always starts a new slot, so `minCrankRaw` and everything after it keep their slots. `drawn[Lane.LOCK]`
    simply stops being written.
  - **Lane executor** (singleton): `Bucket` loses `uint96 lockPending` (256 → 160 bits) and `BuyLegs` is deleted. Both
    live in per-token mappings, so nothing else moves.
  - **None of these is deployed yet**, so no storage migration exists. They are not upgradeable either. (The Portal 9
    line has not been broadcast. Every CREATE2 prediction is already pending regeneration after D1.)
- **ABI.** The ABI changes wherever `uint16[5] alloc` appears: `LaunchParams`, `EscrowBinding`, `Launched`, `Bound`,
  `previewTerms`, `Escrow.alloc()`. It also changes on the executor surface, listed in A.2.

**Keeping the ABI and storage changes minimal: two ways.**

- **(i) Recommended: real deletion.**
  - `alloc` becomes `uint16[4]`.
  - `Lane.LOCK`, the executor's lock path and `IArgusLockVault` are deleted.
  - The `PortalWiring` **slot 7 is kept** and re-pointed at the vesting vault: renamed `lockVault` → `vestingVault` in
    the integration commit, same position. That keeps the ten-address wiring, `DuplicateWiredAddress`, the exclusion
    list and `isReserved` structurally unchanged.
  - Why this is the right trade:
    - nothing is deployed;
    - every address and pin regenerates anyway;
    - the keeper and site ABIs must be regenerated after D1 regardless.
- **(ii) Rejected: keep `uint16[5]` and refuse `alloc[4] != 0`.** The ABI shape stays, but the code keeps a dead lane, a
  dead `Lane.LOCK`, and a fifth `termsHash` word that is always 0. It saves no bytes. Every reader would still have to
  know the slot is dead. It buys nothing that (i) does not, because no ABI is frozen yet.

### A.2 Inventory: contracts (`contracts-portal9/src/`, line numbers at `b23ed4d`)

| Where | What | Change | Risk |
|---|---|---|---|
| `types/ArgusV6Types.sol:18-26` | `enum Lane {…, LOCK}` + NatSpec "five post-treasury lanes" | Delete `LOCK`; NatSpec "four lanes" | None (last member, A.1) |
| `types/ArgusV6Types.sol:28` | `CrankGroup` NatSpec "BUY = burn + lock in one swap" | NatSpec: "BUY = burn" | None |
| `types/ArgusV6Types.sol:92` | `LaunchParams.alloc uint16[5]` | `uint16[4]` (creator, burn, dividends, liquidity) | ABI and `termsHash` change (4 words, not 5); `launchDigest` changes with it (it hashes `abi.encode(p)`) |
| `types/ArgusV6Types.sol:202` | `EscrowBinding.alloc uint16[5]` | `uint16[4]` | Escrow ABI only |
| `ArgusV6Escrow.sol:20` | NatSpec receipts identity incl. `drawn[LOCK]` | Drop the term | — |
| `ArgusV6Escrow.sol:72, 117, 206` | `_alloc`, `Bound(... uint16[5] ...)`, `alloc()` | `uint16[4]` | `Bound` event topic changes (indexers) |
| `ArgusV6Escrow.sol:173` | `for (i < 5)` sum | `i < 4` | — |
| `ArgusV6Escrow.sol:180` | `ExecutorNotWired` check ORs `alloc[LOCK]` | Drop the LOCK term | — |
| `ArgusV6Escrow.sol:234` | `receipts()` adds `drawn[Lane.LOCK]` | Drop the term | **R-ESC-1 identity**: must drop in the same commit as the enum, or the escrow stops compiling (no silent drift) |
| `ArgusV6Escrow.sol:82, 258, 518` | NatSpec "BURN, LIQUIDITY, LOCK" | "BURN, LIQUIDITY" | — |
| `ArgusV6Escrow.sol:260, 532` | `laneBudget` / `refundBudget` refuse CREATOR and DIVIDENDS | Unchanged (LOCK no longer exists, so it cannot be passed) | An old ABI calling with `lane = 4` reverts on enum decoding: correct |
| `ArgusV6LaneExecutor.sol:27` | `import IArgusLockVault` | Delete | — |
| `ArgusV6LaneExecutor.sol:36-43` | Contract NatSpec "BUY = burn and lock in ONE swap, pro rata" | "BUY = burn: one swap, tokens straight to 0x…dEaD" | — |
| `ArgusV6LaneExecutor.sol:58-61` | `LOCK_VAULT_GAS` (300,000), `LOCK_VAULT_RESERVE` (40,000) | Delete | Mutants in `tools/mutate/mutants/executor.json` go with them |
| `ArgusV6LaneExecutor.sol:70-71` | `address public immutable lockVault` | Delete | Constructor shape changes → the executor's CREATE2 address changes → PartsFactory (embeds it in the locker init code) and the hook init code (embeds it) change → every prediction moves (already pending after D1) |
| `ArgusV6LaneExecutor.sol:85-97` | `Bucket.lockPending uint96` + NatSpec | Delete the field | Slot 2 shrinks to 160 bits; mapping only (A.1) |
| `ArgusV6LaneExecutor.sol:99-109` | `struct BuyLegs` (eight fields) | Delete | — |
| `ArgusV6LaneExecutor.sol:137` | `Ctx.budgetLock` | Delete | — |
| `ArgusV6LaneExecutor.sol:165-172` | Constructor `(pm, posm, lockVault_, deployer_)` | `(pm, posm, deployer_)` | Deploy script and `CheckPortal9` change (A.3) |
| `ArgusV6LaneExecutor.sol:208-212` | `retryLock(token)` | Delete | Keeper action removed (A.5) |
| `ArgusV6LaneExecutor.sol:221` | `_auth`: `t.vault() != lockVault` → `BindingMismatch` | Drop that clause | The executor no longer authenticates the token's vault. Correct: it never touches it. The token still binds the vault (A.2 Token row) |
| `ArgusV6LaneExecutor.sol:260, 283, 333, 727` | `budgetBurn + budgetLock` (group budget, `_groupCaps`, `bucketLevelsNow`) | `budgetBurn` | The BUY group's `cap_g` share changes for a launch that would have funded LOCK. With LOCK gone it is just BURN's share. R-EX-2's bucket proof is per group and unaffected |
| `ArgusV6LaneExecutor.sol:342-368` | `_executeBuy`: pro-rata draw from BURN and LOCK, swap to self or dEaD, two-lane refund, token split, `_lock` | One draw from BURN, swap **straight to dEaD**, one-lane refund, `_commit`, `Burned(token, spent, got)` | Simpler; the "with no lock share the tokens go straight to dEaD" path becomes the only path. Test `Burned` values: for a pure-burn launch they are unchanged |
| `ArgusV6LaneExecutor.sol:370-396` | `_lock` (approve + `deposit{gas:300k}` try/catch, `lockPending`, `Locked`, `LockDeferred`, `InsufficientGasForVault`) | Delete | Removes IA3-008 (the Info finding "a vault deposit … can revert `_lock`", §15) at the root |
| `ArgusV6LaneExecutor.sol:428, 498-503` | `_refund(c, laneA, a, laneB, b)` | `_refund(c, lane, amount)` | — |
| `ArgusV6LaneExecutor.sol:431-442` | `_addLiquidity`: `balanceOf − lockPending` | `balanceOf` | The executor held a lock share only between a failed vault call and its retry. Without the lane, every launch token it holds is LIQUIDITY residue (R-EX-4 carry) |
| `ArgusV6LaneExecutor.sol:711-714` | `bucketState → (…, uint64 cap, uint96 lockPending)` | 4-tuple (drop `lockPending`) | Keeper `read.ts` and soak mocks decode a 5-tuple (A.5). **Keep the 5-tuple returning 0** only if the keeper must stay ABI-stable across the cutover; recommendation: change it, because the keeper's p9 ABI is regenerated anyway |
| `interfaces/IArgusV6LaneExecutor.sol:7-22, 39-40, 50-53, 74-75, 84-87, 94-96, 104-109` | NatSpec, `Locked`, `LockDeferred`, `InsufficientGasForVault`, `retryLock`, `lockVault`, `bucketState` tuple | Delete / reword to match | Event topics `Locked` / `LockDeferred` disappear (eventscan, canary) |
| `ArgusV6Portal.sol:60-64` | `interface IExecutorWiring { lockVault() }` | Delete | — |
| `ArgusV6Portal.sol:264` | `wire`: `_expect(laneExecutor, lockVault.selector, w.lockVault)` | Delete. In the integration commit, **replace** it with a check that the vault is the expected contract (C.13) | R-POR-11 text changes ("`laneExecutor.lockVault()`" leaves the list) |
| `ArgusV6Portal.sol:180, 355, 400` | `LaunchedData.alloc`, `_terms(... uint16[5] ...)`, `previewTerms(... uint16[5] ...)` | `uint16[4]` | `Launched` topic and `previewTerms` selector change (site, keeper, eventscan, `launch_verify.py`) |
| `ArgusV6Portal.sol:456` | `_validate`: `for (i < 5)` | `i < 4` | `AllocationSum` / `DividendShareNotExact` test vectors are recomputed |
| `ArgusV6Portal.sol:220, 233, 547, 556, 749` | `w.lockVault` in the zero check, distinct check, exclusion list, `bindHook(…, w.lockVault, …)`, `isReserved` | **Keep** (slot re-pointed to the vesting vault; rename in the integration commit) | The vault must stay excluded, reserved and bound (C.11) |
| `interfaces/IArgusV6Portal.sol:18, 31-33, 98, 128-132, 140` | `PortalWiring.lockVault`, NatSpec "Lock-vault coupling (R-LV-1…)", `Launched … uint16[5]`, `wire` NatSpec, `previewTerms` | `uint16[4]`; NatSpec rewritten; field renamed with the vault commit | — |
| `ArgusV6Token.sol:95, 154-171, 106` (`vault`, `bindHook(… vault_ …)`, `HookBound`) | The token binds and requires an excluded `vault` | **Keep unchanged.** The vesting vault takes this slot | None. The token is the cheapest place to leave as is: no byte, ABI or test change |
| `interfaces/IArgusV6Token.sol:14-21` | NatSpec "Lock-vault coupling (R-LV-1 q4, OPEN)" | Reword: "the vesting vault; excluded, so locked tokens earn no dividends" | — |
| `interfaces/IArgusV6CreatorRegistry.sol:18-19` | NatSpec "Lock-vault coupling (R-LV-1 q3, OPEN): what recovery … does to the vault's unlock recipient" | Reword: "none: a lock's beneficiary is fixed at lock time; no registry path reaches it" | — |
| `interfaces/IArgusLockVault.sol` (whole file) | The placeholder | Delete (lane commit); the vault ships its own `IArgusV6VestingVault` (vault commit) | `test/mocks/MockLockVault.sol` imports it and must go in the same commit (a contracts-only build still compiles `test/` helpers; seen while measuring) |
| `ArgusV6TaxHook.sol` | — | No change. The hook knows no lane (it reads only `dividendShareBps`) | — |
| `ArgusV6FeeRouter.sol` | — | **Not involved** (its `allocated` is the per-token owed ledger, not lane allocation) | — |
| `factories/ArgusV6PartsFactory.sol` | Embeds the escrow's creation code and the executor address | No source change; bytes shrink with the escrow (−62) | — |

**Bytes saved by the lane removal (measured, runtime, contracts-only build):**

| Contract | Before | After | Saved | Margin vs 24,576 | Margin vs 24,000 gate |
|---|---|---|---|---|---|
| ArgusV6LaneExecutor | 20,011 | **17,465** | **−2,546** | 7,111 | 6,535 |
| ArgusV6Escrow (per launch) | 14,962 | 14,900 | −62 | 9,676 | 9,100 |
| ArgusV6PartsFactory (embeds the escrow) | 22,992 | 22,930 | −62 | 1,646 | 1,070 |
| ArgusV6Portal | 22,694 | **22,646** | **−48** | **1,930** | **1,354** |
| ArgusV6Token, TaxHook, HookFactory, TokenFactory, LaunchMath | — | — | 0 | unchanged | unchanged |

The Portal saves little: it never ran the lane. It loses one wiring `_expect`, the `IExecutorWiring` selector and one
loop iteration. The lane removal does **not** fund much of the vault integration on the Portal (D.1).

### A.3 Inventory: deploy scripts and config (`contracts-portal9/script/`, `docs/portal9/deploy/`)

| Where | What | Change |
|---|---|---|
| `script/Portal9DeployBase.sol:33, 59, 221, 248, 988` | `lockVault` in the config and line structs; read `.addresses.lockVault`; `_hasCode`; `_nonNull` | **Keep the input** (it becomes `vestingVault`) **if** the vault is deployed outside stage A. **Recommended:** deploy it **in stage A** as a CREATE2 singleton (it has one constructor argument, the Safe), so the input and its has-code check go and the vault is predicted like everything else (`N_LINE` 16 → 17) |
| `script/Portal9DeployBase.sol:1144` | Executor constructor `(pm, posm, lockVault, deployer)` | `(pm, posm, deployer)` |
| `script/Portal9DeployBase.sol:1181, 1238, 1259, 1276` | Portal wiring `lockVault:`; the predicted file's lockVault (read, guard, write) | Re-pointed at the stage-A vault |
| `script/Portal9PortalStage.sol:61, 73, 111` | Wiring field, has-code check, wire argument | Same |
| `script/CheckPortal9.s.sol:147-148, 183` | "lock vault = config", "has code", `LaneExecutor.lockVault()` | Drop the executor check; add the vault's code hash, `sweeper() == Safe` and its constants (C.13) |
| `script/DeployPortal9Line.s.sol:24, 30` | Logs "(lock vault, input)" | Log the deployed vault |
| `script/CanaryPortal9.s.sol:100-101, 646` | `_alloc()` 5-element literal; logs `laneBudget(Lane.LOCK)` | 4-element literal; drop the log. The canary's `Locked` assertion (TOOLING_D1 "Pending") is dropped. Add a dev-lock canary launch instead (F.2) |
| `docs/portal9/deploy/portal9-deploy-config.json:146, 807, 854, 858` | `"lockVault": null`, order comment, required-code / input lists | Remove; the vault is a stage-A output |
| `docs/portal9/deploy/portal9-deploy-config.anvil.json:9, 156, 661, 708, 712` | MockLockVault fixture | Remove |
| `docs/portal9/deploy/portal9-predicted-addresses.anvil.json:41` | lockVault | Regenerate |
| `docs/portal9/deploy/portal9-safe-tx-anchors.json:2` | "changes when the lock vault lands" | Regenerate (pending anyway) |
| `docs/portal9/deploy/DEPLOY_RUNBOOK.md:70, 277, 831, 850` | Prereq row 10 (lock vault), steps | Rewrite: the vault is deployed in stage A; no external prerequisite |
| `…/portal9-rehearsal-log.anvil.txt`, `R18_GK15_LOCAL_REHEARSAL_2026-10-06.md:9`, `GK15_REHEARSAL_PREPARATION.md:7` | MockLockVault stand-in history | Historical: annotate, do not rewrite |

### A.4 Inventory: tools (`tools/`)

| Where | Change |
|---|---|
| `deploy-config/preflight.py:63, 183, 423-426` | Drop `lockVault` from REQUIRED_ADDRESSES, the PH-6 must-not-equal-Safe list and the R-LV-1 has-code check (the vault becomes a stage-A output) |
| `deploy-config/measure.py:182, 869, 902, 909` | Drop from INPUT_ADDRESSES, the template and `requiredCode` |
| `deploy-config/test_preflight.py:53-80, 187, 286, 295, 323-324` | Edit lists; trim `test_PH6_buyback_wallet_or_lock_vault_as_the_safe_is_refused` to the buyback half |
| `deploy-config/test_portal9_deploy.py:157` | Expected wiring keys |
| `deploy-config/launch_verify.py:34, 55, 128-140` | `Launched` signature `uint16[5]` → `uint16[4]`; 20 → 19 data words; `alloc = w[10:14]`; shift the later indices |
| `deploy-config/README.md:163` | Doc |
| `portal9-deploy:512` | "(lock vault, input)" line |
| `portal9-rehearsal:6, 48, 168-172` | Drop the `forge create MockLockVault` stand-in step |
| `portal9-eventscan/eventscan.py:77, 200, 203, 280`, `README.md:40, 96, 103`, `tests/fixtures/{config,predicted}.json`, `tests/test_eventscan.py:74, 161` | Drop `Locked` / `LockDeferred` and the executor-vault wiring check; alloc fixture 5 → 4; add the vault's `Locked` / `Released` / `SurplusSwept` (C.9) |
| `mutate/mutants/executor.json:2, 86, 92-99, 105`; `escrow.json:15-16`; `portal.json:172-173`; `py-mutants/deploytools.json:52-54` | Delete the retryLock / lockPending / LOCK_VAULT_GAS mutants; update find-strings that contain `drawn[Lane.LOCK]` / `w.lockVault`; trim the PH-6 mutant |
| `portal8-baseline/fetch_and_match.py:39` | Portal 8's `ArgusV5LockVault`: baseline evidence, leave |

Not affected: `tools/check-sizes`, `tools/portal9-broadcast`. No Python tool imports a Lane index; the only alloc-shape
readers are `launch_verify.py` and the eventscan fixture.

### A.5 Inventory: tests (`contracts-portal9/test/`)

- **Scale.** 24 test files, 57 five-element `alloc` literals, in 18 of the 22 suites. Untouched: `arc`, `p1a`, `p8diff`,
  `rehearsal`.
- **Delete outright:**
  - `test/mocks/MockLockVault.sol` and `test/p0/MockLockVault.t.sol`;
  - `p4a/ArgusV6LaneExecutor.t.sol`: `test_R_LV_1_retryLock` (925-979), `test_R_LV_1_retryLockGasStarvedReverts`
    (985-998), and the vault-failure tests (886-905, 1023-1044);
  - `integration/ArgusV6LaneExecutorIntegration.t.sol::test_e2e_retryLockAfterFailingVault_bothOrderings` (192-219).
- **Shared bases, each with `new MockLockVault()` in setUp:** `p1b/P1bBase`, `p1c/P1cBase`, `p1d/P1dBase` (+
  `p1d/mocks/P1dMocks.sol:173-184`, the mock executor's `lockVault`), `p2a/P2aBase`, `p2b/P2bBase`, `p3/P3Base`,
  `p4a/P4aBase` (+ the `lockPending` bit-layout at :420 and the `LockDeferred` decode at :469), `p4b/P4bForkBase`
  (+ :479 BURN+LOCK, :582 decode), `integration/IntegrationBase`, `integration/LaneIntegrationBase` (:278, :297, :328-330).
  - In the **lane commit**, replace the mock with a minimal `MockVestingVault` that only needs to exist (it is excluded,
    bound and reserved; nothing calls it).
  - The **vault commit** swaps in the real vault for the integration and full-line suites.
- **Recomputed numbers, not just edited literals:**
  - `p1b/ArgusV6Escrow.t.sol:81-91, 137, 177, 269`: the expected lane splits (`154_000`, `155_400`) change with four lanes.
  - `p1b/ArgusV6EscrowInvariant.t.sol:114-120, 184, 195`: `laneSeed % 3` → `% 2`; drop LOCK from the sum and from
    "drawn ≤ accrued".
  - `p1d/ArgusV6Portal.t.sol:190, 300, 350`: the loop bound and the `AllocationSum` / `DividendShareNotExact` vectors.
  - `p1d/ArgusV6PortalPermit.t.sol:280-281, 553`: the literal with lock = 2,000, and a **hard-coded ABI signature string
    with `uint16[5]`**.
  - `p4c/ArgusV6P4cBucketSplit.t.sol:34-186, 230`: `laneBudget(LOCK)` mockCalls; `Lane[3]` → `Lane[2]`. The BUY group's
    `cap_g` expectations change wherever LOCK carried budget.
- **Wiring tests:**
  - `p1d/ArgusV6PortalWiring.t.sol:98-264` loses the "wrong executor vault" cases (172, 203-208).
  - Its slot indices (`i == 7`, `k == 7`) **stay valid** because the slot is kept (A.1).
  - `test_DeltaD1_I8a_wireRefusesDuplicateAddresses` keeps its 45 pairs.
- **Invariants:**
  - `fullline/ArgusV6FullLineInvariant.t.sol:556, 748, 1251, 1268`: drop LOCK from I-4 and the sums.
  - `ia/IAR1LockerCredit.t.sol:257, 300-344`: drop the LOCK-unchanged assertions.
  - `ia/IA2R2Inflow.t.sol:620`: drop the term.
- **Deploy suites:**
  - `deploy/fork/ArgusV6DeployScripts.t.sol:32, 247, 286, 368, 385, 811-814, 918-938`;
  - `deploy/fork/SafeProxyCodeFork.t.sol:114`, `SafeSetupDelegatecallFork.t.sol:75`, `SafeVersionsFork.t.sol:75`,
    `ToolingD1GateFork.t.sol:357` (they set `cfg.lockVault` to a stand-in with code);
  - `ia/IA3DeployChecks.t.sol:406` and `ia/fixtures/j-*-config.json`.
  
  All of these change with the stage-A vault decision (A.3).

### A.6 Inventory: keeper and site

- **Keeper: not on this branch.**
  - `keeper/` exists only on `portal9/keeper-day1` (head `b0e5c96`, "Keeper D1").
  - The brief names **PR #145** as the keeper PR. The repo does not mention #145. `DECISIONS_REGISTER.md:9` names **#142**
    as the Global Keeper PR.
  - The list below was read from `portal9/keeper-day1` and **may be stale against PR #145**. Re-run it against #145's
    head before the keeper commit.
- **Keeper edits:**
  - `src/modules/p9/planner.ts:13-14` (`LOCK_DEFERRED_TOPIC`), `:113` (`budgets = [burn + lock, liquidity]`), `:155-169`
    (the `lockPending` branch: `lock-pending` / `lock-deferred` alerts and the `retryLock` push);
  - `read.ts:95-118` (5-tuple `bucketState`, `[1, 3, 4].map(laneBudget)`, `budgets.lock`);
  - `status.ts:7, 17-21`;
  - `monitor.ts:384`;
  - `events.ts:17, 47, 107`;
  - `receipts.ts:50, 147`;
  - `dispatch.ts:20`;
  - the p9 `Action` union (drop `retryLock`);
  - `scripts/rehearse-p9.ts:91`;
  - `abi/p9/ArgusV6LaneExecutor.json`, `ArgusV6Portal.json`, `PINS.json`, `SOURCES.json` (regenerate);
  - `soak/contracts/SoakMocks.sol:165, 170, 271-272` and the soak artifact;
  - tests: delete `test/lock-signals.test.ts`; edit `test/p9.test.ts:89-97` and `test/rehearse-p9.test.ts:18-20`;
  - `HANDOFF.md:19, 959` (retire D1 item 3, the lock alerts).
  - The Portal 8 `buyAndLock` / `lockExecutor` code in `src/modules/p8/*` is the Portal 8 line: **leave it**.
- **Site: nothing to remove here.**
  - `ark-web/` has **no Portal 9 code on any local branch**. Its create page launches Portals 6/7 with a four-share
    allocation, and nothing reads a lock lane.
  - The Portal 9 site is **PR #144** (not on a local branch). Its edits are the alloc arity, the ABIs, and the dev-lock UI
    (E, F.3); they are inventoried against #144 when that branch is checked out.
- **`ark-admin/`**: no Portal 9 or lock-lane code.

### A.7 Inventory: spec and requirements rows

| Row / section | Today | Change with the lane removal |
|---|---|---|
| PRD §1 (line 702) | "burn, lock and liquidity lanes" | "burn and liquidity lanes; optional dev-supply vesting lock at launch" |
| §3 Lanes (767-769) | creator / burn / dividends / liquidity / lock | Four lanes; `alloc[4]` |
| §4.1 lane-executor row (827) | "one BUY group (burn + lock in one swap) and one LIQUIDITY group, **a shared per-launch anchor and buyback bucket**" | "BUY group = burn; LIQUIDITY group; a shared per-launch anchor and **one bucket level per group** (v2.14)". **Leftover:** "shared anchor and bucket" was superseded in v2.14 (P4b F-1, per-group levels). It is rewritten with the lane removal, not on its own |
| §4.1 lock-vault row (828) | Redbullish's interface, real lock for the lane | `ArgusV6VestingVault`, singleton, in-house, no admin; the dev-supply lock and any ERC-20 lock |
| §4.2 money flow (844, 848) | "burn/liq/lock ──▶ lane executor" | "burn/liq" |
| §5 step 6, 7, 12 | LockVault excluded; token binds vault; opening buy to recipient | Vault excluded (unchanged); step 12 gains the optional dev lock (D) |
| §6.1 R-POR-2, R-POR-4, R-POR-8, R-POR-9, R-POR-11, R-POR-13 | `alloc[5]`; `termsHash` alloc; LockVault reserved; `Launched` alloc; `laneExecutor.lockVault()` cross-check; signature commits to `p` | `alloc[4]`; `devLock` field; vault reserved; the cross-check replaced (C.13); R-POR-13 unchanged in mechanism (`p` includes `devLock`) |
| §6.13 R-LV-1 (1770-1805) | Six questions for Redbullish | **Replaced** by R-VV-1…R-VV-n (this doc §C) |
| §6.14 R-EX-0 (1835-1861), R-EX-5 (1992) | BUY = burn + lock; slot 2 incl. `lockPending`; `Locked` event | BUY = burn; slot 2 without `lockPending`; `Locked` / `LockDeferred` / `retryLock` gone |
| §7 lock-vault powers (2036) | TBD (Redbullish) | One row: vault sweeper = the Safe, surplus only, immutable; no other power |
| §9.1 invariants | I-4 drawn ≤ accrued per executor lane incl. LOCK | Drop LOCK; add the vault invariants V-1…V-4 (C.8) |
| §10 step 3.4 (2303) | Redbullish's vault deployed and verified first | The vault is a stage-A CREATE2 singleton (A.3) |
| §12 P4 / P7 (2429, 2432) | "Redbullish's vault interface swapped in"; "deployed and verified first" | Remove; the vault is in the P6 audit scope as a line contract |
| §13 DEC-4 (2450) | Real lock via Redbullish's vault | **Superseded:** the lock lane is removed; the vesting vault serves the dev lock |
| §13 E1g (2461) | "BUY group = burn + lock in one swap, LIQUIDITY group separate, **shared anchor and bucket**" | "BUY group = burn, LIQUIDITY separate, shared anchor, per-group bucket levels". **Leftover**, same as §4.1 above: rewritten with the lane removal |
| §15 lock-vault dependency (2602-2604), V-A-06 / IA3-008 (2624-2626) | Dependency on Redbullish; IA3-008 carried to the lock-leg review | Dependency gone (in-house vault); **IA3-008 closed by removal** (no `_lock`) |
| REQUIREMENTS `R-LV-1` (:138) | OPEN, LV-q1…q6 | Retired; replaced by the vault rows. `LV-qN` blockers (:37) removed from R-CR-3 (:108), R-EX-0 (:139), R-EX-5 (:144) |
| REQUIREMENTS `R-EX-0`, `R-EX-1`, `R-EX-5` | OPEN on the lock leg; `lockVault()` getter; `Locked` | DECIDED with the leg removed; getter gone; events trimmed |
| DELTA_D1 "not in this delta": I1 vault guards, I8c, lock terms | Blocked on the vault | Their definitions are **not in this repo** (owner's review list). As far as their names say: "vault guards" on the executor side become moot (no executor → vault call), and "lock terms" are this doc's §C/§D. **Owner to confirm** the mapping for I1 and I8c (E item 17) |

**Two v2.29 leftovers.** §4.1's lane-executor row and §13 E1g still say "shared anchor and bucket". That wording was
superseded in v2.14 (one bucket level per group, P4b F-1). They are **not** edited on this branch; the spec rewrite that
lands with the lane removal (F.1 commit L6) rewrites both.

---

## B. The launch flow today

### B.1 What "dev supply" is in Portal 9

- **There is no creator allocation of tokens.**
  - The token mints the whole 1,000,000,000e18 to the Portal (`ArgusV6Token` constructor).
  - The Portal sends the **whole supply** to the PositionManager and seeds it single-sided into the locker's position
    (§5 step 8, `_mintToLocker`). Rounding dust is swept to dEaD.
- **The seed buy** (step 11, $0.01 of quote, mandatory) goes to `0x…dEaD`. It is burned, not dev supply.
- **The opening buy** (step 12, optional, `p.openingBuyQuote > 0`) is a taxed, surcharge-exempt buy at the opening
  price, inside the launch transaction:
  - delivered **straight from the PoolManager to `p.openingBuyRecipient`** (`poolManager.take(…, to, out)`);
  - one recipient (`MAX_BUNDLE = 1`), which must be non-zero and not reserved (`_checkPayee`);
  - bounded by `minTokensOut` and by "no bond crossing".
  
  **This is the dev supply**: the only tokens a launcher can own at launch. Today it is liquid in the recipient's
  wallet from the launch block.
- Nothing else reaches the creator in tokens. Creator fees are paid in the **quote** (R-ESC-4), never in the token
  (§4.2: "nothing is ever received in the launch token").

### B.2 The one-signature payload

There is **no EIP-712 struct over the launch fields.** R-POR-13 binds the launch through a digest that the token
authorization carries (`ArgusV6LaunchMath`):
- `launchDigest = keccak256(abi.encode(LAUNCH_TYPEHASH, chainId, portal, keccak256(abi.encode(p)), signer, totalAmount,
  p.deadline))`, where `LAUNCH_TYPEHASH = keccak256("ArgusV6Launch(uint256 chainId,address portal,bytes32 params,address
  signer,uint256 totalAmount,uint256 deadline)")` and `p` is the **full** `LaunchParams`;
- what the wallet actually signs:
  - **USDC:** EIP-3009 `ReceiveWithAuthorization(from = signer, to = Portal, value = seed + opening buy + fee,
    validAfter = 0, validBefore = p.deadline, nonce = launchDigest)`;
  - **any other quote:** Permit2 `PermitWitnessTransferFrom` (batch with USDC when a fee is due), witness
    `ArgusV6LaunchWitness(bytes32 launchDigest)`.

So the wallet shows the amount, the Portal and an opaque nonce or witness (the site audit's Funds I1). **Every
`LaunchParams` field is committed through `keccak256(abi.encode(p))`.** A new field is signed automatically, with no
change to the typehash, the witness type string or `collect`.

**`termsHash`** (R-POR-4, `_terms`) is different: it hashes what the launch **snapshots from LineControl and the
QuoteRegistry**, plus taxes and `alloc`. It protects the launcher against a Safe change between preview and launch
(`TermsChanged`). Names, salts, the payout config, the snipe list and the opening-buy fields are **not** in it. They are
the launcher's own inputs, covered by `launchDigest` (permit) or by `msg.sender` being the launcher (plain `launch`).

### B.3 What adding a dev lock changes

| Item | Today | With the dev lock (recommended option 1, §D) |
|---|---|---|
| Dev supply | Opening-buy output, liquid to `openingBuyRecipient` | The same tokens, **held by the vault** under the launcher's schedule; `openingBuyRecipient` becomes the lock's **beneficiary** |
| `LaunchParams` | — | One new field `DevLock devLock {uint32 firstUnlockAfter; uint32 interval; uint16 count}`; `count == 0` = no lock |
| `launchDigest` / the signature | Commits to `p` | Unchanged mechanism; it now also commits to `devLock` (no typehash change; the digest value changes because `p` does) |
| `termsHash` | Line snapshots + taxes + alloc | **Unchanged.** The vault's limits are constants of an immutable contract, not Safe-settable, so nothing new can change between preview and launch. The schedule is a launcher input like the recipient |
| `alloc` | 5 shares | 4 shares (lane removal; independent of the lock) |
| Events | `OpeningBuy(token, recipient, quoteIn, tokensOut)` | Unchanged, with `recipient = the vault` when locked (E item 12); the vault emits `Locked(id, token, beneficiary, depositor = Portal, …)` in the same transaction |
| Refusals | `_checkPayee(recipient)`, `Slippage`, `BundleCrossedTheBond` | + `DevLockWithoutBuy` (lock requested with no opening buy); a bad schedule reverts in the vault (or before deploy, E item 9) |

---

## C. Vault design: `ArgusV6VestingVault`

One immutable singleton. No owner, admin, proxy, initializer, `delegatecall`, `selfdestruct` or `receive()`. It holds
any ERC-20 under per-lock vesting schedules; each lock pays only its fixed beneficiary. It is built from the two
references, keeping their reasoning:
- iRedFox's `ArgusTimeLock` (`feat/timelock-sweep`):
  - per-lock ids;
  - the measured delta;
  - the sweeper that can never cross the locks, with a re-read after the transfer;
  - the beneficiary index.
- Redbullish's `ArgusV5LockVault` (`feat/portal8-token-lock`):
  - "the line is drawn at the function, not at the token";
  - `locked ≤ balance`;
  - why `nonReentrant` is load-bearing;
  - `exclusionStatus`.

**What changes against `ArgusTimeLock`, by the owner's rules:**
- **no `transferLock` / `acceptLock`** (the beneficiary is fixed forever);
- **no `extend`**: the schedule is fixed too. Recommended; E item 6;
- `withdraw` → `release`, **permissionless, always paying the fixed beneficiary**;
- the schedule is a vesting schedule, not a single date.

### C.1 Storage (three slots per lock, as `ArgusTimeLock`)

```solidity
struct Lock {
    // slot 0
    address token;
    uint64  firstUnlock;   // absolute time of the first tranche (type a: the unlock time)
    uint32  interval;      // seconds between tranches; 0 when count == 1
    // slot 1
    address beneficiary;   // fixed at lock time, forever; non-zero for every existing id
    uint64  lockedAt;
    uint16  count;         // tranches: 1 = type (a); 2..MAX_COUNT = type (b)
    // slot 2
    uint128 amount;        // the measured delta credited at lock time
    uint128 released;      // paid to the beneficiary so far
}
uint256 public lockCount;                                // ids 1..lockCount; id 0 never exists
mapping(uint256 id => Lock) private _locks;
mapping(address token => uint256) public lockedTotal;    // Σ (amount − released) over that token's locks
mapping(address beneficiary => EnumerableSet.UintSet) private _byBeneficiary;
```

- **One shape covers both schedule types:**
  - **Type (a), all at once:** `count = 1`, `interval = 0`, `firstUnlock = the unlock time`.
  - **Type (b), equal tranches:** `count = N ≥ 2`, `interval = I`, `firstUnlock = lock time + cliff + I`. So "after a
    cliff" is just a later first tranche, and with no cliff the first tranche falls one interval after the lock.
- No start time is stored beyond `lockedAt`, because the schedule needs only the first tranche time.
- `uint128` amounts: any credited delta above 2^128 − 1 is refused (`AmountTooLarge`). Portal 9 supply is 1e27 < 2^90.
- `uint64` times and `uint32` intervals (up to 136 years) cover every limit below.
- The **depositor** (who paid) is in the event only. It has no power over the lock.

### C.2 Entry points

```solidity
/// Permissionless. Pulls `amount` of `token` from msg.sender (approve first) and credits the MEASURED delta.
/// beneficiary == address(0) means msg.sender. The schedule is relative to block.timestamp.
function lock(
    address token,
    uint256 amount,
    address beneficiary,
    uint32  firstUnlockAfter,   // seconds from now to the first tranche (type a: to the unlock)
    uint32  interval,           // 0 for type (a)
    uint16  count               // 1 for type (a)
) external nonReentrant returns (uint256 id);

/// Permissionless. Pays everything vested and unpaid on `id` to ITS beneficiary. Reverts NothingToRelease when 0.
function release(uint256 id) external nonReentrant returns (uint256 amount);
/// Permissionless batch of the above; skips ids with nothing to release instead of reverting.
function releaseMany(uint256[] calldata ids) external nonReentrant returns (uint256 total);

/// The sweeper (the Safe, immutable) only: surplus above lockedTotal[token], bounded, re-read after the transfer.
function sweep(address token, address to, uint256 amount) external nonReentrant;

/// Pure: the schedule limits (C.5). The site and (optionally) the Portal call it before any deploy.
function checkSchedule(uint256 firstUnlockAfter, uint256 interval, uint256 count) external pure;
```

- **Relative schedule, not absolute.** For the launch path this is the reason: the launcher signs before the
  transaction is mined, and the inclusion time is unknown (bounded only by `p.deadline`). With absolute times, a launch
  mined late would get a shorter real lock, and one mined after an absolute unlock time would be refused.
- The event records the **absolute** `firstUnlock`, so indexers never compute it.
- A general locker who wants an absolute date computes `date − now` in the front end. The minimum-duration check then
  refuses a date that has become too close by inclusion time.
- **Beneficiary rules:**
  - zero → `msg.sender`;
  - `== address(this)` refused (it would strand the tokens as surplus);
  - otherwise any address, written once.
  - **No function writes `beneficiary` after `lock`**: no setter, no admin path, no transfer. That is decision 3.
  - A later `lock` call can name anyone.
- **No top-up** (recommended, E item 5): each `lock` creates a new id. That keeps every lock's schedule and amount
  immutable, and the per-lock rounding exact.

### C.3 Who may release

Anyone (E item 7). `release(id)` always pays `_locks[id].beneficiary`. The caller chooses only **when**, and only between
"now" and "later". Nothing can redirect or accelerate the payout.

**Why permissionless:**
- a keeper or the site can push tranches;
- a beneficiary that is a contract with no call path (a Safe mid-migration, a multisig that cannot craft calls) still
  receives;
- it matches how Portal 9 lets anyone push dividends to holders.

**Cost:** someone can make the beneficiary receive a tranche at a time the beneficiary did not choose. For a plain
ERC-20 that is harmless.

### C.4 Schedule math and rounding

```
vested(t) = 0                                    if t < firstUnlock
n         = (count == 1) ? 1 : 1 + (t − firstUnlock) / interval     (integer division)
vested(t) = amount                               if n ≥ count       ← the last tranche pays the exact remainder
vested(t) = amount · n / count   (rounded down)  otherwise
releasable(id) = vested(now) − released
```

- **Monotone:** `n` never decreases, and `floor(amount·n/count)` is non-decreasing in `n`. So `released` never exceeds
  `vested`, and a release never underflows.
- **Exact total:** at `n = count` the formula returns `amount` itself, not `amount·count/count`. The final tranche
  therefore pays exactly `amount − floor(amount·(count−1)/count)`, the remainder including all rounding dust. The sum
  of all releases is exactly `amount`.
- **Equal tranches:** each earlier tranche is `floor` or `ceil` of `amount/count`. The rounding drift is at most 1 unit
  per tranche and is settled by the last one.
- **One storage write per release** of `released`, plus `lockedTotal`. The cost is O(1) whatever `count` is: no loop
  over tranches.

### C.5 Limits (constants, immutable)

| Limit | Proposed | Reason |
|---|---|---|
| `MIN_FIRST_UNLOCK` (first tranche / unlock, from lock time) | **1 day** | A lock whose first tokens unlock in minutes is not a lock. One day covers Arc's ~0.5 s blocks and any inclusion delay up to `p.deadline`. |
| `MIN_END` (last tranche, from lock time) | **7 days** | A "dev lock" badge on a launch must mean something to buyers. Shorter schedules are refused rather than shown. |
| `MAX_END` (last tranche, from lock time) | **5 years** (1,825 days) | Guards against unit mistakes (milliseconds, `type(uint32).max`). It covers the standard 4-year vesting with a 1-year cliff. `ArgusTimeLock` used 100 years for a generic lock. 5 years is the dev-supply-oriented choice (E item 8). |
| `MIN_INTERVAL` / `MAX_INTERVAL` (type b) | **1 day / 365 days** | Daily is the finest cadence a holder can follow. Yearly is the coarsest that still reads as vesting. |
| `MAX_COUNT` | **260** | Weekly over 5 years. Release cost is O(1) whatever `count` is, so this is a UX bound, not a gas bound. |
| `count == 1` ⇔ `interval == 0` | rule | Exactly two shapes; no ambiguous "1 tranche with an interval". |
| Minimum amount | **`amount ≥ count`** (each tranche ≥ 1 unit); no USD minimum | The vault is token-agnostic, so a USD floor would need a price. Spam locks naming a victim beneficiary only grow that beneficiary's paginated list (C.9) and cost the spammer the gas and the tokens. |

The Portal adds no limit of its own: one set of rules for every user of the vault (decision 4).

### C.6 Fee-on-transfer and unusual tokens

- **Credit the measured delta.** `lock` reads `balanceOf(this)` before and after `safeTransferFrom` and records the
  difference. It reverts `NothingReceived` on 0 and `AmountBelowCount` below `count`. Crediting the `amount` argument
  would promise tokens that are not there, paid out of another lock of the same token (`ArgusTimeLock`'s and
  `ArgusV5LockVault`'s reasoning).
- **`release` and `sweep` re-read the balance after the transfer.** Each reverts `BalanceBelowLocked` if the balance has
  fallen below the new `lockedTotal`. A token that debits the sender more than `amount` therefore cannot pull other
  locks under water: the invariant is checked, not assumed.
- **Outside the guarantee** (stated as in `ArgusTimeLock`):
  - negative-rebasing tokens;
  - tokens that charge the **sender** extra on transfer out;
  - blocklisting tokens.
  
  For those, isolation among locks of the same token can fail, or a release can revert.
- **Blocklisted beneficiary.** With a beneficiary fixed forever, a token that blocklists that beneficiary (e.g. a USDC
  lock) **can never be released to it**. That is the price of decision 3 and it must be disclosed (E item 4).
- Argus launch tokens are plain OpenZeppelin ERC-20s with no transfer fee and no blocklist, so none of this applies to
  the dev lock.

### C.7 Reentrancy

- Every state-changing function is `nonReentrant`: OpenZeppelin `ReentrancyGuardTransient`, as everywhere in Portal 9.
- **Load-bearing in `lock`** (both references): a token with a transfer hook could re-enter `lock` inside the pull. The
  outer frame's `before` predates both deposits, so the inner deposit would be credited twice and `lockedTotal` would
  exceed the balance.
- **`release` is checks-effects-interactions:** `released` and `lockedTotal` are written before the transfer, and the
  re-read comes after.
- **`sweep`** is guarded too, so a callback during any transfer can start nothing else.

### C.8 Invariants (Foundry invariant suite, proposed V-1…V-4)

- **V-1** `lockedTotal[token] == Σ (amount − released)` over that token's locks.
- **V-2** `lockedTotal[token] ≤ token.balanceOf(vault)` for every well-behaved token (C.6). `sweep` and `release` re-check
  it for every token.
- **V-3** For every lock: `released ≤ vested(now) ≤ amount`; `released` only increases; at or after the last tranche,
  `vested == amount`. The total ever released for a lock equals `amount` exactly.
- **V-4** For every lock: `beneficiary`, `token`, `amount` and the schedule never change after `lock`, and every
  outbound transfer of a lock's tokens goes to its `beneficiary` (only `release` and `sweep` transfer, and `sweep` is
  bounded by V-2).

### C.9 Events, for indexers

```solidity
event Locked(uint256 indexed id, address indexed token, address indexed beneficiary, address depositor,
             uint256 amount, uint64 firstUnlock, uint32 interval, uint16 count);
event Released(uint256 indexed id, address indexed token, address indexed beneficiary, uint256 amount,
               uint256 releasedTotal);
event SurplusSwept(address indexed token, address indexed to, uint256 amount, uint256 lockedTotal);
```

- These are deliberately **different topic0s** from Portal 8's `ArgusV5LockVault.Locked(address,address,uint256,uint256)`
  and from the removed executor `Locked(address,uint256,uint256,address)`. An indexer keyed on topic0 can therefore
  never mix a vesting lock with a permanent sink.
- `ArgusTimeLock` makes the same point for its own events.

### C.10 Views

| View | Returns |
|---|---|
| `getLock(id)` | the `Lock` record |
| `releasable(id)`, `vestedAt(id, t)` | now / at any time `t` (for the site's schedule chart) |
| `lockedTotal(token)` | the still-locked total per token (the site's "X% of supply locked") |
| `locksOf(beneficiary, offset, limit)` → `(ids, records, total)` | paginated (spam-safe) |
| `lockCountOf(beneficiary)`, `lockCount()` | counts |
| `sweepable(token)` | `balance − lockedTotal`, saturating at 0 |
| `exclusionStatus(token)` → `(excluded, known)` | `ArgusV5LockVault`'s advisory view: whether the token excludes this vault from dividends |
| `checkSchedule(...)`, the constants | the limits |

**No per-token lock list on chain** (E item 13): a launch's dev lock is found from the launch transaction's `Locked`
event. `lockedTotal(token)` covers the aggregate. An `EnumerableSet` per token would add ~44k gas to every lock.

### C.11 No admin, no proxy, no upgrade

- The only privileged address is `sweeper`. It is an **immutable constructor argument, the Portal 9 Safe**, not
  rotatable (the Safe rotates its signers behind a stable address).
- The sweeper's only power is the surplus above `lockedTotal`. It cannot release, shorten, redirect or reduce a lock.
- §7 gets exactly one row for it.
- **The vault takes no Portal address and trusts no caller.** The Portal is just another depositor. That is what keeps
  it general-purpose (decision 4).

### C.12 Interaction with Portal 9 tokens

- **Dividend exclusion: yes, keep the vault in every launch's exclusion set** (owner's recommendation, adopted).
  - This needs **no new code**. The vault takes the slot the lock vault already has:
    - `Portal._deployAndBind` excludes `w.lockVault` (step 6);
    - `token.bindHook(…, vault_, …)` requires it excluded and stores it as `vault`;
    - `isReserved` reserves it.
  - So **locked tokens earn no dividends**, and they leave `eligibleSupply`, which **raises** every other holder's share.
  - This applies to every Portal 9 token in the vault, dev lock or a later lock by anyone.
- **Tokens out of the vault:** `release` is a transfer from an excluded address. Under IA-F2's deny-by-default inflow
  rule (`ArgusV6Token._update`), the beneficiary's received tokens earn nothing until the transaction ends, and fully
  from the next one. No effect on correctness; it is worth one line in the site's copy.
- **Tax on transfers in and out: none.**
  - `ArgusV6Token` has no transfer fee or transfer hook. `_update` only checkpoints dividends.
  - The tax hook taxes **pool swaps only** (`beforeSwap` / `afterSwap`), never a plain transfer.
  - So `lock` (`transferFrom` into the vault), `release` and `sweep` are untaxed. The snipe list also concerns swaps only.
- **Other lines' tokens.** A Portal 8 token locked here is **not** excluded: Portal 8's sets froze without this
  address. Its dividends keep accruing to the vault and arrive (pushed) as surplus, recoverable only by the Safe's
  `sweep` (the same analysis as `ArgusTimeLock`). `exclusionStatus` lets the site warn before such a lock.
- **Quote-side dividends.** Portal 9 pays dividends in the quote, so even a non-excluded vault would receive **quote**,
  a different token, as surplus. Exclusion avoids the dilution in the first place.

### C.13 The Portal's wiring check for the vault (replaces `laneExecutor.lockVault()`)

- `wire` currently cross-checks the vault only through the executor.
- **Proposed:** `_expect(w.vestingVault, IVestingVault.sweeper.selector, <the Safe>)` is not possible, because the
  Portal does not know the Safe.
- **Recommendation:** no on-chain check beyond non-zero and distinct (both already there). Instead,
  `CheckPortal9.s.sol` pins:
  - the vault's code hash;
  - `sweeper() == Safe`;
  - every limit constant.
- A cheap on-chain identity probe (e.g. `_expect(vault, MAX_COUNT.selector, 260)`) costs ~40 bytes and proves only that
  it answers. Not recommended unless the owner wants it (E item 14).

### C.14 Measured size of the vault sketch

The throwaway sketch has every function above except `releaseMany` and `lockCountOf`: **4,932 bytes runtime** (margin
19,644 / 19,068). No size concern.

---

## D. Launch integration options

The baseline for the Portal is the lane-removed Portal from §A: **22,646 bytes**. Its margin is **1,930** against
24,576 and **1,354** against the 24,000 gate. The "~1,882 + what lane removal frees" in the brief is the same 1,930.

### D.1 Option 1: the Portal deposits the opening-buy output into the vault with the launcher's terms (**recommended**)

Flow at step 12, when `p.devLock.count != 0`:
1. Swap with `to = the Portal`.
2. Run the existing bond and `minTokensOut` checks.
3. `token.approve(vault, out)`.
4. `vault.lock(token, out, p.openingBuyRecipient, firstUnlockAfter, interval, count)`.

Details:
- **Beneficiary = `openingBuyRecipient`.** It is already validated (non-zero, not reserved) and already signed. The site
  pre-fills it with the launcher's wallet, which is the owner's default. Naming another wallet is just editing that field.
- At step 3 (`_validate`): `DevLockWithoutBuy` if `count != 0 && openingBuyQuote == 0`. A schedule pre-check is optional
  (below).
- **The vault stays general.** It never learns about the Portal. The Portal is just a depositor that approves and calls
  `lock`, the same path as any other user.

**Measured Portal cost, three variants:**

| Variant | Portal runtime | Δ vs lane-removed | Margin vs 24,576 | Margin vs 24,000 gate | LaunchMath |
|---|---|---|---|---|---|
| 1a: approve + `lock` inline in the Portal; schedule pre-check in `_validate` | 23,338 | +692 | 1,238 | **662** | 8,418 (the new `LaunchParams` field alone; base 8,264) |
| 1b: approve + `lock` in `ArgusV6LaunchMath.devLock` (DELEGATECALL, like `collect`); pre-check inline | 23,188 | +542 | 1,388 | **812** | 8,798 |
| **1c: as 1b, no on-chain pre-check (the vault refuses a bad schedule inside the launch)** | **23,043** | **+397** | **1,533** | **957** | 8,798 |
| 1d: as 1b, pre-check also through the library | 23,217 | +571 | 1,359 | 783 | 9,135 |

- **Recommendation: 1c.**
  - The library route (as R-POR-12 already does for `collect`) keeps the approve and the vault call out of the Portal's
    runtime. They still run in the Portal's context: `address(this)` is the Portal, so the approval and the deposit come
    from the Portal.
  - Dropping the pre-check costs only **refusal order**. A malformed schedule still reverts the whole launch, just after
    the deploys and swaps instead of before them (R-POR-3, "before any deploy **where possible**").
  - The site calls `vault.checkSchedule` before signing, so only a site bug or a hand-made call reaches the late refusal.
    It costs gas, never funds.
  - If the owner wants strict R-POR-3 ordering, use **1b** (+145 bytes).
- **The margin problem, stated plainly.** R-POR-12 asks for **≥ 1,500 bytes against the 24,000 gate**. The Portal has
  been at 1,306 since Delta D1. It would be 1,354 after the lane removal and **957 with 1c**. Every variant passes
  `make sizes` (< 24,000), but **none meets the 1,500 audit-fix margin**. This is an owner decision (E item 1). Ways to
  win bytes back, **not measured here**:
  - move more of the Portal into `ArgusV6LaunchMath` (e.g. `_validatePayout` or the `Launched` encoding in `_record`;
    the P1d-2 report measured ~2.4 KB moved the first time);
  - pack `DevLock` into one `uint96` field (smaller calldata decoding);
  - accept a smaller audit margin for the Portal alone.
- **Gas (estimate):** about **+0.19 M to +0.21 M** on a launch with a dev lock. Arithmetic:
  - the approve: a new allowance slot, ~25k;
  - the vault call and two `balanceOf`: ~8k;
  - `transferFrom`: the vault's new balance slot 22.1k, the Portal's balance and the allowance back to 0 (refunded),
    ~35k gross;
  - three new lock slots: ~66k;
  - `lockedTotal[token]` (new): 22.1k;
  - the beneficiary index (`EnumerableSet` add: two new slots, plus the length): ~44–66k;
  - `lockCount`: 5k;
  - the event: ~3k;
  - ~20k of refunds (the cap does not bind on a multi-million-gas launch);
  - the library's DELEGATECALL: ~3k.
  
  Against the measured worst-case launch (12,536,026 plain / 12,216,066 permit, P1d-2) and the 15,000,000 ceiling, it
  still fits (~12.75 M worst case). **No change for a launch without a dev lock**: one extra `count != 0` check.
- **Signed payload:** one new `LaunchParams` field. The typehash, witness type, USDC `value` and Permit2 amounts are
  **unchanged**: the lock moves tokens the opening buy already paid for, so the total does not change.
- **Risks:**
  - The Portal holds the opening-buy tokens for a few opcodes inside the launch. It is excluded, so there is no dividend
    effect.
  - A vault revert reverts the whole launch: all-or-nothing, nothing stranded.
  - The Portal grants an allowance to the vault, which the vault consumes in full immediately. Approve exactly `out`;
    nothing is left over.

### D.2 Option 2: the opening-buy recipient is the vault; terms in `LaunchParams`; the vault reads them

**Flow:** `take(to = vault)`, then the vault learns the terms by reading them from the Portal, which would have to store
them, or by a Portal-only `notify(token, out, beneficiary, terms)`.

**Problems:**
- The vault can no longer credit a **measured delta of its own pull**. It must credit "what arrived". That is safe only
  if it trusts the notifier, so the vault must hard-code the Portal and treat it as a privileged depositor. That
  **breaks decision 4** (general-purpose, same rules for everyone) and adds a trust edge.
- A permissionless `notify` would let anyone claim another depositor's in-flight tokens or the vault's surplus.
- The Portal must special-case the vault in `_checkPayee`, because it is reserved (R-POR-8) and `openingBuyRecipient`
  refuses reserved addresses today.
- If the vault "reads" the terms from the Portal, the Portal needs new storage and a getter: one write per launch and a
  getter of its own.

**Estimated Portal cost:** +450 to +650 bytes (not measured): the storage write and getter, or a `notify` call, plus the
reserved-address exception. That is **no better than 1c**, and the vault becomes Portal-specific.

**Gas:** similar to option 1, minus the approve (~25k), plus a storage write of the terms (~45–66k) if the vault reads
them.

**Not recommended.**

### D.3 Option 3: a periphery contract that wraps launch + lock

**Portal bytes:** 0 (a separate contract).

**Why it fails:**
- **Plain `launch`:** the periphery would be `msg.sender`, so it would become the **creator of record** (R-CR-1b) and the
  payer. That is wrong on both counts.
- **`launchWithPermit` (the signer is the creator):** the lock terms are **not** in the signed digest unless they are
  part of `LaunchParams`. And anyone may submit the signature **straight to the Portal**, bypassing the periphery (R-POR-13
  allows any submitter). With `openingBuyRecipient = periphery`, the tokens would then land in the periphery with no
  lock instruction. Recovering safely needs either:
  - **a second signature over the terms**, which breaks the one-signature launch; or
  - committing the terms through some signed field, e.g. making `tokenSalt = keccak(terms, salt)` and having the periphery
    check it. That is fragile, and the periphery then needs a permissionless "lock what I hold for token X under the
    committed terms".

**Verdict:**
- **One signature only through the salt trick**, plus a stranded-token path to handle.
- Gas is about option 1 plus one extra token transfer (Portal → periphery → vault, ~+30k).
- **Not recommended.**

### D.4 Recommendation

**Option 1, variant 1c:**
- `LaunchParams.devLock {uint32 firstUnlockAfter; uint32 interval; uint16 count}`;
- beneficiary = `openingBuyRecipient`;
- the approve and `lock` through `ArgusV6LaunchMath`;
- the vault is the only judge of the schedule.

**Cost:**
- **Portal +397 bytes** over the lane-removed Portal: 22,646 → 23,043, margin 1,533 vs 24,576 and **957 vs the 24,000
  gate**;
- `ArgusV6LaunchMath` +534 (8,264 → 8,798);
- **~+0.2 M gas** only on launches that lock;
- **no change to the signature scheme**.

---

## E. Decision list for the owner

Each has a recommendation. Nothing here is decided until the owner rules.

| # | Decision | Recommendation |
|---|---|---|
| 1 | **Portal size margin.** R-POR-12's ≥ 1,500 bytes (vs 24,000) is already breached (1,306 since D1); with the dev lock (1c) it is 957 | Accept 957 for the Portal **or** order a size pass (move `_validatePayout` / the `Launched` encoding into `ArgusV6LaunchMath`) before the vault commit. Recommended: the size pass, as its own commit, measured |
| 2 | Dividends while locked | **None**: keep the vault in every launch's exclusion set (no code change; locked supply leaves `eligibleSupply`, so holders' shares rise) |
| 3 | Beneficiary default | `openingBuyRecipient`, pre-filled by the site with the launcher's wallet; editable before signing. In the vault's own `lock`, zero = `msg.sender` |
| 4 | A fixed beneficiary that becomes unusable (lost keys, a token's blocklist) | Accept: decision 3 forbids any redirect. Disclose it on the site before signing |
| 5 | Top-up of an existing lock | **No**: every lock is a new id with its own schedule |
| 6 | Extend (move a schedule later) | **No**, for this vault: a fixed schedule is easier to show and verify. (`ArgusTimeLock` allowed extend-only; it could be added later only by a new vault) |
| 7 | Who may trigger a release | **Anyone**; it always pays the fixed beneficiary |
| 8 | Limits | First tranche ≥ **1 day**; last tranche between **7 days and 5 years**; interval **1–365 days**; count **1–260**; amount ≥ count |
| 9 | Schedule pre-check before deploy (R-POR-3) | **No** (1c, saves 145 bytes); the site pre-checks with `checkSchedule`. If strict ordering is wanted: 1b |
| 10 | Partial dev lock or all-or-nothing | **All of the opening-buy output** when a lock is requested. Partial needs a split, a second recipient and more bytes. A launcher who wants part liquid can lock the rest later with the vault directly |
| 11 | Absolute or relative schedule | **Relative** (seconds from inclusion), recorded as absolute in the event |
| 12 | `OpeningBuy.recipient` when locked | **The vault** (where the tokens went); the vault's `Locked` names the beneficiary |
| 13 | On-chain index of locks per token | **No** (events + `lockedTotal`); per-beneficiary index **yes** (paginated) |
| 14 | On-chain identity check of the vault in `wire` | **No**; `CheckPortal9` pins the code hash, `sweeper` and the constants |
| 15 | Vault deployment | **Stage A, CREATE2 singleton**, constructor `(Safe)`; the external `lockVault` input and its has-code checks go |
| 16 | `bucketState` shape | 4-tuple (drop `lockPending`); the keeper ABI is regenerated anyway |
| 17 | DELTA_D1's "I1 vault guards" and "I8c" | Confirm they are moot with the lane gone (their definitions are not in this repo) or restate them against the vault |
| 18 | `PortalWiring` field name | Rename `lockVault` → `vestingVault` in the vault commit, same position (slot 7) |
| 19 | What the site shows | (a) On the launch form: a "Lock my opening buy" toggle; type (a) date / type (b) cliff + interval + count; the beneficiary field (pre-filled, with the "fixed forever" warning); a live schedule preview from `checkSchedule` / `vestedAt`. (b) On the token page: a **"Dev supply locked"** badge with the amount, % of supply, the next unlock and the full schedule, from the launch tx's `Locked` event and `getLock` / `releasable`. Never call it a burn. (c) For the beneficiary: their locks (`locksOf`) and a **Release** button. (d) For any token: "lock tokens" with the `exclusionStatus` warning for non-Portal-9 tokens |
| 20 | Name | `ArgusV6VestingVault` (this line's naming); its event names differ from Portal 8's sink by design |

---

## F. Build plan

### F.1 Part 1: lane removal (one branch, prefix "Lane removal:")

| # | Commit | Touches | Suites to run (one at a time, memory) |
|---|---|---|---|
| L1 | Types + escrow: `Lane.LOCK` deleted, `alloc` `uint16[4]`, R-ESC-1 identity without LOCK | `types/ArgusV6Types.sol`, `ArgusV6Escrow.sol`, `IArgusV6Escrow.sol` NatSpec | Cannot build alone (the executor names `Lane.LOCK`), so L1–L3 land together or L1 carries the minimal executor edit. **Recommended: L1+L2+L3 as one compiling commit**, split only for review |
| L2 | Executor: burn-only BUY group; `lockVault`, `LOCK_VAULT_*`, `lockPending`, `BuyLegs`, `retryLock`, `_lock`, `Locked`, `LockDeferred`, `InsufficientGasForVault` deleted; `_refund` one-lane; `bucketState` 4-tuple; constructor `(pm, posm, deployer)` | `ArgusV6LaneExecutor.sol`, `IArgusV6LaneExecutor.sol` | — |
| L3 | Portal: `uint16[4]`, the executor-vault `_expect` and `IExecutorWiring` deleted (slot 7 kept); `IArgusLockVault` deleted; `MockLockVault` → minimal `MockVestingVault` stand-in | `ArgusV6Portal.sol`, `IArgusV6Portal.sol`, `interfaces/IArgusLockVault.sol`, `test/mocks/` | p0, p1b, p1c, p1d, p2a, p2b, p3, p4a, p4b, p4c, integration, fullline, ia (A.5) |
| L4 | Tests: literals 5 → 4, recomputed splits and vectors, deleted lock tests, invariant terms | 24 files (A.5) | Same; then `make sizes` |
| L5 | Scripts / config / tools: executor constructor, wiring, canary literal, `launch_verify.py`, eventscan, mutants (the vault-input changes wait for V5) | A.3, A.4 | deploy-config + eventscan unittests; `ArgusV6DeployScripts.t.sol` / `IA3DeployChecks.t.sol` by M outside Claude Code |
| L6 | Spec v2.30 (lane part) + REQUIREMENTS + register: §1, §3, §4.1 (incl. the "shared anchor and bucket" leftover), §4.2, §6.14 R-EX-0/R-EX-5, §9.1 I-4, §13 E1g (leftover) and DEC-4, §15 (IA3-008 closed); R-EX-0/R-EX-5 DECIDED; LV-qN blockers removed; audit change log | `docs/portal9/` | `tools/check-reqs --strict`; `make session-log` |

### F.2 Part 2: vault and launch integration (prefix "Vesting vault:")

| # | Commit | Touches | Suites |
|---|---|---|---|
| V0 | (if E item 1 says so) Portal size pass: move code into `ArgusV6LaunchMath`, measured | `ArgusV6Portal.sol`, `ArgusV6LaunchMath.sol` | p1d (all), integration, fullline |
| V1 | `ArgusV6VestingVault` + `IArgusV6VestingVault` | `src/ArgusV6VestingVault.sol`, interface | new `test/vault/`: unit (both schedule types, rounding remainder, limits, beneficiary default / explicit / self refused, permissionless release, sweep bounds and re-read, fee-on-transfer mock, reentrant-token mock, blocklisting mock), fuzz (C.4 math vs a reference), invariants V-1…V-4 |
| V2 | Portal + types: `DevLock`, `DevLockWithoutBuy`, step-12 lock through `ArgusV6LaunchMath.devLock`; `PortalWiring.lockVault` → `vestingVault` | `ArgusV6Types.sol`, `ArgusV6Portal.sol`, `IArgusV6Portal.sol`, `ArgusV6LaunchMath.sol` | p1d (`ArgusV6Portal.t.sol`, `ArgusV6PortalPermit.t.sol`: the lock with plain `launch` and both permit paths; a relayer changing any `devLock` field reverts; a bad schedule reverts whole; no lock = unchanged gas within noise), p1d/fork |
| V3 | Real vault in the integration and full-line fixtures; full-line invariant: locked dev supply is excluded, untaxed in and out, released only to the beneficiary | `test/integration/`, `test/fullline/` | integration, fullline (incl. invariants; M runs the `ci` profile) |
| V4 | Mutation entries for the vault (release math, re-read guard, beneficiary write, measured delta, `nonReentrant`) | `tools/mutate/` | mutate-check |
| V5 | Deploy: vault in stage A (CREATE2, `(Safe)`), `N_LINE` 17, wiring, `CheckPortal9` pins (code hash, `sweeper`, constants), config / preflight / measure without the `lockVault` input, eventscan vault events, canary adds one dev-lock launch and asserts `Locked` + `getLock` | A.3, A.4 | deploy-config / eventscan unittests; fork deploy suites by M |
| V6 | Spec v2.30 (vault part): §6.13 rewritten as R-VV-*; §5 step 12; R-POR-2/-4/-8/-9/-11/-13 notes; §7 sweeper row; §9.1 V-1…V-4; §10 stage A; §12; §15 (fixed-beneficiary disclosure; non-excluded tokens' dividends become surplus); REQUIREMENTS rows; register; `DELTA_D1` "blocked on the vault" items closed or restated | `docs/portal9/` | `check-reqs --strict` |

### F.3 After both land

- **Predictions and pins: regenerate once, after V5, not between the two parts.** Every CREATE2 address moves: the
  executor's constructor changes, the Portal's bytecode changes, the vault is new, and D1's moves are still pending. Then:
  - the anvil config and predicted file;
  - the SafeTx anchor sheet;
  - the rehearsal fixture and log;
  - the R18-style local rehearsal re-run.
- **Deploy tooling:** TOOLING_D1's pending items are resolved:
  - DEPLOY-16 becomes the vault's code-hash pin;
  - the canary's `Locked` check becomes the dev-lock canary;
  - eventscan's `LockDeferred` is dropped.
  
  `measure.py` / `preflight.py` lose the external input. M approves the regenerated config hash.
- **Keeper** (re-inventory against PR #145 first, A.6):
  - delete the lock-pending signals, `retryLock` and the `LockDeferred` handling;
  - BUY budget = burn;
  - regenerate the p9 ABIs and PINS;
  - soak mocks.
  
  The keeper **may** also release vested dev-lock tranches (permissionless). Recommended later, as an opt-in job; it is
  not needed for correctness.
- **Site (PR #144):**
  - four-share allocation;
  - ABIs regenerated;
  - the dev-lock form, schedule preview, beneficiary warning, token-page badge and release button (E item 19);
  - the `launchDigest` builder needs **no change** beyond the new `LaunchParams` field (it encodes `p`).
- **Audit:** the vault joins the P6 scope as a line contract. IA3-008 is closed by removal. The change log gets both
  parts.
