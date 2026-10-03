# Portal 9: Phase 2 part 2 report (TakeoverDesk)

- **Date:** 2026-10-02
- **Spec:** `docs/portal9/ARGUS_PORTAL9_PRD_FINAL_v2.12_2026-10-02.md` (v2.12, SHA-256 `62c317e2…b11372272`), read in full.
- **Run:** R6 Part B of the build plan, Phase 2 part 2 (CTO).
- **Branch:** `portal9/p2-takeover-desk`, created from `be91d14b` (the Part A commit: P2a fixes, v2.12). One local commit. Nothing pushed.
- **Folder:** `~/Desktop/Agent Mac/argus-portal9-w2` (its own worktree). The other window's folder (`argus-portal9`) was not touched.
- **Hard rules:** no deploys, no broadcasts, no keys. No RPC was used. The existing fork tests ran inside `make ci`.

## 1. Summary

- **Built:** `ArgusV6TakeoverDesk` (§6.11), a permanent singleton: R-CTO-1, 2, 3, 4, 5, 6 and 6b. R-CTO-7 and R-CTO-8 are OFF-CHAIN and excluded.
  - Runtime **10,158 bytes**, initcode 10,767. Margin to the 24,000-byte gate: 13,842.
- **Integration:** the desk runs against the **real** P2a CreatorRegistry and the **real** P1b token and escrow, on a real v4-core PoolManager. The Portal (P1d) and IdentityClaims (P3) are mocks under `test/`.
- **`make ci` is green:** build with `-D warnings`, the size gate, **229 tests** (184 before + **45 new**: 27 unit, 14 integration, 4 invariants), `check-reqs`.
- **Coverage:** 52 / 107 on-chain MUSTs, up from 45. Newly cited: R-CTO-1, 2, 3, 4, 5, 6 and 6b. Not over-claimed: a comment that cited R-POR-8 (the Portal is a mock here) was reworded so it no longer counts.
- **Mutation:** 12 desk mutants, **all killed**. The source was restored from a scratch copy after each one and checked `cmp`-identical (§3.4).
- **Spec questions:** 6 (§8). One addition the spec does not list, a per-token cap on unresolved applications (§9). No deviation from a stated rule.

## 2. What was built (`src/ArgusV6TakeoverDesk.sol`)

