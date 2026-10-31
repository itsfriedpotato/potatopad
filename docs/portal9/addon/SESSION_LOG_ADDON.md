# Portal 9 v4 quote add-on: session log

This branch's own log (`portal9/v4-quote-addon`), kept apart from `docs/portal9/SESSION_LOG.md` so that this branch
never conflicts with `portal9/audit-final-1`. The root `SESSION_LOG.md` is frozen and is not touched (AGENTS.md).

## 2026-10-31 — run D1: Uniswap v4 tokens as quote assets, design and proof (no `src` change)

**Branch and starting point**

- `portal9/v4-quote-addon` (worktree `~/argus/p9-v4-addon`), from `portal9/audit-final-1` at `fc966d42`. HEAD
  confirmed `fc966d42` at the start.
- The tag `portal9-audit-2026-10-30` → `8cabeeb5` confirmed.
- Five submodules initialised (forge-std v1.17.0, openzeppelin `5fd1781b`, permit2 `cc56ad0f`, v4-core `59d3ecf5`,
  v4-periphery `03b2d093`).
- Read: AGENTS.md, CLAUDE.md, DR-C-60, DR-C-110, DR-C-113, DR-C-114, and AF-349 / AF-350 (§4.24).

**Goal (M, 2026-10-31).** v4 tokens as Portal 9 quotes through a Safe-registered add-on, no `src` change.
**Deliverable:** `V4_QUOTE_READER_DESIGN.md` (this folder).

**The brief's claims, checked (design doc §1).**

- All correct except two line numbers: `_validatePool` ends at `:587`, not `:590`; the Portal's registry immutable
  is `:105`, not `:107` (already noted in DR-C-114).
- Newly recorded constraint: the Zap has no v4 constituent legs (`ArgusV6Zap.sol:48-51`).

**Fork**

- Plain anvil 1.7.1 forked from Arc at **28,876,000** (head 28,876,190). The official host from
  `rpc.OFFICIAL_ENDPOINTS`, on anvil's argv only; 25 CU/s; port 8590.
- The line deployed by `tools/portal9-rehearsal` (node … check, `RUN_LABEL=D1`):
  - stage A 17 tx, 38,232,544 gas;
  - stage B 9 tx, 5,386,836 gas;
  - bundle 1 / bundle 2 / signers: 1,937,890 / 2,766,875 / 238,241 gas, `nonce()` 3;
  - **CheckPortal9 230 / 0**.
- **Local-only departures** (restored with `git checkout` after; nothing committed under `docs/portal9/deploy/`):
  - the anvil config's top-level `measuredAtBlock` set to the fork block. Stage A refused 23,926,200 as 4,949,808
    blocks old (Tooling D1 I9b), and a head re-measure is about 5 h;
  - three 2026-10 holders topped up with `anvil_setBalance` / `anvil_dealERC20`.
- The first attempt ran past the refused stage A (bundles executed against empty addresses). That anvil was
  discarded and the run repeated on a fresh fork.

**Proof.** `contracts-portal9/test/addon-proto/` (test-only, NOT AUDITED). **5 / 5 pass** on the fork; skipped
without `ADDON_FORK_RPC`. Cold gas against `priceReadGasCap` 150,000:

| Case | Price | Portal path | Bond path | Largest read |
|---|---|---|---|---|
| (a) WETH/USDC hookless v4, only pool | $2,488.94 | 56,583 | 79,523 | 38,039 |
| (b) a Portal 9 launch token's own hooked pool, only pool | $0.000324 | 56,686 | 79,598 | 38,208 |
| (c) a three-part basket [EURC, WETH, Q] | — | 153,995 | 185,001 | 40,330 |
| M1 Safe price | — | 20,759 | 43,705 | 4,204 |

- **(d)** A launch on Q: terms at `priceUsd(Q)`; keeper refresh 62,695 gas; an in-swap `BondLevelUpdated`; then
  `Bonded` at $49,989.
- **(e)** Staleness: `Stale(122, 120)` gives not ok on both paths; new launches on Q and on the basket refuse
  `PriceUnavailable`; existing launches on Q trade both ways with their level untouched; recovery after 10 samples;
  the M3 band refuses outside and passes inside.
- **M2 checks:** no sample inside an unlock; keeper-only; the checked poke refuses a 2% sandwich. Permissionless
  slot-taking moved WETH's 600-s TWAP +10.3% for **$838** in fees.
- **Keeper receipts:** `addFeed` 195,271 gas; storing poke 68,748; no-store poke 42,101.

**Survey**

- **Scan:** 2,437 serial requests on the official host (`rpc.py`: 1 rps, 2,000-block single-address logs, backoff);
  0 refusals.
- **Pools:** 32,140 v4 pools initialised 24,004,121–28,876,000, of which Argus Portal 8 launches 9,553 and Portal 7
  launches 1,739 (one hook each checked by `portal()`), and 15,096 tokens with one hookless pool each against native
  USDC.
- **Top 20 by pool count:** read live at 28,876,000 (about 700 further serial requests, no refusals). Mostly dust;
  `CRCL` $84 and `ASTOCK` are stock-like (issuers unverified, both also on v3).
- **Native counter:** native is USDC on Arc, so a native-counter feed needs a decimals adjustment, not a second hop.

**Manipulation maths** (`manipulation_math.py`, measure.py's `round_cost_usd` copied):

- WETH's v4 pool: a 5% hold for 600 s costs $66–$1,691 (t_arb 600 s to 12 s).
- An Argus token's own pool (no arbitrage, LP fee 0, tax both legs): about notional × taxes. At the fork's $29.3k
  depth with 1% / 1% taxes, doubling the price costs about $243, for any window.

**Recommendation.** M3 (a recorded price inside a Safe band), keeper-only checked pokes. Real assets first; Argus
tokens later, opt-in, with tight bands and the auditor's view on AF-350.

**Commits:** `d2ddc188` (item 1, the prototype), `f4778bd7` (item 2, the evidence and calculators), `6aba39e4`
(item 3, the design doc), `a727d84f` (item 4, lint and fmt; proof re-run 5 / 5), `07fc6d3e` (item 5, the survey),
`2645cedb` (item 6, §7 / §8 from the survey), item 7 (this entry).

**Rules kept**

- **No audited path changed:** `git diff --name-only fc966d42 HEAD -- contracts-portal9/{foundry.toml,src,script,lib,remappings.txt} tools/portal9-deploy tools/portal9-broadcast tools/deploy-config tools/portal9-eventscan`
  prints nothing.
- The root `SESSION_LOG.md` is untouched, and so is `docs/portal9/SESSION_LOG.md`.
- No mainnet broadcast.
- `ARC_RPC_URL` was exported from `rpc.OFFICIAL_ENDPOINTS` and never typed; the anvil fork URL on argv was the one
  exception.
- No tag made or moved; not pushed.
- `forge build -D warnings` is clean.
- `make -C contracts-portal9 ci` **passes** (session-log; build -D warnings; sizes; 72 suites, 698 tests, 0 failed (the 5 add-on fork tests are under `test/*/fork/*`, not run); check-reqs strict PASS; audit index 906 / 0 misses; pytests 433 + 70 + 6 + 18 + 12).
