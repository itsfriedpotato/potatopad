# Portal 8 audit harness → V6 port plan (R15a)

Spec v2.17 §9.2: "**Port the audit's 270-test fork harness** (Arc USDC precompile mocks at `0x1800…00`/`…01`) to the V6
line. Every Portal 8 finding gets a regression test proving it is fixed or deliberately accepted." §12 acceptance: "the
270-test port green".

Branch: `portal9/audit-prep` (from `origin/portal9/main` f6e56e65). Measured 2026-10-03.

## 1. Is the harness on this machine? No (n = 0, re-searched in R15a)

P0 report §7.5 and P1b said the harness was not on hand. R15a searched again, with a positive control for every kind
of search.

| # | Search | Result |
|---|---|---|
| 1 | `find ~/Desktop ~/Downloads ~/Documents -maxdepth 10 -type f` for the harness test file names (`HookFee.t.sol`, `HookLibraries.t.sol`, `HookFloat.t.sol`, `HookWindow.t.sol`, `PortalFindings.t.sol`, `GOV_Identity.t.sol`, `CreatorFork.t.sol`, `V3_CreatorGov.t.sol`, `DevBuyRootCause.t.sol`, `PrdCrank.t.sol`) and `*.std.json` | **0** outside `portal8-baseline/` (the 54 std.json hits are the 18 baseline files in each of the three Portal 9 worktrees) |
| 2 | The same names as directories (this catches forge `out/<Name>.t.sol/`) | **0** |
| 3 | Harness base files `P8Base.sol`, `P8Constants.sol`, `ArcNativeCoinMock.sol`, `P8Router.sol` | **0** |
| 4 | Files next to the harness: `HARNESS.md`, `BYTECODE_MATCH.md`, `FINAL_RUN.txt`, `CONSOLIDATED_RUN.txt`, `LIVE_STATE_2026-09-27.md` | **0** |
| 5 | Content: `grep -rIl -E 'test_HOOK01_\|test_GOV02_'` over the same trees | **1**, the audit extract itself (the positive control) |
| 6 | Directories `*p8-audit*`, `*portal8*`, `audit` | `argus-p8-audit/` and `argus-portal8/` are `potatopad-tools` worktrees with no harness; `_to_delete/p8-audit-scratch/` holds patches and `p8-src.tgz` (1,883 entries, no harness); `outputs/argus-portal8-2026-09-23/` holds ABIs and scripts, no harness |
| 7 | 17 Argus zip and tgz archives, listed and grepped for the names | **0**, except `~/Downloads/crank_replay_2026-10-01.zip` (see below) |
| 8 | `git log --all` in the 6 Argus repos (`argus-hook`, `potatopad-tools`, `potatopad-argus-ingest`, `argus-deploy`, `argus-token`, `argus-verify`) for the file names, the base files, and `-S test_HOOK01_` | **0** in all 6 (positive controls returned 3, 1 and 5) |

Not searched: Google Drive, iCloud, `~/Desktop/FORGE` (unreadable from here).

