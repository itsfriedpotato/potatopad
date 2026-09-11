# SPEC: QUOTE AUTO-ADMISSION FOR PORTAL #6

Design, not built. Written 2026-09-11 from eight read-only research passes against Arc
mainnet (chain 5042) between blocks 20,341,345 and 20,346,365. Nothing was sent, signed or
deployed to produce it. Where this document and the chain disagree, the chain wins.

Builds on `SPEC_PORTAL6_ADMISSION.md` §0 (the Safe approves quote TOKENS, approve and revoke
both instant). This adds an automatic path in front of that allowlist. It does not replace
it: the Safe can still approve anything by hand, and revoke stays with the Safe.

---

## 0. THE ANSWER

**Possible, with no new Portal.** `Portal6.admin()` is the Safe and its gate is
`msg.sender != admin` (`ArgusV4Portal6.sol:1467-1470`). A Safe module's call reaches the
Portal as the Safe. Simulated with a state-override `eth_call` that marks a module enabled:

| call, from the module | result |
|---|---|
| `execTransactionFromModuleReturnData(Portal6, 0, approveQuote(BAE), 0)` | `(true, 0x)` |
| same, a token already approved | `(false, 0xa12f1970)` `QuoteAlreadyApproved`, **returned, not reverted** |
| same, module NOT enabled | reverts `GS104` |
| `revokeQuote(ARGUS)` through the module | `(true, 0x)`: **a module holds full Safe authority** |

Enabling it is one Safe transaction (`enableModule`, operation 0). The Safe is v1.4.1 on the
L2 singleton, 2-of-3, nonce 1, no modules, no guard. 1.4.1 has no module guard
(`setModuleGuard` is absent from the singleton), so "approve only" must live in the module's
own bytecode.

**The fee path works under a non-USDC quote (§8.1)**: collect, split, creator claim and
principal add all ran on BABYARGUS in a simulation on live state. No pointer change either.

**What it admits today, strictly:**

| route | admits now | goes to "raise a request" |
|---|---|---|
| A: Argus launch, $250k market cap | ARCASH ($535k). ARGUS ($517k) is already approved. | every v4 launch (all under $13k), any launch quoted in something other than USDC |
| B: $30k Uniswap liquidity | see §8.2 for the final definition | unreviewed code templates, impersonated tickers, unlocked or near-zero depth |

---

## 1. THE RULES (owner rulings, 2026-09-11)

| rule | ruling |
|---|---|
| eligibility | **(A)** an Argus launch with market cap >= $250k, **or (B)** >= $30k of Uniswap liquidity (v2, v3 or v4). The Uniswap verified list and launchpad whitelisting were dropped. |
| safety | mint and freeze revoked, no transfer fee that can be raised, no unsafe hooks |
| maturity | real trading over time, not one good moment |
| strictness | "auto-whitelist will have to be strict". **Fail closed**: unmeasurable, stale, reverting or unknown means not auto-eligible. Special cases go to a manual request. |
| third-party flags | **dropped until a scanner covers Arc.** GoPlus answers "The main chain is not supported"; Honeypot.is answers HTTP 400 "Invalid chain"; GeckoTerminal lists 228 networks and none is Arc. |
| honeypot | **our own buy-then-sell simulation** (§3.5), accepted after it was proven accurate |
| carve-out | **USDC only.** Arc USDC is an upgradeable Circle proxy with mint, pause and blacklist live, so a code rule rejects the default quote. "Thats okay, we're on USDC chain." No other issuer token is carved out. |

Two readings the owner's test set forces:

- **"No fee that can be raised"**, not "no fee". ARCASH (labelled qualify) charges 3%/3%
  (`currentTaxes() = [300, 300]`, 300 bps measured on 2,050 of 2,050 buys). `reduceTaxes`
  is owner-only and down-only (`ArgusTaxToken.sol:798-807`). "No fee" or "no owner" would
  reject it.
- **A quote's own tax never touches launches paired against it.** ARCASH taxes only when
  `from` or `to` is its main pool (`ArgusTaxToken._update`); v4 Argus taxes live in each
  token's own pool hook. So a tax cap is not a safety rule for a quote.

---

## 2. WHAT THE DATA SAYS

### 2.1 The owner's test set, measured at block 20,346,365

