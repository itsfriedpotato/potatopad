# Portal 9: Phase 1b fixes (against spec v2.11)

- **Date:** 2026-10-02
- **Spec:** `docs/portal9/ARGUS_PORTAL9_PRD_FINAL_v2.11_2026-10-02.md` (v2.11, SHA-256 `2f125bae…2a3a3aa`). Its Appendix A v2.11 entry answers the P1b report's §8 questions.
- **Branch:** `portal9/p1b-token-escrow-locker`. On top of `e7bcc1dd` (P1b): one merge commit of `portal9/p1a-config-pricing` (`40331b3a`, the v2.11 gas cap) and one fix commit. No rebase. Nothing pushed.
- **Preflight:** no `index.lock`; `git status` clean; HEAD `e7bcc1dd` as expected.

## 1. The merge (B1)

`git merge portal9/p1a-config-pricing` (merge commit `de9c59df`). One conflict, in `docs/portal9/README.md`'s file table: both sides edited the `PORTAL9_P1A_FIXES.md` row and P1b had added the `PORTAL9_P1B_REPORT.md` row. Resolved by keeping both rows with the P1a side's wording. `make ci` was green on the merge commit: 140 tests (138 + the 2 gas-cap tests), the size gate, `check-reqs`.

## 2. What changed (B2)

### 2.1 Identity carry per identity key (R-ESC-5, P1b Q-B4)

- `identityCarry` is now `mapping(bytes32 identityKey => uint256)` inside each escrow, with `identityCarryTotal` (the sum, for solvency views; keys are not enumerable).
- The escrow learns the key from the CreatorRegistry's `identityKeyOf(token)` (R-CR-6). The P2 mock implements it as `keccak256(abi.encode("argus.v6.identity", provider, subject))`. **The encoding is the mock's;** P3 fixes it and P2's registry must return the same.
- **Closing an IDENTITY epoch** (`_closeEpoch`):
  - stores the key in the closed epoch;
  - **CTO or reassign:** the undrawn goes to `identityCarry[thatKey]`;
  - **migrate:** the undrawn follows the new key into the next epoch's `carryIn`, as before. Any carry the old key still holds **on this launch** goes with it (R-ID-8: "reserved balances follow").
- **`payIdentity(identityKey, recipient, amount)`** and **`emergencySweepIdentity(identityKey, to)`** work per key. Each draws that key's carry first, then the current identity lane, but **only if `identityKey` is the current payout identity**. `identityOwed(identityKey)` is the bound. One key can never draw another's balance.
- **Events:**
  - `EpochClosed` gains `identityKey`;
  - `IdentityPaid(identityKey, recipient, amount, fromCarry)`;
  - `IdentitySwept(identityKey, to, amount)`.
- **Test:** `test_R_ESC_5_identityCarryPerKeyTwoIdentities`.
  1. Identity A claims part, then is reassigned to identity B. A's 100,000 is reserved under A.
  2. B accrues 280,000 and is then CTO'd, so B's undrawn goes under B.
  3. A's 100,000 and B's 280,000 stay separate.
  4. B cannot overdraw into A. A per-key sweep moves only A's balance.
  5. The CTO winner's lane is separate from both.
