# Delta D1 (2026-10-09): seven owner-ruled contract changes

**Branch** `portal9/delta-decided`, cut from `codex/argus-portal9-integration` at `0105ca95` (PR #143). One bytecode
delta, one commit per item (prefix "Delta D1:"). Not pushed, no PR. Paths are relative to `contracts-portal9/`; line
numbers are at the last item commit `f5a8913a`.

**Rulings.** M, 2026-10-08 (I5, I14, I8a, I8b, I8d, I9, I11), with the 2026-10-09 follow-ups to this delta's Step 0
report: **I8d = option E** (LineControl only: a Safe-only, once-per-factory kind correction; no usage tracking, no
Token / TokenFactory change, no wiring); **I11 = the CURRENT payout mode** (`identityKeyOf(token) != 0`); **I8b**: an
earlier check rejecting the huge amount is acceptable, provided a test shows no reachable path emits a false
`OpeningBuy.quoteIn`.

## The seven changes

| # | Ruling | Change | Files and lines | Tests | Commit |
|---|---|---|---|---|---|
| 1 | **I5** | `MIN_PRICE_READ_GAS_CAP` 120,000 → **150,000**; `setPriceReadGasCap` refuses anything below it (the default and the deploy config's `priceReadGasCap` are 150,000). Makes the v2.28 interim rule for **F1** ("the Safe keeps the cap ≥ 150,000") a contract rule | `src/ArgusV6QuoteRegistry.sol:37-40` (constant), `:375-378` (setter NatSpec); `src/interfaces/IArgusV6QuoteRegistry.sol:77`, `:189-190` | `test/p1a/ArgusV6QuoteRegistry.t.sol::test_DeltaD1_I5_priceReadGasCapFloor150k` (new: 149,999 reverts, 150,000 passes, the default passes); `test_R_QR_3_priceReadGasCapSetter`, `test_R_QR_3_guardFollowsNewCap` (updated: the old 120,000 floor) | `b35efce1` |
| 2 | **I14** | `BOND_READ_RESERVE` 60,000 → **186,000** (measured tail 154,884 + 20%; see below) | `src/ArgusV6TaxHook.sol:97-101` | `test/fullline/fork/BondLatchGasSweep.t.sol` (new, contract `BondLatchGasSweep`): `test_fork_BondLatchGasSweep_urEurcBuy`, `_urEurcSell`, `_tailCost`, `_registryKeepsEverything`; the full-line fork setup moved to `test/fullline/fork/FullLineForkBase.sol` (unchanged) | `7c1b5a3c` |
| 3 | **I8a** | `Portal.wire` requires its ten addresses pairwise distinct: `DuplicateWiredAddress(addr)`, after the zero checks, before the cross-checks | `src/ArgusV6Portal.sol:222-242`; `src/interfaces/IArgusV6Portal.sol:79-80` | `test/p1d/ArgusV6PortalWiring.t.sol::test_DeltaD1_I8a_wireRefusesDuplicateAddresses` (lock vault == takeover desk reverts; all 45 pairs revert; a correct wiring wires and launches) | `a4348c84` |
| 4 | **I8b** | The opening buy's (and seed's) `-int256(amountIn)` → `-SafeCast.toInt256(amountIn)` | `src/ArgusV6Portal.sol:7` (import), `:648-651` | `test/p1d/ArgusV6Portal.t.sol::test_DeltaD1_I8b_openingBuyAmountIsCheckedCast` (plain `launch`: 2^256 − 10^21 and 2^255 revert `SafeCastOverflowedUintToInt` at the cast; a normal opening buy logs the exact `quoteIn` and pays exactly seed + `quoteIn`); `test/p1d/ArgusV6PortalPermit.t.sol::test_DeltaD1_I8b_hugeOpeningBuyRejectedBeforeTheCast` (permit paths, validly signed: rejected before the cast, nothing moves) | `c47c17b7` |
| 5 | **I8d** (option E) | `LineControl.correctDexFactoryKind(factory, newKind)`: Safe-only; an added factory only (`DexFactoryNotAdded`); a different kind only (`DexFactoryKindUnchanged`); once per factory (`corrected` flag in the factory's struct; `DexFactoryAlreadyCorrected`); event `DexFactoryKindCorrected(factory, oldKind, newKind)`; view `dexFactoryCorrected(factory)` | `src/ArgusV6LineControl.sol:18-22` (struct), `:85-99`; `src/interfaces/IArgusV6LineControl.sol:21-26`, `:36-37`, `:69-75` | `test/p1a/ArgusV6LineControl.t.sol::test_DeltaD1_I8d_correctDexFactoryKindOnce` (once; a second reverts; non-Safe, unadded and same-kind revert; per factory); `test/p1b/ArgusV6Token.t.sol::test_DeltaD1_I8d_markPoolAfterKindCorrection` (wrong kind: `markPool` reverts `PoolNotConfirmed`; corrected: it marks) | `e0bfeecb` |
| 6 | **I9** (contract half) | The `LineControl` constructor sets `launchesPaused = true` and emits `LaunchesPausedSet(false, true, msg.sender)`, as its other initial values (old → new from the zero default) | `src/ArgusV6LineControl.sol:31-39`; `src/interfaces/IArgusV6LineControl.sol:29-30`, `:41` | `test/p1a/ArgusV6LineControl.t.sol::test_DeltaD1_I9_constructorStartsPaused`; `test/p1d/ArgusV6Portal.t.sol::test_DeltaD1_I9_freshLineLaunchesOnlyAfterSafeUnpause`. Setups that assumed an open line now have the Safe unpause right after constructing LineControl (list below) | `2903b1d8` |
| 7 | **I11** | `applyForTakeover` reverts `IdentityLaunchNotTakeoverEligible(token)` when `registry.identityKeyOf(token) != 0` (current mode IDENTITY). `approve`, `markIdentityActive` and its bookkeeping unchanged | `src/ArgusV6TakeoverDesk.sol:24-25` (NatSpec), `:160-166`; `src/interfaces/IArgusV6TakeoverDesk.sol:39-44`, `:114-115` | `test/p2b/ArgusV6TakeoverDesk.t.sol::test_DeltaD1_I11_identityLaunchNotTakeoverEligible` (IDENTITY reverts, nothing moves; reassigned to WALLET: apply and approve under the normal rules; WALLET and SPLIT unchanged); updated tests below | `f5a8913a` |

**I8d rationale (M):** a factory with the wrong kind makes every `markPool` through it revert (the stored kind fixes
the factory lookup), so it can never have been used; the "unused" condition holds automatically in the only case the
correction exists for.

**I8b detail.** On the plain `launch` path nothing rejects `openingBuyQuote` ≥ 2^255 before the cast: before D1,
2^256 − 10^21 wrapped to `amountSpecified = +10^21`, an **exact-output** buy of 10^21 token units, and `OpeningBuy`
logged `quoteIn = 2^256 − 10^21`. It now reverts `SafeCastOverflowedUintToInt(q)` at the cast (reached; the test
asserts it). On the permit paths the signed total fits in 256 bits (2^256 − 10^21 + seed, + fee on USDC), so the
signature verifies, but the authorization pulls the whole total into the Portal before any deploy or swap (R-POR-13):
USDC's `receiveWithAuthorization` reverts `ERC20InsufficientBalance(signer, balance, total)` (the test's FiatToken
stand-in), Permit2 `TRANSFER_FROM_FAILED`. Nothing moves.

## I14: the measured tail and the reserve

- **Fixture.** Arc fork (block 23,926,200), the R14 full line (`FullLineForkBase`): a real Portal 9 WALLET launch on
  EURC, pumped past the $45,000 bond, then 1,300 quiet blocks (refresh due on either interval, open tick past the
  level). The swap: Arc's real Universal Router `0x4fcA…9Fb1`, `execute(V4_SWAP)` = `SWAP_EXACT_IN_SINGLE`,
  `SETTLE_ALL` (Permit2), `TAKE_ALL`; a 10 EURC buy to a fresh holder, and a sell of half a holder's tokens. Every
  probe is its own isolated transaction (`isolate = true`, cold state) from one snapshot; "gas limit" is the
  transaction's.
- **Tail.** A probe etched over the QuoteRegistry delegates to the registry's own code (real storage, a real TWAP read
  and its real writes) and then burns its stipend down to `keep`, so the hook gets back its reserve + ~`keep`
  (I-16's worst case: a registry that uses everything it is given). The smallest `keep` at which the swap completes,
  plus the reserve, is the tail. Measured under the old 60,000 reserve (and reproduced at HEAD by patching only the
  reserve's PUSH3 sites in the hook's runtime code back to 60,000; `test_fork_BondLatchGasSweep_tailCost`):

  | Gas limit | 450,000 | 500,000 | 600,000 | 700,000 | 1,000,000 |
  |---|---|---|---|---|---|
  | Buy (fresh holder) | 140,932 | 139,430 | 136,427 | 133,424 | 111,122 |
  | Sell | **154,884** | 153,383 | 150,380 | 147,377 | 125,075 |

- **C10 (2026-10-12, M: re-measure and bump): 187,000** (`3339d39f`). The tail depends on the token's side of the
  quote, nothing else in the address: 154,884 as currency0 (this measurement), 155,214 as currency1, identical over 24
  CREATE2 layouts (`tailLayouts_*`). 155,214 × 1.2 = 186,257 → 187,000; buy and sell latch from ~525,000; headroom
  787,000. Spec v2.30 §0.22 C10.
- **R2-C-2 (2026-10-13, M: option A): 204,000** (`b41aa913`; register DR-C-94). Audit round 2 measured two-hop
  Universal Router routes through the Portal 9 pool: worst 169,752 (the pool first, a sell token → EURC → USDC), ×
  1.2 = 203,703 → 204,000. I-16 covers single-hop and two-hop routes (the pool first or last, both token orderings;
  `BondReadMultiHop`); three or more hops are an accepted limit (a three-hop route measured 223,732). The layouts above
  re-run at 204,000: unchanged. Buy and sell latch from ~542,500; headroom 804,000. Spec v2.30 §0.22 C10, §15.
- **Reserve.** 154,884 × 1.2 = 185,861 → **186,000** (expected ~100,000 in the ruling; the measured tail is larger:
  after the read the hook writes and emits, then the PoolManager, then the router's Permit2 settle of EURC (a
  FiatToken proxy) and its take).
