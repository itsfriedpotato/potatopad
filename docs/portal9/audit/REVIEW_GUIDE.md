# Portal 9 review guide

For the reviewer of Portal 9 who has not seen this code before. Written in IA-M (2026-10-05) on `portal9/ia-fixed`, the
merge of the three internal-audit remediation branches. It says where things are and in what order to read them; it
does not restate the spec. Every path is relative to the repository root unless it starts with `test/`, `src/` or
`script/`, which are under `contracts-portal9/`.

## 1. What Portal 9 is

Portal 9 (the "V6 line": every contract is `ArgusV6…`) is an immutable launchpad on Arc (chain 5042) that replaces
Portal 8 for new launches. One transaction, `ArgusV6Portal.launch`, deploys a fixed 1B-supply token, its Uniswap v4 tax
hook, its escrow and its LP locker by CREATE2, seeds the whole supply single-sided into a v4 pool against an admitted
quote asset, makes a small burned seed buy and an optional opening buy. Every swap pays the creator's 1–10% tax in the
quote asset; the hook books it as ERC-6909 claims to the launch's escrow and accrues a per-swap dividend on the token.
The escrow splits fee income into lanes (treasury share to the 80/20 FeeRouter, creator payout, holder dividends, and
burn / lock / liquidity budgets spent by a permissionless lane executor). A 2-of-3 signer set governs identity fee
claims, a takeover desk handles creator takeovers, and baskets of quote assets can serve as a quote through a Zap. The
admin is one Safe with the powers listed in spec §7 and no others.

## 2. The spec and the scope

- **Spec:** [`docs/portal9/ARGUS_PORTAL9_PRD_FINAL_v2.30_2026-10-12.md`](../ARGUS_PORTAL9_PRD_FINAL_v2.30_2026-10-12.md)
  (v2.30; [`docs/portal9/README.md`](../README.md) gives its size and SHA-256; this guide was written against v2.25). §0 is the open-items list; **§0.17 reconciles the post-audit fixes into the body; §0.16 preserves the original triage**; §0.21 (Delta D1, the lock lane removed) and §0.22 (the vesting vault) record the changes since this guide was written. §4.1 is the contract inventory, §5 the
  launch flow, §6 the per-contract requirements (R-IDs), §7 the complete admin powers, §9.1 the invariants I-1…I-18,
  §15 the accepted risks.
- **Requirements index:** [`docs/portal9/REQUIREMENTS.md`](../REQUIREMENTS.md) (every R-ID, its level and status;
  `tools/check-reqs` checks it against tests in `make ci`).
- **Scope map:** [`IA_SCOPE.md`](IA_SCOPE.md). §2 lists all 50 files under `src/` with runtime size, SLOC and owner;
  §6 maps every §7 admin power to its functions; §7 has per-function tables; §8 lists what is known and not a finding.
  Its sizes are those of `portal9/ia-base` (`4f507edc`), before remediation.

## 3. Reading order of `src/`

Core launch path first, then the money after a swap, then the singletons around it. Spec sections are v2.30; the numbering is unchanged from v2.25 (headings compared 2026-10-14), except that §6.13 is now `ArgusV6VestingVault`. The table below is as written in IA-M.

