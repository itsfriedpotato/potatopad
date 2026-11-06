# Appendix A: the errors the site must decode, with the message to show

Part of [`SITE_SPEC_FOR_POTATO.md`](SITE_SPEC_FOR_POTATO.md). Written 2026-10-12 at `dfbe2b19`
(`portal9/site-spec`). **Corrected 2026-10-13** (audit round 2: R2-S-2, R2-S-8): every selector below recomputed with
viem from the vendored ABIs (main file §5, "How the selectors were computed"); A.3's `IdentityLaunchNotTakeoverEligible`
fixed, A.2's `SafeERC20FailedOperation` added. **Corrected 2026-10-19 (run C6)** against the final contract build,
`portal9/audit-final-1` at `45f3f996` (`contracts-portal9/out`, `cast sig`): every selector below re-checked and
unchanged; A.1 gains `ContractLauncherWithoutWallet()` (AF-101) and drops nothing it listed; `BundleCrossedTheBond`
(never listed here) is gone from the build (AF-100); the Zap now raises `SafeCastOverflowedUintToInt` (AF-103).

**Run C9 (2026-11-02):** the v4 quote add-on's refusals (`Stale`, `OutsideBand`, `Expired`, …) and `PriceUnavailable`, `TermsChanged`, `SeedTooExpensive` for an add-on quote are in the main file, §2.6.1 (selectors) and §2.6.2, §2.6.4 (draft messages).

**How to read it.**
- **Selector** = the first 4 bytes of the revert data: the keccak of the canonical signature. Every value below is
  computed from the ABIs of the build of the deployed contracts commit (today `portal9/audit-final-1` at `3fe7f7b7`,
  whose `contracts-portal9/src/` is `45f3f996`'s; `contracts-portal9/out`, `cast sig`, `recompute-selectors-c6.py`,
  re-run in run C7), never from the set vendored at `e8faa2af`, which predates run A5 (main file §5). History: first
  computed 2026-10-13 with viem from that vendored set (LaunchMath's error from its source at `59143672`); re-checked
  in run C6 against the build, unchanged. **`keeper/abi/p9/PINS.json` pins functions and events only, no errors (at
  `e8faa2af` and at keeper run B7's `d0c40dff`, the re-vendoring at `45f3f996`): the site pins these itself, computed
  from the build's ABIs, never typed by hand.** The spec's own figures agree
  where it gives them (spec v2.30 §0.22 C: `BadDevLock` `0x7c13a140`, `DevLockWithoutBuy` `0xdcefb266`).
- **Raised by / when** is the contract condition, cited to the source. It is the only part of this table that is
  normative.
- **Message** is **draft wording, written in this window**. No ruling covers it. **OPEN (owner: Potato for the site
  copy; M where the wording is a disclosure):** approve or reword each message. What a message must and must not say is
  normative where a ruling covers it: "never called a burn" (E19); the beneficiary is "fixed forever" (E4, §15).
- **Where the revert surfaces.** A vault refusal inside a launch reverts the whole launch (spec §5 step 12, R-VV-13).
  The Portal reaches the vault through `ArgusV6LaunchMath.devLock` (DELEGATECALL, `src/ArgusV6Portal.sol:504`), and
  that is a plain external call to `vault.lock` (`src/libraries/ArgusV6LaunchMath.sol:466`), so the vault's revert data
  comes back through the Portal unchanged. **The launch decoder therefore needs the Portal's, `ArgusV6LaunchMath`'s and
  the vault's error ABIs**, on top of the ones PR #144 already decodes. The site simulates first (`eth_estimateGas`,
  spec §8.1), so these errors should show up at the simulation, before any signature.

## A.1 Launch (Portal and LaunchMath), new since PR #144

| Error | Selector | Raised by / when | Message (draft, OPEN: Potato) |
|---|---|---|---|
| `BadDevLock()` | `0x7c13a140` | Portal, §5 step 3: with `devLock.count == 0`, one of `lockBps`, `firstUnlockAfter`, `interval` is non-zero; or with `count != 0`, `lockBps` is 0 or above 10,000 (`src/ArgusV6Portal.sol:376-379`, R-VV-13) | "The dev-lock settings are inconsistent. Turn the lock off, or choose a locked share between 0.01% and 100%." |
| `DevLockWithoutBuy()` | `0xdcefb266` | Portal, §5 step 3: `devLock.count != 0` and `openingBuyQuote == 0` (`src/ArgusV6Portal.sol:380`) | "A dev lock locks part of your opening buy. Add an opening buy, or turn the lock off." |
| `DevLockTransferFailed()` | `0x5f0c9684` | `ArgusV6LaunchMath.devLock`: the launch token's `approve` to the vault, or the liquid `transfer` to the recipient, returned false (`src/libraries/ArgusV6LaunchMath.sol:94`, `:465`, `:468`; spec §5 step 12) | "The launch could not hand the locked tokens to the vesting vault. Nothing was launched and no funds moved, apart from gas." |
| `SafeCastOverflowedUintToInt(uint256)` | `0x24775e06` | OpenZeppelin `SafeCast`, raised by the Portal on the seed or opening-buy amount (Delta D1 I8b; spec §5 step 12); since AF-103 also by the Zap on a launch-leg amount above int256's maximum, where it raised `ZeroAmount` (`45f3f996:contracts-portal9/src/ArgusV6Zap.sol`, `_swapLaunch`) | "The seed or opening-buy amount is too large." (Zap: "The amount is too large.") |
| `ContractLauncherWithoutWallet()` | `0x2be2bdbd` | Portal `launch` only, **new in run A5** (AF-101, J11; spec v2.32 R-CR-1b): the caller is a contract (`msg.sender` has code, or `msg.sender != tx.origin`), the payout is not IDENTITY, and `payout.wallet` is zero, which a SPLIT payout always is (`45f3f996:contracts-portal9/src/ArgusV6Portal.sol:193-196`). Checked before the launch fee or anything else moves. Never raised by `launchWithPermit` or for an EOA | "A contract launching in WALLET mode must set a payout wallet; SPLIT is not allowed from a contract." The form prevents it (main file §2.1 "Creator of record"); the message covers a send that gets past the form |

## A.2 The vesting vault (`59143672:src/interfaces/IArgusV6VestingVault.sol:53-72`)

The interface declares 15 errors; the vendored ABI has **17**: those 15 plus OpenZeppelin's
`ReentrancyGuardReentrantCall()` and `SafeERC20FailedOperation(address)`. All 17 are below (R2-S-8).

Inside a launch only the schedule and amount errors can occur. The beneficiary is the opening-buy recipient, which the
Portal has already checked against the reserved list (`src/ArgusV6Portal.sol:373`), and the vault is reserved
(`:600`). In the vault's own `lock` and `release` (main file §2.3, §2.4; the site releases lock by lock and does not send
`releaseMany`, R2-C-1), any of them can occur.

