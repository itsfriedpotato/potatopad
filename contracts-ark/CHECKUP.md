# checkup.mjs — a token safety report for Arc

A read-only CLI that answers, for one Arc token: **who made this, what can the
contract do to me, can the liquidity be pulled, what has happened so far, who
holds it, and which wallets share a funding source.**

It sends nothing, signs nothing, and reads no private key.

```
cd contracts-ark
node tools/checkup.mjs 0x8bcb94279fc2c984ec34e0c1f2192df8c69ea4f0
node tools/checkup.mjs <token> --json          # same data, machine readable
node tools/checkup.mjs <tokenA> <tokenB>       # plus what the two share
node tools/checkup.mjs <token> --funders       # funding tx hashes and full history
```

---

## The one thing to understand before building on it

**Most of the checks people expect from a "rug checker" do not work, and this
tool abstains from them on purpose.**

Six candidate signals were measured against a token that collapsed 95%
(ARCANINE `0xf3715bf5…`) and a healthy control trading near its high
(Architects `0x8bcb9427…`). Five failed, and they failed in the *worst*
direction: the healthy token scored **more** suspicious.

| guard configuration | ARCANINE (rugged) | Architects (fine) |
|---|---|---|
| shared funder, fan-out 25 | 7.82% | **21.07%** |
| + $100 value floor | 4.09% | **10.49%** |
| + $500 value floor | 2.56% | **9.55%** |
| + co-funding and co-buying within a day | 2.48% | **8.99%** |

Tightening the guards *widened* the gap. **This direction has now survived four
different selection rules, so it is a property of the chain and not an artefact
of one threshold.** Do not ship a score built on the count.

### The one measurement that does point the right way

Measured 2026-08-31, after the wallet population was fixed to include holders who
had already **sold** (they were previously excluded by construction, because the
analysed set was selected on *current* balance):

| under peak-based selection | ARCANINE (down 95%) | Architects (near high) |
|---|---|---|
| grouped wallets | 157 | **167** |
| groups | 50 | **51** |
| **still holding** | **71 of 163 — 43.6%** | **112 of 176 — 63.6%** |
| **groups exited entirely** | **17** | **5** |

The **count** still fails. The **holding split** works: on the rugged token 56%
of grouped wallets hold nothing against 36% on the healthy one, and 17 groups
have exited completely against 5.

Treat this as promising, **not proven**. It is two tokens, and "the collapsed
token's holders sold" is close to a tautology. It needs a third and fourth token
with known outcomes before it carries weight. But it is the first signal in this
family worth attacking with a control rather than abandoning, and it is why
section 9 tells a reader to look at the holding lines rather than the group
count.

Also measured:

- **Funding freshness does not discriminate.** 44% of holders on *both* tokens
  were funded under an hour before their first buy. USDC is Arc's gas token, so
  bridging in and buying immediately is normal behaviour, not rug behaviour.
- **Same-block funding is throughput, not coordination.** Blocks are 0.506s. One
  funder paid 20 wallets an identical $10 inside 12 blocks and turned out to be a
  payments desk: 20 *separate* transactions, 50 recipients, 118 distinct amounts.
- **Amount fingerprints accuse the innocent.** A code-less EOA sending exactly
  $0.25 to 202 people scores maximum uniformity and names 8 unrelated holders.
- **Token co-occurrence is meaningless.** 44.5% of ARCANINE's first buyers also
  first-bought Architects.

**What actually separated the two tokens was dull and factual**: how it was
deployed, what the contract can do, whether the liquidity can be pulled, and
what the price did.

So this is a **provenance report, not a detector**. It has no score, no verdict,
and no traffic light. If you put one on top, you will be adding the part that
was measured and found to point the wrong way.

---

## Sections

| # | Section | Discriminates? |
|---|---|---|
| — | **Identity / impostors** | yes, and it is the likeliest real harm |
| 1 | Who made this, and how | **yes** |
| 2 | What the contract can do to you | **yes** |
| 3 | Can the liquidity be pulled | **yes** |
| 4 | What has happened so far | **yes** |
| 5 | Who holds it now | factual |
| 6 | Who bought early | factual |
| 7 | The first buyers, and whether they stayed | factual |
| 8 | How old were those wallets | **no** — abstains, control came out identical |
| 9 | Wallets that share a funding source | count **no**; holding split **maybe** |

