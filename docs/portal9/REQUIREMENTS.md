# Portal 9 requirements index

Source: `ARGUS_PORTAL9_PRD_FINAL_v2.18_2026-10-03.md` (v2.18; the R-ID set and levels are unchanged since v2.8, `tools/check-reqs` verifies it). Status comes from §0 (open items) and §13 (engineering status key).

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
| R-POR-8 | MUST | ArgusV6Portal | P1 | DECIDED | on-chain | LV-q5 | The LockVault address must exist at deploy. Built P1d; v2.12 in-flight answer built. P1d-2 (v2.13): launch parts reserved line-wide (`isLaunchPart` at step 13 + `isPortal9Launch`, Q-D10); baskets = `basketFactory.isBasket(addr)` (Q-D2). P2b: the real `ArgusV6BasketFactory.isBasket` (every basket it ever created) and the real Zap, reserved on the Arc fork |
| R-POR-9 | MUST | ArgusV6Portal | P1 | DECIDED | on-chain | | Built P1d |
| R-POR-10 | MUST | ArgusV6Portal | P1 | DECIDED | on-chain | | Built P1d: `hookInitCodeHash(creator, partsSalt, quote, buyTaxBps, sellTaxBps)`. P1d-2: `launches(token).positionId` = the locker's position, NFT owned by the locker (tested) |
| R-POR-11 | MUST | ArgusV6Portal, factories | P1 | DECIDED | on-chain | | Built P1d: Portal `wire(PortalWiring)`, factories `setPortal`. P1d-2 (v2.13 Q-D3): the full cross-check (IdentityClaims `portal()`, registry `takeoverDesk()`/`identityClaims()`, desk `registry()`, executor `lockVault()`, BasketFactory/Zap non-zero + an `isBasket` probe) |
| R-POR-12 | MUST | ArgusV6Portal | P1 | DECIDED | on-chain | | CI gate `make sizes` (P0). P1d-2 (v2.13): via-IR frozen; Portal 22,191 bytes (margin 1,809 >= 1,500) with the digest / EIP-3009 / Permit2 building in `ArgusV6LaunchMath`; `isReservedQuoteSide` not needed |
| R-POR-13 | MUST | ArgusV6Portal | P1 | OPEN | on-chain | §0 #8 | P1d-2 (R8): built. USDC by EIP-3009 `receiveWithAuthorization` (bytes form) only, `nonce = launchDigest`; non-USDC by one Permit2 witness transfer (batch with the USDC fee). The Permit2 path ships (margin held). PORTAL9_P1D2_REPORT.md |
| R-HOOK-1 | MUST | ArgusV6TaxHook | P1 | DECIDED | on-chain | | Bits 0x28CC. Built P1c (`ArgusV6TaxHook`). P1d-2: the front end's offline miner `tools/mine-hook-salt` (`script/HookSaltMiner.sol`, also the tests' miner) |
| R-HOOK-2 | MUST | ArgusV6TaxHook | P1 | DECIDED | on-chain | | Built P1c: `pips = legBps * 100`; LP fee overridden to 0 |
| R-HOOK-2b | MUST | ArgusV6Fees, ArgusV6TaxHook, ArgusV6Portal | P1 | DECIDED | on-chain | | v2.9: the Portal's `feeBounds()` view. P1a: `ArgusV6Fees`. P1c: the hook constructor check and `ArgusV6FeeMath` (pip bounds derived from `ArgusV6Fees`); the 4-shape x 2-ordering x 6/8/18-decimal test. Portal / terms-hash sides land in P1d |
| R-HOOK-3 | MUST | ArgusV6TaxHook | P1 | DECIDED | on-chain | | Built P1c: two 6909 mints per fee, never `take` |
| R-HOOK-4 | MUST | ArgusV6TaxHook | P1 | DECIDED | on-chain | | Built P1c. v2.12 (P1c Q-C1), fixed P1c: a snipe-listed origin is SURCHARGE-ONLY from launchBlock + 1 only while the 3-second window is live, public after it |
| R-HOOK-5 | MUST | ArgusV6TaxHook | P1 | DECIDED | on-chain | | Built P1c (Portal 8 schedule) |
| R-HOOK-6 | MUST | ArgusV6TaxHook, ArgusV6Token | P1 | DECIDED | on-chain | | v2.11 (P1b Q-B6), built P1c: accrual only when the slice `fee x dsb / 10,000` is non-zero (the dust floor). v2.12 (P1c Q-C2): that is the dust floor; the residue (treasury 0, dividends 100%, zero eligible supply, retired carry >= 1 wei) is accepted, bounded by `min(reclassified, fee)`. Q-C6: the initial `refTick` write keys on `sender == portal` (built) |
| R-HOOK-7 | MUST | ArgusV6TaxHook | P1 | DECIDED | on-chain | | Built P1c: public class only. v2.12 (Q-C1): a snipe-listed origin is excluded only while the surcharge window is live; after it, its swaps refresh and latch like anyone's |
| R-HOOK-8 | MUST | ArgusV6TaxHook | P1 (P4 proves) | OPEN | on-chain | §0 #6, §0 #12 | Built P1c; v2.12 (Q-C6) confirms the initial write keys on `sender == portal`. E1e measured: **657 gas** on the first swap of a block (target < 5k); later swaps in a block 0. Still OPEN on §0 #12: `MAX_STEP` 10 is PROVISIONAL (E1a), proven in P4 |
| R-HOOK-9 | MUST | ArgusV6TaxHook | P1 | DECIDED | on-chain | | Built P1c |
| R-HOOK-10 | MUST | ArgusV6TaxHook | P1 | DECIDED | on-chain | | D4: include. Built P1c |
| R-HOOK-11 | MUST | ArgusV6TaxHook | P1 | DECIDED | on-chain | | Portal 8 names kept: `PartialFill`, `InvalidAmount`, `ExactOutputInSnipeWindow`. Built P1c; the lane executor skips the fill asserts |
| R-HOOK-12 | MUST | ArgusV6TaxHook | P1 (P4 proves) | DECIDED | on-chain | | E1j, a deployment condition. Built P1c; fork-tested on Arc's PositionManager; P4 proves it with the attack suite |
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
| R-QR-3 | MUST | ArgusV6QuoteRegistry, pool readers | P1 | DECIDED | on-chain | §0 #10b | **v2.11 (dev review C23), built:** gas cap default **150,000** per pool read + 10,000 overhead, and the §7 row "Set the price-read gas cap": Safe-only `setPriceReadGasCap(newCap)` within [120,000, 500,000], instant, `PriceReadGasCapSet(old, new)`; the `gasleft()` guard uses the current cap (`priceReadGasCap`). The v2.10 fixed 120,000 is withdrawn. v2.10 also answered: price venue kinds are open (Safe registers a kind with its reader; built in the P1a fixes), two-pool value rule, v4 per-read liquidity check, USDC-only counter-asset, venue withdrawal affects new registrations only. §0 #10b's per-pool `twapWindow` / `minLiquidity` deploy values: **v2.18 §0.10: values approved, re-measured at P7.** No contract change depends on them. Windows WETH 600, EURC 600, cirBTC 600 / 600, ARGUS 1,200 s, v4 cross-checks 0 (Q-Windows); `minLiquidity` = 25% of the pool's 7-day time-weighted median L for every pool, never above the harmonic-mean L over the window at the measuring block (v4: current L) (Q1); 5% move / $10,000 window test kept (Q5). Applied in `docs/portal9/deploy/portal9-deploy-config.json` (pin 23,926,200, head 24,004,120) by `tools/deploy-config/measure.py`. PORTAL9_DEPLOY_CONFIG_PROPOSAL.md §11 (v2.18 applied: floors and headroom); fork check `test/deploy/ArgusV6DeployConfig.t.sol` |
| R-QR-4 | MUST | ArgusV6QuoteRegistry, pool readers | P1 | DECIDED | on-chain | §0 #10b (deploy values only) | DEC-8 instant. `CHAINED` is MAY (not built in P1a: every initial route pairs directly with USDC). v2.9: readers in the §4.1 inventory; v4 pools registered by full PoolKey. v2.10: the `PriceVenue` enum is gone; kinds are `bytes32` ids registered with their reader. §0 #10b's per-pool values are deploy config, not code. **v2.18 §0.10:** five quotes admitted at deploy (USDC, EURC, cirBTC, WETH, ARGUS) on their R-QR-4 routes with each quote's `minCrankRaw` ($1 at the pin, rounded up; re-measured at P7); **XAUM (Q2) and GBPA (Q3) are not admitted at deploy** (`admitAtDeploy: false` in `docs/portal9/deploy/portal9-deploy-config.json`; their measurements and proposed values stay there for a later Safe admission once a re-measure passes the $10k test; GBPA needs cardinality ≥ 2,161 and a 2,160 s window). Cardinality drift (Q-Drift): cirBTC v3 3,600, ARGUS v3 4,500, the Aero Lite / XAUM pools 900–1,000. PORTAL9_DEPLOY_CONFIG_PROPOSAL.md |
| R-QR-4b | MUST | liquidity monitor (§8) | P1 (parallel) | DECIDED | OFF-CHAIN | | v2.9 §12: excluded from this repo's check |
| R-QR-5 | MUST | ArgusV6QuoteRegistry | P1 | DECIDED | on-chain | | |
| R-QR-6 | MUST | ArgusV6QuoteRegistry | P1 | DECIDED | on-chain | | v2.10: no share multiplier (pool-only pricing prices the token itself) |
| R-QR-7 | MUST | ArgusV6QuoteRegistry | P1 | DECIDED | on-chain | | DEC-7. P2b: a basket's shared price is composed on every call from its constituents' shared prices, each under the R-QR-7 rule; no basket price is stored |
| R-CR-1 | MUST | ArgusV6CreatorRegistry | P2 | DECIDED | on-chain | | |
| R-CR-1b | MUST | ArgusV6CreatorRegistry | P2 | DECIDED | on-chain | §0 #15 | DEC-2 decided; v2.9 §0 #15: the details are built as written and stay changeable on request before P2 exit |
| R-CR-2 | MUST | ArgusV6CreatorRegistry | P2 | DECIDED | on-chain | | |
| R-CR-3 | MUST | ArgusV6CreatorRegistry | P2 | DECIDED | on-chain | LV-q3 | Effect on the vault's unlock recipient |
| R-CR-3b | MUST | ArgusV6CreatorRegistry | P2 | DECIDED | on-chain | LV-q3 | |
| R-CR-4 | MUST | ArgusV6CreatorRegistry | P2 | DECIDED | on-chain | LV-q3 | |
| R-CR-5 | MUST | ArgusV6CreatorRegistry | P2 | DECIDED | on-chain | | Write-path names: builder names in P2 (v2.9 header) |
| R-CR-6 | MUST | ArgusV6CreatorRegistry | P2 | DECIDED | on-chain | | |
| R-CR-7 | MUST | ArgusV6CreatorRegistry, ArgusV6Escrow | P2 | PROVISIONAL | on-chain | §0 #11 | `heartbeatBySig` SHOULD ships if size and gas allow (CTO-C). The rest is decided |
| R-ID-1 | MUST | ArgusV6IdentityClaims | P3 | DECIDED | on-chain | | DEC-5: x + github at launch. Other providers wait on app reviews (§0 #16) |
| R-ID-2 | MUST | ArgusV6IdentityClaims | P3 | OPEN | on-chain | §0 #16 | x/github decided. TikTok `union_id` eligibility not confirmed. Verify id fields at build time |
| R-ID-3 | MUST | ArgusV6IdentityClaims | P3 | OPEN | on-chain | §0 #3 | Contract decided (2-of-3). Signer owners and infrastructure OPEN (ID1) |
| R-ID-4 | MUST | ArgusV6IdentityClaims | P3 | DECIDED | on-chain | | |
| R-ID-5 | — | ArgusV6IdentityClaims | — | REMOVED | — | | v2.4: queue, caps and limits removed |
| R-ID-6 | — | ArgusV6IdentityClaims | — | REMOVED | — | | v2.4: no price reads in claims |
| R-ID-7 | MUST | ArgusV6IdentityClaims | P3 | DECIDED | on-chain | LV-q3 | |
| R-ID-8 | MUST | ArgusV6IdentityClaims | P3 | DECIDED | on-chain | LV-q3 | Pagination parameters: builder names in P3 (v2.9 header) |
| R-ID-9 | MUST | ArgusV6IdentityClaims, ArgusV6Escrow | P3 | DECIDED | on-chain | | |
| R-ID-10 | MUST | ArgusV6IdentityClaims | P3 | DECIDED | on-chain | | Event parameter lists: builder names in P3 (v2.9 header) |
| R-ID-11 | MUST | claim monitor (§8.2) | P3 | OPEN | OFF-CHAIN | §0 #3 | Monitor owner and infrastructure. v2.9 §12: excluded from this repo's check |
| R-CTO-1 | MUST | ArgusV6TakeoverDesk | P2 | DECIDED | on-chain | | |
| R-CTO-2 | MUST | ArgusV6TakeoverDesk | P2 | DECIDED | on-chain | | |
| R-CTO-3 | MUST | ArgusV6TakeoverDesk | P2 | DECIDED | on-chain | | v2.9: `applyForTakeover` (declared in IArgusV6TakeoverDesk, P1a) |
| R-CTO-4 | MUST | ArgusV6TakeoverDesk | P2 | DECIDED | on-chain | | v2.9: the error is `PayeeStillActive` (declared, P1a) |
| R-CTO-5 | MUST | ArgusV6TakeoverDesk | P2 | DECIDED | on-chain | | |
| R-CTO-6 | MUST | ArgusV6TakeoverDesk | P2 | DECIDED | on-chain | | |
| R-CTO-6b | MUST | ArgusV6TakeoverDesk, ArgusV6CreatorRegistry | P2 | DECIDED | on-chain | | |
| R-CTO-7 | MUST | CTO monitor and Safe policy (§8.3) | P2 (parallel) | DECIDED | OFF-CHAIN | | v2.9 §12: excluded from this repo's check |
| R-CTO-8 | MUST | site UI copy (§8.1) | P2 (parallel) | DECIDED | OFF-CHAIN | | v2.9 §12: excluded from this repo's check |
| R-FR-1 | MUST | ArgusV6FeeRouter | P1 | DECIDED | on-chain | | |
| R-FR-2 | MUST | ArgusV6FeeRouter | P1 | DECIDED | on-chain | | P2b (R-BSK-6): `distribute(basket)` redeems the unallocated basket balance and distributes each constituent |
| R-FR-3 | MUST | ArgusV6FeeRouter | P1 | DECIDED | on-chain | | §0 #10 / X1 **answered (v2.10)**: `buybackBps` 0–10,000, not narrowed, as built in P1a |
| R-FR-4 | MUST | ArgusV6FeeRouter | P1 | DECIDED | on-chain | | P1a named the events (PORTAL9_P1A_REPORT.md) |
| R-LV-1 | MUST | Lock vault (Redbullish) / IArgusLockVault | interface frozen before P4 exit; P6 audit; P7 deploy | OPEN | on-chain | LV-q1…q6, §0 #1 | Placeholder `IArgusLockVault` and `MockLockVault` until Redbullish's interface lands. v2.9: Redbullish expected to build it; if not, this line builds it to the same interface as its own phase before P6. P1–P3 do not wait |
| R-EX-0 | MUST | ArgusV6LaneExecutor | P4 | OPEN | on-chain | §0 #5, §0 #12, LV-q1 | Fit under 24,000 bytes or use the F5 two-contract fallback (builder). E1g PROVISIONAL |
| R-EX-1 | MUST | ArgusV6LaneExecutor | P4 | PROVISIONAL | on-chain | | §6.14 intro: every parameter and safety claim is PROVISIONAL |
| R-EX-2 | MUST | ArgusV6LaneExecutor | P4 | PROVISIONAL | on-chain | §0 #12 | `MAX_STEP` 10, `MAX_MOVE` 100, `K` 10, `MIN_FILL_BPS` 5,000, `minCrankRaw` ~$1, `CAP` θ/2 per 1,200 blocks. DEC-1 = C decided |
| R-EX-3 | MUST | ArgusV6LaneExecutor | P4 | PROVISIONAL | on-chain | | |
| R-EX-4 | MUST | ArgusV6LaneExecutor, ArgusV6Locker | P4 | PROVISIONAL | on-chain | | |
| R-EX-5 | MUST | ArgusV6LaneExecutor | P4 | PROVISIONAL | on-chain | LV-q6 | |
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