- **Sweeps at 186,000** (`urEurcBuy`, `urEurcSell`: every limit from the lowest passing one to 700,000 in 2,500
  steps): no revert anywhere. Buy: lowest passing 267,565; no read below **522,500**, refresh + latch at every limit
  from it (174 limits). Sell: lowest passing 283,037; threshold **525,000** (168 limits). With the real registry
  hand-back (a real read uses ~67k of its stipend) there is no refresh-only band.
- **Before D1 (60,000), same sweeps:** no out-of-gas revert on this fixture either (read from 390,000; buy lowest
  passing 294,463, sell 309,935), because a real read hands back most of its stipend. The window reported for I14
  (≈402,920–432,920) did **not** reproduce on this fixture; the I-16 guarantee nevertheless failed (a registry handing
  back only the reserve left the swap ~95k short).
- `test_fork_BondLatchGasSweep_registryKeepsEverything`: with the real 186,000 bytecode, behind a real read, a
  registry handing back only the reserve (keep 0–3,000) never makes the swap revert, limits 525k–800k, buy and sell.

## Tests whose expectations the rulings changed

| Test | Why |
|---|---|
| `p1a/ArgusV6QuoteRegistry.t.sol::test_R_QR_3_priceReadGasCapSetter` | I5: floor 150,000 (120,000 now refused) |
| `p1a/ArgusV6QuoteRegistry.t.sol::test_R_QR_3_guardFollowsNewCap` | I5: "lowered to the floor" is now the default; lowered from 300,000 instead |
| `p1a/ArgusV6LineControl.t.sol` `setUp` | I9: the Safe unpauses (the R-LC-1 cases start from an open line) |
| `ia/IAR1LockerCredit.t.sol` `_readyLaunch` | the default salt's token sorted below USDC once the Portal's address moved; the salt is now chosen (`496d4605`) |
| `p3/ArgusV6IdentityClaimsInvariant.t.sol` (handler) | I11: takeovers also target two WALLET launches (`ef12dc73`) |
| `integration/LaneIntegrationBase.sol` (`openLineD1`, an external self-call) | I9: inline, the unpause put the setUp over the via-IR stack limit (`563d6bb4`) |
| `p1d/P1dBase.sol`, `p1d/fork/ArgusV6P1dFork.t.sol`, `p2b/fork/ArgusV6P2bFork.t.sol`, `integration/LaneIntegrationBase.sol`, `integration/fork/ArgusV6LaneExecutorIntegrationFork.t.sol` (setUp) | I9: the Safe unpauses right after constructing LineControl |
| `p2b/ArgusV6TakeoverDesk.t.sol::test_R_CTO_3_identityLaunchEligible` | I11: replaced by `test_DeltaD1_I11_identityLaunchNotTakeoverEligible` |
| `p2b/ArgusV6TakeoverDesk.t.sol::test_R_CTO_5_cancelAllRegistryOnly` (identity part) | I11: no application on an IDENTITY launch; reassign / migrate still run `cancelAll` |
| `p2b/ArgusV6TakeoverDeskIntegration.t.sol::test_int_R_CTO_4_identityLaunch`, `::test_int_R_CTO_4_identityClaimBlocks` | I11: reassign to WALLET, then CTO; an identity claim has no application to block |
| `p3/ArgusV6IdentityClaimsIntegration.t.sol::test_int_R_ID_4_identityClaimBlocksCto`, `::test_int_R_ID_7_R_ID_8_writePathsCancelCto`, `::test_int_R_ID_4_ctoThenCarryClaim`, `::test_int_carryConservationAcrossFlows` | I11: as above; after an identity claim the launch can leave IDENTITY by no path (a CTO is refused, a reassign `AlreadyClaimed`) |
| `p3/ArgusV6IdentityClaims.t.sol::test_R_ID_8_FQ_B1_migrateMovesCarryExactly`, `::test_R_ID_9_emergencySweep` | I11: "CTO'd away" is now "reassigned to WALLET, then CTO'd"; the reassign records the carry, so `emergencySweep(token)` sees it |