Sections 8 and 9 print their numbers with the control comparison attached, so a
reader cannot mistake a large number for a warning.

### The impostor check earns its place

Arc has tokens that clone identity. One is named `FatCatBatRatWifHat` with the
symbol **USDC**, on a chain whose gas token is USDC. Three tokens carry that
symbol. `0x257a4365…` clones ARCANINE's name, symbol *and* 1e9 supply exactly,
and Architects has four other liquid tokens sharing its symbol.

> The likeliest way this tool hurts someone is producing a completely correct
> report about the wrong address.

That check prints above everything else, and it must stay above the fold in any
UI built on this.

---

## The JSON contract

`--json` emits one object per token. Top level:

```jsonc
{
  "chainId": 5042,
  "token": "0x…", "name": "…", "symbol": "…", "decimals": 18,
  "totalSupply": "1000000000000000000000000000",   // string: exceeds 2^53
  "pool": "0x…",
  "scannedFromBlock": "10758514",                  // strings: bigints
  "scanFloorSource": "arc-tokens.json",
  "headBlock": "18365215",

  "launch":  { "kind": "raw" | "viaContract", "deployer": "0x…", … },
  "owner":   { "address": "0x…", … } | null,
  "ownerRenounced": true,
  "codeSize": 1896,
  "riskySelectors": [],                            // mint / pause / blacklist / fee setters
  "declaredTax": …, "observedTax": …,

  "timeline": { "firstTradeAt", "firstPriceUsd", "highAt", "highPriceUsd",
                "latestAt", "latestPriceUsd", "trades" } | null,

  "bundle":  { "windowBlocks", "launchBlock", "buyers", "supplyPct", "usd" },
  "busiestFirstBuyWindow": { … } | null,

  "earlyBuyers": [ { "address", "at", "usd", "holdsNow", "fundedGapSeconds" } ],
  "fundingGapHistogram": { … },

  "clusters": [ {
    "funder": "0x…", "funderHoldsToken": true, "walletCount": 4,
    "supplyPctNow": 4.31, "peakSupplyPctNow": 8.77, "peakBlock": 12881433,
    "stillHolding": 4, "holdingNothing": 0,
    "fundedInOneTransaction": false, "reciprocal": false,
    "for":     ["all fundings inside 243 blocks", "the funder holds the token itself"],
    "against": ["3 separate transactions, not one batch", "that funder pays 17 addresses…"],
    "wallets": [ { "address", "isFunder", "supplyPct", "balance",
                   "stillHolding", "fundedAtBlock", "fundedAt",
                   "fundedUsd6", "fundingTx" } ]
  } ],
  "setAsideOnFanOut": [ { "funder", "wallets", … } ]
}
```

Two tokens at once returns `{tokens: [...], shared: {...}}`, where `shared`
carries funders and wallets appearing in **both** — the one observation no
single-token report can produce.

**Every `for` has an `against`.** If you render one without the other you have
built an accusation engine. The `against` list is not a disclaimer, it is
evidence of equal standing, and on most groups it is the stronger side.

---

## Cost, which decides your architecture

| | |
|---|---|
| RPC calls | **~2,600** per token |
| Cold wall-clock | **110–180s** |
| Warm (funder cache hit) | **~130s** |
| The expensive part | resolving each holder's *first ever* inbound USDC, ~1,800 pages from block 0 |

**Nobody waits three minutes on a web page.** Split it:

**Fast half — render immediately, ~50 calls, 1–5 seconds.** Identity and
impostors, how it was deployed, what the contract can do, LP pullability, price
history, holders. This is also the half that actually discriminates, so leading
with it is right on the merits and not only for latency.

**Slow half — precompute or put behind an explicit action.** Anything needing
the funding walk: sections 8 and 9. A wallet's first funding *never changes once
found*, so a shared server-side cache keyed by **wallet address** (not by token)
pays for itself across every token that wallet touches.

