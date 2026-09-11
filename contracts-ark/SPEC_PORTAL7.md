# SPEC/IMPLEMENTATION: PORTAL #7, USDC PAYOUTS FOR QUOTES THAT ARE NOT KEEP-LISTED

Built on branch `feat/portal7`, rebased onto `arc-chain` at `fdedf5f` (which merged
`feat/keeper-nonusdc-quotes`), in an isolated worktree. Nothing was deployed, broadcast,
signed or sent. Nothing was pushed. No Portal #6 source, test, script or tool file was
changed: `git diff --quiet fdedf5f` over the 14 tracked #6 paths (every file named for
Portal6, Splitter6, Token6 or Tracker6) exits 0. Against `fdedf5f` the branch modifies
exactly two existing files, the Makefile's census pins and `freeze-tree.mjs` (a new
`portal7` line table beside #6's, which is not touched); the other 23 files it touches are
new.

The design is the owner's (SPEC_QUOTE_AUTO_ADMISSION.md §5b) and qa-11
(`qa-11-usdc-payout.md` §2.3, §3.3 to §3.6, §4, §6.2 to §6.4). Where this document and the
source disagree, the source wins; §8 lists every place the build departed from the design,
and §8.1 every review finding and what was done about it.

**The owner's four decisions of 2026-09-11 are built in**: keeper rotation through a
Safe-controlled `ArgusKeeperForwarder` (§3.5), a Safe-set pool tier list with a cap per
tier (§4.3), the dead-route dividend share folding into liquidity as built (§3.4), and the
one-hour window with per-route ceilings sized by a rule (§6.3). §9 records each.

**Reviews A (Portal7, Token7, the converter) and B (Splitter7, the registry, the
forwarder) are folded in**, including review B's one Medium: the conversion window is now
metered PER ROUTE, in the forwarder (§3.5).

---

## 0. WHAT CHANGED FROM #6, AND WHY

| # | contract | new or copy | what it adds |
|---|---|---|---|
| 1 | `ArgusV4LaunchToken7` | copy of Token6 | a TENTH `initialize` argument, the payout asset. A QUOTE tracker pays in it; `quoteAsset()` still answers the pairing (qa-11 option ii) |
| 2 | `ArgusQuoteRouteRegistry` | new | `keep[quote]`, one validated route per quote, a `(venue, fee)` tier list with a cap per tier, and the keeper it creates. Admin the Safe, immutable, no upgrade |
| 3 | `ArgusUsdcConverter` | new | stateless second hop: sells the quote on v3, v2 or v4, pays the quote's own sell tax, returns USDC |
| 4 | `ArgusV4HookedSplitter7` | copy of Splitter6 | freezes keep-or-convert, the route, its tier's cap and the keeper at `initialize`; queues non-keep quote shares; keeper-only `convert`; stale fallback; USDC claims |
| 5 | `ArgusV4Portal7` | copy of Portal6 | the registry immutable; the payout asset to the token; `expectConvert`; splitter and converter bound to this Portal |
| 6 | `ArgusKeeperForwarder` | new | the keeper every launch freezes, CREATED BY THE REGISTRY; the Safe rotates the keys it accepts, and it meters each ROUTE's conversion window |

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
| `ArgusV4Portal7` | 23,845 | 731 | Portal6 22,023 (2,553) |
| `ArgusV4HookedSplitter7` | 23,620 | 956 | Splitter6 16,672 (7,904) |
| `ArgusQuoteRouteRegistry` | 10,773 | 13,803 | new |
| `ArgusUsdcConverter` | 8,709 | 15,867 | new |
| `ArgusKeeperForwarder` | 4,828 | 19,748 | new |
| `ArgusV4LaunchToken7` | 5,530 | 19,046 | Token6 5,334 |
| `ArgusV4RewardTracker6` | 8,686 | 15,890 | unchanged, created by Token7 |

**Where the two tight margins went.** The Portal was 23,098 (1,478 of margin) before the
reviews: review A's L-1 (the converter binding) cost 225, its L-2 (the up-front
convertibility read) 485, and its N-1 (a strict `expectConvert`) 37, leaving 731. The
splitter was 23,335 (1,241) before the owner's decisions: the frozen tier cap, its getter
and the `TierDisabled` refusal cost 189, and review B's minimum conversion 96, leaving 956.
Both are the tightest numbers in the build, and the next feature on either should expect to
move code out first. The registry and the forwarder have room, which is the point of the
window being there: review B's per-route window, review C's reentrancy guard (+185) and the
keeper's budget view (+391) put 3.9 KB into the forwarder, none of it into the two contracts
that have none to spare.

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
  included, is `PayoutAssetNotAllowed`, under every mode. It is also the defence in depth
  behind the Portal trusting the registry: a registry answering a third asset is refused
  here.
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

