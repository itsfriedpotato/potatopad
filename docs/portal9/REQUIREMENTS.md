# Portal 9 requirements index

Source: `ARGUS_PORTAL9_PRD_FINAL_v2.14_2026-10-02.md` (v2.14; the R-ID set and levels are unchanged since v2.8, `tools/check-reqs` verifies it). Status comes from §0 (open items) and §13 (engineering status key).

**Count.** 115 R-IDs are defined in the spec. Counted with `grep -oE '\*\*R-[A-Z]+-[0-9]+[a-z]?' | sort -u`; every R-ID referenced anywhere in the spec is among them.

| Kind | Count |
|---|---|
| MUST | 112 |
| SHOULD | 1 (R-BSK-9) |
| REMOVED | 2 (R-ID-5, R-ID-6) |

Three MUSTs contain a sub-item at a lower level. Each is noted in its row:

- R-POR-13: the Permit2 witness path for non-USDC quotes ships in v1 at the builder's call (§0 #8, v2.11); without it those quotes launch through plain `launch()`.
- R-CR-7: `heartbeatBySig` is a SHOULD.
- R-QR-4: `CHAINED` routes are a MAY.

## How status is assigned

**Status** is the most restrictive status of any part of the requirement:

- **REMOVED**: deleted by the spec.
- **OPEN**: an item in §0 still needs an answer. That includes §0.2 items, where "the builder decides and reports it in the phase PR".
- **PROVISIONAL**: built as written, but the numbers or safety claims rest on model or fork evidence that P4 must reproduce (§0 item 12, §6.14, §13).
- **DECIDED**: everything else. Per §0: "Everything outside this list is decided."

The **Open parts** column says exactly what is open, so a row marked OPEN can still be built.

**Kind:**

- `on-chain`: a Foundry test in `contracts-portal9/test` can cite it.
- `OFF-CHAIN`: a monitor, the site, UI copy or an indexer (§8). v2.9 §12: these are tagged OFF-CHAIN, tested in the off-chain build, and **excluded from this repo's check** (`tools/check-reqs` leaves them out of MUST coverage and `--strict`). v2.9 names five: R-QR-4b, R-ID-11, R-CTO-7, R-CTO-8, R-BSK-8. R-BSK-9 (a SHOULD about delivery planning) carries the same tag.

**Blocked on:**

- `LV-qN`: question N of the six R-LV-1 questions for Redbullish (§0 item 1).
- `§0 #N`: item N of the spec's open-items list.

**Phase** follows §12's milestone table. "P1 (P4 proves)" marks R-HOOK-8 and R-HOOK-12: v2.9 §12 puts them in the P1 hook and has P4 prove them (answers P0 Q-PH-1). Later-phase contracts are mocks in P1 tests (v2.9).

`tools/check-reqs` parses the table below. Keep one row per R-ID and keep the column order.

