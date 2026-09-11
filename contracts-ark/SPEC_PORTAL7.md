# SPEC/IMPLEMENTATION: PORTAL #7, USDC PAYOUTS FOR QUOTES THAT ARE NOT KEEP-LISTED

Built on branch `feat/portal7`, off `arc-chain` at `8e33272`, in an isolated worktree.
Nothing was deployed, broadcast, signed or sent. Nothing was pushed. No Portal #6
source, test, script or tool file was changed: `git diff --quiet 8e33272` over the 14
tracked #6 paths (every file named for Portal6, Splitter6, Token6 or Tracker6) exits 0.
Against `8e33272` the branch modifies exactly two existing files, the Makefile's census
pins and `freeze-tree.mjs` (a new `portal7` line table beside #6's, which is not touched);
the other 23 files it touches are new. `arc-chain` has since moved to `fdedf5f` (other
branches merged, `feat/keeper-nonusdc-quotes` among them); this branch was not rebased
onto it.

The design is the owner's (SPEC_QUOTE_AUTO_ADMISSION.md §5b) and qa-11
(`qa-11-usdc-payout.md` §2.3, §3.3 to §3.6, §4, §6.2 to §6.4). Where this document and the
source disagree, the source wins; §8 lists every place the build departed from the design.

**The owner's four decisions of 2026-09-11 are built in**: keeper rotation through a
Safe-controlled `ArgusKeeperForwarder` (§3.5), a Safe-set pool tier list with a cap per
tier (§4.3), the dead-route dividend share folding into liquidity as built (§3.4), and the
one-hour window with per-route ceilings sized by a rule (§6.3). §9 records each.

---

## 0. WHAT CHANGED FROM #6, AND WHY

| # | contract | new or copy | what it adds |
|---|---|---|---|
| 1 | `ArgusV4LaunchToken7` | copy of Token6 | a TENTH `initialize` argument, the payout asset. A QUOTE tracker pays in it; `quoteAsset()` still answers the pairing (qa-11 option ii) |
| 2 | `ArgusQuoteRouteRegistry` | new | `keep[quote]`, one validated route per quote, a `(venue, fee)` tier list with a cap per tier, the keeper. Admin the Safe, immutable, no upgrade |
| 3 | `ArgusUsdcConverter` | new | stateless second hop: sells the quote on v3, v2 or v4, pays the quote's own sell tax, returns USDC |
| 4 | `ArgusV4HookedSplitter7` | copy of Splitter6 | freezes keep-or-convert, the route, its tier's cap and the keeper at `initialize`; queues non-keep quote shares; keeper-only `convert`; stale fallback; USDC claims |
| 5 | `ArgusV4Portal7` | copy of Portal6 | the registry immutable; the payout asset to the token; `expectConvert`; splitter bound to the registry |
| 6 | `ArgusKeeperForwarder` | new | the keeper every launch freezes; the Safe chooses, instantly, which keys may call through it |

**Why a new Portal at all.** Treasury and creator are paid by the splitter, but holders are
paid by the tracker, whose `payoutAsset` is written by the token from a Portal argument and
has no setter or sweep. USDC dividends therefore need new Portal code (qa-11 §2.2). The
owner ruled that Portal #6 stays untouched and that #7 carries the new splitter, which
avoids putting new splitter code under every future #6 launch and re-mining every #6 hook
salt (SPEC_QUOTE_AUTO_ADMISSION.md §5b).

**Why a new token.** Reusing Token6 with USDC as its ninth argument would make
`token.quoteAsset()` report USDC on an ARGUS-paired pool, which partners' indexers read.
The owner chose a separate payout argument.

---

## 1. SIZES

`forge build --sizes`, forge 1.5.1-stable, solc 0.8.24, 200 runs, cancun, `foundry.toml`
unchanged. EIP-170 is 24,576 bytes.

| contract | runtime | margin | #6 counterpart |
|---|---|---|---|
| `ArgusV4Portal7` | 23,098 | 1,478 | Portal6 22,023 (2,553) |
| `ArgusV4HookedSplitter7` | 23,524 | 1,052 | Splitter6 16,672 (7,904) |
| `ArgusUsdcConverter` | 8,709 | 15,867 | new |
| `ArgusQuoteRouteRegistry` | 10,402 | 14,174 | new |
| `ArgusKeeperForwarder` | 948 | 23,628 | new |
| `ArgusV4LaunchToken7` | 5,530 | 19,046 | Token6 5,334 |
| `ArgusV4RewardTracker6` | 8,686 | 15,890 | unchanged, created by Token7 |

The splitter's 1,052-byte margin is the tightest number in the build. The owner's four
decisions cost it 189 bytes (it was 23,335 with 1,241 of margin): the conversion cap became
a frozen `uint32` packed beside `keeper` instead of a constant, with one new refusal
(`TierDisabled`) and a getter. The forwarder costs the splitter nothing: the frozen keeper
is simply the forwarder's address. The swap code, the depth reads and the route decoding
live in the converter precisely so the splitter keeps any margin at all; another feature on
the splitter should expect to move code out first. The Portal did not change.

Two legacy-codegen stack limits were hit and measured:

- Token7's ten arguments compile only with `extraExempt` moved to `memory` (the strings
  were already `memory` on #6 for the same reason).
- Portal7's ten-value token call with two calldata strings put the ABI encoder one slot
  over (`AsmCodeGen.cpp:67`). The names are copied to memory first. The twelfth
  constructor argument (the registry) was built on its own and compiles at the same
  runtime size, so there is nothing to gain by bundling the constructor into a struct.

---

## 2. THE TOKEN (`ArgusV4LaunchToken7`)

- `initialize(string,string,string,uint256,address,address,address,address[],address,address)`
  = `0x83c139e5`. #6's nine-argument form reverts against it (no fallback).
- `payoutAsset_` must be `quoteAsset_` or `defaultQuoteAsset`; anything else, zero
  included, is `PayoutAssetNotAllowed`, under every mode.
- QUOTE mode pays `payoutAsset_`; IN_KIND pays the token; NONE clones nothing.
- The tracker is #6's `ArgusV4RewardTracker6`, byte-identical, created by the constructor.
  Its `receive()` accepts native only for a USDC payout, which now includes every non-keep
  QUOTE launch.
- No mint after `initialize` and no owner power: #5's H1 to H3 run against this contract.

---

## 3. THE SPLITTER (`ArgusV4HookedSplitter7`)

### 3.1 Three paths, chosen once

| launch quote | behaviour |
|---|---|
| `defaultQuoteAsset` (USDC) | #6 exactly. The registry is never called. |
| keep-listed | #6 in kind, frozen at launch |
| anything else | `converts`: treasury, creator and dividend QUOTE shares are queued, not paid; the liquidity share stays quote principal |

Added to #6, and nothing else: three immutables (`registry`, `converter`,
`defaultQuoteAsset`), the `_freeze` read at `initialize`, a USDC-paying tracker counted as a
quote-side claimant when converting, the queue (`toConvertTreasury`, `toConvertCreator`,
`toConvertDividend`, all inside `accountedQuote6`), the frozen `keeper` and
`convertCapPpm`, `convert`, `releaseStale`, `claimableUsdc6` and `accountedUsdc6`, a third
leg on `claim`, and the views `route()` and `convertWindow()`. `initialize(SplitterConfig)`
and `bindRange` keep #6's selectors; Portal #7 calls them through #5's type as #6 does, and
`SplitterConfig` is imported from #6 so the struct cannot drift.