**USDC sent here by anyone else is stranded** (review B, N-5). `distribute` splits the quote
and the token and never reads a USDC balance; the only USDC this contract recognises is what
a conversion realised, and that is allocated in the same call. A donation belongs to nobody
and cannot be swept. On a `defaultQuoteAsset` launch USDC is the quote and none of this
applies.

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
closed. Since review A's L-2, Portal #7 refuses the first three of these rows itself,
before anything is deployed (§5); they stay here as the backstop.

### 3.3 `convert(amountIn, minOut)`

Keeper-only, and the keeper is the registry's forwarder (§3.5), so every call arrives
through it. Order: clamp to the queue; read the route's quote-side depth through the
converter (unreadable parks); cap to min(`convertCapPpm` of depth, the route ceiling) left
in the window (a zero budget reverts `ConvertCapExhausted`); refuse anything below one ppm
of depth (`ConversionTooSmall`, review B N-2); approve the converter for exactly `amountIn`;
`try converter.convert`; revoke; on failure emit `ConversionFailed` and change nothing. On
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

**THERE ARE TWO BOUNDS, AND THEY MEASURE DIFFERENT THINGS** (review B, M-1):

| value | what it is | status |
|---|---|---|
| `convertCapPpm` | PER LAUNCH, relative to the depth read at the moment of the call; frozen from the route's tier, 5,000 on the one seeded tier (v3, 1%) | 5,000 borrowed from the netting cap, then re-measured on the v3 route (§6.1); any other tier is measured before it is enabled (§4.3) |
| the forwarder's route window | PER ROUTE, absolute, shared by every launch on that pool | the ceiling below, cut instantly or raised on a 4h queue by the Safe (§3.5) |
| `maxPerWindow` | the route's ceiling, the Safe's input at registration, frozen with the route and the upper bound on the forwarder's window | sized by the owner's rule (§6.3); 280,000 ARGUS in the deploy seed |
| `CONVERT_WINDOW` | 1 hour, timestamp, a constant, and the forwarder's `WINDOW` is the same hour | the owner's default (§9, decision 4); not measured |
| `STALE_AFTER` | 7 days, a constant | the owner's N |

### 3.4 The stale fallback

`releaseStale()` is permissionless. After `STALE_AFTER` with queued shares and no
successful conversion it pays the treasury (push, parks on failure) and the creator
(accrue) in the QUOTE, and moves the dividend share into `pendingPrincipalQuote6`.

The clock restarts at every successful conversion and at the FIRST queue after one. It is
not keyed on "the queue went from empty": the converter keeps one unit back (§4.2), so a
full conversion leaves a unit or two queued, and an emptiness key would make the next
revenue after an idle week releasable in kind on arrival (`test_T3`).

**The clock is the QUEUE's, not each arrival's** (review B, N-1). Revenue that lands while
the queue is already waiting inherits the running clock, so a share queued an hour before
the seven days elapse can be released in kind an hour after it arrived (`test_T4`). The
alternative, restarting on every arrival, would let a trickle of revenue hold a dead
route's backlog past the fallback for ever.

**What the folded dividend share can do**: the locker adds liquidity in the pool's ratio,
and each crank's liquidity bucket is sized to that ratio, so quote principal with no token
beside it is mostly parked for good. It stays owed to the position inside the launch; no
holder receives it. The owner ruled to keep this as built (§9, decision 3).

### 3.5 The keeper forwarder (`ArgusKeeperForwarder`)

Every launch freezes its keeper in `initialize` and never reads the registry again, so a
key frozen there could never be rotated. **The registry creates the forwarder in its own
constructor and names it as the keeper, with no setter**, so what every launch freezes is
that address and can be nothing else, and the keys behind it are the Safe's to change on
live launches.

- `admin` is the Safe, an immutable with no transfer, no renounce and no upgrade.
- `setKeeper(key, allowed)` is Safe-only and INSTANT. More than one key may be accepted at
  once, so a rotation adds the new key before it refuses the old one and never leaves a gap.
- `convert(splitter, amountIn, minOut)` is accepted-keys-only and `nonReentrant`. It reads
  the splitter's frozen route, clamps the offer to what that ROUTE's window leaves, calls
  the splitter's crank as its frozen keeper, and meters what the splitter reports as spent,
  re-reading the window after the call. The splitter's result and its reverts come back
  unchanged. `minOut` is passed through UNCHANGED while `amountIn` may be clamped here, so
  the caller sizes `minOut` for what will actually be sold (read `ceilingFor` and `windowOf`
  first); a `minOut` sized for the full offer parks fail-closed and meters nothing
  (review C, N-2).
- `lowerRouteCeiling(routeKey, ceiling)` is INSTANT; `queueRouteCeiling` then
  `executeRouteCeiling` (four hours, the route delay) is every other change. The cap can
  only NARROW: the effective ceiling is the minimum of it and what the launch froze.