| # | Contract (`src/…`) | Role | Spec |
|---|---|---|---|
| 1 | `ArgusV6Portal.sol` | Launch orchestration (§5 steps 0–13), `launch` / `launchWithPermit`, the only caller of the factories | §5, §6.1 |
| 2 | `libraries/ArgusV6LaunchMath.sol` | The Portal's launch arithmetic (USD start and bond ticks, the seed range) and permit building; a deployed, linked library kept out of the Portal's runtime | §6.1 R-POR-12, §6.15 |
| 3 | `factories/ArgusV6TokenFactory.sol`, `ArgusV6PartsFactory.sol`, `ArgusV6HookFactory.sol`, `base/ArgusV6FactoryBase.sol` | Portal-only CREATE2 deploys of the token; the escrow and locker; the hook (mined permission bits) | §6.6 |
| 4 | `ArgusV6Token.sol` | The fixed 1B ERC-20 with the per-swap dividend ledger, exclusions and pool classification | §6.3 |
| 5 | `libraries/ArgusV6RewardAccounting.sol` | The dividend ledger and transient inflow rule (IA2-003 / IA-F2); later accruals re-checkpoint the uncapped list of distinct inflow holders | §6.3 R-TOK-3 |
| 6 | `ArgusV6TaxHook.sol` | The per-launch v4 hook: quote-side fee, 6909 booking, snipe surcharge, bond latch, reference price; refuses donations (permission bits `0x28EC`) | §6.2 |
| 7 | `libraries/ArgusV6FeeMath.sol`, `ArgusV6SwapCases.sol`, `ArgusV6SwapHandshake.sol`, `ArgusV6Fees.sol` | The hook's fee equations, which callback carries the fee, the before→after swap record (transient storage), and the one definition of the fee bounds and crank constants | §6.2, §4.1 |
| 8 | `ArgusV6Locker.sol` | Per-launch LP NFT custody, add-only, stores the position range | §6.5 |
| 9 | `ArgusV6Escrow.sol` | Per-launch lanes and 6909-aware accounting; creator and identity payout; drawing lane budgets | §6.4 |
| 10 | `ArgusV6LaneExecutor.sol` | Permissionless BUY (burn + lock) and LIQUIDITY cranks, the shared anchor and the buyback bucket; calls the lock vault | §6.14 |
| 11 | `ArgusV6QuoteRegistry.sol` | Per-quote admission, economics, decimals and price pools (1–3 per quote) | §6.8, §6.15, §6.16 |
| 12 | `readers/ArgusV6TwapReaderBase.sol`, `ArgusV6UniV3TwapReader.sol`, `ArgusV6AeroLiteTwapReader.sol`, `ArgusV6UniV4SpotReader.sol`; `libraries/ArgusV6PriceMath.sol`, `ArgusV6PriceVenueKinds.sol` | Price readers (v3 and Aero Lite TWAP; v4 current price as a cross-check only) and the price-to-USD maths | §6.8 R-QR-3, R-QR-4 |
| 13 | `ArgusV6LineControl.sol`, `base/ArgusV6SafeOwned.sol` | The Safe's line config (pause, `treasuryBps`, DEX factories, pauser, launch fee) and the immutable Safe role | §6.7, §7 |
| 14 | `ArgusV6CreatorRegistry.sol` | Payout config, payee set and `lastActive`, recovery, payout-change requests, CTO and identity write paths | §6.9 |
| 15 | `ArgusV6IdentityClaims.sol` | Provider allowlist and 2-of-3 bounded-signature identity fee claims; Safe identity powers | §6.10 |
| 16 | `ArgusV6TakeoverDesk.sol` | CTO applications, deposits and atomic Safe approval (permanent singleton) | §6.11 |
| 17 | `ArgusV6FeeRouter.sol` | Receives all platform revenue, splits 80/20, pays each leg independently | §6.12 |
| 18 | `ArgusV6Basket.sol`, `factories/ArgusV6BasketFactory.sol`, `ArgusV6Zap.sol` | Fully collateralised basket ERC-20s, their Safe-only factory, and the one-transaction basket buy / sell | §6.16 |
| 19 | `interfaces/IArgusLockVault.sol` | **Placeholder** lock-vault interface (see §6 below) | §6.13 |
| 20 | `interfaces/*`, `types/ArgusV6Types.sol` | Interfaces and the shared structs and enums | — |

The deploy scripts (`script/`, the Safe gate `Portal9DeployBase._safeChecks` and the checker `CheckPortal9`) were in the
internal audit's scope (IA_SCOPE §4) and carry fixes IA3-005, IA3-006 and IA2-002 (checker side).

## 4. The audit trail

| File | What it holds |
|---|---|
| [`AUDIT_CHANGELOG.md`](AUDIT_CHANGELOG.md) | Severity matrix and status values; **the master table of every finding** (55 Portal 8 external-audit rows, 20 internal rows for 21 findings) with status, fix commits and test counts; then one dated entry per run, newest first |
| [`AUDIT_TEST_INDEX.md`](AUDIT_TEST_INDEX.md) | One row per test behind a finding or invariant: path, kind, exact `forge test` command, what it failed on before the fix (where measured), the commit it passes on, source. `make audit-index` checks every row against git |
| `IA1_FINDINGS.md`, `IA2_FINDINGS.md`, `IA3_FINDINGS.md` | The internal audit's findings (IA-1, IA-2, IA-3 of `portal9/ia-base`), each with its PoC |
| `IA0_REPORT.md`, `IA_R1_REPORT.md`, `IA_R2_REPORT.md`, `IA_R3_REPORT.md` | The audit base, then the three remediation runs and their follow-ups (IA-R1b, IA-R2b, IA-R3b/c/d), each with commits, tests, sizes, gas and questions |
| `AUDIT_REGRESSION_MAP.md`, `R15A_REPORT.md`, `R15B_REPORT.md`, `R16B_REPORT.md` | Portal 8 external-audit findings mapped to V6 requirements and tests; the P5 fixes; the differential tests against Portal 8 |
| `INVARIANT_COVERAGE.md`, `MUTATION_COVERAGE.md`, `mutation/SUMMARY.md` | Where each §9.1 invariant is tested; how mutation testing works; the latest full mutation run |
| `DIFFERENTIAL_PLAN.md`, `HARNESS_PORT_PLAN.md`, `AUDIT_PACKAGE_DRAFT.md` | The V6-vs-Portal 8 differential plan; the pending Portal 8 harness port; the external-audit package draft |

A finding's status is *Fixed-pending-verify* until the verification run (IA-V) reviews it; none of the internal findings
is *Fixed* yet. `tools/audit-log/snapshot.sh <ref> <out-dir>` archives the audit docs and every indexed test file at one
commit with a manifest of sha256 sums.

