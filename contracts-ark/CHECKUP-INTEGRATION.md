# Building a website on checkup.mjs

> ## STATUS: ready to build against, as of 2026-08-31
>
> An 18-token robustness sweep found nine defects. **All nine are fixed and were
> independently re-verified on chain**, including the two that mattered:
>
> - A hardcoded control constant was being printed as a measurement of the token
>   under test, on every run. It is now computed per token; a 7-group token
>   correctly reports 7, and a fixture with no exited group reports 0.
> - Liquidity valuation ignored decimals, so on 6- and 9-decimal tokens the token
>   side of every position valued at zero. A 9-decimal pool that reported $52.24
>   now reports $1,543.97. 18-decimal output is byte-identical to before.
>
> **Three JSON fields changed** and are corrected in §4 below: `ownerRenounced`
> can now be `null`, `busiestFirstBuyWindow.supplyPct` is renamed
> `cumulativeBuyingPctOfSupply`, and `clusters` is filtered with two new
> sibling fields.
>
> Still untested, and unknown rather than passing: a genuinely zero-trade token,
> and a token whose on-chain symbol is truly empty.

**Hand this to the agent building the site.** It assumes no prior context.
`CHECKUP.md` in this directory is the reference for *what the tool measures and
why*; this document is *how to wire it into a product*.

---

## 0. What you are integrating

`contracts-ark/tools/checkup.mjs` is a read-only Node CLI. Given one Arc token
address it reads the chain and prints a safety report: who deployed it, what the
contract can do to a holder, whether the liquidity can be pulled, price history,
who holds it, who bought early, and which wallets share a funding source.

It sends no transactions, signs nothing, and reads no private key.

**It is a provenance report, not a rug detector.** Read §1 of `CHECKUP.md`
before designing any UI. The short version: five of six "rug check" signals were
measured against a control token and all five scored *higher* on the healthy
token. There is deliberately no score, no verdict and no traffic light, and
adding one would be adding the part that was measured and found to be backwards.

---

## 1. Prerequisites

- **Node 20+**. No build step, no bundler. It is a plain ESM `.mjs`.
- **No npm install.** It has no dependencies outside Node's standard library.
- **An RPC endpoint.** Put it in `contracts-ark/.env` as:

  ```
  ARC_RPC_URL=https://…
  ```

  The tool reads it at runtime and **never prints it**. Error messages name the
  host only. Keep that property: the URL can carry an API key.

  Without it the tool still works on public endpoints, just slower. **Get a
  private endpoint before launch.** A single report is ~2,600 RPC calls; the
  public endpoints will rate-limit you off the chain under any real traffic.

---

## 2. Invocation

```bash
cd contracts-ark

# human-readable report to stdout, progress to stderr
node tools/checkup.mjs 0x8bcb94279fc2c984ec34e0c1f2192df8c69ea4f0

# the same data as JSON on stdout (progress is suppressed)
node tools/checkup.mjs <token> --json

# two tokens, plus what they share (funders and wallets in both)
node tools/checkup.mjs <tokenA> <tokenB> --json

# extra depth: funding transaction hashes, full per-wallet funding history
node tools/checkup.mjs <token> --funders

# point at a specific endpoint instead of .env
node tools/checkup.mjs <token> --rpc https://…
```

**Always use `--json` from a server.** Never scrape the text report; its layout
is tuned for human reading and will change.

Exit code is `0` on success and non-zero on failure. A token that does not
answer `totalSupply()` on chain 5042 throws with a named error rather than
emitting a partial report.

---

## 3. The architecture decision, which cost decides for you

| | |
|---|---|
| RPC calls per token | **~2,600** |
| Cold wall-clock | **110–180 seconds** |
| Warm (funder cache hit) | **~130 seconds** |
| Where the time goes | resolving each holder's *first ever* inbound USDC: ~1,800 log pages from block 0 |

**Nobody waits three minutes on a page load.** Do not call this synchronously
from a request handler. Two workable shapes:

### Shape A — precompute (recommended)

A worker runs `checkup.mjs --json` for every token you care about on a schedule,
writes the JSON to a store, and the site serves stored documents.

```
cron/worker ──> node tools/checkup.mjs <token> --json ──> store (Postgres/S3/KV)
                                                            │
site request ───────────────────────────────────────────────┘  (instant)
```