- Any `splitter` may be named: a contract that did not freeze this forwarder refuses it
  (`NotKeeper`), and nothing else trusts the forwarder.
- **What a keeper plans against**: `remainingFor(splitter)` answers, in one call and one
  `route()` read, what that splitter's ROUTE may still spend in the window open now, the
  ceiling in force, what has been metered and when the window opened; `windowOf(routeKey)`
  is the raw window and `ceilingFor(splitter)` the ceiling alone. A window whose hour has
  passed reads as untouched, which is what the next `convert` treats it as. These are PLAIN
  views: no guard, no lock read, so they answer the same inside a `convert` frame as
  outside one, and the spend a call is making is metered only after its crank returns
  (`test_W8` pins the view against what the next crank gets, rollover included; `test_W9`
  pins the two frames). Without them a keeper has to sum each launch's own frozen window,
  which under-uses the route.

**Why the window is here** (review B, M-1). The ceiling is a property of the POOL: the
sandwich ladder prices one victim trade per route per window (§6.1, §6.3). Metered per
launch, as it was, N live launches on one route allowed N ceilings an hour on that pool, and
the review measured three launches selling 14,999 ppm of one route's depth in a single block
against a 5,000 ppm ceiling, past the zero-tax break-even. Every key's only path to any
launch is this contract, so the route's budget lives here, keyed by the route the splitter
froze. `test_K7` is the demo: three launches, one route, one block, at most one ceiling
between them.

**Why rotation is instant.** It only narrows who may call a crank each launch already
bounds: the route window here, the launch's own ppm cap and ceiling, the frozen route, the
frozen recipients. No key can send a launch's money anywhere else.

**🔴 What the Safe does decide, and it reaches holders' money** (review B, L-3). Accepting
no key stops every live launch's conversions; seven days later each launch's permissionless
`releaseStale` pays the treasury and the creator IN KIND and folds the holders' dividend
share into liquidity principal, which the locker mostly cannot add. The owner chose that
fallback (§9, decision 3); the Safe choosing when it fires is the power that comes with it.
Conversely a key converting more often than every seven days keeps the fallback from ever
firing. This is stated, not removed.

**🔴 The meter only ever rises, and that took a guard** (review C, M-1r). The window is read
before the crank and written after it. Without a guard an accepted key that is a CONTRACT
(or a 7702-delegated EOA) could name a splitter of its own, re-enter through the key to
crank a real launch, and report one wei: the outer write, built from the total read BEFORE
the call, erased the inner crank's. The re-review measured 299.99 sold against a ceiling of
100 with 3 wei metered, in one block, unbounded by repetition, and `test_K7` missed it
because its three cranks are top-level. `convert` is `nonReentrant` now, and the write
re-reads the window after the call rather than trusting the local taken before it: both,
because the clamp is computed from that same local. `test_W7` is the PoC's shape.

**What a lie can still do.** `quoteSpent` is what the named splitter REPORTS. A real Portal
#7 splitter reports its own measured balance delta and is the only kind of contract that
trusts this forwarder, so a lie moves no money. A key naming a contract of its own can BURN
a real route's window by reporting a spend it never made: a denial of conversions by a key
the Safe accepted, which rotation ends and the seven-day fallback outlives (§9, open 3). It
can no longer erase one.

**One more thing the phrase "one ceiling per route" hides** (review C, N-1). `routeKeyOf`
leaves `maxPerWindow` out of the key, so one pool has one window, but the ceiling that
window is measured against is the CALLING launch's frozen value. The route's real budget is
therefore the largest ceiling any live launch on it froze: if the Safe re-registers a route
with a bigger ceiling, a launch built after that can spend the larger figure on the shared
window. It is bounded and monotonic in the Safe's own choices, and `lowerRouteCeiling` caps
every launch on the route at once, instantly. The usual fixed-window boundary doubling
applies as it always did (a ceiling at `WINDOW - 1` and another at `WINDOW`).

---

## 4. THE REGISTRY AND THE CONVERTER

### 4.1 `ArgusQuoteRouteRegistry`

| write | gate | delay |
|---|---|---|
| `setKeep(quote, bool)` | Safe | instant; future launches only |
| `setKeeperOffline(bool)` | Safe | instant; makes `statusFor` answer a zero keeper, so FUTURE non-keep launches refuse. The keeper address itself has no setter |
| `queueRoute` / `executeRoute(quote, hash)` / `cancelRoute` | Safe | 4 hours; execute names the hash; a re-queue overwrites and restarts |
| `queueTier` / `executeTier(venue, fee, capPpm)` / `cancelTier` | Safe | 4 hours, the route delay; execute names the cap; a re-queue overwrites and restarts |

