# Differential tests: Portal 8 vs Portal 9 (R15a, spec §9.2)

§9.2: "**Differential tests** against Portal 8 for unchanged behaviour: curve and ticks, dividend ledger, surcharge
schedule." Nothing of this kind exists yet on any branch. The P4b "Portal 8 replay" is something else (see §5).

Source lines were read from `origin/portal9/main` (V6) and from the byte-matched Portal 8 std-JSON in `portal8-baseline/`
(V5, extracted to a scratch directory for reading).

## 1. Fork, chain and contracts

**One fork pin covers both sides: Arc block 23,926,200**, the pin every V6 fork test uses
(`vm.createSelectFork(ArcForkRpc.url(), 23_926_200)`: the fork tests read `ARC_RPC_URL` only, with no public fallback,
v2.22 §0.14 R16a Q3 and v2.23 §0.15 R17d Q5; unset, a fork test fails at `setUp`). Portal 8 is live at that block
(2,387 launches by then, per P4b's `launched.json`). The audit's own pin was 23,045,000. Re-using it would need a second
fork in the same test, and nothing is gained for a pure-function differential.

**Portal 8 contracts** (`portal8-baseline/MATCH_REPORT.md`, byte-matched at block 23,924,419, solc 0.8.24):

| Contract | Address | Used for |
|---|---|---|
| ArgusV5Portal | `0xeed7559B8A6ABf64427dc41Cb5cc6400109C5D93` | curve inputs (`registry.economicsFor`), launch records |
| ArgusV4Curve (linked library) | `0x307a733ad8816827aBD271ca5aa67C71E64d5C18` | `tickForFdv`, `alignToSpacing`, `liquidityForWholeSupply`, called directly |
| ArgusQuoteRouteRegistry | `0x58398c03c7a6240d8aa1ced42592933ad857843a` | per-quote `startFdvQuote` / `bondFdvQuote` |
| ArgusV5HookFactory | `0xA7a0F2D2DaE22851d77946A42d4010c5ba5aaD97` | hook init code (for a fresh Portal 8 hook) |
| ArgusV5PartsFactory | `0xD969062076F75fbC4fd0195561501dC13eF87C72` | token / escrow / locker init code |
| Sample launch: token / hook / escrow / locker | `0xEDf569700fE57704f3A6d4AD3210366CFB33081A` / `0xa41f7DCB21f5Fb956bEE95b8efc633b307aC60Cc` / `0x6eb8c79948a1AFd7954cdfB54FcC92e8DE5f1B4d` / `0x3De1aab82543F75A858ed834263D21A607f6C0BA` | live ledger and surcharge read-back |

`ArgusV5FeeMath` and `ArgusV5RewardAccounting` are **internal** libraries compiled into the hook and the token. Neither
is deployed on its own, so the differential uses either a deployed Portal 8 hook or token, or a harness that compiles
the V5 library source from the baseline std-JSON.

**USDC:** reuse `test/arc/ArcUsdcPrecompiles.sol` (`ArcUsdc.install()`). Both lines call the same `0x3600…` proxy.

## 2. Curve and ticks

| | Portal 8 | Portal 9 |
|---|---|---|
| Entry | `ArgusV5Portal._deployParts` (`ArgusV5Portal.sol:571-585`) | `ArgusV6Portal._openPool` (`ArgusV6Portal.sol:569-575`) |
| Tick maths | `ArgusV4Curve.tickForFdv` (`:115`), `alignToSpacing` (`:139`, **round to nearest**), `liquidityForWholeSupply` (`:155`) | `ArgusV6LaunchMath.anchorTicks` (`:61`; start rounded **toward the bond**, bond rounded **toward the start**), `seedRange` (`:80`), `_tickOf` (`:101`) |
| Input | FDV in **quote raw units** from the registry (`startFdvQuote`, `bondFdvQuote`) | **USD market cap** (`START_MCAP_USD` 2,500e18, `BOND_MCAP_USD` 45,000e18) × `priceUsd(quote)` |
| Spacing | 200 | 200 |

**This is not "unchanged behaviour".** v1.2 (§6.15) changed the input and the rounding on purpose. The differential
checks the **shared core** and bounds the intended difference:

- **D-CURVE-1 (exact):** for any `(fdvRaw, decimals, tokenIsToken0)`, V6's unrounded tick (`_tickOf` before spacing,
  through a test harness that exposes it) equals Portal 8's `ArgusV4Curve.tickForFdv` before `alignToSpacing`, once the
  USD input is turned into the same quote-raw FDV. Fuzz `fdvRaw` over [1e3, 1e30], decimals {6, 8, 18}, both orderings.
  Run Portal 8's curve as the deployed library at `0x307a…5C18` (an external call on the fork).