- Store the raw JSON document keyed by token address.
- Store `headBlock` and a generated-at timestamp alongside it.
- **Show both in the UI.** Every figure is a claim about a block height, not
  about now. "As of block 18,365,215, about 20 minutes ago" is honest; an
  undated number is not.
- Refresh cadence: hourly is plenty for everything except price. If you want a
  live price, read it separately and cheaply rather than re-running the report.

### Shape B — split fast and slow

If you need arbitrary addresses on demand:

- **Fast half (~50 calls, 1–5s)** — identity/impostors, deployment, contract
  powers, LP pullability, price history, holders. Safe to run per request.
- **Slow half** — anything needing the funding walk (the wallet-grouping and
  wallet-age sections). Put it behind an explicit user action, and queue it.

The fast half is also the half that actually discriminates, so leading with it is
correct on the merits and not only for latency.

### The cache that makes this affordable

A wallet's **first ever inbound USDC never changes once found.** Cache it keyed
by **wallet address**, not by token, in shared server-side storage. It then pays
for itself across every token that wallet touches. The CLI already caches
locally under `contracts-ark/tools/.cache/` (gitignored); for a multi-process
site, back it with your own store.

**Never reuse a cached negative from a shallower scan.** "I searched and found
nothing" is only true up to the block searched. Reusing a shallow negative
reports a funded wallet as never funded, which is a false claim about a person.

---

## 4. The JSON you will consume

Full field list is in `CHECKUP.md` §"The JSON contract". The shape:

```jsonc
{
  "chainId": 5042,
  "token": "0x…", "name": "…", "symbol": "…", "decimals": 18,
  "totalSupply": "1000000000000000000000000000",  // STRING
  "pool": "0x…",
  "scannedFromBlock": "10758514",                 // STRING
  "headBlock": "18365215",                        // STRING

  "launch": { "kind": "raw" | "viaContract" | "notFound", "deployer": "0x…", … },
  "owner": { "address": "0x…" } | null,
  "ownerRenounced": true | false | null,          // NULL = owner unknown, not "has an owner"
  "codeSize": 1896,
  "riskySelectors": [],
  "declaredTax": …, "observedTax": …,
  "timeline": { "firstTradeAt", "highAt", "highPriceUsd", "latestPriceUsd",
                "trades", "buys", "sells", "boughtUsd", "soldUsd" } | null,
  "bundle": { … },
  "earlyBuyers": [ { "address", "at", "usd", "holdsNow", "fundedGapSeconds" } ],
  "liquidity": { "dollars": { "withdrawable", "locked", "contractHeld", "unknown" },
                 "positionsNotPriced": 0, … },
  "clusterMaterialityPctOfSupply": 0.25,          // the filter the renderer applies
  "clustersTotalBeforeFilter": 58,                // so you can re-derive the set
  "clusters": [ {
      "funder", "funderHoldsToken", "walletCount",
      "supplyPctNow", "peakSupplyPctNow", "stillHolding", "holdingNothing",
      "for": [ … ], "against": [ … ],
      "wallets": [ { "address", "supplyPct", "stillHolding", "fundedAt", "fundedUsd6" } ]
  } ],
  "setAsideOnFanOut": [ … ]
}
```

**Handle these or you will ship a bug:**

- **Bigints arrive as strings** (`totalSupply`, `balance`, block numbers). They
  exceed `Number.MAX_SAFE_INTEGER`. Parse with `BigInt`, never `parseInt`.
- **`null` is normal.** `timeline` is null for a token that has never traded;
  `launch` is null when the creation transaction could not be read; `owner` is
  null when the contract answers no ownership method. **Null means "not
  established", which is different from a value of zero or false.**
- **`observedTax: 0` is unverified, not clean.** That measurement has never
  returned a non-zero figure on any token tested because no taxed token exists on
  Arc yet. Render it as unverified.

---

## 5. UI rules that must not be broken

These are not style preferences. Each one exists because breaking it makes the
product state something the data does not support.

1. **The impostor warning goes above the fold, before anything else.** Arc has
   tokens cloning names and symbols — one is named `FatCatBatRatWifHat` with the
   symbol `USDC`, and `0x257a4365…` clones another token's name, symbol *and*
   supply exactly. The likeliest way this product hurts someone is by rendering a
   completely correct report about the wrong address.