| token | label | provenance | age | market cap | USDC in pools | traders | result |
|---|---|---|---|---|---|---|---|
| COOL `0xeb64…5b37` | pass | other pad | 33.8 d | $2,589,738 | $110,859 | 1,516 | pass (B) |
| BARC `0x4753…e2ce` | pass | other pad, v4, native USDC | 1.9 d | $521,626 | $46,104 | 781 | pass (B) |
| ARCASH `0x0bff…8022` | pass | Argus Portal #2 | 7.2 d | $535,161 | $36,897 | 608 | pass (A, B) |
| STEVE `0xa236…fd73` | pass | other pad | 58.0 d | $274,041 | $33,042 | 694 | pass (B) |
| SHARCFUN `0x99b3…bb97` | fail | other pad | 9.0 d | $171,216 | $8,564 | 871 | fail |
| DUKE `0xe6a2…1e3b` | fail | other pad | 39.4 d | $19,976 | $5,304 | 175 | fail |
| COCOA `0xa1d2…c52b` | fail | other pad | 39.3 d | $18,104 | $4,567 | 152 | fail |

- **The $30k liquidity rule alone reproduces all seven labels.** Boundary: STEVE $33,042
  against SHARCFUN $8,564. STEVE clears by 10.1% and drops below after a 15.5% price fall.
- **Safety does not separate the groups.** COOL and STEVE are byte-identical to COCOA and
  DUKE (runtime codehash `0xa8e47b4a…`, 1,425 bytes, the 9 ERC-20 selectors only).
- **Backward-looking maturity misclassifies.** SHARCFUN beats STEVE on trades, traders,
  holders and 7d volume. BARC is the youngest passer; COCOA and DUKE are 39 days old.
  COCOA's 580 trades and DUKE's 587 fell in the same week, with 63% trader overlap.
- **Market cap from the wrong pool lies.** BARC's empty v3 pool implies $676k (true $522k);
  COOL's dust pool implies $3.12M (true $2.59M).

### 2.2 Route A today

Only ARCASH and ARGUS exceed $250k. Every v4 launch is under $13k. All 29 Argus launches
are 45-byte EIP-1167 clones of their Portal's `tokenImpl()`; no implementation contains
DELEGATECALL or SELFDESTRUCT. v4 tokens have no mint entry point; their taxes are immutable
in the hook, capped at 1000 bps. All 27 hooks carry mask `0x2044`.

### 2.3 Route B today

Counting only the USDC side, **6 non-Argus tokens clear $30k**: TOLLY $128.6k, COOL $112.0k,
Architects $44.3k, BARC $42.7k, STEVE $35.0k, and an impersonator using the ticker "USDC"
(`0x0006ed5d…`, $32.0k). Counting both sides admits 20, with the token side valued at the
issuer's own pool price (UBBT reads $99.7k holding $0 USDC). **No token has more than
$1,317 of USDC within 2% of its price.** Uniswap's backend marks every Arc token checked as
spam, ARGUS included, so that flag decides nothing.

### 2.4 What faking the thresholds costs

| attack | cost | source |
|---|---|---|
| spot market cap to $250k, then sell back (27 v4 launches) | $19k to $23k of buying, **$474 to $2,510 lost**; a creator refunded by their own split nets **$90 to $300** | modelled on real pool state |
| same, inside one v4 unlock | only the loss, no capital | v4 flash accounting |
| both-sides TVL | **$0**: seed a one-sided position at any price | measured (13 tokens reach $30k with under $1k USDC) |
| USDC-side liquidity, one transaction, v4 | 0.005 to 0.007 USDC of gas, no capital: deltas net inside one unlock | supported by the repo's forked primitives (`SPIKE_POSITION_CUSTODY`: one `modifyLiquidity` + settle = 156,577 gas); the exact round trip was not run |
| same, v3 | $300 per $30k via `flash()` at 1% (TOLLY and COOL are both fee 10000); possibly near zero if a v4 `take`/`settle` flash funds it | $300 is arithmetic on live fee tiers; the zero-fee path was not tested |
| USDC-side liquidity held 7 days | **about $29** of time value | assumption at 5% a year |

**No oracle covers most of what matters.** Argus hooks store no price history and v4 core
keeps none. ARGUS's v3 pool has observation cardinality 1 (`observe([600,0])` reverts
`OLD`). Of 17 v3 candidate pools, 12 keep one observation; a 7-day `observe` reverted on all
24 pools tried. The exception is the deepest v3 pools: COOL keeps 180 observations (about 12
to 15 hours) and TOLLY 2,000 (about 4 to 5 days), so a harmonic-mean reading exists there,
and a liquidity add and remove inside one block records zero seconds in it.