- **D-CURVE-2 (bounded):** after spacing, `|tickV6 − tickV5| ≤ 200`, and the side is as designed: V6's start is never
  further from the bond than Portal 8's nearest-rounded start, and V6's bond never further from the start than Portal 8's
  bond. This proves Q-D4 ("the bond tick rounds toward the start").
- **D-CURVE-3 (exact):** the whole-supply seed liquidity over the same `[tickLower, tickUpper]` is equal (V6 `seedRange`
  + PositionManager maths against `ArgusV4Curve.liquidityForWholeSupply`).
- **D-CURVE-4 (live):** for each of the 6 Portal 8 quotes, take the registry's `startFdvQuote` at 23,926,200 and the V6
  QuoteRegistry price for that quote. Report the start-tick difference in ticks and in USD. This is report-only: it
  documents how far a Portal 9 launch opens from a Portal 8 one.

## 3. Dividend ledger

| | Portal 8 | Portal 9 |
|---|---|---|
| Library | `ArgusV5RewardAccounting.sol`: checkpoint `:89`, retireActiveCarry `:95`, setEligibleSupply `:100`, accrue `:105`, consume `:130`, pending `:142`, rawLiability `:156` | `ArgusV6RewardAccounting.sol`: checkpoint `:54`, retireActiveCarry `:60`, setEligibleSupply `:65`, accrue `:72`, consume `:107`, pending `:116`, `_satAdd` `:130`, rawLiability `:137` |
| Token | `ArgusV5RewardedToken.sol`: accrueQuoteReward `:189`, consumeClaim `:198`, pendingOf `:212`, `_update` `:234`, `_eligibleBalance` `:257` | `ArgusV6Token.sol`: accrueQuoteReward `:148`, consumeClaim `:155`, pendingOf `:161`, rawLiability `:165`, `_update` `:267`, `_eligibleBalance` `:284` |
| Feed | hook `ArgusV5TaxHook.sol:550-563` (`divShare = fee × dividendShareBps / BPS`; reclassified → treasury `take`) | hook `ArgusV6TaxHook.sol:563` `_book` (6909 mint; reclassified clamped to the fee) |

Measured with comments stripped: the libraries are **identical** except that V6 replaces `revert LifetimeRewardBound()`
with overflow reclassification (`overflowReclassifiedRaw`, saturating add; R-HOOK-6 v2.10).

- **D-DIV-1 (exact, stateful):** one handler drives the V5 library and the V6 library (each wrapped in a thin harness
  contract, compiled from the baseline source and from `src/`) with the same random sequence: `accrue(amount)`, transfers
  between 5 holders, an excluded address receiving and sending, `consume(holder)`, `setEligibleSupply` changes. After
  every step, assert equal `pending(holder)` for every holder, equal `rawLiability`, equal carry, and equal reclassified
  totals. Bound total accrual **below** Portal 8's lifetime bound.
- **D-DIV-2 (intended difference):** past the lifetime bound, Portal 8 reverts and Portal 9 reclassifies, and nothing
  else differs. Assert Portal 8 reverts `LifetimeRewardBound` and Portal 9 increases `overflowReclassifiedRaw` by exactly
  the excess.
- **D-DIV-3 (live replay, report + assert):** for the sample launch, and for N launches drawn from P4b's cached
  `launched.json`, replay the hook fee tape (`logs_hook.json`, `QuoteFeeTaken`) and the token transfers through the V6
  library harness. Assert the V6 `pendingOf(holder)` equals the live Portal 8 `pendingOf(holder)` at 23,926,200 for every
  holder with a non-zero balance. The audit already reconciled "dividend liability against the holders' pending sums" on
  1,616 launches. This test re-derives that with V6 code.

