# Argus Migrate — Product Requirements Document (FINAL v1.7)

**Date:** 2026-11-02 · **Owners:** M and Potato · **Reviewer:** Andrew · **Repo:** iRedFox/ArgusPad, `contracts-migrate/`, branch `feat/argus-migrate` (draft PR #157)
**First case:** KAIRO (Tolly, Arc) → a new Portal 9 launch
**Supersedes:** v1.6 and every earlier version. All kept for the record.

## v1.7 rulings (M, 2026-11-03, after M1.5; report `docs/migrate/M1_5_REPORT.md`)
| ID | Ruling | Effect |
|---|---|---|
| BB1 | **Remove `--ack-wider-floor-bps`.** W3's 1% margin stays. If a stranger keeps reverting the sale by selling first, the answer is private signing and re-signing. Griefing costs only time; a wider floor costs depositors money. | Tool change. `cancelStale` remains the last-resort backstop. |
| BB2 | **Check the 2.5% fee's destination.** The fee transfer (runbook step 7) must go to the fee wallet named in the operator plan file, for exactly 2.5% of the measured sale proceeds. The address itself is supplied at run time (O3). | Tool change. The plan file gains a required fee-wallet field. |
| BB3 | **Round 4's fixes get a narrow fifth audit round** (`bundle-sell --verify-tx`, `PENDING_OWNER`, the replay window), plus BB1 and BB2. | Gate before push. |
| BB4 | **Signing route.** Safe's contracts work on Arc unmodified (Arc docs). Whether Safe's web app supports chain 5042 is unverified. The signers use whatever route the Portal 9 admin Safe already uses on Arc, and O8's rehearsal must prove the builder JSON imports into it. | Open item O12 for Potato. |


## v1.6 rulings (M, 2026-11-03, after M1.4; report `docs/migrate/M1_4_REPORT.md`)
| ID | Ruling | Effect |
|---|---|---|
| AA1 | **Potato supplies Portal 9's Arc Portal address** (`ARC_PORTAL`), alongside the Portal 9 admin Safe address (O6). | Launch gate. Until it is set, every tool prints the unpinned-Portal warning, and the deploy script refuses Arc. |
| AA2 | **The sell floor's 5% limit stays.** Runbook steps 5 and 6 become **one bundled Safe transaction**: `withdrawDeposits(safe)`, the approval and the sale, together. | New tool `bundle-sell` builds and simulates that batch. It shrinks the window for anyone to sell ahead of the Safe's read. |
| AA3 | **A pre-sign check for the Portal 9 launch (runbook step 8)** is required before launch, with its own two audit rounds. The launch is the largest transaction in the flow and can't be repeated. | New tool `check-launch` (§5 step 8). |
| AA4 | **Late-claim payout is a range, not one number.** Measured in M1.4 at block 29,311,021: about **3.5–3.9%** of the on-time rate at 10% turnout, **0.8%** at 50%, and **0.4%** at 100%. This supersedes Z3's single 0.41%. | The announcement gives the range, re-measured at launch. |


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
| Y2 | **A 2.5% fee** on USDC sale proceeds, sent to a separate fee wallet. | Unchanged (D3). |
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

**Still in force:** V3–V7, W1–W7, W9, X2, X3, C1–C3, C5–C9, D1–D7.

---

## 1. Summary
1. The Portal 9 admin Safe builds the snapshot and deploys `ArgusMigration` with itself as owner.
2. `openDeposits(root)` starts the 14-day clock.
3. Holders deposit up to their snapshot balance. Deposits are final; only a cancel refunds them.
4. At day 14 the Safe either:
   - withdraws every deposited KAIRO, or
   - cancels (it can cancel at any time before withdrawing), and depositors pull refunds.
5. The Safe, in order:
   - sells all the withdrawn KAIRO in one transaction against a curve floor;
   - sends 2.5% to the fee wallet;
   - launches on Portal 9 with **all** remaining USDC as one dev buy, delivered to the Safe;
   - deposits every new token it received into the contract with a rate.
6. Depositors claim `deposited × rate`.
7. Snapshot holders who missed the window late-claim in one transaction: their KAIRO is sold, the USDC buys the new token, they get 75%, and 25% stays in the contract.
8. 90 days after claims open, anyone calls `burnAll()`. Everything left in the contract goes to `0x…dEaD`.

## 2. Contract: `ArgusMigration`
**Build settings:** solc 0.8.26, EVM cancun, optimizer 200 runs, OpenZeppelin v5.6.1, forge-std v1.16.2. No proxies, no `delegatecall`, no `selfdestruct`.

### 2.1 Constructor (all immutable)
- `oldToken`, `initialOwner`
- `depositDuration`, `claimDuration`, `latePenaltyBps` (≤ 5,000; KAIRO: 2,500), `cancelGrace`. *(Round 8 T18: the three durations are in seconds, as is every `MIGRATE_*_DURATION` and `MIGRATE_CANCEL_GRACE` the deploy script reads.)*
- **v1.4 additions:**
  - `quoteToken`: USDC on Arc, `0x3600000000000000000000000000000000000000`;
  - `sourcePool`: the old token's USDC pool, a Uniswap V3 pool (KAIRO: `0xe59c7FaDA87C866cfFC9261c4E7Cb19848f0F3Db`);
  - `portal`: the Portal 9 Portal, from which the new token's pool is read in R-5.
  - The constructor checks that `sourcePool`'s two tokens are exactly `oldToken` and `quoteToken`.

The constructor stays chain-agnostic. The owner check, the duration bounds (V3) and the Safe-address check (R-13) live in the deploy script.

### 2.2 State machine
`Created → Open → (Withdrawn → Claiming → Burned) | Cancelled`. Unchanged.

### 2.3 Requirements
- **R-1 `openDeposits`, R-2 `deposit`, R-3 `withdrawDeposits`.** Unchanged from v1.3.
- **R-4 `cancel()`:** `onlyOwner`, in `Created` or `Open`, **at any time, including before `depositEnd`** (Y1). `cancelStale()` and `refund()` are unchanged. No cancel after withdraw.
- **R-5 `depositNewToken(address newToken, uint256 amount, uint256 rateWad)`:** `onlyOwner`, `Withdrawn → Claiming`.
  - `newToken` must be nonzero and not `oldToken`, and `rateWad` must be > 0.
  - **v1.4:** `newToken` must be a Portal 9 launch quoted in `quoteToken`. The contract reads the launch's pool (pool id and hook, so the full v4 pool key) from `portal` and stores it. A token with no Portal 9 launch record, or one with a non-USDC quote, is refused.
  - Credits the balance delta. Requires `credited ≥ ceil(totalDeposited × rateWad / 1e18)`.
  - **When `totalDeposited > 0`, the surplus above coverage may be at most 20% of the deposit** (`MAX_INITIAL_SURPLUS_BPS = 2,000`, `ExcessiveSurplus`) (Y5).
  - Sets `outstanding = floor(totalDeposited × rateWad / 1e18)`, `claimStart = now` and `burnAt = now + claimDuration`.
- **R-6 `claim()`:** unchanged.
- **R-7 `lateDepositAndClaim(uint256 amount, uint256 snapshotBalance, bytes32[] proof, uint256 minUsdcOut, uint256 minNewOut, uint256 deadline)` (v1.4, Y6):** `Claiming`, `now < burnAt`, `now ≤ deadline`.
  1. Verify the proof (same leaf as R-2). Require `deposited + lateDeposited + credited ≤ snapshotBalance`.
  2. Pull the old tokens and credit the balance delta. Update `lateDeposited` and `totalLateDeposited` **before any external swap**.
  3. Sell the credited old tokens into **`sourcePool` only** for `quoteToken`, requiring `≥ minUsdcOut`.
  4. Buy the new token with **all** of that USDC on **the stored Portal 9 pool only**, as an exact-input swap. It is an ordinary public-class swap: it pays the launch's buy tax, and the surcharge is long over.
  5. Measure the new tokens received as a balance delta, so other contract balances never mix in. Pay `gross × (10,000 − latePenaltyBps) / 10,000` (floor) to the caller, requiring `payout ≥ minNewOut`.
  6. **The rest (the penalty) stays in the contract**, counted in `totalPenaltyHeld`, and is burned by R-8. No function can move it.
  7. The contract must end the call holding no USDC and no old tokens from that claim (dust above zero is a test failure). It emits `LateClaimed(holder, oldIn, usdcMid, newGross, payout, penalty)`.
  - **Implementation:** direct calls to the pinned pools. That means `sourcePool.swap` with a callback that checks `msg.sender == sourcePool`, and the v4 `PoolManager.unlock` with a callback that checks `msg.sender == poolManager`. **No general-purpose router, and no caller-supplied path, pool or calldata.** If the build session judges a router safer, it must justify that in its report and pin the router as a constructor immutable.
- **R-8 `burnAll()`:** unchanged. It burns the full old and new balances: unclaimed on-time tokens, the penalty and dust.
- **R-9 `rescue`:** refuses `oldToken`, `newToken` and **`quoteToken`** (v1.4).
- **R-10 No other exits.** No function moves `newToken` except R-6 claims, R-7 payouts and R-8. No function moves `oldToken` except R-3, R-4 refunds, the R-7 sell and R-8. **The owner can never take new tokens or the penalty.**
- **R-11:** `renounceOwnership` reverts.
- **R-12 Views:** `phase`, `entitlementOf`, `lateQuote` (removed or replaced: a quote now depends on two live pools, so it moves off-chain to the site; if kept, it must be named and documented as an estimate), `totalPenaltyHeld` and every counter. `lateReserve` and `topUp` are **removed**.
- **R-13 Deploy script (v1.4, Y7):** refuses unless `initialOwner` equals the configured Portal 9 admin Safe address (`MIGRATE_OWNER_SAFE`, supplied by Potato) and that address has code. It also checks that `sourcePool`, `quoteToken` and `portal` match the expected deployed addresses for the chain. The V3 duration bounds are unchanged.

### 2.4 Invariants
1–6 are unchanged from v1.0 §2.4, with "late claimer" now meaning an R-7 payout. Added:
7. While `Claiming`: `newToken.balanceOf(this) ≥ outstanding + totalPenaltyHeld`.
8. After every R-7 call, the contract holds no more `quoteToken` and no more `oldToken` than before the call.
9. `Burned` leaves zero balances of the old and new tokens.

---

## 3. Snapshot tool
Unchanged (v1.2/v1.3): replays Transfer logs, applies W6 exclusions, self-checks against `totalSupply`. At the M1.2 pin: 1,352 holders, 832,244,334.05 KAIRO.

## 4. KAIRO numbers (measured on-chain, M1.1/M1.2, block 29,194,401)
Pool state and exclusions: as in v1.2 §4. About $48.4k of USDC is reachable before the fee.

**Every row is one dev buy (Y3).** Net × 0.99 (1% buy tax) goes into Portal 9's single-sided curve from its $2.5k start. There is no cap and no leftover USDC.

| d (of 832.4M) | Recovered | 2.5% fee | Net into the dev buy | New supply to depositors | Paper market cap | Rate |
|---|---|---|---|---|---|---|
| 10% | 25,304 | 633 | 24,671 | 90.7% | ~$290k | 10.90 |
| 25% | 37,105 | 928 | 36,178 | 93.5% | ~$587k | 4.49 |
| 50% | 43,936 | 1,098 | 42,837 | 94.4% | ~$807k | 2.27 |
| 75% | 46,808 | 1,170 | 45,637 | 94.8% | ~$909k | 1.52 |
| 100% | 48,389 | 1,210 | 47,180 | 94.9% | ~$969k | 1.14 |

**Late claims (Y6)** pay the market value of the claimer's own KAIRO, swapped into the new token, minus 25% (and minus the pool fee and the buy tax). Because the migration drains the old pool, that is a small amount: **about 0.4–3.9% of the on-time rate per KAIRO depending on turnout, measured in M1.4 (AA4)**. The announcement must say so, re-measured at launch.

## 5. Operator runbook (owner = the Portal 9 admin Safe)
1. **Re-measure the pool at the snapshot block** with `tools/migrate-checks`, and re-run §4.
2. **Snapshot.** Publish the CSV, tree and root.
3. **Deploy through the script only** (R-13), with owner = the Portal 9 admin Safe. Potato reads every immutable and `owner()` on-chain and checks them against the plan (`plan-step10 --preflight`). **Then the Safe calls `openDeposits(root, snapshotBlock, uri)`: it is `onlyOwner`, so only the Safe can.** It runs once and fixes the root, the snapshot block and the URI for good. Before signing, every signer runs `open-check` on the exact Safe transaction (round 8 T14). **Gate (Q11): until `open-check` is reviewed and signed off, nobody signs `openDeposits`.** *(Corrected in place 2026-11-08, round 8 T14: this step named Potato as the caller. No ruling changed. sha256 before the correction: `9b554ed6...5589`.)*
4. **Announce:**
   - deposits are final, but the Safe can cancel and refund everyone before withdrawing;
   - there is no minimum;
   - about $48k carries over, re-measured at the snapshot block;
   - you can deposit up to your snapshot balance;
   - non-depositors keep far less, and a late claim pays your KAIRO's market value minus 25%;
   - the 2.5% fee;
   - the 90-day burn;
   - the custody window (AR-1).
5–6. **Day 14, as one bundled Safe transaction (AA2):** `withdrawDeposits(safe)`, the approval, and the sale of all the withdrawn KAIRO with the `sell-floor` minimum-out (W3), built and simulated by `bundle-sell`. Or `cancel()` instead. *(Round 8 T18, 2026-11-08, no ruling changed: this must execute before `depositEnd + cancelGrace`, day 44 with the PRD's durations. From then on, while the migration is still Open, anyone can call `cancelStale()` (C5, unchanged), and `withdrawDeposits` is gone for good. The durations are immutables in seconds: 1209600, 7776000 and 2592000.)*
7. **Send 2.5%** to the fee wallet.
8. **Portal 9 launch** from the Safe. **Before signing, run `check-launch` on the exact Safe transaction (AA3):** it decodes the call, checks every term below against the plan, and simulates it from the Safe on a fork.
   - **the opening (dev) buy = all remaining USDC** (Y3, Y4), minus only the seed and any launch fee;
   - `openingBuyRecipient` = the Safe, and `minTokensOut` from Portal 9's `previewTerms` and the curve;
   - taxes 1%/1%, dividends lane 0;
   - creator payout to the KAIRO team's wallet (O4).
9. **Set the rate and deposit** with the step-10 planner (W2, Z2):
   - give the planner the Safe's launch transaction hash; it refuses unless the new token is the one that transaction launched;
   - `amount` = every new token the Safe holds;
   - `rateWad = floor(amount × 1e18 / totalDeposited)`, so the surplus is only rounding dust;
   - simulate on a fork, assert `outstanding`, then sign `depositNewToken`.
10. **Claims and late claims run for 90 days.** Then anyone calls `burnAll()`.

## 6. Trust model and accepted risks
- **AR-1 Custody:** from `withdrawDeposits` until `depositNewToken`, the Portal 9 admin Safe holds the depositors' value. Nothing on-chain forces the deposit. Disclosed.
  - **v1.4:** this is Argus's protocol Safe, so a mistake or compromise there touches both Portal 9 and the migration (M's ruling, Y7, made knowing this).
- **AR-2** No threshold.
- **AR-4** The step-6 sell can be front-run within its 1% floor.
- **AR-5** Snapshot trust.
- **AR-6** The burn takes unclaimed entitlements and the penalty.
- **AR-7** The source venue is unaudited.
- **AR-9** Ownership can later move to an EOA.
- **AR-10** Rounding dust.
- **AR-11 (v1.4) Late-claim swaps** depend on two live pools. A late claimer can be sandwiched within their own `minUsdcOut` and `minNewOut`. The site must compute both, conservatively.
- **AR-12 (v1.4) External calls inside R-7** (a V3 pool, the v4 PoolManager and the Portal 9 hook). They are bounded by pinned addresses, callback sender checks, `nonReentrant`, updating state before the swap, and balance-delta accounting.

## 7. Open items
| ID | Item | Owner |
|---|---|---|
| O2 | Penalty confirmed at 25% (Y6) | Done |
| O3 | Fee wallet address | M |
| O4 | New token name and ticker; the creator payout wallet | KAIRO team |
| O6 | The Portal 9 admin Safe's address, for `MIGRATE_OWNER_SAFE` (Y7) | Potato |
| O7 | A holder-facing page (deposit, claim, late claim with min-out quotes) | M / Potato |
| O8 | A testnet or fork rehearsal of the full flow, Portal 9 launch included | M / Potato |
| O9 | Two independent audit rounds on the operator tools (Z4) | Done in M1.4 |
| O10 | Portal 9's Arc Portal address, for `ARC_PORTAL` (AA1) | Potato |
| O11 | `check-launch` and `bundle-sell`, each with two audit rounds (AA2, AA3) | Built in M1.5; round 5 pending (BB3) |
| O12 | How the Portal 9 admin Safe signs on Arc, and whether the tools' builder JSON imports into it (BB4) | Potato |
| O13 | *(Added 2026-11-08, round 8 T15.)* KAIRO in other LPs' positions in the excluded pool, about 17.3M at block 29,194,401: credit it to those LPs' leaves (`snapshot --other-lp include`) or leave it out with the pool (`--other-lp exclude`). The snapshot tool refuses to build a root until one is given | M |
| O14 | *(Added 2026-11-08, round 8 T14.)* Sign-off of `open-check`: until then Q11 is a gate and nobody signs `openDeposits` | M / Potato |

## 8. Test plan and audit gate
- **All existing suites pass, updated** for the removed `topUp` and `lateReserve`.
- **R-7 unit and fuzz tests** with mock pools.
- **A fork test against real KAIRO** for the V3 leg.
- **An integration test of the v4 leg against the real Portal 9 contracts,** deployed on a fork from the current Portal 9 src tree (pinned commit recorded).
- **Invariants 1–9.**
- **The contract source changes, so two fresh adversarial audit rounds before push.**

## Sources
- Andrew's notes, relayed by M, 2026-11-02 (Y1–Y6); M's rulings, 2026-11-02 (Y6 burn, Y7 Safe)
- M1.2 Portal 9 step-0 finding: AF-100 / J10, commit `c3981e95`, spec v2.32
- v1.3 and earlier: `docs/migrate/`; measurements: `docs/migrate/M1_1_REPORT.md`, `M1_2_REPORT.md`