Test names were kept (the audit index cites them), except the one I11 replaces.

## Sizes (runtime bytes; contracts-only build `--sizes -D warnings`, no warnings)

| Contract | Before | Margin (24,576) | After | Margin (24,576) | Margin (24,000 gate) |
|---|---|---|---|---|---|
| ArgusV6Portal | 22,279 | 2,297 | 22,694 | 1,882 | 1,306 |
| ArgusV6LineControl | 1,878 | 22,698 | 2,342 | 22,234 | 21,658 |
| ArgusV6TakeoverDesk | 9,643 | 14,933 | 9,806 | 14,770 | 14,194 |
| ArgusV6QuoteRegistry | 13,688 | 10,888 | 13,664 | 10,912 | 10,336 |
| ArgusV6TaxHook | 15,425 | 9,151 | 15,429 | 9,147 | 8,571 |
| ArgusV6PartsFactory | 22,992 | 1,584 | 22,992 | 1,584 | 1,008 |
| ArgusV6HookFactory (embeds the hook) | 18,350 | 6,226 | 18,354 | 6,222 | 5,646 |

Largest after: PartsFactory 22,992 (unchanged). Every contract under 24,576 and under the repo's 24,000 gate.

## Test runs

Run one group (or one file) at a time with `forge test --match-path` (the machine cannot compile the whole project
at once; `make ci` was not run). Fork suites ran against `ARC_RPC_URL` (set). Sweep at `f5a8913a`, 2026-10-09:

| Group / file | Result | Note |
|---|---|---|
| p0 | 5 / 5 | |
| p1a | 99 / 99 | |
| p1b | 57 / 57 | incl. fork |
| p1c | 44 / 44 | incl. fork |
| p1d | 58 / 58 | incl. fork |
| p2a | 41 / 41 | |
| p2b | 90 / 90 | incl. fork and invariants |
| p3 | 39 / 39 | incl. fork and invariants |
| p4a | 45 / 45 | incl. fork |
| p4b | 36 / 36 | fork |
| p4c | 8 / 8 | |
| p8diff | 18 / 18 | first sweep run: 15 / 18, the 3 failures RPC HTTP 429; re-run green |
| fullline | 32 / 32 | incl. `BondLatchGasSweep` (4) and the full-line fork |
| integration | 30 / 30 | first sweep run: compile error ("stack too deep" in `ArgusV6LaneExecutorIntegration.t.sol`, caused by the I9 setup line); fixed in `563d6bb4`, then each of the 5 files green (7 + 9 + 11 + 1 + 2) |
| arc, rehearsal | no tests | helper files only |
| deploy/fork/ArgusV6DeployConfig.t.sol | 5 / 5 | fork |
| deploy/fork/ArgusV6DeployScripts.t.sol | **not run here** | M runs it outside Claude Code (the heaviest file; the first sweep was stopped by the memory guard while compiling it) |
| ia/IA3DeployChecks.t.sol | **not run here** | M runs it outside Claude Code |