| R-ID | Level | Contract | Phase | Status | Kind | Blocked on | Open parts / notes |
|---|---|---|---|---|---|---|---|
| R-POR-1 | MUST | ArgusV6Portal | P1 | DECIDED | on-chain | | No owner/admin; R-POR-11 setters are the only exception |
| R-POR-2 | MUST | ArgusV6Portal | P1 | DECIDED | on-chain | LV-q2 | If the vault takes per-launch terms they join `LaunchParams` |
| R-POR-3 | MUST | ArgusV6Portal | P1 | DECIDED | on-chain | | §5 step 3 "named errors per check": the builder names them in P1 (v2.9 header, "Names the spec does not give") |
| R-POR-4 | MUST | ArgusV6Portal | P1 | DECIDED | on-chain | LV-q2 | Vault terms would join `termsHash` |
| R-POR-5 | MUST | ArgusV6Portal | P1 | DECIDED | on-chain | | |
| R-POR-6 | MUST | ArgusV6Portal | P1 | DECIDED | on-chain | | |
| R-POR-7 | MUST | ArgusV6Portal, ArgusV6TaxHook | P1 | DECIDED | on-chain | | |
| R-POR-8 | MUST | ArgusV6Portal | P1 | DECIDED | on-chain | LV-q5 | The LockVault address must exist at deploy |
| R-POR-9 | MUST | ArgusV6Portal | P1 | DECIDED | on-chain | | |
| R-POR-10 | MUST | ArgusV6Portal | P1 | DECIDED | on-chain | | `hookInitCodeHash(...)` args: builder names in P1 (v2.9 header) |
| R-POR-11 | MUST | ArgusV6Portal, factories | P1 | DECIDED | on-chain | | One-shot setter names: builder names in P1 (v2.9 header). v2.13 Q-D1/Q-D3 (R11): CreatorRegistry, TakeoverDesk and IdentityClaims take `deployer` as a constructor argument and expose `portal()`; the registry also `takeoverDesk()` / `identityClaims()`, the desk `registry()` (PORTAL9_P3_REPORT.md). The Portal's cross-check itself is P1d |
| R-POR-12 | MUST | ArgusV6Portal | P1 | DECIDED | on-chain | | CI gate `make sizes` (P0) |
| R-POR-13 | MUST | ArgusV6Portal | P1 | OPEN | on-chain | §0 #8 | v2.11 (C22) answered the scheme: USDC by EIP-3009 `receiveWithAuthorization` only, `nonce = launchDigest`, no `permit`, no standing-approval fallback; non-USDC by one Permit2 witness transfer (witness = `launchDigest`). Still open for the builder (P1d): whether the Permit2 path ships in v1 |
| R-HOOK-1 | MUST | ArgusV6TaxHook | P1 | DECIDED | on-chain | | Bits 0x28CC |
| R-HOOK-2 | MUST | ArgusV6TaxHook | P1 | DECIDED | on-chain | | |
| R-HOOK-2b | MUST | ArgusV6Fees, ArgusV6TaxHook, ArgusV6Portal | P1 | DECIDED | on-chain | | v2.9: the Portal's `feeBounds()` view. P1a: `ArgusV6Fees` library built and tested; hook/Portal/terms-hash sides land with those contracts |
| R-HOOK-3 | MUST | ArgusV6TaxHook | P1 | DECIDED | on-chain | | |
| R-HOOK-4 | MUST | ArgusV6TaxHook | P1 | DECIDED | on-chain | | |
| R-HOOK-5 | MUST | ArgusV6TaxHook | P1 | DECIDED | on-chain | | |
| R-HOOK-6 | MUST | ArgusV6TaxHook, ArgusV6Token | P1 | DECIDED | on-chain | | v2.11 (P1b Q-B6): no accrual on a zero or dust fee (P1c hook) |
| R-HOOK-7 | MUST | ArgusV6TaxHook | P1 | DECIDED | on-chain | | |
| R-HOOK-8 | MUST | ArgusV6TaxHook | P1 (P4 proves) | OPEN | on-chain | §0 #6, §0 #12 | E1e gas < 5k is measured at P1 (OPEN). `MAX_STEP` 10 is PROVISIONAL (E1a) |
| R-HOOK-9 | MUST | ArgusV6TaxHook | P1 | DECIDED | on-chain | | |
| R-HOOK-10 | MUST | ArgusV6TaxHook | P1 | DECIDED | on-chain | | D4: include |
| R-HOOK-11 | MUST | ArgusV6TaxHook | P1 | DECIDED | on-chain | | Portal 8 names kept: `PartialFill`, `InvalidAmount`, `ExactOutputInSnipeWindow` |
| R-HOOK-12 | MUST | ArgusV6TaxHook | P1 (P4 proves) | DECIDED | on-chain | | E1j, a deployment condition |
| R-TOK-1 | MUST | ArgusV6Token | P1 | DECIDED | on-chain | | v2.11 (P1b Q-B1): reads its Portal from the deploying TokenFactory's `portal()`, as built |
| R-TOK-2 | MUST | ArgusV6Token | P1 | DECIDED | on-chain | | |
| R-TOK-3 | MUST | ArgusV6Token | P1 | DECIDED | on-chain | | |
| R-TOK-4 | MUST | ArgusV6Token | P1 | DECIDED | on-chain | LV-q4 | Vault exclusion from dividends is frozen at launch |
| R-TOK-5 | MUST | ArgusV6Token, ArgusV6LineControl | P1 | DECIDED | on-chain | | |
| R-TOK-6 | MUST | ArgusV6Token | P1 | DECIDED | on-chain | | v2.11 (P1b Q-B2): `bindHook` takes LineControl and checks its bound parts are excluded; the Portal checks the rest of §5 step 6, as built |
| R-ESC-1 | MUST | ArgusV6Escrow | P1 | DECIDED | on-chain | | |
| R-ESC-2 | MUST | ArgusV6Escrow | P1 | OPEN | on-chain | §0 #9 | E3b burn-then-take fork test on Arc's PoolManager (P1) |
| R-ESC-3 | MUST | ArgusV6Escrow | P1 | DECIDED | on-chain | | v2.11 (P1b Q-B10): `TreasuryPushed(0, 0)` when nothing is owed; also pushes the dividend surplus (R-ESC-9), with `DividendSurplusPushed` |
| R-ESC-4 | MUST | ArgusV6Escrow | P1 | DECIDED | on-chain | | Modes depend on CreatorRegistry (P2) |
| R-ESC-5 | MUST | ArgusV6Escrow | P1 | DECIDED | on-chain | | v2.11, built in the P1b fixes: identity carry per identity key (Q-B4); `recoverClosedLeg` for a closed epoch's leg address, CreatorRegistry-only (Q-B5; the Safe-only entry is P2); closed-epoch claims pay but are not activity (Q-B3) |
| R-ESC-6 | MUST | ArgusV6Escrow | P1 | DECIDED | on-chain | | v2.11 (P1b Q-B9): a zero-owed claim succeeds, returns 0 and emits, as built in P1b |
| R-ESC-7 | MUST | ArgusV6Escrow | P1 | DECIDED | on-chain | | Exercised by the lane executor (P4) |
| R-ESC-8 | MUST | ArgusV6Escrow | P1 | DECIDED | on-chain | | |
| R-ESC-9 | MUST | ArgusV6Escrow | P1 | DECIDED | on-chain | | v2.11 (P1b Q-B7), built in the P1b fixes: the dividend share of un-accrued income (`dividendSurplusOwed`) goes to the router through `pushTreasury`; `dividendSurplusPaid` is a paid term of the R-ESC-1 identity |
| R-LCK-1 | MUST | ArgusV6Locker | P1 | DECIDED | on-chain | | v2.11 (P1b Q-B11): adds settle from the PositionManager's balance; no token approvals, as built |
| R-LCK-2 | MUST | ArgusV6Locker | P1 | DECIDED | on-chain | | |
| R-FAC-1 | MUST | TokenFactory, PartsFactory, HookFactory | P1 | DECIDED | on-chain | | |
| R-FAC-2 | MUST | TokenFactory, PartsFactory, HookFactory | P1 | DECIDED | on-chain | | |
| R-FAC-3 | MUST | TokenFactory, PartsFactory, HookFactory | P1 | DECIDED | on-chain | | Getter names: builder names in P1 (v2.9 header) |
| R-LC-1 | MUST | ArgusV6LineControl | P1 | DECIDED | on-chain | | |
| R-LC-2 | MUST | ArgusV6LineControl | P1 | DECIDED | on-chain | | |
| R-LC-3 | MUST | ArgusV6LineControl | P1 | DECIDED | on-chain | | |
| R-LC-4 | MUST | ArgusV6LineControl | P1 | DECIDED | on-chain | | P1a named the events (PORTAL9_P1A_REPORT.md) |
| R-LC-5 | MUST | ArgusV6LineControl | P1 | DECIDED | on-chain | | |
| R-QR-1 | MUST | ArgusV6QuoteRegistry | P1 | DECIDED | on-chain | | |
| R-QR-2 | MUST | ArgusV6QuoteRegistry | P1 | DECIDED | on-chain | | v2.10: `setRevoked(quote, bool)`, reversible (built in the P1a fixes); add-only setters emit the new value only |
| R-QR-3 | MUST | ArgusV6QuoteRegistry, pool readers | P1 | OPEN | on-chain | §0 #10b | **v2.11 (dev review C23), built:** gas cap default **150,000** per pool read + 10,000 overhead, and the §7 row "Set the price-read gas cap": Safe-only `setPriceReadGasCap(newCap)` within [120,000, 500,000], instant, `PriceReadGasCapSet(old, new)`; the `gasleft()` guard uses the current cap (`priceReadGasCap`). The v2.10 fixed 120,000 is withdrawn. v2.10 also answered: price venue kinds are open (Safe registers a kind with its reader; built in the P1a fixes), two-pool value rule, v4 per-read liquidity check, USDC-only counter-asset, venue withdrawal affects new registrations only. Still open, and the only reason this row is OPEN: §0 #10b, per-pool `twapWindow` / `minLiquidity` deploy values (builder proposes, M approves, before P7). No contract change depends on it |
| R-QR-4 | MUST | ArgusV6QuoteRegistry, pool readers | P1 | DECIDED | on-chain | §0 #10b (deploy values only) | DEC-8 instant. `CHAINED` is MAY (not built in P1a: every initial route pairs directly with USDC). v2.9: readers in the §4.1 inventory; v4 pools registered by full PoolKey. v2.10: the `PriceVenue` enum is gone; kinds are `bytes32` ids registered with their reader. §0 #10b's per-pool values are deploy config, not code |
| R-QR-4b | MUST | liquidity monitor (§8) | P1 (parallel) | DECIDED | OFF-CHAIN | | v2.9 §12: excluded from this repo's check |
| R-QR-5 | MUST | ArgusV6QuoteRegistry | P1 | DECIDED | on-chain | | |
| R-QR-6 | MUST | ArgusV6QuoteRegistry | P1 | DECIDED | on-chain | | v2.10: no share multiplier (pool-only pricing prices the token itself) |
| R-QR-7 | MUST | ArgusV6QuoteRegistry | P1 | DECIDED | on-chain | | DEC-7. Basket composition in P2b |
| R-CR-1 | MUST | ArgusV6CreatorRegistry | P2 | DECIDED | on-chain | | P2a: built (`bind`; escrow read from the token at bind; provider check via `IArgusV6IdentityClaims.isProvider`); v2.14 (Q-P3-3): `bind` refuses an IDENTITY config whose key has migrated away (`identityClaims.migratedTo(key) != 0`), `IdentityMigrated(key)`; old and intermediate keys of a chain refused, final key binds (PORTAL9_P3_FIXES.md) |
| R-CR-1b | MUST | ArgusV6CreatorRegistry | P2 | DECIDED | on-chain | §0 #15 | DEC-2 decided; v2.9 §0 #15: the details are built as written and stay changeable on request before P2 exit. P2a: built; does not follow a closed-leg recovery (P2a Q-P2A-2, confirmed v2.12) |
| R-CR-2 | MUST | ArgusV6CreatorRegistry | P2 | DECIDED | on-chain | | P2a: built (no such function exists; selector-absence test) |
| R-CR-3 | MUST | ArgusV6CreatorRegistry | P2 | DECIDED | on-chain | LV-q3 | Effect on the vault's unlock recipient. P2a: built, `recoverLeg` + the v2.11 companion `recoverClosedLeg(token, epoch, legIndex, newAddress)`. v2.12 confirmed: a replacement already a leg (incl. its own) is refused (Q-P2A-5); the closed-leg companion moves neither `lastActive` nor the creator of record (Q-P2A-2) |
| R-CR-3b | MUST | ArgusV6CreatorRegistry | P2 | DECIDED | on-chain | LV-q3 | P2a: built. v2.12 confirmed: valid through `requestedAt + 7 days` inclusive (Q-P2A-9); duplicate refused (Q-P2A-5) |
| R-CR-4 | MUST | ArgusV6CreatorRegistry | P2 | DECIDED | on-chain | LV-q3 | P2a: built (TakeoverDesk mocked until R6). v2.12 confirmed: no `cancelAll`, refuses a reserved winner (Q-P2A-6); `oldPayeesHash = keccak256(abi.encode(payeesOf, identityKeyOf))` before the change (Q-P2A-11) |
| R-CR-5 | MUST | ArgusV6CreatorRegistry | P2 | DECIDED | on-chain | | Write-path names: builder names in P2 (v2.9 header). P2a: `reassignIdentity`, `migrateIdentity` (IdentityClaims mocked until P3). v2.12 (Q-P2A-1): migrate restarts the window |
| R-CR-6 | MUST | ArgusV6CreatorRegistry | P2 | DECIDED | on-chain | | P2a: built. v2.12 confirmed: `payeesOf` empty on IDENTITY (Q-P2A-10); identity key `abi.encode` (Q-P2A-3) |
| R-CR-7 | MUST | ArgusV6CreatorRegistry, ArgusV6Escrow | P2 | PROVISIONAL | on-chain | §0 #11 | `heartbeatBySig` SHOULD ships if size and gas allow (CTO-C). The rest is decided. P2a: built, `heartbeatBySig` included (PORTAL9_P2A_REPORT.md §4); identity activity via `markIdentityActive`. v2.12: migrate restarts `lastActive` (Q-P2A-1, built); current identity only (Q-P2A-4, confirmed); a closed-leg recovery does not move it (Q-P2A-2) |
| R-ID-1 | MUST | ArgusV6IdentityClaims | P3 | DECIDED | on-chain | | DEC-5: x + github at launch. Other providers wait on app reviews (§0 #16). P3: built; add-only `addProvider`, seeded `x` / `github` (ASCII left-aligned bytes32); key `abi.encode` (`identityKey`); v2.14 (Q-P3-7): provider id = ASCII name left-aligned in `bytes32`; app-scoped ids must fit 32 bytes (confirmed) |
| R-ID-2 | MUST | ArgusV6IdentityClaims | P3 | OPEN | on-chain | §0 #16 | x/github decided. TikTok `union_id` eligibility not confirmed. Verify id fields at build time. P3: subjects are opaque uint256 on-chain; the encoding is the signers' (vector in the P3 report) |
| R-ID-3 | MUST | ArgusV6IdentityClaims | P3 | OPEN | on-chain | §0 #3 | Contract decided (2-of-3). Signer owners and infrastructure OPEN (ID1). P3: built; `setSignerSet` (whole set, ascending, 2 ≤ m ≤ n ≤ 7), `setPaused`; exactly `threshold` ECDSA sigs, ascending; EIP-712 domain, typehash and test vectors in PORTAL9_P3_REPORT.md §4; set empty at deploy; v2.14: empty at deploy confirmed, the Safe's `setSignerSet` (3 signers, threshold 2) runs before launches unpause (Q-P3-6); exactly `threshold` signatures, more refused (Q-P3-5, confirmed) |
| R-ID-4 | MUST | ArgusV6IdentityClaims | P3 | DECIDED | on-chain | | P3: built; one PoolManager unlock per claim (R-ESC-2); `claimedFrom` only for the token's current identity (Q-P3-4); gas in the P3 report; v2.14: Q-P3-4, Q-P3-12, Q-P3-14 confirmed; `MAX_TOKENS_PER_CLAIM` = 50, ceiling ≤ 15M gas for 50 under via-IR (Q-P3-10; measured in PORTAL9_P3_FIXES.md) |
| R-ID-5 | — | ArgusV6IdentityClaims | — | REMOVED | — | | v2.4: queue, caps and limits removed |
| R-ID-6 | — | ArgusV6IdentityClaims | — | REMOVED | — | | v2.4: no price reads in claims |
| R-ID-7 | MUST | ArgusV6IdentityClaims | P3 | DECIDED | on-chain | LV-q3 | P3: built (`reassign`; FQ-B1 list `carryTokensOf` / `carryKeysOf`); v2.14 (Q-P3-4): `claimedFrom` set only by the token's current identity (confirmed) |
| R-ID-8 | MUST | ArgusV6IdentityClaims | P3 | DECIDED | on-chain | LV-q3 | Pagination parameters: builder names in P3 (v2.9 header). P3: `migrateIdentity` (O(1) record, inherited balances) + `migrateTokens(oldKey, tokens[])` (paginated remap). FQ-B1 carry moves by claim right, no escrow entry (Q-P3-1); v2.14: Q-P3-1 accepted as built (incl. carry on tokens CTO'd away); `migrateTokens` stays Safe-only (Q-P3-2); `MAX_CARRIED_FROM` = 4 (Q-P3-11); a migrated-away key cannot be bound to a new launch (R-CR-1, Q-P3-3) |
| R-ID-9 | MUST | ArgusV6IdentityClaims, ArgusV6Escrow | P3 | DECIDED | on-chain | | P3: built; plus `emergencySweepIdentity(token, key, to)` for keys IdentityClaims never saw (CTO'd); v2.14 (Q-P3-8): `emergencySweepIdentity` confirmed |
| R-ID-10 | MUST | ArgusV6IdentityClaims | P3 | DECIDED | on-chain | | Event parameter lists: builder names in P3 (v2.9 header). P3: built; plus `Wired(registry, portal)`; v2.14 (Q-P3-13): a zero-amount claim emits `Claimed(…, 0)` and counts as activity (confirmed) |
| R-ID-11 | MUST | claim monitor (§8.2) | P3 | OPEN | OFF-CHAIN | §0 #3 | Monitor owner and infrastructure. v2.9 §12: excluded from this repo's check |
| R-CTO-1 | MUST | ArgusV6TakeoverDesk | P2 | DECIDED | on-chain | | P2b: built; write surface checked by state-diff recording in a unit test and an invariant |
| R-CTO-2 | MUST | ArgusV6TakeoverDesk | P2 | DECIDED | on-chain | | P2b: built; setters `setHoldBps`, `setBurnBps`, `setFee`, `setLapse`, `setMinAge`, `setInactivityWindow` (old/new events). v2.13 (Q-P2B-3): bounds inactivityWindow 3–30 d, minAge 0–7 d, minAge + 1 d ≤ lapse ≤ 60 d, holdBps 100–2,000, burnBps ≤ holdBps, fee ≤ 5,000 USDC; `MAX_PENDING_PER_TOKEN` = 10 (Q-P2B-1) (PORTAL9_P3_REPORT.md Part A); v2.14 (Q-P3-9): `lapse ≥ minAge + 1 day` checked from both setters (confirmed) |
| R-CTO-3 | MUST | ArgusV6TakeoverDesk | P2 | DECIDED | on-chain | | v2.9: `applyForTakeover` (declared in IArgusV6TakeoverDesk, P1a). P2b: built; at most `MAX_PENDING_PER_TOKEN` = 10 unresolved applications per token (Q-P2B-1) |
| R-CTO-4 | MUST | ArgusV6TakeoverDesk | P2 | DECIDED | on-chain | | v2.9: the error is `PayeeStillActive` (declared, P1a). P2b: built; the router's fee is paid by the permissionless `withdrawRouterFees` (Q-P2B-4) |
| R-CTO-5 | MUST | ArgusV6TakeoverDesk | P2 | DECIDED | on-chain | | P2b: built; pull balances per (applicant, asset); `withdrawRefund()` pays all, `withdrawRefundToken(asset)` one (Q-P2B-2) |
| R-CTO-6 | MUST | ArgusV6TakeoverDesk | P2 | DECIDED | on-chain | | P2b: built (no early-withdrawal entry point) |
| R-CTO-6b | MUST | ArgusV6TakeoverDesk, ArgusV6CreatorRegistry | P2 | DECIDED | on-chain | | P2b: built; `Cancelled(token, appId)` added. v2.13 (Q-P2B-2): `RefundCredited` / `RefundWithdrawn(applicant, asset, amount)`; the `RefundAsset*` companions removed |
| R-CTO-7 | MUST | CTO monitor and Safe policy (§8.3) | P2 (parallel) | DECIDED | OFF-CHAIN | | v2.9 §12: excluded from this repo's check |
| R-CTO-8 | MUST | site UI copy (§8.1) | P2 (parallel) | DECIDED | OFF-CHAIN | | v2.9 §12: excluded from this repo's check |
| R-FR-1 | MUST | ArgusV6FeeRouter | P1 | DECIDED | on-chain | | |
| R-FR-2 | MUST | ArgusV6FeeRouter | P1 | DECIDED | on-chain | | |
| R-FR-3 | MUST | ArgusV6FeeRouter | P1 | DECIDED | on-chain | | §0 #10 / X1 **answered (v2.10)**: `buybackBps` 0–10,000, not narrowed, as built in P1a |
| R-FR-4 | MUST | ArgusV6FeeRouter | P1 | DECIDED | on-chain | | P1a named the events (PORTAL9_P1A_REPORT.md) |
| R-LV-1 | MUST | Lock vault (Redbullish) / IArgusLockVault | interface frozen before P4 exit; P6 audit; P7 deploy | OPEN | on-chain | LV-q1…q6, §0 #1 | Placeholder `IArgusLockVault` and `MockLockVault` until Redbullish's interface lands. v2.9: Redbullish expected to build it; if not, this line builds it to the same interface as its own phase before P6. P1–P3 do not wait |
| R-EX-0 | MUST | ArgusV6LaneExecutor | P4 | OPEN | on-chain | §0 #5, §0 #12, LV-q1 | Fit under 24,000 bytes or use the F5 two-contract fallback (builder). E1g PROVISIONAL |
| R-EX-1 | MUST | ArgusV6LaneExecutor | P4 | PROVISIONAL | on-chain | | §6.14 intro: every parameter and safety claim is PROVISIONAL |
| R-EX-2 | MUST | ArgusV6LaneExecutor | P4 | PROVISIONAL | on-chain | §0 #12 | `MAX_STEP` 10, `MAX_MOVE` 100, `K` 10, `MIN_FILL_BPS` 5,000, `minCrankRaw` ~$1, `CAP` θ/2 per 1,200 blocks. DEC-1 = C decided |
| R-EX-3 | MUST | ArgusV6LaneExecutor | P4 | PROVISIONAL | on-chain | | |
| R-EX-4 | MUST | ArgusV6LaneExecutor, ArgusV6Locker | P4 | PROVISIONAL | on-chain | | |
| R-EX-5 | MUST | ArgusV6LaneExecutor | P4 | PROVISIONAL | on-chain | LV-q6 | |
| R-MCAP-1 | MUST | ArgusV6Portal | P1 | DECIDED | on-chain | | MC-1: $2,500 / $45,000 |
| R-MCAP-2 | MUST | ArgusV6Portal | P1 (+P2b baskets) | DECIDED | on-chain | | |
| R-MCAP-3 | MUST | ArgusV6TaxHook | P1 | DECIDED | on-chain | | Option (B) live USD; spec is R-MCAP-7 |
| R-MCAP-4 | MUST | ArgusV6TaxHook | P1 | DECIDED | on-chain | | MC-3: flag only |
| R-MCAP-5 | MUST | ArgusV6QuoteRegistry | P1 | DECIDED | on-chain | | |
| R-MCAP-6 | MUST | ArgusV6Portal, ArgusV6TaxHook | P1 (+P2b baskets) | DECIDED | on-chain | | |
| R-MCAP-7 | MUST | ArgusV6TaxHook, ArgusV6QuoteRegistry | P1 | DECIDED | on-chain | | DEC-3: refresh ~120 / ~1,200 blocks |
| R-BSK-1 | MUST | ArgusV6Basket | P2b | OPEN | on-chain | §0 #14 | BSK-2 (fixed vs rebalanced) and the engineering cap on constituents |
| R-BSK-2 | MUST | ArgusV6BasketFactory | P2b | DECIDED | on-chain | | BSK-1: Safe-created only |
| R-BSK-3 | MUST | ArgusV6QuoteRegistry | P2b | DECIDED | on-chain | | |
| R-BSK-4 | MUST | ArgusV6Basket, launch pools | P2b | DECIDED | on-chain | | |
| R-BSK-5 | MUST | ArgusV6Zap | P2b | DECIDED | on-chain | | Entry points: builder names in P2b (v2.9 header) |
| R-BSK-6 | MUST | ArgusV6FeeRouter | P2b | DECIDED | on-chain | | BSK-4 |
| R-BSK-7 | MUST | ArgusV6Basket (disclosure) | P2b | DECIDED | on-chain | | Accepted risk; disclosure |
| R-BSK-8 | MUST | indexers and site (§8) | P2b | DECIDED | OFF-CHAIN | | v2.9 §12: excluded from this repo's check |
| R-BSK-9 | SHOULD | delivery plan | P2b | DECIDED | OFF-CHAIN | | Phase and audit scoping (a SHOULD: outside the MUST check regardless) |