Better still: run the full report as a batch job and serve stored results, with
the block height it was generated at shown next to it.

---

## Transport, which is not optional

```
1. process.env.ARC_RPC_URL      private endpoint, read from .env, NEVER logged
2. https://arc-mainnet-rpc.baracat.meme
3. https://rpc.arc-scan.org     LAST
```

- **Hard `AbortController` per request at ~2,000 ms, retry on a *different*
  endpoint.** The failure mode on Arc is a **stall**, not an error: p50 is 78ms
  and p95 is ~10 **seconds**. A retry-on-error loop never fires against a stall
  because the request does eventually succeed. Measured: 6.6 → 45 pages/s.
- **Never fan out to `rpc.arc-scan.org`.** It returned 35 of 48 requests bad at
  concurrency 8. It is a fallback for single calls, not a parallel worker.
- **`eth_getCode` is served reliably by neither public endpoint.** baracat
  rejects it ("all upstreams temporarily exhausted"); arc-scan answers once in
  ~300ms then rate-limits. Route it per-method and cache per address forever —
  bytecode is immutable.
- **A response with neither `result` nor `error` is UNKNOWN, never `"0x"`.**
  Treating it as "no code" calls a contract an EOA, which is the direction that
  accuses a person. It also silently inverts the LP verdict.
- `eth_getLogs` caps at **10,000 blocks**. JSON-RPC batching is **disabled**
  chain-wide; Multicall3 `0xcA11bde05977b3631167028862bE2a173976CA11` is the only
  batching available. Never use `rpc.labsapis.com` — malformed JSON.

### Arc's two USDC emitters, the trap that silently halves your data

Native USDC sends emit from the EIP-7708 pseudo-address
`0xfffffffffffffffffffffffffffffffffffffffe` at **18dp**. The ERC-20 view at
`0x3600000000000000000000000000000000000000` (**6dp**) mirrors only a *subset*.
At ARCANINE's launch block, `0x3600` carried **21 of 56** funding events.

Pass **both** as an `address` array and deduplicate by transaction hash. A
`0x3600`-only scan finds no funder for most wallets and reports a sybil token
clean. `eth_getLogs` accepts an array at a topic position with OR semantics —
use it to query many addresses in one call instead of looping.

---

## Rules that must survive the port

1. **No verdict vocabulary.** Not "sybil", "operator", "suspicious", "likely one
   person". A test fails if any reaches the output.
2. **Name an address only where the measurement separates a bad token from a
   good one.** Deployment, ownership, LP control, holdings and who bought first
   have earned it. Funding age has not.
3. **Absence is "not seen", never "safe".** The batched-transaction check fires
   on some tokens and not others; a token where it does not fire has not passed
   anything.
4. **An unread value is not a clean value.** "The bytecode could not be read, so
   nothing here was checked" is the correct rendering of a failed `eth_getCode`.
5. **Show the control number wherever a count could read as alarming.**

---

## What it cannot do

- **It cannot tell you who controls a wallet.** An OTC desk, a market maker and
  a group of friends all fund many wallets legitimately.
- **Every check here is evadable by someone who knows it exists.** Fresh funding
  addresses defeat clustering; a proxy defeats the bytecode scan; an off-chain
  OTC transfer defeats bundle detection entirely — which is how ARCANINE was
  actually done. Those wallets bought *nothing* on-chain: they received ~1B
  tokens by transfer and sold into the pool.
- **ARCANINE's contract passes every contract-level check.** Renounced owner, no
  mint, no blacklist, no mutable tax. A code-only checker gives it green ticks.
  The danger was distribution, not code.
- **`observedTax` has never returned a non-zero figure**, because no taxed token
  exists on Arc yet. That path is unexercised, and the report says so rather
  than presenting `0.00%` as a verified result.
- **Holder sets can be incomplete.** The report states what share of supply it
  accounts for; below ~99% the ranking is not a true top-N.
- **One pool only** — the deepest. 7.3% of live tokens have an indexed pool that
  is not their earliest market.

A clean report means *nothing was found by these methods*. It does not mean safe,
and any UI that renders it as a green tick has changed what the tool says.