2. **Never render a `for` without its `against`.** Every cluster carries both.
   The `against` list is not a disclaimer; it is evidence of equal standing, and
   on most groups it is the stronger side. Showing one alone builds an accusation
   engine.

3. **No score, no grade, no traffic light, no "safe" badge.** See §1 of
   `CHECKUP.md` for the measurements that rule this out.

4. **Absence is "not seen", never "safe".** Some checks have never fired on any
   token tested. A token where a check did not fire has not passed anything.

5. **An unread value is not a clean value.** If `codeSize` could not be read, say
   "the bytecode could not be read, so nothing here was checked" — not "no
   dangerous functions found".

6. **Show the control number wherever a count could read as alarming.** Grouped
   wallets are *more* common on healthy tokens than on the rugged one. A bare
   count of 90 reads as a warning and is not one.

7. **Full 42-character addresses.** A truncated address cannot be pasted into an
   explorer or compared against another report: it carries the implication and
   none of the utility.

8. **Date every figure with `headBlock`.** Every number is a claim about a block.

---

## 6. Arc-specific traps

You only need these if you write your own chain reads. If you consume the JSON,
the tool has already handled them.

- **USDC is the gas token.** Native USDC (18dp) and the ERC-20 view at
  `0x3600000000000000000000000000000000000000` (6dp) are one balance at exactly
  1e12 scale.
- **Two transfer emitters.** Native sends emit from the EIP-7708 pseudo-address
  `0xfffffffffffffffffffffffffffffffffffffffe`; `0x3600` mirrors only a *subset*.
  At one token's launch block, `0x3600` alone carried **21 of 56** funding
  events. Query both as an `address` array and dedupe by transaction hash.
- **`eth_getLogs` caps at 10,000 blocks.** Exceeding it fails the whole request.
- **JSON-RPC batching is disabled chain-wide.** Multicall3 at
  `0xcA11bde05977b3631167028862bE2a173976CA11` is the only batching available.
- **The failure mode is a stall, not an error.** p50 is 78ms, p95 is ~10
  *seconds*. A retry-on-error loop never fires against a stall. Use a hard
  `AbortController` at ~2,000ms and retry on a **different** endpoint. Measured:
  6.6 → 45 pages/s.
- **A response with neither `result` nor `error` is UNKNOWN, never `"0x"`.**
  Treating it as "no code" calls a contract an EOA, which is the direction that
  accuses a person, and silently inverts the LP verdict.
- **Endpoint order matters.** `rpc.arc-scan.org` returned 35 of 48 requests bad
  at concurrency 8: it is a single-call fallback, never a parallel worker. Never
  use `rpc.labsapis.com` — it returns malformed JSON.

---

## 7. What to test before launch

1. **A token that has never traded.** `timeline` is null and several sections are
   empty. Confirm the page renders rather than throwing.
2. **A token with non-18 decimals.** There are 6- and 9-decimal tokens live on
   Arc.
3. **A token with an empty or space-containing symbol.** Both exist. Confirm no
   layout break and no `undefined` in output.
4. **An address that is not an ERC-20.** The tool throws a named error; the site
   should show that sentence, not a stack trace.
5. **A token with dust liquidity** (~$100).
6. **A slow or failing RPC.** Confirm the page degrades to "could not be read"
   rather than rendering a default as a finding.
7. **Vary DECIMALS in every fixture you write.** The worst bug found in this
   tool was a 30x liquidity error that only appeared on non-18-decimal tokens,
   and it reconciled to within 0.7% on every 18-decimal token, so it looked
   correct until the input was varied. Testing more tokens of the same shape
   would never have found it.
8. **Grep the rendered HTML for `undefined`, `NaN`, `null`, `[object Object]`.**
   Placeholders rendered as findings are the highest-value bug class here and
   have shipped in this tool three times.

---

## 8. Operational notes

- **Rate limits are your main constraint.** ~2,600 calls per report. A private
  endpoint is not optional at any real traffic level.
- **Run reports sequentially, not in parallel**, unless you have separate
  endpoints per worker. Parallel reports contend for the same rate limit and each
  one gets slower.
- **Never log the RPC URL.** It carries a key. Log the host only.
- **`contracts-ark/.wallet-fleet.json` holds real private keys.** Nothing in a
  web deployment should ever read that directory. Deploy only `tools/` and the
  token index it needs, or better, have the worker write JSON to your store and
  keep the repo off the web host entirely.