The keeper is an immutable: `new ArgusKeeperForwarder(admin_)` in the constructor, at the
registry's own CREATE nonce 1. Verifying the registry's bytecode verifies the forwarder's,
and its admin is the registry's admin by construction, so there is nothing to configure and
nothing to pass in wrong. The only two values any launch can freeze are that forwarder and
zero (review B, L-2).

A route is the tagged struct `{venue, quote, pool, usdc, fee, tickSpacing, surchargeBps,
maxPerWindow}`, validated on queue AND on execute:

- v3: `getPool(quote, USDC, fee) == pool` on the canonical factory `0xf0db7b58…`.
- v2: `getPair(quote, USDC) == pair` on `0x89e5DB8B…`, with the fee field the pair's
  fixed 3000 (`RouteV2FeeMismatch` otherwise).
- v4: hooks zero (not a field), a static fee, currencies exactly {quote, USDC or native},
  and the pool initialized in StateView.
- all: `maxPerWindow != 0` and no larger than the quote's whole `totalSupply()` when it
  answers (`RouteCeilingAboveSupply`, review B N-6); the route's `(venue, fee)` tier is
  enabled (`RouteTierDisabled`), checked after the venue shape so a wrong pool fails as a
  wrong pool; `surchargeBps <= 1000`; and `surchargeBps >= ` the quote's own
  `currentTaxes()` sell tax when it answers.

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

Its three immutables (`usdc`, `poolManager`, `stateView`) are bound by Portal #7 on every
splitter candidate (§5), so a converter built against another USDC cannot reach a launch
through a pointer swap (review A, L-1).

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

The ladder prices ONE victim trade per route per window, which is what the forwarder's
per-route window now enforces (§3.5). An expectation, not a measurement: the attacker pays
the pool fee on both legs, so the break-even should move roughly with the fee, and a
lower-fee tier should expect a lower cap.

**BARC's pool is v4 at fee 2500**, so BARC stays unconvertible until (v4, 2500) is measured
and enabled: no BARC route can be queued (`RouteTierDisabled`), so a BARC launch that is not
keep-listed is refused at the Portal (`QuoteNotConvertible`) and at the splitter (`NoRoute`).
Keep-listing BARC pays it in kind in the meantime. Unit `test_T5` is the case, refused and
then accepted once the tier is enabled.

---

## 5. THE PORTAL (`ArgusV4Portal7`)

- `registry`: the twelfth constructor argument, an immutable. It must have code and
  `usdc() == defaultQuoteAsset`.
- `splitterImpl` must answer `registry()` and `defaultQuoteAsset()` equal to the Portal's,
  AND the converter it names must answer `usdc()`, `poolManager()` and `stateView()` equal
  to the Portal's, at construction and on every SPLITTER_IMPL candidate at queue and
  execute (`SplitterRegistryMismatch`, review A L-1). #6's splitter has none of the getters
  and is refused. Without this, a timelocked pointer swap could install a splitter whose
  converter measures a different USDC, and every launch cloned from it would either pay
  nobody or park for ever.
- The payout asset is read before anything is deployed, through one `statusFor` call: the
  default quote answers itself without a call; a keep-listed quote pays in kind; any other
  quote must be CONVERTIBLE NOW, with a route naming it, on a tier with a cap, and a keeper
  (`QuoteNotConvertible`, review A L-2). The splitter checks the same three afterwards, as
  the backstop.
- `V4HookedLaunchParams7.expectConvert`: 0 either, 1 the quote, 2 USDC; a mismatch reverts
  `PayoutAssetChanged(payout)`; **above 2 reverts `ExpectConvertOutOfRange`** (review A,
  N-1), so an encoding bug on a page cannot silently switch the check off. Appending the
  field moves `launch`'s selector.
- Carried over unchanged: the instant allowlist, the non-revocable default, G1, the queued
  timelock raise, the hook-code screen and bound, the eleven-word record (word 10 is the
  pairing quote).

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
- **The rungs are one trade per window.** Review B's M-1 is exactly the case where that
  premise broke, and §3.5 is the fix.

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
registration. It is applied in the unit the ceiling meters, the sale plus the quote's own
sell surcharge, so:

    maxPerWindow = S * (10000 + surchargeBps) / 10000, rounded down to two significant figures

where S is the sale, pool fee included, that moves the route's spot price down 1%. The USD
value at spot is reported beside it; the ceiling itself is in quote units because that is
what the registry stores and both windows meter (D10).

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
70.7x), while the ceiling, a fixed quote amount written at registration, does not. Since
review B the ceiling is also the ROUTE's hourly budget across every launch on it, so on the
ARGUS route today one key is held to about $378 an hour in total until the Safe rotates it
out or cuts the ceiling (instantly).

**Throughput, stated because it follows from the rule.** $378 an hour is a rate limit, not a
capacity: F1's single crank converted 21,096 ARGUS, and a launch earning more than the
ceiling in an hour, or several launches sharing one route, will need several windows. The
Safe raises a ceiling on the 4h queue as depth grows, and cuts it instantly as depth falls.

