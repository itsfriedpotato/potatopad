# Portal 9 internal audit IA-1 (launch path): findings

Run IA-1, window W1, 2026-10-04. Branch `portal9/ia-1` from `origin/portal9/ia-base` at `4f507edc` (checked after
`git fetch origin`; the working tree was clean). Spec **v2.23** (`ARGUS_PORTAL9_PRD_FINAL_v2.23_2026-10-04.md`,
213,538 bytes, SHA-256 `791471c6…8dda77882`, checked). Read: §0.5–§0.15, §4, §5, §6.1–§6.8, §6.15, §6.16, §7, §9,
§14, §15; `IA_SCOPE.md` (§1, §7.1, §8, §9, §9.1, §9.2); `AUDIT_REGRESSION_MAP.md`.

**Scope** (IA_SCOPE §1, with M's ownership change for this run): `ArgusV6Portal`, `ArgusV6TokenFactory`,
`ArgusV6PartsFactory`, `ArgusV6HookFactory`, `ArgusV6LaunchMath`, `ArgusV6TaxHook`, `ArgusV6Token`, `ArgusV6Locker`,
`ArgusV6QuoteRegistry`, the three price readers and `ArgusV6TwapReaderBase`, **`ArgusV6FeeMath`, `ArgusV6SwapCases`,
`ArgusV6SwapHandshake` (moved to IA-1)**, and their interfaces (`IArgusV6Portal`, `IArgusV6Factories`,
`IArgusV6Locker`, `IArgusV6PriceReader`, `IArgusV6QuoteRegistry`, `IArgusV6TaxHook`, `IArgusV6Token`,
`interfaces/external/IPriceVenues`). `ArgusV6RewardAccounting` moved to IA-2 and was read only as the token calls it.
Every line of every owned file was read. Files read to follow calls (not owned): `ArgusV6LaneExecutor` (the liquidity
crank's call into the locker), `ArgusV6FactoryBase`, `ArgusV6PriceMath`, `ArgusV6Fees`, `ArgusV6BasketFactory`, v4-core
`Hooks` / `PoolManager.donate`, v4-periphery `PositionManager` / `DeltaResolver`.

**Rules kept.** `src/`, `script/`, `tools/`, `foundry.toml`, the Makefile, the workflow and every existing test and doc
are unchanged. Added only `contracts-portal9/test/ia/IA1*.t.sol` and this file. No deploy, broadcast or key; no RPC was
needed (every PoC runs in the unit environment; no fork test was added). Not pushed. The ia-2 / ia-3 branches and
findings were not read.

## Summary

| ID | Severity | Title | Location | PoC |
|---|---|---|---|---|
| IA1-001 | **High** (Major × Likely) | A donation to the launch pool makes every LIQUIDITY crank revert (`DeltaNotNegative`) | `src/ArgusV6Locker.sol:131-132`; enabler `src/ArgusV6TaxHook.sol:71-73` | `test/ia/IA1Findings.t.sol::test_IA1_001_donationBricksLiquidityCrank` |
| IA1-002 | Low (Major × Unlikely) | A 3-pool route with two current-price pools prices launches at an in-transaction-movable price | `src/ArgusV6QuoteRegistry.sol:351`, `:442-443` | `test/ia/IA1RegistryFindings.t.sol::test_IA1_002_twoCurrentPricePoolsOutvoteTheTwap` |
| IA1-003 | Info | `isReserved(token, address(0))` is true for any address that is not a launch | `src/ArgusV6Portal.sol:719-720` | none (Info) |
| IA1-004 | Info | TWAP readers round the USD price UP (< 1 tick) when the quote is token1 | `src/readers/ArgusV6TwapReaderBase.sol:78-81` | none (Info) |

Counts: High 1, Medium 0, Low 1, Info 2. Nothing Critical. The launch flow itself (§5), `launchWithPermit`, the
factories, the token, the fee machine and the launch maths held under every item of the attack list.

## Findings

### IA1-001 — A donation to the launch pool makes every LIQUIDITY crank revert (`DeltaNotNegative`)
- Severity: **High** (rule: impact Major × likelihood Likely; §9.1). See question 1 for the case for Critical.
- Location: `contracts-portal9/src/ArgusV6Locker.sol:131-132` (`SETTLE(currency, OPEN_DELTA, payerIsUser = false)` for
  both currencies). Enabler: `contracts-portal9/src/ArgusV6TaxHook.sol:71-73` (`HOOK_FLAGS` = 0x28CC has no
  `BEFORE_DONATE`, so `PoolManager.donate` on the launch pool is open to anyone). Downstream revert:
  `contracts-portal9/src/ArgusV6LaneExecutor.sol:426` (IA-3's line; filed here because the defect is the locker's).
- R-IDs / invariants: R-LCK-1, R-EX-4, R-HOOK-12, I-12 ("skips never revert"), EXEC-02 (the position must grow).
- Description: the pool's LP fee is 0, so the locker's position normally accrues no fee and the PositionManager's delta
  after `INCREASE_LIQUIDITY` is always a debt, which `SETTLE … OPEN_DELTA` pays from the PositionManager's balance.
  But any account can `donate` quote (or launch token) to the pool, and the locker's position is the pool's only
  liquidity, so the whole donation accrues to it as fees. On the next increase the PositionManager credits those fees
  against the principal (`PositionManager._increase` → `callerDelta = principal + feesAccrued`). Once the accrued fee in
  one currency exceeds that currency's principal for the add, the delta is a **credit**, and
  `DeltaResolver._getFullDebt` reverts `DeltaNotNegative(currency)`. `locker.increaseLiquidity` reverts, so the
  executor's `_executeLiquidity` reverts after its swap and draw, and the whole `crankLiquidity(token)` call reverts
  (and `crank(token)` whenever its LIQUIDITY half executes). Nothing else can clear the accrued fee: only an increase or
  decrease touches the position, the locker has no decrease or collect path, and no §7 power reaches the locker.
  R-LCK-1 says the locker is "add-only from the lane executor's liquidity group"; R-EX-4 that the liquidity group grows
  the position; I-12 that a crank either executes or skips, never reverts.
- Impact: any account, at will, in one transaction, freezes a launch's LIQUIDITY lane. The cost is one donation larger
  than one crank's quote leg: in the PoC **1.52 USDC** (twice the 0.76 USDC leg) against a lane holding 4.34 USDC, and
  it still reverts after four more rounds of trading, while the lane budget keeps growing. The per-crank size is bounded
  by the bucket and `MAX_MOVE` (R-EX-2), not by the budget, so the freeze lasts until a crank's own quote leg outgrows
  the donation (the price has to rise several-fold); on a quiet launch that is never, and the griefer can top it up.
  Funds frozen: the liquidity lane's whole share of every fee from then on, which stays in the escrow; nothing is stolen
  (that money was destined for permanently locked LP anyway), but the launch loses its liquidity buyback and depth
  growth, and `crank(token)` callers must fall back to `crankBuy`. The donated amount is lost to the griefer (it sits
  as uncollected fees; if a crank later succeeds it is swept to the executor, which keeps it as a stray balance: see
  `_addLiquidity`'s measurement). A token-side donation larger than the add's token leg works the same way.
- PoC test: `test/ia/IA1Findings.t.sol::test_IA1_001_donationBricksLiquidityCrank` (PASSES while the bug exists). Real
  full line (`FullLineUnitBase`), USDC launch; a control crank on a snapshot executes and measures its quote leg; then
  `IA1Donor` (a plain unlock caller) donates twice that; `crankLiquidity` and `crank` revert with
  `DeltaNotNegative(USDC)`; four more trade rounds later it still reverts and the position's liquidity is unchanged.
  No mock beyond the fixture's lock vault (not reached).
- Suggested fix (text only): close the donation path in the hook: add `BEFORE_DONATE` to the permission bits and revert
  in `beforeDonate` (the pool's fee is 0 by design, so a donation has no legitimate use; the bits become 0x28EC, the
  hook salt is re-mined and R-HOOK-1 / §6.2 change). Alternatively make the locker's settlement sign-aware (pay the
  debt, take a credit) without granting approvals, e.g. read the position's owed fees first and choose `SETTLE` or
  `TAKE` per currency; and have the executor refund anything swept back beyond `quoteHave` to the lane. Add a
  regression test that donates before every crank group.

### IA1-002 — A 3-pool route with two current-price pools prices launches at an in-transaction-movable price
- Severity: Low (rule: impact Major × likelihood Unlikely; §9.1).
- Location: `contracts-portal9/src/ArgusV6QuoteRegistry.sol:351` (`setPricePools` refuses a current-price-only pool
  only in `entries[0]`) and `:442-443` (`_tokenPrice`: the median of three is accepted whenever `twapCount >= 1`).
- R-IDs / invariants: R-QR-3, R-QR-4, R-MCAP-2, I-15.
- Description: R-QR-3: "A v4 current-price pool is a cross-check only. It never prices alone, as a primary or as a
  fallback, because it can be moved and restored inside one transaction." `setPricePools` accepts one TWAP plus two v4
  pools. With that set, whenever both v4 prices sit on the same side of the TWAP the median **is** a v4 price, so a
  trader who moves both v4 pools inside the launch transaction chooses the launch-time price, with the TWAP present
  but outvoted. The 2-pool rule does not have this hole (TWAP + v4 returns the TWAP's own value, inside the band).
- Impact: the launch price sets the start tick (R-MCAP-2) and the seed (R-POR-6). A launcher can open its own launch
  at any USD market cap (e.g. far below $2,500, then take supply cheaply with the uncapped opening buy, AR-3), and the
  site's "every launch starts at $2,500" property (I-15) fails for that quote. The shared bond price is not affected
  (primary pool only, R-QR-7). Needs the Safe to configure such a route: the committed P7 config does not (EURC and
  ARGUS are TWAP + one v4, cirBTC two TWAPs, the rest one TWAP; checked in `docs/portal9/deploy/portal9-deploy-config.json`).
- PoC test: `test/ia/IA1RegistryFindings.t.sol::test_IA1_002_twoCurrentPricePoolsOutvoteTheTwap` (PASSES while the bug
  exists). Real registry and real v3 / v4 readers; P1a's mock v3 pool (no Uniswap v3 in a unit EVM); a fresh v4-core
  PoolManager whose two pool prices are written with `vm.store`, standing for a same-transaction swap (as P1a's registry
  tests do). TWAP at tick 0, both v4 pools moved ~2,000 ticks: `priceUsd` returns the v4 price, > 15% off the TWAP,
  `ok = true`; control: TWAP + one v4 at the same move is refused.
- Suggested fix (text only): in `setPricePools`, allow at most one current-price-only pool (or require that TWAPs are a
  majority of the set), so the median of three always lies between two TWAPs; and in `_tokenPrice`, refuse a read
  whose surviving set has fewer TWAPs than current-price pools.

### IA1-003 — `isReserved(token, address(0))` is true for any address that is not a launch
- Severity: Info (impact None).
- Location: `contracts-portal9/src/ArgusV6Portal.sol:719-720`.
- R-IDs / invariants: R-POR-8.
- Description: for a `token` with no launch record, `r.hook`, `r.escrow` and `r.locker` are 0, so `addr == r.hook`
  answers true for `addr = address(0)`. Every caller checks zero addresses separately, so nothing is reachable; but the
  exported view (R-POR-8, read by the registry and the desk) answers a question about a non-launch it should not.
- Impact: none found.
- PoC test: none (Info).
- Suggested fix (text only): return false early for `addr == address(0)` or when the record is empty, if bytes allow.

### IA1-004 — TWAP readers round the USD price UP (< 1 tick) when the quote is token1
- Severity: Info (impact None).
- Location: `contracts-portal9/src/readers/ArgusV6TwapReaderBase.sol:78-81` (mean tick floored toward −∞, as
  `OracleLibrary.consult`), with `ArgusV6PriceMath.usdPerWholeToken` (`!quoteIsToken0` branch inverts the ratio).
- R-IDs / invariants: R-QR-3 ("consumers round against the user"; the seed rounds the price down).
- Description: flooring the tick lowers token1-per-token0; when the quote is token1 its USD price is the inverse, so it
  rises by under one tick (< 0.01%). The NatSpec of `ArgusV6PriceMath` says the result rounds down.
- Impact: the seed can be up to 0.01% under one cent (≤ 0.0001 ¢), and the start tick is computed from a price < 1 bp
  high; R-MCAP-2's rounding is defined against the launch-time price, so no requirement fails. No economic effect.
- PoC test: none (Info).
- Suggested fix (text only): document it, or round the mean tick toward the side that lowers the quote's USD price.

## Unconfirmed

No severity. Each is a suspicion I could not turn into a passing PoC, or a design point for M.

- **U-1: the v4 cross-check is not an adversarial control.** For a TWAP + v4 route (EURC, ARGUS at P7) the v4 price is
  movable inside the launch transaction, so a launcher can either move it into the band or push its in-range liquidity
  under `minLiquidity`, which makes the read fail and leaves the TWAP alone with no band (R-QR-3: a failed pool is "left
  out"). Spec-conformant; harmful only if the TWAP is itself wrong, which is the accepted §15.15 risk. What would prove
  more: a case where the band is the only thing standing between a held TWAP move and a mispriced launch, and the spec
  intends the band to stop it (question 3).
- **U-2: a hostile admitted quote re-entering during the seed / opening-buy pull** (`ArgusV6Portal.sol:640`, inside the
  Portal's unlock, after the swap returned): it can swap on the brand-new pool, but as a public trader in second 0 it
  pays the capped 99% surcharge, and it can at most make the launch revert (opening-buy bond check or `minTokensOut`).
  Requires the Safe to admit a hostile token. No profit found; what would prove it: a reentrant quote that ends
  ahead after the surcharge.
- **U-3: basket bond liveness at a high gas cap.** With `priceReadGasCap` at its 500,000 maximum, the hook's 600,000
  budget (`BOND_READ_GAS`) fits one constituent read per call, so a basket with several stale constituents refreshes
  over several swaps (R12 Q4's accepted partial progress). The bond is a flag only (no on-chain reader of `bonded`), so
  no economic effect; what would prove a problem: a constituent pattern where the composed price can never be fresh.

## Attack-list coverage

**Launch (§5), all-or-nothing**
- Partial state on a revert, step order: checked, no issue. Every write is in one transaction; the only pre-validation
  write (`_predict`'s in-flight record, `ArgusV6Portal.sol:398-401`) rolls back with it; steps run 0, 0b, 1, 2, 3 (+ step
  5's predicted `HookMismatch`, step 11's `SeedTooExpensive`), 4-13 as §5 / Q-D5 say.
- Reentrancy (hostile quote, hook, factories): checked, no issue. `launch` / `launchWithPermit` are `nonReentrant`;
  `unlockCallback` needs the PoolManager and the held guard; the hook and factories are the line's own code with no
  callback to third parties; hostile quote: U-2.
- Launch while paused: checked, no issue (`_open`: `!wired || launchesPaused` → `LaunchesPaused`).
- Parameter checks: checked, no issue. Name ≤ 64 / symbol ≤ 16 bytes, exact-bytes quote symbol; taxes from
  `ArgusV6Fees`; allocation sum and exact dividend share; WALLET / SPLIT (2-10, bps > 0, sum, no duplicates, reserved) /
  IDENTITY with stray fields refused; snipe list ≤ 25, no duplicates, none reserved (a zero entry is harmless);
  opening-buy recipient non-zero and not reserved when there is an opening buy; `maxSeedQuote`, `maxLaunchFee`,
  `deadline` (strict `>`), `expectedTermsHash` over every R-POR-4 field (basket hash live from constituents).

**Front-running and griefing a specific launch**
- CREATE2 / hook-salt squatting: checked, no issue. Token and escrow / locker salts fold in the Portal and the creator
  (signer on the permit path); the hook's init code embeds the creator-bound escrow and locker, so another creator's
  salt gives another address; only the Portal can reach the factories.
- Pre-created pool or position: checked, no issue. Before the launch the hook has no code, so `initialize` fails the
  v4 hook-response check; after it, `beforeInitialize` refuses a second pool and any non-Portal sender; outside positions
  are refused by the gate, and increase / decrease need the NFT owner's approval.
- Precomputed-address donations: quote sent to the predicted escrow is income (R-ESC-9, accepted); to the locker it is
  handed to the executor; to the Portal it stays there harmlessly. **Donations to the pool itself: IA1-001.**
- Terms-hash races: checked, no issue (any Safe change to a hashed field gives `TermsChanged`; no third party can move
  the hash).

**launchWithPermit**
- Digest and domain: checked, no issue. `keccak(LAUNCH_TYPEHASH, chainid, portal (= `address(this)` under DELEGATECALL),
  keccak(abi.encode(p)), signer, total, deadline)`, typehash string in field order; `collect` re-decodes the Portal's own
  calldata, so the digest covers the canonical re-encoding of the same values the Portal uses (Q-R8-6). It is a
  fingerprint used as a nonce / witness, not EIP-712 typed data shown to the user (question 4).
- EIP-3009 nonce = digest: checked, no issue. `receiveWithAuthorization` needs `to == msg.sender` (the Portal), so the
  authorization is usable only through this exact launch; replay hits the spent nonce; a reverted launch spends nothing.
- Permit2 witness: checked, no issue. Type string `ArgusV6LaunchWitness witness)ArgusV6LaunchWitness(bytes32
  launchDigest)TokenPermissions(address token,uint256 amount)` (types in EIP-712 order) and `WITNESS_TYPEHASH` match;
  spender binding makes the signature Portal-only; requested ≤ permitted (`seed ≤ maxSeedQuote` checked first; fee ≤
  `maxLaunchFee`).
- Malleability, ERC-1271, who triggers for whom: checked, no issue (nonces make malleated signatures useless; both USDC's
  `bytes` form and Permit2 accept ERC-1271; any relayer can submit, only the signer's exact launch for the signer; plain
  `launch` pulls only from `msg.sender`).

**Seed and price**
- In-transaction price manipulation (spot vs TWAP, window, band, median, `minLiquidity`, cardinality): v3 / Aero Lite
  TWAPs are not movable within a block (the observation written by a swap carries the pre-swap tick); band and per-read
  checks as specified. **Median of three with two v4 pools: IA1-002.** TWAP + one v4: U-1.
- Stale bond-price reuse: checked, no issue (`maxAge = interval − 1` blocks, cleared on `setPricePools`; a basket
  composes live from constituents).
- Gas cap and 63/64: checked, no issue. The guard runs last before the `staticcall`, covers the call's own cost, and
  reverts the Portal path / skips the bond path; the hook forwards ≤ 600,000 with a 60,000 reserve and treats any
  failure as "no price". Reader decoding: exactly one word, zero refused.
- 6/8/18 decimals, both orderings: checked, no issue (`usdPerWholeToken`, `_value`, `anchorTicks`; rounding: IA1-004).
- Revoked quotes, basket pricing: checked, no issue (revoked quote refused at step 1; a revoked constituent makes the
  basket unpriced; R-BSK-3 sum).

**LaunchMath**
- Tick / sqrt rounding both orderings, start and bond ticks: checked, no issue (start never below `START_MCAP_USD` at the
  launch price and ≤ one spacing + 1 tick above; bond at or below `BOND_MCAP_USD`).
- Liquidity for the whole supply, residue: checked, no issue. `test/ia/IA1Coverage.t.sol::test_IA1_cov_seedRangeNeverExceedsSupply`
  computes the PositionManager's rounded-up amount for every start tick on the 200 grid, both orientations (14,182
  cases): never above 1e27. Residue is swept to dEaD.

**TaxHook**
- Exact tax (I-1), four shapes, exact-in / exact-out, partial fills: checked, no issue. Each shape's fee is
  `ceil(tax × gross)` (exact-out gross-up proved equal); fee + surcharge never exceeds the gross; `PartialFill` in all four
  orientations except the executor.
- Surcharge / snipe window: checked, no issue (9,900 → 618 → 19 → 0 bps, capped at 9,900 − tax; listed origins only while
  live and from `launchBlock + 1`; exact-out refused in-window for the public class only).
- refTick write order and MAX_STEP clamp (R-HOOK-8): checked, no issue (eff from the stored block first, one write;
  Portal swaps set the post-swap tick; clamp bounds lie between `open` and `ref`).
- Outside-liquidity gate (I-17) incl. `msgSender`: checked, no issue (locker, or the PositionManager with `msgSender` ∈
  {Portal, locker}; the Portal only ever mints its own new pool). **Donations: IA1-001.**
- Return deltas, permission bits, callers: checked, no issue (0x28CC = the six flags; specified / unspecified deltas
  match the mints; every callback checks the PoolManager; one pool per hook).
- Bond latch (I-15), fee delivery (I-2), oracle failure (I-16): checked, no issue (public class only, block-opening
  tick, confirming read, failed read never resets the interval; 6909 mints only; bounded low-level call). `bonded` has no
  on-chain reader.

**Token**: exclusions frozen by `bindHook`, then only `markPool` (factory-confirmed by stored kind, this token in the
pair); accrual entry hook-only, `consumeClaim` escrow-only; transfers to self, dEaD, the escrow and the token itself
follow the checkpoint discipline; OZ v5 ERC-20 edge cases (zero address, zero value) as standard: checked, no issue.

**Locker**: owns exactly its position (checked at `bindPosition` against the PositionManager), adds only to it, no
transfer / decrease / collect / burn path, grants no approval: checked, no issue apart from **IA1-001** (its settlement).

**Factories**: Portal-only (I-9), one-shot `setPortal`, salts fold in Portal and creator, refuse a target with code;
init-code hashes are computed by the same functions as the deploys: checked, no issue.

## Portal 8 regression check (AUDIT_REGRESSION_MAP rows in IA-1 scope)

Each fix confirmed in the code on this branch, not only in its test.

| Finding | Fix holds in code? | Where |
|---|---|---|
| HOOK-01 | Yes: `pips = legBps × 100`, bounds only from `ArgusV6Fees`, no other fee constant; Portal and hook constructor check the same bounds | `ArgusV6TaxHook.sol:581-583`, `:160-163`; `ArgusV6FeeMath.sol` `pipBounds`; `ArgusV6Portal.sol:428-431` |
| HOOK-02 (+ PORTAL-03 revert) | Yes: fees are 6909 `mint`, never `take` | `ArgusV6TaxHook.sol:575-576` |
| HOOK-03 (trading brick) | Yes: no transfer inside a swap; payout-side blocklist accepted (AR-5) | `ArgusV6TaxHook.sol:563-578` |
| HOOK-04 | Accepted (AR-2); narrowed to the live window | `ArgusV6TaxHook.sol:287-290` |
| HOOK-06 | Yes: public class only, block-opening tick, confirming read | `ArgusV6TaxHook.sol:335`, `:357-384` |
| HOOK-07 | Yes: `FeeBooked` carries `toEscrow`, `toRouter`, `reclassified`, `surcharge` | `ArgusV6TaxHook.sol:577` |
| HOOK-08 | Yes: `currentSurchargeBps` | `ArgusV6TaxHook.sol:508-514` |
| HOOK-09 | Kept on purpose (`PartialFill`, `InvalidAmount`, exact-out in window) | `ArgusV6SwapCases.sol`, `ArgusV6FeeMath.sol`, `ArgusV6TaxHook.sol:291` |
| HOOK-11 | Yes: accrual only when the slice is non-zero; `reclassified ≤ fee` | `ArgusV6TaxHook.sol:565-570` |
| HOOK-13 | Yes: `markPool` | `ArgusV6Token.sol:215-250` |
| PORTAL-01 | Yes: `OPENING` is surcharge-only, taxed | `ArgusV6TaxHook.sol:549-557`, `:292` |
| PORTAL-02 | n/a (no KOTH) | — |
| PORTAL-03 | Yes: one-cent seed, mandatory | `ArgusV6Portal.sol:353-354`, `:601-602` |
| PORTAL-04 | Yes: `isReserved` covers every R-POR-8 class, in-flight parts included | `ArgusV6Portal.sol:712-733`, `:398-401` |
| PORTAL-05 / GOV-08 | Yes: `onlyPortal`, one-shot `setPortal` | `base/ArgusV6FactoryBase.sol` |
| PORTAL-06 | Yes: `Launched`, `OpeningBuy`, `SeedBurned` with every field | `ArgusV6Portal.sol:602`, `:610`, `:678-707` |
| PORTAL-08 | Yes: exact dividend share before any deploy | `ArgusV6Portal.sol:439` |
| PORTAL-09 | Yes: `TaxOutOfBounds` at step 3 | `ArgusV6Portal.sol:428-431` |
| PORTAL-10 | Yes: name / symbol length, quote symbol | `ArgusV6Portal.sol:441-443` |
| PORTAL-11 | Yes: predicted addresses checked, factories refuse a target with code | `ArgusV6Portal.sol:459-462`; `ArgusV6FactoryBase._deploy` |
| PORTAL-12 | Yes: Portal runtime 22,259 bytes (margin 1,741 to the 24,000 gate, ≥ 1,500) | `make sizes` (this run) |
| PORTAL-13 | Accepted (AR-3); the bond is the only bound | `ArgusV6Portal.sol:607-608` |
| ESCROW-03 | Yes: the token excludes itself in its constructor | `ArgusV6Token.sol:113` |
| ESCROW-04 | Yes: `wire` cross-checks every counterpart | `ArgusV6Portal.sol:211-251` |
| ESCROW-05 | Yes as far as IA-1's lines go: the token passes the hook's slice to the ledger, which saturates (ledger is IA-2's) | `ArgusV6Token.sol:152-156` |
| EXEC-01 (hook part) | Yes: R-HOOK-8 write order and clamp | `ArgusV6TaxHook.sol:468-499` |
| EXEC-02 (locker part) | Range stored from the real position: yes. **But the position can be stopped from growing: IA1-001** | `ArgusV6Locker.sol:79-98`, `:131-132` |
| GOV-01 | Yes: terms hash, deadline, `minTokensOut` | `ArgusV6Portal.sol:296`, `:358-375`, `:609` |
| GOV-06 | Yes: no route / tier / keep / keeper surface in the registry | `ArgusV6QuoteRegistry.sol` |
| GOV-09 | Yes: live `decimals()` re-read | `ArgusV6Portal.sol:343` |

## Function table (IA_SCOPE §7.1, plus the three moved libraries)

Copied from IA_SCOPE §7.1 and §7.3 (FeeMath, SwapCases, SwapHandshake); IA_SCOPE.md itself is not edited. Every row
reviewed. "—" in Finding IDs means checked, no finding.


#### `ArgusV6Locker` (`src/ArgusV6Locker.sol`, contract)

R-IDs naming this contract in `REQUIREMENTS.md`: R-LCK-1, R-LCK-2, R-EX-4.

| Function | Access | Kind | R-IDs | Reviewed (Y/N) | Finding IDs | PoC test |
|---|---|---|---|---|---|---|
| `bindPosition(uint256,int24,int24)` | Portal (in the launch tx) | state-changing | R-LCK-2 | Y | — | — |
| `increaseLiquidity(uint128)` | the LaneExecutor | state-changing | R-EX-4, R-LCK-1 | Y | IA1-001 | test/ia/IA1Findings.t.sol::test_IA1_001_donationBricksLiquidityCrank |
| `currency0()` *(getter)* | anyone | view | — | Y | — | — |
| `currency1()` *(getter)* | anyone | view | — | Y | — | — |
| `hook()` *(getter)* | anyone | view | — | Y | — | — |
| `laneExecutor()` *(getter)* | anyone | view | — | Y | — | — |
| `portal()` *(getter)* | anyone | view | — | Y | — | — |
| `positionId()` *(getter)* | anyone | view | — | Y | — | — |
| `positionManager()` *(getter)* | anyone | view | — | Y | — | — |
| `sqrtPriceLowerX96()` *(getter)* | anyone | view | R-LCK-2 | Y | — | — |
| `sqrtPriceUpperX96()` *(getter)* | anyone | view | — | Y | — | — |
| `tickLower()` *(getter)* | anyone | view | — | Y | — | — |
| `tickUpper()` *(getter)* | anyone | view | — | Y | — | — |

#### `ArgusV6Portal` (`src/ArgusV6Portal.sol`, contract)

R-IDs naming this contract in `REQUIREMENTS.md`: R-POR-1, R-POR-2, R-POR-3, R-POR-4, R-POR-5, R-POR-6, R-POR-7, R-POR-8, R-POR-9, R-POR-10, R-POR-11, R-POR-12, R-POR-13, R-HOOK-2b, R-MCAP-1, R-MCAP-2, R-MCAP-6.

| Function | Access | Kind | R-IDs | Reviewed (Y/N) | Finding IDs | PoC test |
|---|---|---|---|---|---|---|
| `launch((string,string,bytes32,bytes32,bytes32,uint16,uint16,uint16[5],address,(uint8,address,(address,uint16)[],bytes32,uint256),address[],uint256,address,uint256,uint256,bytes32,uint256,uint256))` | anyone (the caller is the creator and pays the seed) | state-changing | R-LC-5 *(in body)* | Y | — | test/ia/IA1Coverage.t.sol::test_IA1_cov_seedRangeNeverExceedsSupply (step 8, coverage) |
| `launchWithPermit((string,string,bytes32,bytes32,bytes32,uint16,uint16,uint16[5],address,(uint8,address,(address,uint16)[],bytes32,uint256),address[],uint256,address,uint256,uint256,bytes32,uint256,uint256),(address,uint256,bytes))` | anyone carrying the payer's EIP-3009 / Permit2 authorisation | state-changing | R-POR-12, R-POR-13 *(in body)* | Y | — | — |
| `unlockCallback(bytes)` | PoolManager (inside an unlock) | state-changing | — | Y | — | — |
| `wire((address,address,address,address,address,address,address,address,address,address))` | deployer, one-shot | state-changing | R-POR-11 | Y | — | — |
| `BOND_MCAP_USD()` *(getter)* | anyone | view | — | Y | — | — |
| `DEAD()` *(getter)* | anyone | view | — | Y | — | — |
| `MAX_BUNDLE()` *(getter)* | anyone | view | R-POR-5 | Y | — | — |
| `PERMIT2()` *(getter)* | anyone | view | — | Y | — | — |
| `PORTAL_VERSION()` *(getter)* | anyone | view | R-MCAP-1, R-POR-4, R-POR-5, R-POR-6 | Y | — | — |
| `SEED_USD_CENTS()` *(getter)* | anyone | view | R-POR-6 | Y | — | — |
| `START_MCAP_USD()` *(getter)* | anyone | view | R-MCAP-1 | Y | — | — |
| `TICK_SPACING()` *(getter)* | anyone | view | — | Y | — | — |
| `USDC()` *(getter)* | anyone | view | — | Y | — | — |
| `deployer()` *(getter)* | anyone | view | — | Y | — | — |
| `feeBounds()` | anyone | view | — | Y | — | — |
| `feeRouter()` *(getter)* | anyone | view | — | Y | — | — |
| `hookInitCodeHash(address,bytes32,address,uint16,uint16)` | anyone | view | — | Y | — | — |
| `isLaunchPart(address)` *(getter)* | anyone | view | — | Y | — | — |
| `isPortal9Launch(address)` | anyone | view | — | Y | — | — |
| `isReserved(address,address)` | anyone | view | — | Y | IA1-003 | none (Info) |
| `launchCount()` | anyone | view | — | Y | — | — |
| `launches(address)` | anyone | view | — | Y | — | — |
| `lineControl()` *(getter)* | anyone | view | — | Y | — | — |
| `poolManager()` *(getter)* | anyone | view | — | Y | — | — |
| `positionManager()` *(getter)* | anyone | view | — | Y | — | — |
| `predictEscrow(address,bytes32)` | anyone | view | — | Y | — | — |
| `predictToken(address,bytes32,string,string)` | anyone | view | — | Y | — | — |
| `previewTerms(address,uint16,uint16,uint16[5])` | anyone | view | — | Y | — | — |
| `quoteRegistry()` *(getter)* | anyone | view | — | Y | — | — |
| `tokenAt(uint256)` | anyone | view | — | Y | — | — |
| `universalRouter()` *(getter)* | anyone | view | — | Y | — | — |
| `wired()` *(getter)* | anyone | view | — | Y | — | — |

#### `ArgusV6QuoteRegistry` (`src/ArgusV6QuoteRegistry.sol`, contract)

R-IDs naming this contract in `REQUIREMENTS.md`: R-QR-1, R-QR-2, R-QR-3, R-QR-4, R-QR-5, R-QR-6, R-QR-7, R-MCAP-5, R-MCAP-7, R-BSK-3.

| Function | Access | Kind | R-IDs | Reviewed (Y/N) | Finding IDs | PoC test |
|---|---|---|---|---|---|---|
| `admitBasket(address)` | BasketFactory (in `create`) | state-changing | R-BSK-2, R-QR-1 | Y | — | — |
| `admitQuote(address,uint8,bool,uint256,uint8)` | Safe | state-changing | R-QR-1, R-QR-2, R-QR-6; R-BSK-2 *(in body)* | Y | — | — |
| `bondPriceUsd(address,uint256)` | anyone (writes the shared bond price when stale, R-QR-7) | state-changing | R-QR-7 | Y | — | — |
| `refreshBondPrice(address)` | anyone (writes the shared bond price when stale, R-QR-7) | state-changing | — | Y | — | — |
| `setBasketFactory(address)` | Safe | state-changing | — | Y | — | — |
| `setMinCrankRaw(address,uint256)` | Safe | state-changing | — | Y | — | — |
| `setPricePools(address,(address,address,(address,address,uint24,int24,address),uint32,uint128)[],uint16)` | Safe | state-changing | R-QR-4, R-QR-7; R-QR-3 *(in body)* | Y | IA1-002 | test/ia/IA1RegistryFindings.t.sol::test_IA1_002_twoCurrentPricePoolsOutvoteTheTwap |
| `setPriceReadGasCap(uint256)` | Safe | state-changing | R-QR-3 | Y | — | — |
| `setPriceReader(bytes32,address)` | Safe | state-changing | R-QR-3, R-QR-4 | Y | — | — |
| `setPriceVenue(address,bytes32,bool)` | Safe | state-changing | R-QR-3 | Y | — | — |
| `setRevoked(address,bool)` | Safe | state-changing | R-QR-2 | Y | — | — |
| `DEFAULT_PRICE_READ_GAS_CAP()` *(getter)* | anyone | view | R-QR-3 | Y | — | — |
| `FLAG_FEE_ON_TRANSFER()` *(getter)* | anyone | view | — | Y | — | — |
| `FLAG_REBASING()` *(getter)* | anyone | view | R-QR-6 | Y | — | — |
| `MAX_PRICE_READ_GAS_CAP()` *(getter)* | anyone | view | — | Y | — | — |
| `MIN_PRICE_READ_GAS_CAP()` *(getter)* | anyone | view | R-QR-3 | Y | — | — |
| `PRICE_READ_GAS_OVERHEAD()` *(getter)* | anyone | view | R-QR-3 | Y | — | — |
| `admitted(address)` | anyone | view | R-QR-1 | Y | — | — |
| `basketCompositionHash(address)` *(getter)* | anyone | view | R-POR-4 | Y | — | — |
| `basketFactory()` *(getter)* | anyone | view | — | Y | — | — |
| `basketParts(address)` | anyone | view | — | Y | — | — |
| `bondPrice(address)` | anyone | view | — | Y | — | — |
| `decimals(address)` | anyone | view | — | Y | — | — |
| `feeOnTransferException()` *(getter)* | anyone | view | R-QR-6 | Y | — | — |
| `flags(address)` | anyone | view | — | Y | — | — |
| `isCurrentPriceOnly(bytes32)` | anyone | view | — | Y | — | — |
| `isPriceReader(address)` *(getter)* | anyone | view | R-POR-8 | Y | — | — |
| `isQuoteSymbol(bytes32)` *(getter)* | anyone | view | — | Y | — | — |
| `isUsd(address)` | anyone | view | — | Y | — | — |
| `kind(address)` | anyone | view | — | Y | — | — |
| `minCrankRaw(address)` | anyone | view | — | Y | — | — |
| `pricePools(address)` | anyone | view | — | Y | — | — |
| `priceReadGasCap()` *(getter)* | anyone | view | R-QR-3 | Y | — | — |
| `priceReader(bytes32)` | anyone | view | — | Y | — | — |
| `priceSourceHash(address)` | anyone | view | R-POR-4 | Y | — | — |
| `priceUsd(address)` | anyone | view | R-QR-3 | Y | IA1-002 | test/ia/IA1RegistryFindings.t.sol::test_IA1_002_twoCurrentPricePoolsOutvoteTheTwap |
| `priceVenues(address)` | anyone | view | — | Y | — | — |
| `revoked(address)` | anyone | view | — | Y | — | — |
| `safe()` *(inherited)* | anyone | view | — | Y | — | — |
| `symbolHash(address)` | anyone | view | — | Y | — | — |

#### `ArgusV6TaxHook` (`src/ArgusV6TaxHook.sol`, contract)

R-IDs naming this contract in `REQUIREMENTS.md`: R-POR-7, R-HOOK-1, R-HOOK-2, R-HOOK-2b, R-HOOK-3, R-HOOK-4, R-HOOK-5, R-HOOK-6, R-HOOK-7, R-HOOK-8, R-HOOK-9, R-HOOK-10, R-HOOK-11, R-HOOK-12, R-MCAP-3, R-MCAP-4, R-MCAP-6, R-MCAP-7.

| Function | Access | Kind | R-IDs | Reviewed (Y/N) | Finding IDs | PoC test |
|---|---|---|---|---|---|---|
| `afterSwap(address,(address,address,uint24,int24,address),(bool,int256,uint160),int256,bytes)` | PoolManager (inside an unlock) | state-changing | R-HOOK-11, R-HOOK-3, R-HOOK-6, R-HOOK-7, R-HOOK-8 | Y | — | — |
| `beforeInitialize(address,(address,address,uint24,int24,address),uint160)` | PoolManager (inside an unlock) | state-changing | — | Y | — | — |
| `beforeSwap(address,(address,address,uint24,int24,address),(bool,int256,uint160),bytes)` | PoolManager (inside an unlock) | state-changing | R-HOOK-1, R-HOOK-2, R-HOOK-4, R-HOOK-5, R-HOOK-8 | Y | — | — |
| `bindBond(int24)` | Portal (in the launch tx) | state-changing | — | Y | — | — |
| `bindSnipeList(address[])` | Portal (in the launch tx) | state-changing | — | Y | — | — |
| `refreshBond()` | anyone | state-changing | R-MCAP-7 | Y | — | — |
| `BOND_NEAR_TICKS()` *(getter)* | anyone | view | R-MCAP-7 | Y | — | — |
| `BOND_READ_GAS()` *(getter)* | anyone | view | R-QR-3 | Y | — | — |
| `BOND_REFRESH_FAR_BLOCKS()` *(getter)* | anyone | view | — | Y | — | — |
| `BOND_REFRESH_NEAR_BLOCKS()` *(getter)* | anyone | view | R-MCAP-7 | Y | — | — |
| `HOOK_FLAGS()` *(getter)* | anyone | view | R-HOOK-1, R-HOOK-12 | Y | — | — |
| `OPENING()` *(getter)* | anyone | view | — | Y | — | — |
| `SEED()` *(getter)* | anyone | view | R-POR-7 | Y | — | — |
| `TICK_SPACING()` *(getter)* | anyone | view | — | Y | — | — |
| `beforeAddLiquidity(address,(address,address,uint24,int24,address),(int24,int24,int256,bytes32),bytes)` | anyone | view | R-HOOK-12 | Y | IA1-001 (donate is ungated: no BEFORE_DONATE bit) | test/ia/IA1Findings.t.sol::test_IA1_001_donationBricksLiquidityCrank |
| `bondTickForPrice(uint256)` | anyone | view | R-MCAP-7 | Y | — | — |
| `bondTickLive()` | anyone | view | R-MCAP-7 | Y | — | — |
| `bonded()` | anyone | view | — | Y | — | — |
| `buyTaxBps()` *(getter)* | anyone | view | — | Y | — | — |
| `checkpoint()` | anyone | view | R-HOOK-8 | Y | — | — |
| `currentSurchargeBps(address,bool)` | anyone | view | — | Y | — | — |
| `dividendShareBps()` *(getter)* | anyone | view | R-HOOK-6 | Y | — | — |
| `effectiveRefTick()` | anyone | view | — | Y | — | — |
| `escrow()` *(getter)* | anyone | view | — | Y | — | — |
| `laneExecutor()` *(getter)* | anyone | view | — | Y | — | — |
| `launchedAt()` *(getter)* | anyone | view | — | Y | — | — |
| `locker()` *(getter)* | anyone | view | — | Y | — | — |
| `poolId()` *(getter)* | anyone | view | — | Y | — | — |
| `poolManager()` *(getter)* | anyone | view | R-FAC-2 | Y | — | — |
| `portal()` *(getter)* | anyone | view | — | Y | — | — |
| `positionManager()` *(getter)* | anyone | view | — | Y | — | — |
| `quote()` *(getter)* | anyone | view | — | Y | — | — |
| `quoteIsToken0()` *(getter)* | anyone | view | — | Y | — | — |
| `quoteRegistry()` *(getter)* | anyone | view | — | Y | — | — |
| `router()` *(getter)* | anyone | view | — | Y | — | — |
| `sellTaxBps()` *(getter)* | anyone | view | — | Y | — | — |
| `snipeListBound()` *(getter)* | anyone | view | — | Y | — | — |
| `snipeListed(address)` *(getter)* | anyone | view | R-HOOK-4 | Y | — | — |
| `token()` *(getter)* | anyone | view | — | Y | — | — |
| `totalFeeBps()` | anyone | view | — | Y | — | — |

#### `ArgusV6Token` (`src/ArgusV6Token.sol`, contract)

R-IDs naming this contract in `REQUIREMENTS.md`: R-HOOK-6, R-TOK-1, R-TOK-2, R-TOK-3, R-TOK-4, R-TOK-5, R-TOK-6.

| Function | Access | Kind | R-IDs | Reviewed (Y/N) | Finding IDs | PoC test |
|---|---|---|---|---|---|---|
| `accrueQuoteReward(uint256)` | the launch's hook | state-changing | R-HOOK-6, R-TOK-3 | Y | — | — |
| `approve(address,uint256)` *(inherited)* | any holder (OpenZeppelin ERC20, inherited) | state-changing | — | Y | — | — |
| `bindHook(address,address,address,address,address)` | Portal (launch tx only) | state-changing | R-TOK-6 | Y | — | — |
| `consumeClaim(address)` | the launch's escrow | state-changing | — | Y | — | — |
| `exclude(address)` | Portal (launch tx only) | state-changing | R-TOK-4, R-TOK-6 | Y | — | — |
| `markPool(address)` | anyone (only a contract whose `factory()` is a LineControl-approved DEX factory is excluded) | state-changing | R-TOK-5 | Y | — | — |
| `transfer(address,uint256)` *(inherited)* | any holder (OpenZeppelin ERC20, inherited) | state-changing | — | Y | — | — |
| `transferFrom(address,address,uint256)` *(inherited)* | an approved spender (OpenZeppelin ERC20, inherited) | state-changing | — | Y | — | — |
| `DEAD()` *(getter)* | anyone | view | — | Y | — | — |
| `FACTORY_CALL_GAS()` *(getter)* | anyone | view | R-TOK-5 | Y | — | — |
| `TOTAL_SUPPLY()` *(getter)* | anyone | view | R-TOK-1 | Y | — | — |
| `allowance(address,address)` *(inherited)* | anyone | view | — | Y | — | — |
| `balanceOf(address)` *(inherited)* | anyone | view | — | Y | — | — |
| `carryScaled()` | anyone | view | — | Y | — | — |
| `decimals()` *(inherited)* | anyone | view | — | Y | — | — |
| `eligibleSupply()` *(getter)* | anyone | view | — | Y | — | — |
| `escrow()` *(getter)* | anyone | view | — | Y | — | — |
| `hook()` *(getter)* | anyone | view | — | Y | — | — |
| `isExcluded(address)` *(getter)* | anyone | view | — | Y | — | — |
| `ledgerTotals()` | anyone | view | — | Y | — | — |
| `lineControl()` *(getter)* | anyone | view | — | Y | — | — |
| `locker()` *(getter)* | anyone | view | — | Y | — | — |
| `name()` *(inherited)* | anyone | view | — | Y | — | — |
| `pendingOf(address)` | anyone | view | — | Y | — | — |
| `poolForfeitRaw()` *(getter)* | anyone | view | R-TOK-5 | Y | — | — |
| `portal()` *(getter)* | anyone | view | — | Y | — | — |
| `rawLiability()` | anyone | view | — | Y | — | — |
| `symbol()` *(inherited)* | anyone | view | — | Y | — | — |
| `totalAccruedRaw()` | anyone | view | R-ESC-9 | Y | — | — |
| `totalReclassifiedRaw()` | anyone | view | R-ESC-1 | Y | — | — |
| `totalSupply()` *(inherited)* | anyone | view | — | Y | — | — |
| `vault()` *(getter)* | anyone | view | — | Y | — | — |

#### `ArgusV6HookFactory` (`src/factories/ArgusV6HookFactory.sol`, contract)

R-IDs naming this contract in `REQUIREMENTS.md`: R-POR-11.

| Function | Access | Kind | R-IDs | Reviewed (Y/N) | Finding IDs | PoC test |
|---|---|---|---|---|---|---|
| `deployHook(bytes32,(address,address,address,address,address,address,address,address,address,uint16,uint16))` | Portal | state-changing | — | Y | — | — |
| `setPortal(address)` *(inherited)* | deployer, one-shot (inherited from ArgusV6FactoryBase) | state-changing | — | Y | — | — |
| `deployer()` *(inherited)* | anyone | view | — | Y | — | — |
| `hookInitCodeHash((address,address,address,address,address,address,address,address,address,uint16,uint16))` | anyone | view | — | Y | — | — |
| `portal()` *(inherited)* | anyone | view | — | Y | — | — |
| `predictHook(bytes32,(address,address,address,address,address,address,address,address,address,uint16,uint16))` | anyone | view | — | Y | — | — |

#### `ArgusV6PartsFactory` (`src/factories/ArgusV6PartsFactory.sol`, contract)

R-IDs naming this contract in `REQUIREMENTS.md`: R-POR-11.

| Function | Access | Kind | R-IDs | Reviewed (Y/N) | Finding IDs | PoC test |
|---|---|---|---|---|---|---|
| `deployEscrow(address,bytes32)` | Portal | state-changing | — | Y | — | — |
| `deployLocker(address,bytes32)` | Portal | state-changing | — | Y | — | — |
| `setPortal(address)` *(inherited)* | deployer, one-shot (inherited from ArgusV6FactoryBase) | state-changing | — | Y | — | — |
| `deployer()` *(inherited)* | anyone | view | — | Y | — | — |
| `escrowInitCodeHash()` | anyone | view | — | Y | — | — |
| `laneExecutor()` *(getter)* | anyone | view | — | Y | — | — |
| `lockerInitCodeHash()` | anyone | view | — | Y | — | — |
| `poolManager()` *(getter)* | anyone | view | — | Y | — | — |
| `portal()` *(inherited)* | anyone | view | — | Y | — | — |
| `positionManager()` *(getter)* | anyone | view | — | Y | — | — |
| `predictEscrow(address,bytes32)` | anyone | view | — | Y | — | — |
| `predictLocker(address,bytes32)` | anyone | view | — | Y | — | — |

#### `ArgusV6TokenFactory` (`src/factories/ArgusV6TokenFactory.sol`, contract)

R-IDs naming this contract in `REQUIREMENTS.md`: R-POR-11.

| Function | Access | Kind | R-IDs | Reviewed (Y/N) | Finding IDs | PoC test |
|---|---|---|---|---|---|---|
| `deployToken(address,bytes32,string,string)` | Portal | state-changing | — | Y | — | — |
| `setPortal(address)` *(inherited)* | deployer, one-shot (inherited from ArgusV6FactoryBase) | state-changing | — | Y | — | — |
| `deployer()` *(inherited)* | anyone | view | — | Y | — | — |
| `portal()` *(inherited)* | anyone | view | — | Y | — | — |
| `predictToken(address,bytes32,string,string)` | anyone | view | — | Y | — | — |
| `tokenInitCodeHash(string,string)` | anyone | view | — | Y | — | — |

#### `ArgusV6LaunchMath` (`src/libraries/ArgusV6LaunchMath.sol`, library)

R-IDs naming this contract in `REQUIREMENTS.md`: none by name (see the contracts that use it).

| Function | Access | Kind | R-IDs | Reviewed (Y/N) | Finding IDs | PoC test |
|---|---|---|---|---|---|---|
| `anchorTicks(uint256,uint256,uint256,uint8,bool)` | anyone | view | R-MCAP-2 | Y | — | — |
| `launchDigest((string,string,bytes32,bytes32,bytes32,uint16,uint16,uint16[5],address,(PayoutMode,address,(address,uint16)[],bytes32,uint256),address[],uint256,address,uint256,uint256,bytes32,uint256,uint256),address,address,uint256,uint256)` | anyone | view | R-POR-13 | Y | — | — |
| `seedRange(bool,int24)` | anyone | view | — | Y | — | — |

#### `ArgusV6AeroLiteTwapReader` (`src/readers/ArgusV6AeroLiteTwapReader.sol`, contract)

R-IDs naming this contract in `REQUIREMENTS.md`: R-QR-3, R-QR-4.

| Function | Access | Kind | R-IDs | Reviewed (Y/N) | Finding IDs | PoC test |
|---|---|---|---|---|---|---|
| `confirm(address,(address,address,(address,address,uint24,int24,address),uint32,uint128))` *(inherited)* | anyone | view | — | Y | — | — |
| `currentPriceOnly()` *(inherited)* | anyone | view | — | Y | — | — |
| `read((address,bytes32,bool,uint8,uint8,uint32,uint128))` *(inherited)* | anyone | view | — | Y | IA1-004 | none (Info) |
| `venueKind()` | anyone | view | — | Y | — | — |

#### `ArgusV6TwapReaderBase` (`src/readers/ArgusV6TwapReaderBase.sol`, abstract contract)

R-IDs naming this contract in `REQUIREMENTS.md`: R-QR-3, R-QR-4.

| Function | Access | Kind | R-IDs | Reviewed (Y/N) | Finding IDs | PoC test |
|---|---|---|---|---|---|---|
| `confirm(address,(address,address,(address,address,uint24,int24,address),uint32,uint128))` | anyone | view | — | Y | — | — |
| `currentPriceOnly()` | anyone | view | R-QR-3 | Y | — | — |
| `read((address,bytes32,bool,uint8,uint8,uint32,uint128))` | anyone | view | — | Y | IA1-004 | none (Info) |
| `venueKind()` *(inherited)* | anyone | view | — | Y | — | — |

#### `ArgusV6UniV3TwapReader` (`src/readers/ArgusV6UniV3TwapReader.sol`, contract)

R-IDs naming this contract in `REQUIREMENTS.md`: R-QR-3, R-QR-4.

| Function | Access | Kind | R-IDs | Reviewed (Y/N) | Finding IDs | PoC test |
|---|---|---|---|---|---|---|
| `confirm(address,(address,address,(address,address,uint24,int24,address),uint32,uint128))` *(inherited)* | anyone | view | — | Y | — | — |
| `currentPriceOnly()` *(inherited)* | anyone | view | — | Y | — | — |
| `read((address,bytes32,bool,uint8,uint8,uint32,uint128))` *(inherited)* | anyone | view | — | Y | IA1-004 | none (Info) |
| `venueKind()` | anyone | view | — | Y | — | — |

#### `ArgusV6UniV4SpotReader` (`src/readers/ArgusV6UniV4SpotReader.sol`, contract)

R-IDs naming this contract in `REQUIREMENTS.md`: R-QR-3, R-QR-4.

| Function | Access | Kind | R-IDs | Reviewed (Y/N) | Finding IDs | PoC test |
|---|---|---|---|---|---|---|
| `confirm(address,(address,address,(address,address,uint24,int24,address),uint32,uint128))` | anyone | view | — | Y | — | — |
| `currentPriceOnly()` | anyone | view | — | Y | — | — |
| `read((address,bytes32,bool,uint8,uint8,uint32,uint128))` | anyone | view | — | Y | — | — |
| `venueKind()` | anyone | view | — | Y | — | — |


#### `ArgusV6FeeMath` (`src/libraries/ArgusV6FeeMath.sol`, library)

R-IDs naming this contract in `REQUIREMENTS.md`: none by name (see the contracts that use it).

No external surface (internal library, inlined into its callers). Its functions, for the review:

| Function | Visibility | Reviewed (Y/N) | Finding IDs | PoC test |
|---|---|---|---|---|
| `pipBounds()` | internal, view | Y | — | — |
| `quoteFeeFromGross(uint128 grossQuote, uint24 pips)` | internal, view | Y | — | — |
| `quoteFeeFromNet(uint128 netQuote, uint24 pips)` | internal, view | Y | — | — |
| `_inBounds(uint24 pips)` | private, view | Y | — | — |
| `_mulDivUp(uint256 a, uint256 b, uint256 d)` | private, view | Y | — | — |
| `_toHookDelta(uint256 amount)` | private, view | Y | — | — |

#### `ArgusV6SwapCases` (`src/libraries/ArgusV6SwapCases.sol`, library)

R-IDs naming this contract in `REQUIREMENTS.md`: none by name (see the contracts that use it).

No external surface (internal library, inlined into its callers). Its functions, for the review:

| Function | Visibility | Reviewed (Y/N) | Finding IDs | PoC test |
|---|---|---|---|---|
| `classify(bool zeroForOne, int256 amountSpecified, bool quoteIsToken0)` | internal, view | Y | — | — |
| `prepare(Shape memory s, uint128 specifiedAmount, uint24 pips, bool fullFeeExempt)` | internal, view | Y | — | — |
| `complete(ArgusV6SwapHandshake.PendingSwap memory p, uint128 specifiedAmount, uint128 coreInput, uint128 coreOutput, bool checkFill)` | internal, view | Y | — | — |

#### `ArgusV6SwapHandshake` (`src/libraries/ArgusV6SwapHandshake.sol`, library)

R-IDs naming this contract in `REQUIREMENTS.md`: none by name (see the contracts that use it).

No external surface (internal library, inlined into its callers). Its functions, for the review:

| Function | Visibility | Reviewed (Y/N) | Finding IDs | PoC test |
|---|---|---|---|---|
| `store(PendingSwap memory p)` | internal, state-changing | Y | — | — |
| `load()` | internal, view | Y | — | — |
| `clear()` | internal, state-changing | Y | — | — |

## make ci

`make ci` on this branch, default profile, `ARC_RPC_URL` unset (no fork opened), with the three IA-1 tests included:
**47 suites, 478 / 478 passed, 0 failed, 0 skipped; exit 0; 191 s wall (test phase 186.8 s; build already cached), build without warnings, sizes all under 24,000 bytes, check-reqs 107 / 107 on-chain MUSTs cited**. The IA-0 baseline was 475 / 475. The IA-1 PoCs pass by design (each asserts the bug).

IA-1 tests added (all under `contracts-portal9/test/ia/`):

| Test | What | Result |
|---|---|---|
| `IA1Findings.t.sol::test_IA1_001_donationBricksLiquidityCrank` | IA1-001 PoC (full line, unit) | PASS |
| `IA1RegistryFindings.t.sol::test_IA1_002_twoCurrentPricePoolsOutvoteTheTwap` | IA1-002 PoC (real registry and readers) | PASS |
| `IA1Coverage.t.sol::test_IA1_cov_seedRangeNeverExceedsSupply` | coverage measurement (14,182 start ticks), not a PoC | PASS |

Note for the machine: W2 and W3 ran forge at the same time as this window, so compile times here are inflated (the
first full via-IR build took 621 s).

## Questions

1. **IA1-001 severity: High or Critical?** I graded impact Major (I-12 and R-LCK-1 / R-EX-4 broken with economic effect;
   the lane's funds stay in the escrow and were destined for permanently locked LP anyway). The case for Critical: the
   freeze is at the griefer's will, can be topped up indefinitely for a few dollars, and no §7 power can repair it
   ("mainnet-irreversible breakage of a launch's lanes that cannot be repaired by a §7 power"). M's call for triage.
2. **IA1-001 fix: hook or locker?** Refusing donations in the hook (`BEFORE_DONATE`, bits 0x28EC) closes the class in one
   place but changes R-HOOK-1's bits, the miner and every precomputed hook address; a sign-aware locker settlement keeps
   the bits but is more code in the locker and the executor. I recommend the hook gate (a 0%-fee pool has no use for a
   donation). Either way it changes `src/` after IA, so it goes through remediation and verify.
3. **Is the two-pool band (TWAP + v4) meant to stop an adversary?** It cannot, because the v4 side is movable in the
   same transaction (U-1). If it is only a drift alarm, R-QR-3 could say so; if it is meant as a control, a v4 read that
   fails should refuse the launch rather than leave the TWAP alone.
4. **The launch fingerprint is opaque to the signer's wallet** (an EIP-3009 `nonce` or a Permit2 `bytes32` witness), so
   the wallet cannot show the launch details being authorised. That is how R-POR-13 is specified; should §8 require
   the front end to show the decoded `LaunchParams` and the digest next to the signature request?
5. **Ownership of IA1-001's downstream line** (`ArgusV6LaneExecutor.sol:426`): filed here as the locker's defect, per the
   placement rule; IA-3 may want to note the executor-side effect (a crank that reverts instead of skipping) in its
   I-12 review.