| Error | Selector | When | Message (draft, OPEN: Potato) |
|---|---|---|---|
| `CountOutOfRange(uint256 count)` | `0x9720a2ab` | `count` is 0 or above `MAX_COUNT` 260 (`src/ArgusV6VestingVault.sol` `checkSchedule`) | "Choose between 1 and 260 unlocks." |
| `IntervalOutOfRange(uint256 interval)` | `0xa308282c` | `count == 1` with a non-zero interval, or `count ≥ 2` with an interval outside 1–365 days | "The time between unlocks must be between 1 and 365 days." (type (b)); for type (a) this is a site bug: the site sends interval 0 |
| `FirstUnlockTooSoon(uint256 firstUnlockAfter, uint256 min)` | `0xb05f3990` | `firstUnlockAfter` < `MIN_FIRST_UNLOCK` 1 day | "The first unlock must be at least 1 day after the lock." |
| `EndTooSoon(uint256 end, uint256 min)` | `0xeb32a05c` | last tranche (`firstUnlockAfter + (count − 1) × interval`) < `MIN_END` 7 days | "The last unlock must be at least 7 days after the lock." |
| `EndTooFar(uint256 end, uint256 max)` | `0x238c04da` | `firstUnlockAfter` or the last tranche > `MAX_END` 1,825 days | "The last unlock must be within 5 years (1,825 days) of the lock." |
| `ZeroAddress()` | `0xd92e233d` | `lock` with token 0 (also `sweep`; the site never calls `sweep`). The Portal declares an error with the same selector (`src/interfaces/IArgusV6Portal.sol:78`) | "Choose a token." |
| `BeneficiaryIsVault()` | `0xe93d06e7` | `lock` naming the vault itself as beneficiary | "The vault cannot be the beneficiary. Choose a wallet." |
| `NothingReceived()` | `0xb5c74a27` | `lock`: the vault's balance did not rise (amount 0, or a token that delivered nothing). In a launch: `locked = floor(out × lockBps / 10,000)` is 0 | "No tokens arrived in the vault. Check the amount." |
| `AmountBelowCount(uint256 received, uint256 count)` | `0xb62ee28a` | the measured amount is below `count` (each tranche must be ≥ 1 raw unit, R-VV-2) | "The amount is too small for that many unlocks." |
| `AmountTooLarge(uint256 received)` | `0x08083b2a` | the measured amount is above `2^128 − 1` | "The amount is too large for one lock." |
| `NothingToRelease(uint256 id)` | `0xd79fffd8` | `release(id)`: `vested − released` is 0, or an unknown id (`releaseMany` skips instead, R-VV-6). That covers a lock with nothing vested yet, a **fully released** lock, and a tranche **someone else released a moment earlier** (release is permissionless, §2.3) | Branch on `getLock(id)` (re-audit RA-S-3): `released == amount` → "This lock is fully released. Nothing is left to release."; else `released > 0` → "Everything unlocked so far has already been released (release is open to anyone). Next unlock: {next}."; else → "Nothing is unlocked yet on this lock. Next unlock: {next}."; an all-zero record (unknown id) → "There is no lock with this id." |
| `BalanceBelowLocked(uint256 balance, uint256 lockedTotal)` | `0x184b4bb3` | `release` / `sweep`: after the transfer the vault holds less of the token than its locks (a token that charges the sender extra, or a rebasing token, R-VV-5) | "This token behaves unusually (it took more than the amount released). The release was refused to protect the other locks." |
| `ReentrancyGuardReentrantCall()` | `0x3ee5aeb5` | a token hook re-entered the vault (R-VV-8) | "This token tried to call back into the vault. The transaction was refused." |
| `SafeERC20FailedOperation(address token)` | `0x5274afe7` | OpenZeppelin `SafeERC20`, in `lock` (`safeTransferFrom`), `release` / `releaseMany` and `sweep` (`safeTransfer`): the token returned `false` (or no data where data was expected) (`59143672:src/ArgusV6VestingVault.sol:107`, `:166`, `:187`). Reachable from "lock tokens" for any token (main file §2.4). It is also what a planted lock's token can raise inside a batch (main file §2.3, R2-C-1) | "This token refused the transfer. Nothing was locked or released." (draft) |
| `NotSweeper(address)`, `ExceedsSweepable(uint256,uint256)`, `ZeroAmount()` | `0xb560aa7b`, `0x6747bc74`, `0x1f2a2005` | `sweep` only (the Safe) | Not shown: the site does not offer `sweep` |

