# Argus

A tax-token launchpad on **Arc mainnet (chain 5042)**. A creator sets a buy and
sell tax at launch, the token enforces it in `_update` so no trading route can
avoid it, and the proceeds are swept to USDC and paid out.

> **Unaudited.** This has been reviewed hard, including adversarially, and it is
> still unaudited software holding real money. Read the contracts before you
> trust them with anything.

---

## What Arc changes

Two facts about the chain shape almost every decision in here, and getting
either backwards produces code that compiles and is wrong.

**USDC is the gas token.** "Native" and "USDC" are the same asset. It exists as
native at 18 decimals and as the `0x3600...0000` ERC-20 view at 6 decimals -
one balance, exactly `1e12` apart. `ArgusUnits` owns that boundary; nothing else
should re-derive it.

**A tax cannot settle itself.** On a Uniswap v3 pool a taxed transfer runs
*inside* `pool.swap()` with the pool's reentrancy lock held, so the token cannot
convert its own tax to USDC there. That is why the tax accrues in tokens and a
separate permissionless `swapBack()` sells it. It is the single hardest
constraint in the design, and it is not a style choice.

---

## Repo layout

```
ArgusPad/
  contracts-ark/                     Foundry (Solidity 0.8.24)
    src/ArgusPortal.sol              launch: CREATE2 grind, pool init, single-sided
                                     mint, atomic dev buy, bond
    src/ArgusTaxToken.sol            the tax token: buy skim, sell surcharge,
                                     swapBack, pre-graduation pool block
    src/ArgusTaxProcessor.sol        splits swept tax; creator's slice is CLAIMED
    src/ArgusFeeLocker.sol           permanent LP lock + fee split (v3)
    src/ArgusV4FeeLocker.sol         the same for Uniswap v4: no owner, no rescue
    src/ArgusDividendTracker.sol     optional holder dividends
    test/unit/  test/fork/           656 tests; the fork tests hit live Arc
    tools/sweep.mjs                  the keeper: simulates before it sends
    tools/checkup.mjs                per-token safety report

  ark-web/                           Next.js frontend
    app/token/[address]/             a launch: price, trade panel, fees
    app/create/                      the launch form
    lib/priceSeries.ts               charts replayed from the pool's own Swap logs
    lib/portals.ts                   multi-Portal reads

  ARGUS_INTEGRATION.md               for terminals and bots
  ARGUS_V4_HOOK_BRIEF.md             moving the fee to a Uniswap v4 hook
  ARC_V4_NOTES.md                    Arc's v4 deployment, measured
```

---

## Where the money goes

Two independent streams, and they get confused constantly:

| | source | currency | delivery |
|---|---|---|---|
| **Tax** | buy/sell tax, every route | tokens, swept to USDC | claimed on newer launches, pushed on older ones |
| **LP fees** | the pool's own 1% fee | USDC; the token side is burned | `collect()`, then claimed |

The tax is by far the larger stream - on a live launch it produced roughly two
orders of magnitude more than the LP fees over the same period.

**`swapBack()` is a crank with no automatic trigger**, and it pays its caller a
0.5% bounty. If nothing calls it, tax accrues in tokens indefinitely and the
creator sees nothing. That has happened in production; widening the keeper's
scope is what fixed it.

---

## Run it

```bash
# contracts
cd contracts-ark
forge test                    # ARC_RPC_URL in .env is required by the fork tests

# frontend
cd ark-web
npm ci && npm test && npm run dev
```

`ark-web`'s test script also runs `../contracts-ark/tools/tools.test.mjs`, so the
two directories are not fully independent.

---

## Known limitations

- **Unaudited**, and anything already launched carries whatever shipped with it.
  The Portal is immutable with no owner, so nothing live can be patched.
- **Chart history tops out around 7 days.** Charts replay `eth_getLogs`, Arc caps
  a request at 10,000 blocks and mines ~170,000 blocks a day. A longer window
  needs a stored series, not a wider walk.
- **Third-party scanners flag tax tokens.** Some of what they report is wrong -
  there is no mint function, and taxes are down-only - but a transfer tax will
  always draw the flag.

---

## Terms

MIT, with an attribution requirement. See [LICENSE](./LICENSE).

Nothing here is financial advice, and a launchpad is not a claim that any token
launched on it is worth anything.
