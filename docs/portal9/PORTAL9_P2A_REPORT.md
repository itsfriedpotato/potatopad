# Portal 9: Phase 2a report (CreatorRegistry)

- **Date:** 2026-10-02
- **Spec:** `docs/portal9/ARGUS_PORTAL9_PRD_FINAL_v2.11_2026-10-02.md` (v2.11, SHA-256 `2f125bae…2a3a3aa`), read in full.
- **Run:** R5 of the build plan, Phase 2 part 1.
- **Branch:** `portal9/p2a-creator-registry`, created from `1511edba` (the P1b fixes commit). One local commit. Nothing pushed.
- **Folder:** `~/Desktop/Agent Mac/argus-portal9-w2` (its own worktree). The P1c hook window (`argus-portal9`) was not touched.
- **Preflight:** branch and HEAD `1511edba` confirmed; `git status` clean.
- **Hard rules:** no deploys, no broadcasts, no keys. No RPC was used for this phase. The existing P1b fork tests ran inside `make ci`.

## 1. Summary

- **Built:** `ArgusV6CreatorRegistry` (§6.9), covering R-CR-1, 1b, 2, 3 (with the v2.11 closed-epoch companion), 3b, 4, 5, 6 and 7.
  - **`heartbeatBySig` (CTO-C, SHOULD) ships** (§4).
  - Runtime **13,277 bytes**, initcode 14,360. The margin to the 24,000-byte gate is 10,723.
- **Integration:** the registry is wired to the **real** P1b token and escrow, on a real v4-core PoolManager. The TakeoverDesk (R6), IdentityClaims (P3) and the Portal (P1d) are mocks under `test/p2a/`.
- **`make ci` is green:**
  - `forge build -D warnings` and the size gate;
  - **181 tests**: 145 from P1b, and **36 new** (26 unit, 7 escrow integration, 3 invariant);
  - `check-reqs`.
- **Coverage:** 45 of 107 on-chain MUSTs, up from 38. The 7 newly cited are R-CR-1, R-CR-2, R-CR-3, R-CR-3b, R-CR-4, R-CR-5 and R-CR-6. R-CR-1b and R-CR-7 were cited before for the escrow side only; they are now cited for the registry side too.
- **Mutation:** 6 registry mutants, **all killed**. The source was restored from a scratch copy after each one and checked `cmp`-identical (§3.4).
- **Spec questions:** 11 (§8). None blocks R6 (TakeoverDesk).
- **Deviations from the spec:** none (§9).

## 2. What was built (`src/ArgusV6CreatorRegistry.sol`)