Second sweep, 2026-10-10, one file at a time at `ef12dc73` (after the p3 invariant commit; the IAR1LockerCredit fix
`496d4605` re-run at its own commit):

| File | Result | Note |
|---|---|---|
| deploy/fork/SafeProxyCodeFork.t.sol | 3 / 3 | fork |
| deploy/fork/SafeSetupDelegatecallFork.t.sol | 4 / 4 | fork |
| deploy/fork/SafeVersionsFork.t.sol | 13 / 13 | fork |
| ia/IA1Coverage.t.sol | 1 / 1 | |
| ia/IA1Findings.t.sol | 1 / 1 | |
| ia/IA1RegistryFindings.t.sol | 1 / 1 | |
| ia/IA2Findings.t.sol | 4 / 4 | |
| ia/IA2R2Gas.t.sol | 1 / 1 | |
| ia/IA2R2Inflow.t.sol | 6 / 6 | |
| ia/IA2R2Info.t.sol | 4 / 4 | |
| ia/IA3Findings.t.sol | 2 / 2 | |
| ia/IAR1DonationRefused.t.sol | 3 / 3 | |
| ia/IAR1Gas.t.sol | 1 / 1 | |
| ia/IAR1LockerCredit.t.sol | 7 / 7 (2 suites) | at `ef12dc73`: 1 / 7, six failed `quote = currency0`, not a 429: the fixture relied on the default salt's token sorting above USDC, and the token's CREATE2 address moves with the Portal's bytecode. Fixed in `496d4605` (the salt is chosen for the ordering) |
| ia/IAR1Reserved.t.sol | 2 / 2 | |
| ia/IAVAFindings.t.sol | 3 / 3 | |
| ia/IAVAInflowGas.t.sol | 2 / 2 | |
| ia/IAVAPosmSweep.t.sol | 3 / 3 | |
| ia/fork/IA3FindingsFork.t.sol | 2 / 2 | fork |
| ia/fork/IAVAFork.t.sol | 2 / 2 | fork |

No HTTP 429 in the second sweep. The p3 invariant suite after `ef12dc73`: 4 / 4, 256 runs x 200 calls, 0 reverts.

No compiler warnings in any run (contracts-only build with `-D warnings`; no warning lines in any test log).

## Follow-ups for the tooling window (not done here: deploy scripts, config, predictions and pins are out of scope)

- **Every CREATE2 prediction and pin** for LineControl, QuoteRegistry, TaxHook (hook init code hash → hook salt mining,
  HookFactory), Portal, TakeoverDesk changes with this delta. Not regenerated.
