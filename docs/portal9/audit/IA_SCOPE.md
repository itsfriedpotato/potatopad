# Portal 9 internal audit (IA-1, IA-2, IA-3): scope

Written in IA-0 (W3), 2026-10-04, against spec **v2.23** (`ARGUS_PORTAL9_PRD_FINAL_v2.23_2026-10-04.md`). The three audit
sessions read this file first. Gate G-IA is in force: nothing goes to Potato and nothing merges into `portal9/main`
until IA-1, IA-2 and IA-3, then triage, remediation and verify, are done.

**What the audit reads.** Branch `portal9/ia-base` (this branch). Its `contracts-portal9/src/` is byte-identical to
`origin/portal9/p5-full-line` at `4cd3a689` (R16d): `git diff origin/portal9/p5-full-line portal9/ia-base --
contracts-portal9/src` is empty (IA0_REPORT.md). On top of the full line it carries the deploy scripts
(`origin/portal9/deploy-scripts` `6a1d9913`, R17d), the differential tests (`origin/portal9/p5-diff` `95321a22`, R16b)
and the IA-0 test and CI changes. Compiler settings are frozen (`foundry.toml`: solc 0.8.26, cancun, via-IR, 200
runs, `bytecode_hash = "ipfs"`). The audit reviews; it does not change `src/`.