**Where the value lives.** `script/DeployPortal7.s.sol`, `ARGUS_ROUTE_MAX_PER_WINDOW`,
inside `argusRouteSeed()`. The preflight (P16) checks the seed against the live factory,
ARGUS's reported tax and ARGUS's supply, and the report prints it as the Safe's `queueRoute`
calldata with the hash `executeRoute` names. The deployer cannot install it: the registry's
admin is the Safe. **Re-measure on the day the Safe queues the route** and edit the constant
if the pool has moved; M1 fails when the constant and the measurement at its pin disagree.

---

## 7. TESTS

| file | tests | result |
|---|---|---|
| `test/unit/ArgusV4LaunchToken7.t.sol` | 26 | pass |
| `test/unit/ArgusQuoteRouteRegistry.t.sol` | 24 | pass |
| `test/unit/ArgusUsdcConverter.t.sol` | 17 (one fuzz, 512 runs) | pass |
| `test/unit/ArgusV4HookedSplitter7.t.sol` | 33 (three fuzz, 512 runs each) | pass |
| `test/unit/ArgusV4Portal7.t.sol` | 21 | pass |
| `test/unit/ArgusKeeperForwarder.t.sol` | 9 | pass |
| **unit, new** | **130** | **130 pass** |
| `test/fork/Portal7Fork.t.sol` | 6 | pass |
| `test/fork/Portal7RouteSandwich.t.sol` | 4 | pass |
| `test/fork/Portal7CeilingSizing.t.sol` | 2 | pass |
| `test/fork/DeployPortal7Script.t.sol` | 7 | pass |
| **fork, new** | **19** | **19 pass** |

The full unit suite is 877 of 877 (80 suites).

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
- stale fallback: `test_T1` to `test_T4`; fork `test_F5`;
- conservation fuzz: `testFuzz_Z1_conservation`;
- tracker pays USDC on an ARGUS pool, native accepted, record word 10 is ARGUS: fork
  `test_F2`, Token7 `test_Q5`, `test_N5`;
- BABYARGUS untouched: fork `test_F4`;
- the sandwich ladder and the JIT attack: §6.1;
- a hook salt mined before a splitter change failing after it: Portal7 `test_B4`;
- deploy-script assertions: `DeployPortal7Script.t.sol`.

The owner's decisions and the review fixes, where each is tested:

- **keeper rotation**: forwarder `test_W1` to `test_W4`; Splitter7 `test_K5` (a key rotated
  on a live launch) and `test_K6` (a stolen key bounded, then rotated out); fork `test_F6`
  (the same rotation on a live ARGUS launch on the real route);
- **the per-route window** (review B, M-1): Splitter7 `test_K7` (three launches, one route,
  one block, at most one ceiling between them, and the window refills after the hour);
  forwarder `test_W5` (two splitters share one window, a third call is refused, another
  route is untouched);
- **the Safe's ceiling controls** (review B, L-1): forwarder `test_W6` (a cut is instant, a
  raise waits four hours and names its value, a cap never raises what a launch froze);
- **the keeper is the forwarder or zero** (review B, L-2): registry `test_K3` (the keeper is
  the registry's own CREATE at nonce 1, there is no `setKeeper(address)`, and a call to that
  selector reverts for an EOA, an unrelated contract and a genuine forwarder deployed
  elsewhere) and `test_K4` (the offline switch);
- **the tier list**: registry `test_T1` to `test_T5`, `test_V1` to `test_V3`; Splitter7
  `test_R7` and `test_F2`; fork `test_D5`;
- **route ceilings bounded on write** (review B, N-6): registry `test_V5`;
- **the minimum conversion** (review B, N-2): Splitter7 `test_K2`;
- **the clock is the queue's** (review B, N-1): Splitter7 `test_T4`;
- **the converter binding** (review A, L-1): Portal7 `test_B5` (a converter on another USDC,
  PoolManager or StateView, and one with no code, refused at construction and as a
  candidate);
- **a quote must be convertible up front** (review A, L-2): Portal7 `test_P5`;
- **`expectConvert` above 2 reverts** (review A, N-1): Portal7 `test_P3`;
- **the ceiling rule**: fork `test_M1` and `test_M2`; fork `test_D7`.

Gates run by hand (there is no `make` on the build machine): the census (§10), the anchor
check (`prove-mutant-anchors.mjs`: 295 anchors, 349 verdicts, exit 0), the freeze-tree
selftest (50 of 50), the keeper gates (§10), the #7 line's mutation prover (§7.1) and the
full unit suite.

### 7.1 The #7 line's guards, shown red

