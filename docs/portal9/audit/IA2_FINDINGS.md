# Portal 9 internal audit IA-2 (money path): findings

Window W2, 2026-10-04. Branch `portal9/ia-2`, cut from `origin/portal9/ia-base` at `4f507edc` (verified before the cut).
Spec `docs/portal9/ARGUS_PORTAL9_PRD_FINAL_v2.23_2026-10-04.md`: 213,538 bytes, SHA-256
`791471c64d26f882c8e2400a30a28f07841ddae5662b11f4bfc4af28dda77882` (verified). Rules: `docs/portal9/audit/IA_SCOPE.md`
§8 (known, not findings), §9 (format), §9.1 (severity, as written), §9.2 (PoC).

**Scope (IA_SCOPE §1 as changed by M for this pass).** `ArgusV6Escrow`, `ArgusV6CreatorRegistry`, `ArgusV6TakeoverDesk`,
`ArgusV6IdentityClaims`, `ArgusV6FeeRouter`, `ArgusV6Basket`, `factories/ArgusV6BasketFactory`, `ArgusV6Zap`, and
**`libraries/ArgusV6RewardAccounting`** (moved from IA-3 to IA-2 by M), plus their interfaces (`IArgusV6Escrow`,
`IArgusV6CreatorRegistry`, `IArgusV6TakeoverDesk`, `IArgusV6IdentityClaims`, `IArgusV6FeeRouter`, `IArgusV6Baskets`).
Every line of those 15 files was read. Other files were read only to follow a call (the token, the hook's `_book` /
`afterSwap`, the Portal's step-6 exclusion list, the QuoteRegistry's `admitBasket` and admission flags); where a finding's
cause sits in one of them, the entry names its owner.

**Method.** Read every owned line against §0.5–§0.15, §4, §6.3, §6.4, §6.9–§6.12, §6.16, §7, §8.1, §9, §14, §15; worked
the attack list (§5 below); then tried to break each suspicion on the real line. Existing tests and reports were treated
as claims. Every PoC uses the full line in the unit environment (`test/fullline/FullLineUnitBase.sol`, R14): every
contract is real except the lock vault (R-LV-1) and the unit environment's v3 price venue (there is no Uniswap v3 on a
unit EVM). No fork test was needed, so no RPC was used.

Changes on this branch: `contracts-portal9/test/ia/IA2Findings.t.sol` (4 PoCs) and this file. Nothing else.

## 1. Summary

| ID | Severity | Title | Location | PoC |
|---|---|---|---|---|
| IA2-003 | **High** (Major × Likely) | A trader keeps most of its own fee's dividend slice by flash-borrowing launch tokens from the PoolManager during its swap | `libraries/ArgusV6RewardAccounting.sol:72-105` (IA-2); `ArgusV6Token.sol:271-286` and `ArgusV6TaxHook.sol:328` (IA-1) | `test_IA2_003_flashHeldTokensCaptureTheTradesOwnDividendSlice` |
| IA2-004 | **High** (Major × Likely) | The Zap is an eligible dividend holder: every zap sell books the seller's dividend share to the Zap, and anyone collects it (I-14) | `ArgusV6Zap.sol:132-137` (IA-2); `ArgusV6Portal.sol:519-533` / spec §5 step 6 (IA-1) | `test_IA2_004_zapSellBooksTheSellersDividendShareToTheZap` |
| IA2-001 | **Medium** (Major × Possible) | `approvePayoutRequest` does not name the address it approves; the leg's key can swap the request under the Safe's signed transaction | `ArgusV6CreatorRegistry.sol:180-211` | `test_IA2_001_approvePayoutRequestAppliesASwappedAddress` |
| IA2-002 | **Medium** (Critical × Unlikely) | A one-shot `FeeRouter.setBasketFactory` value that does not answer `isBasket` freezes every `distribute`, permanently | `ArgusV6FeeRouter.sol:82-87`, `:150-155` | `test_IA2_002_unansweringBasketFactoryFreezesEveryDistribute` |
| IA2-005 | Info | Per-leg flooring dust of every closed epoch is stranded in the escrow forever | `ArgusV6Escrow.sol:298`, `:414-449` | none (Info) |
| IA2-006 | Info | `heartbeatBySig` uses one nonce per payee across every token and leg | `ArgusV6CreatorRegistry.sol:305-314` | none (Info) |
| IA2-007 | Info | `CreatorClaimed.selfCalled` is `true` for a closed-epoch self-claim that is not activity | `ArgusV6Escrow.sol:346-350` | none (Info) |
| IA2-008 | Info | No event on a no-op `distribute` / `withdraw` (R-FR-4) or on `markActive` | `ArgusV6FeeRouter.sol:109`, `:122`; `ArgusV6CreatorRegistry.sol:277-281` | none (Info) |
| IA2-009 | Info | `migrateIdentity` does not check the OLD identity (allowlisted provider, non-zero subject) | `ArgusV6IdentityClaims.sol:270-291` | none (Info) |

Counts: High 2, Medium 2, Low 0, Info 5. Every Medium and above has a PoC that passes while the bug exists (§9.2).
Unconfirmed: 2 (§3).

## 2. Findings