**Everything is in scope, including what is already merged.** The code merged into `portal9/main` (G1: PRs #123–126,
#128, #131; G2: #127, #129, #132) was merged without review (§3 below). The executor, the bucket split, the baskets,
the Zap, the P5 fixes and the deploy scripts have never been on `portal9/main` at all.

Contents: §1 owners and the placement rule · §2 every `src/` file · §3 merged unreviewed · §4 the non-`src/` IA-3 scope
· §5 cross-cutting items · §6 the §7 admin powers, mapped to functions · §7 function tables (IA-1, IA-2, IA-3) · §8
known, not findings · §9 finding format and severity.

## 1. Owners

Every file under `contracts-portal9/src/` has exactly one owner (§2). The owner reviews the file line by line and fills
its function table (§7). A pass may read any other file to follow a call; a finding is filed by the pass that owns
the line it cites.

| Pass | Owns | Focus |
|---|---|---|
| **IA-1 launch path** | `ArgusV6Portal`, the token / parts / hook factories, `ArgusV6LaunchMath`, `ArgusV6TaxHook`, `ArgusV6Token`, `ArgusV6Locker`, `ArgusV6QuoteRegistry`, the price readers (+ their interfaces) | §5 launch flow, §6.1–§6.3, §6.5, §6.6, §6.8, §6.15, §6.16 (pricing); I-1, I-2, I-8, I-9, I-13, I-15–I-17 |
| **IA-2 money path** | `ArgusV6Escrow`, `ArgusV6CreatorRegistry`, `ArgusV6TakeoverDesk`, `ArgusV6IdentityClaims`, `ArgusV6FeeRouter`, `ArgusV6Basket`, `ArgusV6BasketFactory`, `ArgusV6Zap` (+ their interfaces) | §6.4, §6.9–§6.12, §6.16 (baskets); I-3–I-7, I-10, I-11, I-14 |
| **IA-3 system** | `ArgusV6LaneExecutor` and the crank economics, `ArgusV6LineControl` and every §7 admin power (§6 here), `base/`, every library except `ArgusV6LaunchMath`, the shared types, cross-contract reentrancy and the v4 unlock paths (§5 here), `script/`, `tools/portal9-deploy`, `tools/portal9-rehearsal`, `tools/deploy-config`, the deploy configs (§4) | §6.7, §6.13 (interface only), §6.14, §7, §10; I-12, I-18 and every invariant across contracts |

**Placed by judgement** (not named in the IA-0 prompt; the closest owner, and why):
- **Interfaces** go with the contract that implements them (`IArgusV6Portal` → IA-1, `IArgusV6Escrow` → IA-2, …).
  `IArgusV6Factories` → IA-1 (the factories). `IArgusV6Baskets` → IA-2 (Basket, BasketFactory and Zap). `IArgusLockVault`
  → IA-3 (the executor is its only caller; the vault itself is a later review, §8). `interfaces/external/IPriceVenues`
  → IA-1 (only the price readers use it).
- **`readers/ArgusV6TwapReaderBase.sol`** → IA-1: it is the price readers' shared base, not a `base/` file.
- **`types/ArgusV6Types.sol`** → IA-3: shared by every contract; no one contract owns it.
- **`libraries/ArgusV6FeeMath`, `ArgusV6SwapCases`, `ArgusV6SwapHandshake`** (the hook's fee and swap-shape maths) and
  **`ArgusV6RewardAccounting`** (the token's dividend ledger) → IA-3, as the prompt says ("the libraries other than
  LaunchMath"). IA-1 reads them through the hook and the token; IA-3 owns their lines.
- **`base/ArgusV6FactoryBase.sol`** (the factories' Portal-only gate and one-shot `setPortal`) → IA-3 (`base/`); IA-1
  reads it with the factories.
- **`tools/mine-hook-salt`** → IA-3: it is a wrapper around `script/MineHookSalt.s.sol` (in `script/`), and the canary
  script mines with the same `HookSaltMiner`.
- **Evidence tooling, not an audit target:** `tools/check-reqs`, `tools/check-sizes`, `tools/mutate`, `tools/p8diff`,
  `tools/p4b-crank-replay`, `tools/portal8-baseline`, `tools/v4-pin`, and everything under `contracts-portal9/test/`.
  They produce the evidence the audit uses (tests, mutants, sizes, coverage); a defect in them is a finding only if it
  hides a contract defect (IA0_REPORT.md question).

## 2. Every `src/` file

Runtime bytes from `forge build --sizes` (via-IR, the frozen settings; `make sizes` gates every one at < 24,000).
Libraries with only internal functions are inlined and deploy as a 57-byte stub; interfaces and the types file deploy
nothing ("—"). **SLOC** = non-blank lines that are not comments (`//`, `///`, `/* … */`), counted by script.

| # | File (`contracts-portal9/src/…`) | Contract(s) | Runtime bytes | SLOC | Owner |
|---|---|---|---|---|---|
| 1 | `ArgusV6Locker.sol` | `ArgusV6Locker` | 5,032 | 113 | IA-1 |
| 2 | `ArgusV6Portal.sol` | `ArgusV6Portal` + 4 file-level interfaces | 22,259 | 590 | IA-1 |
| 3 | `ArgusV6QuoteRegistry.sol` | `ArgusV6QuoteRegistry` | 13,623 | 443 | IA-1 |
| 4 | `ArgusV6TaxHook.sol` | `ArgusV6TaxHook` | 15,326 | 433 | IA-1 |
| 5 | `ArgusV6Token.sol` | `ArgusV6Token` + 7 file-level interfaces | 6,426 | 196 | IA-1 |
| 6 | `factories/ArgusV6HookFactory.sol` | `ArgusV6HookFactory` | 18,251 | 20 | IA-1 |
| 7 | `factories/ArgusV6PartsFactory.sol` | `ArgusV6PartsFactory` | 22,376 | 54 | IA-1 |
| 8 | `factories/ArgusV6TokenFactory.sol` | `ArgusV6TokenFactory` | 9,569 | 30 | IA-1 |
| 9 | `interfaces/IArgusV6Factories.sol` | `IArgusV6FactoryWiring`, `IArgusV6TokenFactory`, `IArgusV6PartsFactory`, `IArgusV6HookFactory` (interfaces) | — | 39 | IA-1 |
| 10 | `interfaces/IArgusV6Locker.sol` | `IArgusV6Locker` (interface) | — | 10 | IA-1 |
| 11 | `interfaces/IArgusV6Portal.sol` | `IArgusV6Portal` (interface) | — | 109 | IA-1 |
| 12 | `interfaces/IArgusV6PriceReader.sol` | `IArgusV6PriceReader` (interface) | — | 18 | IA-1 |
| 13 | `interfaces/IArgusV6QuoteRegistry.sol` | `IArgusV6QuoteRegistry` (interface) | — | 87 | IA-1 |
| 14 | `interfaces/IArgusV6TaxHook.sol` | `IArgusV6TaxHook` (interface) | — | 43 | IA-1 |
| 15 | `interfaces/IArgusV6Token.sol` | `IArgusV6Token` (interface) | — | 21 | IA-1 |
| 16 | `interfaces/external/IPriceVenues.sol` | `ITwapPoolLike`, `IUniV3PoolLike`, `IAeroLitePoolLike`, `IUniV3FactoryLike`, `IAeroLiteFactoryLike` (interfaces) | — | 44 | IA-1 |
| 17 | `libraries/ArgusV6LaunchMath.sol` | `ArgusV6LaunchMath` (library) + 1 file-level interface | 8,264 | 151 | IA-1 |
| 18 | `readers/ArgusV6AeroLiteTwapReader.sol` | `ArgusV6AeroLiteTwapReader` | 3,913 | 20 | IA-1 |
| 19 | `readers/ArgusV6TwapReaderBase.sol` | `ArgusV6TwapReaderBase` (abstract) | — | 61 | IA-1 |
| 20 | `readers/ArgusV6UniV3TwapReader.sol` | `ArgusV6UniV3TwapReader` | 3,917 | 20 | IA-1 |
| 21 | `readers/ArgusV6UniV4SpotReader.sol` | `ArgusV6UniV4SpotReader` | 1,966 | 43 | IA-1 |
| 22 | `ArgusV6Basket.sol` | `ArgusV6Basket` | 4,383 | 94 | IA-2 |
| 23 | `ArgusV6CreatorRegistry.sol` | `ArgusV6CreatorRegistry` + 1 file-level interface | 11,884 | 348 | IA-2 |
| 24 | `ArgusV6Escrow.sol` | `ArgusV6Escrow` | 14,953 | 436 | IA-2 |
| 25 | `ArgusV6FeeRouter.sol` | `ArgusV6FeeRouter` | 4,696 | 124 | IA-2 |
| 26 | `ArgusV6IdentityClaims.sol` | `ArgusV6IdentityClaims` + 1 file-level interface | 12,051 | 300 | IA-2 |
| 27 | `ArgusV6TakeoverDesk.sol` | `ArgusV6TakeoverDesk` | 9,643 | 242 | IA-2 |
| 28 | `ArgusV6Zap.sol` | `ArgusV6Zap` + 1 file-level interface | 7,890 | 210 | IA-2 |
| 29 | `factories/ArgusV6BasketFactory.sol` | `ArgusV6BasketFactory` | 9,209 | 63 | IA-2 |
| 30 | `interfaces/IArgusV6Baskets.sol` | `IArgusV6Basket`, `IArgusV6BasketFactory`, `IArgusV6Zap` (interfaces) | — | 84 | IA-2 |
| 31 | `interfaces/IArgusV6CreatorRegistry.sol` | `IArgusV6CreatorRegistry` (interface) | — | 43 | IA-2 |
| 32 | `interfaces/IArgusV6Escrow.sol` | `IArgusV6Escrow` (interface) | — | 45 | IA-2 |
| 33 | `interfaces/IArgusV6FeeRouter.sol` | `IArgusV6FeeRouter` (interface) | — | 28 | IA-2 |
| 34 | `interfaces/IArgusV6IdentityClaims.sol` | `IArgusV6IdentityClaims` (interface) | — | 72 | IA-2 |
| 35 | `interfaces/IArgusV6TakeoverDesk.sol` | `IArgusV6TakeoverDesk` (interface) | — | 91 | IA-2 |
| 36 | `ArgusV6LaneExecutor.sol` | `ArgusV6LaneExecutor` | 19,898 | 515 | IA-3 |
| 37 | `ArgusV6LineControl.sol` | `ArgusV6LineControl` | 1,878 | 55 | IA-3 |
| 38 | `base/ArgusV6FactoryBase.sol` | `ArgusV6FactoryBase` (abstract) | — | 38 | IA-3 |
| 39 | `base/ArgusV6SafeOwned.sol` | `ArgusV6SafeOwned` (abstract) | — | 14 | IA-3 |
| 40 | `interfaces/IArgusLockVault.sol` | `IArgusLockVault` (interface) | — | 5 | IA-3 |
| 41 | `interfaces/IArgusV6LaneExecutor.sol` | `IArgusV6LaneExecutor` (interface) | — | 61 | IA-3 |
| 42 | `interfaces/IArgusV6LineControl.sol` | `IArgusV6LineControl` (interface) | — | 24 | IA-3 |
| 43 | `libraries/ArgusV6FeeMath.sol` | `ArgusV6FeeMath` (library) | 57 | 36 | IA-3 |
| 44 | `libraries/ArgusV6Fees.sol` | `ArgusV6Fees` (library) | 57 | 10 | IA-3 |
| 45 | `libraries/ArgusV6PriceMath.sol` | `ArgusV6PriceMath` (library) | 57 | 21 | IA-3 |
| 46 | `libraries/ArgusV6PriceVenueKinds.sol` | `ArgusV6PriceVenueKinds` (library) | 57 | 6 | IA-3 |
| 47 | `libraries/ArgusV6RewardAccounting.sol` | `ArgusV6RewardAccounting` (library) | 57 | 96 | IA-3 |
| 48 | `libraries/ArgusV6SwapCases.sol` | `ArgusV6SwapCases` (library) | 57 | 74 | IA-3 |
| 49 | `libraries/ArgusV6SwapHandshake.sol` | `ArgusV6SwapHandshake` (library) | 57 | 60 | IA-3 |
| 50 | `types/ArgusV6Types.sol` | structs, enums (no contract) | — | 144 | IA-3 |

| Owner | Files | SLOC | Runtime bytes (sum of deployed contracts) |
|---|---|---|---|
| IA-1 | 21 | 2,545 | 130,922 |
| IA-2 | 14 | 2,180 | 74,709 |
| IA-3 | 15 | 1,159 | 22,175 |
| **Total** | **50** | **5,884** | **227,806** |

## 3. Merged unreviewed (G1, G2)

From `git log --first-parent origin/portal9/main` (`f6e56e65`); files from `git diff --name-status <merge>^1 <merge>`.
A = added, M = modified, under `contracts-portal9/src/`. None of these PRs had a review; every file below is audited
as if new. Later changes to the same files (P4, P2b baskets, P5 fixes, the full line) are on `portal9/ia-base` only.

| Gate | PR | Merge | Branch | `src/` files it brought in or changed | Other files |
|---|---|---|---|---|---|
| G1 | #123 | `991efb8f` | `portal9/p0-scaffold` | A `interfaces/IArgusLockVault.sol`; A `interfaces/IArgusV6Baskets.sol`; A `interfaces/IArgusV6CreatorRegistry.sol`; A `interfaces/IArgusV6Escrow.sol`; A `interfaces/IArgusV6Factories.sol`; A `interfaces/IArgusV6FeeRouter.sol`; A `interfaces/IArgusV6IdentityClaims.sol`; A `interfaces/IArgusV6LaneExecutor.sol`; A `interfaces/IArgusV6LineControl.sol`; A `interfaces/IArgusV6Locker.sol`; A `interfaces/IArgusV6Portal.sol`; A `interfaces/IArgusV6QuoteRegistry.sol`; A `interfaces/IArgusV6TakeoverDesk.sol`; A `interfaces/IArgusV6TaxHook.sol`; A `interfaces/IArgusV6Token.sol`; A `types/ArgusV6Types.sol` | `.gitignore` 1, `.gitmodules` 1, `contracts-portal9/.gitignore` 1, `contracts-portal9/Makefile` 1, `contracts-portal9/foundry.toml` 1, `contracts-portal9/lib` 5, `contracts-portal9/test` 2, `docs/portal9` 4, `portal8-baseline` 57, `tools/check-reqs` 1, `tools/check-sizes` 1, `tools/portal8-baseline` 2, `tools/v4-pin` 3 |
| G1 | #124 | `eb1987f6` | `portal9/p1a-config-pricing` | A `ArgusV6FeeRouter.sol`; A `ArgusV6LineControl.sol`; A `ArgusV6QuoteRegistry.sol`; A `base/ArgusV6SafeOwned.sol`; M `interfaces/IArgusV6FeeRouter.sol`; M `interfaces/IArgusV6LineControl.sol`; M `interfaces/IArgusV6Portal.sol`; A `interfaces/IArgusV6PriceReader.sol`; M `interfaces/IArgusV6QuoteRegistry.sol`; M `interfaces/IArgusV6TakeoverDesk.sol`; M `interfaces/IArgusV6TaxHook.sol`; A `interfaces/external/IPriceVenues.sol`; A `libraries/ArgusV6Fees.sol`; A `libraries/ArgusV6PriceMath.sol`; A `libraries/ArgusV6PriceVenueKinds.sol`; A `readers/ArgusV6AeroLiteTwapReader.sol`; A `readers/ArgusV6TwapReaderBase.sol`; A `readers/ArgusV6UniV3TwapReader.sol`; A `readers/ArgusV6UniV4SpotReader.sol`; M `types/ArgusV6Types.sol` | `contracts-portal9/Makefile` 1, `contracts-portal9/foundry.toml` 1, `contracts-portal9/test` 7, `docs/portal9` 7, `tools/check-reqs` 1 |
| G1 | #125 | `38c8b534` | `portal9/p1b-token-escrow-locker` | A `ArgusV6Escrow.sol`; A `ArgusV6Locker.sol`; A `ArgusV6Token.sol`; M `interfaces/IArgusV6CreatorRegistry.sol`; M `interfaces/IArgusV6Escrow.sol`; M `interfaces/IArgusV6Locker.sol`; M `interfaces/IArgusV6Token.sol`; A `libraries/ArgusV6RewardAccounting.sol`; M `types/ArgusV6Types.sol` | `contracts-portal9/test` 7, `docs/portal9` 4 |
| G1 | #126 | `46e4a81a` | `portal9/p1c-hook` | A `ArgusV6TaxHook.sol`; M `interfaces/IArgusV6TaxHook.sol`; A `libraries/ArgusV6FeeMath.sol`; A `libraries/ArgusV6SwapCases.sol`; A `libraries/ArgusV6SwapHandshake.sol`; M `types/ArgusV6Types.sol` | `contracts-portal9/test` 7, `docs/portal9` 4 |
| G1 | #128 | `9c0d776c` | `portal9/p1d-portal` | A `ArgusV6Portal.sol`; M `ArgusV6QuoteRegistry.sol`; M `ArgusV6TaxHook.sol`; A `base/ArgusV6FactoryBase.sol`; A `factories/ArgusV6HookFactory.sol`; A `factories/ArgusV6PartsFactory.sol`; A `factories/ArgusV6TokenFactory.sol`; M `interfaces/IArgusV6Baskets.sol`; M `interfaces/IArgusV6Escrow.sol`; M `interfaces/IArgusV6Factories.sol`; M `interfaces/IArgusV6IdentityClaims.sol`; M `interfaces/IArgusV6Portal.sol`; M `interfaces/IArgusV6QuoteRegistry.sol`; M `interfaces/IArgusV6TaxHook.sol`; A `libraries/ArgusV6LaunchMath.sol` | `contracts-portal9/test` 7, `docs/portal9` 4 |
| G1 | #131 | `96b6a997` | `portal9/p1d2-permit` | M `ArgusV6Portal.sol`; M `interfaces/IArgusV6Portal.sol`; M `libraries/ArgusV6LaunchMath.sol`; M `types/ArgusV6Types.sol` | `contracts-portal9/foundry.toml` 1, `contracts-portal9/script` 2, `contracts-portal9/test` 13, `docs/portal9` 3, `tools/mine-hook-salt` 1 |
| G2 | #127 | `cbb3d405` | `portal9/p2a-creator-registry` | A `ArgusV6CreatorRegistry.sol`; M `interfaces/IArgusV6CreatorRegistry.sol` | `contracts-portal9/test` 7, `docs/portal9` 3 |
| G2 | #129 | `7bd47774` | `portal9/p2-takeover-desk` | A `ArgusV6TakeoverDesk.sol`; M `interfaces/IArgusV6TakeoverDesk.sol` | `contracts-portal9/test` 5, `docs/portal9` 3 |
| G2 | #132 | `f6e56e65` | `portal9/p3-identity-claims` | M `ArgusV6CreatorRegistry.sol`; A `ArgusV6IdentityClaims.sol`; M `interfaces/IArgusV6CreatorRegistry.sol`; M `interfaces/IArgusV6IdentityClaims.sol` | `contracts-portal9/test` 18, `docs/portal9` 6 |

Notes: #123 also brought the dependency pins (`lib/`), `foundry.toml`, the Makefile and the Portal 8 baseline
(byte-matched std-JSON, read-only evidence). #131 brought `script/HookSaltMiner.sol`, `script/MineHookSalt.s.sol`
and `tools/mine-hook-salt` (IA-3). Not on `portal9/main` and never reviewed either: `ArgusV6LaneExecutor` (P4a–P4c),
`ArgusV6Basket`, `ArgusV6BasketFactory`, `ArgusV6Zap` and the QuoteRegistry / FeeRouter basket paths (P2b), the P5
fixes (ESCROW-03 and the rest), every other deploy script, and the full-line integration of all of it.

## 4. IA-3 scope outside `src/`

| Path | Bytes | Lines | What |
|---|---|---|---|
| `contracts-portal9/script/CanaryPortal9.s.sol` | 33,304 | 665 | §10 step 6: the canary as Safe transactions, trades, cranks, claims |
| `contracts-portal9/script/CheckPortal9.s.sol` | 14,693 | 283 | read-only checker: every address, wire and value against the config |
| `contracts-portal9/script/DeployPortal9Line.s.sol` | 3,085 | 58 | §10 stage A: predict / deploy the line (plain build) |
| `contracts-portal9/script/DeployPortal9Portal.s.sol` | 3,903 | 75 | §10 stage B: predict / deploy LaunchMath + the Portal (`--libraries` build) |
| `contracts-portal9/script/HookSaltMiner.sol` | 5,457 | 117 | hook-salt mining library (the 0x28CC permission bits) |
| `contracts-portal9/script/MineHookSalt.s.sol` | 2,407 | 47 | the front end's salt miner (offline) |
| `contracts-portal9/script/Portal9DeployBase.sol` | 19,248 | 376 | config loader (JSON → `Portal9Cfg`), CREATE2 prediction, the line's constructor arguments |
| `contracts-portal9/script/Portal9PortalStage.sol` | 6,033 | 121 | stage B helpers (library link, Portal init code) |
| `contracts-portal9/script/Portal9SafeBundle.s.sol` | 19,882 | 422 | §10 step 4: the Safe bundles (Transaction Builder JSON + sidecar `.md`) |
| `docs/portal9/deploy/portal9-deploy-config.anvil.json` | 33,185 | 815 | the rehearsal config (stand-ins) |
| `docs/portal9/deploy/portal9-deploy-config.json` | 31,336 | 805 | **the P7 deploy config** (Safe-approved values; null addresses refuse at P7) |
| `docs/portal9/deploy/portal9-predicted-addresses.anvil.json` | 4,762 | 48 | rehearsal predictions |
| `tools/deploy-config/README.md` | 8,457 | 104 | how to re-run |
| `tools/deploy-config/measure.py` | 44,368 | 774 | measures the price pools and derives the deploy config (read-only RPC) |
| `tools/deploy-config/rpc.py` | 6,920 | 154 | read-only JSON-RPC client (method allowlist) |
| `tools/mine-hook-salt` | 5,609 | 114 | wrapper around `script/MineHookSalt.s.sol` (placed in IA-3, §1) |
| `tools/portal9-deploy` | 18,329 | 308 | driver: predictions file, bundles, Etherscan inputs (`etherscan --verify`) |
| `tools/portal9-rehearsal` | 24,390 | 453 | §10 step 0: the anvil-fork rehearsal driver (unlocked stand-ins, no keys) |
| `docs/portal9/deploy/portal9-safe-bundle-*.anvil.{json,md}` | 76,741 | — | 22 files: the rehearsal's Safe bundles (configure, baskets, canary ×7, canary-fund, claims) and their sidecars |
| `docs/portal9/deploy/portal9-rehearsal-log.anvil.txt` | 358,680 | — | the rehearsal's run log (evidence, read-only) |

The scripts never hold a key: stage A/B and the bundles are generated, and the Safe signs. The audit checks that each
script does exactly what §10 says, that the checker would catch a wrong address or value, and that the committed P7
config matches §0.10 / §10 step 4.

## 5. Cross-cutting items (IA-3)

- **v4 unlock paths.** `unlockCallback` (PoolManager-only) is implemented by `ArgusV6Escrow`, `ArgusV6FeeRouter`, `ArgusV6IdentityClaims`, `ArgusV6LaneExecutor`, `ArgusV6Portal`, `ArgusV6Zap`.
  The hook's `beforeInitialize` / `beforeSwap` / `afterSwap` run inside other contracts' unlocks (the Portal's launch,
  the executor's cranks, the Zap, any router). Check each callback's caller check, the nested-unlock payout paths
  (§9.2 "nested-unlock payouts"), and that no settle/take is left open or double-counted.
- **Reentrancy.** `ReentrancyGuardTransient` (`nonReentrant`) guards: `ArgusV6Basket`: `mint`, `redeem`; `ArgusV6Escrow`: `claimCreator`, `claimCreatorLeg`, `claimDividends`, `claimDividendsFor`, `drawBudget`, `emergencySweepIdentity`, `payIdentity`, `pushTreasury`, `refundBudget`; `ArgusV6FeeRouter`: `distribute`, `redeem`, `sweepNativeDust`, `withdraw`; `ArgusV6IdentityClaims`: `claim`, `emergencySweep`, `emergencySweepIdentity`, `migrateTokens`, `reassign`; `ArgusV6LaneExecutor`: `crank`, `crankBuy`, `crankLiquidity`, `retryLock`; `ArgusV6Portal`: `launch`, `launchWithPermit`; `ArgusV6TakeoverDesk`: `applyForTakeover`, `approve`, `cancelAll`, `expire`, `reject`, `rejectAll`, `withdrawRefund`, `withdrawRefundToken`, `withdrawRouterFees`; `ArgusV6Zap`: `buy`, `sell`.
  Not guarded (by design or by caller check): the hook, the token, the locker, LineControl, the registry's setters.
  IA-3 checks cross-contract reentry (a hostile quote token, a hostile pool, a payee contract, a basket constituent)
  across these boundaries, including the transient-storage guard's scope inside one transaction.
- **Crank economics** (§6.14, R-EX-0…5, I-12, I-18; §15 buyback pacing, pump-and-hold): the bucket, `MAX_STEP`,
  `MIN_FILL_BPS`, `minCrankRaw`, the anchor, and the executor's reads of the escrow and the Portal.
- **Deployer one-shot wiring** (not a §7 power; §10): `ArgusV6Portal.wire`, `ArgusV6CreatorRegistry.wire`,
  `ArgusV6IdentityClaims.wire`, `ArgusV6TakeoverDesk.wire`, `ArgusV6LaneExecutor.setPortal`, and `setPortal` on the three
  CREATE2 factories (`ArgusV6FactoryBase`). Check that each is callable once, only by the recorded deployer, and that the
  Portal's cross-check (R-POR-11) refuses a mis-wired line.

## 6. The §7 admin powers, mapped to functions (IA-3)

Spec §7 is the complete list. Every Safe-only function in `src/` should appear here; IA-3 confirms that the code
grants no power §7 does not list and that each row's "reaches existing launches?" column is true of the code.

| §7 power | Contract | Function(s) | Holder | Reviewed (Y/N) | Finding IDs |
|---|---|---|---|---|---|
| Pause new launches | LineControl | `pause()` | Safe or pauser | | |
| Unpause | LineControl | `unpause()` | Safe | | |
| Set `treasuryBps` (0–7,000) | LineControl | `setTreasuryBps` | Safe | | |
| Admit/size a quote, set its price pools (1–3), set `minCrankRaw`, revoke | QuoteRegistry | `admitQuote`, `setPricePools`, `setMinCrankRaw`, `setRevoked` | Safe | | |
| Approve a price venue (factory + kind) or register a new pool reader | QuoteRegistry | `setPriceVenue`, `setPriceReader` | Safe | | |
| Set the price-read gas cap (120,000–500,000) | QuoteRegistry | `setPriceReadGasCap` | Safe | | |
| Recover a closed epoch's leg address | CreatorRegistry (→ Escrow) | `recoverClosedLeg` (→ `ArgusV6Escrow.recoverClosedLeg`) | Safe | | |
| Approve a DEX factory (+ venue kind) for `markPool` | LineControl | `addDexFactory` | Safe | | |
| Set the launch fee (0–50 USDC) | LineControl | `setLaunchFee` | Safe | | |
| Set the pauser key | LineControl | `setPauser` | Safe | | |
| Set the Zap's whitelisted pools | Zap | `setPoolWhitelisted` | Safe | | |
| Wire the BasketFactory into the QuoteRegistry | QuoteRegistry | `setBasketFactory` | Safe, one-shot | | |
| Wire the BasketFactory into the FeeRouter | FeeRouter | `setBasketFactory` | Safe, one-shot | | |
| Set router wallets and ratio | FeeRouter | `setWallets`, `setBuybackBps` | Safe | | |
| Recover one payout wallet (`recoverLeg`) | CreatorRegistry (→ Escrow) | `recoverLeg` (→ `ArgusV6Escrow.settleCreator`) | Safe | | |
| Approve a creator's own payout-change request | CreatorRegistry | `approvePayoutRequest` (request: `requestPayoutChange` / `cancelPayoutRequest`, the leg's wallet) | Safe | | |
| Approve / reject a CTO | TakeoverDesk (→ CreatorRegistry) | `approve`, `reject`, `rejectAll` (→ `ArgusV6CreatorRegistry.ctoApply`) | Safe | | |
| Set CTO parameters | TakeoverDesk | `setHoldBps`, `setBurnBps`, `setFee`, `setLapse`, `setMinAge`, `setInactivityWindow` | Safe | | |
| Change the identity signer set or threshold, or pause signing | IdentityClaims | `setSignerSet`, `setPaused` | Safe | | |
| Add a provider | IdentityClaims | `addProvider` | Safe | | |
| Reassign an identity launch (never claimed) | IdentityClaims (→ CreatorRegistry, Escrow) | `reassign` (→ `reassignIdentity`, `settleIdentityChange`) | Safe | | |
| Migrate an identity (platform, app, id) | IdentityClaims (→ CreatorRegistry, Escrow) | `migrateIdentity`, `migrateTokens` (→ `ArgusV6CreatorRegistry.migrateIdentity`) | Safe | | |
| Emergency-sweep identity fees | IdentityClaims (→ Escrow) | `emergencySweep`, `emergencySweepIdentity` (→ `ArgusV6Escrow.emergencySweepIdentity`) | Safe | | |
| Lock vault powers | Lock vault (Redbullish) | none in `src/` (placeholder `IArgusLockVault`; R-LV-1, later review) | TBD | | |
| Create a basket and admit it as a quote | BasketFactory, QuoteRegistry | `ArgusV6BasketFactory.create` (→ `ArgusV6QuoteRegistry.admitBasket`) | Safe | | |

Safe-only functions found in `src/` (by modifier `onlySafe` or an explicit check): **39**; not in the table
above: **0**.

## 7. Function tables

Every external or public function of every deployable or abstract contract in `src/`, from the compiled ABI
(`out/<file>/<contract>.json`), so inherited functions are listed too (OpenZeppelin `ERC20`, `EIP712`, `Nonces`,
`ArgusV6SafeOwned.safe()`, `ArgusV6FactoryBase`). Public state variables appear as their getters.

- **Access** is who can call it successfully: from the modifier (`onlySafe`, `onlyPortal`, `nonReentrant` is not an
  access rule) or the `msg.sender` check at the top of the body, read by script and checked by hand for every
  state-changing function. "anyone" means no caller check; the function may still pay only a fixed party.
- **Kind**: `view` (view or pure) or `state-changing`.
- **R-IDs**: the R-IDs cited in the function's NatSpec; *(in body)* marks ones cited only in comments inside the body.
  "—" means the function cites none; the contract's full R-ID set (from `REQUIREMENTS.md`, contract column) is listed
  above each table, and the audit maps the function to it.
- **Reviewed / Finding IDs / PoC test**: filled by the owning pass.

### 7.1 IA-1

#### `ArgusV6Locker` (`src/ArgusV6Locker.sol`, contract)

R-IDs naming this contract in `REQUIREMENTS.md`: R-LCK-1, R-LCK-2, R-EX-4.

| Function | Access | Kind | R-IDs | Reviewed (Y/N) | Finding IDs | PoC test |
|---|---|---|---|---|---|---|
| `bindPosition(uint256,int24,int24)` | Portal (in the launch tx) | state-changing | R-LCK-2 | | | |
| `increaseLiquidity(uint128)` | the LaneExecutor | state-changing | R-EX-4, R-LCK-1 | | | |
| `currency0()` *(getter)* | anyone | view | — | | | |
| `currency1()` *(getter)* | anyone | view | — | | | |
| `hook()` *(getter)* | anyone | view | — | | | |
| `laneExecutor()` *(getter)* | anyone | view | — | | | |
| `portal()` *(getter)* | anyone | view | — | | | |
| `positionId()` *(getter)* | anyone | view | — | | | |
| `positionManager()` *(getter)* | anyone | view | — | | | |
| `sqrtPriceLowerX96()` *(getter)* | anyone | view | R-LCK-2 | | | |
| `sqrtPriceUpperX96()` *(getter)* | anyone | view | — | | | |
| `tickLower()` *(getter)* | anyone | view | — | | | |
| `tickUpper()` *(getter)* | anyone | view | — | | | |

#### `ArgusV6Portal` (`src/ArgusV6Portal.sol`, contract)

R-IDs naming this contract in `REQUIREMENTS.md`: R-POR-1, R-POR-2, R-POR-3, R-POR-4, R-POR-5, R-POR-6, R-POR-7, R-POR-8, R-POR-9, R-POR-10, R-POR-11, R-POR-12, R-POR-13, R-HOOK-2b, R-MCAP-1, R-MCAP-2, R-MCAP-6.

| Function | Access | Kind | R-IDs | Reviewed (Y/N) | Finding IDs | PoC test |
|---|---|---|---|---|---|---|
| `launch((string,string,bytes32,bytes32,bytes32,uint16,uint16,uint16[5],address,(uint8,address,(address,uint16)[],bytes32,uint256),address[],uint256,address,uint256,uint256,bytes32,uint256,uint256))` | anyone (the caller is the creator and pays the seed) | state-changing | R-LC-5 *(in body)* | | | |
| `launchWithPermit((string,string,bytes32,bytes32,bytes32,uint16,uint16,uint16[5],address,(uint8,address,(address,uint16)[],bytes32,uint256),address[],uint256,address,uint256,uint256,bytes32,uint256,uint256),(address,uint256,bytes))` | anyone carrying the payer's EIP-3009 / Permit2 authorisation | state-changing | R-POR-12, R-POR-13 *(in body)* | | | |
| `unlockCallback(bytes)` | PoolManager (inside an unlock) | state-changing | — | | | |
| `wire((address,address,address,address,address,address,address,address,address,address))` | deployer, one-shot | state-changing | R-POR-11 | | | |
| `BOND_MCAP_USD()` *(getter)* | anyone | view | — | | | |
| `DEAD()` *(getter)* | anyone | view | — | | | |
| `MAX_BUNDLE()` *(getter)* | anyone | view | R-POR-5 | | | |
| `PERMIT2()` *(getter)* | anyone | view | — | | | |
| `PORTAL_VERSION()` *(getter)* | anyone | view | R-MCAP-1, R-POR-4, R-POR-5, R-POR-6 | | | |
| `SEED_USD_CENTS()` *(getter)* | anyone | view | R-POR-6 | | | |
| `START_MCAP_USD()` *(getter)* | anyone | view | R-MCAP-1 | | | |
| `TICK_SPACING()` *(getter)* | anyone | view | — | | | |
| `USDC()` *(getter)* | anyone | view | — | | | |
| `deployer()` *(getter)* | anyone | view | — | | | |
| `feeBounds()` | anyone | view | — | | | |
| `feeRouter()` *(getter)* | anyone | view | — | | | |
| `hookInitCodeHash(address,bytes32,address,uint16,uint16)` | anyone | view | — | | | |
| `isLaunchPart(address)` *(getter)* | anyone | view | — | | | |
| `isPortal9Launch(address)` | anyone | view | — | | | |
| `isReserved(address,address)` | anyone | view | — | | | |
| `launchCount()` | anyone | view | — | | | |
| `launches(address)` | anyone | view | — | | | |
| `lineControl()` *(getter)* | anyone | view | — | | | |
| `poolManager()` *(getter)* | anyone | view | — | | | |
| `positionManager()` *(getter)* | anyone | view | — | | | |
| `predictEscrow(address,bytes32)` | anyone | view | — | | | |
| `predictToken(address,bytes32,string,string)` | anyone | view | — | | | |
| `previewTerms(address,uint16,uint16,uint16[5])` | anyone | view | — | | | |
| `quoteRegistry()` *(getter)* | anyone | view | — | | | |
| `tokenAt(uint256)` | anyone | view | — | | | |
| `universalRouter()` *(getter)* | anyone | view | — | | | |
| `wired()` *(getter)* | anyone | view | — | | | |

#### `ArgusV6QuoteRegistry` (`src/ArgusV6QuoteRegistry.sol`, contract)

R-IDs naming this contract in `REQUIREMENTS.md`: R-QR-1, R-QR-2, R-QR-3, R-QR-4, R-QR-5, R-QR-6, R-QR-7, R-MCAP-5, R-MCAP-7, R-BSK-3.

| Function | Access | Kind | R-IDs | Reviewed (Y/N) | Finding IDs | PoC test |
|---|---|---|---|---|---|---|
| `admitBasket(address)` | BasketFactory (in `create`) | state-changing | R-BSK-2, R-QR-1 | | | |
| `admitQuote(address,uint8,bool,uint256,uint8)` | Safe | state-changing | R-QR-1, R-QR-2, R-QR-6; R-BSK-2 *(in body)* | | | |
| `bondPriceUsd(address,uint256)` | anyone (writes the shared bond price when stale, R-QR-7) | state-changing | R-QR-7 | | | |
| `refreshBondPrice(address)` | anyone (writes the shared bond price when stale, R-QR-7) | state-changing | — | | | |
| `setBasketFactory(address)` | Safe | state-changing | — | | | |
| `setMinCrankRaw(address,uint256)` | Safe | state-changing | — | | | |
| `setPricePools(address,(address,address,(address,address,uint24,int24,address),uint32,uint128)[],uint16)` | Safe | state-changing | R-QR-4, R-QR-7; R-QR-3 *(in body)* | | | |
| `setPriceReadGasCap(uint256)` | Safe | state-changing | R-QR-3 | | | |
| `setPriceReader(bytes32,address)` | Safe | state-changing | R-QR-3, R-QR-4 | | | |
| `setPriceVenue(address,bytes32,bool)` | Safe | state-changing | R-QR-3 | | | |
| `setRevoked(address,bool)` | Safe | state-changing | R-QR-2 | | | |
| `DEFAULT_PRICE_READ_GAS_CAP()` *(getter)* | anyone | view | R-QR-3 | | | |
| `FLAG_FEE_ON_TRANSFER()` *(getter)* | anyone | view | — | | | |
| `FLAG_REBASING()` *(getter)* | anyone | view | R-QR-6 | | | |
| `MAX_PRICE_READ_GAS_CAP()` *(getter)* | anyone | view | — | | | |
| `MIN_PRICE_READ_GAS_CAP()` *(getter)* | anyone | view | R-QR-3 | | | |
| `PRICE_READ_GAS_OVERHEAD()` *(getter)* | anyone | view | R-QR-3 | | | |
| `admitted(address)` | anyone | view | R-QR-1 | | | |
| `basketCompositionHash(address)` *(getter)* | anyone | view | R-POR-4 | | | |
| `basketFactory()` *(getter)* | anyone | view | — | | | |
| `basketParts(address)` | anyone | view | — | | | |
| `bondPrice(address)` | anyone | view | — | | | |
| `decimals(address)` | anyone | view | — | | | |
| `feeOnTransferException()` *(getter)* | anyone | view | R-QR-6 | | | |
| `flags(address)` | anyone | view | — | | | |
| `isCurrentPriceOnly(bytes32)` | anyone | view | — | | | |
| `isPriceReader(address)` *(getter)* | anyone | view | R-POR-8 | | | |
| `isQuoteSymbol(bytes32)` *(getter)* | anyone | view | — | | | |
| `isUsd(address)` | anyone | view | — | | | |
| `kind(address)` | anyone | view | — | | | |
| `minCrankRaw(address)` | anyone | view | — | | | |
| `pricePools(address)` | anyone | view | — | | | |
| `priceReadGasCap()` *(getter)* | anyone | view | R-QR-3 | | | |
| `priceReader(bytes32)` | anyone | view | — | | | |
| `priceSourceHash(address)` | anyone | view | R-POR-4 | | | |
| `priceUsd(address)` | anyone | view | R-QR-3 | | | |
| `priceVenues(address)` | anyone | view | — | | | |
| `revoked(address)` | anyone | view | — | | | |
| `safe()` *(inherited)* | anyone | view | — | | | |
| `symbolHash(address)` | anyone | view | — | | | |

#### `ArgusV6TaxHook` (`src/ArgusV6TaxHook.sol`, contract)

R-IDs naming this contract in `REQUIREMENTS.md`: R-POR-7, R-HOOK-1, R-HOOK-2, R-HOOK-2b, R-HOOK-3, R-HOOK-4, R-HOOK-5, R-HOOK-6, R-HOOK-7, R-HOOK-8, R-HOOK-9, R-HOOK-10, R-HOOK-11, R-HOOK-12, R-MCAP-3, R-MCAP-4, R-MCAP-6, R-MCAP-7.

| Function | Access | Kind | R-IDs | Reviewed (Y/N) | Finding IDs | PoC test |
|---|---|---|---|---|---|---|
| `afterSwap(address,(address,address,uint24,int24,address),(bool,int256,uint160),int256,bytes)` | PoolManager (inside an unlock) | state-changing | R-HOOK-11, R-HOOK-3, R-HOOK-6, R-HOOK-7, R-HOOK-8 | | | |
| `beforeInitialize(address,(address,address,uint24,int24,address),uint160)` | PoolManager (inside an unlock) | state-changing | — | | | |
| `beforeSwap(address,(address,address,uint24,int24,address),(bool,int256,uint160),bytes)` | PoolManager (inside an unlock) | state-changing | R-HOOK-1, R-HOOK-2, R-HOOK-4, R-HOOK-5, R-HOOK-8 | | | |
| `bindBond(int24)` | Portal (in the launch tx) | state-changing | — | | | |
| `bindSnipeList(address[])` | Portal (in the launch tx) | state-changing | — | | | |
| `refreshBond()` | anyone | state-changing | R-MCAP-7 | | | |
| `BOND_NEAR_TICKS()` *(getter)* | anyone | view | R-MCAP-7 | | | |
| `BOND_READ_GAS()` *(getter)* | anyone | view | R-QR-3 | | | |
| `BOND_REFRESH_FAR_BLOCKS()` *(getter)* | anyone | view | — | | | |
| `BOND_REFRESH_NEAR_BLOCKS()` *(getter)* | anyone | view | R-MCAP-7 | | | |
| `HOOK_FLAGS()` *(getter)* | anyone | view | R-HOOK-1, R-HOOK-12 | | | |
| `OPENING()` *(getter)* | anyone | view | — | | | |
| `SEED()` *(getter)* | anyone | view | R-POR-7 | | | |
| `TICK_SPACING()` *(getter)* | anyone | view | — | | | |
| `beforeAddLiquidity(address,(address,address,uint24,int24,address),(int24,int24,int256,bytes32),bytes)` | anyone | view | R-HOOK-12 | | | |
| `bondTickForPrice(uint256)` | anyone | view | R-MCAP-7 | | | |
| `bondTickLive()` | anyone | view | R-MCAP-7 | | | |
| `bonded()` | anyone | view | — | | | |
| `buyTaxBps()` *(getter)* | anyone | view | — | | | |
| `checkpoint()` | anyone | view | R-HOOK-8 | | | |
| `currentSurchargeBps(address,bool)` | anyone | view | — | | | |
| `dividendShareBps()` *(getter)* | anyone | view | R-HOOK-6 | | | |
| `effectiveRefTick()` | anyone | view | — | | | |
| `escrow()` *(getter)* | anyone | view | — | | | |
| `laneExecutor()` *(getter)* | anyone | view | — | | | |
| `launchedAt()` *(getter)* | anyone | view | — | | | |
| `locker()` *(getter)* | anyone | view | — | | | |
| `poolId()` *(getter)* | anyone | view | — | | | |
| `poolManager()` *(getter)* | anyone | view | R-FAC-2 | | | |
| `portal()` *(getter)* | anyone | view | — | | | |
| `positionManager()` *(getter)* | anyone | view | — | | | |
| `quote()` *(getter)* | anyone | view | — | | | |
| `quoteIsToken0()` *(getter)* | anyone | view | — | | | |
| `quoteRegistry()` *(getter)* | anyone | view | — | | | |
| `router()` *(getter)* | anyone | view | — | | | |
| `sellTaxBps()` *(getter)* | anyone | view | — | | | |
| `snipeListBound()` *(getter)* | anyone | view | — | | | |
| `snipeListed(address)` *(getter)* | anyone | view | R-HOOK-4 | | | |
| `token()` *(getter)* | anyone | view | — | | | |
| `totalFeeBps()` | anyone | view | — | | | |

#### `ArgusV6Token` (`src/ArgusV6Token.sol`, contract)

R-IDs naming this contract in `REQUIREMENTS.md`: R-HOOK-6, R-TOK-1, R-TOK-2, R-TOK-3, R-TOK-4, R-TOK-5, R-TOK-6.

| Function | Access | Kind | R-IDs | Reviewed (Y/N) | Finding IDs | PoC test |
|---|---|---|---|---|---|---|
| `accrueQuoteReward(uint256)` | the launch's hook | state-changing | R-HOOK-6, R-TOK-3 | | | |
| `approve(address,uint256)` *(inherited)* | any holder (OpenZeppelin ERC20, inherited) | state-changing | — | | | |
| `bindHook(address,address,address,address,address)` | Portal (launch tx only) | state-changing | R-TOK-6 | | | |
| `consumeClaim(address)` | the launch's escrow | state-changing | — | | | |
| `exclude(address)` | Portal (launch tx only) | state-changing | R-TOK-4, R-TOK-6 | | | |
| `markPool(address)` | anyone (only a contract whose `factory()` is a LineControl-approved DEX factory is excluded) | state-changing | R-TOK-5 | | | |
| `transfer(address,uint256)` *(inherited)* | any holder (OpenZeppelin ERC20, inherited) | state-changing | — | | | |
| `transferFrom(address,address,uint256)` *(inherited)* | an approved spender (OpenZeppelin ERC20, inherited) | state-changing | — | | | |
| `DEAD()` *(getter)* | anyone | view | — | | | |
| `FACTORY_CALL_GAS()` *(getter)* | anyone | view | R-TOK-5 | | | |
| `TOTAL_SUPPLY()` *(getter)* | anyone | view | R-TOK-1 | | | |
| `allowance(address,address)` *(inherited)* | anyone | view | — | | | |
| `balanceOf(address)` *(inherited)* | anyone | view | — | | | |
| `carryScaled()` | anyone | view | — | | | |
| `decimals()` *(inherited)* | anyone | view | — | | | |
| `eligibleSupply()` *(getter)* | anyone | view | — | | | |
| `escrow()` *(getter)* | anyone | view | — | | | |
| `hook()` *(getter)* | anyone | view | — | | | |
| `isExcluded(address)` *(getter)* | anyone | view | — | | | |
| `ledgerTotals()` | anyone | view | — | | | |
| `lineControl()` *(getter)* | anyone | view | — | | | |
| `locker()` *(getter)* | anyone | view | — | | | |
| `name()` *(inherited)* | anyone | view | — | | | |
| `pendingOf(address)` | anyone | view | — | | | |
| `poolForfeitRaw()` *(getter)* | anyone | view | R-TOK-5 | | | |
| `portal()` *(getter)* | anyone | view | — | | | |
| `rawLiability()` | anyone | view | — | | | |
| `symbol()` *(inherited)* | anyone | view | — | | | |
| `totalAccruedRaw()` | anyone | view | R-ESC-9 | | | |
| `totalReclassifiedRaw()` | anyone | view | R-ESC-1 | | | |
| `totalSupply()` *(inherited)* | anyone | view | — | | | |
| `vault()` *(getter)* | anyone | view | — | | | |

#### `ArgusV6HookFactory` (`src/factories/ArgusV6HookFactory.sol`, contract)

R-IDs naming this contract in `REQUIREMENTS.md`: R-POR-11.

| Function | Access | Kind | R-IDs | Reviewed (Y/N) | Finding IDs | PoC test |
|---|---|---|---|---|---|---|
| `deployHook(bytes32,(address,address,address,address,address,address,address,address,address,uint16,uint16))` | Portal | state-changing | — | | | |
| `setPortal(address)` *(inherited)* | deployer, one-shot (inherited from ArgusV6FactoryBase) | state-changing | — | | | |
| `deployer()` *(inherited)* | anyone | view | — | | | |
| `hookInitCodeHash((address,address,address,address,address,address,address,address,address,uint16,uint16))` | anyone | view | — | | | |
| `portal()` *(inherited)* | anyone | view | — | | | |
| `predictHook(bytes32,(address,address,address,address,address,address,address,address,address,uint16,uint16))` | anyone | view | — | | | |

#### `ArgusV6PartsFactory` (`src/factories/ArgusV6PartsFactory.sol`, contract)

R-IDs naming this contract in `REQUIREMENTS.md`: R-POR-11.

| Function | Access | Kind | R-IDs | Reviewed (Y/N) | Finding IDs | PoC test |
|---|---|---|---|---|---|---|
| `deployEscrow(address,bytes32)` | Portal | state-changing | — | | | |
| `deployLocker(address,bytes32)` | Portal | state-changing | — | | | |
| `setPortal(address)` *(inherited)* | deployer, one-shot (inherited from ArgusV6FactoryBase) | state-changing | — | | | |
| `deployer()` *(inherited)* | anyone | view | — | | | |
| `escrowInitCodeHash()` | anyone | view | — | | | |
| `laneExecutor()` *(getter)* | anyone | view | — | | | |
| `lockerInitCodeHash()` | anyone | view | — | | | |
| `poolManager()` *(getter)* | anyone | view | — | | | |
| `portal()` *(inherited)* | anyone | view | — | | | |
| `positionManager()` *(getter)* | anyone | view | — | | | |
| `predictEscrow(address,bytes32)` | anyone | view | — | | | |
| `predictLocker(address,bytes32)` | anyone | view | — | | | |

#### `ArgusV6TokenFactory` (`src/factories/ArgusV6TokenFactory.sol`, contract)

R-IDs naming this contract in `REQUIREMENTS.md`: R-POR-11.

| Function | Access | Kind | R-IDs | Reviewed (Y/N) | Finding IDs | PoC test |
|---|---|---|---|---|---|---|
| `deployToken(address,bytes32,string,string)` | Portal | state-changing | — | | | |
| `setPortal(address)` *(inherited)* | deployer, one-shot (inherited from ArgusV6FactoryBase) | state-changing | — | | | |
| `deployer()` *(inherited)* | anyone | view | — | | | |
| `portal()` *(inherited)* | anyone | view | — | | | |
| `predictToken(address,bytes32,string,string)` | anyone | view | — | | | |
| `tokenInitCodeHash(string,string)` | anyone | view | — | | | |

#### `ArgusV6LaunchMath` (`src/libraries/ArgusV6LaunchMath.sol`, library)

R-IDs naming this contract in `REQUIREMENTS.md`: none by name (see the contracts that use it).

| Function | Access | Kind | R-IDs | Reviewed (Y/N) | Finding IDs | PoC test |
|---|---|---|---|---|---|---|
| `anchorTicks(uint256,uint256,uint256,uint8,bool)` | anyone | view | R-MCAP-2 | | | |
| `launchDigest((string,string,bytes32,bytes32,bytes32,uint16,uint16,uint16[5],address,(PayoutMode,address,(address,uint16)[],bytes32,uint256),address[],uint256,address,uint256,uint256,bytes32,uint256,uint256),address,address,uint256,uint256)` | anyone | view | R-POR-13 | | | |
| `seedRange(bool,int24)` | anyone | view | — | | | |

#### `ArgusV6AeroLiteTwapReader` (`src/readers/ArgusV6AeroLiteTwapReader.sol`, contract)

R-IDs naming this contract in `REQUIREMENTS.md`: R-QR-3, R-QR-4.

| Function | Access | Kind | R-IDs | Reviewed (Y/N) | Finding IDs | PoC test |
|---|---|---|---|---|---|---|
| `confirm(address,(address,address,(address,address,uint24,int24,address),uint32,uint128))` *(inherited)* | anyone | view | — | | | |
| `currentPriceOnly()` *(inherited)* | anyone | view | — | | | |
| `read((address,bytes32,bool,uint8,uint8,uint32,uint128))` *(inherited)* | anyone | view | — | | | |
| `venueKind()` | anyone | view | — | | | |

#### `ArgusV6TwapReaderBase` (`src/readers/ArgusV6TwapReaderBase.sol`, abstract contract)

R-IDs naming this contract in `REQUIREMENTS.md`: R-QR-3, R-QR-4.

| Function | Access | Kind | R-IDs | Reviewed (Y/N) | Finding IDs | PoC test |
|---|---|---|---|---|---|---|
| `confirm(address,(address,address,(address,address,uint24,int24,address),uint32,uint128))` | anyone | view | — | | | |
| `currentPriceOnly()` | anyone | view | R-QR-3 | | | |
| `read((address,bytes32,bool,uint8,uint8,uint32,uint128))` | anyone | view | — | | | |
| `venueKind()` *(inherited)* | anyone | view | — | | | |

#### `ArgusV6UniV3TwapReader` (`src/readers/ArgusV6UniV3TwapReader.sol`, contract)

R-IDs naming this contract in `REQUIREMENTS.md`: R-QR-3, R-QR-4.

| Function | Access | Kind | R-IDs | Reviewed (Y/N) | Finding IDs | PoC test |
|---|---|---|---|---|---|---|
| `confirm(address,(address,address,(address,address,uint24,int24,address),uint32,uint128))` *(inherited)* | anyone | view | — | | | |
| `currentPriceOnly()` *(inherited)* | anyone | view | — | | | |
| `read((address,bytes32,bool,uint8,uint8,uint32,uint128))` *(inherited)* | anyone | view | — | | | |
| `venueKind()` | anyone | view | — | | | |

#### `ArgusV6UniV4SpotReader` (`src/readers/ArgusV6UniV4SpotReader.sol`, contract)

R-IDs naming this contract in `REQUIREMENTS.md`: R-QR-3, R-QR-4.

| Function | Access | Kind | R-IDs | Reviewed (Y/N) | Finding IDs | PoC test |
|---|---|---|---|---|---|---|
| `confirm(address,(address,address,(address,address,uint24,int24,address),uint32,uint128))` | anyone | view | — | | | |
| `currentPriceOnly()` | anyone | view | — | | | |
| `read((address,bytes32,bool,uint8,uint8,uint32,uint128))` | anyone | view | — | | | |
| `venueKind()` | anyone | view | — | | | |

### 7.2 IA-2

#### `ArgusV6Basket` (`src/ArgusV6Basket.sol`, contract)

R-IDs naming this contract in `REQUIREMENTS.md`: R-BSK-1, R-BSK-4, R-BSK-7.

| Function | Access | Kind | R-IDs | Reviewed (Y/N) | Finding IDs | PoC test |
|---|---|---|---|---|---|---|
| `approve(address,uint256)` *(inherited)* | any holder (OpenZeppelin ERC20, inherited) | state-changing | — | | | |
| `mint(uint256,address)` | anyone (the caller pays the constituents; mints to `to`) | state-changing | R-BSK-1 | | | |
| `redeem(uint256,address)` | any holder (burns the caller's; pays `to`) | state-changing | — | | | |
| `transfer(address,uint256)` *(inherited)* | any holder (OpenZeppelin ERC20, inherited) | state-changing | — | | | |
| `transferFrom(address,address,uint256)` *(inherited)* | an approved spender (OpenZeppelin ERC20, inherited) | state-changing | — | | | |
| `MAX_SLOTS()` *(getter)* | anyone | view | — | | | |
| `allowance(address,address)` *(inherited)* | anyone | view | — | | | |
| `amountsFor(uint256,bool)` | anyone | view | — | | | |
| `balanceOf(address)` *(inherited)* | anyone | view | — | | | |
| `compositionHash()` *(getter)* | anyone | view | — | | | |
| `constituentCount()` *(getter)* | anyone | view | — | | | |
| `constituents()` | anyone | view | — | | | |
| `decimals()` *(inherited)* | anyone | view | — | | | |
| `factory()` *(getter)* | anyone | view | — | | | |
| `name()` *(inherited)* | anyone | view | — | | | |
| `symbol()` *(inherited)* | anyone | view | — | | | |
| `totalSupply()` *(inherited)* | anyone | view | — | | | |
| `unitAmounts()` | anyone | view | — | | | |

#### `ArgusV6CreatorRegistry` (`src/ArgusV6CreatorRegistry.sol`, contract)

R-IDs naming this contract in `REQUIREMENTS.md`: R-CR-1, R-CR-1b, R-CR-2, R-CR-3, R-CR-3b, R-CR-4, R-CR-5, R-CR-6, R-CR-7, R-CTO-6b.

| Function | Access | Kind | R-IDs | Reviewed (Y/N) | Finding IDs | PoC test |
|---|---|---|---|---|---|---|
| `approvePayoutRequest(address,uint8)` | Safe | state-changing | — | | | |
| `bind(address,(uint8,address,(address,uint16)[],bytes32,uint256),address)` | Portal (in the launch tx) | state-changing | R-CR-1, R-CR-1b, R-ID-8 | | | |
| `cancelPayoutRequest(address,uint8)` | the leg's current payout wallet | state-changing | — | | | |
| `ctoApply(address,address)` | TakeoverDesk (in `approve`) | state-changing | R-CR-4 | | | |
| `heartbeat(address,uint8)` | a current payee of the launch | state-changing | — | | | |
| `heartbeatBySig(address,uint8,uint256,bytes)` | anyone carrying a payee's EIP-712 signature | state-changing | — | | | |
| `markActive(address)` | the launch's own escrow | state-changing | R-CR-7 | | | |
| `markIdentityActive(address,bytes32)` | IdentityClaims | state-changing | R-ESC-5 | | | |
| `migrateIdentity(address,bytes32,uint256)` | IdentityClaims (Safe `migrateIdentity`) | state-changing | R-CR-7, R-ID-8 | | | |
| `reassignIdentity(address,(uint8,address,(address,uint16)[],bytes32,uint256))` | IdentityClaims (Safe `reassign`) | state-changing | R-CR-1b, R-CR-5, R-ID-7 | | | |
| `recoverClosedLeg(address,uint256,uint8,address)` | Safe | state-changing | R-CR-3, R-ESC-5 | | | |
| `recoverLeg(address,uint8,address)` | Safe | state-changing | R-CR-3 | | | |
| `requestPayoutChange(address,uint8,address)` | the leg's current payout wallet | state-changing | R-CR-3b | | | |
| `wire(address,address,address)` | deployer, one-shot | state-changing | — | | | |
| `DOMAIN_SEPARATOR()` | anyone | view | — | | | |
| `HEARTBEAT_TYPEHASH()` *(getter)* | anyone | view | R-CR-7 | | | |
| `MAX_SPLIT_LEGS()` *(getter)* | anyone | view | — | | | |
| `MIN_SPLIT_LEGS()` *(getter)* | anyone | view | R-CR-1 | | | |
| `REQUEST_TTL()` *(getter)* | anyone | view | R-CR-3b | | | |
| `configOf(address)` | anyone | view | R-CR-6 | | | |
| `creatorOfRecord(address)` | anyone | view | — | | | |
| `deployer()` *(getter)* | anyone | view | R-POR-11 | | | |
| `eip712Domain()` *(inherited)* | anyone | view | — | | | |
| `escrowOf(address)` | anyone | view | — | | | |
| `identityClaims()` *(getter)* | anyone | view | — | | | |
| `identityKeyOf(address)` | anyone | view | R-ID-1 | | | |
| `lastActive(address)` | anyone | view | — | | | |
| `nonces(address)` *(inherited)* | anyone | view | — | | | |
| `payeesOf(address)` | anyone | view | — | | | |
| `pendingRequest(address,uint8)` | anyone | view | R-CR-3b | | | |
| `portal()` *(getter)* | anyone | view | R-POR-11 | | | |
| `safe()` *(inherited)* | anyone | view | — | | | |
| `takeoverDesk()` *(getter)* | anyone | view | — | | | |

#### `ArgusV6Escrow` (`src/ArgusV6Escrow.sol`, contract)

R-IDs naming this contract in `REQUIREMENTS.md`: R-ESC-1, R-ESC-2, R-ESC-3, R-ESC-4, R-ESC-5, R-ESC-6, R-ESC-7, R-ESC-8, R-ESC-9, R-CR-7, R-ID-9.

| Function | Access | Kind | R-IDs | Reviewed (Y/N) | Finding IDs | PoC test |
|---|---|---|---|---|---|---|
| `bind((address,address,address,address,address,address,uint16,uint16[5],uint256))` | Portal, once (in the launch tx) | state-changing | — | | | |
| `claimCreator()` | anyone (pays the WALLET payee of record, never the caller) | state-changing | R-CR-7, R-ESC-4 | | | |
| `claimCreator(uint256)` | anyone (pays the WALLET payee of record, never the caller) | state-changing | — | | | |
| `claimCreatorLeg(uint256,uint256)` | anyone (pays leg `i`'s payee; the caller is recorded only to decide activity: payee or creator of record) | state-changing | — | | | |
| `claimDividends()` | any holder (pays the caller) | state-changing | R-ESC-3, R-ESC-6 | | | |
| `claimDividendsFor(address)` | anyone (pays `holder`) | state-changing | — | | | |
| `drawBudget(uint256,uint8)` | the bound LaneExecutor | state-changing | R-ESC-7 | | | |
| `emergencySweepIdentity(bytes32,address)` | IdentityClaims (Safe power) | state-changing | R-ESC-5, R-ID-9 | | | |
| `payIdentity(bytes32,address,uint256)` | IdentityClaims | state-changing | R-ESC-2, R-ESC-4, R-ESC-5, R-ID-4, R-ID-9 | | | |
| `pushTreasury()` | anyone (pays the snapshotted treasury) | state-changing | R-ESC-9 | | | |
| `recoverClosedLeg(uint256,uint256,address)` | CreatorRegistry (Safe `recoverClosedLeg`) | state-changing | R-CR-3, R-ESC-5 | | | |
| `refundBudget(uint8,uint256)` | the bound LaneExecutor | state-changing | — | | | |
| `settleCreator()` | CreatorRegistry | state-changing | R-CR-4, R-CR-5, R-ESC-5 | | | |
| `settleIdentityChange(bool)` | CreatorRegistry | state-changing | — | | | |
| `unlockCallback(bytes)` | PoolManager (inside an unlock) | state-changing | R-ESC-2 | | | |
| `alloc()` | anyone | view | R-ESC-1 | | | |
| `claims6909()` | anyone | view | — | | | |
| `creatorAccrued()` | anyone | view | — | | | |
| `creatorDrawn()` *(getter)* | anyone | view | — | | | |
| `creatorRegistry()` *(getter)* | anyone | view | — | | | |
| `currentCarryIn()` *(getter)* | anyone | view | — | | | |
| `currentEpoch()` *(getter)* | anyone | view | — | | | |
| `currentEpochStart()` *(getter)* | anyone | view | — | | | |
| `dividendShareBps()` | anyone | view | R-HOOK-6 | | | |
| `dividendSpent()` | anyone | view | R-ESC-1 | | | |
| `dividendSurplusOwed()` | anyone | view | R-ESC-9, R-HOOK-6 | | | |
| `dividendSurplusPaid()` *(getter)* | anyone | view | R-ESC-9 | | | |
| `dividendsPaid()` *(getter)* | anyone | view | — | | | |
| `drawn(uint8)` *(getter)* | anyone | view | R-ESC-7 | | | |
| `epochInfo(uint256)` | anyone | view | — | | | |
| `identityCarry(bytes32)` *(getter)* | anyone | view | R-ESC-5 | | | |
| `identityCarryTotal()` *(getter)* | anyone | view | — | | | |
| `identityClaims()` *(getter)* | anyone | view | — | | | |
| `identityOwed(bytes32)` | anyone | view | R-ESC-4, R-ESC-5, R-ID-4 | | | |
| `laneAccrued(uint8)` | anyone | view | — | | | |
| `laneBudget(uint8)` | anyone | view | R-ESC-7 | | | |
| `laneExecutor()` *(getter)* | anyone | view | — | | | |
| `legDrawn(uint256,uint256)` *(getter)* | anyone | view | — | | | |
| `legOwed(uint256,uint256)` | anyone | view | R-ESC-4, R-ESC-5 | | | |
| `minCrankRaw()` *(getter)* | anyone | view | — | | | |
| `owedTreasury()` | anyone | view | — | | | |
| `poolForfeitOwed()` | anyone | view | R-ESC-3, R-TOK-5 | | | |
| `poolForfeitPaid()` *(getter)* | anyone | view | — | | | |
| `poolManager()` *(getter)* | anyone | view | — | | | |
| `portal()` *(getter)* | anyone | view | — | | | |
| `quote()` *(getter)* | anyone | view | — | | | |
| `quoteId()` | anyone | view | — | | | |
| `receipts()` | anyone | view | R-ESC-1 | | | |
| `remainder()` | anyone | view | — | | | |
| `router()` *(getter)* | anyone | view | — | | | |
| `sharesHash()` | anyone | view | — | | | |
| `token()` *(getter)* | anyone | view | — | | | |
| `treasuryBps()` *(getter)* | anyone | view | — | | | |
| `treasuryPaid()` *(getter)* | anyone | view | R-ESC-1 | | | |

#### `ArgusV6FeeRouter` (`src/ArgusV6FeeRouter.sol`, contract)

R-IDs naming this contract in `REQUIREMENTS.md`: R-FR-1, R-FR-2, R-FR-3, R-FR-4, R-BSK-6.

| Function | Access | Kind | R-IDs | Reviewed (Y/N) | Finding IDs | PoC test |
|---|---|---|---|---|---|---|
| `distribute(address)` | anyone (splits the router's unallocated balance) | state-changing | R-FR-1 *(in body)* | | | |
| `redeem(address)` | anyone (turns the router's own 6909 claims into tokens) | state-changing | R-FR-2 | | | |
| `setBasketFactory(address)` | Safe | state-changing | — | | | |
| `setBuybackBps(uint16)` | Safe | state-changing | — | | | |
| `setWallets(address,address)` | Safe | state-changing | R-FR-3 | | | |
| `sweepNativeDust()` | anyone (pays the two router wallets) | state-changing | R-FR-1 | | | |
| `unlockCallback(bytes)` | PoolManager (inside an unlock) | state-changing | — | | | |
| `withdraw(uint8,address)` | anyone (pays the leg's wallet) | state-changing | — | | | |
| `MAX_BUYBACK_BPS()` *(getter)* | anyone | view | R-FR-3 | | | |
| `NATIVE()` *(getter)* | anyone | view | R-FR-1 | | | |
| `NATIVE_DUST_GAS()` *(getter)* | anyone | view | — | | | |
| `NATIVE_DUST_UNIT()` *(getter)* | anyone | view | R-FR-1 | | | |
| `allocated(address)` *(getter)* | anyone | view | — | | | |
| `basketFactory()` *(getter)* | anyone | view | — | | | |
| `buybackBps()` *(getter)* | anyone | view | — | | | |
| `buybackWallet()` *(getter)* | anyone | view | — | | | |
| `pending(uint8,address)` | anyone | view | R-FR-4 | | | |
| `poolManager()` *(getter)* | anyone | view | — | | | |
| `safe()` *(inherited)* | anyone | view | — | | | |
| `teamWallet()` *(getter)* | anyone | view | — | | | |

#### `ArgusV6IdentityClaims` (`src/ArgusV6IdentityClaims.sol`, contract)

R-IDs naming this contract in `REQUIREMENTS.md`: R-ID-1, R-ID-2, R-ID-3, R-ID-4, R-ID-5, R-ID-6, R-ID-7, R-ID-8, R-ID-9, R-ID-10.

| Function | Access | Kind | R-IDs | Reviewed (Y/N) | Finding IDs | PoC test |
|---|---|---|---|---|---|---|
| `addProvider(bytes32)` | Safe | state-changing | R-ID-1 | | | |
| `claim((bytes32,uint256,address,address[],uint256,uint256),bytes[])` | anyone carrying `threshold` signer signatures (pays the signed recipient) | state-changing | R-ID-3, R-ID-4 | | | |
| `emergencySweep(address,address)` | Safe | state-changing | — | | | |
| `emergencySweepIdentity(address,bytes32,address)` | Safe | state-changing | R-ID-9 | | | |
| `migrateIdentity(bytes32,uint256,bytes32,uint256)` | Safe | state-changing | — | | | |
| `migrateTokens(bytes32,address[])` | Safe | state-changing | R-ID-8 | | | |
| `reassign(address,(uint8,address,(address,uint16)[],bytes32,uint256))` | Safe | state-changing | R-ID-7, R-ID-8, R-ID-9 | | | |
| `setPaused(bool)` | Safe | state-changing | R-ID-3 | | | |
| `setSignerSet(address[],uint8)` | Safe | state-changing | R-ID-1, R-ID-3 | | | |
| `unlockCallback(bytes)` | PoolManager (inside an unlock) | state-changing | R-ESC-2 | | | |
| `wire(address,address)` | deployer, one-shot | state-changing | — | | | |
| `CLAIM_TYPEHASH()` *(getter)* | anyone | view | R-ID-3 | | | |
| `DOMAIN_SEPARATOR()` | anyone | view | — | | | |
| `MAX_CARRIED_FROM()` *(getter)* | anyone | view | R-ID-8 | | | |
| `MAX_SIGNERS()` *(getter)* | anyone | view | — | | | |
| `MAX_TOKENS_PER_CLAIM()` *(getter)* | anyone | view | R-ID-4 | | | |
| `MIN_THRESHOLD()` *(getter)* | anyone | view | R-ID-3 | | | |
| `carriedFrom(bytes32)` | anyone | view | R-ID-8 | | | |
| `carryKeysOf(address)` | anyone | view | — | | | |
| `carryTokensOf(bytes32)` | anyone | view | — | | | |
| `claimDigest((bytes32,uint256,address,address[],uint256,uint256))` | anyone | view | R-ID-3 | | | |
| `claimedFrom(address)` *(getter)* | anyone | view | R-ID-4, R-ID-7 | | | |
| `deployer()` *(getter)* | anyone | view | — | | | |
| `eip712Domain()` *(inherited)* | anyone | view | — | | | |
| `identityKey(bytes32,uint256)` | anyone | view | R-ID-1 | | | |
| `isProvider(bytes32)` *(getter)* | anyone | view | R-ID-1 | | | |
| `isSigner(address)` *(getter)* | anyone | view | R-ID-3 | | | |
| `migratedTo(bytes32)` *(getter)* | anyone | view | R-ID-8 | | | |
| `nonceOf(bytes32)` *(getter)* | anyone | view | R-ID-3 | | | |
| `owedTo(bytes32,address)` | anyone | view | — | | | |
| `paused()` *(getter)* | anyone | view | R-ID-3 | | | |
| `poolManager()` *(getter)* | anyone | view | R-ESC-2 | | | |
| `portal()` *(getter)* | anyone | view | R-POR-11 | | | |
| `registry()` *(getter)* | anyone | view | — | | | |
| `safe()` *(inherited)* | anyone | view | — | | | |
| `signers()` | anyone | view | — | | | |
| `threshold()` *(getter)* | anyone | view | R-ID-3 | | | |

#### `ArgusV6TakeoverDesk` (`src/ArgusV6TakeoverDesk.sol`, contract)

R-IDs naming this contract in `REQUIREMENTS.md`: R-CTO-1, R-CTO-2, R-CTO-3, R-CTO-4, R-CTO-5, R-CTO-6, R-CTO-6b.

| Function | Access | Kind | R-IDs | Reviewed (Y/N) | Finding IDs | PoC test |
|---|---|---|---|---|---|---|
| `applyForTakeover(address,uint256,string)` | anyone (pays the deposit and fee) | state-changing | R-CTO-3 | | | |
| `approve(address,uint256)` | Safe | state-changing | R-CTO-4, R-CTO-5; R-CR-4 *(in body)* | | | |
| `cancelAll(address)` | CreatorRegistry | state-changing | — | | | |
| `expire(uint256)` | anyone (after the lapse) | state-changing | R-CTO-5 | | | |
| `reject(address,uint256)` | Safe | state-changing | — | | | |
| `rejectAll(address)` | Safe | state-changing | — | | | |
| `setBurnBps(uint16)` | Safe | state-changing | — | | | |
| `setFee(uint256)` | Safe | state-changing | — | | | |
| `setHoldBps(uint16)` | Safe | state-changing | R-CTO-2 | | | |
| `setInactivityWindow(uint64)` | Safe | state-changing | — | | | |
| `setLapse(uint64)` | Safe | state-changing | — | | | |
| `setMinAge(uint64)` | Safe | state-changing | — | | | |
| `wire(address)` | deployer, one-shot | state-changing | — | | | |
| `withdrawRefund()` | the refund's owner (pulls to the caller) | state-changing | — | | | |
| `withdrawRefundToken(address)` | the refund's owner (pulls the caller's balance in one asset) | state-changing | — | | | |
| `withdrawRouterFees()` | anyone (pays the FeeRouter) | state-changing | R-CTO-4 | | | |
| `LAPSE_OVER_MIN_AGE()` *(getter)* | anyone | view | — | | | |
| `MAX_FEE()` *(getter)* | anyone | view | — | | | |
| `MAX_HOLD_BPS()` *(getter)* | anyone | view | — | | | |
| `MAX_INACTIVITY_WINDOW()` *(getter)* | anyone | view | — | | | |
| `MAX_LAPSE()` *(getter)* | anyone | view | — | | | |
| `MAX_MIN_AGE()` *(getter)* | anyone | view | — | | | |
| `MAX_PENDING_PER_TOKEN()` *(getter)* | anyone | view | R-CR-3, R-CR-5, R-CTO-2, R-CTO-5 | | | |
| `MIN_HOLD_BPS()` *(getter)* | anyone | view | — | | | |
| `MIN_INACTIVITY_WINDOW()` *(getter)* | anyone | view | R-CTO-2, R-CTO-4 | | | |
| `applicationOf(uint256)` | anyone | view | — | | | |
| `deployer()` *(getter)* | anyone | view | R-POR-11 | | | |
| `isContested(address)` | anyone | view | R-CTO-3 | | | |
| `nextAppId()` *(getter)* | anyone | view | — | | | |
| `openCount(address)` | anyone | view | R-CTO-4 | | | |
| `params()` | anyone | view | R-CTO-2 | | | |
| `pendingOf(address)` | anyone | view | — | | | |
| `portal()` *(getter)* | anyone | view | — | | | |
| `refundAssetsOf(address)` | anyone | view | — | | | |
| `refundOf(address,address)` *(getter)* | anyone | view | R-CTO-5 | | | |
| `registry()` *(getter)* | anyone | view | R-POR-11 | | | |
| `router()` *(getter)* | anyone | view | — | | | |
| `routerFeesOwed()` *(getter)* | anyone | view | R-CTO-4 | | | |
| `safe()` *(inherited)* | anyone | view | — | | | |
| `usdc()` *(getter)* | anyone | view | — | | | |

#### `ArgusV6Zap` (`src/ArgusV6Zap.sol`, contract)

R-IDs naming this contract in `REQUIREMENTS.md`: R-BSK-5.

| Function | Access | Kind | R-IDs | Reviewed (Y/N) | Finding IDs | PoC test |
|---|---|---|---|---|---|---|
| `buy(((address,address,uint24,int24,address),address,uint256,uint256,(address,uint256,uint256)[],uint256,address,uint256))` | anyone | state-changing | — | | | |
| `sell(((address,address,uint24,int24,address),uint256,uint256,address,(address,uint256,uint256)[],uint256,address,uint256))` | anyone | state-changing | — | | | |
| `setPoolWhitelisted(address,bool)` | Safe | state-changing | — | | | |
| `uniswapV3SwapCallback(int256,int256,bytes)` | the pool being swapped (inside the Zap's own swap) | state-changing | — | | | |
| `unlockCallback(bytes)` | PoolManager (inside an unlock) | state-changing | — | | | |
| `USDC()` *(getter)* | anyone | view | R-BSK-5 | | | |
| `basketFactory()` *(getter)* | anyone | view | — | | | |
| `isWhitelisted(address)` *(getter)* | anyone | view | — | | | |
| `poolManager()` *(getter)* | anyone | view | — | | | |
| `safe()` *(inherited)* | anyone | view | — | | | |

#### `ArgusV6BasketFactory` (`src/factories/ArgusV6BasketFactory.sol`, contract)

R-IDs naming this contract in `REQUIREMENTS.md`: R-BSK-2.

| Function | Access | Kind | R-IDs | Reviewed (Y/N) | Finding IDs | PoC test |
|---|---|---|---|---|---|---|
| `create(address[],uint256[],string,string)` | Safe | state-changing | — | | | |
| `MAX_CONSTITUENTS()` *(getter)* | anyone | view | R-BSK-1 | | | |
| `MIN_CONSTITUENTS()` *(getter)* | anyone | view | — | | | |
| `basketAt(uint256)` | anyone | view | — | | | |
| `basketCount()` | anyone | view | — | | | |
| `isBasket(address)` *(getter)* | anyone | view | — | | | |
| `quoteRegistry()` *(getter)* | anyone | view | — | | | |
| `safe()` *(inherited)* | anyone | view | — | | | |

### 7.3 IA-3

#### `ArgusV6LaneExecutor` (`src/ArgusV6LaneExecutor.sol`, contract)

R-IDs naming this contract in `REQUIREMENTS.md`: R-EX-0, R-EX-1, R-EX-2, R-EX-3, R-EX-4, R-EX-5.

| Function | Access | Kind | R-IDs | Reviewed (Y/N) | Finding IDs | PoC test |
|---|---|---|---|---|---|---|
| `crank(address)` | anyone (keeper) | state-changing | — | | | |
| `crankBuy(address)` | anyone (keeper) | state-changing | R-EX-0 | | | |
| `crankLiquidity(address)` | anyone (keeper) | state-changing | — | | | |
| `retryLock(address)` | anyone | state-changing | — | | | |
| `setPortal(address)` | deployer, one-shot | state-changing | — | | | |
| `unlockCallback(bytes)` | PoolManager (inside an unlock) | state-changing | — | | | |
| `BUCKET_UNIT()` *(getter)* | anyone | view | R-EX-2 | | | |
| `DEAD()` *(getter)* | anyone | view | — | | | |
| `LOCK_VAULT_GAS()` *(getter)* | anyone | view | R-LV-1 | | | |
| `bucketCharge(uint256,uint256)` | anyone | view | — | | | |
| `bucketLevelsNow(address)` | anyone | view | — | | | |
| `bucketQuote(uint256,uint256)` | anyone | view | — | | | |
| `bucketState(address)` | anyone | view | — | | | |
| `deployer()` *(getter)* | anyone | view | — | | | |
| `launchState(address)` | anyone | view | — | | | |
| `lockVault()` *(getter)* | anyone | view | R-LV-1 | | | |
| `moveFactorX96()` *(getter)* | anyone | view | R-EX-2 | | | |
| `poolManager()` *(getter)* | anyone | view | — | | | |
| `portal()` *(getter)* | anyone | view | — | | | |
| `positionManager()` *(getter)* | anyone | view | — | | | |
| `theta(uint16,uint16)` | anyone | view | — | | | |

#### `ArgusV6LineControl` (`src/ArgusV6LineControl.sol`, contract)

R-IDs naming this contract in `REQUIREMENTS.md`: R-TOK-5, R-LC-1, R-LC-2, R-LC-3, R-LC-4, R-LC-5.

| Function | Access | Kind | R-IDs | Reviewed (Y/N) | Finding IDs | PoC test |
|---|---|---|---|---|---|---|
| `addDexFactory(address,uint8)` | Safe | state-changing | — | | | |
| `pause()` | Safe or pauser | state-changing | R-LC-1 | | | |
| `setLaunchFee(uint256)` | Safe | state-changing | R-LC-5 | | | |
| `setPauser(address)` | Safe | state-changing | — | | | |
| `setTreasuryBps(uint16)` | Safe | state-changing | R-LC-2 | | | |
| `unpause()` | Safe | state-changing | — | | | |
| `MAX_LAUNCH_FEE()` *(getter)* | anyone | view | R-LC-5 | | | |
| `MAX_TREASURY_BPS()` *(getter)* | anyone | view | R-LC-2 | | | |
| `dexFactories(address)` | anyone | view | R-LC-3 | | | |
| `launchFee()` *(getter)* | anyone | view | — | | | |
| `launchesPaused()` *(getter)* | anyone | view | — | | | |
| `pauser()` *(getter)* | anyone | view | — | | | |
| `safe()` *(inherited)* | anyone | view | — | | | |
| `treasuryBps()` *(getter)* | anyone | view | — | | | |

#### `ArgusV6FactoryBase` (`src/base/ArgusV6FactoryBase.sol`, abstract contract)

R-IDs naming this contract in `REQUIREMENTS.md`: none by name (see the contracts that use it).

| Function | Access | Kind | R-IDs | Reviewed (Y/N) | Finding IDs | PoC test |
|---|---|---|---|---|---|---|
| `setPortal(address)` | deployer, one-shot | state-changing | — | | | |
| `deployer()` *(getter)* | anyone | view | — | | | |
| `portal()` *(getter)* | anyone | view | — | | | |

#### `ArgusV6SafeOwned` (`src/base/ArgusV6SafeOwned.sol`, abstract contract)

R-IDs naming this contract in `REQUIREMENTS.md`: none by name (see the contracts that use it).

| Function | Access | Kind | R-IDs | Reviewed (Y/N) | Finding IDs | PoC test |
|---|---|---|---|---|---|---|
| `safe()` *(getter)* | anyone | view | — | | | |

#### `ArgusV6FeeMath` (`src/libraries/ArgusV6FeeMath.sol`, library)

R-IDs naming this contract in `REQUIREMENTS.md`: none by name (see the contracts that use it).

No external surface (internal library, inlined into its callers). Its functions, for the review:

| Function | Visibility | Reviewed (Y/N) | Finding IDs | PoC test |
|---|---|---|---|---|
| `pipBounds()` | internal, view | | | |
| `quoteFeeFromGross(uint128 grossQuote, uint24 pips)` | internal, view | | | |
| `quoteFeeFromNet(uint128 netQuote, uint24 pips)` | internal, view | | | |
| `_inBounds(uint24 pips)` | private, view | | | |
| `_mulDivUp(uint256 a, uint256 b, uint256 d)` | private, view | | | |
| `_toHookDelta(uint256 amount)` | private, view | | | |

#### `ArgusV6Fees` (`src/libraries/ArgusV6Fees.sol`, library)

R-IDs naming this contract in `REQUIREMENTS.md`: R-HOOK-2b.

Constants only; no functions. Reviewed (Y/N): ___ Finding IDs: ___

#### `ArgusV6PriceMath` (`src/libraries/ArgusV6PriceMath.sol`, library)

R-IDs naming this contract in `REQUIREMENTS.md`: none by name (see the contracts that use it).

No external surface (internal library, inlined into its callers). Its functions, for the review:

| Function | Visibility | Reviewed (Y/N) | Finding IDs | PoC test |
|---|---|---|---|---|
| `usdPerWholeToken(uint160 sqrtPriceX96, bool quoteIsToken0, uint8 quoteDecimals, uint8 usdDecimals)` | internal, view | | | |

#### `ArgusV6PriceVenueKinds` (`src/libraries/ArgusV6PriceVenueKinds.sol`, library)

R-IDs naming this contract in `REQUIREMENTS.md`: none by name (see the contracts that use it).

Constants only; no functions. Reviewed (Y/N): ___ Finding IDs: ___

#### `ArgusV6RewardAccounting` (`src/libraries/ArgusV6RewardAccounting.sol`, library)

R-IDs naming this contract in `REQUIREMENTS.md`: none by name (see the contracts that use it).

No external surface (internal library, inlined into its callers). Its functions, for the review:

| Function | Visibility | Reviewed (Y/N) | Finding IDs | PoC test |
|---|---|---|---|---|
| `checkpoint(State storage self, address holder, uint256 eligibleBalance)` | internal, state-changing | | | |
| `retireActiveCarry(State storage self)` | internal, state-changing | | | |
| `setEligibleSupply(State storage self, uint256 newSupply)` | internal, state-changing | | | |
| `accrue(State storage self, uint256 quoteAmount)` | internal, state-changing | | | |
| `consume(State storage self, address holder, uint256 eligibleBalance)` | internal, state-changing | | | |
| `pending(State storage self, address holder, uint256 eligibleBalance)` | internal, view | | | |
| `_satAdd(uint256 a, uint256 b)` | private, view | | | |
| `rawLiability(State storage self)` | internal, view | | | |

#### `ArgusV6SwapCases` (`src/libraries/ArgusV6SwapCases.sol`, library)

R-IDs naming this contract in `REQUIREMENTS.md`: none by name (see the contracts that use it).

No external surface (internal library, inlined into its callers). Its functions, for the review:

| Function | Visibility | Reviewed (Y/N) | Finding IDs | PoC test |
|---|---|---|---|---|
| `classify(bool zeroForOne, int256 amountSpecified, bool quoteIsToken0)` | internal, view | | | |
| `prepare(Shape memory s, uint128 specifiedAmount, uint24 pips, bool fullFeeExempt)` | internal, view | | | |
| `complete(ArgusV6SwapHandshake.PendingSwap memory p, uint128 specifiedAmount, uint128 coreInput, uint128 coreOutput, bool checkFill)` | internal, view | | | |

#### `ArgusV6SwapHandshake` (`src/libraries/ArgusV6SwapHandshake.sol`, library)

R-IDs naming this contract in `REQUIREMENTS.md`: none by name (see the contracts that use it).

No external surface (internal library, inlined into its callers). Its functions, for the review:

| Function | Visibility | Reviewed (Y/N) | Finding IDs | PoC test |
|---|---|---|---|---|
| `store(PendingSwap memory p)` | internal, state-changing | | | |
| `load()` | internal, view | | | |
| `clear()` | internal, state-changing | | | |

## 8. Known, not findings

These are written down and accepted, or scheduled. **Do not file them as findings.** The audit still reports anything
about them that goes beyond what is written here or in the spec: a larger loss, another party affected, a cheaper
attack, a different trigger, or code that does not match the written behaviour.

### 8.1 §15 accepted risks (spec v2.23 §15, one line each)

The spec gives IDs only to AR-2…AR-5. The others are cited here as **§15.n**, their position in the v2.23 §15 list.

| ID | Accepted risk |
|---|---|
| AR-2 | Snipe-listed EOAs may buy from launch block + 1 (often second 0 on Arc). |
| AR-3 | The opening buy is uncapped below the bond (up to ~76% of supply). |
| AR-4 | The Safe is the final authority on CTOs. |
| AR-5 | Circle may blocklist any address; a blocked recipient's own payout reverts, nobody else's does. |
| §15.5 | Safe instant powers (§7: recovery, reassignment, migration, emergency sweep, router wallets and ratio, fee share); notices are policy, not code. |
| §15.6 | Unbounded identity risk: claims are immediate and unlimited; a hacked social account drains that identity, two compromised signers drain every identity, no cancel window (v2.4). |
| §15.7 | Buyback pacing: the bucket caps buybacks at θ/2 of price impact per ~10 min, so on hot launches buybacks trail fee income; a >10-min holder can front-run them for bounded profit. |
| §15.8 | Crank-safety evidence: the one-block result and the ≈10-min floor were reproduced on the fork for option C only; P4 reproduces them on the real contracts. |
| §15.9 | 80% of revenue goes to the hot dev wallet (changeable by the Safe). |
| §15.10 | No creator-initiated rotation without the Safe: a compromised creator key keeps claiming until the Safe recovers it or approves the leg's own change request (no wait, no acceptance step). |
| §15.11 | Revenue: removing the hidden 1% cuts platform revenue ~30% at the same volume; creator and holder lanes earn half on 1%/1% launches. |
| §15.12 | Directed launches: a claimed identity that lost its account is helped only by `migrateIdentity` or the emergency sweep; `reassign` is blocked once claimed. |
| §15.13 | Live-USD bond (R-MCAP-7): the badge follows the quote's price oracle, can latch from the quote rising, is permanent; an outage delays it, never blocks trading; swaps near the bond pay extra gas. |
| §15.14 | Uniswap v4 protocol fee (up to 0.1% of a swap's input currency) is outside Argus's control. |
| §15.15 | No launch-price limit beyond R-QR-3's rules (a held or stale single-pool price, a thin quote moved by the launchpad's own demand). |
| §15.16 | Instant price-pool change (DEC-8): a wrong source can mark every unbonded launch on that quote bonded, permanently, at its next refresh. |
| §15.17 | The creator of record keeps a launch CTO-proof with a free claim every 3 days, even after handing fees elsewhere or with a compromised launcher key (DEC-2). |
| §15.18 | Gas and seed share one USDC balance: a launch that spends the whole balance reverts. |
| §15.19 | The lane executor has no pause: a fault in it reaches every launch. |
| §15.20 | `minCrankRaw` is fixed in quote units at launch, so its dollar value drifts; sub-floor budgets on dead launches stay unspent. |
| §15.21 | A blocklisted escrow freezes its launch's lanes: executed cranks revert in `drawBudget`; swaps and other launches are unaffected (v2.20, R14 Q1). |
| §15.22 | HOOK-11 clamp edge: when `reclassified > fee` the clamped excess stays in the escrow and is counted in `totalReclassifiedRaw`, so `receipts()` can over-count by that excess (~1e11 carry retirements to reach; pinned by a test) (v2.20, R15b Q4). |
| §15.23 | Arc's WETH checks Circle's USDC blocklist, so a USDC-blocklisted address cannot move WETH either (v2.21, R18 Q2). |
| §15.24 | A launch token sent to the Zap outside a zap goes to the next zap's caller; the Zap still ends every transaction empty (v2.22, R16a Q6). **IA-2 still confirms the sweep cannot take anything a caller owns mid-transaction.** |
| §15.25 | Basket constituent issuer risk (R-BSK-7): a blocklisted basket freezes mint and redeem; a FeeRouter blocklisted by a constituent keeps that basket's fee tokens and retries (v2.16). |
| §15.26 | A launch refused on a migrated-away identity key burns ~10.3M gas; only the sender pays (v2.17, R11c). |
| §15.27 | Pump-and-hold is delayed, not removed (fork: +296 USDC after 2 h at a 16% budget). |
| §15.28 | Lock-vault dependency (DEC-4): a vault bug reaches every launch's locked tokens; the vault is in scope at its own review (8.2). |
| §15.29 | Block time (DEC-3): every window is a block count and immutable; faster blocks shrink them in real time. |

Also accepted elsewhere and not findings by themselves: the Portal 8 → V6 dispositions marked accepted in §14 and
`AUDIT_REGRESSION_MAP.md` (e.g. GOV-02 as the 2-of-3 signer set, HOOK-03 for payouts, PORTAL-13); V6's second-0
surcharge cap omitting Portal 8's `BASE_FEE_BPS` (v2.19 Q9a, R-HOOK-5); the recorded 32 × 100 default-profile exception
for the full-line invariant suite (v2.22 R16a Q1).

### 8.2 The placeholder lock vault (R-LV-1)

`src/interfaces/IArgusLockVault.sol` is a placeholder interface and the tests use `test/mocks/MockLockVault.sol`. The
real vault (Redbullish's, DEC-4), the executor's lock leg as it calls that vault (`ArgusV6LaneExecutor`'s `_lock` and
`retryLock`, R-EX-*), and anything the frozen interface changes are **a scoped delta review before G5** (v2.19 §0.11
Q6), not this audit. IA-3 still reviews the executor's side of the lock leg against the placeholder interface as
written (what it sends, what it assumes back, what a reverting or hostile vault can do to a crank).

### 8.3 Scheduled for the P7-prep rehearsal (§10 step 0, the mandatory re-run, v2.21 R18 Q6)

- **A real Safe v1.4.1 proxy** on the fork, owners approving with `approveHash` from unlocked accounts, so the signature
  path and its gas are measured (v2.22 R17c Q6). The rehearsal so far used a stand-in Safe.
- **Bundles 1 and 2 as one Safe transaction each**, gas reported against the 30M block, split only at a stated boundary
  if one does not fit (v2.22 R17c Q7).
- **The canary trader's leftover return:** after the canary the trader sells its canary tokens and returns every
  remaining quote, constituent and basket balance to the treasury; a runbook step, checked in that re-run (v2.23 R17d Q4).

## 9. Finding format (IA-1, IA-2, IA-3)

Each pass writes `docs/portal9/audit/IA1_FINDINGS.md` (IA-2, IA-3 likewise), one entry per finding, in this form:

```
### IA1-001 — <one-line title>
- Severity: High   (rule: impact Major × likelihood Likely; see §9.1)
- Location: contracts-portal9/src/ArgusV6Escrow.sol:412 (and any other contract:line it needs)
- R-IDs / invariants: R-ESC-1, I-3
- Description: what the code does, and what the spec (§ / R-ID) says it must do.
- Impact: who loses what, how much, under which preconditions; one-transaction or multi-block; who can trigger it.
- PoC test: test/ia/IA1Findings.t.sol::test_IA1_001_<short_name>  (PASSES while the bug exists; see §9.2)
- Suggested fix: text only. No code change to src/ in the audit.
```

IDs are `IA1-001…`, `IA2-001…`, `IA3-001…`, numbered in the order filed and never reused. A finding found by one pass
in another pass's file is filed by the owner of the cited line (§1), or by the finder with a note naming the owner.

### 9.1 Severity

Grade by **impact** and **likelihood**, then take the cell. State both in the entry.

- **Impact.** *Critical impact:* loss or theft of user, creator, holder, treasury or Safe funds, or a permanent freeze of
  them, or mainnet-irreversible breakage of a launch (the launch tx, its pool, its lanes) that cannot be repaired by a §7
  power. *Major:* a bounded or temporary loss or freeze; a §9.1 invariant (I-1…I-18) or a §6 MUST broken in a way with
  economic effect; a privileged role able to do something §7 does not grant. *Minor:* a §6 MUST or SHOULD not met with no
  economic effect, griefing that costs the attacker as much as the victim, gas or liveness degradation within the §9.2
  budgets. *None:* code quality, NatSpec, events, test gaps.
- **Likelihood.** *Likely:* any unprivileged account can trigger it at will, or it happens in normal use. *Possible:* it
  needs a specific but reachable state (a market condition, a timing window, a token with an allowed behaviour, a
  blocklisting) or a single compromised non-Safe key (pauser, signer, keeper, payee). *Unlikely:* it needs the Safe
  itself to misuse a §7 power, several conditions at once, or more than ~1e9 operations.

| Impact \ Likelihood | Likely | Possible | Unlikely |
|---|---|---|---|
| Critical | **Critical** | **High** | **Medium** |
| Major | **High** | **Medium** | **Low** |
| Minor | **Medium** | **Low** | **Low** |
| None | Info | Info | Info |

Spec gate (§9.3): no mainnet deploy with an open Critical or High; every Medium is fixed or accepted in writing by M.
A finding on a §8 item is graded only on what goes beyond the written acceptance.

### 9.2 The PoC test

- A Foundry test that **passes while the bug exists** (it asserts the bad behaviour), so the fix turns it red and the
  remediation flips its assertion into a regression test.
- Put it under `contracts-portal9/test/ia/` (`test/ia/fork/` if it needs Arc state; it then reads `ARC_RPC_URL` through
  `ArcForkRpc`, like every fork test). Name it `test_IA1_001_<short_name>`.
- Prefer the real line (`test/fullline/` fixture, `IntegrationBase`) over mocks; say which mocks it uses and why.
- Info findings and pure spec mismatches may have no PoC; write "none (Info)" or "none (spec text)".