`tools/portal7-line/prove-portal7-mutants.mjs`, with `mutants.json` beside it: four cases,
each mutating one property of `ArgusKeeperForwarder`, running that one unit suite, and
asserting the named tests fail while the ones that must not move stay green. It is the
first mutation prover in this repository aimed at Portal #7. The existing `prove-*` sets
cover the v3 and hooked lines only, which is how review C's M-1r could be introduced and
shipped with a green suite.

| case | mutation | verdict |
|---|---|---|
| MK1 | `nonReentrant` stripped from `convert` | `test_W7` RED |
| MK2 | the lost update exactly as review C found it: no guard, and the write built from the pre-crank local | `test_W7` RED |
| MK3 | `remainingFor` reads the guard's lock, so it answers differently mid-call | `test_W9` RED |
| MK4 | the post-crank re-read reverted ALONE, guard intact | GREEN, a documented survivor |

Each red is checked for the RIGHT REASON: the case names the assertion messages that must
appear, and a compile failure is not counted as a dead mutant. MK4 is kept rather than
dropped: with the guard standing nothing can write the window between the read and the
write, so the re-read is defence in depth and no test can kill it. A future change that
makes it killable will show up here as a survivor that stopped surviving.

The restore path is the hooked line's five defences verbatim (backups beside the file, a
stale-backup refusal, an undo defined before the first edit, process traps, and sha plus
`git status` verification), and the mutants compile into their own `out-mutants`. The run
reports `4/4 cases behaved as the manifest says` and `git reports no tracked file
modified`. It costs seconds, which is why it is the one tree-mutating prover wired into
`make verify` and `make verify-no-rpc`; it is deliberately not also under `prove`, so
`verify-full` cannot run it twice.

---

## 8. DEVIATIONS FROM THE DESIGN

| # | the design said | the build does | why |
|---|---|---|---|
| D1 | route struct `{venue, pool, key, usdcCurrency, fee, maxPerWindow}` | adds `quote` and `surchargeBps`; the v4 key is `fee` and `tickSpacing` with hooks fixed at zero | `quote`, so `convert(route, amountIn, minOut)` is self-contained; `surchargeBps`, the buffer the owner's "pay the tax" ruling needs, per route |
| D2 | the converter "pulls exactly the amount it sells" (qa-11) | pulls `amountIn`, sells a buffered part, returns the rest; net pulled is sale plus surcharge | the owner ruled the tax must be paid (§5b), which needs the buffer |
| D3 | one unit less than the queue is not mentioned | a full conversion leaves a unit or two queued | the converter keeps one unit back to prove the clamp did not bind; the stale clock is keyed so this cannot make new revenue stale |
| D4 | "a gated `receive()` [on the splitter] only if v4 native routes are supported" | the gated one is on the CONVERTER; the splitter keeps #6's property of having no `receive()` | the converter pays the splitter through the `0x3600` view of the same balance. A departure from the literal text; the property an auditor checks on the splitter is preserved |
| D5 | "per window", length unstated | `CONVERT_WINDOW = 1 hour`, and the forwarder's route window is the same hour | what is left after a keeper-only crank is a stolen key, where the window sets the rate. The owner kept one hour (decision 4). Unmeasured |
| D6 | the Portal reads "keep(q)" | the Portal reads `statusFor(q)` and refuses a quote that cannot convert | one call returns the payout asset and the three facts review A's L-2 needs |
| D7 | two refusals at the splitter plus "no route" | a fifth: a kept quote with a USDC tracker and a dividend (`PayoutAssetMismatch`) | found by the refusal grid; fails closed on a registry mismatch |
| D8 | a registry `keeper` | frozen per launch, like the route; the frozen keeper is the forwarder, whose keys rotate instantly | "never read the registry again", and the owner's rotation ruling (decision 1) |
| D9 | "Splitter7's `convert` is callable only through the forwarder" | the registry CREATES the forwarder in its constructor and has no keeper setter, so no launch can freeze anything else; the Safe can only withhold it (zero) from future launches | the owner asked for the forwarder pinned; creating it needs no deploy-time configuration at all, which a code-hash or `admin()` probe would (review B, L-2) |
| D10 | the ceiling is "the USD amount that moves the route's price about 1%" | the ceiling is in quote units, sized to the SPENT amount whose sale moves the price 1%, rounded down to two significant figures; the USD value is reported beside it | the registry stores and both windows meter quote units, and what they meter is the spend, not the pool's input |
| D11 | the tier cap is set by the Safe per tier | a 1,000,000 ppm upper bound in the code, and a v3 tier must be a fee the canonical factory enables | the unit's own bound and the venue's own rule; neither is a policy number |
| D12 | the ceiling bounds "a route" (owner's decision 4, and the ladder's premise) | the forwarder meters it per ROUTE across every launch, and the splitter keeps its own per-launch ppm cap and ceiling as the second bound | per launch it did not bound the route at all (review B, M-1). The two bounds measure different things: one is depth-relative and per launch, the other absolute and shared |
| D13 | nothing about a minimum conversion | a conversion below one ppm of the route's depth is refused (`ConversionTooSmall`) | the ppm commit rounds up, so dust would spend the hour's cap without selling anything, and would hold the stale clock open (review B, N-2) |