### IA2-003 — A trader keeps most of its own fee's dividend slice by flash-borrowing launch tokens from the PoolManager during its swap
- Severity: **High** (rule: impact Major × likelihood Likely; §9.1). Impact Major: a bounded loss to the holders on every
  trade that uses it (the holders' dividend from that trade is diverted to the trader), and R-HOOK-6 / R-ESC-6's purpose
  (the dividend lane goes to holders, §4.2) is defeated for any trader or router that uses a flash; it is not graded
  Critical only because no accrued balance is taken (Q1). Likely: any unprivileged contract, at will, on every trade.
- Location: `contracts-portal9/src/libraries/ArgusV6RewardAccounting.sol:72-105` (`accrue` divides by the instantaneous
  eligible cohort; IA-2's line). The cause is shared with two IA-1 lines: `ArgusV6Token.sol:271-286` (`_update` makes
  tokens taken out of the excluded PoolManager eligible at once) and `ArgusV6TaxHook.sol:328` / `:563-569` (the slice is
  accrued in `afterSwap`, inside the trader's own unlock). Filed by IA-2; owners IA-2 (ledger) and IA-1 (token, hook).
- R-IDs / invariants: R-HOOK-6, R-TOK-3, R-ESC-6, §4.2 ("dividends → holders"); attack list "flash buy-accrue-sell capture".
- Description: the hook books every fee in `afterSwap` and calls `token.accrueQuoteReward(slice)` there
  (`ArgusV6TaxHook.sol:563-569`); the ledger credits the slice pro rata to `eligibleSupply` at that instant. `afterSwap`
  runs inside the swapper's `PoolManager.unlock`, where v4's flash accounting lets the swapper `take` any currency the
  PoolManager holds and return it before the unlock ends, at no cost. The PoolManager holds the launch pool's own token
  reserve (most of the supply early in a launch) and is excluded, so tokens it sends are eligible the moment they arrive
  (`_update`: `toEligible`, `eligibleSupply += value`). A trader that, inside its unlock, takes `Y` launch tokens, swaps,
  and settles `Y` back is credited `(X + Y) / (S + Y)` of its own trade's slice instead of `X / S` (S = eligible supply,
  X = what it really holds). Without the flash a buyer earns nothing on its own buy (the bought tokens arrive after
  `afterSwap`) and a seller earns its pro-rata share of its own sell (it still holds the tokens until settlement, as in
  Portal 8).
- Impact: holders lose, on every such trade, the fraction `Y / (S + Y)` of that trade's dividend slice, which goes back to
  the trader. The dividend slice is `fee × (10,000 − treasuryBps) × div / 10,000²`: 14% of the fee at the default 30%
  treasury and 20% dividend allocation, up to 70% of the fee for a launch that puts its whole allocation on dividends.
  Measured on the real line (1%/1%, 20% lanes, `treasuryBps` 3,000; eligible supply 338M, the PoolManager lending 655M):
  a 1,000 USDC buy books a 1.40 USDC slice; without the flash the buyer keeps 0 and the holder TRADER gets 1.244 USDC;
  with the flash the buyer keeps 0.923 USDC (66%) and TRADER gets 0.424. A sell's slice of 0.772 USDC: the seller keeps
  0.222 without the flash and 0.510 with it. The capture fraction is `Y / (S + Y)`, so it is largest early in a launch
  (most supply still in the pool), which is when volume is highest. One transaction, no capital beyond the trade itself,
  no privilege; a router or aggregator can do it on every user swap it routes and keep the slice for itself. The trader
  still pays the rest of the tax, so this is not an I-18 profit; it is a transfer from holders to traders.
- PoC test: `test/ia/IA2Findings.t.sol::test_IA2_003_flashHeldTokensCaptureTheTradesOwnDividendSlice` (PASSES while the
  bug exists). `IA2FlashTrader` (in the same file) is an ordinary contract: `unlock` → `take(token, flash)` → `swap` →
  settle both currencies. The test runs the same buy and the same sell with and without the flash from one state
  snapshot and asserts the trader's share equals `slice × flash / (S + flash)` (buy) and
  `slice × (X + flash) / (S + flash)` (sell), each > 60% of the slice, that the real holder gets less than half of what it
  gets without the flash, that the loan is fully repaid, and that the trader then claims the captured dividends in USDC.
  No mocks beyond the fixture's.
- Suggested fix (text only): balances that came out of the PoolManager while it is unlocked must not count until the
  unlock (or the transaction) ends. One shape: in `ArgusV6Token._update`, when `from == poolManager` and the PoolManager
  is unlocked (`exttload(IS_UNLOCKED_SLOT)`, as the escrow already reads it), record the amount in a per-account
  transient "not yet eligible" counter and in a transient total, subtract both in `_eligibleBalance` and in the
  accrual's denominator, and release them on the next transfer in a later transaction (lazily, keyed by block). Deferring
  the accrual to a later swap does not work: the first swap of the next block could flash-capture the whole deferred
  slice. If M accepts the behaviour instead, it belongs in §15 with the measured bound, and IA2-004's fix still applies.

### IA2-004 — The Zap is an eligible dividend holder: every zap sell books the seller's dividend share to the Zap, and anyone collects it (I-14)
- Severity: **High** (rule: impact Major × likelihood Likely; §9.1). Impact Major: I-14 ("the zap holds nothing after a
  tx") is broken with an economic effect (a bounded loss to the seller). Likely: it happens on every zap sell in normal
  use (R-BSK-5: the site uses the Zap by default). The amount per sell is small (Q2).
- Location: `contracts-portal9/src/ArgusV6Zap.sol:132-137` (`sell` takes the seller's tokens into the Zap, then swaps;
  IA-2's line). The exclusion list that omits the Zap is IA-1's: `ArgusV6Portal.sol:519-533` (`ex[10]`) and spec §5 step
  6, which does not list the Zap either. Filed by IA-2; owners IA-2 (Zap) and IA-1 (Portal, spec text).
- R-IDs / invariants: I-14, R-BSK-5, R-TOK-4, §5 step 6. Beyond §15.24, which accepts only a launch token sent to the Zap
  outside a zap: here the seller's own dividend share leaves the transaction as a ledger claim held by the Zap.
- Description: §5 step 6 excludes every line contract that can hold launch tokens (PoolManager, PositionManager, Portal,
  escrow, locker, hook, executor, vault, desk, IdentityClaims, router, dEaD) except the Zap. `sell` pulls `tokensIn` from
  the seller into the Zap (`:132`) and then swaps them on the launch pool (`:135`); the hook accrues the sell's dividend
  slice in `afterSwap`, while the Zap still holds them, so the Zap's address is credited `tokensIn / S` of it on the
  ledger. That claim stays after the transaction (the Zap's `_refund` sweeps only ERC-20 balances). Anyone can then call
  `escrow.claimDividendsFor(zap)` (a push to the holder) to turn it into basket tokens at the Zap, and the next zap's
  `_refund(address(basket), msg.sender)` (`:115`, `:164`) hands them to its caller. A direct seller keeps that share
  (IA2-003's control case).
- Impact: each zap seller loses its pro-rata share of its own sell's dividend slice (`tokensIn / S × slice`) to whoever
  sweeps it; measured on the real line, one zap sell of half of TRADER's tokens left 0.0339 basket ($0.034) at the Zap,
  collected by a third party in the next transaction. The claims accumulate across every basket launch until swept, and
  a launch token sitting at the Zap (§15.24's stray) also accrues dividends for the next caller.
- PoC test: `test/ia/IA2Findings.t.sol::test_IA2_004_zapSellBooksTheSellersDividendShareToTheZap` (PASSES while the bug
  exists): a basket launch, TRADER sells half its tokens through the real Zap (constituents out, no leg needed); after
  the transaction `pendingOf(zap) > 0` with `balanceOf(zap) == 0`; a third party calls `claimDividendsFor(zap)`, makes a
  tiny zap sell of its own and receives exactly that claim in basket tokens. No mocks beyond the fixture's.
- Suggested fix (text only): settle the seller's tokens straight from the seller to the PoolManager inside the Zap's
  unlock (`sync`, `transferFrom(msg.sender → poolManager)`, `settle`) instead of holding them first, so the seller holds
  them through `afterSwap` exactly as a direct seller does. Adding the Zap to §5 step 6 also stops the leak, but ties
  every launch to one Zap address (the Zap is meant to be replaceable, R12 Q6) and costs Portal bytes.

### IA2-001 — `approvePayoutRequest` does not name the address it approves; the leg's key can swap the request under the Safe's signed transaction
- Severity: **Medium** (rule: impact Major × likelihood Possible; §9.1). Impact Major: a creator stream (one leg, its
  undrawn balance and every future fee) moves to an address the Safe never reviewed, until the Safe notices and uses
  `recoverLeg` (bounded / temporary loss). Likelihood Possible: it needs a single compromised payee key, which is exactly
  the case §15.10 says the change request exists to end.
- Location: `contracts-portal9/src/ArgusV6CreatorRegistry.sol:203-211` (`approvePayoutRequest(token, legIndex)` applies
  whatever is pending); `:180-199` (`cancelPayoutRequest` + `requestPayoutChange` replace a pending request at will).
- R-IDs / invariants: R-CR-3b, §7 ("Approve a creator's own payout-change request"), I-6, §15.10.
- Description: the Safe's call carries only `(token, legIndex)`. The leg's current wallet can `cancelPayoutRequest` and
  `requestPayoutChange` again at any moment, with no delay. A Safe transaction is reviewed, then signed by each owner,
  then executed (hours on mainnet, R17c Q1), so the address the owners checked (`pendingRequest`) need not be the one
  that is pending when the transaction lands. `_moveLeg` re-checks only that the address is a valid, non-duplicate payee.
- Impact: in §15.10's scenario (the payee key is compromised; the owner asks the Safe to move the leg to a fresh wallet),
  the attacker holding the same key swaps the request to its own address after the owners review it; the Safe's approval
  then moves the leg, its undrawn creator fees (R-ESC-5) and the creator of record (if it named the old address) to the
  attacker, and restarts the CTO window (CTO-B). The fix the Safe applied keeps the attacker paid; nothing on-chain shows
  the owners approved something else. Repair: `recoverLeg` once noticed. Multi-transaction; needs the leg key.
- PoC test: `test/ia/IA2Findings.t.sol::test_IA2_001_approvePayoutRequestAppliesASwappedAddress` (PASSES while the bug
  exists): W requests NEW_WALLET (the reviewed request); W's key cancels and re-requests ATTACKER; the Safe's
  `approvePayoutRequest(token, 0)` moves leg 0 to ATTACKER, and a keeper's `claimCreator()` pays the leg's whole undrawn
  balance to ATTACKER. No mocks beyond the fixture's.
- Suggested fix (text only): `approvePayoutRequest(token, legIndex, expectedNewAddress)` reverting when the pending
  address differs (or bind a per-leg request nonce); optionally refuse a re-request for some time after a cancel.

### IA2-002 — A one-shot `FeeRouter.setBasketFactory` value that does not answer `isBasket` freezes every `distribute`, permanently
- Severity: **Medium** (rule: impact Critical × likelihood Unlikely; §9.1). Impact Critical: a permanent freeze of all
  router revenue that no §7 power can repair. Likelihood Unlikely: it needs the Safe to set a wrong value with a §7 power
  (one-shot, v2.16).
- Location: `contracts-portal9/src/ArgusV6FeeRouter.sol:150-155` (only `!= 0` is checked, once) and `:82-87`
  (`distribute` calls `IArgusV6BasketFactory(bf).isBasket(token)` unguarded for every token).
- R-IDs / invariants: R-FR-2, R-BSK-6, I-5, §7 ("Wire the BasketFactory into the FeeRouter", one-shot). R12 Q1 accepted
  the one-shot shape; it did not state that a wrong value freezes the router.
- Description: if the stored factory has no code (a mispredicted CREATE2 address, or one whose deploy has not happened
  or failed) the `isBasket` call returns no data and the ABI decode reverts; if it is a contract without `isBasket`, the
  call reverts; if it answers `true` for a non-basket, `_unwrap` calls `constituents()` outside its `try` and reverts.
  Every `distribute` then reverts, for every token, and the setter cannot be called again.
- Impact: every quote's treasury share, CTO fees and the forwarded Portal 1–8 treasury funds stay in the router for good
  (`withdraw` only pays what was allocated before). One Safe transaction; the deploy checker (`CheckPortal9`) and the
  bundle generator are the only guard. The QuoteRegistry's one-shot `setBasketFactory` (IA-1) has the same shape but a
  wrong value there only blocks basket admission.
- PoC test: `test/ia/IA2Findings.t.sol::test_IA2_002_unansweringBasketFactoryFreezesEveryDistribute` (PASSES while the bug
  exists): a fresh router (the fixture's is already wired) accepts a code-less factory address; `distribute(USDC)` and
  `distribute(Q18)` revert; a second `setBasketFactory` reverts `BasketFactoryAlreadySet`; the USDC stays in the router.
  The same with the QuoteRegistry (code, no `isBasket`) as the factory. No mocks.
- Suggested fix (text only): in `setBasketFactory`, require code and the same probe the Portal's `wire` runs
  (`isBasket(address(0)) == false`, Q-R8-7); and/or make `distribute` fall back to a plain split when the `isBasket`
  staticcall fails, with `constituents()` inside the `try`.

### IA2-005 — Per-leg flooring dust of every closed epoch is stranded in the escrow forever
- Severity: Info (impact None × Likely). Location: `contracts-portal9/src/ArgusV6Escrow.sol:298` (leg owed
  `= base × bps / 10,000 − legDrawn`, floored per leg), `:414-449` (`_closeEpoch`).
- R-IDs / invariants: R-ESC-4, R-ESC-5, I-3 (allows flooring dust).
- Description / impact: a closed SPLIT epoch's legs can draw at most `Σ floor(base × bps_i / 10,000)`, up to `n − 1` wei
  (n ≤ 10) below its `base`; that dust belongs to no lane and nothing ever sweeps it. The cumulative lane split has the same
  property (≤ ~6 wei per escrow, bounded, not growing). Bounded by the number of CTOs; no economic effect.
- PoC test: none (Info). Suggested fix: none needed; document it next to the HOOK-11 clamp note.

### IA2-006 — `heartbeatBySig` uses one nonce per payee across every token and leg
- Severity: Info (impact None × Possible). Location: `contracts-portal9/src/ArgusV6CreatorRegistry.sol:305-314`.
- R-IDs: R-CR-7 (signed heartbeat, SHOULD).
- Description / impact: the digest uses `_useNonce(payee)` (OpenZeppelin `Nonces`), shared by every launch and leg the
  payee is on. Signatures must be relayed in signing order; a lost signature blocks every later one for that payee until
  it re-signs. An unused signature becomes valid again if the payee returns to the same (token, leg) before its
  deadline. Liveness only, for contract payees that rely on signatures; nobody else can consume a nonce.
- PoC test: none (Info). Suggested fix: key the nonce by `(payee, token)` or document the ordering for signer services.

### IA2-007 — `CreatorClaimed.selfCalled` is `true` for a closed-epoch self-claim that is not activity
- Severity: Info (impact None). Location: `contracts-portal9/src/ArgusV6Escrow.sol:346-350`.
- R-IDs: R-CR-7, R-ESC-5 (v2.11: a closed-epoch payee's claim is not activity).
- Description / impact: `selfCalled = msg.sender == payee` is emitted for any epoch, but activity is recorded only when
  `epoch == currentEpoch` (`:348`). A monitor that reads `selfCalled` as "activity recorded" is wrong for closed epochs;
  `lastActive` itself is correct. Suggested fix: emit `selfCalled && epoch == currentEpoch`, or document the flag.

### IA2-008 — No event on a no-op `distribute` / `withdraw` (R-FR-4) or on `markActive`
- Severity: Info (impact None). Location: `contracts-portal9/src/ArgusV6FeeRouter.sol:83`, `:109`, `:122`;
  `ArgusV6CreatorRegistry.sol:277-281`.
- R-IDs: R-FR-4 ("events for every redeem, distribute, withdraw"), R-CR-6 / CREATOR-07.
- Description / impact: `distribute(NATIVE)`, a `distribute` with nothing unallocated and a `withdraw` with nothing owed
  return silently (unlike `pushTreasury`, which always emits, §8.4); `markActive` writes `lastActive` with no event (the
  escrow's `CreatorClaimed` carries the flags; already noted in `AUDIT_REGRESSION_MAP.md` CREATOR-07). A keeper cannot
  verify those calls by their events. Suggested fix: emit with zero amounts, as `pushTreasury` does.

### IA2-009 — `migrateIdentity` does not check the OLD identity
- Severity: Info (impact None × Unlikely; Safe-only). Location: `contracts-portal9/src/ArgusV6IdentityClaims.sol:270-291`.
- R-IDs: R-ID-8, §15.5.
- Description / impact: the new provider and subject are validated, the old ones are not (provider allowlisted,
  subject ≠ 0). A mistyped old key creates a chain entry that permanently uses one of the new key's
  `MAX_CARRIED_FROM = 4` slots and marks the mistyped key migrated away forever (if it is someone's real key, that
  identity can never claim again and its balances become claimable by the new key). It is a Safe power, accepted in §15;
  the check is cheap. Suggested fix: require `isProvider[oldProvider] && oldSubject != 0`.

## 3. Unconfirmed (no severity)

- **U-1. A Zap sell to USDC on a USDC/ARGUS basket probably always reverts.** ARGUS (the by-name fee-on-transfer exception)
  taxes transfers to and from its own v3 pool (`QuoteRegistry` NatSpec), and that pool (`0x6A3b…1e02`) is on the deploy
  config's `zapPoolWhitelist`. In a sell leg the Zap pays ARGUS into the pool in `uniswapV3SwapCallback`; if the pool
  receives less than it asked for, Uniswap v3's balance check (`IIA`) reverts the whole zap. Reasoning only: the fork
  suite tests the ARGUS **buy** leg (`test_fork_usdcArgusBasket`), not a sell. R12 Q6 already says a USDC/ARGUS zap sell
  delivers the constituents, so this costs only a reverted transaction. What would prove it: a fork test at 23,926,200
  of `zap.sell` with `outToken = USDC` on a USDC/ARGUS launch.
- **U-2. A creator of record that is a permissionless forwarding contract makes the launch CTO-proof for anyone.** The
  escrow counts any claim whose `msg.sender` is the creator of record (`ArgusV6Escrow.sol:347-348`). If the launcher (or
  the `launchWithPermit` signer, an ERC-1271 wallet) is a contract through which anyone can make calls, anyone can keep
  `lastActive` fresh with zero-amount claims. This extends §15.17 (the creator of record itself keeps a launch CTO-proof)
  to third parties. No instance is known; what would prove it: a launch whose creator of record is such a contract. The
  Safe's remedy is unchanged (AR-4); see Q5.

## 4. Attack-list coverage

**Escrow**
- Solvency (I-3) on every path: checked, no issue. Holdings = receipts − every paid/drawn counter − reclassified; each lane
  is a floor of a cumulative share of receipts, closed epochs and identity carry move value between `legDrawn`,
  `identityCarry` and `currentCarryIn` without creating any (`_closeEpoch`, `_drawIdentity`), and the dividend lane's
  obligations (`rawLiability + withdrawn + reclassified + forfeit + surplus`) equal `floor(receipts × dividendShareBps /
  10,000) ≤ laneAccrued(DIVIDENDS)`. Only the accepted HOOK-11 clamp edge over-counts (§15.22).
- Lane accruals and draws (I-4): checked, no issue. `laneBudget = laneAccrued − drawn`; `drawBudget` caps at it; `refundBudget`
  decrements `drawn` and pulls exactly the amount (ARGUS is untaxed off its own pool), so receipts never fall.
- Who can call each lane function: checked, no issue. `drawBudget`/`refundBudget` the snapshotted executor (non-zero);
  `settleCreator`/`settleIdentityChange`/`recoverClosedLeg` the registry; `payIdentity`/`emergencySweepIdentity`
  IdentityClaims; `bind` the Portal once; `unlockCallback` the PoolManager under the one-shot transient flag.
- Claim coverage and reclassification: checked, no issue. `dividendSpent() + owed ≤ laneAccrued(DIVIDENDS)` holds for every
  claim (derivation above); the reclassified term is an already-drawn dividend term in both receipts and spending.
- 6909 redemption: checked, no issue. Only the shortfall is redeemed; locked path via the flagged callback; unlocked path
  `burn` + `take` nets to zero on the escrow; `pushTreasury` uses a 6909 `transfer` (works locked or unlocked).
- Rounding direction and dust: every share floors (against the payee, toward solvency); dust is bounded (IA2-005).
- A blocklisted leg blocks only itself (AR-5): checked, no issue. Each leg, holder, identity recipient and the router are
  paid in their own call; `approve`, recovery, reassign and migrate never push to a payee.
- Creator lane, identity carry and surplus: checked, no issue beyond IA2-005 / IA2-007. Carry is per key; migrate carries
  the old key's carry and lane forward; CTO and reassign park the identity's undrawn in its own carry.

**Dividend ledger (`ArgusV6RewardAccounting`, with the token's `_update`)**
- Precision: checked, no issue. `SCALE = 2^128`, lifetime ≤ 2^112, supply ≤ 1e27: every product < 2^240; per-holder
  fractions and the active carry keep every wei; the differential suite (`test/p8diff/P8DiffLedger.t.sol`) matches
  Portal 8.
- Saturation: checked, no issue. Past `2^112 − 1` the overflow is reclassified, never reverts (ESCROW-05 holds).
- Carry retirement: checked, no issue. Retired before every eligible-supply change (`_update`, `_exclude`), whole units
  reclassified at the next accrual.
- Transitions into exclusion: checked, no issue. `markPool` consumes the pool's pending into `poolForfeitRaw` and retires
  the carry before shrinking the supply; nothing ever leaves exclusion.
- Flash buy-accrue-sell capture: **IA2-003** (flash-borrowed eligibility), **IA2-004** (the Zap as holder). Without a
  flash a buyer never earns on its own buy and a seller earns only its pro-rata share of its own sell.
- Self-transfers: checked, no issue (two checkpoints of one account; the second sees a zero delta; no supply change).
- Zero eligible supply: checked, no issue (the whole slice is reclassified to the router).

**CreatorRegistry**
- Payout config changes only through the listed powers (I-6): checked; the paths are bind (Portal), `recoverLeg`,
  `approvePayoutRequest`, `recoverClosedLeg` (Safe), `ctoApply` (desk, inside the Safe's `approve`), `reassignIdentity` /
  `migrateIdentity` (IdentityClaims, Safe-only there). Finding: **IA2-001** (the approval is not bound to what the Safe
  reviewed).
- Activity rules: checked, no issue. `lastActive` moves only on bind, `markActive` from the bound escrow (current payee's
  self-claim or creator-of-record claim), `heartbeat`/`heartbeatBySig` by a current payee, `markIdentityActive` for the
  current identity, and each payout change; keepers and closed-epoch payees never count. See IA2-006, IA2-007, U-2.
- Creator of record: checked, no issue. Follows `recoverLeg` / approved change of its own address, set to the CTO winner,
  cleared on reassign, unchanged on migrate, no setter.
- SPLIT legs: checked, no issue. 2–10, bps > 0 summing to 10,000, no duplicates, none reserved; replacements refuse any
  current leg.
- Recovery and migration: checked, no issue beyond IA2-001. `recoverClosedLeg` goes through the escrow's closed-epoch
  check; a pending request is cleared on recovery of its leg and on CTO (cleared before the config changes).

**TakeoverDesk**
- The approve predicate (I-11): checked, no issue. Exactly one open application (lapsed ones excluded), `minAge`, not
  lapsed, and `now ≥ lastActive + snap.inactivityWindow`; the application's parameters are snapshotted.
- Deposits, refunds and pull balances: checked, no issue. `deposit − burned` with `burnBps ≤ holdBps` on a fixed supply;
  reject / rejectAll / expire / cancelAll only credit; `withdrawRefund` / `withdrawRefundToken` pay the caller.
- Front-run and contest: checked; by design. Anyone with 10% of supply can make a token contested and front-run the
  Safe's `approve` repeatedly (the deposit comes back after each `reject`); R-CTO-3/4 say "nobody wins" (Q4). A payee can
  front-run with a heartbeat (intended).
- `expire`: checked, no issue (permissionless after the lapse, any pending application, never reverts on a refund).
- `heartbeatBySig` replay and domain: checked. EIP-712 domain `ArgusV6CreatorRegistry`/`1` with chain id and contract;
  typed data binds token, leg, current payee, deadline and a consumed nonce; OpenZeppelin's `tryRecover` refuses
  malleable signatures. See IA2-006.
- A contract payee blocking a CTO forever: checked, no issue in the desk (`approve` pushes nothing to any payee; the
  returned deposit goes to the applicant as a plain token transfer). A payee that keeps itself active blocks by design;
  see U-2 for third parties.
- The desk's holdings: checked, no issue. Launch tokens = Σ pending deposits + Σ token refunds; USDC = Σ pending fees +
  Σ USDC refunds + `routerFeesOwed`.

**IdentityClaims**
- 2-of-3 signatures: checked, no issue. Exactly `threshold` signatures, each a current signer, recovered addresses strictly
  ascending; threshold 2–7, never 1.
- Nonce, expiry, replay and cross-chain: checked, no issue. Sequential per key, written before any escrow call; expiry
  inclusive; OpenZeppelin `EIP712` rebuilds the separator on a chain-id change.
- The EIP-712 domain: checked; `{ArgusIdentityClaims, 1, chainId, verifyingContract}` and the `Claim` type as R-ID-3;
  `address[]` hashed as 32-byte words (`abi.encodePacked` pads array elements), as EIP-712 requires.
- A signer-set change mid-flight: checked, no issue (claims signed by removed signers or at the old threshold fail).
- Key migration and carry: checked, no issue. One migration per key, no cycles, ≤ 4 inherited keys; the old key cannot
  claim; carry is drawn once (a second draw of the same key returns 0). See IA2-009.
- Paid exactly to the signed recipient in the same transaction (I-10): checked, no issue (`payIdentity(key, c.recipient,
  identityOwed(key))` for each key, inside one unlock).
- Paused: checked, no issue (`claim` reverts first; the Safe's sweeps still work).

**FeeRouter**
- The 80/20 legs and `buybackBps`: checked, no issue (floor to buyback, remainder to team, ratio read at distribute).
- Withdrawn + pending (I-5): checked, no issue (`allocated` = Σ owed; `withdraw` reduces both; legs independent).
- The basket unwrap: checked; **IA2-002** (wrong factory freezes everything). With the real factory: only the unallocated
  basket balance is redeemed, a failed redeem is caught, every constituent is then split.
- Blocklisted-recipient isolation: checked, no issue (each (leg, token) withdraws alone; a failed native-dust push keeps
  its dust).
- Reentrancy: checked, no issue (`nonReentrant` on every mover; the callback runs only inside the router's own unlock).

**Basket and BasketFactory**
- Mint/redeem rounding and collateral (I-14): checked, no issue. Mint pulls `ceil`, re-checks backing against live
  balances; redeem burns first and pays `floor`; `floor(u·S) − floor(u·a) ≥ floor(u·(S − a))` keeps the backing after
  every redeem, and Σ redeems of all holders ≤ holdings.
- Fee-on-transfer, rebasing, reentrant constituents; admission: checked, no issue. Factory test transfer by balance delta
  both ways; the registry refuses `FLAG_REBASING` and FoT except the ARGUS exception (untaxed off its pool); mint's live
  backing check catches a later FoT; `nonReentrant` and burn-first.
- `MAX_CONSTITUENTS`; composition immutability: checked, no issue (factory caps at 3; constituents and amounts are code
  immutables; the registry stores the same composition hash).
- First-minter / inflation tricks: none possible (fixed quantities, no share price).
- Decimals: checked, no issue (basket 18; unit amounts < 2^96; `mulDiv` throughout).

**Zap**
- Callback authentication: checked, no issue. `unlockCallback` only from the PoolManager (which calls back only the Zap's
  own unlock); `uniswapV3SwapCallback` only from the pool of the leg in progress (transient), paying only that leg's input.
- The leg whitelist and pair check: checked, no issue (Safe whitelist; the pool's `token0/token1` must be exactly the leg's
  pair).
- Slippage; refunds: checked, no issue (per-leg `minOut`, `minTokensOut` / `minBasketOut` / `minOut`, deadline; every
  ERC-20 the zap touched is swept to the caller). Finding: **IA2-004** (the seller's dividend share leaves as a ledger
  claim).
- Approvals left after a transaction: none (the basket allowance is exactly what `mint` pulls and is cleared; pools and the
  PoolManager are paid by transfer).
- Native USDC: checked, no issue (the Zap uses only the `0x3600` ERC-20 view; it has no `receive`).
- The stray sweep (§15.24) cannot take anything a caller owns mid-transaction: **confirmed.** `buy` and `sell` share one
  transient reentrancy lock, so a second zap cannot run while a caller's funds are inside; no attacker code runs during a
  zap on the real line (the launch token and quotes have no transfer hooks; the hook is Argus's; constituent pools are
  whitelisted); the sweeps run only inside `buy`/`sell` and pay that call's own caller. Beyond the accepted stray:
  IA2-004. Pool-key trust (R12 Q7): nothing found beyond it (a hostile key can only spend the caller's own in-flight
  balances); U-1 is a liveness note.

## 5. Portal 8 regression map (rows in IA-2's scope)

Each fix was checked in the code, not only in its test.

| Row | Holds in the code? | Where |
|---|---|---|
| GOV-02 (accepted §15) | Yes: exactly `threshold` (≥ 2) distinct current signers, sorted; Safe pause | `ArgusV6IdentityClaims.sol:148-165`, `:395-405` |
| ESCROW-01 | Yes: receipts and the coverage check both carry `totalReclassifiedRaw` | `ArgusV6Escrow.sol:232-236`, `:273-275`, `:481` |
| CREATOR-01 | Yes: desk-only `ctoApply` inside the Safe's atomic `approve`; activity hard-blocks | `ArgusV6CreatorRegistry.sol:227-240`; `ArgusV6TakeoverDesk.sol:185-209` |
| HOOK-03 (payout side, AR-5) | Yes: independent legs (escrow, router), desk fee as a pull balance | `ArgusV6Escrow.sol:337-351`; `ArgusV6FeeRouter.sol:120-128`; `ArgusV6TakeoverDesk.sol:203`, `:269-275` |
| ESCROW-03 (escrow side) | Yes: donations are income; their dividend share goes to the router as surplus (the token's self-exclusion is IA-1's line, `ArgusV6Token.sol:113`) | `ArgusV6Escrow.sol:283-287`, `:493-509` |
| ESCROW-05 | Yes: accrual saturates and reclassifies the overflow, never reverts | `ArgusV6RewardAccounting.sol:81-92` |
| CREATOR-02 | Yes: activity only for current payees' self-claims, heartbeats, creator-of-record claims, current-identity claims | `ArgusV6Escrow.sol:346-348`; `ArgusV6CreatorRegistry.sol:277-314` |
| CREATOR-03 | Yes (registry side): an IDENTITY config stores no split; the Portal refuses stray fields (IA-1) | `ArgusV6CreatorRegistry.sol:384-423` |
| CREATOR-05 | Yes: sequential per-identity nonce + expiry under EIP-712 | `ArgusV6IdentityClaims.sol:184-193` |
| CREATOR-06 | Yes: the applicant applies and pays from its own wallet; reserved applicants and winners refused | `ArgusV6TakeoverDesk.sol:152-181`; `ArgusV6CreatorRegistry.sol:230` |
| CREATOR-07 | Yes: events name the payee / acting party (but `markActive` has no event: IA2-008) | `ArgusV6Escrow.sol:350`; `ArgusV6CreatorRegistry.sol:298`, `:313` |
| CREATOR-08 | Yes: every leg checked against `isReserved`, duplicates, zero bps | `ArgusV6CreatorRegistry.sol:384-406`, `:425-438` |
| CREATOR-09 | Yes: lapse is snapshotted, lapsed applications never count, `expire` permissionless | `ArgusV6TakeoverDesk.sol:188-191`, `:230-237`, `:293-300` |
| CREATOR-10 | Yes: requests expire after 7 days and are cleared by recovery of the leg and by CTO (but see IA2-001) | `ArgusV6CreatorRegistry.sol:180-211`, `:471-485` |
| CREATOR-11 | Yes: exact `bytes32` allowlist, add-only (a variant spelling is a different, unlisted id) | `ArgusV6IdentityClaims.sol:173-176`, `:434-439`; `ArgusV6CreatorRegistry.sol:440-443` |
| V2-N2 (force-sent USDC) | Yes: counted through the `0x3600` view as income; sub-unit native dust only in the router's sweep | `ArgusV6Escrow.sol:232-236`; `ArgusV6FeeRouter.sol:131-139` |
| ESCROW-02, ESCROW-06 (n/a) | Yes: no payout ≠ quote, no converter, no inventory in the escrow | `ArgusV6Escrow.sol` (whole file) |

## 6. `make ci` with the PoCs

`make ci` in `contracts-portal9/` on this branch (commit `IA-2: annotate the flash trader's casts`), `ARC_RPC_URL`
unset, default profile, measured 2026-10-04 on M's machine:

- **exit 0**: `forge build -D warnings` (no warnings), `make sizes` (every contract < 24,000 bytes), `forge test` without
  the fork suites, `check-reqs --report` (107/107 on-chain MUSTs cited).
- **479 tests in 45 suites: 479 passed, 0 failed, 0 skipped** (the full-line invariant suite included at its recorded
  32 × 100 default). The 4 IA-2 PoCs are among them and pass by design (§9.2):
  `test/ia/IA2Findings.t.sol:IA2FindingsTest` 4 passed.
- **Time: 172.6 s wall** (`/usr/bin/time -p make ci`; forge reported 169.4 s for the test step, 921 s CPU), on a warm
  build cache. A cold `forge build -D warnings` of the whole project took 161 s on the same machine.
- Fork suites (`make ci-fork`) were not run: no PoC needs Arc state, and IA-2 changed no fork test.

## 7. Questions for M

1. **IA2-003 severity and remedy.** Graded High (Major × Likely) because no accrued balance is taken; if you count each
   trade's dividend slice as holder funds, the same cell reads Critical × Likely = Critical. Either way it gates deploy
   (§9.3). Fix (transient ineligibility of PoolManager-sourced balances, IA-1's token) or accept in §15 with the bound
   `Y / (S + Y)` of each trade's slice? The behaviour is inherited from Portal 8's ledger design; the regression map has
   no row for it.
2. **IA2-004 severity.** The approved table makes it High (I-14 broken with an economic effect, in normal use), although
   the loss per sell is only the seller's pro-rata share of its own sell's dividend slice ($0.034 measured). Keep High,
   or downgrade in triage? The proposed fix (settle from the seller inside the Zap's unlock) is Zap-only.
3. **IA2-001.** Add the expected address to `approvePayoutRequest` (an ABI change to a §7 function and the Safe bundles),
   or bind a request nonce? Either way the Safe's runbook should re-read `pendingRequest` at execution.
4. **Contest blocking.** A holder of 10% of supply can block a CTO indefinitely by re-applying after each `reject`
   (refunded every time, so only gas is spent). R-CTO-4 says "nobody wins"; confirm that this is the intended
   steady state, or should the Safe be able to approve one application among several?
5. **U-2.** Should `claimCreator*` count a creator-of-record claim only from an EOA or an ERC-1271 signer path, or is
   §15.17 meant to cover third parties acting through a contract creator of record too?
6. **IA2-002.** Is the deploy checker (`CheckPortal9`) the accepted guard for the router's one-shot factory, or should
   `setBasketFactory` run the Portal's `isBasket(0)` probe (a FeeRouter-only change)?

## 8. Function table (IA_SCOPE §7.2, plus `ArgusV6RewardAccounting` from §7.3)

Copied from `IA_SCOPE.md`; Reviewed / Finding IDs / PoC test filled for every row. Interfaces (`IArgusV6Escrow`,
`IArgusV6CreatorRegistry`, `IArgusV6TakeoverDesk`, `IArgusV6IdentityClaims`, `IArgusV6FeeRouter`, `IArgusV6Baskets`) were
read in full; their NatSpec matches the implementations except where a finding above says otherwise.


#### `ArgusV6Basket` (`src/ArgusV6Basket.sol`, contract)

R-IDs naming this contract in `REQUIREMENTS.md`: R-BSK-1, R-BSK-4, R-BSK-7.

| Function | Access | Kind | R-IDs | Reviewed (Y/N) | Finding IDs | PoC test |
|---|---|---|---|---|---|---|
| `approve(address,uint256)` *(inherited)* | any holder (OpenZeppelin ERC20, inherited) | state-changing | — | Y | — | — |
| `mint(uint256,address)` | anyone (the caller pays the constituents; mints to `to`) | state-changing | R-BSK-1 | Y | — | — |
| `redeem(uint256,address)` | any holder (burns the caller's; pays `to`) | state-changing | — | Y | — | — |
| `transfer(address,uint256)` *(inherited)* | any holder (OpenZeppelin ERC20, inherited) | state-changing | — | Y | — | — |
| `transferFrom(address,address,uint256)` *(inherited)* | an approved spender (OpenZeppelin ERC20, inherited) | state-changing | — | Y | — | — |
| `MAX_SLOTS()` *(getter)* | anyone | view | — | Y | — | — |
| `allowance(address,address)` *(inherited)* | anyone | view | — | Y | — | — |
| `amountsFor(uint256,bool)` | anyone | view | — | Y | — | — |
| `balanceOf(address)` *(inherited)* | anyone | view | — | Y | — | — |
| `compositionHash()` *(getter)* | anyone | view | — | Y | — | — |
| `constituentCount()` *(getter)* | anyone | view | — | Y | — | — |
| `constituents()` | anyone | view | — | Y | — | — |
| `decimals()` *(inherited)* | anyone | view | — | Y | — | — |
| `factory()` *(getter)* | anyone | view | — | Y | — | — |
| `name()` *(inherited)* | anyone | view | — | Y | — | — |
| `symbol()` *(inherited)* | anyone | view | — | Y | — | — |
| `totalSupply()` *(inherited)* | anyone | view | — | Y | — | — |
| `unitAmounts()` | anyone | view | — | Y | — | — |

#### `ArgusV6CreatorRegistry` (`src/ArgusV6CreatorRegistry.sol`, contract)

R-IDs naming this contract in `REQUIREMENTS.md`: R-CR-1, R-CR-1b, R-CR-2, R-CR-3, R-CR-3b, R-CR-4, R-CR-5, R-CR-6, R-CR-7, R-CTO-6b.

| Function | Access | Kind | R-IDs | Reviewed (Y/N) | Finding IDs | PoC test |
|---|---|---|---|---|---|---|
| `approvePayoutRequest(address,uint8)` | Safe | state-changing | — | Y | IA2-001 | test/ia/IA2Findings.t.sol::test_IA2_001_approvePayoutRequestAppliesASwappedAddress |
| `bind(address,(uint8,address,(address,uint16)[],bytes32,uint256),address)` | Portal (in the launch tx) | state-changing | R-CR-1, R-CR-1b, R-ID-8 | Y | — | — |
| `cancelPayoutRequest(address,uint8)` | the leg's current payout wallet | state-changing | — | Y | IA2-001 | test/ia/IA2Findings.t.sol::test_IA2_001_approvePayoutRequestAppliesASwappedAddress |
| `ctoApply(address,address)` | TakeoverDesk (in `approve`) | state-changing | R-CR-4 | Y | — | — |
| `heartbeat(address,uint8)` | a current payee of the launch | state-changing | — | Y | — | — |
| `heartbeatBySig(address,uint8,uint256,bytes)` | anyone carrying a payee's EIP-712 signature | state-changing | — | Y | IA2-006 | none (Info) |
| `markActive(address)` | the launch's own escrow | state-changing | R-CR-7 | Y | IA2-008 | none (Info) |
| `markIdentityActive(address,bytes32)` | IdentityClaims | state-changing | R-ESC-5 | Y | — | — |
| `migrateIdentity(address,bytes32,uint256)` | IdentityClaims (Safe `migrateIdentity`) | state-changing | R-CR-7, R-ID-8 | Y | — | — |
| `reassignIdentity(address,(uint8,address,(address,uint16)[],bytes32,uint256))` | IdentityClaims (Safe `reassign`) | state-changing | R-CR-1b, R-CR-5, R-ID-7 | Y | — | — |
| `recoverClosedLeg(address,uint256,uint8,address)` | Safe | state-changing | R-CR-3, R-ESC-5 | Y | — | — |
| `recoverLeg(address,uint8,address)` | Safe | state-changing | R-CR-3 | Y | — | — |
| `requestPayoutChange(address,uint8,address)` | the leg's current payout wallet | state-changing | R-CR-3b | Y | IA2-001 | test/ia/IA2Findings.t.sol::test_IA2_001_approvePayoutRequestAppliesASwappedAddress |
| `wire(address,address,address)` | deployer, one-shot | state-changing | — | Y | — | — |
| `DOMAIN_SEPARATOR()` | anyone | view | — | Y | — | — |
| `HEARTBEAT_TYPEHASH()` *(getter)* | anyone | view | R-CR-7 | Y | — | — |
| `MAX_SPLIT_LEGS()` *(getter)* | anyone | view | — | Y | — | — |
| `MIN_SPLIT_LEGS()` *(getter)* | anyone | view | R-CR-1 | Y | — | — |
| `REQUEST_TTL()` *(getter)* | anyone | view | R-CR-3b | Y | — | — |
| `configOf(address)` | anyone | view | R-CR-6 | Y | — | — |
| `creatorOfRecord(address)` | anyone | view | — | Y | — | — |
| `deployer()` *(getter)* | anyone | view | R-POR-11 | Y | — | — |
| `eip712Domain()` *(inherited)* | anyone | view | — | Y | — | — |
| `escrowOf(address)` | anyone | view | — | Y | — | — |
| `identityClaims()` *(getter)* | anyone | view | — | Y | — | — |
| `identityKeyOf(address)` | anyone | view | R-ID-1 | Y | — | — |
| `lastActive(address)` | anyone | view | — | Y | — | — |
| `nonces(address)` *(inherited)* | anyone | view | — | Y | — | — |
| `payeesOf(address)` | anyone | view | — | Y | — | — |
| `pendingRequest(address,uint8)` | anyone | view | R-CR-3b | Y | — | — |
| `portal()` *(getter)* | anyone | view | R-POR-11 | Y | — | — |
| `safe()` *(inherited)* | anyone | view | — | Y | — | — |
| `takeoverDesk()` *(getter)* | anyone | view | — | Y | — | — |

#### `ArgusV6Escrow` (`src/ArgusV6Escrow.sol`, contract)

R-IDs naming this contract in `REQUIREMENTS.md`: R-ESC-1, R-ESC-2, R-ESC-3, R-ESC-4, R-ESC-5, R-ESC-6, R-ESC-7, R-ESC-8, R-ESC-9, R-CR-7, R-ID-9.

| Function | Access | Kind | R-IDs | Reviewed (Y/N) | Finding IDs | PoC test |
|---|---|---|---|---|---|---|
| `bind((address,address,address,address,address,address,uint16,uint16[5],uint256))` | Portal, once (in the launch tx) | state-changing | — | Y | — | — |
| `claimCreator()` | anyone (pays the WALLET payee of record, never the caller) | state-changing | R-CR-7, R-ESC-4 | Y | IA2-005, IA2-007 | none (Info) |
| `claimCreator(uint256)` | anyone (pays the WALLET payee of record, never the caller) | state-changing | — | Y | IA2-005, IA2-007 | none (Info) |
| `claimCreatorLeg(uint256,uint256)` | anyone (pays leg `i`'s payee; the caller is recorded only to decide activity: payee or creator of record) | state-changing | — | Y | IA2-005, IA2-007 | none (Info) |
| `claimDividends()` | any holder (pays the caller) | state-changing | R-ESC-3, R-ESC-6 | Y | IA2-003 | test/ia/IA2Findings.t.sol::test_IA2_003_flashHeldTokensCaptureTheTradesOwnDividendSlice |
| `claimDividendsFor(address)` | anyone (pays `holder`) | state-changing | — | Y | IA2-004 | test/ia/IA2Findings.t.sol::test_IA2_004_zapSellBooksTheSellersDividendShareToTheZap |
| `drawBudget(uint256,uint8)` | the bound LaneExecutor | state-changing | R-ESC-7 | Y | — | — |
| `emergencySweepIdentity(bytes32,address)` | IdentityClaims (Safe power) | state-changing | R-ESC-5, R-ID-9 | Y | — | — |
| `payIdentity(bytes32,address,uint256)` | IdentityClaims | state-changing | R-ESC-2, R-ESC-4, R-ESC-5, R-ID-4, R-ID-9 | Y | — | — |
| `pushTreasury()` | anyone (pays the snapshotted treasury) | state-changing | R-ESC-9 | Y | — | — |
| `recoverClosedLeg(uint256,uint256,address)` | CreatorRegistry (Safe `recoverClosedLeg`) | state-changing | R-CR-3, R-ESC-5 | Y | — | — |
| `refundBudget(uint8,uint256)` | the bound LaneExecutor | state-changing | — | Y | — | — |
| `settleCreator()` | CreatorRegistry | state-changing | R-CR-4, R-CR-5, R-ESC-5 | Y | IA2-005 | none (Info) |
| `settleIdentityChange(bool)` | CreatorRegistry | state-changing | — | Y | — | — |
| `unlockCallback(bytes)` | PoolManager (inside an unlock) | state-changing | R-ESC-2 | Y | — | — |
| `alloc()` | anyone | view | R-ESC-1 | Y | — | — |
| `claims6909()` | anyone | view | — | Y | — | — |
| `creatorAccrued()` | anyone | view | — | Y | — | — |
| `creatorDrawn()` *(getter)* | anyone | view | — | Y | — | — |
| `creatorRegistry()` *(getter)* | anyone | view | — | Y | — | — |
| `currentCarryIn()` *(getter)* | anyone | view | — | Y | — | — |
| `currentEpoch()` *(getter)* | anyone | view | — | Y | — | — |
| `currentEpochStart()` *(getter)* | anyone | view | — | Y | — | — |
| `dividendShareBps()` | anyone | view | R-HOOK-6 | Y | — | — |
| `dividendSpent()` | anyone | view | R-ESC-1 | Y | — | — |
| `dividendSurplusOwed()` | anyone | view | R-ESC-9, R-HOOK-6 | Y | — | — |
| `dividendSurplusPaid()` *(getter)* | anyone | view | R-ESC-9 | Y | — | — |
| `dividendsPaid()` *(getter)* | anyone | view | — | Y | — | — |
| `drawn(uint8)` *(getter)* | anyone | view | R-ESC-7 | Y | — | — |
| `epochInfo(uint256)` | anyone | view | — | Y | — | — |
| `identityCarry(bytes32)` *(getter)* | anyone | view | R-ESC-5 | Y | — | — |
| `identityCarryTotal()` *(getter)* | anyone | view | — | Y | — | — |
| `identityClaims()` *(getter)* | anyone | view | — | Y | — | — |
| `identityOwed(bytes32)` | anyone | view | R-ESC-4, R-ESC-5, R-ID-4 | Y | — | — |
| `laneAccrued(uint8)` | anyone | view | — | Y | — | — |
| `laneBudget(uint8)` | anyone | view | R-ESC-7 | Y | — | — |
| `laneExecutor()` *(getter)* | anyone | view | — | Y | — | — |
| `legDrawn(uint256,uint256)` *(getter)* | anyone | view | — | Y | — | — |
| `legOwed(uint256,uint256)` | anyone | view | R-ESC-4, R-ESC-5 | Y | — | — |
| `minCrankRaw()` *(getter)* | anyone | view | — | Y | — | — |
| `owedTreasury()` | anyone | view | — | Y | — | — |
| `poolForfeitOwed()` | anyone | view | R-ESC-3, R-TOK-5 | Y | — | — |
| `poolForfeitPaid()` *(getter)* | anyone | view | — | Y | — | — |
| `poolManager()` *(getter)* | anyone | view | — | Y | — | — |
| `portal()` *(getter)* | anyone | view | — | Y | — | — |
| `quote()` *(getter)* | anyone | view | — | Y | — | — |
| `quoteId()` | anyone | view | — | Y | — | — |
| `receipts()` | anyone | view | R-ESC-1 | Y | — | — |
| `remainder()` | anyone | view | — | Y | — | — |
| `router()` *(getter)* | anyone | view | — | Y | — | — |
| `sharesHash()` | anyone | view | — | Y | — | — |
| `token()` *(getter)* | anyone | view | — | Y | — | — |
| `treasuryBps()` *(getter)* | anyone | view | — | Y | — | — |
| `treasuryPaid()` *(getter)* | anyone | view | R-ESC-1 | Y | — | — |

#### `ArgusV6FeeRouter` (`src/ArgusV6FeeRouter.sol`, contract)

R-IDs naming this contract in `REQUIREMENTS.md`: R-FR-1, R-FR-2, R-FR-3, R-FR-4, R-BSK-6.

| Function | Access | Kind | R-IDs | Reviewed (Y/N) | Finding IDs | PoC test |
|---|---|---|---|---|---|---|
| `distribute(address)` | anyone (splits the router's unallocated balance) | state-changing | R-FR-1 *(in body)* | Y | IA2-002, IA2-008 | test/ia/IA2Findings.t.sol::test_IA2_002_unansweringBasketFactoryFreezesEveryDistribute |
| `redeem(address)` | anyone (turns the router's own 6909 claims into tokens) | state-changing | R-FR-2 | Y | — | — |
| `setBasketFactory(address)` | Safe | state-changing | — | Y | IA2-002 | test/ia/IA2Findings.t.sol::test_IA2_002_unansweringBasketFactoryFreezesEveryDistribute |
| `setBuybackBps(uint16)` | Safe | state-changing | — | Y | — | — |
| `setWallets(address,address)` | Safe | state-changing | R-FR-3 | Y | — | — |
| `sweepNativeDust()` | anyone (pays the two router wallets) | state-changing | R-FR-1 | Y | — | — |
| `unlockCallback(bytes)` | PoolManager (inside an unlock) | state-changing | — | Y | — | — |
| `withdraw(uint8,address)` | anyone (pays the leg's wallet) | state-changing | — | Y | IA2-008 | none (Info) |
| `MAX_BUYBACK_BPS()` *(getter)* | anyone | view | R-FR-3 | Y | — | — |
| `NATIVE()` *(getter)* | anyone | view | R-FR-1 | Y | — | — |
| `NATIVE_DUST_GAS()` *(getter)* | anyone | view | — | Y | — | — |
| `NATIVE_DUST_UNIT()` *(getter)* | anyone | view | R-FR-1 | Y | — | — |
| `allocated(address)` *(getter)* | anyone | view | — | Y | — | — |
| `basketFactory()` *(getter)* | anyone | view | — | Y | — | — |
| `buybackBps()` *(getter)* | anyone | view | — | Y | — | — |
| `buybackWallet()` *(getter)* | anyone | view | — | Y | — | — |
| `pending(uint8,address)` | anyone | view | R-FR-4 | Y | — | — |
| `poolManager()` *(getter)* | anyone | view | — | Y | — | — |
| `safe()` *(inherited)* | anyone | view | — | Y | — | — |
| `teamWallet()` *(getter)* | anyone | view | — | Y | — | — |

#### `ArgusV6IdentityClaims` (`src/ArgusV6IdentityClaims.sol`, contract)

R-IDs naming this contract in `REQUIREMENTS.md`: R-ID-1, R-ID-2, R-ID-3, R-ID-4, R-ID-5, R-ID-6, R-ID-7, R-ID-8, R-ID-9, R-ID-10.

| Function | Access | Kind | R-IDs | Reviewed (Y/N) | Finding IDs | PoC test |
|---|---|---|---|---|---|---|
| `addProvider(bytes32)` | Safe | state-changing | R-ID-1 | Y | — | — |
| `claim((bytes32,uint256,address,address[],uint256,uint256),bytes[])` | anyone carrying `threshold` signer signatures (pays the signed recipient) | state-changing | R-ID-3, R-ID-4 | Y | — | — |
| `emergencySweep(address,address)` | Safe | state-changing | — | Y | — | — |
| `emergencySweepIdentity(address,bytes32,address)` | Safe | state-changing | R-ID-9 | Y | — | — |
| `migrateIdentity(bytes32,uint256,bytes32,uint256)` | Safe | state-changing | — | Y | IA2-009 | none (Info) |
| `migrateTokens(bytes32,address[])` | Safe | state-changing | R-ID-8 | Y | — | — |
| `reassign(address,(uint8,address,(address,uint16)[],bytes32,uint256))` | Safe | state-changing | R-ID-7, R-ID-8, R-ID-9 | Y | — | — |
| `setPaused(bool)` | Safe | state-changing | R-ID-3 | Y | — | — |
| `setSignerSet(address[],uint8)` | Safe | state-changing | R-ID-1, R-ID-3 | Y | — | — |
| `unlockCallback(bytes)` | PoolManager (inside an unlock) | state-changing | R-ESC-2 | Y | — | — |
| `wire(address,address)` | deployer, one-shot | state-changing | — | Y | — | — |
| `CLAIM_TYPEHASH()` *(getter)* | anyone | view | R-ID-3 | Y | — | — |
| `DOMAIN_SEPARATOR()` | anyone | view | — | Y | — | — |
| `MAX_CARRIED_FROM()` *(getter)* | anyone | view | R-ID-8 | Y | — | — |
| `MAX_SIGNERS()` *(getter)* | anyone | view | — | Y | — | — |
| `MAX_TOKENS_PER_CLAIM()` *(getter)* | anyone | view | R-ID-4 | Y | — | — |
| `MIN_THRESHOLD()` *(getter)* | anyone | view | R-ID-3 | Y | — | — |
| `carriedFrom(bytes32)` | anyone | view | R-ID-8 | Y | — | — |
| `carryKeysOf(address)` | anyone | view | — | Y | — | — |
| `carryTokensOf(bytes32)` | anyone | view | — | Y | — | — |
| `claimDigest((bytes32,uint256,address,address[],uint256,uint256))` | anyone | view | R-ID-3 | Y | — | — |
| `claimedFrom(address)` *(getter)* | anyone | view | R-ID-4, R-ID-7 | Y | — | — |
| `deployer()` *(getter)* | anyone | view | — | Y | — | — |
| `eip712Domain()` *(inherited)* | anyone | view | — | Y | — | — |
| `identityKey(bytes32,uint256)` | anyone | view | R-ID-1 | Y | — | — |
| `isProvider(bytes32)` *(getter)* | anyone | view | R-ID-1 | Y | — | — |
| `isSigner(address)` *(getter)* | anyone | view | R-ID-3 | Y | — | — |
| `migratedTo(bytes32)` *(getter)* | anyone | view | R-ID-8 | Y | — | — |
| `nonceOf(bytes32)` *(getter)* | anyone | view | R-ID-3 | Y | — | — |
| `owedTo(bytes32,address)` | anyone | view | — | Y | — | — |
| `paused()` *(getter)* | anyone | view | R-ID-3 | Y | — | — |
| `poolManager()` *(getter)* | anyone | view | R-ESC-2 | Y | — | — |
| `portal()` *(getter)* | anyone | view | R-POR-11 | Y | — | — |
| `registry()` *(getter)* | anyone | view | — | Y | — | — |
| `safe()` *(inherited)* | anyone | view | — | Y | — | — |
| `signers()` | anyone | view | — | Y | — | — |
| `threshold()` *(getter)* | anyone | view | R-ID-3 | Y | — | — |

#### `ArgusV6TakeoverDesk` (`src/ArgusV6TakeoverDesk.sol`, contract)

R-IDs naming this contract in `REQUIREMENTS.md`: R-CTO-1, R-CTO-2, R-CTO-3, R-CTO-4, R-CTO-5, R-CTO-6, R-CTO-6b.

| Function | Access | Kind | R-IDs | Reviewed (Y/N) | Finding IDs | PoC test |
|---|---|---|---|---|---|---|
| `applyForTakeover(address,uint256,string)` | anyone (pays the deposit and fee) | state-changing | R-CTO-3 | Y | — | — |
| `approve(address,uint256)` | Safe | state-changing | R-CTO-4, R-CTO-5; R-CR-4 *(in body)* | Y | — | — |
| `cancelAll(address)` | CreatorRegistry | state-changing | — | Y | — | — |
| `expire(uint256)` | anyone (after the lapse) | state-changing | R-CTO-5 | Y | — | — |
| `reject(address,uint256)` | Safe | state-changing | — | Y | — | — |
| `rejectAll(address)` | Safe | state-changing | — | Y | — | — |
| `setBurnBps(uint16)` | Safe | state-changing | — | Y | — | — |
| `setFee(uint256)` | Safe | state-changing | — | Y | — | — |
| `setHoldBps(uint16)` | Safe | state-changing | R-CTO-2 | Y | — | — |
| `setInactivityWindow(uint64)` | Safe | state-changing | — | Y | — | — |
| `setLapse(uint64)` | Safe | state-changing | — | Y | — | — |
| `setMinAge(uint64)` | Safe | state-changing | — | Y | — | — |
| `wire(address)` | deployer, one-shot | state-changing | — | Y | — | — |
| `withdrawRefund()` | the refund's owner (pulls to the caller) | state-changing | — | Y | — | — |
| `withdrawRefundToken(address)` | the refund's owner (pulls the caller's balance in one asset) | state-changing | — | Y | — | — |
| `withdrawRouterFees()` | anyone (pays the FeeRouter) | state-changing | R-CTO-4 | Y | — | — |
| `LAPSE_OVER_MIN_AGE()` *(getter)* | anyone | view | — | Y | — | — |
| `MAX_FEE()` *(getter)* | anyone | view | — | Y | — | — |
| `MAX_HOLD_BPS()` *(getter)* | anyone | view | — | Y | — | — |
| `MAX_INACTIVITY_WINDOW()` *(getter)* | anyone | view | — | Y | — | — |
| `MAX_LAPSE()` *(getter)* | anyone | view | — | Y | — | — |
| `MAX_MIN_AGE()` *(getter)* | anyone | view | — | Y | — | — |
| `MAX_PENDING_PER_TOKEN()` *(getter)* | anyone | view | R-CR-3, R-CR-5, R-CTO-2, R-CTO-5 | Y | — | — |
| `MIN_HOLD_BPS()` *(getter)* | anyone | view | — | Y | — | — |
| `MIN_INACTIVITY_WINDOW()` *(getter)* | anyone | view | R-CTO-2, R-CTO-4 | Y | — | — |
| `applicationOf(uint256)` | anyone | view | — | Y | — | — |
| `deployer()` *(getter)* | anyone | view | R-POR-11 | Y | — | — |
| `isContested(address)` | anyone | view | R-CTO-3 | Y | — | — |
| `nextAppId()` *(getter)* | anyone | view | — | Y | — | — |
| `openCount(address)` | anyone | view | R-CTO-4 | Y | — | — |
| `params()` | anyone | view | R-CTO-2 | Y | — | — |
| `pendingOf(address)` | anyone | view | — | Y | — | — |
| `portal()` *(getter)* | anyone | view | — | Y | — | — |
| `refundAssetsOf(address)` | anyone | view | — | Y | — | — |
| `refundOf(address,address)` *(getter)* | anyone | view | R-CTO-5 | Y | — | — |
| `registry()` *(getter)* | anyone | view | R-POR-11 | Y | — | — |
| `router()` *(getter)* | anyone | view | — | Y | — | — |
| `routerFeesOwed()` *(getter)* | anyone | view | R-CTO-4 | Y | — | — |
| `safe()` *(inherited)* | anyone | view | — | Y | — | — |
| `usdc()` *(getter)* | anyone | view | — | Y | — | — |

#### `ArgusV6Zap` (`src/ArgusV6Zap.sol`, contract)

R-IDs naming this contract in `REQUIREMENTS.md`: R-BSK-5.

| Function | Access | Kind | R-IDs | Reviewed (Y/N) | Finding IDs | PoC test |
|---|---|---|---|---|---|---|
| `buy(((address,address,uint24,int24,address),address,uint256,uint256,(address,uint256,uint256)[],uint256,address,uint256))` | anyone | state-changing | — | Y | — | — |
| `sell(((address,address,uint24,int24,address),uint256,uint256,address,(address,uint256,uint256)[],uint256,address,uint256))` | anyone | state-changing | — | Y | IA2-004 | test/ia/IA2Findings.t.sol::test_IA2_004_zapSellBooksTheSellersDividendShareToTheZap |
| `setPoolWhitelisted(address,bool)` | Safe | state-changing | — | Y | — | — |
| `uniswapV3SwapCallback(int256,int256,bytes)` | the pool being swapped (inside the Zap's own swap) | state-changing | — | Y | — | — |
| `unlockCallback(bytes)` | PoolManager (inside an unlock) | state-changing | — | Y | — | — |
| `USDC()` *(getter)* | anyone | view | R-BSK-5 | Y | — | — |
| `basketFactory()` *(getter)* | anyone | view | — | Y | — | — |
| `isWhitelisted(address)` *(getter)* | anyone | view | — | Y | — | — |
| `poolManager()` *(getter)* | anyone | view | — | Y | — | — |
| `safe()` *(inherited)* | anyone | view | — | Y | — | — |

#### `ArgusV6BasketFactory` (`src/factories/ArgusV6BasketFactory.sol`, contract)

R-IDs naming this contract in `REQUIREMENTS.md`: R-BSK-2.

| Function | Access | Kind | R-IDs | Reviewed (Y/N) | Finding IDs | PoC test |
|---|---|---|---|---|---|---|
| `create(address[],uint256[],string,string)` | Safe | state-changing | — | Y | — | — |
| `MAX_CONSTITUENTS()` *(getter)* | anyone | view | R-BSK-1 | Y | — | — |
| `MIN_CONSTITUENTS()` *(getter)* | anyone | view | — | Y | — | — |
| `basketAt(uint256)` | anyone | view | — | Y | — | — |
| `basketCount()` | anyone | view | — | Y | — | — |
| `isBasket(address)` *(getter)* | anyone | view | — | Y | — | — |
| `quoteRegistry()` *(getter)* | anyone | view | — | Y | — | — |
| `safe()` *(inherited)* | anyone | view | — | Y | — | — |


#### `ArgusV6RewardAccounting` (`src/libraries/ArgusV6RewardAccounting.sol`, library; IA-2 by M's ownership change; IA_SCOPE §7.3 rows)

No external surface (internal library, inlined into its callers).
R-IDs naming this contract in `REQUIREMENTS.md`: none by name (see the contracts that use it).

No external surface (internal library, inlined into its callers). Its functions, for the review:

| Function | Visibility | Reviewed (Y/N) | Finding IDs | PoC test |
|---|---|---|---|---|
| `checkpoint(State storage self, address holder, uint256 eligibleBalance)` | internal, state-changing | Y | IA2-003 | test/ia/IA2Findings.t.sol::test_IA2_003_flashHeldTokensCaptureTheTradesOwnDividendSlice |
| `retireActiveCarry(State storage self)` | internal, state-changing | Y | — | — |
| `setEligibleSupply(State storage self, uint256 newSupply)` | internal, state-changing | Y | — | — |
| `accrue(State storage self, uint256 quoteAmount)` | internal, state-changing | Y | IA2-003 | test/ia/IA2Findings.t.sol::test_IA2_003_flashHeldTokensCaptureTheTradesOwnDividendSlice |
| `consume(State storage self, address holder, uint256 eligibleBalance)` | internal, state-changing | Y | — | — |
| `pending(State storage self, address holder, uint256 eligibleBalance)` | internal, view | Y | IA2-003 | test/ia/IA2Findings.t.sol::test_IA2_003_flashHeldTokensCaptureTheTradesOwnDividendSlice |
| `_satAdd(uint256 a, uint256 b)` | private, view | Y | — | — |
| `rawLiability(State storage self)` | internal, view | Y | — | — |

