# Launching a token on Arc with `launch.mjs`

One command: preflight, launch on the ArgusPortal, and buy supply across a
wallet fleet — in that order, each step gated on the last, and a dry run of
everything until `--execute` is given.

**Where it runs:** Arc mainnet (chain id **5042**). USDC is the gas token on
Arc, so one balance pays for gas *and* buys. The launchpad contract is
`ArgusPortal` — currently `0xBed9880A0ba12722ba4b8791c0B6F8c74338246C`, and
`ARK_PORTAL` in `.env` is the source of truth (redeployments get new
addresses; older Portals stay live, and every token keeps pointing at the
Portal that launched it). The tool refuses to run against any other chain.

---

## 1. What you need

- **Node 18+** and Foundry's **`cast`** on `PATH` (`cast --version` must work;
  Foundry installs to `~/.foundry/bin`, which is not always on `PATH`).
- **`.env`** in `contracts-ark/` with:
  ```
  ARC_RPC_URL=https://…              # a reliable Arc endpoint; the trace_call shim needs Infura
  ARK_PORTAL=0xBed9880A0ba12722ba4b8791c0B6F8c74338246C
  ARK_DEPLOYER_ADDRESS=0x…           # the wallet that launches (public)
  ARK_DEPLOYER_KEY=0x…               # its key. Signs locally; never printed
  ```
- **A funded deployer.** A Portal launch costs **gas only** — there is no
  seed. The entire supply is minted as ONE single-sided Uniswap v3 position
  placed entirely above the opening price; the pool *is* the bonding curve and
  `NotSingleSided` reverts if any quote asset is consumed. A few dollars of
  USDC covers it. If you pass `--dev-buy N`, the deployer also needs those N
  dollars.
- **A funded fleet** (the wallets that buy). See §2.

Everything the tool prints redacts keys. The launch is signed locally by
`cast` with `ARK_DEPLOYER_KEY` from `.env`. No password prompt, nothing
interactive.

## 2. The fleet, first

The buy happens from a fleet of wallets, planned and funded by
`tools/wallets.mjs`. The point of the fleet is the **maximum share any single
address shows** — it is not anonymity (one funder funds them all).

```
cd contracts-ark

# plan: 40% of a $3,000-FDV launch across 15 wallets, capped at ~2.67% each
node tools/wallets.mjs --plan-fdv 3000 --supply 1000000000 --target 40 --wallets 15

# create the wallets (writes private keys to .wallet-fleet.json, gitignored, 0600)
node tools/wallets.mjs --plan-fdv 3000 --supply 1000000000 --target 40 --wallets 15 --create

# fund them — dry run first, then with --fund. Multi-hop is optional but recommended:
node tools/wallets.mjs --plan-fdv 3000 --supply 1000000000 --target 40 --wallets 15 \
  --funder 0xYOURFUNDER --hops 2 --hop-delay 3,5
node tools/wallets.mjs --plan-fdv 3000 --supply 1000000000 --target 40 --wallets 15 \
  --funder 0xYOURFUNDER --hops 2 --hop-delay 3,5 --fund --max-usdc 2100
```

- `--weights` instead of `--wallets N` gives uneven shares
  (`--weights 40,40,45` = three wallets in 40:40:45 ratio — the buy spec and
  the funding must match).
- `--hops N --hop-delay m,m` routes each funding transfer through N single-use
  intermediate wallets with a wait at each step. Hop keys go to a gitignored
  `*.hops.json` before each chain's first transfer.
- Funding is priced against the curve **at your planned FDV**. If the fleet
  will face a buy tax, pass it so the funding is grossed up:
  `--buy-tax-bps 100` (1%). Underfunded wallets are named, per wallet.
- The fleet file is the only copy of the keys. Back it up. Losing it loses
  everything in those wallets.

## 3. Launch

```
node tools/launch.mjs --fdv 3000 --target 41.71 \
  --weights 40,40,40,40,40,40,40,40,40,40,40,40,40,40,40,45 \
  --name Argus --symbol ARGUS \
  --image-uri ipfs://<logo CID> \
  --buy-tax-bps 100 --sell-tax-bps 100 \
  --dev-buy 40 --slippage-bps 200 --best-effort
```

That is the **dry run**: fleet gate, deployer check, launch simulation,
predicted token address, the exact calldata — nothing broadcast. To fire,
append `--execute --max-usdc 2450`.

The flags you actually decide:

| flag | meaning |
|---|---|
| `--fdv N` | **startFdvUsdc6** — the opening fully-diluted valuation in dollars. The pool opens here; every later number prices off it. At the contract level this is the *caller's* choice (the launchpad only enforces `> 0` and snaps it to the 200-tick spacing, ±~1%). The launchpad's web UI hardcodes it for its users; this tool leaves it to you. |
| `--target P` | % of supply the fleet buys. |
| `--wallets N` / `--weights W,W,…` | fleet size, or per-wallet share ratios. Weights must match how the fleet was funded. |
| `--dev-buy N` | dollars of `msg.value` bought **inside `launch()`** — atomic with pool creation, so no one can buy before you. Untaxed (the Portal is exempt); refunded if the pool can't take it; tokens go to the deployer. |
| `--buy-tax-bps N` / `--sell-tax-bps N` | launch tax config (default `100`/`100` = 1%/1%). Immutable after launch; down-only afterwards via `reduceTaxes`. |
| `--creator 0x..` | who the tax stream pays (default: the deployer). The split is 100% creator / 0 burn / 0 dividends unless changed in the params. |
| `--bond-fdv N` | `bondFdvUsdc6`, the milestone FDV (default `45000`, lowered from `69000` on 2026-09-04). `bond()` is a ceremony flag; it moves nothing. It IS the price limit on the in-launch dev buy though, and on this Portal `devBuyMaxBps` is 10000, so the bond tick is the only ceiling on a creator's opening buy: about 76% of supply at `45000`, against 81% at `69000`. |
| `--slippage-bps N` | floor on tokens received per swap, forwarded to the buy (default 500 in the buyer; we used 200). |
| `--best-effort` | a wallet that can't afford its row buys what it CAN and the run continues; a reverted swap is named and skipped, never strands the campaign. |
| `--buy-delay N` | seconds between wallets (default 1) — prevents quoting against a state that predates your own previous swap. |
| `--max-usdc N` | cumulative dollar ceiling for the buy. Required by `--execute`. |
| `--supply`, `--name`, `--symbol`, `--image-uri`, `--website`, `--twitter`, `--telegram` | token identity and metadata. |

### What the preflight refuses on (rather than warns)

- the fleet not holding each wallet's **taxed** buy + gas buffer for this exact
  fdv/target/shares — named per wallet
- `--bond-fdv ≤ --fdv` (the launch would revert `InvalidConfig`)
- the deployer not covering launch gas + dev buy
- the launch **simulation reverting**, or the simulated address disagreeing
  with `predictToken()` (the salt grind or the sender is not what the script
  thinks)
- `ARK_DEPLOYER_KEY` controlling a different address than
  `ARK_DEPLOYER_ADDRESS` names
- wrong chain id, missing `cast`, missing fleet file, bad flags

### What happens when it fires

1. Preflight re-runs (all of the above).
2. `ArgusPortal.launch(params, meta, salt)` broadcasts with `--value <devBuy>`.
   Gas only otherwise. The token clones, the pool initializes, the curve
   position mints **straight into the per-launch FeeLocker clone** — LP is
   locked at the contract level, permanently; only fees move (90% creator /
   10% treasury, token-side burned).
3. The buy runs across the fleet, sequentially, re-quoting per wallet. Expect
   a few minutes for 15–16 wallets. Short/reverted wallets are named at the
   end with the landed percentage.
4. `--check` verifies per-wallet balances on-chain.

### What it cannot know

- **Anyone else trading** between the launch and the fleet buys. The dev buy
  is atomic, but the fleet buys follow over minutes; other buyers move the
  price against the later wallets. Mitigations: `--slippage-bps` reverts a
  swap quoted stale, `--best-effort` degrades and reports, the launch and buy
  run back-to-back in one process.
- Arc's **node-level blocklist** on native transfers — it can refuse a
  transfer after every check passes. It cannot be emulated offline.
- The tick snap: the pool opens *at* a tick, so the realized FDV lands ±~1%
  from `--fdv` (the plan budgets for the dearer leg).

## 4. After the launch

- `node tools/supply-buy.mjs --token <CA> --target P --wallets <spec> --check` —
  did the fleet land the target share.
- `node tools/holders.mjs <CA>` — the real distribution, concentration, snipe
  timing.
- `node tools/wallets.mjs --check` — leftover USDC in the fleet (gas buffers
  are not swept).

## 5. Honest notes for the operator

- **This is a launchpad, not a guarantee.** The tooling is careful about what
  *it* controls (funding, calldata, ceilings, key checks, simulations). It
  cannot control other traders, the chain's blocklist, or the market you
  launch into.
- **Tax token mechanics you should know before LPing or trading:** buys are
  skimmed on the way out of the pool; sells are a surcharge on the seller's
  remaining balance (never deducted from what the pool receives, so sells
  never revert); wallet-to-wallet transfers are untaxed; LP adds/removals pay
  ~1% each way on the token leg.
- **The owner key is nearly powerless:** `reduceTaxes` (down-only) and
  `renounce()`. No mint, no pause, no blacklist, no exemption setter, no LP
  access. The Portal itself has no owner.
- **Costs to expect:** launch gas (cents), funding gas + hop dust (cents per
  wallet), the fleet's buy amount, optional dev buy, the 1% buy tax on the
  fleet's buys, and ~1.4% round-trip tax if you later add and remove an LP
  position.