On v4, a "lock" is an address, not an NFT: a bare contract can own a position with no NFT
(the repo proved it), so the locked-USDC check reads positions by owner through StateView
(`getPositionInfo(poolId, owner, tickLower, tickUpper, salt)`).

**Conclusion:** a single reading is worthless, a sampled window defeats flash attacks, and
only a LOCK makes liquidity cost real money. Hence §3.

### 2.5 Maturity: measured, and why it is a forward window

Measured at block 20,343,739 over the prior 7 days:

| token | age | 7d traders | top-10 % circ | hours >= $250k of 168 | 7d avg mcap | USDC liq now / 7d min |
|---|---|---|---|---|---|---|
| ARCASH | 7.2 d | 552 | 26.3% | 152.6 | $414k | $37.1k / $13.5k |
| ARGUS | 9.0 d | 368 | 24.5% | 120.4 | $390k | $42.9k / $17.8k |
| TOLLY | 39.8 d | 1,032 | 25.1% | 168 | $2.44M | $128.9k / $65.1k |
| COOL | 33.8 d | 946 | 21.5% | 168 | $2.87M | $110.9k / $104.7k |
| BARC | 2.0 d | 783 (lifetime) | n/a | 47 at most | n/a | $42.8k / $0 |

A strict BACKWARD-looking gate (age >= 14 days, trades on all of the last 7 days, >= 200
traders, >= 200 holders worth $10, top-10 <= 30% of circulating, top-3 <= 20% of volume,
90% of hours above $250k) passes **only TOLLY and COOL**. It rejects ARGUS, which the Safe
already approved by hand (a measured false reject), ARCASH and BARC on age, STEVE on top-3
volume share (20.4%), and Architects on liquidity history. It contradicts four of the
owner's seven labels.

Backward metrics also need the fills index, which covers Argus launches only (no rows for
any non-Argus token or for BABYARGUS), and was stale for about 16 of its first 48 hours,
including a 10.3-hour outage on 09-10. Its prices are right when current (ARCASH 24h TWAP
$384,321 on chain against $384,341 from fills). Traders are transaction senders, not people.

So **maturity is the forward window of §3.2**: the conditions must hold at every keeper
sample from nomination to admission. It admits BARC once its liquidity has held for the
window, rejects anything that cannot hold, and needs no indexer. Traders, holders,
concentration and volume are shown on the request page for the humans, never gated on.

On chain, a launch's age is readable for all 28 Argus launches (`hook.launchedAt`,
`ArgusV4TaxHook.sol:723`; `token.launchedAt`, `ArgusTaxToken.sol:228`), matching the deploy
block 28 of 28. A TWAP exists on v3 only where someone raised the cardinality: 143 of 151
v3 pools holding $1k or more keep one observation (ARCASH keeps 2,000, reaching 6.14 days).

---

## 3. DESIGN

### 3.1 Shape

`QuoteAdmissionModule`, enabled on the admin Safe. **Immutable**: no owner, no proxy, no
upgrade, no generic exec. Its only outbound call:

```
require(SAFE.execTransactionFromModule(PORTAL6, 0, abi.encodeWithSelector(0xa8f24a5f, token), 0));
require(PORTAL6.quoteApproved(token));
```

Target, selector, `value 0` and `operation 0` are literals. Settable only by the Safe:
`keeper`, the template list (§3.3), `deny` / `undeny`, and a `halt` switch. The Safe can
also `disableModule` at any time.

### 3.2 The window, and who samples

The review's key change: **admission needs the keeper's passing samples; the keeper's
silence blocks.** An optimistic "admit unless vetoed" window would let a bad token through
whenever the watcher is down (a Railway restart, an RPC quota error, an unfunded key).

1. `nominate(token)`: anyone. Runs every check (§3.3, §3.4). Opens a window of `W`.
2. `sample(token)`: **keeper only.** The module reads chain state itself; the keeper only
   chooses when, at jittered times, so it can never assert a value. A passing sample is
   recorded; the module keeps the **minimum** value seen.
3. `challenge(token)`: **anyone.** Re-runs the checks; a failure cancels the nomination and
   starts a cooldown. Any honest party can record the true low.
4. `admit(token)`: anyone, once the window has **at least one passing keeper sample in every
   6-hour bucket**, no failure, no veto, and the admission cap has room.
5. `veto(token)`: the Safe or the keeper. Cancels and denies. Only the Safe can undeny.

**Rate cap:** at most 2 module admissions per 7 days. Revoke stops only new launches, so
the cap is the only thing bounding the damage of a manipulation nobody has seen yet.

