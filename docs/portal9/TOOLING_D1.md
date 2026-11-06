# Tooling D1 (2026-10-10): owner-ruled deploy-tooling changes

Branch `portal9/deploy-tooling-d1`, cut from `portal9/delta-decided` (Delta D1 on `0105ca95`), base `6d54308`. M's rulings
of 2026-10-07/08 and the 2026-10-10 answers to the Step 0 questions. One commit per item, prefix `Tooling D1:`. No
`src/` change; nothing on the lock vault; no CREATE2 prediction, pin fixture, rehearsal fixture or bundle hash
regenerated. Not pushed; no PR.

## Items

| # | Item | Ruling | Commit | Files (main) | Tests |
|---|---|---|---|---|---|
| 8 | **PRICE-1** EURC and ARGUS TWAP-only | EURC, ARGUS: band 0, one TWAP pool; never a v4 route next to two TWAPs (runbook rule) | `adcd894` | `tools/deploy-config/measure.py` (ROUTES), configs and `test/ia/fixtures/j-*`, `script/Portal9ArcConstants.sol` (regenerated, `pricePools` 9 → 7), runbook §1, README | `test_arc_constants` (`test_price1_*`, M1/unknown-quote tests reworked); IA3 cases updated (not run) |
| 6 | **I9 follow-ups** | LineControl paused at construction | `5546429` | `script/Portal9SafeBundle.s.sol` (NatSpec), `script/Portal9PortalStage.sol` (message), `tools/portal9-eventscan/eventscan.py` | `test_eventscan` (`test_dex_factory_kind_corrected_is_extra`, `test_source_defaults`, refreshed `clean_logs.json`) |
| 1 | **I2** admit all seven quotes | XAUM and GBPA `admitAtDeploy` true; checker 5 → 7; no $10k / trade-count gate | `434e12d` | `measure.py` (`NOT_AT_DEPLOY = {}`), configs, ArcK, `script/CheckPortal9.s.sol:303` (`:334` at `59143672`: the `admittedCount == 7` check), runbook nonces (§3, §6) | `test_arc_constants` (`test_i2_*`), `test_eventscan`, `ArgusV6DeployConfig.t.sol` (`test_deployConfig_allSevenAdmitted`); ArgusV6DeployScripts / IA3 updated (not run) |
| 7 | **I5 / DEPLOY-17** floors | `priceReadGasCap` ≥ 150,000; every pool a TWAP with window ≥ 600 s | `0304971` | `arc_constants.py` (`floor_problems`, constants), `Portal9DeployBase._requireMeasuredPins` | `test_arc_constants` (`test_i5_*`), `ToolingD1GateFork` (`test_I5_*`) |
| 3 | **I9a** official RPCs only | ARC_RPC_URL, `rpc.mainnet.arc.io`, `rpc.drpc.mainnet.arc.io`; no rotation on 429 | `e265e02` | `tools/deploy-config/rpc.py`, `preflight.py`, `tools/portal9-deploy`, `tools/portal9-eventscan/{eventscan,scan}.py`, `measure.py`, configs, v4-pin, p8diff, p4b-crank-replay, portal8-baseline | `test_rpc` (`OfficialOnly`, 5), `test_preflight` (`test_I9a_*`), `test_portal9_deploy` (L12), `test_eventscan` (`test_I9a_*`, 2) |
| 5 | **I9c** stage B re-runnable | each one-shot skipped when it holds this config's value, refused when another | `a029de8` | `script/Portal9PortalStage.sol` (`_setOnce`, `_portalHoldsWiring`), runbook §8 | `ToolingD1GateFork` (`test_I9c_*`, 2), `test_portal9_deploy` (`test_I9c_portal_storage_layout`) |
| 9 | **DEPLOY-1..4** verify-batch + anchor sheet | decode every argument, no call to the Safe, five gas fields 0, owners/threshold from config (null: refuse), signers out of band | `029fcd6` | `tools/deploy-config/verify_batch.py` (new), `docs/portal9/deploy/portal9-safe-tx-anchors.json` (empty, pending regeneration), config `addresses.safeOwners` / `safeThreshold`, preflight, runbook §3.1 | `test_verify_batch` (11), `test_preflight` (`test_deploy1_4_*`, 2) |
| 4 | **I9b** freshness in the gate | refuse when `block.number − measuredAtBlock` > 170,000 | `d602772` | `Portal9DeployBase._requireFresh`, ArcK `MAX_MEASURE_AGE_BLOCKS` (preflight reads it) | `ToolingD1GateFork` (`test_I9b_*`) |
| 2 | **I6** gate verifies the Safe's creation | setup.to = 0, or the version's canonical SafeToL2Setup (pinned address + code hash); else refuse | `d418484` | `Portal9DeployBase._verifySafeCreation` (vm.rpc receipt + `vm.eth_getLogs`), ArcK `safeProxyFactories` / `safeToL2Setups`, test-harness overrides, `safe_creation.py` docstring | `ToolingD1GateFork` (`test_I6_*`, 3 then, 4 at `59143672` (audit round 2): both accepted cases on three real Arc creations, the IA-F3b PoC and variations refused), `test_arc_constants` (`test_i6_*`); Safe*Fork pass |
| 10 | **DEPLOY-5..8** treasury Safe | `0x1D79DF4e…767f` never team or buyback; add-on field null; runbook rules | `f489e1a` | ArcK `PORTAL8_TREASURY_SAFE`, `Portal9DeployBase._requireNonNull`, preflight, config `addresses.treasuryAddOn`, runbook §1 rows 6–7, §6.1, §7 | `test_preflight` (`TreasuryD58`, 2), `ToolingD1GateFork` (`test_DEPLOY5_8_*`) |
| 11 | **DEPLOY-9** paid RPC key | redact; report paths only | `af82179` | `scan.py` / `eventscan.py` (hosts only in logs and the committed report) | `test_rpc` (`NoKeysCommitted`, 2), `test_eventscan` |
| 12 | **DEPLOY-10..15** broadcasting | explicit gas; canary min-out; no CANARY_* / `_standIns` in production; HW wallet / keystore only; keeper stopped in 12.7; approved config hash | `fb2f551` | `Portal9DeployBase` (`_send`, `_gasLimitFor`, `_minOut`, `_requireProductionRun`, `_requireApprovedConfig`), stage scripts, `CanaryPortal9.s.sol` (`_quoteBuy`), `tools/portal9-broadcast` (new), `docs/portal9/deploy/portal9-deploy-config.approval.json` (sha256 null), runbook §3.0, rows 4, 5, 12.5, 12.7 | `ToolingD1GateFork` (`test_DEPLOY10/11/12/15_*`), `test_portal9_broadcast` (7) |