### 3.2 The freeze and the refusal grid

The registry is read once, fail-closed, and never again. `statusFor` answers keep, the
route, the keeper and the cap of the route's tier in one call, and all four are copied into
the clone. The grid, for a non-default quote:

| keep? | tracker pays | dividend | result |
|---|---|---|---|
| any | registry does not answer | any | `RegistryUnreadable` |
| convert | (no route, or a route for another quote) | any | `NoRoute` |
| convert | (the route's `(venue, fee)` tier is not enabled) | any | `TierDisabled` |
| convert | (no keeper) | any | `NoKeeper` |
| convert | the QUOTE | > 0 | `QuoteDividendCannotConvert` |
| keep | USDC (neither quote nor token) | > 0 | `PayoutAssetMismatch` |
| any | none | > 0 | folds into liquidity, as #6 (Portal #7 refuses it first, F-1) |
| convert | USDC or the token | any | launches |
| keep | the quote or the token | any | launches |

The keep row's refusal is reachable only if the Portal and the splitter read different
registries, which Portal #7's binding check prevents; it is there so that state fails
closed.

### 3.3 `convert(amountIn, minOut)`

Keeper-only (the frozen keeper is the Safe's forwarder, §3.5). Order: clamp to the queue;
read the route's quote-side depth through the converter (unreadable parks); cap to
min(`convertCapPpm` of depth, the route ceiling) left in the window (a zero budget reverts
`ConvertCapExhausted`); approve the converter for exactly `amountIn`; `try
converter.convert`; revoke; on failure emit `ConversionFailed` and change nothing. On
success measure this contract's own quote and USDC deltas, commit the budget, and split both
deltas over the three queued shares by cumulative rounding (each debit is at most its share;
the USDC parts sum exactly). Pay the dividend (transfer then `syncDeposit`; a failed
transfer parks to the tracker's `claimableUsdc6`), push the treasury (parks on failure),
accrue the creator. `claim` pays the USDC leg.

**The surcharge is debited from the queue and from nothing else**: the whole of what left
this balance (sale plus the quote's own sell tax) comes off the three queued shares. The
`balanceOf >= accountedQuote6` bound rests on the converter being the implementation's
immutable `converter` and on the `QuoteOverspent` receipt check; it is not a property of an
arbitrary converter.

| value | what it is | status |
|---|---|---|
| `convertCapPpm` | frozen per launch from the route's tier; 5,000 on the one seeded tier (v3, 1%) | 5,000 borrowed from the netting cap, then re-measured on the v3 route (§6.1); any other tier is measured before it is enabled (§4.3) |
| `maxPerWindow` | per route, the Safe's input at registration, frozen with the route | sized by the owner's rule (§6.3); 280,000 ARGUS in the deploy seed |
| `CONVERT_WINDOW` | 1 hour, timestamp, a constant | the owner's default (§9, decision 4); not measured |
| `STALE_AFTER` | 7 days, a constant | the owner's N |

### 3.4 The stale fallback

`releaseStale()` is permissionless. After `STALE_AFTER` with queued shares and no
successful conversion it pays the treasury (push, parks on failure) and the creator
(accrue) in the QUOTE, and moves the dividend share into `pendingPrincipalQuote6`.

The clock restarts at every successful conversion and at the FIRST queue after one. It is
not keyed on "the queue went from empty": the converter keeps one unit back (§4.2), so a
full conversion leaves a unit or two queued, and an emptiness key would make the next
revenue after an idle week releasable in kind on arrival. `test_T3` pins the case.

**What the folded dividend share can do**: the locker adds liquidity in the pool's ratio,
and each crank's liquidity bucket is sized to that ratio, so quote principal with no token
beside it is mostly parked for good. It stays owed to the position inside the launch; no
holder receives it. The owner ruled to keep this as built (§9, decision 3).

### 3.5 The keeper forwarder (`ArgusKeeperForwarder`)

Every launch freezes its keeper in `initialize` and never reads the registry again, so a
key frozen there could never be rotated. The Safe sets the registry's keeper to its
`ArgusKeeperForwarder` instead: what every launch freezes is the forwarder's address, and
the keys behind it are the Safe's to change on live launches.

- `admin` is the Safe, an immutable with no transfer, no renounce and no upgrade.
- `setKeeper(key, allowed)` is Safe-only and INSTANT. More than one key may be accepted at
  once, so a rotation adds the new key before it refuses the old one and never leaves a gap.
- `convert(splitter, amountIn, minOut)` is accepted-keys-only and calls the named
  splitter's `convert` as its frozen keeper; the splitter's result and its reverts come
  back unchanged. It holds nothing and has no payable entry point.
- Any `splitter` may be named: a contract that did not freeze this forwarder refuses it
  (`NotKeeper`), and nothing else trusts the forwarder.

**Why instant.** Rotation only narrows who may call a crank each launch already bounds: the
frozen tier cap and route ceiling per window, the frozen route, the frozen recipients.
Choosing the caller moves no money. What the Safe does gain is the power to stop every live
launch's conversions at once by accepting no key; each launch's `releaseStale` still pays
out in kind after seven days.

**Not enforced by the registry.** The registry's `setKeeper` still accepts any address, so
"every launch freezes the forwarder" holds because the Safe sets it that way. The deploy
script's `verify(address)` and `verify-portal7-bytecode.mjs` both read `registry.keeper()`
after wiring and refuse anything that is not this tree's forwarder with the Safe as admin
(fork `test_D6` is the control, a registry wired to a plain key). §9 asks whether the
registry should refuse a non-forwarder outright (D9).

---

## 4. THE REGISTRY AND THE CONVERTER

### 4.1 `ArgusQuoteRouteRegistry`

| write | gate | delay |
|---|---|---|
| `setKeep(quote, bool)` | Safe | instant; future launches only |
| `setKeeper(address)` | Safe | instant; future launches only (frozen per launch); the Safe's forwarder |
| `queueRoute` / `executeRoute(quote, hash)` / `cancelRoute` | Safe | 4 hours; execute names the hash; a re-queue overwrites and restarts |
| `queueTier` / `executeTier(venue, fee, capPpm)` / `cancelTier` | Safe | 4 hours, the route delay; execute names the cap; a re-queue overwrites and restarts |

A route is the tagged struct `{venue, quote, pool, usdc, fee, tickSpacing, surchargeBps,
maxPerWindow}`, validated on queue AND on execute:

- v3: `getPool(quote, USDC, fee) == pool` on the canonical factory `0xf0db7b58…`.
- v2: `getPair(quote, USDC) == pair` on `0x89e5DB8B…`, with the fee field the pair's
  fixed 3000 (`RouteV2FeeMismatch` otherwise).
- v4: hooks zero (not a field), a static fee, currencies exactly {quote, USDC or native},
  and the pool initialized in StateView.
- all: the route's `(venue, fee)` tier is enabled (`RouteTierDisabled`), checked after
  the venue shape so a wrong pool fails as a wrong pool; `maxPerWindow != 0`;
  `surchargeBps <= 1000`; and `surchargeBps >= ` the quote's own `currentTaxes()` sell tax
  when it answers.

USDC is never a quote in the registry; `statusFor(USDC)` reports kept with no route and a
zero cap.

### 4.2 `ArgusUsdcConverter`

Stateless; one transient slot holds the address a callback may come from (the v3 pool or
the v4 PoolManager) and doubles as the reentrancy lock. `convert(route, amountIn, minOut)`:

1. pull `amountIn` from the caller; measure what arrived;
2. sell `(received - 1) * 10000 / (10000 + surchargeBps)` on the route;
3. **refuse unless part of this call's buffer is left** (`SurchargeNotCovered`): the
   `ArgusTaxToken` clamp is `surcharge = min(value * t, remaining)`, so a non-zero
   remainder proves the clamp did not reduce the surcharge. This is a statement about that
   clamp shape, not a proof that the tax equals the headroom;
4. refuse below `minOut`; return the leftover quote and send the USDC;
5. refuse if the caller's balance fell by more than `amountIn` (`SenderOverdrawn`).

v4 native USDC is taken through a `receive()` gated to the PoolManager during a v4 swap and
paid out through the `0x3600` view, so the splitter never receives native. #6's property
that the splitter has no `receive()` is kept, not waived. Sub-1e12-wei dust can stay in the
converter and is swept into a later caller's measured output.

### 4.3 The tier list, and how a tier gets measured

A tier is a `(venue, fee)` pair carrying a conversion cap in ppm of the route's quote-side
depth; `tierCapPpm[venue][fee]`, zero meaning disabled.

- **The seed.** The constructor enables exactly one tier, from constants a reviewer reads
  in the source rather than in constructor calldata: `SEEDED_TIER_FEE` 10000 on v3 at
  `SEEDED_TIER_CAP_PPM` 5,000, the measured one (§6.1). Every v2 pair, every other v3 fee
  and every v4 fee starts disabled (unit `test_T1` probes them).
- **Every change is queued**, four hours, the route delay: enabling, changing a cap and
  disabling alike, because each changes what future launches are built from. A quote that
  must stop launching at once has the Portal's instant `revokeQuote`.
- **What a tier may be.** v2 only at the pair's fixed 3000; v3 only at a fee the canonical
  factory has enabled (`feeAmountTickSpacing(fee) != 0`); v4 at any static fee; never NONE.
  A cap may not exceed 1,000,000 ppm, the unit's own bound: the policy is the measurement,
  not a number in the code.
- **Frozen per launch.** `statusFor` reports the cap of the tier the route sits on NOW, and
  the splitter copies it into `convertCapPpm`. A later tier change never reaches a live
  launch (unit `test_F2`: a launch built at 5,000 keeps 5,000 after the tier is cut to 100,
  and a launch built after the cut budgets at 100). A tier disabled under an installed route
  leaves the route in the book, reports a zero cap, and every new launch on it is refused
  `TierDisabled` (unit `test_T4`, `test_R7`).

**How a tier gets measured before the Safe enables it.** The seeded tier's number came from
this procedure, and any other tier follows it:

1. **Run the ladder on the tier.** For v3, `test/fork/Portal7RouteSandwich.t.sol` is the
   ladder: set the new fee in `_mockRoute` (a zero-tax 18-decimal token on a fresh pool at
   that fee, full range) and run S1; run S2 (ten times deeper: the ppm figures must not
   move, or one ppm number is the wrong shape for the tier); and where a real quote has a
   pool on that tier, run S3 against it. For v2 and v4 there is no route ladder yet: the
   rung (front-run, the converter's own sale, back-run) must be re-aimed at the converter's
   v2 or v4 path first.
2. **Read the break-even**: the smallest victim size, in ppm of depth, at which the best
   sandwich wins.
3. **Set the cap at no more than half the break-even**, rounded down. The seed is the
   rule's origin: break-even between 10,000 and 11,000 ppm on a zero-tax 1% pool, cap 5,000,
   where the best sandwich loses 50 ppm of depth.
4. **Run S4, the JIT on the denominator**, to confirm that the route ceiling, not the ppm
   cap, is what bounds a stolen key on that tier.
5. **Record the ladder in this document, then queue the tier.** The four hours are the
   review window.

An expectation, not a measurement: the attacker pays the pool fee on both legs, so the
break-even should move roughly with the fee, and a lower-fee tier should expect a lower cap.

**BARC's pool is v4 at fee 2500**, so BARC stays unconvertible until (v4, 2500) is measured
and enabled: no BARC route can be queued (`RouteTierDisabled`), so a BARC launch that is not
keep-listed is refused at the splitter (`NoRoute`). Keep-listing BARC pays it in kind in the
meantime. Unit `test_T5` is the case, refused and then accepted once the tier is enabled.

---

## 5. THE PORTAL (`ArgusV4Portal7`)

- `registry`: the twelfth constructor argument, an immutable. It must have code and
  `usdc() == defaultQuoteAsset`.
- `splitterImpl` must answer `registry()` and `defaultQuoteAsset()` equal to the Portal's,
  at construction and on every SPLITTER_IMPL candidate at queue and execute
  (`SplitterRegistryMismatch`). #6's splitter has neither getter and is refused.
- The payout asset is read before anything is deployed: the default quote answers itself
  without a call; any other quote reads `registry.payoutAssetFor`, fail-closed.
- `V4HookedLaunchParams7.expectConvert`: 0 either, 1 the quote, 2 USDC; a mismatch reverts
  `PayoutAssetChanged(payout)`; above 2 reads as 0. Appending it moves `launch`'s selector.
- Carried over unchanged: the instant allowlist, the non-revocable default, G1, the queued
  timelock raise, the hook-code screen and bound, the eleven-word record (word 10 is the
  pairing quote).
- The owner's four decisions changed nothing here: the tier cap and the keeper live in the
  registry and the splitter.

---

## 6. MEASUREMENTS

### 6.1 The route sandwich ladder (`test/fork/Portal7RouteSandwich.t.sol`, pin 20,357,000)

The victim is the real converter selling into a full-range v3 pool; the attacker is the
optimal one (sells exactly its balance, so ARGUS's clamp charges it no surcharge; pays the
1% buy skim on the back-run). Best P&L per rung, in ppm of the route's quote-side depth:

| victim ppm | S1 zero-tax mock, ~$75k | S2 same, ~$750k | S3 real ARGUS |
|---|---|---|---|
| 250 | -4 | -4 | -7 |
| 1,000 | -17 | -17 | -27 |
| 3,000 | -41 | -41 | -71 |
| **5,000 (the seeded cap)** | **-50** | **-50** | **-99** |
| 8,000 | -34 | -34 | -114 |
| 10,000 | -5 | -5 | -105 |
| 11,000 | +27 | +27 | -95 |
| 14,000 | +490 | +490 | -45 |
| 16,000 | +1,129 | +1,129 | +6 |
| 24,000 | +4,534 | +4,534 | +1,055 |

- **The cap transfers.** On a zero-tax 1% v3 route the break-even is between 10,000 and
  11,000 ppm and the best sandwich at 5,000 loses 50 ppm of depth, the same figures the v4
  launch-curve ladder measured (`ArgusV4HookedSandwich.t.sol`).
- **ppm is the right shape**: ten times the depth, identical ppm figures. That is what the
  maths predicts, not a fixture shortcut: S1 and S2 are real Uniswap v3 pools minted
  through the canonical position manager, both full range at the same price, and the
  ladder sizes every trade in ppm of the pool's own depth. A full-range position is
  constant product, which is scale-free, so ten times both reserves makes every trade and
  every P&L ten times larger and leaves each ppm figure where it was.
- **ARGUS's tax moves the break-even out** to between 14,000 and 16,000 ppm.

**S4, the JIT attack on the denominator.** A position of 30 times the pool's in-range L,
one spacing either side of spot, inflated the depth the converter reads from 51.75M to
3.66B ARGUS (70.7x), and the ppm budget from 258,765 to 18.29M ARGUS. The test's 5M ARGUS
ceiling bound the conversion at exactly the ceiling (realised 7,493.93 USDC for 5M ARGUS
sale plus surcharge). The ceiling, not the ppm, is what bounds a stolen key against a JIT.

### 6.2 A real ARGUS launch (`test/fork/Portal7Fork.t.sol` F1)

21,096.38 ARGUS queued and converted on the live pool, through the forwarder; ARGUS's
surcharge was 208.88 ARGUS, exactly 1% of the sale, and was debited from the queue. 31.65
USDC realised: 4.34 to the treasury, 15.61 to the creator (claimed), 11.71 to a holder
(claimed from the tracker). No named recipient received ARGUS.

### 6.3 The ceiling sizing rule, and the ARGUS route's value

**The rule (owner's decision 4).** A route's `maxPerWindow` is set by the Safe when the
route is registered: the amount whose sale moves the route's price about 1%, measured at
registration. It is applied in the unit the ceiling meters. `maxPerWindow` bounds the
splitter's own quote balance delta per window, which is the sale plus the quote's own sell
surcharge, so:

    maxPerWindow = S * (10000 + surchargeBps) / 10000, rounded down to two significant figures

where S is the sale, pool fee included, that moves the route's spot price down 1%. The USD
value at spot is reported beside it; the ceiling itself is in quote units because that is
what the registry stores and the splitter meters (D10).

**The ARGUS v3 route, measured at block 20,371,900**, the latest Arc block on the day
(`test/fork/Portal7CeilingSizing.t.sol`; the fork suite's 20,357,000 is not "today"):

| quantity | value |
|---|---|
| ARGUS spot | 0.0013496 USDC |
| S, the sale that moves the price 1% (pool fee included) | 280,511.64 ARGUS |
| S at spot | $378.57 |
| USDC that sale returns | 372.90 |
| S plus ARGUS's 1% surcharge | 283,316.75 ARGUS |
| **the ceiling, two significant figures** | **280,000 ARGUS, about $377.88 at spot** |
| the route's quote-side depth | 55,124,398.5 ARGUS |
| the seeded 5,000 ppm of that depth | 275,622.0 ARGUS |

M1 measures S by a price-limited swap on the real pool whose callback reverts with the two
deltas, so no token moves, and asserts the deploy script's `ARGUS_ROUTE_MAX_PER_WINDOW` is
exactly what the rule yields at the pin. M2 hands the REAL converter exactly 280,000 ARGUS:
it spent 279,999.99 ARGUS (sale plus surcharge), realised 368.56 USDC, and moved the price
9,885 ppm (0.99%).

**Why the two bounds agree, and why the ceiling still matters.** On a pool nobody has
inflated the ppm cap and the 1% ceiling are the same size by construction: a 1% price move
is about 0.5% of the in-range virtual reserve, and the seeded cap is 5,000 ppm of that
reserve. They part company under a JIT: the ppm budget follows an inflated depth (S4:
70.7x), while the ceiling, a fixed quote amount written at registration, does not. On the
ARGUS route today the ceiling holds a stolen key to about $378 an hour until the Safe
rotates it out.

**Where the value lives.** `script/DeployPortal7.s.sol`, `ARGUS_ROUTE_MAX_PER_WINDOW`,
inside `argusRouteSeed()`. The preflight (P16) checks the seed against the live factory and
ARGUS's reported tax, and the report prints it as the Safe's `queueRoute` calldata with the
hash `executeRoute` names. The deployer cannot install it: the registry's admin is the Safe.
**Re-measure on the day the Safe queues the route** and edit the constant if the pool has
moved; M1 fails when the constant and the measurement at its pin disagree.

---

## 7. TESTS

| file | tests | result |
|---|---|---|
| `test/unit/ArgusV4LaunchToken7.t.sol` | 26 | pass |
| `test/unit/ArgusQuoteRouteRegistry.t.sol` | 22 | pass |
| `test/unit/ArgusUsdcConverter.t.sol` | 17 (one fuzz, 512 runs) | pass |
| `test/unit/ArgusV4HookedSplitter7.t.sol` | 31 (three fuzz, 512 runs each) | pass |
| `test/unit/ArgusV4Portal7.t.sol` | 19 | pass |
| `test/unit/ArgusKeeperForwarder.t.sol` | 4 | pass |
| **unit, new** | **119** | **119 pass** |
| `test/fork/Portal7Fork.t.sol` | 6 | pass |
| `test/fork/Portal7RouteSandwich.t.sol` | 4 | pass |
| `test/fork/Portal7CeilingSizing.t.sol` | 2 | pass |
| `test/fork/DeployPortal7Script.t.sol` | 7 | pass |
| **fork, new** | **19** | **19 pass** |

The full unit suite is 866 of 866 (80 suites).

The qa-11 §6.3 list, where each item lives:

- differential USDC path with a reverting registry: Splitter7 `test_X1` (five scenarios,
  netting swaps really run and fail, balances and the whole log stream compared) and
  `testFuzz_X1b`; fork `test_F3`;
- keep-listed quote as #6 in kind: `test_X2`;
- non-keep paid in USDC, zero quote to a name, liquidity as quote principal: `test_N1`,
  fork `test_F1`;
- refusals at `initialize`: `test_R1` to `test_R5` and `test_R7` (the grid);
- freeze: `test_F1`, every registry value changed (the tier cap included) and the
  registry made to revert after launch;
- conversion failure and retry: `test_C1`; fork `test_F5`;
- allocate from realised under a 1,000x price move: `test_A1`, `test_A2`;
- cap, ceiling and a stolen keeper at minOut 0: `test_K1` to `test_K3`; fork S4;
- surcharge and fee-on-transfer quotes cannot push `balanceOf` below `accountedQuote6`:
  `test_S1`, `test_S2`; converter `test_T1` to `test_T3`;
- stale fallback: `test_T1` to `test_T3`; fork `test_F5`;
- conservation fuzz: `testFuzz_Z1_conservation`;
- tracker pays USDC on an ARGUS pool, native accepted, record word 10 is ARGUS: fork
  `test_F2`, Token7 `test_Q5`, `test_N5`;
- BABYARGUS untouched: fork `test_F4`;
- the sandwich ladder and the JIT attack: §6.1;
- a hook salt mined before a splitter change failing after it: Portal7 `test_B4` (the
  salt is mined from `predictSplitter` and `hookInitCodeHash`, the SPLITTER_IMPL pointer
  is moved through queue and execute, both reads move, `predictHook` marks the old salt
  invalid, and a re-mine against the new splitter is valid);
- deploy-script assertions: `DeployPortal7Script.t.sol`.

The owner's decisions, where each is tested:

- **keeper rotation**: forwarder `test_W1` to `test_W4` (the admin is fixed, only the Safe
  sets keys, only accepted keys call, a call passes through intact); Splitter7 `test_K5`
  (a key rotated on a live launch: the old key refused, the new one converting, neither
  able to call the splitter directly) and `test_K6` (a stolen key through the forwarder,
  minOut 0, bounded by the route ceiling inside a window, then rotated out); fork `test_F6`
  (the same rotation on a live ARGUS launch on the real route); fork `test_D6` (verify reads
  the wired forwarder back and refuses a plain key);
- **the tier list**: registry `test_T1` (the seed and nothing else), `test_T2` (the queue),
  `test_T3` (what a tier may be), `test_T4` (a disabled tier under an installed route),
  `test_T5` (BARC's v4 fee 2500, refused then enabled), `test_V1` to `test_V3` (a route
  waits for its tier, v2 included); Splitter7 `test_R7` (`TierDisabled`) and `test_F2`
  (a tier change never reaches a live launch); fork `test_D5` (the first launch freezes the
  seeded cap);
- **the ceiling rule**: fork `test_M1` (the measurement, and the constant equals it) and
  `test_M2` (the seed end to end through the real converter); fork `test_D7` (the seed's
  preflight refuses a sell tax above its buffer, the control).

Gates run by hand (there is no `make` on the build machine): the census (§10), the anchor
check (`prove-mutant-anchors.mjs`: 271 anchors, 349 verdicts, exit 0), the freeze-tree
selftest (50 of 50), and the full unit suite. The keeper gates fail on arc-chain `8e33272`
itself, before this branch (§10).

---

## 8. DEVIATIONS FROM THE DESIGN

| # | the design said | the build does | why |
|---|---|---|---|
| D1 | route struct `{venue, pool, key, usdcCurrency, fee, maxPerWindow}` | adds `quote` and `surchargeBps`; the v4 key is `fee` and `tickSpacing` with hooks fixed at zero | `quote`, so `convert(route, amountIn, minOut)` is self-contained; `surchargeBps`, the buffer the owner's "pay the tax" ruling needs, per route |
| D2 | the converter "pulls exactly the amount it sells" (qa-11) | pulls `amountIn`, sells a buffered part, returns the rest; net pulled is sale plus surcharge | the owner ruled the tax must be paid (§5b), which needs the buffer |
| D3 | one unit less than the queue is not mentioned | a full conversion leaves a unit or two queued | the converter keeps one unit back to prove the clamp did not bind; the stale clock is keyed so this cannot make new revenue stale |
| D4 | "a gated `receive()` [on the splitter] only if v4 native routes are supported" | v4 native routes are supported, but the splitter never receives native, so it keeps #6's property of having no `receive()`; the gated one is on the CONVERTER | the converter pays the splitter through the `0x3600` view of the same balance. A departure from the literal text; the property an auditor checks on the splitter is preserved |
| D5 | "per window", length unstated | `CONVERT_WINDOW = 1 hour`, timestamp | the permissionless-crank campaign (F-2) the 8-block window answers does not exist for a keeper-only call; what is left is a stolen key, where the window sets the rate. The owner kept one hour (decision 4). Unmeasured |
| D6 | the Portal reads "keep(q)" | the Portal reads `payoutAssetFor(q)` | one call returns the tenth argument directly |
| D7 | two refusals at the splitter plus "no route" | a fifth: a kept quote with a USDC tracker and a dividend (`PayoutAssetMismatch`) | found by the refusal grid; fails closed on a registry mismatch |
| D8 | a registry `keeper` | frozen per launch, like the route; the frozen keeper is the Safe's forwarder, whose keys rotate instantly | "never read the registry again", and the owner's rotation ruling (decision 1) |
| D9 | "Splitter7's `convert` is callable only through the forwarder" | true of every launch whose registry keeper is the forwarder; the registry's `setKeeper` still accepts any address, and `verify(address)` and `verify-portal7-bytecode.mjs` refuse a non-forwarder keeper after wiring | enforcing it in the registry is design the ruling did not ask for; §9 asks |
| D10 | the ceiling is "the USD amount that moves the route's price about 1%" | the ceiling is in quote units, sized to the SPENT amount (sale plus the quote's own surcharge) whose sale moves the price 1%, rounded down to two significant figures; the USD value is reported beside it | the registry stores and the splitter meters quote units, and what it meters is the spend, not the pool's input |
| D11 | the tier cap is set by the Safe per tier | a 1,000,000 ppm upper bound in the code, and a v3 tier must be a fee the canonical factory enables | the unit's own bound and the venue's own rule; neither is a policy number |

Nothing in the design was found impossible.

---

## 9. OWNER DECISIONS, AND WHAT IS STILL OPEN

**Decided on 2026-09-11, and built:**

1. **Keeper rotation: a Safe-controlled forwarder.** `ArgusKeeperForwarder` (§3.5). Every
   launch freezes it as the keeper; the Safe changes the accepted keys instantly; launches
   still never read the registry after `initialize`.
2. **Pool tiers: a Safe-set tier list.** The fee-10000 rule is gone; a route's
   `(venue, fee)` must be an enabled tier, every tier change is queued four hours, each
   launch freezes its tier's cap, and only (v3, 10000) at 5,000 ppm is seeded (§4.3). v2
   and every other tier, BARC's v4 fee 2500 included, stay disabled until measured.
3. **Dead-route dividend share: fold into liquidity, as built.** No change (§3.4).
4. **Defaults.** The one-hour window stays. Per-route ceilings are the Safe's at
   registration, sized by the 1% rule (§6.3); the ARGUS v3 route's value today is 280,000
   ARGUS, about $378, in the deploy script's `ARGUS_ROUTE_MAX_PER_WINDOW`.

**Still open:**

1. **Should the registry refuse a keeper that is not a forwarder?** (D9) Today a Safe that
   set a plain key would freeze it, unrotatable, into every launch built until the next
   `setKeeper`. A check such as "has code and answers `admin() == admin`" would close that;
   it would also stop the Safe using any other contract as a keeper.
2. **The next tier needs a ladder that does not exist yet.** The route ladder is v3-only.
   BARC's (v4, 2500) needs the rung re-aimed at the converter's v4 path, and a v2 tier the
   same for v2, before either can be measured (§4.3 step 1).
3. **Rotation is instant; detection is not.** A stolen key converts up to one cap per hour
   on every live launch until someone notices. The key's transactions are identifiable by
   sender; alerting on them is keeper-side work and is not built.

---

## 10. CENSUS AND GATES

`make census` was RED on arc-chain before this branch: 18/9/54 against pins of 14/8/41
(Portal #6's four contracts, one library and 13 unexamined rows were never restated). The
pins are now 24/9/80, with the two groups recorded apart in the Makefile. 292 paths, 0
violations. The 26 new unexamined rows are all `via:` rows in the converter (9, each a send
that reverts) and Splitter7 (17, eleven of them Splitter6's rows on the copied code),
diffed over the full table; none left. The forwarder adds one path (its `convert` call,
which bubbles the splitter's revert) and no unexamined row.

The keeper gates (`keeper.test.mjs`, `prove-rpc-fakes.mjs`, `prove-guards.mjs`) fail on
arc-chain `8e33272` unchanged. Measured by running all three in a clean checkout of
`8e33272` (no tracked file modified) and again on this branch: 92 of 94 pass in both, with
the same two failures, "reads the hooked creator off the splitter, and the parked balance
in 6dp" (a fake that refuses `claim(address)` on #5's splitter) and "binds every RPC test
double" (the roster count). Exit codes 1, 2 and 1 in both trees. This branch changes no
file under `tools/keeper/`. Not caused and not fixed here. `arc-chain` has since moved to
`fdedf5f`, whose history includes a commit titled "prove-rpc-fakes runs clean"; the gates
were not re-run there.

---

## 11. WHAT IS NOT VERIFIED

- **Nothing was run against the live chain.** The deploy script was rehearsed on a fork;
  `deploy-portal7.bat` was never run; its freeze gate (G3) refuses a SHA the remote has not
  seen, and the branch is not pushed. `verify-portal7-bytecode.mjs` is syntax-checked and
  its artifacts resolve; there is no Portal #7 to point it at.
- **Arc's precompiles.** Every `0x3600` move on the fork runs through `ArcNativeUsdcShim`;
  the first real conversion should be a small one.
- **The keeper.** `forwarder.convert(splitter, amountIn, minOut)` needs an off-chain
  `minOut` and a keeper that collects non-USDC launches. At `8e33272`, `plan.mjs:581-605`
  refuses them. `arc-chain` has since merged `feat/keeper-nonusdc-quotes`, which this
  branch does not contain and which was not examined here. No key has ever been accepted
  by a live forwarder.
- **One tier has been measured.** The seeded (v3, 1%) cap is the only ladder result; there
  is no v2 or v4 route ladder.
- **The ARGUS ceiling is a measurement at block 20,371,900.** It must be re-measured on the
  day the route is queued.
- **v4 routes** are unit-tested against a constant-price manager, never a real v4 pool.
  No ARGUS/USDC v4 pool was looked for.
- **The window length** is unmeasured; the ladder measures per displacement.
- **Web and keeper changes** (qa-11 §6.2 row 5) are out of scope.