Nothing in the design was found impossible.

### 8.1 The reviews, finding by finding

| finding | disposition |
|---|---|
| A L-1, the converter's immutables bound by nothing | FIXED. Portal #7 binds `usdc`, `poolManager` and `stateView` on every splitter candidate (§5). +225 bytes |
| A L-2, a quote with no route fails only at splitter init | FIXED. `statusFor` up front, `QuoteNotConvertible` (§5). +485 bytes |
| A L-3, readers cannot tell #7 from #6, word 10 is the pairing | NOT A CONTRACT CHANGE. The site work (a `usdc6` bucket, the `registry()` discriminator, the third claim leg, the new launch ABI) is out of scope here and is a launch precondition (§11) |
| A N-1, `expectConvert` above 2 read as 0 | FIXED, strict (§5). +37 bytes |
| A N-2 sweepable stray balances, N-3 no converter events, N-5 constructor revert reason, N-6 raw-unit FDV, N-7 what is permanent | NOTED, no change. Informational or out of scope; N-7 is restated in §11 |
| B M-1, the window metered per launch | FIXED in the forwarder, per route (§3.5), with `test_K7` as the demo |
| B L-1, a frozen ceiling drifts as depth falls | PARTLY FIXED. The Safe can cut a route's ceiling instantly and raise it on the 4h queue (§3.5). The JIT-resistant depth oracle the review suggests is NOT built (§9, open 2) |
| B L-2, a code-plus-admin probe does not pin the forwarder | FIXED by construction (D9) |
| B L-3, the Safe decides whether `releaseStale` fires | STATED, not changed: §3.5, the registry's and the forwarder's headers. The owner chose the fallback |
| B N-1, the `convertClock` natspec overstates | FIXED: the comment now says the clock is the queue's, and `test_T4` pins it |
| B N-2, dust can starve a launch's ppm budget | FIXED: `ConversionTooSmall` (D13) |
| B N-3, `RegistryUnreadable` covers reverts only | NOTED. Still fail-closed; Portal #7 checks the registry's code and `usdc()` |
| B N-4, the differential claim holds | NO CHANGE. The off-chain half is A L-3 |
| B N-5, USDC sent to a converting splitter is stranded | DOCUMENTED (§3.1) |
| B N-6, a mistaken route ceiling is unbounded | FIXED: refused above the quote's `totalSupply()` (§4.1), and the deploy script's preflight asks the same of the ARGUS seed |
| B N-7, the sender-surcharge brick is unreachable for ARGUS | NOTED. Admission's job for a future quote, as on #6 |

Review C re-reviewed those fixes and found one Medium in the fix itself:

| finding | disposition |
|---|---|
| C M-1r, the route window was a LOST UPDATE across the forwarder's own external call, so M-1's attack came back unbounded (299.99 sold against a ceiling of 100, 3 wei metered) | FIXED. `convert` is `nonReentrant` and the write re-reads the window after the crank (§3.5). `test_W7` is the PoC's shape: the re-entrant crank is refused, the real splitter is never cranked, and the meter rises by the fabricated wei. +185 bytes |
| C N-1, "one ceiling per route" is really "the largest ceiling any live launch on that route froze" | DOCUMENTED, in `ceilingFor` and §3.5. `lowerRouteCeiling` caps every launch on a route at once, which is the lever for it |
| C N-2, the clamp shrinks `amountIn` but passes `minOut` through | DOCUMENTED as the caller's job, in `convert` and §3.5. It is fail-closed: an oversized `minOut` parks and meters nothing. The keeper reads `remainingFor` first |
| C N-3, `ConversionTooSmall` is well sized for ARGUS | NOTED, no change. Worth re-checking when the second tier is measured |
| C N-4, `_addressAt` reverts untyped on dirty upper bits | NOTED. Admin-only, cosmetic |
| C N-5, `convert` read `route()` twice | FIXED: one read, used for both the key and the ceiling, so a splitter cannot answer differently to each |

The keeper's budget view (`remainingFor`, §3.5) was added after review C, at the keeper
author's request, with the constraint that it carry no guard and agree inside and outside a
`convert` frame (`test_W8`, `test_W9`). +391 bytes.

---

## 9. OWNER DECISIONS, AND WHAT IS STILL OPEN

**Decided on 2026-09-11, and built:**

1. **Keeper rotation: a Safe-controlled forwarder.** `ArgusKeeperForwarder` (§3.5), created
   by the registry, pinned by construction. The Safe changes the accepted keys instantly;
   launches still never read the registry after `initialize`.