## Details worth knowing

- **Bundle 1 contents changed** (configure, `Portal9SafeBundle`): `admitQuote` 5 → 7 (XAUM, GBPA added) and
  `setPricePools` 4 → 6 (XAUM 1 pool, GBPA 1 pool); EURC's and ARGUS's `setPricePools` now send one TWAP pool each with
  band 0 (were TWAP + v4 spot, bands 25 and 500). 27 → 31 calls. The `pause()` first call is kept (idempotent; it
  re-pauses if the pauser unpaused in between). The Zap whitelist, venues, readers and DEX factories are unchanged (the
  UniV4SpotReader and the v4 venue stay deployed and registered; no route uses them). The canary grows to nine launch
  batches (7 quotes + 2 baskets), so the runbook's Safe nonces after 12.3 move by 2 (12.11 checks `--safe-nonce 14`).
- **I2:** the only place the tooling *enforced* the $10k window and trade-count tests was `measure.py NOT_AT_DEPLOY`
  (admission). Removed. Rule 2's $10k target still *proposes* windows and *flags* a pool whose ceiling misses it
  (advisory, never a refusal); XAUM (960 s) and GBPA (840 s) keep their measured windows.
- **I6 mechanics:** `vm.rpc` returns a receipt as an ABI-encoded tuple of its sorted JSON keys, which would break on
  any node that adds a field; the gate decodes only `blockHash` / `blockNumber`, then reads the block's logs with the
  typed `vm.eth_getLogs` and cross-checks every log's block hash against the receipt's (a mis-decode fails closed). The
  check is virtual only so test harnesses whose Safes are created in-process can skip it (marked TEST-ONLY); no script
  overrides it. `safe_creation.py` already applied the same two-case rule and still checks the full transaction.
- **I9a measurement (2026-10-10):** `rpc.mainnet.arc.io` serves 1,000-block `eth_getLogs`; `rpc.drpc.mainnet.arc.io`'s
  free plan refuses them (code 35), so it is second. The older tools (v4-pin, p8diff, p4b-crank-replay,
  portal8-baseline) got official defaults only; their own retry logic is unchanged.
- **DEPLOY-10:** measured that Foundry 1.7.1 sends a call's `{gas: N}` as the transaction's gas limit unchanged (no
  intrinsic added), so the limit includes an intrinsic upper bound.