- Also: `test_R_ESC_5_migrateCarriesTheOldKeysCarry` (A → B → A, then migrate A → A').

### 2.2 Recovering a closed epoch's leg (R-ESC-5, R-CR-3, P1b Q-B5)

- **`recoverClosedLeg(epoch, leg, newAddress)`** is callable by the CreatorRegistry only. It replaces the leg address in the closed epoch's snapshot.
- The pull-claimable balance follows, because it is keyed by `(epoch, leg)`, not by address.
- It makes no change to the current config, the epoch or activity. It emits **`ClosedLegRecovered(epoch, leg, oldAddress, newAddress)`**.
- **Refused:**
  - a caller other than the registry;
  - an epoch that is not closed (`EpochNotClosed`);
  - a bad leg;
  - address zero;
  - an IDENTITY epoch (`WrongPayoutMode`), which has no leg address.
- **The P2 mock** gains `recoverClosedLeg(token, epoch, leg, newAddress)`. The real Safe-only entry, its `isReserved` check, its policy and its registry event are P2.
- **Test:** `test_R_ESC_5_recoverClosedLeg`. It covers the refusals, a full and a fully drawn leg, the new address pulling the old balance, and `markActiveCalls` / `lastActive` / config / epoch unchanged.

### 2.3 Closed-epoch claims pay but are not activity (R-ESC-5, R-CR-7, P1b Q-B3)

- **Code unchanged.** It already counted only a self-claim on the current epoch, or a claim by the creator of record.
- **Added `test_R_ESC_5_closedEpochClaimPaysButIsNotActivity`:** after a CTO, a closed SPLIT leg's payee self-claims. It is paid, `selfCalled = true`, and `markActive` is not called. The current payee's zero self-claim does count.

### 2.4 The dividend share of donations goes to the router (R-ESC-9, P1b Q-B7)

- **New view `dividendSurplusOwed()`** = `floor(receipts × dividendShareBps / 10,000) − token.totalAccruedRaw() − dividendSurplusPaid`, saturating at 0.
  - `totalAccruedRaw()` is new on the token: lifetime accrual input, accepted + overflow.
  - The amount is the dividend lane's share of income the hook never accrued: a donation, force-sent quote, the per-swap flooring of the slice, and any zero or dust fee it skipped.
  - **Proof sketch.** The first term grows by at least each fee's floored slice (`floor(a+b) ≥ floor(a) + floor(b)`), so the amount never decreases. It is at most `laneAccrued(DIVIDENDS)` minus the ledger's input. So paying it can never short a holder.
- **`pushTreasury`** pays it with the treasury lane and the forfeits: 6909 first, then ERC-20. It emits **`DividendSurplusPushed(amount)`** when the amount is non-zero.
- **R-ESC-1 identity:** `receipts()` adds `dividendSurplusPaid` as a paid term, and `dividendSpent()` adds it to the coverage check. The R-ESC-1 invariant is unchanged: the surplus over Σ(toEscrow + reclassified) is still exactly the donations.
- **New invariant check:** in `invariant_I_4`, `totalAccruedRaw + dividendSurplusPaid ≤ floor(receipts × dsb / 10,000)`, without the view's saturation. `invariant_I_3`'s owed side now includes `dividendSurplusOwed`.
- **Tests:**
  - `test_R_ESC_9_donationDividendShareToRouter`: an ERC-20 and a 6909 donation; the holder's pending is unchanged; 15,400 pushed with both events; the holder's claim is still covered; the other lanes keep their share.
  - Updated: `redeemsOnlyShortfallLocked`, `pushTreasury6909FirstThenErc20`, and the fork `lockedPathAndPush` tests. They now expect the donation's dividend share in the push.

### 2.5 `pushTreasury` with nothing owed emits `TreasuryPushed(0, 0)` (R-ESC-3, P1b Q-B10)

The early return is gone. The transfer is skipped and the event is always emitted. This is asserted in `test_R_ESC_3_pushTreasury6909FirstThenErc20`.

### 2.6 Confirmed against v2.11's wording

| Item | v2.11 | Code | Proof |
|---|---|---|---|
| R-ESC-6 / Q-B9 | A zero-owed dividend claim succeeds, returns 0, emits | Matches (P1b) | `test_R_ESC_6_dividendsPullAndPush` now also asserts the zero-claim `DividendClaimed` for pull and push |
| R-TOK-1 / Q-B1 | Portal read from the deploying TokenFactory's `portal()` | Matches: `ArgusV6Token` constructor, `IArgusV6TokenFactory(msg.sender).portal()` | `test_R_TOK_1_fixedSupplyToPortalNameSymbolOnly` |
| R-TOK-6 / Q-B2 | `bindHook` takes LineControl and checks its parts are excluded; the Portal checks the rest of §5 step 6 | Matches (`PlumbingNotExcluded`) | `test_R_TOK_6_bindOneShotPortalOnly` |
| R-LCK-1 / Q-B11 | No token approvals; the executor transfers both legs first | Matches: no `approve` anywhere in `ArgusV6Locker.sol` (grep count 0) | `test_fork_R_LCK_1_addOnlyFromExecutorSamePosition` |
| R-HOOK-6 / Q-B6 | No accrual on a zero or dust fee | P1c hook. The P1b mock hook now skips accrual when the slice floors to 0 | P1c |

## 3. New names

- **Escrow:**
  - functions and views: `recoverClosedLeg`, `dividendSurplusOwed`, `dividendSurplusPaid`, `identityCarryTotal`;
  - events: `ClosedLegRecovered`, `DividendSurplusPushed`;
  - error: `EpochNotClosed`.
- **Changed signatures:**
  - `payIdentity(bytes32, address, uint256)`, `emergencySweepIdentity(bytes32, address)`, `identityOwed(bytes32)`, `identityCarry(bytes32)`;
  - `EpochClosed`, `IdentityPaid` and `IdentitySwept` carry the key.
- **Token:** `totalAccruedRaw()`.
- **Mocks:** `MockCreatorRegistry.keyOf`, `identityKeyOf`, `recoverClosedLeg`, `reassignToIdentity`. `MockIdentityClaims.pay`, `sweep` and `payManyInOneUnlock` take keys.

## 4. Tests: 140 → 145, all green (`make ci`)

- **New (5):**
  - `test_R_ESC_5_identityCarryPerKeyTwoIdentities`
  - `test_R_ESC_5_migrateCarriesTheOldKeysCarry`
  - `test_R_ESC_5_recoverClosedLeg`
  - `test_R_ESC_5_closedEpochClaimPaysButIsNotActivity`
  - `test_R_ESC_9_donationDividendShareToRouter`
- **Updated:**
  - to the per-key API: the burn-then-take, reassign/migrate/CTO, sweep and reentrancy tests, and the fork E3b;
  - for the surplus push: shortfall, push, and the fork locked path;
  - for the zero-claim event and `TreasuryPushed(0, 0)`.
- **Invariants:** the same 4 invariants, **256 runs × 500 calls = 128,000 calls each, 0 reverts**, `fail-on-revert` on. The handler has the same 12 actions as P1b; the P1b report counted 13.
- **Fork:** the 8 P1b fork tests pass at Arc block 23,926,200.
- **`check-reqs`:** 38 / 107 on-chain MUSTs, unchanged. Two new test comments first cited R-CR-3 and R-ID-8, rules that are exercised here only through mocks. I reworded them, as P1b did, so coverage is not over-claimed.

## 5. Mutants (§9.2), re-run on the fixed escrow

`src/ArgusV6Escrow.sol` was copied to `$TMPDIR/p1b-fix-mut/ArgusV6Escrow.sol.orig` first. After each mutant it was restored from that copy and **verified `cmp`-identical** before the next mutant ran. The final `cmp` was identical too.

| Mutant | Result (P1b suite, 46 tests) |
|---|---|
| M1: `refundBudget` does not decrement `drawn` | **killed:** 2 failed (`test_R_ESC_7_drawAndRefundBudget`; the R-ESC-1 invariant) |
| M2: `receipts()` without `token.totalReclassifiedRaw()` | **killed:** 25 failed |
| M3: `_pay` redeems the full amount, not the shortfall | **killed:** 7 failed (the shortfall tests, unit and fork, plus underflows in the invariants) |

## 6. Sizes (runtime / initcode, bytes; settings unchanged)

| Contract | P1b | Now |
|---|---|---|
| `ArgusV6Escrow` | 13,606 / 13,902 | **15,087 / 15,383** |
| `ArgusV6Token` | 7,353 / 9,683 | 7,408 / 9,738 |
| `ArgusV6Locker` | 5,240 / 5,559 | unchanged |

## 7. Questions (with R-IDs)

1. **FQ-B1 (R-ID-8, R-ESC-5): migrating a key that has carry on launches it is no longer bound to.**
   - Example: A is reassigned away from token T (A's carry stays on T under A), and later A is migrated to A'.
   - R-ID-8 remaps "every token bound to the old key". T is not bound to A, so IdentityClaims (P3) cannot find T by walking A's tokens.
   - **Built:** the escrow moves the old key's carry only on a launch whose **current** identity is migrated.
   - **For P3:** either IdentityClaims keeps a per-key list of tokens holding carry, or A' claims A's old carry by proving A (the signers sign for the old subject), or the Safe sweeps. Decide before P3.
2. **FQ-B2 (R-CR-1b, R-CR-3): does the creator of record follow a closed-leg recovery?** `recoverLeg` moves it when the replaced address equals it. v2.11 says the companion has "the same rules" but "changes no current config and no `lastActive`". The registry side is P2. The escrow is unaffected.
3. **FQ-B3 (R-CR-7): a CURRENT payee claiming its own closed-epoch leg.**
   - Example: a SPLIT leg wins the CTO and then claims its old leg.
   - **Built:** this is not activity. Only claims on the current epoch count, plus claims by the creator of record. v2.11's "only the current payees … count" could be read either way. Its own current-epoch claim (zero allowed) already counts, so the cost is one extra call.
4. **FQ-B4 (R-ESC-9): the surplus also carries the dividend slice's per-swap flooring dust and any un-accrued dust fee, not only donations.**
   - All of these are dividend-lane income that no holder's ledger can ever receive, which is v2.11's reason.
   - Without this they stay in the escrow forever, as the donation share did.
   - Confirm. The alternative is tracking donations separately, which needs the hook's booked total in the escrow.

## 8. Deviations

None.

## 9. Housekeeping

- Nothing deleted.
- Scratch is under `$TMPDIR`: `p1b-merge-ci.log`, `p1b-fix-ci.log` and `p1b-fix-mut/` (the backup, the mutant runner and its logs).
- No compiler setting changed. Nothing pushed.
