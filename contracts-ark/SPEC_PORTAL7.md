# SPEC/IMPLEMENTATION: PORTAL #7, USDC PAYOUTS FOR QUOTES THAT ARE NOT KEEP-LISTED

Built on branch `feat/portal7`, off `arc-chain` at `8e33272`, in an isolated worktree.
Nothing was deployed, broadcast, signed or sent. Nothing was pushed. No Portal #6
source, test, script or tool file was changed: `git diff --quiet arc-chain` over the 14
tracked #6 paths (every file named for Portal6, Splitter6, Token6 or Tracker6) exits 0.
The branch modifies exactly two existing files, the Makefile's census pins and
`freeze-tree.mjs` (a new `portal7` line table beside #6's, which is not touched); the
other 20 files it touches are new.

The design is the owner's (SPEC_QUOTE_AUTO_ADMISSION.md §5b) and qa-11
(`qa-11-usdc-payout.md` §2.3, §3.3 to §3.6, §4, §6.2 to §6.4). Where this document and the
source disagree, the source wins; §8 lists every place the build departed from the design.

---

## 0. WHAT CHANGED FROM #6, AND WHY

| # | contract | new or copy | what it adds |
|---|---|---|---|
| 1 | `ArgusV4LaunchToken7` | copy of Token6 | a TENTH `initialize` argument, the payout asset. A QUOTE tracker pays in it; `quoteAsset()` still answers the pairing (qa-11 option ii) |
| 2 | `ArgusQuoteRouteRegistry` | new | `keep[quote]`, one validated route per quote, the keeper. Admin the Safe, immutable, no upgrade |
| 3 | `ArgusUsdcConverter` | new | stateless second hop: sells the quote on v3, v2 or v4, pays the quote's own sell tax, returns USDC |
| 4 | `ArgusV4HookedSplitter7` | copy of Splitter6 | freezes keep-or-convert, the route and the keeper at `initialize`; queues non-keep quote shares; keeper-only `convert`; stale fallback; USDC claims |
| 5 | `ArgusV4Portal7` | copy of Portal6 | the registry immutable; the payout asset to the token; `expectConvert`; splitter bound to the registry |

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
| `ArgusV4HookedSplitter7` | 23,335 | 1,241 | Splitter6 16,672 (7,904) |
| `ArgusUsdcConverter` | 8,709 | 15,867 | new |
| `ArgusQuoteRouteRegistry` | 7,855 | 16,721 | new |
| `ArgusV4LaunchToken7` | 5,530 | 19,046 | Token6 5,334 |
| `ArgusV4RewardTracker6` | 8,686 | 15,890 | unchanged, created by Token7 |

The splitter's 1,241-byte margin is the tightest number in the build. The swap code, the
depth reads and the route decoding live in the converter precisely so the splitter keeps
any margin at all; another feature on the splitter should expect to move code out first.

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
`toConvertDividend`, all inside `accountedQuote6`), `convert`, `releaseStale`,
`claimableUsdc6` and `accountedUsdc6`, a third leg on `claim`, and the views `route()` and
`convertWindow()`. `initialize(SplitterConfig)` and `bindRange` keep #6's selectors;
Portal #7 calls them through #5's type as #6 does, and `SplitterConfig` is imported from #6
so the struct cannot drift.

### 3.2 The freeze and the refusal grid

The registry is read once, fail-closed, and never again. The grid, for a non-default quote:

| keep? | tracker pays | dividend | result |
|---|---|---|---|
| any | registry does not answer | any | `RegistryUnreadable` |
| convert | (no route, or a route for another quote) | any | `NoRoute` |
| convert | (no keeper) | any | `NoKeeper` |
| convert | the QUOTE | > 0 | `QuoteDividendCannotConvert` |
| keep | USDC (neither quote nor token) | > 0 | `PayoutAssetMismatch` |
| any | none | > 0 | folds into liquidity, as #6 (Portal #7 refuses it first, F-1) |
| convert | USDC or the token | any | launches |
| keep | the quote or the token | any | launches |

The fourth refusal (the keep row) is reachable only if the Portal and the splitter read
different registries, which Portal #7's binding check prevents; it is there so that state
fails closed.

### 3.3 `convert(amountIn, minOut)`