## 4. Surcharge schedule

| | Portal 8 | Portal 9 |
|---|---|---|
| Constants | `ArgusV5TaxHook.sol:108-131`: BASE_FEE_BPS 100, SNIPE_WINDOW 3, SNIPE_START_BPS 9,900, SNIPE_SHIFTS 14, MAX_RATE_BPS 9,900 | `ArgusV6TaxHook.sol:83-87`: the same, **no BASE_FEE_BPS** |
| Schedule | `_snipeTaxBps` `:616`: `9_900 >> (elapsed × 14 / 3)` | `_snipeTaxBps` `:592`: identical |
| Cap | `_surcharge` `:601`: the cap uses `leg + BASE_FEE_BPS` | `_surcharge` `:586`: the cap uses `leg` only |
| Start | `launchedAt` set in `beforeInitialize` (`:340`, `:354`) | `launchedAt` (`:180`, `:191`) |
| New | — | `currentSurchargeBps()` view (`:508`) |

- **D-SUR-1 (exact):** for elapsed 0…10 s and every leg in 100…1,000 bps (fuzz), `_snipeTaxBps(elapsed)` is equal. Use
  the deployed sample hook for Portal 8 (warp to `launchedAt + elapsed`, read through a swap quote, or via a harness
  compiled from the baseline source) and `currentSurchargeBps()` for V6.
- **D-SUR-2 (intended difference):** the surcharge amount differs only by the removed BASE_FEE_BPS in the cap. Assert
  `surV6 − surV5 ∈ [0, 100 bps × gross]`, equal to 0 whenever the cap does not bind, and > 0 in second 0. The spec
  should say this explicitly (Q in `R15A_REPORT.md`): "Portal 8's schedule" (§3) is the same schedule, but the cap
  differs because R-HOOK-2 removed the base fee.
- **D-SUR-3 (live replay):** from `logs_hook.json`, take every swap in the first 3 seconds of a Portal 8 launch
  (`surcharge > 0`). Recompute the V6 surcharge for the same `(gross, leg, elapsed)` and report the distribution of the
  difference. This is report-only.

## 5. What exists already, and what does not

- **P4b "Portal 8 replay"** (`tools/p4b-crank-replay/replay_v213.py` + `fetch/`, on `portal9/p4c-bucket-split`;
  `PORTAL9_P4B_REPORT.md` §4). This is offline Python over cached Portal 8 logs (`$TMPDIR/r10/p8logs/`, 160 MB:
  `launched.json` 2,387 launches, `logs_hook.json` 62 MB of fee events, `config.json` with per-launch bps and taxes; blocks
  22,250,000 → 23,926,200). It checks **crank liveness only**, so it is not a §9.2 differential. Its cached data is a
  ready input for D-DIV-3 and D-SUR-3. **The cache lives in `$TMPDIR`, not in the repo**: R16 must refetch it
  (`fetch/fetch.py`) or M must agree to commit a trimmed copy.
- **Not on any branch:** a V5 harness (Portal 8 source compiled inside `contracts-portal9`). The baseline std-JSON is in
  `portal8-baseline/`, so the V5 libraries can be compiled under `test/p8diff/v5/` as **test-only** sources with
  `pragma solidity 0.8.24`. That needs a second solc in the Foundry project (`auto_detect_solc` is off, and pinned to
  0.8.26). Either compile V5 sources with 0.8.26 (the libraries have no version-sensitive code; check with a byte-for-byte
  output diff on a sample), or call the deployed Portal 8 contracts on the fork only.

**Recommendation:** do D-CURVE-1/2/3 and D-SUR-1/2 as **fork tests calling the deployed Portal 8 contracts** (no V5
compile needed). Do D-DIV-1/2 by compiling the one V5 library file with 0.8.26 in `test/p8diff/`, after showing that its
logic is unchanged by the compiler bump (a unit test equal to the deployed token's `pendingOf` on a replayed sequence).
Leave D-CURVE-4, D-DIV-3 and D-SUR-3 as report-only scripts under `tools/`.
