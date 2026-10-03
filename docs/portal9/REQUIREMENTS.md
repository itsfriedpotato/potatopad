# Portal 9 requirements index

Source: `ARGUS_PORTAL9_PRD_FINAL_v2.20_2026-10-03.md` (v2.20; the R-ID set and levels are unchanged since v2.8, `tools/check-reqs` verifies it). Status comes from §0 (open items) and §13 (engineering status key).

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
| R-POR-1 | MUST | ArgusV6Portal | P1 | DECIDED | on-chain | | No owner/admin; R-POR-11 setters are the only exception. Built P1d (R7): the one-shot `wire` is the only non-launch entry |
| R-POR-2 | MUST | ArgusV6Portal | P1 | DECIDED | on-chain | LV-q2 | If the vault takes per-launch terms they join `LaunchParams`. Built P1d: `LaunchParams` unchanged |
| R-POR-3 | MUST | ArgusV6Portal | P1 | DECIDED | on-chain | | §5 step 3 "named errors per check": named in P1d (PORTAL9_P1D1_REPORT.md). Built P1d: steps 0-3 in order, then step 5's `HookMismatch` and step 11's `SeedTooExpensive`, all before any deploy |
| R-POR-4 | MUST | ArgusV6Portal | P1 | DECIDED | on-chain | LV-q2 | Vault terms would join `termsHash`. Built P1d: every snapshotted value hashed. P2b: `basketCompositionHash` = `quoteRegistry.basketCompositionHash(quote)` (0 for TOKEN); a basket's `priceSourceHash` is live over its constituents' price sources |
| R-POR-5 | MUST | ArgusV6Portal | P1 | DECIDED | on-chain | | Built P1d |
| R-POR-6 | MUST | ArgusV6Portal | P1 | DECIDED | on-chain | | Built P1d: 1 cent on every quote, rounded up, from `msg.sender` only |
| R-POR-7 | MUST | ArgusV6Portal, ArgusV6TaxHook | P1 | DECIDED | on-chain | | Hook side P1c; Portal side (SEED / OPENING swaps) P1d |
| R-POR-8 | MUST | ArgusV6Portal | P1 | DECIDED | on-chain | LV-q5 | The LockVault address must exist at deploy. Built P1d; v2.12 in-flight answer built. P1d-2 (v2.13): launch parts reserved line-wide (`isLaunchPart` at step 13 + `isPortal9Launch`, Q-D10); baskets = `basketFactory.isBasket(addr)` (Q-D2). P2b: the real `ArgusV6BasketFactory.isBasket` (every basket it ever created) and the real Zap, reserved on the Arc fork; R11c: line-wide reservation proven through the REAL registry (recover / request / reassign target) and desk (applicant) for every part of another launch (PORTAL9_P23_INTEGRATION.md) |
| R-POR-9 | MUST | ArgusV6Portal | P1 | DECIDED | on-chain | | Built P1d |
| R-POR-10 | MUST | ArgusV6Portal | P1 | DECIDED | on-chain | | Built P1d: `hookInitCodeHash(creator, partsSalt, quote, buyTaxBps, sellTaxBps)`. P1d-2: `launches(token).positionId` = the locker's position, NFT owned by the locker (tested) |
| R-POR-11 | MUST | ArgusV6Portal, factories | P1 | DECIDED | on-chain | | One-shot setter names: builder names in P1 (v2.9 header). v2.13 Q-D1/Q-D3 (R11): CreatorRegistry, TakeoverDesk and IdentityClaims take `deployer` as a constructor argument and expose `portal()`; the registry also `takeoverDesk()` / `identityClaims()`, the desk `registry()` (PORTAL9_P3_REPORT.md). The Portal's cross-check itself is P1d; Built P1d: Portal `wire(PortalWiring)`, factories `setPortal`. P1d-2 (v2.13 Q-D3): the full cross-check (IdentityClaims `portal()`, registry `takeoverDesk()`/`identityClaims()`, desk `registry()`, executor `lockVault()`, BasketFactory/Zap non-zero + an `isBasket` probe); R11c: the cross-check passes against the REAL CreatorRegistry, TakeoverDesk and IdentityClaims, deployed in §10 order through a CREATE2 deployer with the explicit deployer argument; one negative per real counterpart (PORTAL9_P23_INTEGRATION.md); R10c: the cross-check passes against the real lane executor (CREATE2-deployed, explicit `deployer`); a wrong vault is refused (`WiringMismatch(executor)`) |
| R-POR-12 | MUST | ArgusV6Portal | P1 | DECIDED | on-chain | | CI gate `make sizes` (P0). P1d-2 (v2.13): via-IR frozen; Portal 22,191 bytes (margin 1,809 >= 1,500) with the digest / EIP-3009 / Permit2 building in `ArgusV6LaunchMath`; `isReservedQuoteSide` not needed |
| R-POR-13 | MUST | ArgusV6Portal | P1 | OPEN | on-chain | §0 #8 | P1d-2 (R8): built. USDC by EIP-3009 `receiveWithAuthorization` (bytes form) only, `nonce = launchDigest`; non-USDC by one Permit2 witness transfer (batch with the USDC fee). The Permit2 path ships (margin held). PORTAL9_P1D2_REPORT.md; R11c: `launchWithPermit` (EIP-3009) binds WALLET, SPLIT(10) and IDENTITY in the REAL registry with the signer as creator of record |
| R-HOOK-1 | MUST | ArgusV6TaxHook | P1 | DECIDED | on-chain | | Bits 0x28CC. Built P1c (`ArgusV6TaxHook`). P1d-2: the front end's offline miner `tools/mine-hook-salt` (`script/HookSaltMiner.sol`, also the tests' miner) |
| R-HOOK-2 | MUST | ArgusV6TaxHook | P1 | DECIDED | on-chain | | Built P1c: `pips = legBps * 100`; LP fee overridden to 0 |
| R-HOOK-2b | MUST | ArgusV6Fees, ArgusV6TaxHook, ArgusV6Portal | P1 | DECIDED | on-chain | | v2.9: the Portal's `feeBounds()` view. P1a: `ArgusV6Fees`. P1c: the hook constructor check and `ArgusV6FeeMath` (pip bounds derived from `ArgusV6Fees`); the 4-shape x 2-ordering x 6/8/18-decimal test. Portal / terms-hash sides land in P1d |
| R-HOOK-3 | MUST | ArgusV6TaxHook | P1 | DECIDED | on-chain | | Built P1c: two 6909 mints per fee, never `take` |
| R-HOOK-4 | MUST | ArgusV6TaxHook | P1 | DECIDED | on-chain | | Built P1c. v2.12 (P1c Q-C1), fixed P1c: a snipe-listed origin is SURCHARGE-ONLY from launchBlock + 1 only while the 3-second window is live, public after it |
| R-HOOK-5 | MUST | ArgusV6TaxHook | P1 | DECIDED | on-chain | | Built P1c (Portal 8 schedule) |
| R-HOOK-6 | MUST | ArgusV6TaxHook, ArgusV6Token | P1 | DECIDED | on-chain | | v2.11 (P1b Q-B6), built P1c: accrual only when the slice `fee x dsb / 10,000` is non-zero (the dust floor). v2.12 (P1c Q-C2): that is the dust floor; the residue (treasury 0, dividends 100%, zero eligible supply, retired carry >= 1 wei) is accepted, bounded by `min(reclassified, fee)`. Q-C6: the initial `refTick` write keys on `sender == portal` (built) |
| R-HOOK-7 | MUST | ArgusV6TaxHook | P1 | DECIDED | on-chain | | Built P1c: public class only. v2.12 (Q-C1): a snipe-listed origin is excluded only while the surcharge window is live; after it, its swaps refresh and latch like anyone's |
| R-HOOK-8 | MUST | ArgusV6TaxHook | P1 (P4 proves) | OPEN | on-chain | §0 #6, §0 #12 | Built P1c; v2.12 (Q-C6) confirms the initial write keys on `sender == portal`. E1e measured: **657 gas** on the first swap of a block (target < 5k); later swaps in a block 0. Still OPEN on §0 #12: `MAX_STEP` 10 is PROVISIONAL (E1a), proven in P4. R10: held under the whole P4b attack suite (≤ 10 ticks per block on every crank); `MAX_STEP` 10 confirmed (P4B report §6, §7). v2.17 (§0.9 R10c Q2): `MAX_STEP` 10 DECIDED (E1a). |
| R-HOOK-9 | MUST | ArgusV6TaxHook | P1 | DECIDED | on-chain | | Built P1c |
| R-HOOK-10 | MUST | ArgusV6TaxHook | P1 | DECIDED | on-chain | | D4: include. Built P1c |
| R-HOOK-11 | MUST | ArgusV6TaxHook | P1 | DECIDED | on-chain | | Portal 8 names kept: `PartialFill`, `InvalidAmount`, `ExactOutputInSnipeWindow`. Built P1c; the lane executor skips the fill asserts |
| R-HOOK-12 | MUST | ArgusV6TaxHook | P1 (P4 proves) | DECIDED | on-chain | | E1j, a deployment condition. Built P1c; fork-tested on Arc's PositionManager; P4 proves it with the attack suite. R10: every outside add refused under attack; gate-off JIT profits at 1%/10% after 70 blocks (P4B report §3, §7) |
| R-TOK-1 | MUST | ArgusV6Token | P1 | DECIDED | on-chain | | v2.11 (P1b Q-B1): reads its Portal from the deploying TokenFactory's `portal()`, as built |
| R-TOK-2 | MUST | ArgusV6Token | P1 | DECIDED | on-chain | | |
| R-TOK-3 | MUST | ArgusV6Token | P1 | DECIDED | on-chain | | |
| R-TOK-4 | MUST | ArgusV6Token | P1 | DECIDED | on-chain | LV-q4 | Vault exclusion from dividends is frozen at launch. v2.19 (R15a Q2, ESCROW-03): the constructor also excludes the token's own address, built R15b (`test_ESCROW03_tokensAtTokenAddressEarnNothing`, `test_ESCROW03_tokenSelfAddressDividends`); the token's init-code hash changed |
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
| R-FAC-1 | MUST | TokenFactory, PartsFactory, HookFactory | P1 | DECIDED | on-chain | | Built P1d |
| R-FAC-2 | MUST | TokenFactory, PartsFactory, HookFactory | P1 | DECIDED | on-chain | | Built P1d |
| R-FAC-3 | MUST | TokenFactory, PartsFactory, HookFactory | P1 | DECIDED | on-chain | | Built P1d: `tokenInitCodeHash`, `escrowInitCodeHash`, `lockerInitCodeHash`, `hookInitCodeHash` |
| R-LC-1 | MUST | ArgusV6LineControl | P1 | DECIDED | on-chain | | |
| R-LC-2 | MUST | ArgusV6LineControl | P1 | DECIDED | on-chain | | |
| R-LC-3 | MUST | ArgusV6LineControl | P1 | DECIDED | on-chain | | |
| R-LC-4 | MUST | ArgusV6LineControl | P1 | DECIDED | on-chain | | P1a named the events (PORTAL9_P1A_REPORT.md) |
| R-LC-5 | MUST | ArgusV6LineControl | P1 | DECIDED | on-chain | | |
| R-QR-1 | MUST | ArgusV6QuoteRegistry | P1 | DECIDED | on-chain | | P2b: kind BASKET admitted only by the BasketFactory (`admitBasket`; `admitQuote(BASKET)` reverts `BasketViaFactoryOnly`; a created basket can never be admitted as TOKEN) |
| R-QR-2 | MUST | ArgusV6QuoteRegistry | P1 | DECIDED | on-chain | | v2.10: `setRevoked(quote, bool)`, reversible (built in the P1a fixes); add-only setters emit the new value only |
| R-QR-3 | MUST | ArgusV6QuoteRegistry, pool readers | P1 | OPEN | on-chain | §0 #10b | **v2.11 (dev review C23), built:** gas cap default **150,000** per pool read + 10,000 overhead, and the §7 row "Set the price-read gas cap": Safe-only `setPriceReadGasCap(newCap)` within [120,000, 500,000], instant, `PriceReadGasCapSet(old, new)`; the `gasleft()` guard uses the current cap (`priceReadGasCap`). The v2.10 fixed 120,000 is withdrawn. v2.10 also answered: price venue kinds are open (Safe registers a kind with its reader; built in the P1a fixes), two-pool value rule, v4 per-read liquidity check, USDC-only counter-asset, venue withdrawal affects new registrations only. Still open, and the only reason this row is OPEN: §0 #10b, per-pool `twapWindow` / `minLiquidity` deploy values (builder proposes, M approves, before P7). No contract change depends on it |
| R-QR-4 | MUST | ArgusV6QuoteRegistry, pool readers | P1 | DECIDED | on-chain | §0 #10b (deploy values only) | DEC-8 instant. `CHAINED` is MAY (not built in P1a: every initial route pairs directly with USDC). v2.9: readers in the §4.1 inventory; v4 pools registered by full PoolKey. v2.10: the `PriceVenue` enum is gone; kinds are `bytes32` ids registered with their reader. §0 #10b's per-pool values are deploy config, not code |
| R-QR-4b | MUST | liquidity monitor (§8) | P1 (parallel) | DECIDED | OFF-CHAIN | | v2.9 §12: excluded from this repo's check |
| R-QR-5 | MUST | ArgusV6QuoteRegistry | P1 | DECIDED | on-chain | | |
| R-QR-6 | MUST | ArgusV6QuoteRegistry | P1 | DECIDED | on-chain | | v2.10: no share multiplier (pool-only pricing prices the token itself) |
| R-QR-7 | MUST | ArgusV6QuoteRegistry | P1 | DECIDED | on-chain | | DEC-7. P2b: a basket's shared price is composed on every call from its constituents' shared prices, each under the R-QR-7 rule; no basket price is stored |
| R-CR-1 | MUST | ArgusV6CreatorRegistry | P2 | DECIDED | on-chain | | P2a: built (`bind`; escrow read from the token at bind; provider check via `IArgusV6IdentityClaims.isProvider`); v2.14 (Q-P3-3): `bind` refuses an IDENTITY config whose key has migrated away (`identityClaims.migratedTo(key) != 0`), `IdentityMigrated(key)`; old and intermediate keys of a chain refused, final key binds (PORTAL9_P3_FIXES.md); R11c: bound by the REAL Portal in all three modes; a launch on a migrated-away key is refused at §5 step 9 (`IdentityMigrated`), ~10.3M gas burnt first (the Portal does not pre-check; PORTAL9_P23_INTEGRATION.md question) |
| R-CR-1b | MUST | ArgusV6CreatorRegistry | P2 | DECIDED | on-chain | §0 #15 | DEC-2 decided; v2.9 §0 #15: the details are built as written and stay changeable on request before P2 exit. P2a: built; does not follow a closed-leg recovery (P2a Q-P2A-2, confirmed v2.12) |
| R-CR-2 | MUST | ArgusV6CreatorRegistry | P2 | DECIDED | on-chain | | P2a: built (no such function exists; selector-absence test) |
| R-CR-3 | MUST | ArgusV6CreatorRegistry | P2 | DECIDED | on-chain | LV-q3 | Effect on the vault's unlock recipient. P2a: built, `recoverLeg` + the v2.11 companion `recoverClosedLeg(token, epoch, legIndex, newAddress)`. v2.12 confirmed: a replacement already a leg (incl. its own) is refused (Q-P2A-5); the closed-leg companion moves neither `lastActive` nor the creator of record (Q-P2A-2) |
| R-CR-3b | MUST | ArgusV6CreatorRegistry | P2 | DECIDED | on-chain | LV-q3 | P2a: built. v2.12 confirmed: valid through `requestedAt + 7 days` inclusive (Q-P2A-9); duplicate refused (Q-P2A-5) |
| R-CR-4 | MUST | ArgusV6CreatorRegistry | P2 | DECIDED | on-chain | LV-q3 | P2a: built (TakeoverDesk mocked until R6). v2.12 confirmed: no `cancelAll`, refuses a reserved winner (Q-P2A-6); `oldPayeesHash = keccak256(abi.encode(payeesOf, identityKeyOf))` before the change (Q-P2A-11) |
| R-CR-5 | MUST | ArgusV6CreatorRegistry | P2 | DECIDED | on-chain | | Write-path names: builder names in P2 (v2.9 header). P2a: `reassignIdentity`, `migrateIdentity` (IdentityClaims mocked until P3). v2.12 (Q-P2A-1): migrate restarts the window |
| R-CR-6 | MUST | ArgusV6CreatorRegistry | P2 | DECIDED | on-chain | | P2a: built. v2.12 confirmed: `payeesOf` empty on IDENTITY (Q-P2A-10); identity key `abi.encode` (Q-P2A-3) |
| R-CR-7 | MUST | ArgusV6CreatorRegistry, ArgusV6Escrow | P2 | PROVISIONAL | on-chain | §0 #11 | `heartbeatBySig` SHOULD ships if size and gas allow (CTO-C). The rest is decided. P2a: built, `heartbeatBySig` included (PORTAL9_P2A_REPORT.md §4); identity activity via `markIdentityActive`. v2.12: migrate restarts `lastActive` (Q-P2A-1, built); current identity only (Q-P2A-4, confirmed); a closed-leg recovery does not move it (Q-P2A-2); R11c: end to end with the real hook and escrow (self-claim, creator-of-record claim, keeper claim, heartbeat, identity claim) |
| R-ID-1 | MUST | ArgusV6IdentityClaims | P3 | DECIDED | on-chain | | DEC-5: x + github at launch. Other providers wait on app reviews (§0 #16). P3: built; add-only `addProvider`, seeded `x` / `github` (ASCII left-aligned bytes32); key `abi.encode` (`identityKey`); v2.14 (Q-P3-7): provider id = ASCII name left-aligned in `bytes32`; app-scoped ids must fit 32 bytes (confirmed) |
| R-ID-2 | MUST | ArgusV6IdentityClaims | P3 | OPEN | on-chain | §0 #16 | x/github decided. TikTok `union_id` eligibility not confirmed. Verify id fields at build time. P3: subjects are opaque uint256 on-chain; the encoding is the signers' (vector in the P3 report) |
| R-ID-3 | MUST | ArgusV6IdentityClaims | P3 | OPEN | on-chain | §0 #3 | Contract decided (2-of-3). Signer owners and infrastructure OPEN (ID1). P3: built; `setSignerSet` (whole set, ascending, 2 ≤ m ≤ n ≤ 7), `setPaused`; exactly `threshold` ECDSA sigs, ascending; EIP-712 domain, typehash and test vectors in PORTAL9_P3_REPORT.md §4; set empty at deploy; v2.14: empty at deploy confirmed, the Safe's `setSignerSet` (3 signers, threshold 2) runs before launches unpause (Q-P3-6); exactly `threshold` signatures, more refused (Q-P3-5, confirmed) |
| R-ID-4 | MUST | ArgusV6IdentityClaims | P3 | DECIDED | on-chain | | P3: built; one PoolManager unlock per claim (R-ESC-2); `claimedFrom` only for the token's current identity (Q-P3-4); gas in the P3 report; v2.14: Q-P3-4, Q-P3-12, Q-P3-14 confirmed; `MAX_TOKENS_PER_CLAIM` = 50, ceiling ≤ 15M gas for 50 under via-IR (Q-P3-10; measured in PORTAL9_P3_FIXES.md); R11c: 50 REAL launches in one claim = 6,191,254 gas via-IR (P3 fixture: 8,777,141) |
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
| R-CTO-4 | MUST | ArgusV6TakeoverDesk | P2 | DECIDED | on-chain | | v2.9: the error is `PayeeStillActive` (declared, P1a). P2b: built; the router's fee is paid by the permissionless `withdrawRouterFees` (Q-P2B-4); R11c: full and contested CTO through the REAL desk, registry and escrow on real launches |
| R-CTO-5 | MUST | ArgusV6TakeoverDesk | P2 | DECIDED | on-chain | | P2b: built; pull balances per (applicant, asset); `withdrawRefund()` pays all, `withdrawRefundToken(asset)` one (Q-P2B-2) |
| R-CTO-6 | MUST | ArgusV6TakeoverDesk | P2 | DECIDED | on-chain | | P2b: built (no early-withdrawal entry point) |
| R-CTO-6b | MUST | ArgusV6TakeoverDesk, ArgusV6CreatorRegistry | P2 | DECIDED | on-chain | | P2b: built; `Cancelled(token, appId)` added. v2.13 (Q-P2B-2): `RefundCredited` / `RefundWithdrawn(applicant, asset, amount)`; the `RefundAsset*` companions removed |
| R-CTO-7 | MUST | CTO monitor and Safe policy (§8.3) | P2 (parallel) | DECIDED | OFF-CHAIN | | v2.9 §12: excluded from this repo's check |
| R-CTO-8 | MUST | site UI copy (§8.1) | P2 (parallel) | DECIDED | OFF-CHAIN | | v2.9 §12: excluded from this repo's check |
| R-FR-1 | MUST | ArgusV6FeeRouter | P1 | DECIDED | on-chain | | |
| R-FR-2 | MUST | ArgusV6FeeRouter | P1 | DECIDED | on-chain | | P2b (R-BSK-6): `distribute(basket)` redeems the unallocated basket balance and distributes each constituent |
| R-FR-3 | MUST | ArgusV6FeeRouter | P1 | DECIDED | on-chain | | §0 #10 / X1 **answered (v2.10)**: `buybackBps` 0–10,000, not narrowed, as built in P1a |
| R-FR-4 | MUST | ArgusV6FeeRouter | P1 | DECIDED | on-chain | | P1a named the events (PORTAL9_P1A_REPORT.md) |
| R-LV-1 | MUST | Lock vault (Redbullish) / IArgusLockVault | interface frozen before P4 exit; P6 audit; P7 deploy | OPEN | on-chain | LV-q1…q6, §0 #1 | Placeholder `IArgusLockVault` and `MockLockVault` until Redbullish's interface lands. v2.9: Redbullish expected to build it; if not, this line builds it to the same interface as its own phase before P6. P1–P3 do not wait. v2.13 (Q-5): permissionless `retryLock(token)` built in R10 |
| R-EX-0 | MUST | ArgusV6LaneExecutor | P4 | OPEN | on-chain | §0 #12, LV-q1 | Built P4a: one contract, 19,122-byte runtime, so §0 #5 is answered (no F5 split). E1g PROVISIONAL; the lock path codes against the placeholder vault (LV-q1). R10 (v2.13): `deployer` constructor argument (Q-D1), swap share at the planned price (Q-4); 19,672-byte runtime. R10b (v2.14 F-1): slot 2 = `levelBuy` u32, `levelLiq` u32, `bucketBlock` u32, `cap` u64, `lockPending` u96; 20,559-byte runtime (legacy), 19,925 (via-IR). v2.15 Q-C8: `bucketLevelsNow(token) → (levelBuy, levelLiq, capBuy, capLiq)` and `bucketState(token)`'s 5-tuple confirmed. R10c: escrow views through `IArgusV6Escrow` (local interface removed); 19,898-byte runtime (via-IR); end to end behind the real Portal, both orderings (PORTAL9_P4_INTEGRATION.md). v2.17 (§0.9 R10c Q2): DECIDED (E1g DECIDED, confirmed R10c) except the lock leg, which stays OPEN on the vault interface (R-LV-1); the status column stays OPEN for that leg only. |
| R-EX-1 | MUST | ArgusV6LaneExecutor | P4 | DECIDED | on-chain | | §6.14 intro: every parameter and safety claim is PROVISIONAL. Built P4a: everything from `portal.launches(token)`; escrow views read through a local interface (P4a report: missing pieces). R10: `deployer()` / `lockVault()` getters for the Q-D3 cross-check. R10c: authenticated against the real Portal's `launches(token)` and `positionId`; `EscrowMismatch` on a foreign token or quote tested. v2.17 (§0.9 R10c Q2): DECIDED; the §6.14 opening no longer says PROVISIONAL. |
| R-EX-2 | MUST | ArgusV6LaneExecutor | P4 | DECIDED | on-chain | §0 #12 | `MAX_STEP` 10, `MAX_MOVE` 100, `K` 10, `MIN_FILL_BPS` 5,000, `minCrankRaw` ~$1, `CAP` θ/2 per 1,200 blocks. DEC-1 = C decided. Built P4a. R10: Q-1 (fair-share BUCKET) and Q-2 (start-of-call allowances) built; attack suite and Portal 8 replay done, every constant confirmed (P4B report). R10b (v2.14): one bucket level per group built; both groups execute at all four taxes under the keeper and forced `crankBuy`-first; I-12 fuzzed (P4C report). v2.15 (§0.7): the crank numbers are DECIDED (Q-C9; E1a, E1b, E1c, E1f, E1i), re-measured at P5/P6, any change is M's; per-group levels kept (Q-C1 option (a)), the 1-tick griefer test stays the tracker, expected-fail with its measured numbers (10/10: 65 → 59); attack acceptance is first profit ≥ `BUCKET_WINDOW` with the gate on (Q-C2): 1,270 blocks or later everywhere; the replay `CEILING` line counts launches with a bucket wait > 10 min (Q-C3): 1 of 58 (1.7%) and 2 of 87 (2.3%), pass, every slowed launch still reported (3 of 58, 11 of 87); Q-C4–Q-C7 confirmed as built. v2.17 (§0.9 R10c Q2): DECIDED; the §6.14 opening, DEC-1, E1g, E1h and §14 no longer say PROVISIONAL. v2.17 R10c Q3: after a room-bound BUY, LIQUIDITY skips ROOM for the rest of that block (intended; no keeper alert). |
| R-EX-3 | MUST | ArgusV6LaneExecutor | P4 | DECIDED | on-chain | | Built P4a. v2.17 (§0.9 R10c Q2): DECIDED; the §6.14 opening no longer says PROVISIONAL. |
| R-EX-4 | MUST | ArgusV6LaneExecutor, ArgusV6Locker | P4 | DECIDED | on-chain | | Built P4a. R10 (v2.13 Q-4): swap share at the planned price; 99.80–99.85% of bought tokens paired at the opening price on the fork (target ≥ 90%); residue carry kept. v2.17 (§0.9 R10c Q2): DECIDED; the §6.14 opening no longer says PROVISIONAL. |
| R-EX-5 | MUST | ArgusV6LaneExecutor | P4 | DECIDED | on-chain | LV-q6 | Built P4a. R10 (Q-6): `refTick` documented as pool orientation. R10b (v2.14): `Cranked.bucketLevel` is the cranked group's own level after its charge; confirmed by v2.15 Q-C8. v2.17 (§0.9 R10c Q2): DECIDED; the §6.14 opening no longer says PROVISIONAL. |
| R-MCAP-1 | MUST | ArgusV6Portal | P1 | DECIDED | on-chain | | MC-1: $2,500 / $45,000. Built P1d |
| R-MCAP-2 | MUST | ArgusV6Portal | P1 (+P2b baskets) | DECIDED | on-chain | | Built P1d for TOKEN quotes (`ArgusV6LaunchMath.anchorTicks`); baskets P2b |
| R-MCAP-3 | MUST | ArgusV6TaxHook | P1 | DECIDED | on-chain | | Option (B) live USD; spec is R-MCAP-7 |
| R-MCAP-4 | MUST | ArgusV6TaxHook | P1 | DECIDED | on-chain | | MC-3: flag only |
| R-MCAP-5 | MUST | ArgusV6QuoteRegistry | P1 | DECIDED | on-chain | | No economics setter (P1a); the price source is in `termsHash` (P1d) |
| R-MCAP-6 | MUST | ArgusV6Portal, ArgusV6TaxHook | P1 (+P2b baskets) | DECIDED | on-chain | | P1d tests for TOKEN quotes. P2b: baskets on the Arc fork (USDC/EURC, both orderings: start and bond within one spacing; the bond latches at the composed shared price) |
| R-MCAP-7 | MUST | ArgusV6TaxHook, ArgusV6QuoteRegistry | P1 | DECIDED | on-chain | | DEC-3: refresh ~120 / ~1,200 blocks. Hook side built P1c (bond level, refresh, confirm, latch); registry side P1a. v2.12: the refresh reads `bondPriceUsd(quote, interval - 1)` (Q-C3, fixed); "within 4x" = opening tick within 13,863 ticks below the level or at/past it (Q-C4, confirmed); `refreshBond()` refreshes only, never latches, respects the interval (Q-C5, confirmed). v2.13 (Q-D9): the latch's confirming read uses maxAge `interval - 1` (119) too |
| R-BSK-1 | MUST | ArgusV6Basket | P2b | DECIDED | on-chain | §0 #14 | BSK-2 decided v2.14 (fixed quantities). v2.16 Q8: DECIDED. Built P2b: `ArgusV6Basket`; backing invariant as a Foundry invariant; v2.16 Cap: `MAX_CONSTITUENTS` = 3 (worst cold refresh at 3 = +197k gas; 4 measures 258k live, ~420k with griefed pool histories; PORTAL9_BASKETS_REPORT.md) |
| R-BSK-2 | MUST | ArgusV6BasketFactory | P2b | DECIDED | on-chain | | BSK-1: Safe-created only. Built P2b: `ArgusV6BasketFactory.create` (test transfer Safe -> factory -> Safe), `isBasket`. v2.16 Q1: accepted as built: the registry and the router learn the factory through Safe-only, one-shot `setBasketFactory` (two new §7 rows, §10 step 4) |
| R-BSK-3 | MUST | ArgusV6QuoteRegistry | P2b | DECIDED | on-chain | | Built P2b: sum of unit amounts x constituent price, each term rounded down; ok = false if any constituent fails. v2.16 Q2: confirmed: while any constituent is revoked the basket's launch-time price is unavailable, so new launches on it stop; existing launches are unaffected. v2.16 Q3 (R-QR-1): a basket's `minCrankRaw` is $1 of basket at admission, Safe-changeable. v2.16 Q4 (R-QR-7): a part-way out-of-gas bond read keeps the constituents' fresh prices and writes no basket price |
| R-BSK-4 | MUST | ArgusV6Basket, launch pools | P2b | DECIDED | on-chain | | Built P2b: Arc fork launches and trades on a USDC/EURC and a USDC/ARGUS basket; fees booked in the basket |
| R-BSK-5 | MUST | ArgusV6Zap | P2b | DECIDED | on-chain | | Built P2b: `ArgusV6Zap.buy` / `sell` (builder names); constituent legs on Safe-whitelisted Uniswap-v3-style pools only. v2.16 Q6: no v4 constituent legs in v1 (a USDC/ARGUS basket's Zap sell delivers the constituents instead of USDC; the site says so); v4 legs are a later, replacement Zap. v2.16 Q7: confirmed: the Zap trusts the caller's pool key |
| R-BSK-6 | MUST | ArgusV6FeeRouter | P2b | DECIDED | on-chain | | BSK-4. Built P2b: unwrap before the split; a reverting redeem is caught (`BasketUnwrapFailed`); router `setBasketFactory` one-shot (v2.16 Q1). v2.16 Q5: confirmed: a router blocklisted by a constituent keeps the basket tokens and retries; no fallback to splitting basket tokens (§15) |
| R-BSK-7 | MUST | ArgusV6Basket (disclosure) | P2b | DECIDED | on-chain | | Accepted risk; disclosure. P2b test: a blocklisted basket freezes mint and redeem only; the router keeps the basket and retries. v2.16 Q5: added to §15 with R-BSK-6 |
| R-BSK-8 | MUST | indexers and site (§8) | P2b | DECIDED | OFF-CHAIN | | v2.9 §12: excluded from this repo's check |
| R-BSK-9 | SHOULD | delivery plan | P2b | DECIDED | OFF-CHAIN | | Phase and audit scoping (a SHOULD: outside the MUST check regardless) |