**Where it is.** The audit (extract lines 3248–3286) puts the harness under
`C:\1. Final Codes\Pinksale\Personal Projects\Arc\Portal 9\audit\` on M's Windows machine. `~/Downloads/ARGUS_PORTAL9_BUILD_PLAN_2026-10-02.md`
lines 124 and 148 say M copies it into `outputs/`. That copy has not happened.

**One piece found:** `~/Downloads/crank_replay_2026-10-01.zip` holds Andrew's `fork_tests/PrdCrank.t.sol`, `P9TaxHook.sol` and
`P9LaneExecutor.sol`. P0 §7.5 lists PrdCrank as missing, but it is in this zip. It cannot run on its own: it imports
`../base/P8Base.sol`, `P8Constants.sol`, `ArcNativeCoinMock.sol`, `P8Router.sol` and `../../src/ArgusV5*.sol`, none of which
are here. Its README says it runs inside the audit harness at block 23,045,000.

## 2. What the audit says about the harness (extract lines 3126–3286)

- **Project:** `audit/foundry/`, tests under `test/`. It builds the same bytes as the 13 deployed Portal 8 contracts
  (solc 0.8.24; `audit/BYTECODE_MATCH.md`). Compiler inputs: `audit/inputs/*.std.json`, `audit/manifest.json`.
- **Fork:** Arc mainnet, pinned at **block 23,045,000** and cached. `run.sh` loads the RPC URL from a local key file and
  redacts it. Run it with `-j 1` and stop for minutes on an HTTP 429. Nothing broadcasts. A full run takes about 21 minutes serially.
- **USDC:** "Arc's USDC calls two precompiles that a fork lacks, so the harness installs mocks at
  `0x1800000000000000000000000000000000000000` and `0x1800000000000000000000000000000000000001` and runs the real USDC proxy
  and implementation unmodified." The API and gotchas are in `audit/HARNESS.md`.
- **Inventory: 270 tests in 40 suites.** That is 251 harness and area tests (35 suites) plus 19 verification tests.

| File | Tests | Area |
|---|---|---|
| DevBuyRootCause.t.sol | 13 | Portal / hook (HOOK-02, PORTAL-03) |
| LiveWiring.t.sol | 3 | harness |
| Smoke.t.sol (SmokeFresh 5, SmokeLive 4) | 9 | harness |
| probe/UsdcProbe.t.sol (raw fork 6, mocked 6) | 12 | harness: USDC precompile emulation |
| audit/HOOK/HookLibraries.t.sol | 10 | HOOK |
| audit/HOOK/HookFee.t.sol | 10 | HOOK |
| audit/HOOK/HookWindow.t.sol | 10 | HOOK |
| audit/HOOK/HookFloat.t.sol | 5 | HOOK |
| audit/HOOK/HookRobust.t.sol | 11 | HOOK |
| audit/HOOK/HookSidePool.t.sol | 1 | HOOK |
| audit/PORTAL/PortalFindings.t.sol | 16 | PORTAL |
| audit/PORTAL/PortalHolds.t.sol | 11 | PORTAL |
| audit/PORTAL/PortalLiveQuotes.t.sol | 3 | PORTAL |
| audit/ESCROW/EscrowUnit.t.sol | 20 | ESCROW |
| audit/ESCROW/EscrowInvariant.t.sol (4 suites × 6 invariants) | 24 | ESCROW |
| audit/ESCROW/EscrowFork.t.sol (Fresh 2, Live 3) | 5 | ESCROW |
| audit/ESCROW/EscrowFix.t.sol | 3 | ESCROW |
| audit/EXEC/ExecMev.t.sol | 9 | EXEC |
| audit/EXEC/ExecLive.t.sol | 1 | EXEC |
| audit/EXEC/ExecMath.t.sol | 3 | EXEC |
| audit/EXEC/ExecConverter.t.sol | 2 | EXEC |
| audit/EXEC/ExecVault.t.sol | 5 | EXEC |
| audit/CREATOR/CreatorRegistryUnit.t.sol | 30 | CREATOR |
| audit/CREATOR/CreatorFork.t.sol | 6 | CREATOR |
| audit/GOV/GOV_RoleMap.t.sol | 1 | GOV |
| audit/GOV/GOV_Registry.t.sol | 12 | GOV |
| audit/GOV/GOV_Identity.t.sol | 3 | GOV |
| audit/GOV/GOV_Ops.t.sol | 8 | GOV |
| audit/GOV/GOV_Modules.t.sol | 5 | GOV |
| audit/V1/V1HookPortal.t.sol | 2 | verification |
| audit/V2/V2EscrowFixDifferential.t.sol (3 + 1; 2,000 fuzz runs each) | 4 | verification |
| audit/V2/V2EscrowNonQuoteBound.t.sol (6 invariants at 256 × 500) | 6 | verification |
| audit/V3/V3_CreatorGov.t.sol | 7 | verification |
| **Total** | **270** | |

The file rows add to 270. The audit counts suites (test contracts), not files, so its "40 suites" counts split files such
as Smoke, UsdcProbe, EscrowInvariant and EscrowFork once per contract.

## 3. What "port" can mean, and the recommendation

The 270 tests exercise **Portal 8 (V5) contracts**. Most of them cannot be pointed at V6 unchanged: V6 renamed or
removed the contracts (Converter, IdentityEscrow, attest module and the three executors are gone), changed the interfaces
(6909 booking, `LaunchParams`, `termsHash`), and moved the fork to block 23,926,200. "Port" therefore means one of three
things per suite:

- **P (port):** re-express the same property against V6 contracts in the V6 harness. Most of these already exist as
  V6 tests, written from the requirements.
- **R (regression):** a test that proves a Portal 8 finding is fixed or accepted on V6. These are tracked one by one in
  `AUDIT_REGRESSION_MAP.md`.
- **K (keep on Portal 8):** P8-only behaviour (removed contracts, the live attest module, live-state checks) that has no
  V6 target. It stays in the harness, run against Portal 8, as evidence for §11 ops (O1, O7). It is not part of the V6
  port, and the §12 "270-test port green" line should say so (question Q4 in `R15A_REPORT.md`).

**Recommendation.** Do not vendor the Portal 8 harness into `contracts-portal9`. Port **by property**: one V6 test per
harness test (or one per property where several Portal 8 tests share one), named
`test_P8_<SUITE>_<originalName>` so a script can check the 270 → V6 mapping. Put them in `contracts-portal9/test/p8port/`,
reusing the existing V6 fixtures (`P1bBase`, `P1cBase`, `P1dBase`, the integration fixture, `P4bForkBase`) and the
existing `test/arc/ArcUsdcPrecompiles.sol`. Count the result against §12 as a table: 270 rows, each P, R or K.

## 4. Suite → V6 mapping (from the extract alone; refine once the files are here)

| P8 suite (tests) | V6 contract(s) | Kind | V6 tests that already cover it (branch:path) | Port work |
|---|---|---|---|---|
| DevBuyRootCause (13) | Portal, TaxHook, Escrow (6909) | R | main:`test/p1c/ArgusV6TaxHook.t.sol` (`test_R_HOOK_3_R_HOOK_9_bookedByMintNeverTake`), main:`test/p1d/ArgusV6Portal.t.sol` (`test_R_POR_6_oneCentSeedEveryQuote`) | Re-express P10a/b/c (the empty-float revert) as V6 swaps that must **not** revert; add the missing empty-float test (I-2) |
| LiveWiring (3) | Portal wiring | P | main:`test/p1d/ArgusV6PortalWiring.t.sol`, main:`test/integration/ArgusV6IntegrationWiring.t.sol` | Covered by R-POR-11 tests; port only after reading the 3 tests |
| Smoke (9) | whole line | P | main:`test/integration/fork/ArgusV6IntegrationFork.t.sol` | SmokeLive (4) reads live Portal 8 → K |
| probe/UsdcProbe (12) | Arc USDC emulation | P | main:`test/arc/ArcUsdcPrecompiles.sol` (installed by the fork suites) | **Compare the two emulations.** V6's mock is modelled on `contracts-ark/test/utils/Fixtures.sol`, not on the audit's `ArcNativeCoinMock.sol`. Port the 6 raw-fork probes, run them against V6's mock, and record any difference |
| HOOK/HookLibraries (10), HookFee (10) | TaxHook, FeeMath, Fees | R + P | main:`test/p1c/ArgusV6TaxHook.t.sol` (`test_R_HOOK_2b_exactTaxAllShapesOrderingsDecimals`, `test_R_HOOK_1_*`) | HOOK-01 regression; the "exact `ceil` up to 1e30" property needs a fuzz (I-1 gap) |
| HOOK/HookWindow (10) | TaxHook surcharge, Portal classes | R + P | main:`test/p1c/ArgusV6TaxHook.t.sol` (`test_R_HOOK_5_R_HOOK_10_surchargeSchedule`, `test_R_HOOK_4_*`) | PORTAL-01 and HOOK-04 (AR-2) regressions; port "opening buy exempt up to 76%" as its V6 inverse (the opening buy is taxed) |
| HOOK/HookFloat (5) | TaxHook 6909 booking | R | as DevBuyRootCause | HOOK-02: "a third-party float withdrawal reverts a buy" must become "never reverts" |
| HOOK/HookRobust (11) | TaxHook (hostile quote, callbacks) | P | main:`test/p1c/ArgusV6TaxHook.t.sol` (partial) | Read the 11 tests; the hostile-quote re-entry suite (§9.2) has no named V6 test |
| HOOK/HookSidePool (1) | Token `markPool` | R | main:`test/p1b/ArgusV6Token.t.sol` (`test_R_TOK_5_*`) | HOOK-13 |
| PORTAL/PortalFindings (16) | Portal, LaunchMath | R | main:`test/p1d/ArgusV6Portal.t.sol`, `ArgusV6PortalWiring.t.sol`, `ArgusV6PortalPermit.t.sol` | Per-finding (see the regression map) |
| PORTAL/PortalHolds (11) | Portal, factories | P | main:`test/p1d/ArgusV6PortalWiring.t.sol` (CREATE2 fold-in, salt reuse, one-shot binds) | "What holds" properties; check for a V6 test of "pool cannot be pre-initialised" |
| PORTAL/PortalLiveQuotes (3) | QuoteRegistry + readers | P | main:`test/p1a/fork/ArgusV6PricingFork.t.sol` | Re-pin to 23,926,200 |
| ESCROW/EscrowUnit (20), EscrowFix (3) | Escrow, Token, RewardAccounting | R + P | main:`test/p1b/ArgusV6Escrow.t.sol`, `ArgusV6Token.t.sol` | ESCROW-01/05 regressions |
| ESCROW/EscrowInvariant (24) | Escrow | P | main:`test/p1b/ArgusV6EscrowInvariant.t.sol` (4 invariants) | Port the 6 Portal 8 invariants as handler targets; add the real-hook booking path (I-3 gap) |
| ESCROW/EscrowFork (5) | Escrow on fork | P | main:`test/p1b/fork/ArgusV6P1bFork.t.sol` | EscrowForkLive (3) → K |
| EXEC/ExecMev (9), ExecMath (3) | LaneExecutor, TaxHook ref tick | R + P | p4c:`test/p4b/fork/ArgusV6P4bAttacks.t.sol`, `ArgusV6P4bRatchet.t.sol`, p4c:`test/p4a/ArgusV6LaneExecutor.t.sol` | EXEC-01 PoC must fail (§9.2); port the PoC exactly |
| EXEC/ExecLive (1) | — | K | — | Live Portal 8 |
| EXEC/ExecConverter (2) | — (Converter removed) | K | — | Not applicable on V6 (payout ≠ quote removed) |
| EXEC/ExecVault (5) | Lock vault | Blocked | main:`test/p0/MockLockVault.t.sol` (mock only) | Waits on R-LV-1 (Redbullish's interface) |
| CREATOR/CreatorRegistryUnit (30) | CreatorRegistry, TakeoverDesk | R + P | main:`test/p2a/*`, main:`test/p2b/ArgusV6TakeoverDesk*.t.sol` | CREATOR-01…11 regressions; much of it is K (proposals and attest flows removed) |
| CREATOR/CreatorFork (6) | IdentityClaims, CreatorRegistry | R / K | main:`test/p3/*` | CREATOR-04 live-module PoC → K (Portal 8 O1) |
| GOV/GOV_RoleMap (1), GOV_Registry (12), GOV_Ops (8), GOV_Modules (5) | LineControl, QuoteRegistry, §7 | P / K | main:`test/p1a/ArgusV6LineControl.t.sol`, `ArgusV6QuoteRegistry.t.sol` | Role map → a V6 §7 role-map test (no V6 test enumerates every privileged selector against §7: see the regression map, GOV-04). Modules and Ops on the live Safe → K |
| GOV/GOV_Identity (3) | IdentityClaims | R | main:`test/p3/ArgusV6IdentityClaims.t.sol` | GOV-02 |
| V1/V1HookPortal (2) | Hook, Portal | R | as HOOK/PORTAL | |
| V2/V2EscrowFixDifferential (4), V2EscrowNonQuoteBound (6) | Escrow | P / K | main:`test/p1b/ArgusV6EscrowInvariant.t.sol` | Differential vs the fixed V5 escrow → feeds `DIFFERENTIAL_PLAN.md`; non-quote bound → K (payout ≠ quote removed) |
| V3/V3_CreatorGov (7) | IdentityClaims, CreatorRegistry | R | main:`test/p3/*` | GOV-02 overwrite PoC → V6 "a claim pays only the signed recipient" |

Rough split from the names alone: ~150 P/R tests with a V6 target, ~40 K (Portal 8 only), 5 blocked on the vault, and
the rest decided when the files are read. **These counts are estimates from file names and descriptions. They are not
measured: the test bodies have not been seen.**

## 5. Exactly what is needed from M

1. **Copy the audit workspace onto this Mac:** the whole folder
   `C:\1. Final Codes\Pinksale\Personal Projects\Arc\Portal 9\audit\` to `~/Desktop/Agent Mac/outputs/portal8-audit/`.
   **Leave out the RPC key file that `run.sh` reads** (and any `.env`). Keep everything else:
   - `foundry/` (with `test/`, `src/`, the `base/` files, `foundry.toml`, `remappings.txt`, `run.sh`, and `lib/` or at least `.gitmodules` with the pins);
   - `HARNESS.md`, `AUDIT_BRIEF.md`, `BYTECODE_MATCH.md`;
   - `FINAL_RUN.txt`, `CONSOLIDATED_RUN.txt`;
   - `findings/*.md`, `verification/*.md` and `*.txt`;
   - `inputs/*.std.json`, `manifest.json`;
   - `LIVE_STATE_2026-09-27.md`, the 5 `live_state_*.csv` files and `live_state/`.
   Also copy `PORTAL_9_CHANGELIST.md` and `audit/P9_DESIGN_REVIEW.md`.
2. **If the folder is too large**, the minimum is `foundry/test/`, `foundry/src/` (or the `base/` directory), `HARNESS.md`,
   `FINAL_RUN.txt` and `findings/*.md`. That is enough to write the 270-row table and port the R tests.
3. **A ruling on what "port" means for §12** (Q4 in `R15A_REPORT.md`): is "270-test port green" met by the 270-row table
   (each test P, R or K, with every P and R green on V6 and every K green on Portal 8), or must all 270 run against V6?
4. **Andrew's permission** (or the audit's licence terms) to copy his harness code into this repo, if the port re-uses
   it verbatim rather than re-expressing the properties.

## 6. Plan once the files arrive (R15 / R16)

1. Read `HARNESS.md` and diff its USDC emulation against `test/arc/ArcUsdcPrecompiles.sol`, writing down every
   behavioural difference. Port the 12 UsdcProbe tests first; they validate the emulation that every other fork test
   depends on.
2. Fill in the 270-row table (`P8_PORT_TABLE.md`): suite, test, kind (P/R/K/blocked), V6 test name, status.
3. Write the R tests first (they close `AUDIT_REGRESSION_MAP.md` MISSING rows), then the P tests that have no V6
   equivalent.
4. Run the K tests on the original harness at 23,045,000, and once more at 23,926,200, to refresh the Portal 8 ops
   evidence (O1 is still open per §11).
5. Gate: a check that every row of the 270-row table names an existing test, along the lines of `tools/check-reqs`.