**Stolen keeper key:** can veto (a stall) and choose sample times. Cannot approve, revoke,
undeny, or make a failing token pass a sample.

### 3.3 Checks, route A (Argus launch)

- **Provenance:** `launches(token).creator != 0` on one of the hard-coded Portals. The clone
  code, the implementation address and `portal()` can all be faked; the record cannot,
  because only `launch()` writes it.
- **Code:** `EXTCODEHASH(token)` equals that Portal's clone hash (one fixed hash per
  `tokenImpl`, listed in the module at deploy). Each implementation is byte-verified against
  its committed source (§8.3).
- **Hook code unchanged.** On Portals #5 and #6 the Safe can replace the hook code behind the
  4h timelock. Hooks carry per-launch immutables, so their code hash differs per launch and
  cannot be listed; instead the module records each Portal's hook store and code length at
  deploy and refuses route A for that Portal entirely once either changes, until a new
  module is deployed. Fail closed.
- **Launch quote is `0x3600`.** A launch quoted in another quote (BABYARGUS in ARGUS) needs a
  chained price and goes to the request path.
- **Market cap >= $250k at every sample**, priced from the launch's own pool as recorded
  (never a searched pool, so no dust-pool price), with `sqrtPriceX96 != 0` and
  `totalSupply != 0` required (`getSlot0` of an unknown pool returns zeros, not a revert).
- **Window `W_A` = 72 hours.** A 14-day window admits nothing this month.

### 3.4 Checks, route B (any token)

- **Code template, reviewed once by the Safe.** `EXTCODEHASH` is on the Safe's template list,
  or the token is an EIP-1167 clone of a listed implementation. **The first token on a new
  template is manual; every later one is automatic.** The families already found: COOL =
  STEVE = SHARC(v3) = BUILDOG = COCOA = DUKE (1,425 b, `0xa8e47b4a…`); BARC = CIRC =
  SHARC(v4) (7,154 b); Architects = BULL (1,896 b). Tokens with per-instance immutables
  never match and fall to manual review. This is the only strict way to prove "no mint, no
  freeze, no raisable fee" on chain; a selector scan misses a renamed or role-gated mint.
- **No proxy.** Implied by the template, and checked anyway: EIP-1967 implementation, beacon
  and admin slots zero.
- **Liquidity: $30k of LOCKED USDC (§8.2).** Counted as USDC only (`0x3600`, and native
  `address(0)` in v4), in canonical pools only (the v3 factory, the v2 factory `0x89e5db8b…`,
  v4 pools with `hooks == 0` and a static fee), and **only in positions held by a locker the
  Safe has reviewed as non-withdrawable**. The nominator names the positions; the module
  checks each owner and computes its USDC from liquidity and price at every sample. All four
  labelled passers already qualify; unlocked or rented liquidity counts for nothing.
- **Window `W_B` = 7 days.**

### 3.5 Checks for both routes

- Portal's own G1: code exists, `decimals() <= 18`.
- **Reserved tickers.** `keccak(symbol())` against a reserved set (USDC, EURC, USDT, ETH,
  WETH, BTC, WBTC, ARGUS, and every approved quote). A reverting, non-ASCII or `bytes32`
  `symbol()` fails closed. Homoglyphs are left to the Safe.
- `totalSupply` unchanged across the window, code hash unchanged.
- **Sell simulation** (keeper, before each sample; not on chain). A buy-then-sell through the
  site's own router path, from an address holding nothing, via state-override `eth_call`.
  - Accuracy: 24 of 25 real fills replayed to the wei (the 25th was the second buy in its
    block); declared taxes exact on all 10 launches tested, v3 and v4.
  - Traps that look exactly like a honeypot: v4 `params[0]` must encode the whole struct,
    currencies must be sorted, and v4 taxes are taken on the USDC side.
  - A token inside its anti-snipe window reads near-total loss (0.01% back at launch, 75.6%
    at one second, steady from three), so the check refuses tokens that young.
  - Endpoints: arc-scan `eth_call` and Infura `trace_call` agreed byte for byte. There is no
    third fallback: **a transport error is a veto, never a pass.**
- **It cannot admit anything by itself.** All seven test tokens simulate clean (five at
  exactly 98.01%, the two 1% pool fees). It is a veto.

### 3.6 Revoking

The Safe revokes with one MultiSendCallOnly batch: `[Portal6.revokeQuote(X), module.deny(X)]`,
so the module can never re-admit what the Safe removed. The module also treats any token it
admitted that now reads `quoteApproved == false` as denied.

---

## 4. THE /create PICKER AND THE REQUEST PATH