Keeper-only. Order: clamp to the queue; read the route's quote-side depth through the
converter (unreadable parks); cap to min(`CONVERT_CAP_PPM` of depth, the route ceiling)
left in the window (a zero budget reverts `ConvertCapExhausted`); approve the converter for
exactly `amountIn`; `try converter.convert`; revoke; on failure emit `ConversionFailed` and
change nothing. On success measure this contract's own quote and USDC deltas, commit the
budget, and split both deltas over the three queued shares by cumulative rounding (each
debit is at most its share; the USDC parts sum exactly). Pay the dividend (transfer then
`syncDeposit`; a failed transfer parks to the tracker's `claimableUsdc6`), push the treasury
(parks on failure), accrue the creator. `claim` pays the USDC leg.

**The surcharge is debited from the queue and from nothing else**: the whole of what left
this balance (sale plus the quote's own sell tax) comes off the three queued shares. The
`balanceOf >= accountedQuote6` bound rests on the converter being the implementation's
immutable `converter` and on the `QuoteOverspent` receipt check; it is not a property of an
arbitrary converter.

| constant | value | status |
|---|---|---|
| `CONVERT_CAP_PPM` | 5,000 | borrowed from the netting cap, then re-measured on the v3 route (§6) |
| `CONVERT_WINDOW` | 1 hour, timestamp | chosen, not measured (§8, D5) |
| `STALE_AFTER` | 7 days | the owner's N, a constant |

### 3.4 The stale fallback

`releaseStale()` is permissionless. After `STALE_AFTER` with queued shares and no
successful conversion it pays the treasury (push, parks on failure) and the creator
(accrue) in the QUOTE, and moves the dividend share into `pendingPrincipalQuote6`.

The clock restarts at every successful conversion and at the FIRST queue after one. It is
not keyed on "the queue went from empty": the converter keeps one unit back (§4.2), so a
full conversion leaves a unit or two queued, and an emptiness key would make the next
revenue after an idle week releasable in kind on arrival. `test_T3` pins the case.

**What the folded dividend share can do** (stated, not solved): the locker adds liquidity
in the pool's ratio, and each crank's liquidity bucket is sized to that ratio, so quote
principal with no token beside it is mostly parked for good. It stays owed to the position
inside the launch; no holder receives it. §9 asks the owner.

---

## 4. THE REGISTRY AND THE CONVERTER

### 4.1 `ArgusQuoteRouteRegistry`

| write | gate | delay |
|---|---|---|
| `setKeep(quote, bool)` | Safe | instant; future launches only |
| `setKeeper(address)` | Safe | instant; future launches only (frozen per launch) |
| `queueRoute` / `executeRoute(quote, hash)` / `cancelRoute` | Safe | 4 hours; execute names the hash; a re-queue overwrites and restarts |

A route is the tagged struct `{venue, quote, pool, usdc, fee, tickSpacing, surchargeBps,
maxPerWindow}`, validated on queue AND on execute:

- v3: `getPool(quote, USDC, fee) == pool` on the canonical factory `0xf0db7b58…`.
- v2: `getPair(quote, USDC) == pair` on `0x89e5DB8B…`, with the fee field 3000.
- v4: hooks zero (not a field), a static fee, currencies exactly {quote, USDC or native},
  and the pool initialized in StateView.
- all: `fee == 10000`; `maxPerWindow != 0`; `surchargeBps <= 1000`; and
  `surchargeBps >= ` the quote's own `currentTaxes()` sell tax when it answers.

**Every v2 route is refused by the fee rule**, because a v2 pair is 0.3%. The converter
supports v2 (unit-tested against a mock pair) so that a later registry could admit it.

USDC is never a quote in the registry; `statusFor(USDC)` reports kept with no route.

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
that the splitter has no `receive()` is kept, not waived. Sub-1e12-wei dust can stay in the converter and is swept into a later
caller's measured output.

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
| **5,000 (the cap)** | **-50** | **-50** | **-99** |
| 8,000 | -34 | -34 | -114 |
| 10,000 | -5 | -5 | -105 |
| 11,000 | +27 | +27 | -95 |
| 14,000 | +490 | +490 | -45 |
| 16,000 | +1,129 | +1,129 | +6 |
| 24,000 | +4,534 | +4,534 | +1,055 |

- **The provisional cap transfers.** On a zero-tax 1% v3 route the break-even is between
  10,000 and 11,000 ppm and the best sandwich at 5,000 loses 50 ppm of depth, the same
  figures the v4 launch-curve ladder measured (`ArgusV4HookedSandwich.t.sol`).
- **ppm is the right shape**: ten times the depth, identical ppm figures. That is what the
  maths predicts, not a fixture shortcut: S1 and S2 are real Uniswap v3 pools minted
  through the canonical position manager, both full range at the same price, and the
  ladder sizes every trade in ppm of the pool's own depth. A full-range position is
  constant product, which is scale-free, so ten times both reserves makes every trade and
  every P&L ten times larger and leaves each ppm figure where it was.
- **ARGUS's tax moves the break-even out** to between 14,000 and 16,000 ppm.

**S4, the JIT attack on the denominator.** A position of 30 times the pool's in-range L,
one spacing either side of spot, inflated the depth the converter reads from 51.75M to
3.66B ARGUS (70.7x), and the ppm budget from 258,765 to 18.29M ARGUS. The 5M ARGUS ceiling
bound the conversion at exactly the ceiling (realised 7,493.93 USDC for 5M ARGUS sale plus
surcharge). The ceiling, not the ppm, is what bounds a stolen keeper against a JIT.

### 6.2 A real ARGUS launch (`test/fork/Portal7Fork.t.sol` F1)

21,096.38 ARGUS queued and converted on the live pool; ARGUS's surcharge was 208.88 ARGUS,
exactly 1% of the sale, and was debited from the queue. 31.65 USDC realised: 4.34 to the
treasury, 15.61 to the creator (claimed), 11.71 to a holder (claimed from the tracker). No
named recipient received ARGUS.

---

## 7. TESTS

| file | tests | result |
|---|---|---|
| `test/unit/ArgusV4LaunchToken7.t.sol` | 26 | pass |
| `test/unit/ArgusQuoteRouteRegistry.t.sol` | 17 | pass |
| `test/unit/ArgusUsdcConverter.t.sol` | 17 (one fuzz, 512 runs) | pass |
| `test/unit/ArgusV4HookedSplitter7.t.sol` | 27 (three fuzz, 512 runs each) | pass |
| `test/unit/ArgusV4Portal7.t.sol` | 19 | pass |
| **unit, new** | **106** | **106 pass** |
| `test/fork/Portal7Fork.t.sol` | 5 | pass |
| `test/fork/Portal7RouteSandwich.t.sol` | 4 | pass |
| `test/fork/DeployPortal7Script.t.sol` | 5 | pass |
| **fork, new** | **14** | **14 pass** |

The qa-11 §6.3 list, where each item lives:

- differential USDC path with a reverting registry: Splitter7 `test_X1` (five scenarios,
  netting swaps really run and fail, balances and the whole log stream compared) and
  `testFuzz_X1b`; fork `test_F3`;
- keep-listed quote as #6 in kind: `test_X2`;
- non-keep paid in USDC, zero quote to a name, liquidity as quote principal: `test_N1`,
  fork `test_F1`;
- refusals at `initialize`: `test_R1` to `test_R5` (the grid);
- freeze: `test_F1`, every registry value changed and the registry made to revert after
  launch;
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

Gates run by hand (there is no `make` on the build machine): the census (§10), the anchor
check (`prove-mutant-anchors.mjs`: 271 anchors, 349 verdicts, exit 0), and the full unit
suite. The keeper gates fail on arc-chain `8e33272` itself, before this branch (§10).

---

## 8. DEVIATIONS FROM THE DESIGN

| # | the design said | the build does | why |
|---|---|---|---|
| D1 | route struct `{venue, pool, key, usdcCurrency, fee, maxPerWindow}` | adds `quote` and `surchargeBps`; the v4 key is `fee` and `tickSpacing` with hooks fixed at zero | `quote`, so `convert(route, amountIn, minOut)` is self-contained; `surchargeBps`, the buffer the owner's "pay the tax" ruling needs, per route |
| D2 | the converter "pulls exactly the amount it sells" (qa-11) | pulls `amountIn`, sells a buffered part, returns the rest; net pulled is sale plus surcharge | the owner ruled the tax must be paid (§5b), which needs the buffer |
| D3 | one unit less than the queue is not mentioned | a full conversion leaves a unit or two queued | the converter keeps one unit back to prove the clamp did not bind; the stale clock is keyed so this cannot make new revenue stale |
| D4 | "a gated `receive()` [on the splitter] only if v4 native routes are supported" | v4 native routes are supported, but the splitter never receives native, so it keeps #6's property of having no `receive()`; the gated one is on the CONVERTER | the converter pays the splitter through the `0x3600` view of the same balance. A departure from the literal text; the property an auditor checks on the splitter is preserved |
| D5 | "per window", length unstated | `CONVERT_WINDOW = 1 hour`, timestamp | the permissionless-crank campaign (F-2) the 8-block window answers does not exist for a keeper-only call; what is left is a stolen key, where the window sets the rate. Unmeasured |
| D6 | the Portal reads "keep(q)" | the Portal reads `payoutAssetFor(q)` | one call returns the tenth argument directly |
| D7 | two refusals at the splitter plus "no route" | a fifth: a kept quote with a USDC tracker and a dividend (`PayoutAssetMismatch`) | found by the refusal grid; fails closed on a registry mismatch |
| D8 | a registry `keeper` | frozen per launch, like the route | "never read the registry again". Consequence in §9 |

Nothing in the design was found impossible.

---

## 9. OPEN QUESTIONS FOR THE OWNER

1. **The keeper cannot be rotated for a live launch.** A stolen key can convert up to the
   cap per hour at a bad price for as long as it is used; a lost key stops conversion until
   the 7-day fallback. Pointing `keeper` at a forwarder whose operator the Safe rotates
   restores rotation and gives the Safe reach into every live launch's conversions.
2. **Another fee tier or any v2 route is Portal #8.** The registry is an immutable of the
   splitter implementation and of the Portal, and its tier rule is code.
3. **The stale fallback's dividend share** parks as quote principal the position mostly
   cannot take (§3.4). Alternatives: pay it to treasury and creator in kind, or leave it.
4. **`CONVERT_WINDOW` and the per-route ceiling.** One hour is a choice. The ceiling is the
   real bound on a stolen keeper (S4); its size per route is a Safe input at route write.

---

## 10. CENSUS AND GATES

`make census` was RED on arc-chain before this branch: 18/9/54 against pins of 14/8/41
(Portal #6's four contracts, one library and 13 unexamined rows were never restated). The
pins are now 23/9/80, with the two groups recorded apart in the Makefile. 291 paths, 0
violations. The 26 new unexamined rows are all `via:` rows in the converter (9, each a send
that reverts) and Splitter7 (17, eleven of them Splitter6's rows on the copied code),
diffed over the full table; none left.

The keeper gates (`keeper.test.mjs`, `prove-rpc-fakes.mjs`, `prove-guards.mjs`) fail on
arc-chain `8e33272` unchanged. Measured by running all three in a clean checkout of
`8e33272` (no tracked file modified) and again on this branch: 92 of 94 pass in both, with
the same two failures, "reads the hooked creator off the splitter, and the parked balance
in 6dp" (a fake that refuses `claim(address)` on #5's splitter) and "binds every RPC test
double" (the roster count). Exit codes 1, 2 and 1 in both trees. This branch changes no
file under `tools/keeper/`. Not caused and not fixed here.

---

## 11. WHAT IS NOT VERIFIED

- **Nothing was run against the live chain.** The deploy script was rehearsed on a fork;
  `deploy-portal7.bat` was never run; its freeze gate (G3) refuses a SHA the remote has not
  seen, and the branch is not pushed. `verify-portal7-bytecode.mjs` is syntax-checked and
  its artifacts resolve; there is no Portal #7 to point it at.
- **Arc's precompiles.** Every `0x3600` move on the fork runs through `ArcNativeUsdcShim`;
  the first real conversion should be a small one.
- **The keeper.** `convert` needs an off-chain `minOut` and a keeper that collects non-USDC
  launches (`plan.mjs:581-605` refuses today). None of that exists.
- **v4 routes** are unit-tested against a constant-price manager, never a real v4 pool.
  No ARGUS/USDC v4 pool was looked for.
- **The window length** is unmeasured; the ladder measures per displacement.
- **Web and keeper changes** (qa-11 §6.2 row 5) are out of scope.