- **DEPLOY-13:** `tools/portal9-deploy` stays keyless by design; the new `tools/portal9-broadcast` is the only broadcast
  path. Forge cannot see wallet flags, so a hand-typed `forge script --private-key` is not detectable on chain; it still
  refuses an unapproved config (DEPLOY-15) and overrides (DEPLOY-12). The runbook forbids hand-typed broadcasts.
- **DEPLOY-9 search:** no committed Portal 9 file holds a keyed RPC URL. Outside scope: `contracts-ark/tools/tools.test.mjs:1774`
  has an obvious placeholder (`…/v3/0123…cdef`); `docs/fee-processing/PRD.md` and `contracts-ark/VERIFICATION.md` have
  arc-scan explorer URLs with paths (the PRD is not to be edited). Untracked local files were not searched.

## Open items

- **Treasury add-on check pending: Potato to supply the full address and type (module or guard).** Partial address
  `0x2b02…500D`; config field `addresses.treasuryAddOn` is null; no check reads it yet.
- **Expected Safe owners and threshold** (`addresses.safeOwners` / `safeThreshold`): null until Potato supplies them;
  `verify_batch.py` refuses to run while null and the preflight lists them as missing.
- **Approved config hash** (`portal9-deploy-config.approval.json`): null until M approves the re-measured config.
- **`foundry.toml [rpc_endpoints]`** still names thirdweb and arc.drpc.org: **frozen file, owner to change at the next
  settings sign-off** (not edited; no tool reads it).
- The rehearsal config's `measuredAtBlock` is the R12b pin, so a rehearsal on an anvil fork of today's head now refuses
  at the gate's freshness check (I9b) until it is re-measured.

## Pending (not done here)

- **Vault-dependent pins:** DEPLOY-16 (lock-vault code-hash pins), the canary's `Locked` assertion, eventscan's
  treatment of `LockDeferred` (the vault is being redesigned).
- **Prediction regeneration:** the predicted addresses, the committed `.anvil` bundles and `.md` sidecars
  (`docs/portal9/deploy/portal9-safe-bundle-*.anvil.*`), the rehearsal log and the SafeTx anchor sheet are
  address-dependent and are **pending regeneration** (they still show the pre-D1 bundle: 27 calls, 5 quotes). **Done for
  the local `.anvil` set on 2026-10-12, session (ad)** (`91e262cc`: 31 calls, 7 quotes, 9 canary launches; the anvil
  anchor sheets `portal9-safe-tx-anchors{,-canary}.anvil.json`); the production files are deploy-day work.
- **ArgusV6DeployScripts.t.sol and IA3DeployChecks.t.sol on a larger machine:** both were updated for I2, PRICE-1, I6,
  I9b and DEPLOY-11 (seven quotes, nine launches, the new measured-pin cases, the TEST-ONLY creation overrides, the
  offline roll to `measuredAtBlock`, the quoted canary buy) but not run here (memory).

## Test runs (this machine: WSL, 8 GB + 12 GB swap; one forge command at a time)

| Run | Result |
|---|---|
| `python3 -m unittest discover -s tools/deploy-config -p 'test_*.py'` | 209 passed (was 174 at the base; pytest is not installed here, the READMEs use unittest) |
| `python3 -m unittest discover -s tools/portal9-eventscan/tests` | 36 passed (failed to import at the base: `DexFactoryKindCorrected` unclassified) |
| `arc_constants.py --check-sol` | matches |
| `forge build script` | ok, after every Solidity-touching item (3.5–7.5 min each) |
| `test/deploy/fork/ToolingD1GateFork.t.sol` (new) | 12 passed (13 since (ad)'s receipt-shape test; `test_I6_*` is 4 at `59143672`: audit round 2) |
| `test/deploy/fork/ArgusV6DeployConfig.t.sol` | 5 passed |
| `test/deploy/fork/SafeVersionsFork.t.sol` | 13 passed |
| `test/deploy/fork/SafeProxyCodeFork.t.sol` | 3 passed |
| `test/deploy/fork/SafeSetupDelegatecallFork.t.sol` | 4 passed |
| `test/deploy/fork/ArgusV6DeployScripts.t.sol` | **not run** (memory; run on a larger machine) |
| `test/ia/IA3DeployChecks.t.sol` | **not run** (memory; run on a larger machine) |

The other test files that import a script import only `HookSaltMiner.sol` / `MineHookSalt.s.sol`, which this branch
does not change; not run. `make ci` / `make test` not run (whole-project builds).
