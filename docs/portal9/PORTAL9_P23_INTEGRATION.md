# Portal 9 — P2/P3 integration with the real Portal (run R11c, W2)

Spec: `ARGUS_PORTAL9_PRD_FINAL_v2.14_2026-10-02.md` (v2.14). Folder `argus-portal9-w2`. Branches: `portal9/p2a-creator-registry`, `portal9/p2-takeover-desk`, `portal9/p3-identity-claims`. Base: `origin/portal9/main` at `96b6a997` (fetched 2026-10-03: P0, P1a, P1b, P1c, P1d-1, P1d-2; `foundry.toml` at via-IR). Nothing was pushed, deployed or broadcast. The only RPC used is the read-only Arc fork.

## 1. Summary

- **Part A, three merges, one merge commit each, in order.** No P1-owned file conflicted in any of them.
  - `ef961682` merges `portal9/main` into p2a.
  - `192422ad` merges p2a into the desk branch.
  - `9e08bf50` merges the desk branch into p3.
  - `make ci` is green under via-IR at each one: **275/275**, **321/321**, **361/361** tests.
- **Part B.** The commit "Portal 9 P2/P3 integration with the real Portal" on p3 adds `contracts-portal9/test/integration/`.
  - It deploys the real line in §10 step 3 order. The CREATE2 deployer deploys IdentityClaims, the CreatorRegistry, the TakeoverDesk, `ArgusV6LaunchMath` and the Portal. The Portal is re-linked to the library deployed at step 11.
  - Every one-shot setter runs with the explicit deploy key (Q-D1). The Portal's R-POR-11 cross-check then **passes against the REAL registry, desk and IdentityClaims**, with one negative test per real counterpart.
  - The end-to-end paths run through the real Portal: all three payout modes on both entry points; trading and fees; claims; heartbeat; recovery and payout change; a full and a contested CTO; the identity claim → reassign → migrate → relaunch chain; line-wide `isReserved`.
  - **17 new tests, all pass. `make ci` passes: 378/378.**
- **Arc fork (block 23,926,200):** launch on EURC in all three modes → public trade → a 2-of-3 identity claim paid in EURC through the real Portal, registry, IdentityClaims and escrow. It runs on Arc's real PoolManager, PositionManager and CREATE2 deployer. Passes.
- **Launch gas (via-IR) against §9.2:**
  - Every typical launch is **10.81M–11.31M**, under the 12M target.
  - The worst case the Portal allows is **12.48M** through `launch` and **12.21M** through `launchWithPermit`, under 15M and under 50% of Arc's 30M.
- **Real-vs-mock:**
  - P1d's registry mock no longer compiled against the P2a/P3 interface. The test mock was fixed; no contract was changed.
  - None of the P2/P3 suites needed a change for the real Portal. Only the via-IR timestamp fix was needed.
  - One behaviour of the real line is a question (§7 Q1): a launch on a migrated-away identity key **burns ~10.3M gas** before the registry refuses it at step 9.
- **No contract under `src/` was changed in this run.**

## 2. The merges

### 2.1 Step 1: `origin/portal9/main` → `portal9/p2a-creator-registry` (`ef961682`)

| File | Conflict | Side taken | Why |
|---|---|---|---|
| `docs/portal9/README.md`, v2.11 history row | Same row, different role text | main's (adds "(P1c)") | Same file, same facts. main's text is the superset |
| `docs/portal9/README.md`, "Other files" table | Both sides added rows | Both: P1C, P1D1, P1D2 (main), then P2A (p2a) | Rule: keep every row from both sides |
| `docs/portal9/REQUIREMENTS.md` line 3 | Both re-pointed the v2.12 "Source:" note | Joined: main's chain plus "notes updated in the P2a v2.12 fix" | The v2.14 text does not exist on p2a. It takes effect at step 3 (see 2.3) |