A token that blocklists the beneficiary makes `release` revert inside the token, with the token's own error (R-VV-5,
spec §15 "Fixed beneficiary"). Fallback message (draft, OPEN: Potato): "The token refused to send to the beneficiary.
The lock's beneficiary cannot be changed; the release can be tried again later."

## A.3 Other new errors since PR #144 (Delta D1)

| Error | Selector | Raised by / when | Site use |
|---|---|---|---|
| `IdentityLaunchNotTakeoverEligible(address token)` | **`0x6500431a`** (was given as `0xda817e19`, the no-argument form's selector; corrected 2026-10-13, R2-S-2) | `TakeoverDesk.applyForTakeover` when `CreatorRegistry.identityKeyOf(token) != 0` (`src/ArgusV6TakeoverDesk.sol:161-166`; spec §0.21 item 1g, R-CTO-3) | Hide "apply for takeover" (main file §1.6, §2.5). If it is still hit (a race with a reassign), message (draft, OPEN: Potato): "Launches paid to a social identity cannot be taken over." |
| `DuplicateWiredAddress(address)` | `0x65f93275` | Portal `wire` only (Delta D1 I8a) | Decode only (the index's `Wired` checks); never user-facing |
| `Error("Blocked address")` (round 8 T16) | `0x08c379a0` (`Error(string)`), raw or inside v4's `WrappedError(address,bytes4,bytes,bytes)` `0x90bfb865` | Arc's USDC (`0x3600000000000000000000000000000000000000`) refusing a transfer to a blocklisted recipient: raw from an escrow payout (`safeTransfer`, `src/ArgusV6Escrow.sol:570`); when v4's PoolManager moves the token to that recipient (a `take`), v4 wraps it in `WrappedError` (`0x90bfb865`) with the token as the first argument and `transfer` as the selector. Not FiatToken's `"Blacklistable: account is blacklisted"`. Unwrap `WrappedError` and match both shapes | Show disclosure D-2's text (`docs/portal9/DISCLOSURES.md` D-2): the wallet cannot be paid until Circle unblocks it, and nothing is lost |

Every other error PR #144 decodes is taken again from the contracts build (main file §5: the build of the deployed commit;
the set vendored at `e8faa2af` predates the Portal's ABI); this appendix does not re-verify them. **Removed (run C6):**
`BundleCrossedTheBond()` (AF-100, J10) is in no ABI of the build at `45f3f996`; the opening buy may cross the bond, so
the decoder drops it and no message names it.