**The flow (owner, 2026-09-11): self-serve when it qualifies, a request only when it does
not.**

1. The user pastes a token. The site simulates `module.nominate(token, evidence)` with
   `eth_call` from the user's address, so the module is the only judge of eligibility and
   the site cannot promise what the contract would refuse. Each failed rule reverts with its
   own custom error carrying the measured value and the threshold.
2. It passes: the row shows **Add**. The user sends `nominate` from their own wallet (one
   transaction, a fraction of a cent). The row becomes "In review, 72h left". When the
   window completes, the keeper calls `admit()`; nobody signs and the user does nothing more.
3. It fails: the row shows the failed rule (`Locked USDC $12.4k of $30k`) and **Request**,
   which goes to the Safe's manual queue.

Shaped on the owner's reference (Pons v2's "Paired asset" select). Full wireframe in the
research notes; the essentials:

- **Collapsed:** logo, ticker, a count pill (`2 approved`), chevron. One hint line under it
  stating the bond in the chosen quote (`Bonds at $45k`, or `Bonds at 85.2M ARGUS ($45k)`).
- **Expanded:** a search row that also takes a pasted address, then groups with counts:
  APPROVED (selectable), IN REVIEW (countdown), ELIGIBLE (`Nominate`). Rows: logo, ticker,
  grey name plus short address, a check on the selected row.
- **Paste lookup only, never a group:** Not eligible (the failed rule, e.g.
  `Liq $12.4k of $30k`, then `Request`), Requested, Rejected, Vetoed, Revoked,
  Not a token, and **Can't check** (a failed read must never look like a failed rule).
  A REQUESTED group would turn the button into free advertising.
- **Before approval, rows show a neutral mark, not the token's own `logo()`.**
- **Approved label comes from `quoteApproved()` on chain, never from the database.**

Requests: one table (`argus_quote_requests`), locked like the profile tables, one open
request per token, signed-in wallets with per-wallet caps, written only by the Request
button, and only when `RAILWAY_ENVIRONMENT_NAME` is production (staging shares production's
Supabase). Review: an admin page that exports Safe Transaction Builder JSON, which is how
the ARGUS approval was proposed. Safe lists Arc as short name `arc` with the transaction
service at `api.safe.global/tx-service/arc`.

---

## 5. BUILD ORDER

The module is last. Admitting a token the site cannot price or index produces rows nobody
can pick.

| # | work | why first |
|---|---|---|
| 1 | Keeper collects and pays fees for non-USDC quotes | `plan.mjs:581-605` refuses today; BABYARGUS holds 601,899.97 BABY + 10,357.43 ARGUS uncollected (simulated `collect()`) |
| 2 | Automatic quote pricing | only `PRICED_BY` tokens get a price (`lib/quotes.ts:90-92, 305-306`) and the launch refuses a missing one (`app/create/page.tsx:1461-1464`) |
| 3 | Keeper and site index non-USDC launches | the PnL keeper skips them (`tools/pnl-keeper/launches.ts:42-54`); their pages say "Not listed" |
| 4 | Picker and request path, public | the quote section only exists behind `NEXT_PUBLIC_ALT_QUOTES` |
| 5 | Module, keeper sampler, then one Safe tx to enable | |

---

## 5b. PAYOUTS IN USDC UNLESS THE QUOTE IS KEEP-LISTED (owner ruling, 2026-09-11)

The owner's catch: on a USDC launch everyone is paid USDC, but BABYARGUS pays treasury and
holders in ARGUS, because the splitter makes one hop (launch token to quote) and stops.
Ruling: **convert to USDC unless the quote is on a keep-list** (planned: SPY, Circle, xBTC,
xSOL, WETH, some stocks; decided later). Measured answer:

| recipient | who fixes its asset | fix |
|---|---|---|
| treasury | splitter | new `splitterImpl` |
| creator | splitter | new `splitterImpl` |
| holders (dividends) | the tracker's `payoutAsset`, set by the TOKEN from an address the Portal passes (`ArgusV4LaunchToken6.sol:393`, `ArgusV4Portal6.sol:2220`) | **new Portal code**: `tokenImpl` is immutable on #6, the tracker has no setter and no sweep, and Portal #6's only pointers are locker, splitter and hook code |
| liquidity share | stays in the quote, since the position is token against quote | none |

Measured on BABYARGUS's tracker: 5 USDC is visible to it, but `syncDeposit()` reverts
`NothingDeposited` (it reads only ARGUS), and a `0x3600.transfer` into it succeeds, so USDC
sent there is stranded forever. **BABYARGUS pays ARGUS forever**: its clones have no owner,
setter or upgrade. Workarounds are off-contract only (the treasury swaps; holders claim then
swap).