- Auto-merged with no conflict: `src/interfaces/IArgusV6IdentityClaims.sol`. Both sides added the same `isProvider` declaration, so git kept one copy.
- Every P1-owned file, including `foundry.toml` (via-IR), came from main unchanged.
- **Build break (test only):** `test/p1d/mocks/P1dMocks.sol` `MockP1dCreatorRegistry` implemented the P1 branch's `IArgusV6CreatorRegistry`. P2a's interface adds `wire`, `recoverClosedLeg`, `reassignIdentity`, `migrateIdentity`, `markIdentityActive` and `deployer`. The fix adds them as `Unmodelled` reverts (`deployer` is a zero public variable). No P1d test calls any of them.
- **via-IR:** the p2a suites passed unchanged (40/40), so no test edit was needed.

### 2.2 Step 2: `portal9/p2a-creator-registry` → `portal9/p2-takeover-desk` (`192422ad`)

- No textual conflict.
- **Four p2b tests broke under via-IR only:** `test_R_CTO_4_lapse`, `test_int_R_CTO_4_fullCto`, `test_int_R_CTO_4_keeperAndOldPartiesNeverBlock` and `test_int_R_CTO_4_payoutChangeBlocks`. They failed with arithmetic underflow, or with `1800259200 != 1800172800`.
  - Cause: via-IR caches `block.timestamp` across `vm.warp` within one test function.
  - Fix, the R11b way: p3's via-IR-proof hunks for `test/p2b` (`59df4814`), applied verbatim. Every read becomes `vm.getBlockTimestamp()` / `vm.getChainId()`. No assertion changed.
  - Because the hunks are verbatim, the step-3 merge saw identical lines and nothing conflicted.

### 2.3 Step 3: `portal9/p2-takeover-desk` → `portal9/p3-identity-claims` (`9e08bf50`)

| File | Conflict | Side taken | Why |
|---|---|---|---|
| `REQUIREMENTS.md` line 3 | v2.14 text (p3) vs the v2.12 chain (desk) | p3's v2.14 text | Rule (v2.14 Q-R8-8 / Q-P3-15 / Q-B5) |
| `REQUIREMENTS.md` R-POR-1…10, R-POR-12, R-POR-13, R-HOOK-1…12 | P1's "Built P1c/P1d" notes vs base | P1's notes | Resolved per row against the merge base: p3 had not touched these rows, so there was nothing to join |
| `REQUIREMENTS.md` R-POR-11 | Both sides changed the note | Both, joined with "; " | Rule. p3 added the v2.13 Q-D1/Q-D3 note; P1 added "Built P1d … full cross-check" |

- README merged cleanly. Line 3 and line 6 carry the v2.14 text, and the file table has every row from both sides.
- **Build break (test only):** `MockP1dCreatorRegistry` also lacked P3's `escrowOf`. The fix returns the token's escrow once bound, and zero otherwise, as the real registry does.

### 2.4 Sizes, legacy → via-IR (runtime bytes; gate 24,000; measured on the p3 merge `9e08bf50`)

| Contract | legacy | via-IR | Δ | via-IR margin |
|---|---:|---:|---:|---:|
| `ArgusV6Portal` | 24,429 | 22,191 | −2,238 | 1,809 |
| `ArgusV6PartsFactory` | 22,866 | 22,376 | −490 | 1,624 |
| `ArgusV6HookFactory` | 20,050 | 18,251 | −1,799 | 5,749 |
| `ArgusV6TaxHook` | 17,198 | 15,326 | −1,872 | 8,674 |
| `ArgusV6Escrow` | 15,087 | 14,953 | −134 | 9,047 |
| **`ArgusV6IdentityClaims`** | 13,662 | **12,051** | −1,611 | 11,949 |
| **`ArgusV6CreatorRegistry`** | 13,525 | **11,884** | −1,641 | 12,116 |
| `ArgusV6TokenFactory` | 11,355 | 9,534 | −1,821 | 14,466 |
| **`ArgusV6TakeoverDesk`** | 10,631 | **9,643** | −988 | 14,357 |
| `ArgusV6QuoteRegistry` | 12,043 | 9,838 | −2,205 | 14,162 |
| `ArgusV6LaunchMath` | 8,942 | 8,264 | −678 | 15,736 |
| `ArgusV6Token` | 7,408 | 6,426 | −982 | 17,574 |
| `ArgusV6Locker` | 5,240 | 5,032 | −208 | 18,968 |
| `ArgusV6FeeRouter` | 4,762 | 3,661 | −1,101 | 20,339 |
| `ArgusV6LineControl` | 2,296 | 1,878 | −418 | 22,122 |