| R-ID | How |
|---|---|
| R-CR-1 | `bind(token, config, launcher)`: Portal-only, once per token (`AlreadyBound`).<br>• **WALLET:** a non-zero, non-reserved address.<br>• **SPLIT:** 2–10 legs, every bps > 0, sum = 10,000, no duplicates, no zero or reserved leg.<br>• **IDENTITY:** `identityClaims.isProvider(provider)` and `subject ≠ 0`.<br>Reserved means `portal.isReserved(token, addr)` (R-POR-8). Contract payees are accepted with no code check. Only the mode's own fields are stored. The token's escrow is read from `token.escrow()` at bind (§5 step 7 runs before step 9) and stored. Bind sets `lastActive = now` and `creatorOfRecord = launcher`. |
| R-CR-1b | The creator of record is set at bind (the launcher, or the signer on `launchWithPermit`, which is the Portal's to pass).<br>• It follows `recoverLeg` and `approvePayoutRequest` when the replaced address equals it.<br>• It becomes the winner on `ctoApply`.<br>• It becomes `address(0)` on `reassignIdentity`.<br>• `migrateIdentity` and `recoverClosedLeg` leave it unchanged.<br>`CreatorOfRecordChanged(token, old, new)` is emitted on every change, including the initial set from 0. There is no Safe setter. |
| R-CR-2 | No creator-callable function changes the payout by itself. A request changes nothing until the Safe approves it. `setPayoutSplit`, `proposePayout`, `acceptPayout`, `surrender`, `setCreatorOfRecord` and `setPayout` do not exist; a test calls each selector and checks that it fails. |
| R-CR-3 | `recoverLeg(token, legIndex, newAddress)`: Safe-only, instant.<br>• Changes one address; every other leg and every bps is untouched.<br>• Refuses IDENTITY (`WrongPayoutMode`), a bad leg, a zero, reserved or duplicate address.<br>• Sets `lastActive = now` (CTO-B); the creator of record follows; the leg's pending request is cleared (`PayoutChangeCleared`); `takeoverDesk.cancelAll(token)` is called.<br>• Emits `PayoutRecovered`.<br>• **No escrow call and no new epoch:** the escrow reads the current legs live, so the leg's undrawn follows it (R-ESC-5). |
| R-CR-3 (v2.11) | `recoverClosedLeg(token, epoch, legIndex, newAddress)`: Safe-only, instant.<br>• Same address rules (non-zero, not reserved).<br>• Reads the old address from the escrow's `legOwed`, then calls the P1b `escrow.recoverClosedLeg`. The escrow refuses an open epoch (`EpochNotClosed`), an IDENTITY epoch, a bad leg and a bad epoch.<br>• Emits `ClosedPayoutRecovered(token, epoch, legIndex, old, new)`.<br>• Changes **no** current config, `lastActive` or creator of record, and cancels nothing. |
| R-CR-3b | **`requestPayoutChange`:** only `msg.sender ==` the leg's current address (a contract payee calls it the same way). The new address must be non-zero, not reserved and not already a leg. One pending request per leg (`RequestPending`) until it expires; it expires `REQUEST_TTL = 7 days` after it is made. Not on IDENTITY.<br>**`cancelPayoutRequest`:** by the leg's current address.<br>**`approvePayoutRequest`:** Safe-only. Refuses an expired request; re-checks the address against the config as it is now; then moves the leg exactly like `recoverLeg`.<br>**Cleared** by a recovery of that leg, by a CTO (all legs) and by a reassign (identity launches have no requests).<br>**Events:** `PayoutChangeRequested`, `PayoutChangeCancelled`, `PayoutChangeApproved`, `PayoutChangeCleared`. |
| R-CR-4 | `ctoApply(token, newPayout)`: TakeoverDesk only.<br>1. `escrow.settleCreator()` runs **first**, so the escrow snapshots the old config.<br>2. Every pending request is cleared.<br>3. The config becomes `WALLET(newPayout)` (non-zero, not reserved).<br>4. The creator of record becomes `newPayout`, and `lastActive = now`.<br>It emits `CtoApplied(token, oldPayeesHash, newPayout)`, where `oldPayeesHash = keccak256(abi.encode(payeesOf, identityKeyOf))` is taken before the change. |
| R-CR-5 | IdentityClaims only, IDENTITY launches only.<br>• **`reassignIdentity(token, target)`:** `settleIdentityChange(false)` first, so the undrawn stays reserved for the old key. The target is validated like a bind (wallet, split or identity). The creator of record is cleared, `lastActive = now`, `cancelAll`. Emits `PayoutReassigned`.<br>• **`migrateIdentity(token, newProvider, newSubject)`:** `settleIdentityChange(true)` first, so the undrawn and the old key's carry on this launch follow the new key. The new provider must be allowlisted and the subject non-zero. `cancelAll`. Emits `PayoutMigrated`. |
| R-CR-6 | Views:<br>• `configOf` and `payeesOf`, both derived live (`payeesOf` is empty for IDENTITY and for unbound tokens);<br>• `creatorOfRecord`, `lastActive` (uint64, seconds), `identityKeyOf`;<br>• plus `escrowOf`, `pendingRequest`, `nonces`, `DOMAIN_SEPARATOR`.<br>Events name the acting party: `PayeeActive` names the payee, never a `heartbeatBySig` relayer, and request events name the requester. |
| R-CR-7 | `lastActive` moves **only** on:<br>• bind;<br>• `markActive(token)`, accepted only from the token's own stored escrow. The escrow decides what counts: a current payee's self-claim, or a creator-of-record claim. A keeper or a closed-epoch payee never counts;<br>• `heartbeat(token, leg)` by the leg's current payee;<br>• `heartbeatBySig`;<br>• `markIdentityActive(token, key)`, IdentityClaims only. It counts only while `key` is the token's **current** payout identity, and is otherwise a no-op, so a multi-token claim never reverts;<br>• recovery, approved change, CTO and reassign.<br>**SPLIT:** any one leg counts (CTO-A). |

**Wiring (§10 step 2).**
- `wire(portal, takeoverDesk, identityClaims)` is deployer-only, works once, refuses zero addresses and emits `Wired`. The constructor takes only the Safe.
- Before `wire`, nobody is the Portal, so `bind` is refused.

**Mocks (`test/p2a/mocks/P2aMocks.sol`):**
- `MockDeskP2a`: `approve` → `ctoApply`, and a counting `cancelAll`.
- `MockIdentityP2a`: the allowlist, the reassign / migrate hops, and `claim` = `payIdentity` + `markIdentityActive`.
- `MockSafeLike`: a contract payee that calls but cannot sign.
- `MockERC1271Signer`: a contract payee that signs but never calls.
- **The Portal stand-in** is the test contract itself: it plays the escrow's and the registry's Portal, and answers `isReserved` from a fixed set plus the launch's token, escrow and hook.

## 3. Tests

### 3.1 Unit tests: `test/p2a/ArgusV6CreatorRegistry.t.sol` (26)

- **Wiring:** `test_wireOneShotDeployerOnly`: deployer-only, zero refused, bind before wire refused, the event, once.
- **R-CR-1 / R-CR-6:**
  - `test_R_CR_1_bindWallet_R_CR_6_views`: both events, every view, unbound reads.
  - `test_R_CR_1_bindSplit2And10Legs`: 2 and 10 legs; the escrow's live leg table equals `payeesOf`; any bps (1 / 9,999).
  - `test_R_CR_1_bindIdentity`: key, empty payee set, creator of record, mode-only storage.
  - `test_R_CR_1_bindRefusals`, all 19:
    - not Portal; zero launcher; zero wallet;
    - reserved wallet, both the router and the launch's own escrow;
    - 0, 1 and 11 legs;
    - zero bps; sums of 10,001 and 9,999;
    - duplicate, reserved and zero legs;
    - unlisted provider; zero subject;
    - an escrow-less token; a second bind.
  - `test_R_CR_1_contractPayees`: a Safe-like caller and an ERC-1271 signer, in WALLET and SPLIT. The Safe-like contract's claim and heartbeat both count.
- **R-CR-2:** `test_R_CR_2_noCreatorCallablePayoutChange`: 6 absent selectors; the launcher, the Safe and another leg cannot request a change; a request alone changes nothing.
- **R-CR-3:**
  - `test_R_CR_3_recoverLeg`: every refusal, both events in order, untouched legs and bps, `lastActive`, `cancelAll`, the cleared request, no new epoch.
  - `test_R_CR_3_recoverLegWalletAndIdentityRefused`
  - `test_R_CR_1b_followsRecoveryOfItsOwnAddress`: no creator-of-record event when another leg is recovered.
  - `test_R_CR_3_recoverClosedLeg`: refusals (not the Safe, zero, reserved, bad leg, bad epoch, open epoch); the event; the escrow's leg updated; **no** `lastActive`, cancel, config or creator-of-record change.
  - `test_R_CR_3_recoverClosedLegRefusesIdentityEpoch`
- **R-CR-3b:**
  - `test_R_CR_3b_requestCancelApprove`: every refusal and event; the approval moves the leg; the old address loses the leg.
  - `test_R_CR_3b_expiryAfter7Days`: the boundary second; an expired request is refused and then replaceable.
  - `test_R_CR_3b_approveRechecksDuplicate`
  - `test_R_CR_3b_contractPayeeRequestsAndCoRFollows`
  - `test_R_CR_3b_notOnIdentity`
- **R-CR-4:**
  - `test_R_CR_4_ctoApply`: not the desk; a reserved winner; both pending requests cleared; the creator-of-record and `CtoApplied` events with the exact hash; the closed epoch's snapshot; `cancelAll` not called.
  - `test_R_CR_4_ctoFromIdentity`: the old identity's undrawn goes to `identityCarry[key]`.
- **R-CR-5:**
  - `test_R_CR_5_reassignToWalletSplitIdentity`: all three targets; auth; events; creator of record cleared; `lastActive`; `cancelAll`; carry reserved; target validation; non-identity refused.
  - `test_R_CR_5_migrate`: auth; provider and subject checks; the event; the undrawn follows the new key; creator of record and `lastActive` unchanged; `cancelAll`.
- **R-CR-7:**
  - `test_R_CR_7_heartbeat`: a keeper, the launcher and the Safe refused; the wrong leg; a bad leg; IDENTITY; unbound; any one leg counts with nothing to claim.
  - `test_R_CR_7_heartbeatBySigEoa`: wrong signer; wrong deadline; bad leg; relayed by a keeper with the event naming the payee; nonce; replay refused; expired; an old payee's signature after a recovery refused.
  - `test_R_CR_7_heartbeatBySigErc1271`
  - `test_R_CR_7_markActiveEscrowOnly`: another launch's escrow refused; unbound refused.
  - `test_R_CR_7_identityClaimActivity`: auth; another key is a no-op; the current identity's claim counts; after a reassign, the old identity's carry claim does not.

### 3.2 Integration with the real P1b escrow: `test/p2a/ArgusV6CreatorRegistryEscrow.t.sol` (7)

- `test_int_R_CR_3_recoveryMovesTheLegsUndrawn`: the recovered leg's 70,000 is paid to the new address by a keeper claim; the old address gets 0; the other leg and the epoch are untouched.
- `test_int_R_CR_3b_approvedChangeMovesTheUndrawn`
- `test_int_R_CR_3_closedEpochRecoveryLetsThePullBalanceFollow`: after a CTO, the old leg's 70,000 follows the closed-leg recovery. The other old leg and the winner's current epoch are untouched.
- `test_int_R_CR_4_ctoClosesEpochOldBalanceStaysPullable`: escrow holdings are unchanged inside `approve`. The old wallet pulls 140,000 from epoch 0; the winner pulls 280,000 from epoch 1.
- `test_int_R_CR_7_whichClaimsCount`:
  - a keeper push does not count;
  - a zero self-claim by the current payee counts;
  - a claim by the non-payee creator of record counts;
  - after a CTO: the old payee's closed-epoch claim is paid but does not count; the old creator of record no longer counts; the winner's claim counts.
- `test_int_R_CR_7_splitAnyOneLeg`: 10 legs. Leg 3 claiming leg 7's share does not count; leg 7's self-claim does.
- `test_int_R_CR_7_oldAddressAfterRecoveryDoesNotCount`

### 3.3 Invariants: `test/p2a/ArgusV6CreatorRegistryInvariant.t.sol` (3)

**Setup:** one launch, a 3-leg SPLIT with the launcher as leg 0, so the creator-of-record follow rule is exercised.

**The handler's 11 actions:**
- fee bookings and time warps;
- Safe recoveries, and requests with or without approval;
- CTOs (at most 3; later calls are no-ops);
- heartbeats;
- claims by a current payee, a keeper, the creator of record, and closed-epoch payees;
- closed-leg recoveries.

**Ghosts:** `expectedLastActive` moves **only** in the actions R-CR-7 lists. A closed-epoch payee's claim moves it only if that address is the creator of record, because the escrow counts creator-of-record claims on any epoch. `expectedCoR` follows the R-CR-1b rules.

| Invariant | Checks |
|---|---|
| `invariant_R_CR_6_payeeSetEqualsCurrentConfig` | `payeesOf` == the config's legs == the escrow's live current-epoch leg table. The config stays R-CR-1-valid: 2–10 legs, bps > 0, sum 10,000, no duplicates, or one wallet |
| `invariant_R_CR_7_lastActiveOnlyOnListedEvents` | `lastActive == expectedLastActive` |
| `invariant_R_CR_1b_creatorOfRecordFollowsTheRules` | `creatorOfRecord == expectedCoR` |

- **Scale:** each invariant ran **256 runs × 500 calls = 128,000 calls, with 0 reverts** (`fail-on-revert` on). Every action ran about 11,500 times.
- **A handler bug on the first run:** a cheatcode prank was consumed by an argument call (`escrow.currentEpoch()`). It was fixed in the handler, the same class of bug P1b hit. The contract was unchanged.

### 3.4 Mutants (registry)

**Method:**
- `src/ArgusV6CreatorRegistry.sol` was copied to `$TMPDIR/p2a-mut/ArgusV6CreatorRegistry.sol.orig` first.
- Each mutant was applied with an exact single-occurrence replacement, and the P2a suites were run.
- The source was then restored from the copy and **verified `cmp`-identical** before the next mutant. The final `cmp` was identical too.
- Log: `$TMPDIR/p2a-mut/mut.log`.

| Mutant | Result (distinct failing tests) |
|---|---|
| M1: `markActive` accepts any caller | **killed** (1: `test_R_CR_7_markActiveEscrowOnly`) |
| M2: a recovery or approval does not restart `lastActive` | **killed** (3, including the R-CR-7 invariant) |
| M3: no duplicate check on a replacement leg | **killed** (3) |
| M4: `heartbeatBySig` never consumes the nonce (replay) | **killed** (1) |
| M5: the creator of record does not follow a recovery | **killed** (3, including the R-CR-1b invariant) |
| M6: `ctoApply` settles **after** the config change | **killed** (6, including both integration CTO tests) |

### 3.5 `check-reqs` (report mode)

- **Coverage:** 45 / 107 on-chain MUSTs; the 5 OFF-CHAIN MUSTs are excluded.
- **All nine R-CR rows are cited.** Coverage is not over-claimed:
  - the P2a tests cite no R-CTO or R-ID rule (those contracts are mocks here);
  - R-ESC-5 appears only in prose comments, and it was already cited by P1b.

## 4. `heartbeatBySig` (CTO-C, §0 item 11): **built**

**Shape:**
- EIP-712 domain `{name: "ArgusV6CreatorRegistry", version: "1", chainId, verifyingContract}`.
- Type `Heartbeat(address token,uint8 leg,address payee,uint256 deadline,uint256 nonce)`.
- `payee` is the leg's **current** address.
- `nonce` is the payee's sequential `nonces(payee)` from OpenZeppelin `Nonces`. It is per address and shared across tokens and legs; the token and leg are in the struct.
- Verified with OpenZeppelin `SignatureChecker.isValidSignatureNow`: ECDSA for an EOA, ERC-1271 for a contract.
- Relayable by anyone. The event names the payee.

**Why it fits:**
- **Size:** the whole registry, with EIP-712, `Nonces` and `SignatureChecker`, is 13,277 bytes, 10,723 under the gate.
- **Gas (forge gas report, unit runs):** `heartbeatBySig` costs 23,925–68,590; the top of the range is the ERC-1271 path with a cold nonce slot. `heartbeat` costs 24,085–36,349. Both are one `lastActive` SSTORE plus the signature work.
- **No cost elsewhere:** it adds nothing to any other path.

## 5. Sizes (runtime / initcode, bytes; compiler settings unchanged)

| Contract | Runtime | Initcode | Margin to 24,000 |
|---|---|---|---|
| `ArgusV6CreatorRegistry` | **13,277** | 14,360 | 10,723 |
| `ArgusV6Escrow` | 15,087 | 15,383 | unchanged |
| `ArgusV6Token` | 7,408 | 9,738 | unchanged |

No compiler setting changed: 0.8.26, cancun, 200 runs, no via-IR, CBOR kept. `foundry.toml` is untouched.

## 6. New names (for review)

**Contract `ArgusV6CreatorRegistry`**
- **Constructor:** `(safe)`. The deployer is recorded as `deployer`.
- **Constants:** `MIN_SPLIT_LEGS` (2), `MAX_SPLIT_LEGS` (10), `REQUEST_TTL` (7 days), `HEARTBEAT_TYPEHASH`.
- **State and views:** `deployer`, `portal`, `takeoverDesk`, `identityClaims`, `escrowOf(token)`, `pendingRequest(token, legIndex) → (newAddress, expiresAt)`, `nonces(address)` (OZ), `DOMAIN_SEPARATOR()`, `eip712Domain()` (OZ).
- **Functions:**
  - `wire(portal, takeoverDesk, identityClaims)`;
  - `recoverClosedLeg(token, epoch, legIndex, newAddress)`;
  - `reassignIdentity(token, target)`, `migrateIdentity(token, newProvider, newSubject)`;
  - `markIdentityActive(token, identityKey)`.
- **Events** (added to the interface):
  - `PayoutBound(token, mode, launcher, escrow)`;
  - `ClosedPayoutRecovered(token, epoch, legIndex, oldAddress, newAddress)`;
  - `PayoutChangeCleared(token, legIndex, newAddress)`;
  - `PayoutReassigned(token, oldIdentityKey, newMode, newIdentityKey)`;
  - `PayoutMigrated(token, oldIdentityKey, newIdentityKey)`;
  - `Wired(portal, takeoverDesk, identityClaims)`.
- **Errors:**
  - wiring and authorisation: `NotDeployer`, `AlreadyWired`, `NotPortal`, `NotTakeoverDesk`, `NotIdentityClaims`, `NotEscrow`, `NotPayee`;
  - binding and mode: `AlreadyBound`, `NotBound`, `WrongPayoutMode(mode)`, `BadLeg(leg)`;
  - config validation: `BadSplitLength(legs)`, `ZeroBps(leg)`, `BpsSumNot10000(sum)`, `DuplicatePayee(payee)`, `ReservedAddress(addr)`, `ProviderNotAllowed(provider)`, `ZeroSubject`;
  - requests: `RequestPending(leg)`, `NoPendingRequest(leg)`, `RequestExpired(leg)`;
  - signatures: `SignatureExpired(deadline)`, `BadSignature`;
  - inherited: `NotSafe` and `ZeroAddress` from `ArgusV6SafeOwned`.
- **Local helper interface:** `IEscrowLegView.legOwed` (the P1b escrow's existing view), declared in the registry file so the shared escrow interface is untouched.
- **`CtoApplied.oldPayeesHash`:** defined as `keccak256(abi.encode(payeesOf(token), identityKeyOf(token)))` before the change. The spec names the field but not its definition.

**`IArgusV6IdentityClaims`**
- `isProvider(bytes32) → bool`.

**Test-only**
- `P2aBase`, `MockDeskP2a`, `MockIdentityP2a`, `MockSafeLike`, `MockERC1271Signer`, `P2aHandler`.

## 7. Changes to shared files, line by line (for the merge)

**`contracts-portal9/src/interfaces/IArgusV6CreatorRegistry.sol`**
- **Line 4, the one changed line:** `import {PayoutConfig} from "../types/ArgusV6Types.sol";` → `import {PayoutConfig, PayoutMode} from "../types/ArgusV6Types.sol";`. `PayoutMode` is needed by the two new events.
- **Lines 69–105, added** after `identityKeyOf`, before the closing brace:
  - a section comment;
  - the 6 new events and the 5 new functions of §6 (`wire`, `recoverClosedLeg`, `reassignIdentity`, `migrateIdentity`, `markIdentityActive`).
- Nothing else was changed. The P1b `markActive` declaration and its comment are as they were.

**`contracts-portal9/src/interfaces/IArgusV6IdentityClaims.sol`**
- **Lines 45–48, added** after `claimedFrom`: the `isProvider(bytes32) external view returns (bool)` declaration and its two-line comment. Nothing changed.

**`src/types/ArgusV6Types.sol`:** not changed.

**`docs/portal9/REQUIREMENTS.md`:** the **notes column only**, of the nine R-CR rows. Level, status, kind and blocked-on are unchanged.
- **R-CR-1:** + "P2a: built (`bind`; escrow read from the token at bind; provider check via `IArgusV6IdentityClaims.isProvider`)".
- **R-CR-1b:** + ". P2a: built; does not follow a closed-leg recovery (P2a Q-P2A-2)".
- **R-CR-2:** + "P2a: built (no such function exists; selector-absence test)".
- **R-CR-3:** + ". P2a: built, `recoverLeg` + the v2.11 companion `recoverClosedLeg(token, epoch, legIndex, newAddress)`".
- **R-CR-3b:** + "P2a: built".
- **R-CR-4:** + "P2a: built (TakeoverDesk mocked until R6)".
- **R-CR-5:** + ". P2a: `reassignIdentity`, `migrateIdentity` (IdentityClaims mocked until P3)".
- **R-CR-6:** + "P2a: built".
- **R-CR-7:** + ". P2a: built, `heartbeatBySig` included (PORTAL9_P2A_REPORT.md §4); identity activity via `markIdentityActive`". The status stays PROVISIONAL, because §0 item 11 is still listed in the spec.

**`docs/portal9/README.md`:** one row added to the file table, after the `PORTAL9_P1B_FIXES.md` row: `PORTAL9_P2A_REPORT.md`.

**Not touched:**
- the tax hook, `ArgusV6Fees`, the QuoteRegistry, the readers, LineControl, the FeeRouter, or their interfaces;
- the escrow, token, locker and their interfaces;
- `contracts-ark/`, `portal8-baseline/`, `foundry.toml`.

## 8. Spec questions not resolved (with R-IDs)

1. **Q-P2A-1 (R-CR-7, R-CR-5, CTO-B): does `migrateIdentity` restart the inactivity window?**
   - R-CR-7's list names "launch, recovery, approved payout change, CTO, reassign", but not migrate. CTO-B says "every payout change restarts the window".
   - **Built:** migrate does **not** move `lastActive`. The payee is the same identity on a new key. One line to change.
2. **Q-P2A-2 (R-CR-1b, R-CR-3 v2.11; this is the P1b FQ-B2): does the creator of record follow a closed-leg recovery?**
   - **Built:** no. v2.11 says the companion "changes no current config and no `lastActive`", and R-CR-1b names only `recoverLeg` and an approved request.
   - Consequence: if a CTO'd launch's old creator of record were also an old leg, it would no longer be the creator of record anyway, because a CTO moves it to the winner.
3. **Q-P2A-3 (R-ID-1, R-CR-6): the identity-key byte encoding.**
   - The spec writes `keccak256("argus.v6.identity", provider, subject)`.
   - **Built:** `keccak256(abi.encode("argus.v6.identity", provider, subject))`, the encoding the P1b escrow tests already assume.
   - **IdentityClaims (P3) must derive keys identically,** or the escrow's per-key carry and payments mismatch. Fix it in P3 and keep the registry equal.
4. **Q-P2A-4 (R-CR-7, R-ESC-5 v2.11): identity activity after a reassign.**
   - **Built:** `markIdentityActive` counts only the token's **current** payout identity. An old identity claiming its reserved carry after a reassign pays, but is not activity. This mirrors v2.11's closed-epoch payee rule. Confirm.
5. **Q-P2A-5 (R-CR-3, R-CR-3b): replacement addresses that are already a leg.**
   - **Built:** refused (`DuplicatePayee`), including the leg's own current address. This keeps R-CR-1's "no duplicates" true for the life of the config.
   - Consequence: the Safe cannot merge a lost leg into another leg's existing address; it must use a different address of that owner. Confirm.
6. **Q-P2A-6 (R-CR-4, R-CTO-4, R-CTO-5): what `ctoApply` does and does not do.**
   - It does **not** call `cancelAll`: `approve` already requires exactly one open application.
   - It **refuses a reserved winner**, as a second check on the desk's own check at apply time. A reserved applicant can therefore never win, which is the intent.
   - Confirm for R6.
7. **Q-P2A-7 (R-CR-1, R-POR-8; for P1d): `bind` calls back into `Portal.isReserved` during the launch (§5 step 9).**
   - The Portal's `isReserved(token, addr)` must already work for the launch's own token, hook, escrow and locker at step 9, before the `LaunchRecord` is written (step 13).
8. **Q-P2A-8 (R-CR-1, R-POR-9; for P1d): only the mode's own fields are stored.**
   - A WALLET config with stray `split` or identity fields is accepted, and stored without them.
   - The Portal's `payoutHash` in `Launched` should hash the same normalised config (or the Portal should refuse stray fields). Otherwise an indexer could see a hash that `configOf` does not reproduce.
9. **Q-P2A-9 (R-CR-3b): the 7-day expiry boundary.**
   - **Built:** a request is valid through `requestedAt + 7 days` inclusive, and expired one second later. Confirm the boundary.
10. **Q-P2A-10 (R-CR-6): `payeesOf` on an IDENTITY launch.**
    - **Built:** it returns an empty array. The identity is `identityKeyOf`. §8.3's CTO monitor must read both.
11. **Q-P2A-11 (R-CTO-6b): `CtoApplied.oldPayeesHash`.**
    - The spec names the field, not its preimage.
    - **Built:** `keccak256(abi.encode(payeesOf(token), identityKeyOf(token)))` before the change, so a WALLET, SPLIT or IDENTITY old payee all hash distinctly.

## 9. Deviations from the spec

None. Builder choices inside what the spec leaves open:
- the names in §6;
- the one-shot `wire` (the §10 step 2 pattern);
- the escrow read from the token at bind;
- `markIdentityActive` as the IdentityClaims → registry activity path. R-CR-7 names the path but not its function. `markActive` keeps its P1b escrow-only meaning;
- Q-P2A-1, 2, 4, 5, 6, 9, 10 and 11, each built as described.

## 10. Housekeeping

- **Nothing was deleted.**
- **Scratch is under `$TMPDIR`:** `p2a-mut/` (the backup, the mutant runner and its log) and `p2a-ci.log`.
- **Lint:** `forge-lint: disable-next-line` annotations with a reason, the P1a / P1b style:
  - 5 in the registry: 3 `block-timestamp` (expiry and deadline comparisons) and 2 `unsafe-typecast` (leg indices < 10);
  - 8 in the P2a tests: `unsafe-typecast`;
  - plus one `mixed-case-function` on `DOMAIN_SEPARATOR`.
- No config changed. One commit on `portal9/p2a-creator-registry`. Nothing pushed. No other branch was touched.

## 11. P2a fixes (v2.12)

- **Run:** R6 Part A, against `docs/portal9/ARGUS_PORTAL9_PRD_FINAL_v2.12_2026-10-02.md` (v2.12, SHA-256 `62c317e2…b11372272`, 155,961 bytes, copied `cmp`-identical from `~/Desktop/Agent Mac/outputs/`), read in full. Earlier spec versions are kept.
- **Branch:** `portal9/p2a-creator-registry`, from `b0a897e9`. **Preflight:** no `index.lock` in the common git dir; `git status` clean.

### 11.1 The one change: R-CR-7 / Q-P2A-1 (migrate restarts the window)

- `migrateIdentity` now sets `lastActive = now` (one line, after the new key is stored and before `cancelAll`). The creator of record is still unchanged. NatSpec on the function and in the contract header now lists migrate among the `lastActive` events and says a closed-leg recovery never moves it.
- **Unit test:** `test_R_CR_5_migrate` checks that the window is still running from bind just before the migrate, and that after it `lastActive == now` (was: unchanged).
- **Invariant, new:** `ArgusV6CreatorRegistryIdentityInvariantTest` (3 invariants) on one IDENTITY launch with the real escrow. `P2aIdentityHandler` does fee bookings, warps, migrates, reassigns to a new identity, claims by the current identity, claims of an old identity's reserved carry, and activity reports for a non-current key. The ghost `expectedLastActive` moves only on migrate (v2.12), reassign and a current-identity claim.
  - `invariant_R_CR_7_identityLastActiveOnlyOnListedEvents`, `invariant_R_CR_1b_identityCreatorOfRecord` (migrate keeps it, reassign clears it), `invariant_R_CR_6_identityKeyAndEmptyPayeeSet` (the key is the last migrate's or reassign's; `payeesOf` is empty, Q-P2A-10).
  - 256 runs × 500 calls = 128,000 calls per invariant, **0 reverts** (`fail-on-revert` on); each of the 7 actions ran about 18,300 times.
- The SPLIT handler's doc comment now lists R-CR-7's full v2.12 event set and points to the identity handler for the identity events.

### 11.2 Q-P2A-2 … Q-P2A-11: the code already matches v2.12 (checked line by line, no change)

| Item | v2.12 says | Code | Test |
|---|---|---|---|
| Q-P2A-2 | A closed-leg recovery moves neither `lastActive` nor the creator of record | `recoverClosedLeg` touches neither | `test_R_CR_3_recoverClosedLeg`; SPLIT invariant (`recoverClosed` action) |
| Q-P2A-3 | `keccak256(abi.encode("argus.v6.identity", provider, subject))` | `identityKeyOf` | `test_R_CR_1_bindIdentity`; identity invariant |
| Q-P2A-4 | Identity activity counts only for the current identity | `markIdentityActive` no-ops on another key | `test_R_CR_7_identityClaimActivity`; identity invariant (`claimOld`, `markOtherKey`) |
| Q-P2A-5 | A replacement already a leg (incl. its own) is refused | `_checkNewLeg` → `DuplicatePayee` | `test_R_CR_3_recoverLeg`, `test_R_CR_3b_approveRechecksDuplicate` |
| Q-P2A-6 | `ctoApply` does not call `cancelAll` and refuses a reserved winner | `ctoApply`: `_checkPayee`, no desk call | `test_R_CR_4_ctoApply` |
| Q-P2A-7, 8 | The Portal refuses stray payout fields and answers `isReserved` for the in-flight launch | The Portal's (P1d); the registry still stores only the mode's fields | — (P1d) |
| Q-P2A-9 | Valid through `requestedAt + 7 days` inclusive | refused only when `now > expiresAt` | `test_R_CR_3b_expiryAfter7Days` |
| Q-P2A-10 | `payeesOf` is empty on IDENTITY | `payeesOf` | `test_R_CR_1_bindIdentity`; identity invariant |
| Q-P2A-11 | `oldPayeesHash = keccak256(abi.encode(payeesOf, identityKeyOf))` before the change | `ctoApply` | `test_R_CR_4_ctoApply` (exact hash) |

`REQUIREMENTS.md`: the **notes column only** of R-CR-1b, 3, 3b, 4, 5, 6 and 7 now carry these v2.12 answers, and the header's source line names v2.12. Level, status, kind and blocked-on are unchanged. R-CR-7 stays PROVISIONAL: §0 item 11 (`heartbeatBySig`) is still listed in v2.12.

### 11.3 Mutants re-run (registry)

Same method as §3.4: the source was copied to `$TMPDIR/p2a-fix-mut/ArgusV6CreatorRegistry.sol.orig`, each mutant applied by exact single-occurrence replacement, the P2a suites run, and the source **restored from the copy and verified `cmp`-identical** after every mutant and at the end. Log: `$TMPDIR/p2a-fix-mut/mut.log`.

| Mutant | Result (distinct failing tests) |
|---|---|
| M1–M6 (as §3.4) | **all killed**: 1, 3, 3, 1, 3, 6 |
| M7 (v2.12): `migrateIdentity` does not restart `lastActive` | **killed** (2: `test_R_CR_5_migrate`, the identity invariant) |
| M8 (Q-P2A-6): `ctoApply` accepts a reserved winner | **killed** (1: `test_R_CR_4_ctoApply`) |
| M9 (Q-P2A-4): any identity key counts as activity | **killed** (2: `test_R_CR_7_identityClaimActivity`, the identity invariant) |

### 11.4 Results

- **`make ci` green:** build with `-D warnings`, the size gate, **184 tests** (181 before + 3 identity invariants), `check-reqs` (index consistent with v2.12; coverage 45 / 107 on-chain MUSTs, unchanged).
- **Size:** `ArgusV6CreatorRegistry` runtime **13,308** bytes (+31), initcode 14,391; margin to 24,000 is 10,692. No compiler setting changed.
- **New names:** test-only `P2aIdentityHandler`, `ArgusV6CreatorRegistryIdentityInvariantTest`. No new contract surface.
- **Shared files:** `docs/portal9/README.md` (spec pointer, size, SHA-256; a v2.11 history row; the version-order note; this section mentioned in the P2a row), `docs/portal9/REQUIREMENTS.md` (notes column and source line, as above). No interface, type or other contract changed.
- **Spec questions:** none new. **Deviations:** none.
- Nothing deleted. Scratch under `$TMPDIR` (`p2a-fix-mut/`, `p2a-fix-ci.log`).