**Decided 2026-09-11: Portal #7, and #6 stays untouched.** Also decided: **the converter
pays ARGUS's 1% sell tax** like any seller (it holds a small buffer so the surcharge
applies, and the surcharge is debited from the conversion bucket). v4 Argus quotes pay their
hook tax on every swap anyway, so all quotes behave alike, and the quote's holders earn from
the selling that conversion creates. A #6 pointer change would put new
splitter code under every future #6 launch, USDC ones included, and invalidate every
pre-mined hook salt (`splitterImpl` feeds the hook's init-code hash, `Portal6:756-763`).
Shipping the new splitter as #7's implementation gets the same code with neither risk.
Portal #7 passes the payout asset to a token with a SEPARATE payout argument (a new token
implementation), so `token.quoteAsset()` keeps telling the truth; reusing today's token and
passing USDC would make that public getter report USDC on an ARGUS-paired pool, which
partners' indexers may read.

**The conversion (second hop):**
- An isolated converter pulls exactly the amount it sells, so a quote's transfer quirks
  never touch the splitter's accounting. ARGUS charges its seller a 1% surcharge, clamped to
  the seller's balance; selling from the splitter's own balance would underflow
  `Splitter6:823` and brick it.
- Keeper-only `convert(amountIn, minOut)`, with `minOut` from an off-chain reference price,
  and an on-chain cap per window (`min(ppm of depth, absolute ceiling)`) that bounds a
  stolen keeper key. Failure parks and retries. Allocation comes from realised USDC, so no
  price ever reaches a payout.
- Keep status and route are frozen into each launch at creation, so the Safe cannot reach
  live launches. If a route dies, a stale fallback after N days pays treasury and creator in
  kind and folds the dividend share into liquidity.
- **Capacity is thin and real.** The ARGUS route holds about $547 of USDC within 2% of price;
  selling 440k ARGUS (about $318) returned 312.69 USDC and moved it 1.15%. Every launch paired
  against a non-keep quote becomes a steady SELLER of that quote. At today's volumes that is
  a few dollars; a busy child launch would outrun the route and park until arbitrage
  refills it.
- Hook salts must be re-mined for any new `splitterImpl`, on whichever Portal carries it.

**Keep-listing is not admission.** A keep-listed stock that can pause or blacklist still
kills every sell in every market paired against it, because the hook moves the quote inside
the swap.

### 5b.1 What the two reviews found, and what changed (2026-09-11)

Portal #7 was reviewed in two passes before any deploy. Neither found anything critical or
high. Reports: `scratchpad/review-p7-a.md` (Portal7, Token7, Converter) and
`review-p7-b.md` (Splitter7, Registry, Forwarder).

| finding | ruling |
|---|---|
| **M-1, medium: the conversion budget is per LAUNCH, not per route.** Three launches on one route sold 14,999 ppm of its depth in one block against a single 5,000 ppm ceiling, and a stolen key could sandwich all of them at once. | **Fixed before deploy.** The window budget moves into the forwarder and is counted PER ROUTE, the only path any key has. |
| **L-1: the ceiling is frozen per launch forever**, so a 65-70% fall in a route's liquidity leaves a launch sandwichable. | **Fixed with M-1.** The per-route ceiling becomes Safe-settable on the forwarder (instant to lower), so it can follow the route's depth. Rate limits are all the Safe controls; it still cannot move money. |
| **L-2: the planned forwarder check was too weak.** "Has code and answers admin() == Safe" passes a lookalike, a proxy, or an EIP-7702 delegated EOA. | **Fixed.** The registry pins the forwarder as an IMMUTABLE and accepts only it or zero. |
| **L-3: the Safe can remove every key for 7 days** and so force every live launch's dividend share into liquidity. | **Documented, not removed.** The fallback is the owner's choice. The comments claiming the Safe has no power over launch money are corrected. |
| L-1 (review A): a later splitter pointer swap could bind a converter wired to the wrong USDC. | Fixed: the Portal's binding check reads the converter's own addresses. |
| L-2 (review A): a quote with no route or keeper fails late, inside splitter init. | Fixed if it fits Portal7's byte margin, otherwise covered by a site pre-check and the Safe's step order. |
| L-3 (review A): readers cannot tell a #7 launch from a #6 one, and `sumByCurrency` would show USDC payouts 1e12 too small. | Site and keeper work, in hand on `feat/site-portal7` and `feat/keeper-portal7`. A live conversion keeper gates the approval of any non-USDC quote on #7. |