- At step 1, the p2a CreatorRegistry (before its v2.14 changes) measured 13,308 → 11,742 bytes.
- At step 2, the TakeoverDesk measured 10,631 → 9,643 bytes.
- The P1 rows equal P1d-2's §6 numbers.
- How it was measured:
  - via-IR: `forge build --sizes --json`.
  - legacy: the same with `FOUNDRY_VIA_IR=false` into a `$TMPDIR` out/cache. The repo's `out/` was not touched.
- Under legacy, the Portal (24,429) fails the gate. That is the known P1d-2 reason for via-IR.

### 2.5 Test gas, legacy → via-IR (each branch's own suites, `forge snapshot`)

| Merge | Suites | Tests | legacy total | via-IR total | Δ |
|---|---|---:|---:|---:|---:|
| 1 (p2a) | `test/p2a` | 34 | 288,766,080 | 274,719,896 | −4.9% |
| 2 (desk) | `test/p2b` | 42 | 307,199,030 | 293,433,695 | −4.5% |
| 3 (p3) | `test/p3` | 35 | 730,837,123 | 697,089,705 | −4.6% |

Invariant tests are not in the snapshot totals.

### 2.6 Per-function gas, P2/P3 contracts (R11c integration suite, real Portal; `--gas-report`, average per call)

| Function | via-IR calls | legacy avg | via-IR avg | Δ |
|---|---:|---:|---:|---:|
| `CreatorRegistry.heartbeat` | 4 | 33,242 | 33,060 | −182 |
| `CreatorRegistry.recoverLeg` | 6 | 67,845 | 68,240 | +395 |
| `CreatorRegistry.requestPayoutChange` | 7 | 63,937 | 63,859 | −78 |
| `CreatorRegistry.approvePayoutRequest` | 2 | 110,279 | 110,642 | +363 |
| `TakeoverDesk.applyForTakeover` | 7 | 173,104 | 172,904 | −200 |
| `TakeoverDesk.approve` (incl. `ctoApply` + escrow settle) | 5 | 211,893 | 208,440 | −3,453 |
| `TakeoverDesk.reject` | 1 | 203,808 | 204,377 | +569 |
| `TakeoverDesk.withdrawRefund` | 1 | 112,827 | 111,772 | −1,055 |
| `IdentityClaims.claim` | 4 | 185,167 | 185,571 | +404 |
| `IdentityClaims.reassign` | 6 | 352,375 | 347,097 | −5,278 |
| `IdentityClaims.migrateIdentity` | 1 | 142,143 | 142,219 | +76 |
| `IdentityClaims.migrateTokens` | 1 | 333,964 | 328,863 | −5,101 |
| `IdentityClaims.setSignerSet` | 15 | 205,650 | 206,339 | +689 |
| `Portal.wire` (real cross-check) | 20 | 264,457 | 261,252 | −3,205 |

- The P2/P3 write paths are within ±1% across pipelines. The size savings above barely touch their gas.
- The legacy run stopped at the first assertion over 12M (see §6), so its call counts for `launch` differ from via-IR. Launch gas is compared per launch in §6, not here.
- The registry's Portal-called `bind`, `ctoApply`, `reassignIdentity` and `migrateIdentity` are not listed separately by the gas report. They are inside the caller's numbers.

## 3. Tests changed by the merges