2. **Pool tiers: a Safe-set tier list.** The fee-10000 rule is gone; a route's
   `(venue, fee)` must be an enabled tier, every tier change is queued four hours, each
   launch freezes its tier's cap, and only (v3, 10000) at 5,000 ppm is seeded (§4.3).
3. **Dead-route dividend share: fold into liquidity, as built.** No change (§3.4).
4. **Defaults.** The one-hour window stays. Per-route ceilings are the Safe's at
   registration, sized by the 1% rule (§6.3); the ARGUS v3 route's value today is 280,000
   ARGUS, about $378, in the deploy script's `ARGUS_ROUTE_MAX_PER_WINDOW`. Since review B
   that ceiling is the ROUTE's hourly budget, and the Safe can cut it instantly.

**Still open:**

1. **The next tier needs a ladder that does not exist yet.** The route ladder is v3-only.
   BARC's (v4, 2500) needs the rung re-aimed at the converter's v4 path, and a v2 tier the
   same for v2, before either can be measured (§4.3 step 1).
2. **The depth the ppm cap divides by is spot** (review B, L-1). A JIT inflates it; the
   ceiling is what holds then, and the Safe's instant cut is the manual lever. A
   harmonic-mean in-range liquidity read from the v3 oracle, in the converter where there
   is room, would fix both the JIT and the drift. Not built.
3. **Rotation is instant; detection is not.** A stolen key converts up to one route ceiling
   an hour, on every route, until someone notices, and it can also burn a route's window by
   naming a contract of its own that reports a spend (§3.5). Alerting on the forwarder's
   `Converted` events by key is keeper-side work and is not built.
4. **The keeper still has to learn `forwarder.convert(splitter, amountIn, minOut)`**, with
   an off-chain `minOut`, and to read `remainingFor(splitter)` before sizing it: the
   forwarder clamps the offer to the route's window, and a `minOut` sized for the full
   offer parks (review C, N-2). The owner has said that wiring follows the deploy.

---

## 10. CENSUS AND GATES

`make census` was RED on arc-chain before this branch: 18/9/54 against pins of 14/8/41
(Portal #6's four contracts, one library and 13 unexamined rows were never restated). The
pins are now 24/9/80, with the groups recorded apart in the Makefile. 292 paths, 0
violations. The 26 new unexamined rows are all `via:` rows in the converter (9, each a send
that reverts) and Splitter7 (17, eleven of them Splitter6's rows on the copied code),
diffed over the full table; none left. Nothing the reviews added moves a row: the
forwarder's per-route window, its reentrancy guard and budget views, the registry's supply
check and the splitter's minimum conversion each read every result they take.

**The keeper gates pass on this branch**: `keeper.test.mjs` 107 of 107, `prove-rpc-fakes.mjs`
and `prove-guards.mjs` exit 0. They failed at the old base `8e33272` (92 of 94, a fake that
refuses `claim(address)` on #5's splitter and a roster count), which was reported at the
time; `arc-chain` fixed them in `feat/keeper-nonusdc-quotes`, and this branch is rebased onto
that. This branch changes no file under `tools/keeper/`.

---

## 11. WHAT IS NOT VERIFIED

- **Nothing was run against the live chain.** The deploy script was rehearsed on a fork;
  `deploy-portal7.bat` was never run; its freeze gate (G3) refuses a SHA the remote has not
  seen, and the branch is not pushed. `verify-portal7-bytecode.mjs` is syntax-checked and
  its artifacts resolve; there is no Portal #7 to point it at.
- **Arc's precompiles.** Every `0x3600` move on the fork runs through `ArcNativeUsdcShim`;
  the first real conversion should be a small one.
- **The keeper.** `forwarder.convert(splitter, amountIn, minOut)` needs an off-chain
  `minOut` and a keeper that collects non-USDC launches. `feat/keeper-nonusdc-quotes` is in
  this branch's history since the rebase but was not examined here, and nothing in it speaks
  the forwarder's ABI. No key has ever been accepted by a live forwarder.
- **One tier has been measured.** The seeded (v3, 1%) cap is the only ladder result; there
  is no v2 or v4 route ladder.
- **The ARGUS ceiling is a measurement at block 20,371,900.** It must be re-measured on the
  day the route is queued.
- **v4 routes** are unit-tested against a constant-price manager, never a real v4 pool.
  No ARGUS/USDC v4 pool was looked for.
- **The window length** is unmeasured; the ladder measures per displacement.
- **The site and the keeper** (qa-11 §6.2 row 5, review A L-3) are out of scope: a `usdc6`
  bucket, the `registry()` discriminator, the third claim leg and the new `launch` ABI are
  launch preconditions, not contract work.
- **The converter is permanent per launch.** Replacing it reaches FUTURE launches only (a
  new `splitterImpl`, four hours, re-mined hook salts); for a launch already made it is
  immutable, so a converter defect leaves it the seven-day fallback.