- **I9 (LineControl starts paused):**
  - `script/Portal9SafeBundle.s.sol:101-102` `LineControl.pause()` "keep paused while configuring": now a no-op
    (`LaunchesPausedSet(true, true, Safe)`); keep or drop.
  - `script/Portal9PortalStage.sol:119` message "the Safe bundle pauses LineControl first": now paused from deploy.
  - `script/CheckPortal9.s.sol:123` (expects paused): unchanged, still right.
  - `script/CanaryPortal9.s.sol:210-272` (unpause → launch → pause inside one Safe transaction): unchanged, still right.
  - `tools/portal9-eventscan/eventscan.py:54`, `:89`, `:372`: the constructor's `LaunchesPausedSet(false, true, by =
    the CREATE2 deployer)` is a new first pause event (by = the deployer, not the Safe or pauser); fixtures in
    `tools/portal9-eventscan/tests/fixtures` will not have it.
  - `tools/portal9-rehearsal` and the deploy runbook's pause step: the line is paused from construction.
- **I8d:** `tools/portal9-eventscan` does not know `DexFactoryKindCorrected` (the `dexFactories` view it builds from
  `DexFactoryAdded` would be stale after a correction).
- **I14:** the site's `PORTAL9_BOND_READ_HEADROOM` (660,000 = `BOND_READ_GAS` + the old reserve, per
  `reports/BASKET_CAP_MEASUREMENT_2026-10-07.md:50`, `ark-web/lib/portal9Trade.ts:398-409` on the site branch) becomes
  786,000. A swap below ~522,500 gas now skips the bond read (it was ~390,000). (Since C10: 787,000 / ~525,000; since
  R2-C-2, 2026-10-13: **804,000** / ~542,500.)
- **I8a, I8b, I11:** new errors `DuplicateWiredAddress`, `IdentityLaunchNotTakeoverEligible` (and OpenZeppelin's
  `SafeCastOverflowedUintToInt`) in the site / keeper ABIs; the site should not offer "apply for takeover" on an
  IDENTITY launch.
- **Spec text (later pass):** PRD R-QR-3 floor (120,000 → 150,000) and §0.20 item 4 / Q-28-1 (F1); R-LC-1 / R-LC-3
  (paused at construction; the one kind correction); R-POR-11 (distinct addresses); R-CTO-3 ("identity launches are
  eligible" → not eligible); the I-16 / site-headroom line (`BOND_READ_GAS + BOND_READ_RESERVE`).

## NOT in this delta (blocked on the lock vault)

I1 vault guards, I8c, lock terms.

**Status after the vault work (2026-10-12; spec v2.30 §0.22 "E17"; register DR-C-87).** This file records only the
three names; their texts are not in the repo.

| Item | Status | Evidence |
|---|---|---|
| **Lock terms** | **Closed** (settled by the vault): the schedule, the limits, the beneficiary and the dev-lock flow are spec v2.30 R-VV-1…R-VV-13 and §5 step 12 | V1 `6d553f4`, V2 `81ff841` |
| **I1 vault guards** | **Closed as moot** (on the repo's evidence; ~~M confirms on reading that I1 meant these guards~~ **confirmed by M, 2026-10-12, final: I1 = the lane executor's vault guards, all deleted with the lane in `077f682`**). The only vault guards the line had were the executor's lock-path guards (`LOCK_VAULT_GAS`, `LOCK_VAULT_RESERVE`, `InsufficientGasForVault`, the gas-capped `try deposit`, `lockPending` / `retryLock`, `_auth`'s vault clause); all were deleted with the lane and no executor → vault call remains. The one call into the vault (`ArgusV6LaunchMath.devLock` → `vault.lock`) reverts the whole launch on failure by design (R-VV-13) | `077f682`; `src/` at `8002ff1` `ArgusV6LaneExecutor.sol:59, 61, 380, 385` |
| **I8c** | **Closed as moot (confirmed by M, 2026-10-12, final: the reading below)**. ~~OPEN (owner: M), moot on the likely reading~~: the 10-08 review (in the repo since session (ac), `audit/yoga-sources/`) never writes "I8c"; by elimination against rows 3–5 it is the review §3 vault rewrite's guards (a has-code check on `lockVault_`, a low-level call, a saturating `locked`), all on the executor's deleted lock path (`077f682`), so moot if M confirms the reading (`audit/RECONCILE_1008.md` §4). If M reads it otherwise, M supplies the text and the dev team checks it against the vault and the dev lock | spec v2.30 §0.22 D (C4, closed); register DR-C-87 |

The follow-ups above (predictions and pins, the site's headroom, the new errors in the site and keeper ABIs) are
unchanged by the vault work: the CREATE2 predictions are regenerated once, in the regeneration window after V5
(`V5.md` §8; owner the dev team, then M approves the config hash).