| File | Merge | Change | Why |
|---|---|---|---|
| `test/p1d/mocks/P1dMocks.sol` | 1 | `MockP1dCreatorRegistry` + `wire`, `recoverClosedLeg`, `reassignIdentity`, `migrateIdentity`, `markIdentityActive` (all `Unmodelled`), `deployer` (zero) | The P1 mock implements `IArgusV6CreatorRegistry`, which P2a extended. Compile only |
| `test/p1d/mocks/P1dMocks.sol` | 3 | + `escrowOf` (the bound token's escrow, else zero) | P3 extended the interface. Same behaviour as the real registry |
| `test/p2b/ArgusV6TakeoverDesk.t.sol`, `…Integration.t.sol`, `…Invariant.t.sol` | 2 | `block.timestamp` / `block.chainid` → `vm.getBlockTimestamp()` / `vm.getChainId()` (p3's `59df4814` hunks, verbatim) | via-IR caches the timestamp across `vm.warp`. Four tests failed. No assertion changed |

- No test was weakened.
- No P2a or P3 test and no P1 test needed a change for a real-vs-mock reason.

## 4. Real vs mock: what integrating against the real contracts showed

**Real P1 code vs the P2/P3 suites' mocks.** Every difference below is now exercised by the integration suite. None needed a P2/P3 code change.

1. **`MockPortalP2b.isReserved`** (the P2a/P2b/P3 fixtures' Portal) reserves a fixed set plus the queried token's own token, escrow and hook.
   - The real Portal (v2.13 Q-D10) also reserves the locker, **every other launch's token, hook, escrow and locker line-wide**, every price reader, every basket, the wiring, Permit2, the Universal Router and dEaD.
   - The registry and the desk only consume `isReserved`, so the real answer is a superset.
   - `test_e2e_isReservedLineWide` proves the line-wide part against the real registry (recover, request, reassign target) and the real desk (applicant).
2. **Ordering inside a launch.** The mock binds and records in one call. The real Portal calls `registry.bind` at §5 step 9, before the seed and opening buys, and records `isPortal9Launch` / `isLaunchPart` at step 13.
   - The registry never reads `isPortal9Launch`, and the desk reads it only after a launch.
   - During the launch, `registry.bind`'s `isReserved` calls see the in-flight parts through the Portal's step-1 predictions (v2.12, tested in P1d with its registry mock; not re-tested here).
3. **The real Portal pre-validates the payout before step 9** (`ReservedAddress`, `ProviderNotAllowed`, `ZeroSubject`, split length, bps, duplicates).
   - So, through the real Portal, the registry's own `bind` checks are defence in depth.
   - The one registry refusal the Portal does not pre-empt is v2.14's `IdentityMigrated` (Q-P3-3, "the Portal is unchanged"). See §7 Q1 for its cost.
4. **Token exclusions.** P3Base excludes PoolManager, escrow, hook, executor, vault, desk, IdentityClaims and the locker. The real Portal's step 6 also excludes the PositionManager and the FeeRouter.
   - No P2/P3 behaviour depends on those two.
   - The desk's hold transfers and the identity payouts behave the same on real launches.
5. **P1d's mocks of P2/P3** (in `P1dMocks.sol`, used by P1d's own suites) model less than the real contracts:
   - the registry mock does not validate splits and does not check `migratedTo`;
   - the IdentityClaims mock seeds only `x`, while the real constructor seeds `x` and `github` (DEC-5);
   - the desk mock has getters only.
   - These are P1-owned test files and were left as they are, except the interface stubs in §3.
6. **50-token claim gas.** P3's fixture (real escrows, P1b fee-booking mock hook, mock Portal) measures **8,777,141** via-IR. The same claim over **50 real launches** measures **6,191,254**.
   - Both are under the 15M ceiling (Q-P3-10).
   - The 2.6M difference was not isolated. The fixtures differ in booked amounts and in quote token (P3 uses `MockERC20D`, this suite uses `MockUsdc3009`).
   - The ceiling holds either way.

**No real contract was found wrong.** No file under `src/` was changed.

## 5. The end-to-end suite (`contracts-portal9/test/integration/`)

| File | What |
|---|---|
| `IntegrationBase.sol` | The fixture (see the list below) |
| `IntegrationUnitBase.sol` | Unit bring-up (see the list below) |
| `ArgusV6IntegrationWiring.t.sol` (7 tests) | R-POR-11 against the real counterparts (see the list below) |
| `ArgusV6Integration.t.sol` (9 tests) | End to end through the real Portal (the table below) |
| `fork/ArgusV6IntegrationFork.t.sol` (1 test) | Arc fork (see the list below) |

**`IntegrationBase.sol`, the fixture:**
- §10 step 3 order: LineControl, QuoteRegistry, FeeRouter, mock lock vault, mock lane executor, then IdentityClaims, CreatorRegistry and TakeoverDesk, then the three factories, then the BasketFactory/Zap stand-ins, then `ArgusV6LaunchMath`, then the Portal.
- IdentityClaims, CreatorRegistry, TakeoverDesk, `ArgusV6LaunchMath` and the Portal go **through the CREATE2 deployer at `0x4e59…956C`**. Their addresses are asserted equal to the CREATE2 prediction.
- The deploy key is an explicit `DEPLOYER` argument everywhere (Q-D1).
- The Portal's init code is re-linked to the step-11 library, not forge's auto-deployed copy.
- The setters, in order:
  - `ic.wire(registry, portal)`;
  - `registry.wire(portal, desk, ic)`;
  - `desk.wire(portal)`;
  - the three factories' `setPortal`;
  - the executor mock's `portal` / `lockVault`;
  - then `portal.wire(...)`, the cross-check.
- §10 step 4 then runs with launches paused: price venues and quotes, the Safe's `setSignerSet` 2-of-3 (empty at deploy, Q-P3-6), then unpause.

**`IntegrationUnitBase.sol`, the unit bring-up:**
- A fresh v4-core PoolManager and v4-periphery PositionManager.
- Uniswap Permit2 at its canonical address.
- USDC as P1d-2's `MockUsdc3009` (FiatToken EIP-3009) at `0x3600…`.
- `MockCreate2Deployer` etched at `0x4e59…`.
- Quotes: USDC, and an 18-decimal quote at $2 priced by P1a's mock TWAP reader.

**`ArgusV6IntegrationWiring.t.sol`, 7 tests:**
- The cross-check passes, and every getter matches what the Portal read.
- `deployer()` is the deploy key, not the CREATE2 deployer.
- The Portal's code holds the step-11 library address and not forge's. The library runtime is identical once its self-address is masked.
- Every one-shot setter is locked afterwards.
- An unwired line refuses `launch` (`LaunchesPaused`).
- **One negative per real counterpart**, each of which makes `portal.wire` revert `WiringMismatch(counterpart)`:
  - the registry names another desk;
  - the desk was built against another registry;
  - IdentityClaims names another Portal;
  - plus a never-wired registry.

**`ArgusV6Integration.t.sol`, 9 tests:**

| Test | Covers |
|---|---|
| `test_e2e_launchModesBothEntryPoints` | WALLET, SPLIT(10) and IDENTITY, each through `launch` and through `launchWithPermit` (USDC EIP-3009 with `MockUsdc3009`, relayed, no approval). Each one: the registry config is stored verbatim, the creator of record is the launcher or permit signer, `lastActive` = now, `escrowOf` = the Portal's record, the identity key matches IdentityClaims. Gas logged; each ≤ 12M |
| `test_e2e_launchGasWorstCase` | 64/16-byte name/symbol, 25 snipes, 10-leg SPLIT, opening buy, the 50 USDC maximum launch fee, through both entry points. ≤ 15M |
| `test_e2e_walletTradeClaimHeartbeatRecoveryChange` | Public swaps through the real hook book the creator lane. A keeper claim pays the payee and does not count as activity. A zero self-claim counts. A creator-of-record claim counts. Heartbeat is payee-only. Safe `recoverLeg` moves the leg: the undrawn follows, no new epoch, the window restarts. A payee-requested change is approved by the Safe (a request alone changes nothing). The new payee is paid. Every booked creator fee is paid out |
| `test_e2e_split10TradeClaimHeartbeatRecoveryChange` | Each of 10 legs self-claims exactly `accrued × bps / 10,000`; the sum is within rounding. A leg self-claim counts (CTO-A). A leg heartbeat. Recover leg 3, approved change of leg 5: only those legs move, all bps stay. Their undrawn is paid to the new addresses |
| `test_e2e_ctoFull` | The applicant buys the 10% hold on the real pool and applies (250 USDC). Refused while the payee is active (`PayeeStillActive`). The creator of record's buy and a keeper's claim don't count. Approved after 3 quiet days: WALLET(applicant), creator of record = applicant, escrow epoch 1, 5% of supply to dEaD, the rest returned, 250 USDC owed to and withdrawn to the router. The old payee claims closed epoch 0; the new payee is paid from new fees |
| `test_e2e_ctoContested` | Two applicants → `Contested`. The Safe rejects one, whose pull refunds (tokens + USDC) are withdrawn. A payee heartbeat blocks again. After a quiet window the other wins |
| `test_e2e_identityClaimReassignMigrateRelaunch` | Two IDENTITY launches on `x:42`. A 1-of-3 claim is refused (`WrongSignatureCount(1, 2)`). A 2-of-3 claim of A pays exactly `identityOwed`, sets `claimedFrom`, counts as activity. Reassign A is refused (`AlreadyClaimed`); reassign B → WALLET, with the carry reserved and the creator of record cleared. Migrate `x:42 → github:77` + `migrateTokens([A])`, and the window restarts. `x:42` claims are refused (`IdentityMigratedAway`). `github:77` claims A's new fees and B's carry. **A new launch on `x:42` is refused by the real registry (`IdentityMigrated(key)`); one on `github:77` is accepted** |
| `test_e2e_identityClaim50RealLaunchesGas` | Q-P3-10 re-measured at integration: one claim of 50 real launches (6909-only escrows, the redeem path) ≤ 15M |
| `test_e2e_isReservedLineWide` | Q-D10 through the real registry and desk. For each of launch A's token, hook, escrow and locker: `isReserved(B, part)`; refused as B's recovered leg, requested leg and reassign target (registry `ReservedAddress`) and as B's CTO applicant (desk `ReservedApplicant`). A's escrow is refused as a new launch's payee (Portal `ReservedAddress`) |

**`fork/ArgusV6IntegrationFork.t.sol`:**
- The same line, deployed through **Arc's real `0x4e59` CREATE2 deployer**, on Arc's PoolManager and PositionManager.
- EURC is priced from Arc's Aero Lite pool plus the v4 cross-check (the P1d fork's R-QR-4 route).
- USDC runs through the P1b precompile mocks.
- `block.gaslimit` = 30,000,000, asserted.
- WALLET, SPLIT(10) and IDENTITY launches on EURC, then public trading, then a 2-of-3 claim: the recipient gets exactly `identityOwed` in EURC (the escrow held only 6909 claims), `claimedFrom`, `lastActive`, `nonceOf`.

`make ci` at the Part B commit: **378/378** (35 suites before + 17 new tests in 3 suites). Of the 107 on-chain MUSTs, 94 are cited, unchanged. The uncited ones are P2b-baskets, P4 and R-LV-1.

## 6. Gas (via-IR) against §9.2 (typical ≤ 12M, worst ≤ 15M and ≤ 50% of 30M)

| Launch (real registry, desk, IdentityClaims) | Unit | Arc fork, EURC |
|---|---:|---:|
| WALLET, `launch` (USDC, opening buy) | 10,914,053 | 10,931,982 |
| WALLET, `launchWithPermit` (EIP-3009) | 10,851,021 | — |
| SPLIT(10), `launch` | 11,264,936 | 11,305,398 |
| SPLIT(10), `launchWithPermit` | 11,250,605 | — |
| IDENTITY, `launch` | 10,812,556 | 10,848,009 |
| IDENTITY, `launchWithPermit` | 10,864,551 | — |
| **Worst the Portal allows**, `launch` | **12,480,709** | — |
| **Worst the Portal allows**, `launchWithPermit` (EIP-3009) | **12,210,072** | — |

- Every typical launch is ≤ 12M. The worst case is ≤ 15M, with 2.52M of headroom, and is 41.6% of Arc's limit, so the snipe-list cap stays at 25.
- For comparison, P1d-2 measured these with the P2/P3 contracts mocked: worst plain launch 12,317,458 (unit, no fee, short name), and the fork worst through `launch` 12,536,026.
  - The real-registry worst case (12.48M, unit, with fee and the long name) sits between those two. These runs are not like-for-like (different quote, fee and name), so the real registry's own cost was not isolated.
  - The WALLET and IDENTITY numbers are within the spread of P1d-2's typical numbers (10.83M–11.00M), again not like-for-like (USDC is `isUsd`, so no price read).
- **Legacy pipeline (for the record; the line is frozen at via-IR):**
  - WALLET `launch` 11,615,215;
  - WALLET `launchWithPermit` 11,604,238;
  - **SPLIT(10) `launch` 12,054,361, over the 12M typical target** (the test's assertion stopped there);
  - worst case 13,249,596 / 13,227,381.
- Other gas, via-IR:
  - identity claim, 1 token, 2-of-3: 226,004 (unit), 237,863 (fork, EURC);
  - 50 real launches in one claim: 6,191,254;
  - the refused launch on a migrated-away key: ~10,294,573 burnt (§7 Q1).

## 7. Questions

1. **R-CR-1 v2.14 (Q-P3-3), the cost of the refusal.** The Portal has no pre-check, so a launch on a migrated-away identity key runs §5 steps 4-8 before the registry refuses it at step 9. Steps 4-8 are four CREATE2 deploys, pool initialisation and the single-sided mint. That burns **~10.3M gas** (measured) before the revert.
   - The answer said "the Portal is unchanged", so this run built nothing.
   - A front end that simulates first never sends such a transaction (`eth_estimateGas` fails).
   - Option, if wanted: a one-line check at step 3 next to the existing `isProvider` read (`IArgusV6IdentityClaims.migratedTo(key) != 0`). It costs Portal bytes (margin 1,809) and is a P1-owned change.
   - Keep as is?
2. **The 12M target is "typical".** Under via-IR every mode, including a 10-leg split, is under 12M, and the suite asserts that for all six mode × entry-point launches. Under legacy a 10-leg split would be 12.05M. Is a 10-leg split "typical" (assert ≤ 12M, as built) or worst-case (≤ 15M only)? The conservative reading (≤ 12M) is built.
3. **The real BasketFactory and Zap are not in this fixture.** They are on `portal9/p2b-baskets`, not merged into this stack. The Portal's wiring uses P1d's `MockP1dBasketFactory` and a Zap address. When p2b-baskets joins, the fixture's step 10 should deploy the real BasketFactory, and the cross-check's `isBasket(0)` probe will run against it. Confirm that this follows in that merge, not here.
4. **The P3 fixture's 50-token number (8.78M) vs real launches (6.19M):** the cause was not isolated (§4 item 6). Both are under 15M. Should the P3 gas test be re-based on real launches, or kept as the conservative bound?
5. **Files whose names look like scratch, from `portal9/main` (P1-owned, not deleted):** `contracts-portal9/test/p1d/Scratch.t.sol` (`P1dFixtureSelfTest`) and `contracts-portal9/test/p1c/Smoke.t.sol` (`P1cFixtureSelfTest`). Both hold real fixture self-checks, and their NatSpec says so. Rename them (P1's call), or keep?
6. **Unformatted P1 line (not touched):** `forge fmt --check` flags one line in `test/p1d/mocks/P1dMocks.sol` (`CANCEL_AUTHORIZATION_TYPEHASH`, from P1d-2). It is not in `make ci`.

## 8. Not done / not pushable

- Nothing pushed (per the run's rules). The three merge commits and the Part B commit are local on their branches.
- PR #127 (p2a → `portal9/main`), #129 (desk) and #132 (p3) will show these merges once pushed.
- The executor and lock vault stay mocks (W3's branch). BasketFactory/Zap are stand-ins (Q3).