**The planned keep-list, measured on Arc (block 20,354,546, every token ever minted):**

| asset | on Arc | who controls it | USDC depth (2% move) |
|---|---|---|---|
| xBTC, xSOL | **do not exist** (nearest BTC is Circle's cirBTC `0x171a4217…`, 0.0033 BTC, no USDC pool) | n/a | n/a |
| SPY `0x0c3282e5…`, CRCL `0x2ba0f44b…`, WETH `0xd02d2b38…` | yes, but **not issuer tokens**: bridged copies of Robinhood Chain stock tokens, run by two private wallets (owner `0xb053c334…`, keeper `0x0d8e72ec…`); this CRCL is not Circle's | either wallet can **pause** (every transfer reverts `EnforcedPause()` in simulation); only the owner unpauses; the owner can raise `maxSupply` without limit | $0.72 SPY, $29.45 CRCL, $1.57 WETH |

- 36 memecoins use the CRCL ticker and 5 fake cirBTCs exist, so a keep-list names ADDRESSES.
- The WETH in Uniswap's interface (`0x128c…`) has no pool; the one with a pool prices ETH at
  $1,266.82 against Chainlink's Arc ETH/USD feed (`0x50FCDD99…`) at $2,546.19.
- No issuer (Circle, Dinari, Kraken xStocks) has announced Arc; Arc's public mainnet is
  2026-09-16, so this can change.

**So the keep-list starts EMPTY.** None of these is safe to pair against (a pause freezes
every paired market until the owner key resumes), and none has depth to pay out in. Paying
fees in USDC is the only option that works today. The registry exists so a real issuer
asset can be added later by the Safe.

---

## 6. DECISIONS (owner, 2026-09-11)

| # | question | decided |
|---|---|---|
| 1 | window | **72 hours for every token**, sampled by the keeper in 6-hour buckets. Overrides the 72h / 7d split proposed in §3.3 and §3.4. BARC (1.9 days old) is admitted once its locked USDC has held for 72h. |
| 2 | route B liquidity | **$30k of locked USDC** (§8.2). The reviewed locker list starts with the four in §8.2. |
| 3 | gates | **Both kept**: route A, an Argus launch at $250k market cap held through the window; route B, $30k of locked USDC. |
| 4 | outside tokens | **Auto, strict**: a Safe-reviewed code template, locked USDC through the window, no reserved ticker. The first token on a new template goes to a request. |
| 5 | rate cap | **None.** Overrides §3.2's proposed 2 per 7 days. The brakes left are the window, a veto by the Safe or keeper, and the Safe's `halt` switch. |
| 6 | payouts | **Portal #7**, #6 untouched; the converter pays the quote's own sell tax (§5b). |
| 7 | carve-out | **USDC only.** EURC ignored. |
| 8 | field label | **"Paired asset"**, as in the owner's reference. |

---

## 7. PRIOR ART

- **StonkFun** (Solana) had the import box the owner quoted: a StonkFun launch worth $100k,
  a Jupiter-verified token with $50k of liquidity, or a pump.fun launch worth $100k, then an
  audit with pass, warn ("Import anyway") and fail. **It removed self-serve import by
  11 Sept**; quotes are now admin-added with no audit. Why is not public.
- **Pons v2** (the screenshots): manual allowlist, `approvedPairTokens(addr)`; its docs say
  nobody else can add a pair.
- Nobody publishes a numeric maturity rule. GeckoTerminal removed token age from its score.
  The costly signals are liquidity held over time and liquidity locked past a date.

---

## 8. PENDING AND NOT VERIFIED

### 8.1 Fee path under a non-USDC quote: works, no Portal or pointer change

A throwaway probe contract, injected into a read-only `eth_call` on live state, ran
BABYARGUS's whole fee path in one call: `locker.collect()`, `splitter.distribute()`, then
`claim(creator)`. arc-scan and a local `cast call --trace` fork agree to the wei.

| run | result |
|---|---|
| as launched (creator 0) | collect 601,899.97 BABY + 10,357.43 ARGUS; treasury 1,586.17 ARGUS; dividends 14,275.52 ARGUS; claim reverts `NothingToClaim`, as it should |
| split overridden to creator 4000 / dividends 3000 / liquidity 3000 | creator accrues **5,723.58 ARGUS and `claim` pays exactly that**; the principal add (`locker.addLiquidity`) pulls 410.67 ARGUS + 574,547.76 BABY and adds 47,091.97e18 liquidity to the locked position; the leftover parks for the next crank |

No USDC or native moved; 966,769 gas for the whole run. Earlier, on chain, the one real crank
(`0xcda74ba5…`) accounted to the unit: 1,292.35 ARGUS to treasury, 11,631.11 to dividends,
paid out to 4 holders.

`lockerImpl` sits behind a pointer like `splitterImpl` (queue, 4h, execute, Safe only). Each
launch gets its own clone that stores its own quote, so a pointer change would reach only
later launches. None is needed.

What stays outside the contracts: quotes must be well-behaved (a pause, blacklist or
negative rebase breaks the permanent hook, beyond any pointer fix), the keeper must learn to
collect non-USDC launches (§5 row 1), and `startFdvUsdc6` is in raw quote units. Limits: the
overridden split stands in for a real creator's choice, at one launch and one price.

### 8.2 Liquidity: depth near price, and custody

**USDC a seller receives by pushing the price down** (block 20,350,116; a tick walk that
matches Uniswap's QuoterV2 and V4Quoter to the cent):

| token | label | 2% | 10% | 50% | all USDC in pools |
|---|---|---|---|---|---|
| COOL | pass | $1,155 | $5,896 | $33,655 | $109,756 |
| BARC | pass | $469 | $2,397 | $13,682 | $41,704 |
| ARCASH | pass | $390 | $1,990 | $11,361 | $35,818 |
| STEVE | pass | $372 | $1,901 | $10,849 | $32,339 |
| DUKE | fail | $105 | $538 | $3,073 | $5,610 |
| COCOA | fail | $103 | $527 | $3,007 | $5,142 |
| SHARCFUN | fail | $82 | $421 | $2,401 | $8,199 |

Near-price depth separates the labels too (STEVE $372 against DUKE $105 at 2%, 3.53x), but
every pool here is one wide position, so each column is the same ratio. A 2% gate the labels
allow would sit between $105 and $372: cheaper to fake than $30k, not harder. **Depth near
price is therefore display-only here, and an input to the payout conversion's slippage, not
a gate.** (BARC reads $41,704 here and $46,104 at block 20,346,365; not reconciled.)

**Custody: none of the four passers' liquidity can be withdrawn.**

| token | LP held by |
|---|---|
| COOL | pad locker `0xcdf5b68c…` |
| STEVE | pad locker `0x09bcbc95…` (both pads answer to one treasury EOA, `0xb4162223…`) |
| ARCASH | Argus fee-locker clone `0x0cDD2Ef3…` |
| BARC | v4 position holder `0xc2f1d915…` |

Evidence is bytecode (no decrease-liquidity or transfer path) plus one simulation, not a
decompile. So the fear that qualifying USDC is pulled the day after admission does not
apply to these four, and **locked USDC is the rule that keeps the labels and costs real
money**: capital that can never leave, instead of about $29 of time value for a week.

Adding liquidity to someone else's locked v3 position is possible (`increaseLiquidity` is
not owner-gated) but is a permanent donation, not a flash. A flash BUY can still push a
position's USDC side up for one transaction for about the round-trip fee, which is why the
reading is a minimum over keeper samples, never one read.

On-chain tooling: QuoterV2 `0x7dfd4f31…` handles v3 with a price limit; V4Quoter
`0x8dc178ef…` has none, so v4 needs a tick walk through StateView; v2 is a reserves formula.
All are spot readings.

### 8.3 Not verified

- **Verified since: all six token implementations are the committed source.** Rebuilt at
  the recorded commits (v3 ARGUS `34458fe`, v3 #2 `4b8f5aa`, #3 `6cb6176`, #4 `1c18671`,
  #5 `5cb18b9`, #6 `cda1eda`; solc 0.8.24, 200 runs, cancun, no via_ir, OpenZeppelin 5.6.1),
  every executable byte and the CBOR metadata match, with only immutable slots masked. All
  29 launches are exact clones; **all 27 v4 hooks match exactly**, each binding one pool once
  and reverting on any other. The two v3 implementations share code but differ in a metadata
  digest (a comment-only source change). Not rebuilt: the Portals themselves (so "only
  `launch()` writes the record" rests on source reading), trackers, splitters, lockers.
- Zodiac contracts on Arc: code and selectors present, not hash-matched. Not needed: the
  design uses its own immutable module, not Zodiac Roles.
- The v4 flash-liquidity path: reasoned from v4's design, not run on a fork.
- Gas figures for the module: estimates only.