## 5. Build and test

All from `contracts-portal9/`. Compiler settings are frozen in `foundry.toml` (solc 0.8.26, cancun, via-IR, 200 runs,
`bytecode_hash = "ipfs"`, explicit remappings since IA3-003). After a checkout that changes `foundry.toml`, run
`forge clean` first: stale artifacts survive a remapping change (measured in IA-R3).

```bash
# Machine: the reviewer's (cd contracts-portal9)
env -u ARC_RPC_URL make ci      # build -D warnings, size gate (< 24,000 B), every test except the fork suites, reqs, audit-index
ARC_RPC_URL=<any Arc mainnet RPC> make ci-fork   # the test/*/fork/* suites, read-only, pinned block, one thread (FORK_THREADS=<n>)
make fullline-invariants        # I-1…I-18 on the all-real fixture; with FOUNDRY_PROFILE=ci: 512 runs x 500 depth (1,350 s in IA-R2b)
make mutate-check               # every mutant still matches its source exactly once (seconds)
ARC_RPC_URL=<any Arc mainnet RPC> make mutate JOBS=1   # every list (hours); writes ../docs/portal9/audit/mutation/SUMMARY.md
```

`make ci` opens no network connection; the fork suites fail at `setUp` without `ARC_RPC_URL` and are excluded from it.
The fork suites send only `eth_call` and storage reads. A public RPC works but can return HTTP 429; one thread (the
default) avoids most of it. Two mutation lists (`portal`, `zap`) include a fork suite and refuse to start without
`ARC_RPC_URL`. `make mutate TARGET=<list> ONLY=<ids>` runs part of one list. The runner works on a clone under
`$TMPDIR/argus-mutate/` and never edits `src/` here.

## 6. Accepted risks and items open by design

- **Accepted risks:** spec §15 (AR-2…AR-5 and the unnumbered entries, cited as §15.n in IA_SCOPE §8.1, one line each).
  They are not findings unless the code goes beyond what is written.
- **The lock vault is a placeholder** (as of IA-M; superseded: the lock lane was removed in v2.29, §0.21, and the real vault, `src/ArgusV6VestingVault.sol`, is specified in v2.30 §6.13 and §0.22; see `docs/portal9/handoff/PORTAL9_VESTING_VAULT.md`). `src/interfaces/IArgusLockVault.sol` is a placeholder interface and tests use
  `test/mocks/MockLockVault.sol`. The real vault follows its own interface, still to come (spec §0 item 1, DEC-4,
  R-LV-1, R13); it and the executor's lock leg get a scoped delta review before G5 (IA_SCOPE §8.2).
- **The Portal 8 harness port is pending.** Spec §9.2 asks for the Portal 8 audit's 270-test fork harness to be ported;
  the harness is not on hand (`HARNESS_PORT_PLAN.md` §1). `AUDIT_TEST_INDEX.md` §4 tracks it.
- **IA3-008 is carried** to the lock-vault review (§0.16): `_lock` measures the deposit by balance difference and
  reverts if the vault's call raises the executor's balance.
- **Scheduled for the P7-prep rehearsal** (IA_SCOPE §8.3): a real Safe on the fork, bundles as one Safe transaction
  each, the canary trader's leftover return, and regeneration of the anvil deploy evidence (stale since IA3-003).

## 7. Storage note

`ArgusV6Token`'s exclusion mapping (`_exclusion`, `uint8`, at the slot index the earlier `bool isExcluded` mapping had)
now holds **0** (not excluded), **1** (excluded), **2** (the PoolManager) or **3** (a pool marked by `markPool`)
(IA-R2, IA-R2b). `isExcluded(a)` is unchanged: true for any non-zero value. A tool that reads the slot directly sees 1,
2 or 3 rather than a boolean. Every excluded sender (`fromFlag != 0`) is an inflow source after IA-F2; values 2 and 3 are labels only. Tokens received from any excluded address earn no dividend on later accruals in that transaction. The list is deduped per holder per transaction, without a cap.

## 8. Generated files (collapsed in the review diff)

The root `.gitattributes` marks these `linguist-generated=true`, so a pull-request diff collapses them (81 files at IA-M):

- `portal8-baseline/**` except `README.md`: the byte-matched Portal 8 sources (`tools/portal8-baseline/fetch_and_match.py`);
- `docs/portal9/deploy/portal9-rehearsal-log.*.txt`, `portal9-predicted-addresses.*.json`, `portal9-safe-bundle-*.json`
  and `portal9-safe-bundle-*.md`: the anvil rehearsal's run log, predicted addresses and Safe Transaction Builder batches
  with their generated sidecars;
- `docs/portal9/audit/mutation/SUMMARY.md` (`tools/mutate/mutate.py`).

The deploy configs (`docs/portal9/deploy/portal9-deploy-config*.json`) are inputs and stay visible. Nothing under
`src/`, `test/` or `script/` is marked.