| R-ID | How |
|---|---|
| R-CTO-1 | The desk's only state-changing external calls are `registry.ctoApply` (the registry runs the escrow's `settleCreator`), and the launch token's / USDC's `transfer` / `transferFrom`. Nothing in a fee path calls it. It grants no allowances. Excluded from dividends at launch (§5 step 6, the Portal's job; the test fixture does it like the Portal will). **Tested as an invariant:** every handler action is state-diff recorded (`vm.startStateDiffRecording`) and each call the desk makes is checked against that list. |
| R-CTO-2 | `Params {holdBps, burnBps, lapse, minAge, inactivityWindow, fee}`, defaults 1,000 / 500 / 14 days / 0 / 3 days / 250e6 (250 USDC, 6 decimals). Six Safe-only setters, each emitting `XxxSet(old, new)`. Each application stores a full **snapshot** (`Application.snap`) at apply time; `approve`, `expire` and the "open" test read only the snapshot. Setter bounds: `holdBps ≤ 10,000`, `burnBps ≤ holdBps`; nothing else (Q-P2B-3). |
| R-CTO-3 | `applyForTakeover(token, tweetId, contact)`: refuses before `wire` (`NotWired`), a non-launch (`portal.isPortal9Launch`, `NotPortal9Launch`), a reserved applicant (`portal.isReserved(token, msg.sender)`, `ReservedApplicant`). Pulls `snap.holdBps × totalSupply / 10,000` tokens (default 100,000,000e18) and `snap.fee` USDC. Emits `Applied(token, applicant, appId, tweetId, contact)`. App ids are global, from 1 (`expire(appId)` takes no token). Identity launches are eligible. Several applications are allowed; `isContested(token)` = more than one open. At most `MAX_PENDING_PER_TOKEN` = 10 unresolved per token (`TooManyApplications`, Q-P2B-1). |
| R-CTO-4 | `approve(token, appId)`, Safe-only. Checks in order: the id belongs to the token (`UnknownApplication`), it is unresolved (`NotPending`), `now ≥ appliedAt + minAge` (`TooEarly`), `now < appliedAt + lapse` (`Lapsed`), exactly one open application (`Contested`), `now ≥ registry.lastActive(token) + snap.inactivityWindow` (`PayeeStillActive`). Then, effects first: status APPROVED, removed from the pending set, `routerFeesOwed += fee`; then `registry.ctoApply(token, applicant)`, burn `burnBps × totalSupply / 10,000` (default 50,000,000e18) to `0x…dEaD`, return the rest of the deposit (default 50,000,000e18) to the applicant, `Approved(token, appId, applicant, burned, returned, fee)`. **No USDC moves inside `approve`**, so a blocklisted router, applicant or desk cannot revert it (I-11). "Open" = PENDING and `now < appliedAt + lapse`; a lapsed application never counts. The router's balance is paid by the permissionless `withdrawRouterFees()` (Q-P2B-4). |
| R-CTO-5 | `reject(token, appId)` and `rejectAll(token)` (Safe), `expire(appId)` (anyone, from `appliedAt + lapse` inclusive), `cancelAll(token)` (registry only, `NotRegistry`). None pushes: each credits the full deposit and the full fee to the applicant's pull balance `refundOf(applicant, asset)` and emits `Rejected` / `Expired` / `Cancelled`. `withdrawRefund()` pays every asset owed to the caller; `withdrawRefundToken(asset)` pays one, so a USDC-blocklisted applicant can still take its tokens (Q-P2B-2). |
| R-CTO-6 | No entry point lets an applicant withdraw or cancel an unresolved application. A test calls five plausible selectors and checks each fails, and that `withdrawRefund` / `withdrawRefundToken` pay nothing before resolution. |
| R-CTO-6b | `Applied`, `Approved`, `Rejected`, `Expired`, `RefundCredited(applicant, amount)`, `RefundWithdrawn(applicant, amount)` exactly as declared, and the registry's `CtoApplied`. Each `RefundCredited` / `RefundWithdrawn` is followed by `RefundAssetCredited` / `RefundAssetWithdrawn(applicant, asset, amount)`, because the spec's events carry no asset (Q-P2B-2). Added: `Cancelled(token, appId)`, `RouterFeesWithdrawn(router, amount)`, the six setter events, `Wired(portal)`. |

**Wiring (§10 step 2).** Constructor `(safe, usdc, registry, router)`: all four exist before the desk in §10's deploy order (FeeRouter 3, CreatorRegistry 7, desk 8). The Portal is deployed last (11), so it comes in through `wire(portal)`: deployer-only, once, non-zero, `Wired` event. `nonReentrant` (OpenZeppelin `ReentrancyGuardTransient`, as the escrow and router use) on every state-changing entry point.

**Mocks.**
- `test/p2b/mocks/P2bMocks.sol`: `MockPortalP2b`, the launch records (`isPortal9Launch`), `isReserved` (a fixed set plus the launch's token, escrow and hook) and §5 step 9's `registry.bind`.
- IdentityClaims: the P2a mock `MockIdentityP2a` (claim → `payIdentity` + `markIdentityActive`; reassign; migrate), reused.
- USDC: `MockBlocklistToken` (P1a), 6 decimals, blocklistable (AR-5).
- The test contract is the token's and the escrow's deploying Portal (§5 steps 4–7), as in P2a.

## 3. Tests

### 3.1 Unit: `test/p2b/ArgusV6TakeoverDesk.t.sol` (27)

- **Wiring:** `test_constructorAndWire`: zero arguments refused; apply before `wire` refused; deployer-only, non-zero, once, the event.
- **R-CTO-2:** `_defaults`; `_settersSafeOnlyWithOldNewEvents` (all six); `_setterBounds`; `_snapshottedPerApplication` (all six fields changed after apply; the approval uses the snapshot; a new application takes the new values).
- **R-CTO-3:** `_apply` (exact pulls, event, views); `_applyRefusals` (not a launch, a deployed but unrecorded token, three reserved applicants, short of tokens, short of USDC; nothing recorded); `_identityLaunchEligible`; `_contested` (both refused with `Contested`; rejecting one unblocks the other); `test_pendingCapPerToken` (the 11th refused; a lapsed one holds its slot until `expire`; a recovery clears all ten in one call).
- **R-CTO-4:** `_approveAtomically` (the registry and desk events in order, the config, creator of record, `lastActive`, the epoch, burn 50M, return 50M, router credit 250 USDC, no USDC moved, write surface; `withdrawRouterFees` by a keeper, then a no-op); `_approveRefusals` (not Safe, unknown id, another token's id, id 0, resolved); `_minAge`, `_lapse` and `_payeeStillActiveBoundary` (each at the boundary second); `_lapsedApplicationDoesNotContest`.
- **R-CTO-5:** `_reject` (events in order, nothing pushed, both pull balances, double reject refused, withdrawal of both assets with events, then a no-op); `_rejectAll` (three, lapsed ones included, in pop order); `_expire` (one second early refused; permissionless at the boundary; twice refused; unknown id refused); `_cancelAllRegistryOnly` (not registry refused; recovery, approved request, migrate and reassign each cancel; a closed-leg recovery cancels nothing); `_withdrawRefundToken`.
- **R-CTO-6:** `_noEarlyWithdrawal`.
- **Blocklists:** `test_R_CTO_5_blocklistedApplicantNeverBlocks` (USDC-blocked applicant: reject, expire, rejectAll, cancelAll in a recovery, and approve as winner all succeed; only her USDC withdrawal fails, and her tokens are paid by `withdrawRefundToken`); `test_R_CTO_4_blocklistedRouterOrDeskNeverBlocksApprove` (router and desk both blocked: approve and reject succeed; only `withdrawRouterFees` fails until unblocked).
- **R-CTO-1:** `_writeSurface` (apply, reject, approve, withdraw, router payout recorded: zero violations; no allowances); `_excludedFromDividends`.
- **R-CTO-6b:** `_everyEvent`.

### 3.2 Integration with the real registry and escrow: `test/p2b/ArgusV6TakeoverDeskIntegration.t.sol` (14)

- `test_int_R_CTO_4_fullCto`: fees booked → apply → 3 days → approve. Escrow holdings unchanged inside `approve`; epoch 0 closed; the stream moved. The old wallet's 140,000 stays pullable from epoch 0; new fees go to the winner; the window restarted (a second CTO is refused one second early and passes on time; epoch 2).
- `test_int_R_CTO_4_identityLaunch`: the identity's 140,000 goes to its carry; the old identity's later claim pays and is not activity.
- **Activity blocks approve** (each: activity at bind + 2 days; refused at + 3 days, where it would otherwise pass, and at + 5 days − 1 s; approved at + 5 days): `_selfClaimBlocks`, `_zeroSelfClaimBlocks`, `_heartbeatBlocks`, `_heartbeatBySigBlocks` (EIP-712, relayed by a keeper), `_creatorOfRecordClaimBlocks` (a zero-amount claim by the non-payee launcher), `_identityClaimBlocks`, `_anySplitLegBlocks` (leg 2 of 3), `_payoutChangeBlocks` (a recovery and an approved request each cancel the open application and restart the window; both refunds in full).
- `_keeperAndOldPartiesNeverBlock`: a keeper's push; after a CTO, the old payee's closed-epoch claim and the old creator of record's claim are not activity.
- `test_int_R_CTO_3_contestedThenResolved`, `test_int_R_CTO_4_lapsedThenExpired`, `test_int_R_CTO_2_snapshotGovernsApproval`.

### 3.3 Invariants: `test/p2b/ArgusV6TakeoverDeskInvariant.t.sol` (4)

**Setup:** two WALLET launches; four applicants, one of them USDC-blocklisted after every pull.

**The handler's 12 actions:** apply; approve (called directly when R-CTO-4 says it must succeed, and inside `try` otherwise, counting any success as a mismatch); resolve-and-approve (the Safe rejects the others, waits out `minAge` and the window, approves); reject; rejectAll; expire; recovery (the registry's `cancelAll`); heartbeat; withdraw (all, or one asset; the blocked applicant only per token); router payout; random parameter changes; time. Every action is state-diff recorded.

| Invariant | Checks |
|---|---|
| `invariant_R_CTO_5_holdingsEqualOpenDepositsPlusPullBalances` | For each launch token: desk balance = Σ open deposits + Σ applicants' pull balances. USDC: desk balance = Σ open fees + Σ pull balances + `routerFeesOwed` |
| `invariant_R_CTO_5_refundsInFull` | Per asset: pull balances + withdrawn = Σ (deposit, fee) of every rejected, expired or cancelled application (I-11) |
| `invariant_R_CTO_1_writeSurface` | Zero desk calls outside `ctoApply` and token / USDC `transfer` / `transferFrom` (I-6) |
| `invariant_R_CTO_4_approveExactlyWhenAllowed` | Zero approvals that succeeded when R-CTO-4 forbids them |

- **Scale:** each invariant **256 runs × 500 calls = 128,000 calls, 0 reverts** (`fail-on-revert` on); every action ran about 10,500–10,900 times. A sample of 10 runs showed about 36 applications and 6 executed approvals per run.
- **Handler bugs on the first runs, all in the handler:** USDC was minted to the blocked applicant before the block was lifted; resolve-and-approve did not skip an already-lapsed application; applicants were funded only from the handler's float, which ran dry. The contract was unchanged.

### 3.4 Mutants (desk)

**Method:** `src/ArgusV6TakeoverDesk.sol` was copied to `$TMPDIR/p2b-mut/ArgusV6TakeoverDesk.sol.orig`; each mutant was applied by exact single-occurrence replacement; the P2b suites were run; the source was **restored from the copy and verified `cmp`-identical** before the next mutant, and at the end. Log: `$TMPDIR/p2b-mut/mut.log`.

| Mutant | Result (failing tests) |
|---|---|
| D1 `approve` skips the inactivity check | **killed** (9 named tests + the approve invariant) |
| D2 a lapsed application still counts as open | **killed** (2) |
| D3 refunds pushed, not credited | **killed** (8 named + 2 invariants) |
| D4 `approve` pushes the fee to the router | **killed** (4) |
| D5 `approve` reads the current inactivity window, not the snapshot | **killed** (2 named + invariants) |
| D6 `expire` one second early | **killed** (1) |
| D7 `cancelAll` not registry-only | **killed** (1) |
| D8 `approve` also grants the router a USDC allowance | **killed** (2 named + the write-surface invariant) |
| D9 burn sized by `holdBps` | **killed** (4) |
| D10 `approve` accepts the lapse second | **killed** (3) |
| D11 reserved-applicant check removed | **killed** (1) |
| D12 `ctoApply` skipped | **killed** (9) |

### 3.5 Gas (forge gas report, unit + integration runs)

| Function | Min | Median | Max |
|---|---|---|---|
| `applyForTakeover` | 25,032 | 311,739 | 338,439 |
| `approve` (incl. `ctoApply` + `settleCreator`) | 22,009 | 168,293 | 562,835 |
| `reject` | 22,052 | 201,877 | 216,477 |
| `rejectAll` | 21,868 | 42,461 | 561,007 |
| `expire` | 24,138 | 132,290 | 217,708 |
| `withdrawRefund` | 24,543 | 113,888 | 166,713 |
| `withdrawRefundToken` | 24,640 | 71,310 | 117,968 |
| `withdrawRouterFees` | 21,929 | 45,986 | 60,786 |

**Worst-case `cancelAll`:** a `recoverLeg` that cancels 10 pending applications cost **1,704,336** gas in total (`test_pendingCapPerToken`), so the cap keeps every registry path that cancels well inside a block.

## 4. Sizes (runtime / initcode, bytes; compiler settings unchanged)

| Contract | Runtime | Initcode | Margin to 24,000 |
|---|---|---|---|
| `ArgusV6TakeoverDesk` | **10,158** | 10,767 | 13,842 |
| `ArgusV6CreatorRegistry` | 13,308 | 14,391 | unchanged since Part A |

No compiler setting changed (0.8.26, cancun, 200 runs, no via-IR, CBOR kept). `foundry.toml` is untouched.

## 5. New names (for review)

**Contract `ArgusV6TakeoverDesk`**
- **Constructor:** `(safe, usdc, registry, router)`. The deployer is recorded as `deployer`.
- **Constants and state:** `MAX_PENDING_PER_TOKEN` (10), `usdc`, `registry`, `router`, `deployer`, `portal`, `nextAppId`, `refundOf(applicant, asset)`, `routerFeesOwed`.
- **Functions:** `wire(portal)`; `setHoldBps`, `setBurnBps`, `setFee`, `setLapse`, `setMinAge`, `setInactivityWindow`; `withdrawRefundToken(asset)`; `withdrawRouterFees()`.
- **Views:** `params()`, `applicationOf(appId)`, `pendingOf(token)`, `openCount(token)`, `isContested(token)`, `refundAssetsOf(applicant)`.
- **Types (in the interface):** `Params`, `Status {NONE, PENDING, APPROVED, REJECTED, EXPIRED, CANCELLED}`, `Application {token, appliedAt, status, applicant, deposit, snap}`.
- **Events:** `Wired(portal)`; `HoldBpsSet`, `BurnBpsSet`, `FeeSet`, `LapseSet`, `MinAgeSet`, `InactivityWindowSet` (each `(oldValue, newValue)`); `Cancelled(token, appId)`; `RefundAssetCredited(applicant, asset, amount)`; `RefundAssetWithdrawn(applicant, asset, amount)`; `RouterFeesWithdrawn(router, amount)`.
- **Errors:** `NotDeployer`, `AlreadyWired`, `NotWired`, `NotRegistry`, `NotPortal9Launch(token)`, `ReservedApplicant(applicant)`, `TooManyApplications(token)`, `UnknownApplication(appId)`, `NotPending(appId)`, `TooEarly(appId)`, `Lapsed(appId)`, `NotLapsed(appId)`, `HoldBpsTooHigh(holdBps)`, `BurnAboveHold(burnBps, holdBps)`; inherited `NotSafe`, `ZeroAddress`.
- **Fee constant:** 250 USDC is `250e6`: the `0x3600` ERC-20 view has 6 decimals.

**Test-only:** `P2bBase`, `MockPortalP2b`, `P2bHandler`, `ArgusV6TakeoverDeskTest`, `ArgusV6TakeoverDeskIntegrationTest`, `ArgusV6TakeoverDeskInvariantTest`.

## 6. Changes to shared files, line by line (for the merge)

**`contracts-portal9/src/interfaces/IArgusV6TakeoverDesk.sol`**
- **Lines 56–149, added** before the closing brace: a section comment, the three types, the 11 events, the 14 errors and the 17 function declarations of §5.
- **Nothing above line 56 changed:** the P0/P1a declarations (`PayeeStillActive`, `Contested`, the six R-CTO-6b events, `applyForTakeover`, `approve`, `reject`, `rejectAll`, `expire`, `cancelAll`, `withdrawRefund`) are untouched and implemented exactly as declared.

**`docs/portal9/REQUIREMENTS.md`:** the **notes column only** of R-CTO-1, 2, 3, 4, 5, 6 and 6b (built; the setter names; the cap; the router payout; the per-asset pull balances; the companion events). Level, status, kind and blocked-on are unchanged.

**`docs/portal9/README.md`:** one row added to the file table, after `PORTAL9_P2A_REPORT.md`: `PORTAL9_P2B_REPORT.md`.

**Not touched:** the Portal, the factories, the tax hook, the token, the escrow, the locker, the QuoteRegistry, LineControl, the FeeRouter and all their interfaces; the CreatorRegistry and its interface (Part B); `ArgusV6Types.sol`; `contracts-ark/`, `portal8-baseline/`, `foundry.toml`.

## 7. Integration notes for other phases

- **P1d (Portal):** the desk calls `isPortal9Launch(token)` and `isReserved(token, applicant)`. §5 step 6 must exclude the desk from dividends on every token (the test fixture does). The deploy script calls `desk.wire(portal)` once.
- **§10:** deploy the desk after the CreatorRegistry and the FeeRouter (its constructor takes both), then `registry.wire(portal, desk, identityClaims)` and `desk.wire(portal)` after the Portal.
- **§8.3 CTO monitor:** reads `Applied`, `Approved`, `Rejected`, `Expired`, `Cancelled`, and `pendingOf` / `openCount` / `isContested` for the contested state.

## 8. Spec questions not resolved (with R-IDs)

1. **Q-P2B-1 (R-CTO-3, R-CTO-5, R-CR-3/3b/5): a cap on unresolved applications per token.**
   - `cancelAll` runs inside the registry's recovery, approved change, reassign and migrate. Its loop over the token's unresolved applications must stay bounded, or a pile of applications could make the Safe's recovery run out of gas, which R-CTO-5 forbids.
   - **Built:** `MAX_PENDING_PER_TOKEN = 10` (lapsed ones count until `expire`); the 11th apply reverts `TooManyApplications`. At the default `holdBps` (10%) the supply already allows no more than 10, so the cap binds only if the Safe lowers `holdBps`. It adds no griefing vector: one extra application already makes a token contested. Measured worst case: 1.70M gas for a recovery that cancels 10.
   - Confirm, or give a bound on `holdBps` instead.
2. **Q-P2B-2 (R-CTO-5, R-CTO-6b): refunds are in two assets, but `RefundCredited(applicant, amount)` / `RefundWithdrawn(applicant, amount)` carry no asset, and `withdrawRefund()` takes none.**
   - **Built:** the spec's events exactly as declared, each followed by `RefundAssetCredited` / `RefundAssetWithdrawn(applicant, asset, amount)`; `withdrawRefund()` pays every asset owed; `withdrawRefundToken(asset)` pays one (so a USDC-blocklisted applicant still gets its tokens).
   - **Proposal:** widen the two spec events to `(applicant, asset, amount)` and drop the companions. That changes declared events, so it was not done here.
3. **Q-P2B-3 (R-CTO-2, R-CTO-4): setter bounds.** The spec gives none.
   - **Built:** only what the arithmetic needs: `holdBps ≤ 10,000`, `burnBps ≤ holdBps`.
   - **Open point:** R-CTO-4 says "even the Safe can't override" the inactivity block, but the Safe can set `inactivityWindow = 0` (or `minAge` above `lapse`) for **new** applications. Should `inactivityWindow` have a floor (e.g. 3 days), and should `lapse > minAge` be enforced?
4. **Q-P2B-4 (R-CTO-4 step 4): "credit the fee to the router as a pull balance".** The FeeRouter cannot call the desk.
   - **Built:** `routerFeesOwed` is credited inside `approve`; the permissionless `withdrawRouterFees()` sends it to the router in a separate transaction. A blocklisted router stalls only that call. Confirm.
5. **Q-P2B-5 (R-CTO-4 step 3, I-11): the returned half of an approved deposit is pushed.**
   - R-CTO-4 says "return the rest of the deposit to the applicant"; I-11 says deposits are returned "as pull refunds". **Built:** pushed inside `approve`, per R-CTO-4. It is the launch token, which has no blocklist and cannot refuse a transfer to a non-zero address, so it cannot revert the approval. I-11's "pull refunds" is read as covering reject, expire and cancel. Confirm.
6. **Q-P2B-6 (R-CTO-4): lapsed applications left after an approval.**
   - **Built:** `approve` resolves only the approved application. Other applications of that token that had already lapsed stay PENDING until someone calls `expire` (permissionless). They hold their refund the whole time. Confirm that `approve` should not refund them itself.

## 9. Deviations from the spec

None from any stated rule. **One addition the spec does not list:** the per-token cap and its `TooManyApplications` refusal (Q-P2B-1), so that `cancelAll` stays bounded inside the registry's recovery paths. Builder choices inside what the spec leaves open:
- the names in §5;
- the constructor / `wire` split;
- global app ids;
- the per-asset pull balances and companion events (Q-P2B-2);
- `withdrawRouterFees` (Q-P2B-4);
- the setter bounds (Q-P2B-3).

## 10. Housekeeping

- **Nothing was deleted.**
- **Scratch is under `$TMPDIR`:** `p2b-mut/` (the backup, the mutant runner and its log) and `p2b-ci.log`. Drafts were written in the session scratchpad before being placed in the repo.
- **Lint:** `forge lint` is clean on the desk, its interface and the P2b tests. 5 `block-timestamp` annotations in the desk (day-scale windows); in the tests, `forge-lint` annotations (11, mostly `unsafe-typecast` and `erc20-unchecked-transfer` on test transfers) and local timestamp variables.
- No config changed. One commit on `portal9/p2-takeover-desk`. Nothing pushed. No other branch was touched.
