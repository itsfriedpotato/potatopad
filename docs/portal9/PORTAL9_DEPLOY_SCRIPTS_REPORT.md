# Portal 9: deploy scripts (spec v2.18 §10, run R17)

- **Date:** 2026-10-03. **Run:** R17 (W1). **Spec:** `docs/portal9/ARGUS_PORTAL9_PRD_FINAL_v2.18_2026-10-03.md` (v2.18, 192,432 bytes, SHA-256 `5226c6c2…6662e`).
- **Branches** (nothing pushed):
  - `portal9/deploy-config`: `3c572d59` "Portal 9 deploy config: spec v2.18 applied" (Part A; its report is §11 of `PORTAL9_DEPLOY_CONFIG_PROPOSAL.md`).
  - `portal9/deploy-scripts`, created from `3c572d59`: the merge `2604331b`, then "Portal 9 deploy scripts (§10)".
- **Hard rules kept:** no deploy, no broadcast, no key. No script reads a key or takes one; `tools/portal9-deploy` refuses `--broadcast`, every wallet flag and every RPC flag. RPC use was read-only forks. `src/` and `foundry.toml` untouched. Nothing deleted. No other window's folder or branch written.

- **Run A23 (2026-11-03, session (am-19)): today's values.** The tag `portal9-audit-2026-11-03` on `cd2da081`; keeper `ca2af9d2`; site `5f82d00a`; `src/` identical to `3fe7f7b7`'s; predicted files `7b62a9ab…3943` (the line, unchanged) and `dbac925f…95fb4` (the add-on). **Added for after deploy day:** `tools/portal9-broadcast addon-deploy` over `tools/portal9-addon-deploy` (4 transactions, 3,674,598 gas **(2026-11-08: 3,914,857, signed limits 5,733,068, in the re-test round 9 rehearsal at `675734cb`, after round 8 moved the add-on; runbook §1 row 5)**; `--simulate` first; refuses a rehearsal config, raw key material, no or two wallet flags, a sender that is not `addresses.deployer`, and a deploy before stage B); `addon_batch.py` with `verify_batch.py` for the Safe steps (the band ceilings 4 hookless, 2 hooked; `setKeeper` takes the dedicated `addon.keeper`); `venues.py`; `measure.py --recorded-route`; `check` and the event scan `--after addon`. Runbook §6.8; rehearsed in §9 (A23): the deploy-day files are byte-identical to the committed `.anvil` set but for the named time- and price-dependent words.

## 1. Summary

- **Merged** W2's full line at **`0561ec9d`**, the first commit on `git log --first-parent portal9/p5-full-line` that contains both `f69791a2` and `f9b47bd8` (W2's p2b-baskets merge). Conflicts: docs lines only (§2). `make ci` on the merge: **524/524 tests, 107/107 on-chain MUSTs cited**, size gate OK.
- **Scripts** under `contracts-portal9/script/` plus one helper, `tools/portal9-deploy`. They cover CREATE2 prediction, the deploy in §10 step 3's order (two stages, §3.1), both Safe bundles, the read-only checker, and the Etherscan inputs. Every input comes from `docs/portal9/deploy/portal9-deploy-config.json`.
- **Fail closed (v2.18 Q6):** every entry point refuses while any of the six input addresses is null (they all are today), or while the Safe or lock vault has no code. Measured: each of the six scripts reverts `Portal9: config address safe is null - fill it before running` on the committed file.
- **Fork test** `test/deploy/ArgusV6DeployScripts.t.sol`: 5 tests, all pass, on Arc at 23,926,200 through Arc's real CREATE2 deployer `0x4e59…956c`.
  - Prediction == deployment for all 17 contracts.
  - Bundles applied by pranking the stand-in Safe. The checker passes, then reports exactly 1 mismatch after one tampered value.
  - One launch on each of the ~~five~~ **seven** quotes and on each standard basket, 10.60M–10.63M gas each (AF-71,
    2026-10-16: all seven quotes are admitted at deploy since Tooling D1 I2, M's I2 ruling; the R17 fork test of this
    summary ran five; **run A12, 2026-10-25: six at deploy, WETH admitted later by runbook §6.4, so the test launches
    on six quotes and two baskets; noted 2026-10-26, run A14; run A17, 2026-10-27: five, GBPA admitted later too, so
    five quotes and two baskets**).
  - ~~XAUM and GBPA are absent.~~ (XAUM and GBPA were absent at R17; both are admitted since Tooling D1 I2.)
- **Gas:** deploy **37,677,782** execution gas (stages A+B, 25 transactions). With an estimated ~3.45M intrinsic gas that is **~41.1M**. Bundle 1: 27 transactions, 2,008,555. Bundle 2: 2,934,858 (§6). **Corrected 2026-10-21 (run A7):** these are R17's; the final line measured **43,619,380 gas for 26 deploy transactions** (stage A 17, 38,232,544; stage B 9, 5,386,836; runs A6 / A6b), so fund the deploy key with ~50M (§5.1), and bundle 1 is **31 calls** (Tooling D1 I2); **bundle 1's 31 calls executed in 2,524,016 gas** and bundle 2's 6 in 2,884,576 (run A6's rehearsal, `portal9-rehearsal-log.anvil.txt`; corrected 2026-10-21, run A8).
- **Measured finding (shapes the procedure):** compiling with `--libraries` changes **every** contract's CBOR metadata hash, `ArgusV6LaunchMath`'s own included (`677df5f4…` linked vs `443e22ca…` plain). So the line is deployed from the plain build and only the Portal from the linked build (§3.1).

## 2. The merge

| | |
|---|---|
| Merged commit | `0561ec9d6b375a06f003354e610daf5a95af0c4e` "Merge portal9/p2b-baskets (P2b baskets, f9b47bd8) into portal9/p5-full-line" |
| Why that one | `git rev-list --first-parent 3a95c4e6..portal9/p5-full-line`: `0561ec9d` (both yes), `f7c8fd01`, `1ad9b812`. The first is W2's p2b merge; W2's later docs commits were not taken |
| Merge commit | `2604331b` (merge commit, no rebase/squash) |
| Conflicts | `docs/portal9/README.md` (lines 3, 6) and `REQUIREMENTS.md` (line 3): **the v2.18 text wins**. Everything else merged as a union: W2's report rows (P2a, P2b, P3, P3 fixes, P2/P3 integration, P4a/b/c, P4 integration) and its R-CR / R-ID / R-CTO / R-EX notes kept; our R-QR-3 / R-QR-4 v2.18 rows and the deploy-config row kept |
| `make ci` | green: 524 tests, 52 suites, 107/107 on-chain MUSTs, no `src/` contract ≥ 24,000 bytes |
| W2 fix commit needed | no |

Process note: I first resolved with `git checkout --ours`, which took our whole file and dropped W2's non-conflicting rows. I caught it in the diff against `0561ec9d` and redid the resolution before committing (`git checkout -m`, then only the conflict hunks). The committed merge differs from `0561ec9d` in those docs only by the three v2.18 lines and our rows.

## 3. The scripts

### 3.1 Two builds, two stages

- solc records `settings.libraries` in every contract's metadata. A build with `--libraries ArgusV6LaunchMath:<addr>` therefore changes every contract's CBOR hash, including the library's own: its address would depend on itself.
- R8's rule (the published standard JSON reproduces the Portal byte for byte) is kept like this:
  - **Stage A, plain build** (`out/`, the same build as CI): §10 step 3 items 1–11a. That is all 16 CREATE2 deploys except the Portal, the library included.
  - **Stage B, linked build** (`--libraries src/libraries/ArgusV6LaunchMath.sol:ArgusV6LaunchMath:<line.LaunchMath>`, kept in `out/linked` and `cache/linked`, both git-ignored): the Portal, the one-shot setters and `portal.wire`.
- Only the Portal has link references (checked over every artifact). The library's address depends only on its salt and plain init code, so it is known before anything else: **`0x4593414a298c0602eaaeb870720769b592f05331`** with the committed salt.
- Stage B refuses to run unless the build's library address equals the predicted one. In a plain build forge would auto-link elsewhere, and the script reverts with the exact flag to add.

### 3.2 Files

| File | What it does |
|---|---|
| `script/Portal9DeployBase.sol` | Loads the config (JSON `null` → `address(0)`, measured). `_requireNonNull`: offline, the six inputs plus fixed addresses. `_requireReady`: also chain id, code at the Safe, lock vault, CREATE2 deployer, PoolManager and PositionManager, and the deploy key is not a Safe owner (`getOwners`, when the Safe answers). `_lineSpec`: names, constructor args, init codes and CREATE2 addresses in §10 step 3 order; dependent args use earlier predictions. `_c2Deploy`: calls `0x4e59` and asserts address == prediction (skips if already deployed, for a re-run after a partial broadcast) |
| `script/Portal9PortalStage.sol` | Stage B core. The Portal init code (creation code linked to the library, plus `(deployer, PoolManager, PositionManager, UniversalRouter, LineControl, QuoteRegistry, FeeRouter)`), then the setters in order: `LaneExecutor.setPortal`, `IdentityClaims.wire`, `CreatorRegistry.wire`, `TakeoverDesk.wire`, Token/Parts/Hook `setPortal`, then `portal.wire(PortalWiring)` and `require(wired())`. Refuses unless every stage-A contract has code |
| `script/DeployPortal9Line.s.sol` | `PredictPortal9Line`: offline, prints the table and a `PORTAL9_PREDICTED_LINE` JSON line (addresses + constructor args). `DeployPortal9Line`: stage A under `vm.startBroadcast(deployer)`; if the predicted file exists it must agree |
| `script/DeployPortal9Portal.s.sol` | `Portal9LinkedBuild`: the link guard. `PredictPortal9Portal`: the Portal's address from the linked build. `DeployPortal9Portal`: stage B; this build's Portal prediction must equal the file's |
| `script/Portal9SafeBundle.s.sol` | `Portal9Bundles`: bundle 1 (configure) and bundle 2 (baskets) from the config, plus the Transaction Builder JSON. `Portal9SafeBundle`: prints both |
| `script/CheckPortal9.s.sol` | `Portal9Checker` + `CheckPortal9`: read-only. Logs each mismatch and reverts with the count (non-zero exit) |
| `tools/portal9-deploy` | Writes what forge cannot (`fs_permissions` is read-only and `foundry.toml` is frozen). `launchmath`, `predict` (writes `docs/portal9/deploy/portal9-predicted-addresses.json`), `bundle` (writes `portal9-safe-bundle-{configure,baskets}.json`), `etherscan [--verify]`. Offline only |
| `tools/deploy-config/measure.py` | Adds the config's `deploy` block (order, salts `keccak256("argus.portal9.v1:<name>")`, USDC, required lists). `--write` now keeps input addresses already filled. JSON regenerated from the cache, byte-identical on re-run |

### 3.3 Safe bundle 1 (configure), 27 transactions

**Corrected 2026-10-21 (run A7):** ~~**31 calls today**~~ ~~**29 calls since run A12 (2026-10-25: six quotes admitted at deploy, five `setPricePools`; EURC's carries two pools)**~~ **27 calls since run A17 (2026-10-27: five quotes admitted at deploy, four `setPricePools`; GBPA, like WETH, is admitted later)** (Tooling D1 I2: all seven quotes admitted at deploy and six `setPricePools`; the list
below is R17's, kept as written; runbook §3 step 6).

1. `LineControl.pause()`: **added by me, conservative** (Q1). Idempotent. Nothing in either bundle unpauses.
2. Price venues and readers: `setPriceReader` + `setPriceVenue` for v3 TWAP, Aero Lite TWAP and v4 spot (6 transactions); `setPriceReadGasCap(150000)`.
3. `admitQuote` for the five `admitAtDeploy` quotes, with `isUsd`, `minCrankRaw` and flags (ARGUS `FLAG_FEE_ON_TRANSFER`).
4. `setPricePools` for EURC, cirBTC, WETH and ARGUS: routes, windows, v2.18 floors and bands. (**Run A12:** for EURC
   (two pools, band 25), cirBTC, XAUM, ARGUS and GBPA; not WETH, which is not admitted at deploy. **Run A17:** for EURC
   (the v3 pool alone, band 0), cirBTC, XAUM and ARGUS; neither WETH nor GBPA.)
5. `setLaunchFee(0)`, `setTreasuryBps(3000)`, three `addDexFactory` calls.
6. QuoteRegistry and FeeRouter `setBasketFactory`.
7. Two `Zap.setPoolWhitelisted` calls.
8. `FeeRouter.setWallets(buyback, team)`.

Each transaction has value 0 and a `description` string.

- **Not in the bundle:**
  - The signer set: empty at deploy, a later Safe action.
  - The identity providers. IdentityClaims' constructor seeds `x` and `github` (DEC-5) and `addProvider` reverts `ProviderExists` on a repeat, so the checker asserts both instead (Q2).
  - No unpause.

**Bundle 2 (baskets):** per basket, `approve(BasketFactory, unit)` for each constituent, then `BasketFactory.create(...)`. 6 transactions. The Safe must hold one basket's worth of each constituent: 0.5 USDC + 0.444217 EURC, and 0.5 USDC + 31.10 ARGUS (Q6).

### 3.4 The checker

After bundle 1 (bundle 2 optional), it checks:

- **Addresses:** each line address is re-predicted from this build, equals the file and has code; the lock vault equals the config and has code; the Portal has code.
- **Wiring:** `wired()`; `portal()` on all seven bound contracts; the executor's vault and deployer; the PartsFactory's executor, PoolManager and PositionManager; the registry ↔ desk ↔ IdentityClaims links; the desk's router; both `basketFactory()` one-shots; Zap ↔ BasketFactory ↔ registry; `safe()` on the eight Safe-owned singletons; the pauser.
- **Config values against the file:** `launchFee`, `treasuryBps`, DEX factories and kinds, gas cap, readers and venues. Per quote: admitted, kind, `isUsd`, `minCrankRaw`, flags, decimals, pool count, band, window, floor, pool or v4 id. Also exactly five admitted, `buybackBps`, wallets, Zap whitelist, providers.
- **Baskets:** none, or exactly the file's (composition, admitted, symbol).
- **Not admitted:** every `admitAtDeploy: false` quote (XAUM, GBPA at R17; none after Tooling D1 I2; WETH since run A12;
  WETH and GBPA since run A17).
- **Paused:** `launchesPaused`.

On the fork: 0 mismatches after bundle 1 and after bundle 2; **exactly 1** after EURC's `minCrankRaw` is raised by 1 raw unit.

**IA-R3 (v2.24 §0.16: IA3-005, IA3-006, IA2-002 checker side).** The checker also checks:

- **The Safe** (IA3-005, the deploy gate's own checks, each logged): `getOwners()` answers (no silent skip) and excludes
  the deploy key; threshold ≥ 2; no module (`getModulesPaginated`); no guard (GuardManager's slot); slot 0 (the proxy's
  singleton) is one of the config's `safeChecks.singletons` (Safe v1.4.1, read from Arc); `VERSION()` is `1.4.1`.
  Since IA-F3 (IA-V-A V-A-02), check 13 also requires the Safe's **own** runtime code (`extcodehash`) to be the
  SafeProxy of its singleton's version (`safeChecks.proxyCodeHashes`). Without it, a contract that keeps a listed
  singleton in slot 0 and delegates to it, plus a one-key entry point, passed all 13 earlier checks
  (`SafeProxyCodeFork.t.sol`). Since IA-F3b, check 15 requires the Safe's `nonce()` to equal the number of Safe
  transactions expected by then: 0 at stages A and B, `PORTAL9_SAFE_NONCE` for the checker and the canary (`tools/portal9-deploy
  check --safe-nonce N`; unset fails). 15 checks in all.
- **What no on-chain check can see** (IA-F3b): `setup`'s `(to, data)` delegatecall can write a module or owner entry
  that `getModulesPaginated` / `getOwners` never list; such a Safe passes all 15 checks
  (`SafeSetupDelegatecallFork.t.sol`). So the Safe's **creation transaction** is verified off chain,
  `tools/portal9-deploy safe-creation` (§5.3 step 4), and check 15 proves nothing ran after it before stage B.
- **The Portal** (IA3-006): its CREATE2 address re-derived from the **linked** build, and its immutables (`deployer`,
  `poolManager`, `positionManager`, `universalRouter`, `lineControl`, `quoteRegistry`, `feeRouter`).
- **The router's basket factory** answers `isBasket(address(0)) == false` (IA2-002).
- **Every price-pool field:** `kind`, `reader`, `currentPriceOnly`, `quoteIsToken0`, `usdDecimals`, window, floor, and
  pool (TWAP: the pool, id 0; v4: the PoolManager and the id).
- **The desk settings** against `line.takeoverDesk`; **the signer set**: `signers()` equals `line.identitySigners.signers`
  (3, ascending), threshold 2, signing not paused. The signer set is empty at deploy, so **the checker fails until the
  Safe has set it** (§5.3 step 9 comes before step 10).
- **Each admitted quote's `symbolHash`** equals keccak256 of its config name; **the pauser** is neither the Safe nor a
  Safe owner (§7: a separate key).
- Still **not** checked (mappings are not enumerable; only events show them): the absence of anything extra (other
  admitted quotes, venues, readers, DEX factories, Zap pools).

Two entry points, because the plain and linked builds cannot meet in one compilation: `CheckPortal9` (plain: the line,
the config, the Safe) and `CheckPortal9Portal` (linked: the Portal re-derived). `tools/portal9-deploy check --rpc-url
"$ARC_RPC_URL"` runs both and fails if either does. The fork test's harness runs both halves in one build.

### 3.5 Etherscan inputs (`docs/portal9/deploy/etherscan/`; generated, not committed since v2.20 Q12)

- One `<Name>.standard-input.json` per contract (17).
- Each holds exactly the sources listed in that contract's build metadata, read from the checkout and checked against the metadata's keccak-256, with its settings. The Portal's input comes from the linked build and carries `libraries: {src/libraries/ArgusV6LaunchMath.sol: {ArgusV6LaunchMath: 0x4593…5331}}`.
- `index.json` lists the compiler, each input, the build it came from, the creation-bytecode SHA-256 and `constructorArgs`. These are **null until the addresses are filled** and `predict` has run; then `etherscan` writes them from the predicted file.
- **`--verify` ran: all 17 inputs recompile (solc 0.8.26, standard JSON) to creation bytecode identical to the build's, the Portal's to the linked build's** (14 min, via-IR). Nothing is submitted.
- Size: 18 files, 3,185,172 bytes (each input carries its v4 / OpenZeppelin sources). If that is too heavy for the repo, they can be generated at P7 instead (Q12).

## 4. Simulation commands (exact)

Machine: M's Mac, in `~/Desktop/"Agent Mac"/argus-portal9`. No key, no `--broadcast`.

```bash
# the fork test (stand-ins), ~1 min after a build
cd ~/Desktop/"Agent Mac"/argus-portal9/contracts-portal9 && forge test --match-path test/deploy/ArgusV6DeployScripts.t.sol -vv

# with the real config filled in (see §5), offline
cd ~/Desktop/"Agent Mac"/argus-portal9
tools/portal9-deploy launchmath
tools/portal9-deploy predict
tools/portal9-deploy bundle
tools/portal9-deploy etherscan --verify

# stage A simulated on a read-only fork (prints the 16 addresses and gas; nothing sent)
cd contracts-portal9 && forge script script/DeployPortal9Line.s.sol:DeployPortal9Line --fork-url "$ARC_RPC_URL" --sender <deployer>
# stage B cannot be simulated in a separate run before stage A is on chain (it refuses: no code at stage A);
# the fork test runs both stages in one process.
```

## 5. Draft command sequences

### 5.1 Inputs M or the Safe must supply

| Input | Where | Rule |
|---|---|---|
| Safe | `addresses.safe` | new Safe **v1.4.1 or v1.5.0** proxy, plain or L2 (its singleton in `safeChecks.singletons`, its `VERSION()` that singleton's `singletonVersions` entry; any other version is refused), no module, no guard, the module-guard slot empty (on every version, IA-R3c), fallback handler zero or the CompatibilityFallbackHandler of its version (`safeChecks.fallbackHandlers`), the singleton's and a non-zero handler's code hash equal to `safeChecks.singletonCodeHashes` / `fallbackHandlerCodeHashes` (IA-R3c), **its own code the SafeProxy runtime of its version** (`safeChecks.proxyCodeHashes`; so create it through that version's canonical SafeProxyFactory, `safeChecks.proxyFactories`, as the Safe UI does; IA-F3, V-A-02), threshold ≥ 2, neither the deploy key, the pauser, any `addresses.hotKeys` entry, nor a non-null `addresses.canaryTrader` / `keeper` an owner; every point checked by the gate and the checker (§10 step 1, IA3-005, IA-R3b, IA-R3c, IA-R3d, IA-F3). **IA-F3b: the team creates it itself, in the Safe UI on Arc, and the creation transaction does nothing else** (no other call batched with it, no "setup" module or transaction added in the UI); `nonce()` 0 until bundle 1 (check 15) |
| Safe creation transaction | `addresses.safeCreationTx` (committed `null`) | IA-F3b: the hash of the transaction that created `addresses.safe`, copied from the Safe UI or the explorer. `tools/portal9-deploy safe-creation` refuses while it is null, and refuses unless that transaction is exactly the Safe UI's creation (§5.3 step 4). IA-M2 (IA-F3b Q1): **every forge entry point** (both stages, their predictions, the bundles, both checkers, the canary) also refuses a config that sets `addresses.safe` with this field null, so a forgotten hash cannot reach stage A; forge only checks that it is recorded, `safe-creation` verifies it. `measure.py --write` keeps it |
| Pauser | `addresses.pauser` | a separate key; can only pause; not a Safe owner (the gate refuses it, IA-R3b Q3) |
| Deploy key | `addresses.deployer` | not the hot EOA; signs stages A and B only |
| Hot keys | `addresses.hotKeys` (a list; committed empty) | every EOA that signs operationally: the canary trader, keeper or crank keys, desk ops. ~~M fills it with the deploy addresses.~~ **Corrected 2026-10-21 (run A7):** **a Potato input** (runbook §1 row 13, "Other hot keys"; empty is allowed). None may be a Safe owner, null, or the Safe (the gate and the checker refuse; IA-R3c 3). The gate and the checker check `hotKeys` ∪ {`canaryTrader`, `keeper`} (each when non-null), so those two need not be listed; listing them too is harmless (IA-R3d 1). `measure.py --write` keeps it |
| Buyback / team wallets | `addresses.buybackWallet`, `teamWallet` | FeeRouter constructor + bundle 1 |
| ~~Lock vault~~ | ~~`addresses.lockVault`~~ | ~~Redbullish's, deployed and verified first (§10 step 3.4, DEC-4); must have code~~ **v2.30 (V5): removed.** The vesting vault is deployed in stage A with the line (spec v2.30 §10 step 3 item 4); the key is refused (`V5.md` §2.3) |
| Re-measured values (P7) | `tools/deploy-config/measure.py --block <head> --no-head --write`, approved by M (`--config <path>` for a file other than the mainnet config, IA-R3d 2) | v2.18 §0.10 |
| Basket funding | the Safe holds bundle 2's unit amounts | §3.3 |
| Signer set (3, threshold 2) | `line.identitySigners.signers` (3 addresses, ascending); the Safe calls `IdentityClaims.setSignerSet` with them **before** the checker, which requires them (§5.3 steps 9-10) | v2.14, IA3-006 |
| A funded deploy key | ~~about 41.1M gas of USDC (Arc gas) for 25 transactions~~ **Corrected 2026-10-21 (run A7):** **~50M gas of USDC** (Arc gas): the final line measured **43,619,380 gas for 26 transactions** (stage A 17, 38,232,544; stage B 9, 5,386,836; runs A6 and A6b, runbook §9), plus a 15% margin (runbook §1 row 5) | §6 (R17's figures) |
| Canary trader | `addresses.canaryTrader`: a team wallet M names (not the Safe, checked; not the deploy key). Null refuses at the canary (its scripts and `bundle --rpc-url`), not at the deploy stages. Non-null, it is a hot key: the gate and the checker refuse it as a Safe owner (IA-R3d 1) | v2.22 R17c Q5, IA-R3d |
| Keeper | `addresses.keeper`: the production keeper wallet, so the canary proves its real path (not the Safe, checked). Same null rule; same hot-key rule (IA-R3d 1) | v2.22 R17c Q5, IA-R3d |
| Canary funding | the treasury → the Safe: each canary seed (1 cent of each quote; the baskets' constituents for theirs) plus the trader's buys, which the Safe sends on in its canary-fund Safe transaction (~$2,940: 8 × $50 per launch at the live price + 5%, a basket's as constituents) | v2.21 R18 Q3, v2.22 R17c Q5 |

### 5.2 R18, the rehearsal (done; v2.20 §10 step 0)

Spec v2.20 replaced the testnet run with a local anvil fork of Arc mainnet. R18 ran it end to end on 2026-10-03; the
report is `PORTAL9_R18_REHEARSAL.md`:

- 325 transactions, all succeeded;
- the deploy is 41,158,760 gas over 25 transactions;
- the checker reported 0 mismatches;
- every quote and basket launched, cranked and claimed.

Re-run it with `tools/portal9-rehearsal all` (the node command is in the tool's header and the report's §2). Since
R17c (v2.21) it runs the canary as Safe transactions in the §5.3 order below (`PORTAL9_R18_REHEARSAL.md`, section
"R17c: canary as Safe transactions").

### 5.3 P7, Arc mainnet (updated after R18)

> **v2.30 (2026-10-12):** this section predates Tooling D1 I2 (it says seven canaries and nonces 10–12; the runbook's §3 table has nine and 12–15) and V5. The V5 changes are noted in place (steps 1, 12.1, 12.6, 12.11); the runbook (`deploy/DEPLOY_RUNBOOK.md` §3, §6) carries the current step list, including the Safe's canary dev-lock tokens and the OPEN USDC canary-buy quote.
>
> **Run A12 (2026-10-25, M's rulings of 2026-10-25; `audit/P9_AUDIT_FINAL_CHANGES.md` §4.16):** **six quotes at deploy
> and eight canaries.** WETH is not admitted at deploy (its only pool sat at 0.743x its floor at run A11's head
> 27,832,504; the Safe admits it later, runbook §6.4), and EURC prices from two TWAP pools (Aero Lite primary, Uniswap v3
> fee-500 `0x6fd5F2fb831940DcD61A98c5B3aCB7D8C6f3bFc1`, band 25). Bundle 1 is **29 calls** (6 `admitQuote`, 5
> `setPricePools`); the canaries are USDC, EURC, cirBTC, XAUM, ARGUS, GBPA, bUSDC-EURC, bUSDC-ARGUS at Safe tx nonces
> **3–10**, the fund at **11** (`nonce()` 12 at 12.5–12.7), the claims at **12** (`nonce()` 13 at 12.11), the unpause
> at **13** (`nonce()` 14 after). **Every count and nonce below is now read from the canary manifest**
> `portal9-canary-manifest.json` that `tools/portal9-deploy bundle --rpc-url arc --safe-nonce 3` writes at 12.2
> (`tools/portal9-deploy canary-manifest` prints the plan): a quote that cannot price at 12.2 refuses the build unless
> named in `--skip-unpriced <QUOTE>`, and a canary dropped after a revert (`canary-manifest --drop`, runbook §6.3)
> ~~shifts every later nonce down by one~~ (**run A21, T1: moves no nonce; its nonce is consumed by a Safe rejection**). ~~The nine-canary numbers below are kept as written for the record.~~ **Run A14
> (2026-10-26, AF-203):** the step bodies below now carry the eight-canary, manifest-driven values (the runbook says
> this section wins where they differ, runbook "What this is"); the nine-canary text stays struck through.
>
> **Run A17 (2026-10-27, M's rulings of 2026-10-27; `audit/P9_AUDIT_FINAL_CHANGES.md` §4.20):** **five quotes at deploy
> and seven canaries.** GBPA is not admitted at deploy either (its Aero Lite route pool drained to Aero's new CL factory
> `0x7F83235643181E440433400a027618Cd50879751`, run A16b; the Safe admits it later, runbook §6.4), and EURC prices from
> the Uniswap v3 fee-500 pool alone (band 0). Bundle 1 is **27 calls** (5 `admitQuote`, 4 `setPricePools`); the
> canaries are USDC, EURC, cirBTC, XAUM, ARGUS, bUSDC-EURC, bUSDC-ARGUS at Safe tx nonces **3–9**, the fund at **10**
> (5 transfers; `nonce()` 11 at 12.5–12.7), the claims at **11** (`nonce()` 12 at 12.11), the unpause at **12**
> (`nonce()` 13 after), as the rehearsal's manifest gives them (runbook §9 (A17)). The step bodies below carry these
> values; the eight-canary values stay struck through.
>
> **Run A20 (2026-10-28, M's decision of 2026-10-28; `audit/P9_AUDIT_FINAL_CHANGES.md` §4.23, register DR-C-112):**
> one Safe transaction after the unpause, **step 11a** below: `LineControl.addDexFactory(0x7F83235643181E440433400a027618Cd50879751, 2)`
> by hand in the Safe UI at Safe tx nonce **13** (`unpause.nonceAfter`), so the Safe's `nonce()` is **14** at the end.
> Nothing before the unpause changes.
>
> **Run A21 (2026-10-30, M's decision of 2026-10-30; `audit/P9_AUDIT_FINAL_CHANGES.md` §4.24, register DR-C-113):** a
> second Safe transaction after the unpause, **step 11b** below: `QuoteRegistry.setPriceVenue(0x7F83235643181E440433400a027618Cd50879751,
> bytes32("AERO_LITE_TWAP"), true)` (the runbook's §6.7 batch, `venues.py` + `verify_batch.py`) at Safe tx nonce **14**,
> so the Safe's `nonce()` is **15** at the end. Both steps are in the canary manifest's plan (`dexFactory`,
> `priceVenue`): their nonces are read there.
>
> **AF-12 (P9 audit final changes, run A, 2026-10-16; `R2 J4`, ruled "fix all"): rewritten in place against the
> current line and nonce plan.** Nine canaries (seven quotes, two baskets; Tooling D1 I2) at Safe tx nonces 3–11
> (`nonce()` 4–12 after each), the canary-fund at 12, the claims at 13, the unpause at 14 (`nonce()` 15); the EURC
> canary carries the partial dev lock (V5); every broadcast goes through `tools/portal9-broadcast` (Tooling D1
> DEPLOY-10..15); every RPC is the `arc` / `arc2` alias, the URLs in the environment only (AF-13, runbook §3 "Shell
> setup"); 12.5's USDC-moving buys and 12.7's cranks run from the keeper's driver (AF-10); a freshness extension and
> bounds on re-measured values (AF-11, AF-91, runbook §3.2); a canary batch that reverts after a canary launched:
> runbook §6.3 (rewritten, AF-12). Superseded text is struck through, not deleted.

Machine: M's Mac, a **fresh clone** at the commit being deployed (step 1). **M runs every broadcast with the deploy
key's wallet flag; an agent never does.** `--slow` waits for each receipt.

**`forge clean` once, then a `foundry.toml` assert before every build** (IA-R3c, M's answer to IA-R3b Q1; it
replaces IA-R3b's "`forge clean` before every build", which cost about 2 hours of compiling on deploy day).

- **`forge clean` runs once**, in `contracts-portal9`, right after the fresh clone (step 1). It runs again **only after
  a `foundry.toml` change**, and a `foundry.toml` change after the audit commit is itself a stop (below).
- **Before each command below that builds**, in `contracts-portal9`, assert that `foundry.toml` is unchanged from the
  audit commit:

  ```bash
  git diff --quiet "$AUDIT" -- ':/contracts-portal9/foundry.toml' || { echo "foundry.toml differs from the audit commit $AUDIT: STOP"; false; }
  ```

  **PH-2 (pre-handoff review 2026-10-06 (h)):** the pathspec is rooted at the repository top (`:/`), so the line means
  the same file from any directory. The earlier `-- foundry.toml` named no file when run from the repository root,
  where `tools/portal9-deploy` runs, and exited 0 whatever `foundry.toml` held (measured). `tools/portal9-deploy` now
  also checks this itself: with the production config it refuses unless `AUDIT` is exported and the checkout equals
  it in `contracts-portal9/{foundry.toml,src,script,lib}`, `tools/portal9-deploy` and `tools/deploy-config` (no
  untracked files there, every `lib/` submodule at its recorded commit), and unless `forge config --json` resolves
  the frozen compiler settings (PH-1: any `FOUNDRY_*` override or global foundry.toml is refused).

  It must exit 0. The commands that build: every `tools/portal9-deploy` subcommand (each runs `forge build` or
  `forge script`), each `forge script` of steps 4, 5 and 12 (each simulation and each broadcast), and the checker
  (steps 10 and 12.11). `$AUDIT` is the audited commit (step 1). The diff compares the working tree with that commit,
  so it still holds after step 1 commits the filled config. If it fails, the build would not be the audited build:
  stop, and do not `forge clean` past it. Only a deliberate, re-audited settings change continues, with a new
  `$AUDIT` and a `forge clean` first.
- **Why** (measured in IA-R3, `audit/IA_R3_REPORT.md`, "The cache caveat"): after the one-line `foundry.toml` change
  `auto_detect_remappings = false`, `forge build` printed "No files changed, compilation skipped", and `out/` kept the
  old artifacts, built with 15 remappings, while `forge config` resolved 8. Forge's cache did not see a settings
  change, so a build can silently be the previous one. A fresh clone has no `out/` or `cache/`, so only a settings
  change after it can bring that back, and the assert catches that. A cold build of this tree took 874 s (305 files)
  in IA-R3.

1. **A fresh clone at the audit commit, then the inputs** (§5.1):
   - `git clone` the repository into a new directory, `export AUDIT=<the audited commit>` (**corrected 2026-10-21
     (run A10):** the full 40-hex commit hash: `audit_problems` in `tools/portal9-deploy` refuses a tag name, a
     branch or a short hash (`tools/portal9-deploy:305-306`); today's value: `67caa621fed53c2586a66d9d6df3e415ba30d76e`,
     the commit of the hand-off tag `portal9-audit-2026-10-21`, ~~subject to the external audit (if it needs changes,
     `$AUDIT` is the commit it signs off)~~ (round 8: there is no external audit, below); **run A13 (2026-10-25):** the commit of **`portal9-audit-2026-10-25`**,
     `git rev-parse portal9-audit-2026-10-25^{}`, the tag whose `script/` and `tools/deploy-config` carry runs A12 and A13; **run A14 (2026-10-26):** the commit of **`portal9-audit-2026-10-26`**, `export AUDIT=$(git rev-parse portal9-audit-2026-10-26^{})`, whose `tools/deploy-config` carries the preflight's `--safe-nonce` (AF-202); **run A17 (2026-10-27):** the commit of **`portal9-audit-2026-10-27`**, `export AUDIT=$(git rev-parse portal9-audit-2026-10-27^{})`, whose `script/` and `tools/deploy-config` carry GBPA out at deploy and EURC on its v3 pool alone; **run A18 (2026-10-28):** the commit of **`portal9-audit-2026-10-28`**, `export AUDIT=$(git rev-parse portal9-audit-2026-10-28^{})`, whose `tools/deploy-config` carries the post-deploy venue path and the official host's limits (the deploy itself unchanged); **run A21 (2026-10-30), today's value in run A22 (2026-10-31), superseded by round 8:** the commit of ~~**`portal9-audit-2026-10-30`**, `8cabeeb58ea7f83f965c696b1e3e92e670c5ac6a`~~ `portal9-audit-2026-10-30`, `export AUDIT=$(git rev-parse portal9-audit-2026-10-30^{})`, whose `script/` and tools carry run A21's T1–T6 (the drop by rejection, step 12.11b, the post-unpause stage), with keeper `3a5500ec` (run B17) and site spec `baa158d0` (run C8); the hash is never written into the tagged commit itself); **Today's value (round 8, the owner's ruling of 2026-11-05: there is no external audit; the internal review rounds are the audit, and `$AUDIT` is the commit they signed off): the commit of the hand-off tag `portal9-audit-2026-11-03`, `cd2da081a2493f3f76e290d8a9a8801221f89572`: `export AUDIT=$(git rev-parse portal9-audit-2026-11-03^{})` (AF-48 closed). That commit is the tree the tools accept. Any code change after it (round 8's fixes on `fix/r8-tools` and the add-on's branch change audited paths) makes every tool refuse until the next review round re-tests it and its commit becomes `$AUDIT`; read "after the external audit" anywhere in this report and the runbook as "after the next review round"**) and
     `git checkout "$AUDIT"` (detached; never reuse a checkout that has built before: its `out/` and `cache/` may
     predate a settings change, as above), then `git submodule update --init --recursive` and
     `cd contracts-portal9 && forge clean` (the one `forge clean`; keep `AUDIT` set in this shell for every assert);
   - the team creates the Safe in the Safe UI on Arc (§5.1: nothing else in that transaction) and records its
     creation transaction hash in `addresses.safeCreationTx` (IA-F3b);
   - fill the six addresses in `docs/portal9/deploy/portal9-deploy-config.json` (the Safe and the lock vault must have code; **v2.30:** five, the lock vault input is gone and the vault is a stage-A contract),
     and `canaryTrader` and `keeper` (v2.22 R17c Q5; only step 12 needs them, and it refuses while either is null),
     and **AF-13:** the paid node's host in `rpc.paidNodeHosts` (host only; `ARC_RPC_URL` on any other non-official
     host is refused);
   - re-measure at the head: `tools/deploy-config/measure.py --block <head> --no-head --write`;
   - ~~M approves the diff; commit.~~ **AF-91:** `python3 tools/deploy-config/remeasure.py diff --against <the
     committed config>`, M reads it, then `python3 tools/deploy-config/remeasure.py approve --by M --baseline <the
     committed config> [--accept <path> ...]` (a pinned value outside its band needs M's `--accept`); commit the
     config and the approval file. A deploy that later runs past 170,000 blocks: runbook §3.2 (AF-11). **Run A14
     (2026-10-26, AF-202):** after bundle 1 (the Safe's `nonce()` 1 or more) the extension is `remeasure.py extend
     --rpc-url arc`, `remeasure.py approve --by M --extension` (AF-110), then `preflight.py --rpc-url arc --rpc-url-2
     arc2 --safe-nonce <nonce()>`: the preflight expected `nonce()` 0 whatever the approval said, so until run A14 the
     extension could not pass it; `--safe-nonce N` above 0 is accepted only with an extension approval beside the
     config, and the live `nonce()` must equal N exactly (every other check unchanged).
   - Unset `PORTAL9_CONFIG` / `PORTAL9_PREDICTED`.
2. **Rehearse the filled config** (optional, R18 Q6): a copy as `portal9-deploy-config.anvil.json` with the head as the
   pin, then `tools/portal9-rehearsal all` (**AF-17:** `--fresh all` for a second run in the same checkout).
3. **Offline:** **Assert `foundry.toml` first** (the `git diff --quiet "$AUDIT"` line above; exit 0) before each of the three.
   - `tools/portal9-deploy predict`
   - `tools/portal9-deploy bundle` (the two batch files plus their `.md` notes; the canary batches come later, step 12.2)
   - `tools/portal9-deploy etherscan --verify` (generated, not committed, v2.20 Q12)
4. **Stage A**, simulate then broadcast. **Assert `foundry.toml` first** (the `git diff --quiet "$AUDIT"` line above; exit 0) before each `forge script`.
   - **First, the Safe's creation transaction (IA-F3b), FAIL CLOSED:**
     `tools/portal9-deploy safe-creation --rpc-url arc` must exit 0 and print `Safe creation verified`.
     It refuses while `addresses.safeCreationTx` is null, and unless that transaction is the Safe UI's creation of
     `addresses.safe` and nothing else: `createProxyWithNonce` on its version's canonical SafeProxyFactory, a listed
     singleton, `setup`'s delegatecall none or exactly `SafeToL2Setup.setupToL2(<SafeL2>)`, the handler zero or its
     version's, payment 0, `ProxyCreation` naming the Safe, and no other log from the Safe or any other contract. A
     refusal is a stop: do not run stage A; create a new Safe (§5.1) and start again from step 1. No on-chain check
     replaces this one (§3.4).
   - Stage A and stage B also require the Safe's `nonce()` to be **0** (gate check 15): the Safe executes nothing
     before bundle 1, so its storage is exactly what the verified creation wrote.
   - ~~`cd contracts-portal9 && forge script script/DeployPortal9Line.s.sol:DeployPortal9Line --rpc-url "$ARC_RPC_URL" --sender <deployer>`~~
     **Since Tooling D1 (DEPLOY-10..15) and AF-13:** `tools/portal9-broadcast stage-a --rpc-url arc --sender <deployer>
     <wallet flag> --simulate`
   - then the same without `--simulate` (it adds `--broadcast --slow`).
   - ~~16 transactions, 35.6M gas.~~ 17 transactions since V5 (the vesting vault), 38.2M gas in the V5 rehearsal.
5. **Stage B**, simulate then broadcast. **Assert `foundry.toml` first** (the `git diff --quiet "$AUDIT"` line above; exit 0) before each `forge script`.
   - ~~`forge script script/DeployPortal9Portal.s.sol:DeployPortal9Portal --libraries … --rpc-url "$ARC_RPC_URL" --sender <deployer>`~~
     **Since Tooling D1, R2-T-3 and AF-13:** `tools/portal9-deploy prewire --rpc-url arc` (read-only; AF-61: it also
     refuses a vault at the PoolManager, the PositionManager, the FeeRouter or the predicted Portal), then
     `tools/portal9-broadcast stage-b --rpc-url arc --sender <deployer> <wallet flag> --simulate` (it links the
     predicted `LaunchMath` and runs the pre-wire check again)
   - then the same without `--simulate`.
   - 9 transactions, 5.6M gas.
   - It ends with `portal.wire` (R-POR-11). No quote is admitted yet, so no launch can start; launches are paused from
     `LineControl`'s construction anyway (Delta D1 I9; AF-14).
6. **Bundle 1:**
   - the Safe loads `portal9-safe-bundle-configure.json` in the Transaction Builder (its checksum validates);
   - the signers check it against `portal9-safe-bundle-configure.md`;
   - execute: ~~27 transactions~~ **31 calls** in one batch (corrected 2026-10-21, run A7: 31 since Tooling D1 I2, as
     the generated `portal9-safe-bundle-configure.md` says), ~~~2.8M gas~~ **2,524,016 gas** measured in run A6's
     rehearsal (corrected 2026-10-21, run A8). `pause()` comes first.
7. **Fund the Safe** for bundle 2: 1.0 USDC, 0.444217 EURC, 31.10 ARGUS (from the treasury, v2.20 Q6; each test transfer returns to the Safe).
8. **Bundle 2:** `portal9-safe-bundle-baskets.json`, 6 transactions, ~3.1M gas.
9. **Signer set:** the Safe calls `IdentityClaims.setSignerSet(<line.identitySigners.signers>, 2)` (3 signers,
   ascending; IA3-006 moved this before the checker).
10. **Checker (both builds):** **Assert `foundry.toml` first** (the `git diff --quiet "$AUDIT"` line above; exit 0), then `tools/portal9-deploy check --rpc-url arc --safe-nonce 3` must print `Safe creation verified` and then `Portal9 check passed`
    twice (plain build: the line, the config, the Safe, the signer set; linked build: the Portal re-derived). R18
    measured 158 checks before IA-R3 added the Safe, the Portal's immutables, every price-pool field, the desk and
    the signer set.
    **The Safe-transaction count (IA-F3b, gate check 15).** `--safe-nonce` is the number of Safe transactions executed
    so far, which the Safe's `nonce()` must equal exactly. Each Transaction Builder batch is ONE Safe transaction
    (MultiSendCallOnly). From this section: steps 1-5 none (0, also enforced at stages A and B); step 6 bundle 1 (1);
    step 7 is a transfer *to* the Safe (none); step 8 bundle 2 (2); step 9 the signer set (3). So **3 at step 10 and
    step 12.2**; ~~step 12.3's seven canary files (10) and step 12.4's fund (**11 at steps 12.5-12.7**); step 12.8's
    claims (**12 at step 12.11**).~~ ~~**AF-12 (nine canaries since Tooling D1 I2):** step 12.3's nine canary files at
    Safe tx nonces 3–11 (`nonce()` 12 after them), step 12.4's fund at nonce 12 (**13 at steps 12.5–12.7**), step 12.8's
    claims at nonce 13 (**14 at step 12.11**), the unpause at nonce 14 (`nonce()` 15).~~ ~~**Run A14 (2026-10-26, AF-203;
    eight canaries since run A12, every value from the canary manifest):** step 12.3's eight canary files at the
    manifest's `canaries[].safeTxNonce` (Safe tx nonces 3–10; `nonce()` 11 after them), step 12.4's fund at
    `fund.safeTxNonce` 11 (**`fund.nonceAfter` 12 at steps 12.5–12.7**), step 12.8's claims at `claims.safeTxNonce` 12
    (**`claims.nonceAfter` 13 at step 12.11**), the unpause at `unpause.safeTxNonce` 13 (`unpause.nonceAfter`, `nonce()` 14);~~
    **Run A17 (2026-10-27; seven canaries, every value from the canary manifest):** step 12.3's seven canary files at
    the manifest's `canaries[].safeTxNonce` (Safe tx nonces 3–9; `nonce()` 10 after them), step 12.4's fund at
    `fund.safeTxNonce` 10 (**`fund.nonceAfter` 11 at steps 12.5–12.7**), step 12.8's claims at `claims.safeTxNonce` 11
    (**`claims.nonceAfter` 12 at step 12.11**), the unpause at `unpause.safeTxNonce` 12 (`unpause.nonceAfter`, `nonce()` 13);
    **run A20:** then step 11a's `addDexFactory` at `unpause.nonceAfter` 13 (`nonce()` ~~**14** at the end~~ 14);
    **run A21:** then step 11b's `setPriceVenue` at `priceVenue.safeTxNonce` 14 (`nonce()` **15** at the end);
    a skipped canary (at the build, before anything is signed) compacts the plan; ~~a skipped or dropped canary shifts
    every later nonce down by one~~ **a dropped canary moves no nonce (run A21, T1): its nonce is consumed by a Safe
    rejection and the claims batch is rebuilt at its same nonce (runbook §6.3 step 5)**. AF-93: from `--safe-nonce 2` on,
    the checker refuses zero baskets. Add one for every rejection the Safe executes (§5.4 burns a nonce this way), and record
    each in the session log. A Safe transaction that reverts as a whole uses no nonce. A mismatch is a stop: find the
    unexpected Safe transaction in the Safe's history before anything else.
    **Then the event scan, `--stage configured`** (IA3-006's "nothing extra"; `tools/portal9-eventscan/README.md`; M's
    answers at IA-M2). The checker confirms what the config names; only the logs show what else was added. Read-only
    (`eth_chainId`, `eth_blockNumber`, `eth_getLogs`), no key. `<A>` is stage A's first block (Foundry's broadcast record,
    README). Take `TO=$(cast block-number --rpc-url arc)` **after** the checker passed, then run it **twice,
    against two different RPCs** (`arc`, i.e. `ARC_RPC_URL`, and `arc2`, a second, independent endpoint in
    `ARC_RPC_URL_2`; AF-13), with the same `--to-block`:
    `python3 tools/portal9-eventscan/eventscan.py --from-block <A> --to-block "$TO" --stage configured --rpc-url arc --report docs/portal9/deploy/portal9-eventscan-step10-rpc1.json`
    and the same with `--rpc-url arc2 --report docs/portal9/deploy/portal9-eventscan-step10-rpc2.json`.
    Each must print `Portal9 eventscan CLEAN`, and the two reports' `logs.total` must be equal (one RPC that omits
    logs cannot be detected from itself). Any difference, or unequal totals, is a stop before the canary spends
    anything. **Commit both reports on deploy day.**
11. **Verify:** submit the Etherscan inputs ~~and Sourcify~~; byte-match (§10 step 5; AF-75: Sourcify dropped, the
    Etherscan team takes over verification after a one-time handover, DR-OPS-13).
12. **The canary, all while launches stay paused** (v2.22 §10 step 6, R18 Q1, R17c; updated in R17d). Launches open
    to the public only at step 12.11. `<lc>`, `<portal>`, `<registry>`, `<desk>` are the predicted LineControl, Portal, CreatorRegistry and
    TakeoverDesk. Check `cast call <lc> "launchesPaused()(bool)" --rpc-url arc` prints `true` before and
    after every Safe transaction of this step except the last.
    1. **Fund the Safe** (from the treasury; **v2.30:** also the EURC canary's opening buy, one $50 buy of EURC at the live price, before step 12.2, whose dry run refuses otherwise; runbook 12.1): the seeds and the baskets' constituents for theirs (a few cents in all;
       the batches approve exactly `maxSeedQuote`), and the trader's buys, which the Safe passes on in step 12.4 (the
       totals are in `portal9-safe-bundle-canary-fund.md` once step 12.2 has written it).
    2. **Write the canary batches** (read-only, nothing sent; after the checker, while paused). **Assert `foundry.toml` first** (the `git diff --quiet "$AUDIT"` line above; exit 0), then
       `tools/portal9-deploy bundle --rpc-url arc --safe-nonce 3`. It refuses while `addresses.canaryTrader` or
       `addresses.keeper` is null. It writes `portal9-safe-bundle-canary-<name>.json` per admitted quote and standard
       basket (~~USDC, EURC, cirBTC, WETH, ARGUS, bUSDC-EURC, bUSDC-ARGUS~~ ~~**nine since Tooling D1 I2:** USDC, EURC,
       cirBTC, XAUM, WETH, ARGUS, GBPA, bUSDC-EURC, bUSDC-ARGUS~~ ~~**eight since run A12 (run A14, 2026-10-26): USDC, EURC,
       cirBTC, XAUM, ARGUS, GBPA, bUSDC-EURC, bUSDC-ARGUS, the manifest's `canaries[]`; no WETH canary**~~ **seven since run
       A17 (2026-10-27): USDC, EURC, cirBTC, XAUM, ARGUS, bUSDC-EURC, bUSDC-ARGUS, the manifest's `canaries[]`; no WETH or
       GBPA canary**; **AF-93:** each file's `meta.portal9PredictedSha256`
       names the predicted file it was built from), `portal9-safe-bundle-canary-fund.json` and
       `portal9-safe-bundle-canary-claims.json`, each with its `.md`. Each canary file is ONE Safe transaction of **5
       calls** (v2.22 §10 step 6): `approve(Portal, maxSeedQuote)` → `LineControl.unpause()` → `Portal.launch` (the
       Safe is the creator and payout wallet, hook salt mined for the Safe, default canary parameters, no opening buy)
       → `LineControl.pause()` → `approve(Portal, 0)` (R17c Q2: the Safe keeps no allowance to the Portal). **V5: the
       EURC canary** approves `maxSeedQuote + openingBuyQuote` and its `launch` makes a $50 opening buy for the Safe
       with `DevLock(5,000, 1 day, 1 day, 7)` and `minTokensOut` = the dry run's output less 1%. A basket's
       file (**8 calls** for two constituents) first approves its constituents for exactly what minting `maxSeedQuote`
       pulls and mints those basket units (the Safe holds none after bundle 2); its reset is on the basket token, and
       the spare basket units (≤ the tolerance) stay with the Safe. `maxSeedQuote` is the seed read at the live price
       plus **5%** (`CANARY_SEED_TOLERANCE_BPS`, default 500, v2.22 R17c Q1): mainnet signing takes hours, and the seed
       is one cent, so it costs at most 0.05 cents per launch. R17c measured why not the seed exactly: the TWAP-priced
       seeds moved by one raw unit within minutes on a static fork, and the EURC batch reverted `SeedTooExpensive`. If
       the price rises more than 5% before execution, the whole Safe transaction reverts and nothing changes;
       regenerate and re-sign. Each launch's deadline is 7 days from the read block (`CANARY_DEADLINE_SECONDS`).
       The canary-fund file is ONE Safe transaction of one `transfer(canaryTrader, amount)` per token (~~5: USDC, EURC,
       cirBTC, WETH, ARGUS~~ ~~7 since Tooling D1 I2: the seven quotes~~ ~~**6 since run A12 (run A14, 2026-10-26): USDC, EURC,
       cirBTC, XAUM, ARGUS, GBPA**~~ **5 since run A17 (2026-10-27): USDC, EURC, cirBTC, XAUM, ARGUS**; the baskets' constituents are among them): for each quote, 8 × $50 at the live price
       (`QuoteRegistry.priceUsd`), rounded up, plus the same 5%; for each basket, 8 × the constituents that minting one
       buy's basket units pulls, plus 5%. Its `.md` gives the per-launch breakdown of each amount.
    3. **The Safe executes the ~~seven~~ ~~nine~~ ~~eight~~ seven canary files** (~~Safe tx nonces 3–11~~ ~~Safe tx nonces
       3–10 (run A14)~~ **Safe tx nonces 3–9, each at its manifest `safeTxNonce`; run A17, 2026-10-27**), one Safe transaction each (fork
       test: 10.66M–10.69M gas for a quote's 5 calls, 10.83M for a basket's 8; the final rehearsal, 11.21–11.75M; under
       Arc's 30M block; MultiSendCallOnly v1.4.1). A batch that reverts after an earlier canary launched: runbook §6.3. Between them
       launches are paused, anyone else's `launch` reverts `LaunchesPaused`, and after each
       `cast call <quote or basket> "allowance(address,address)(uint256)" <safe> <portal> --rpc-url arc`
       prints `0`.
    4. **The Safe funds the trader:** it executes `portal9-safe-bundle-canary-fund.json` (one Safe transaction, ~124k
       gas in the fork test), still paused. The trader needs nothing else from the Safe: its Permit2 approvals are its
       own, inside each buy (`CanaryPortal9Trade`). On Arc the trader's gas is paid in USDC, from the same balance as
       its USDC buys; the 5% on the USDC amounts (~$40) covers it (question 1 of the R17d report), or M sends the
       trader a little extra USDC.
    5. **Canary trades** by `addresses.canaryTrader` (the script refuses any other sender), 8 rounds at least one block
       apart, after the hook's 3-second window. **Assert `foundry.toml` first** (the `git diff --quiet "$AUDIT"` line above; exit 0) before each run:
       ~~`PORTAL9_SAFE_NONCE=11 CANARY_CREATOR=<safe> forge script script/CanaryPortal9.s.sol:CanaryPortal9Trade --rpc-url "$ARC_RPC_URL" --sender <canaryTrader> --broadcast --slow <wallet flag>`~~
       **Since Tooling D1, AF-10 and AF-13:** `tools/portal9-broadcast canary-trade --rpc-url arc --sender
       <canaryTrader> <wallet flag> --safe-nonce 11` (~~13~~ ~~12, run A14~~ **run A17, 2026-10-27: the manifest's
       `fund.nonceAfter`, 11 with seven canaries**) ($50 per buy at the live price through Arc's UniversalRouter,
       6-field v4 struct, each buy's minimum out its quote less 1%; only `launch` is paused, I-13). On Arc it buys the
       ~~six~~ ~~five~~ **four** canaries whose buy moves no Arc USDC (EURC, cirBTC, XAUM, ARGUS; no WETH canary since run A12,
       no GBPA canary since run A17) and lists the other three (`PORTAL9_CANARY_KEEPER_BUY`: USDC,
       bUSDC-EURC, bUSDC-ARGUS) ~~, which the keeper's driver buys (runbook 12.5)~~: forge's gas dry run cannot execute
       Arc USDC's precompile. **AF-18 (M, 2026-10-17):** those three are bought by `tools/portal9-broadcast
       canary-trade-usdc --rpc-url arc --sender <canaryTrader> <wallet flag>` (cast against the node: the same 8 rounds
       one block apart, the same minimum out, wallet rule and approved-config check; runbook 12.5 (b)).
    6. **Wait for the references** (**Assert `foundry.toml` first** (the `git diff --quiet "$AUDIT"` line above; exit 0) before each run): `PORTAL9_SAFE_NONCE=11 CANARY_CREATOR=<safe> forge script script/CanaryPortal9.s.sol:CanaryPortal9Status --rpc-url arc`
       (read-only; ~~AF-12: nonce 13, not 11~~ **run A17, 2026-10-27: `PORTAL9_SAFE_NONCE` = the manifest's `fund.nonceAfter`,
       11 with seven canaries (12 with eight, run A14); read it from the manifest, never a constant**) until
       `PORTAL9_CANARY_CONVERGED N/N`, N = the manifest's `counts.canaries` (**7/7** since run A17; ~~8/8~~, ~~9/9~~, ~~7/7~~ at R17). Its `PORTAL9_CANARY_TOKEN <name> <token> <creator> <payee>`
       lines must show the Safe twice. **v2.30:** plus one `PORTAL9_CANARY_DEVLOCK <name> <token> <id> <amount> <released> <firstUnlock>` line (the EURC canary's dev lock; checked by the script; runbook 12.6).
    7. **Every lane cranked by the keeper** ~~(`addresses.keeper`; the script refuses any other sender; …): `PORTAL9_SAFE_NONCE=11 CANARY_CREATOR=<safe> forge script script/CanaryPortal9.s.sol:CanaryPortal9Crank --rpc-url "$ARC_RPC_URL" --sender <keeper> --broadcast --slow <wallet flag>`.~~
       **AF-10 (`R2 J4`):** from the keeper's driver (the production keeper, `addresses.keeper`, its Portal 9 module
       cranking; as in every rehearsal since (ag)), not forge: the USDC launch's crank moves Arc USDC, which forge's
       gas dry run cannot execute. `CanaryPortal9Crank` refuses a production config; `tools/portal9-broadcast
       canary-crank` is refused. The keeper is not stopped. Check its journal: ~~9 / 9~~ **N / N (7 / 7 with seven
       canaries since run A17, 8 / 8 in run A14; the keeper's driver takes N from the manifest since keeper run B12)** launches, every send proved.
    8. **The Safe's creator claim:** the Safe executes `portal9-safe-bundle-canary-claims.json` (one Safe transaction,
       `claimCreator()` on each canary escrow; pays the Safe).
    9. **The CTO and recovery dry-runs**, `eth_call` only (no transaction, no state change), per canary token from step
       6's lines:
       - `cast call <registry> "ctoApply(address,address)" <token> <a fresh address> --from <desk> --rpc-url arc`
       - `cast call <registry> "recoverLeg(address,uint8,address)" <token> 0 <a fresh address> --from <safe> --rpc-url arc`
       Each must return without a revert; `creatorOfRecord(<token>)` is still the Safe afterwards.
    10. Seed the per-launch exact-match verifications from the canary's contracts (§10 step 5).
    11. **The checker again, then the Safe unpauses for good** (IA3-006, v2.24 §0.16). **Assert `foundry.toml` first** (the `git diff --quiet "$AUDIT"` line above; exit 0), then `tools/portal9-deploy check
        --rpc-url arc --safe-nonce 12` (~~AF-12: 14~~ ~~12~~ ~~13, run A14~~ **run A17, 2026-10-27: the manifest's `claims.nonceAfter`, 12 with seven canaries**) must pass (both builds, the signer set included) immediately before the Safe's
        `LineControl.unpause()`; `launchesPaused()` then prints `false`. A failing checker means no unpause.
        **Between the checker and the unpause: the event scan, `--stage final`**, the same way as step 10: `TO` taken
        after this checker passed, run twice against two different RPCs with the same `--to-block`, reports
        `docs/portal9/deploy/portal9-eventscan-step12-11-rpc1.json` and `-rpc2.json`, each `Portal9 eventscan CLEAN`
        (exactly one `Launched` per admitted quote and standard basket, the Safe the creator; **v2.30:** exactly one vesting-vault `Locked`, the EURC canary's) with equal `logs.total`.
        Any difference means no unpause, as for the checker. No Safe transaction may run between the scan and the
        unpause (the scan does not see blocks after `--to-block`). Commit both reports on deploy day. Step 12.9's CTO and
        recovery dry-runs stay `eth_call` only; they add no log.
    11a. **Run A20 (M, 2026-10-28; register DR-C-112): Aero's full-launch CL factory into LineControl's DEX factories,
        right after the unpause.** One Safe transaction made by hand in the Safe UI (contract interaction, as step 9),
        at Safe tx nonce `unpause.nonceAfter` (13 with seven canaries): to `<lc>` (`.line.LineControl` of the predicted
        file), value 0, `addDexFactory(address,uint8)` (selector `0x21a8c1cc`) with
        `0x7F83235643181E440433400a027618Cd50879751` and `2` (`CL_TICKSPACING`). Add-only: the signers run the runbook's
        "12.11a checklist" (§6) first; **run A21 (R2):** its point 7, `tools/portal9-deploy safe-tx-hash --step 12.11a
        --rpc-url arc` (read-only: the manifest's nonce, the Safe's live domain and its own `getTransactionHash`), the
        hash sent out of band, signed only if the hardware wallet shows it (the same for 11b). Then
        `cast call <lc> "dexFactories(address)(bool,uint8)" 0x7F83235643181E440433400a027618Cd50879751 --rpc-url arc`
        prints `true` and `2`; the Safe's `nonce()` is 14 (the manifest's `dexFactory.nonceAfter`, run A21).
    11b. **Run A21 (M, 2026-10-30; register DR-C-113): Aero's full-launch CL factory approved as a price venue, right
        after 11a.** The runbook's §6.7 procedure on deploy day (its §6 "12.11b"): `python3 tools/deploy-config/venues.py
        bundle --factory 0x7F83235643181E440433400a027618Cd50879751 --out
        docs/portal9/deploy/portal9-safe-bundle-price-venue-AERO_CL.json`, then `verify_batch.py anchors` and each
        signer's `verify` at the manifest's `priceVenue.safeTxNonce` (14 with seven canaries). One call:
        `setPriceVenue(0x7F83…, bytes32("AERO_LITE_TWAP"), true)` to `<qr>`. No route changes. Then
        `cast call <qr> "priceVenues(address)(bool,bytes32)" 0x7F83235643181E440433400a027618Cd50879751 --rpc-url arc`
        prints `true` and `AERO_LITE_TWAP`'s bytes32; the Safe's `nonce()` is 15 (`priceVenue.nonceAfter`).

### 5.4 After launch: the Safe approves a payout change (IA2-001, v2.24 §0.16; IA-V-A V-A-09)

A payout leg's current wallet asks for a new wallet with `requestPayoutChange(token, leg, newWallet)` (event
`PayoutChangeRequested`). The Safe applies it with `approvePayoutRequest(token, leg, expectedWallet)`. The call
reverts `RequestMismatch` unless the pending request still names exactly `expectedWallet`, so the Safe signs the
wallet it reviewed, not whatever the request says when the transaction lands. **No bundle or script builds this call**
(IA-F3: 0 occurrences under `contracts-portal9/script/`, `tools/` and `docs/portal9/deploy/`). The Safe builds it by
hand, in the Transaction Builder or the Safe UI's contract interaction, **always with all three arguments**.

1. **Read the request.** `<registry>` is the CreatorRegistry. On M's Mac:

   ```bash
   cast call <registry> "pendingRequest(address,uint8)(address,uint64)" <token> <leg> --rpc-url arc
   cast call <registry> "payeesOf(address)(address[])" <token> --rpc-url arc
   ```

   The first prints `newAddress` and `expiresAt`. A zero `newAddress` means there is no request: stop. If `expiresAt`
   (unix seconds) is less than a day away, the approval may land after it (`RequestExpired`); ask the payee to
   re-request once it expires. The second prints the legs: entry `<leg>` is the wallet that made the request.
2. **Review that wallet**, the `newAddress` from step 1 and nothing else:
   - Confirm out of band with the leg's current payee that they asked for exactly this address (all 40 hex
     characters, not a prefix and suffix).
   - It is not the Safe, a line contract, a hot key or a known-bad address.
   - If it has code, the payee says why.
3. **Build the Safe transaction:** `approvePayoutRequest(<token>, <leg>, <the reviewed newAddress>)`. Copy the third
   argument from step 1's output, never from the request message or a chat. Before signing, each signer re-runs step 1
   and checks that `newAddress` is still the third argument.
4. **Execute.** On success, `PayoutChangeApproved(token, leg, old, new)` is emitted, `pendingRequest` reads zero, and
   `payeesOf(token)[leg]` is the new wallet.
5. **If the Safe transaction reverts** (`RequestMismatch`: the payee cancelled and re-requested another wallet
   meanwhile; `NoPendingRequest`; `RequestExpired`), **discard it. Never execute it later.**
   - With `safeTxGas` 0 (the default), a reverted inner call reverts the whole `execTransaction`. The Safe's nonce is
     not used, so the signed transaction stays executable by anyone holding the signatures. It would apply as soon as
     the request again names that wallet.
   - **Burn the nonce at once:** sign and execute a rejection at the same nonce (the Safe UI's "Reject": a 0-value
     call to the Safe itself), then check `nonce()` has moved past it.
   - Then start again at step 1, against the new request.

## 6. Gas (Arc fork, 23,926,200; execution gas measured around each call)

| Step | Gas |
|---|---|
| 1 LineControl | 435,435 |
| 2 QuoteRegistry | 2,790,708 |
| 3 FeeRouter | 1,024,046 |
| 5 LaneExecutor | 4,030,666 |
| 6 IdentityClaims | 2,502,325 |
| 7 CreatorRegistry | 2,421,209 |
| 8 TakeoverDesk | 2,036,875 |
| 9 TokenFactory / PartsFactory / HookFactory | 1,947,111 / 4,527,106 / 3,697,730 |
| 10 readers v3 / Aero Lite / v4 | 819,053 / 818,253 / 427,404 |
| 10 BasketFactory / Zap | 1,882,046 / 1,617,439 |
| 11 ArgusV6LaunchMath | 1,691,801 |
| 11 Portal | 4,504,769 |
| Setters: executor / IdentityClaims / CreatorRegistry / desk / 3 factories | 24,279 / 47,094 / 69,291 / 24,835 / 24,067 + 24,156 + 24,067 |
| `portal.wire` (R-POR-11) | 266,017 |
| **Total, stages A+B (execution)** | **37,677,782** |
| + intrinsic (25 × 21,000 + calldata, estimated from init-code sizes) | ~3,451,000 |
| **≈ total** | **~41.1M** (the largest single transaction, PartsFactory, ~4.9M ≪ the 30M block) |
| Bundle 1 (27 Safe transactions, execution; R17. **Corrected 2026-10-21 (run A7):** 31 calls since Tooling D1 I2. **Corrected 2026-10-21 (run A8):** the 31 calls measured: **2,524,016**, the Safe transaction's gas used at nonce 1 in run A6's rehearsal, `portal9-rehearsal-log.anvil.txt`) | ~~2,008,555~~ **2,524,016** |
| Bundle 2 (6, execution; run A8: **2,884,576** in run A6's rehearsal, R17's figure kept) | 2,934,858 |
| Launch, one per quote: USDC / EURC / cirBTC / WETH / ARGUS | 10,603,436 / 10,605,583 / 10,633,035 / 10,619,224 / 10,606,907 |
| Launch, baskets: USDC/EURC / USDC/ARGUS | 10,626,215 / 10,623,421 (all ≤ 12M, §9.2) |

## 7. Tests and CI

- `ArgusV6DeployScripts.t.sol`, 5 tests, all pass:
  - `predictionEqualsDeployment`
  - `safeBundleThenChecker`
  - `launchEveryQuoteAndBasket`
  - `xaumGbpaAbsent`: no `admitQuote` for either, both unadmitted, `previewTerms(XAUM)` reverts.
  - `refuseNullOrCodeless`: all six scripts on the committed file; each null field; a codeless lock vault and Safe; a deploy key that owns the Safe; the wrong chain; stage B before stage A.
- **Stand-ins (test-only, labelled in the file):** Safe `0x5afE…05aF` (a `StandInSafe` with code), pauser `0x9A05…9A05`, deployer `0xDe91…0DE9`, wallets `0xb0B0…0B0B` / `0x7Ea0…007e`, a `MockLockVault`, signers `0x51–0x53`.
- **The one place the test differs from production:** forge links the test build's Portal to its own auto-deployed library. So the test harness re-links those 3 sites to the CREATE2 address, the IntegrationBase technique. Production requires the `--libraries` build. **Measured in R17:** the re-linked plain Portal and the `--libraries` Portal have the same length (22,981 bytes) and differ in 60 hex characters, all inside the CBOR tail (bytes 22,938–22,969). So every address and gas figure in the test holds for the production Portal except its metadata hash, and the Portal's own CREATE2 address (which the production `predict` computes from the linked build).
- `ArgusV6DeployConfig.t.sol` still passes with the regenerated JSON.
- `make ci`: see the commit message.

## 8. Questions

1. **Bundle 1 starts with `LineControl.pause()`** (not in §10 step 4). Between stage B and bundle 1 no quote is admitted, so no launch can start, but `launchesPaused` is false until the pause. Keep? (Alternative: the pauser key pauses right after stage B.)
2. **Identity providers:** seeded by the constructor (DEC-5); a bundle `addProvider` would revert. The bundle omits them and the checker asserts them. OK?
3. **Explicit defaults:** `setLaunchFee(0)`, `setTreasuryBps(3000)`, `setPriceReadGasCap(150000)` and `setWallets` repeat constructor values, so on-chain intent is explicit and checkable. Keep or drop?
4. **Transaction Builder format:** each transaction carries a non-standard `description` field. If the Safe UI rejects unknown fields, move the descriptions into `meta.description`?
5. **Two builds** (§3.1): the line from the plain build, the Portal from the linked build. Each contract's Etherscan input matches its own build. Confirm as the §10 step 5 procedure.
6. **Basket funding:** the Safe must hold 1.0 USDC, 0.444217 EURC and 31.10 ARGUS for bundle 2's test transfers (returned to the Safe). Who funds it?
7. **R18 config:** the testnet run needs its own config file (pools the run deploys). OK to commit `docs/portal9/deploy/portal9-deploy-config.testnet.json` (forge can read only under `docs/portal9`), and should `measure.py` learn a testnet mode or is that file hand-written?
8. **Salts** are unmined `keccak256("argus.portal9.v1:<name>")`. Vanity or leading-zero addresses wanted?
9. **Not rehearsed end to end with the production builds.** forge cannot read a stand-in config outside `docs/portal9` (env overrides of `fs_permissions` are ignored, measured; `foundry.toml` is frozen). So the linked-build `predict` / stage-B path ran only up to its null-address refusal. The fork test covers the same code paths with a re-linked Portal. R18 is the first real run.
10. **Lock vault:** R-LV-1 is still OPEN. Stage A refuses until a vault with code is in the config. **v2.30: closed.** R-LV-1 is removed; the vesting vault is a stage-A contract (spec v2.30 §0.22, `V5.md`).
11. **Merge-CI note:** while `make ci` ran on the merge, the uncommitted `deploy` block (additive JSON fields) was already in the working tree. It does not affect any test that ran there; the scripts commit's CI covers it.
12. **Etherscan inputs in the repo** (3.1 MB): keep committed, or generate them at P7 only?

## 9. Files

- **New:** `contracts-portal9/script/{Portal9DeployBase.sol, Portal9PortalStage.sol, DeployPortal9Line.s.sol, DeployPortal9Portal.s.sol, Portal9SafeBundle.s.sol, CheckPortal9.s.sol}`, `contracts-portal9/test/deploy/ArgusV6DeployScripts.t.sol`, `tools/portal9-deploy`, `docs/portal9/deploy/etherscan/*`, this report.
- **Changed:** `tools/deploy-config/{measure.py, README.md}`, `docs/portal9/deploy/portal9-deploy-config.json` (the `deploy` block), `docs/portal9/README.md` (one row), `docs/portal9/REQUIREMENTS.md` (R-POR-11 notes only).
- **Not written** (needs the null addresses): `portal9-predicted-addresses.json`, `portal9-safe-bundle-*.json`, the constructor args.
- **Nothing to delete.** Build output `out/linked`, `cache/linked` is git-ignored; scratch is under `$TMPDIR`.

## 10. Audit round 3 (AF-112, run A5, 2026-10-19): the build changed

AF-100…AF-103 change the Portal, the TakeoverDesk and the Zap (`audit/P9_AUDIT_FINAL_CHANGES.md` §4.10; spec v2.32
§0.24), so everything derived from the build moves. The figures above (§3.1's library address, §6's gas, the R17 /
R18 runs) predate it and are kept as written.

**Sizes** (`forge build --sizes -D warnings`, run A5; the line's gate is 24,000 bytes, `make sizes`, EIP-170's 24,576
in the last column). The Portal was 21,234 at the hand-off (`R2 runs`); PartsFactory and VestingVault are unchanged.

| Contract | Runtime (bytes) | Margin to 24,000 | Margin to 24,576 |
|---|---|---|---|
| ArgusV6AeroLiteTwapReader | 3,913 | 20,087 | 20,663 |
| ArgusV6Basket | 4,383 | 19,617 | 20,193 |
| ArgusV6BasketFactory | 9,209 | 14,791 | 15,367 |
| ArgusV6CreatorRegistry | 12,022 | 11,978 | 12,554 |
| ArgusV6Escrow | 14,900 | 9,100 | 9,676 |
| ArgusV6FeeRouter | 5,112 | 18,888 | 19,464 |
| ArgusV6HookFactory | 18,354 | 5,646 | 6,222 |
| ArgusV6IdentityClaims | 12,079 | 11,921 | 12,497 |
| ArgusV6LaneExecutor | 17,465 | 6,535 | 7,111 |
| ArgusV6LaunchMath | 13,041 | 10,959 | 11,535 |
| ArgusV6LineControl | 2,342 | 21,658 | 22,234 |
| ArgusV6Locker | 5,639 | 18,361 | 18,937 |
| ArgusV6PartsFactory | 22,930 | 1,070 | 1,646 |
| ArgusV6Portal | 21,208 | 2,792 | 3,368 |
| ArgusV6QuoteRegistry | 13,664 | 10,336 | 10,912 |
| ArgusV6TakeoverDesk | 9,856 | 14,144 | 14,720 |
| ArgusV6TaxHook | 15,429 | 8,571 | 9,147 |
| ArgusV6Token | 7,853 | 16,147 | 16,723 |
| ArgusV6TokenFactory | 11,806 | 12,194 | 12,770 |
| ArgusV6UniV3TwapReader | 3,917 | 20,083 | 20,659 |
| ArgusV6UniV4SpotReader | 1,966 | 22,034 | 22,610 |
| ArgusV6VestingVault | 5,460 | 18,540 | 19,116 |
| ArgusV6Zap | 7,891 | 16,109 | 16,685 |

**Predicted addresses (the rehearsal config, its Safe `0xa9bf…95c5` and creation transaction as in the committed
run; `tools/portal9-deploy predict`, run A5).** The TakeoverDesk and the Zap move with their bytecode; LaunchMath moves
because its metadata hash covers `IArgusV6Portal.sol` (it imports `PortalWiring`), and every contract whose
constructor arguments name a moved address moves with it. The production LaunchMath address (same salt and deployer)
is `0xf7051538cccb7225048c97a5adbdc08733c84497` (§3.1's `0x4593…5331` is from R17, before later builds; the committed rehearsal set has `0x7b2b…4Adb`).

| Contract | Before (committed rehearsal set) | After (run A5's build) | |
|---|---|---|---|
| AeroLiteTwapReader | `0x64416e1E02479263021Ee5Af9766de72d19b046D` | `0x64416e1E02479263021Ee5Af9766de72d19b046D` | same |
| BasketFactory | `0x266B3F1688e52488bC530f703da5A2D2BE4Cdc84` | `0x266B3F1688e52488bC530f703da5A2D2BE4Cdc84` | same |
| CreatorRegistry | `0xbc2d1B493a52800f021B86f49A82362D147d7535` | `0x15595bbde004661b87b8f3Dd5A05742a791da9C8` | moved |
| FeeRouter | `0xa7e8E73f468a4C9F2cCa49e2188CbF47b7ED9f36` | `0xa7e8E73f468a4C9F2cCa49e2188CbF47b7ED9f36` | same |
| HookFactory | `0xc20d79601Cd03cE00d5e09EF01C1B1FD44915066` | `0xa3cEC4976a96844e5c170811fdd3C34f64e8b6d9` | moved |
| IdentityClaims | `0x587b3779cF90564071045d1e537E9c929d89946f` | `0x587b3779cF90564071045d1e537E9c929d89946f` | same |
| LaneExecutor | `0xc530441eeab824A6925abD4EE58fd5273D3E4f4a` | `0x8440Bb4088357a528D840e50429A9ae52E4aE1e9` | moved |
| LaunchMath | `0x7b2bcf472068b9AE46b2eE8C8EF607BEc21A4Adb` | `0xf7051538CcCB7225048c97A5aDBDC08733c84497` | moved |
| LineControl | `0x59d24e3A3Aed44B3008Dea11b7d25C945bE9795f` | `0x59d24e3A3Aed44B3008Dea11b7d25C945bE9795f` | same |
| PartsFactory | `0x7E8655Ba2c32c8c08F036fB16D29f10ccd04E663` | `0x10b9b8E20f24795F7c1ACb1d19757E0F337888f6` | moved |
| QuoteRegistry | `0x83b13B8BfC1d5B6C8892B1Ab0f992Afbe58F61b9` | `0x83b13B8BfC1d5B6C8892B1Ab0f992Afbe58F61b9` | same |
| TakeoverDesk | `0x55d6868d9E17180a46B85221fA36FD0e51F700D5` | `0x598A12eaECb26c0025305d997d3bA3ecE32682EE` | moved |
| TokenFactory | `0xb1dfa46EEa95165b2708672676501E4CB1931167` | `0xb1dfa46EEa95165b2708672676501E4CB1931167` | same |
| UniV3TwapReader | `0xEd8CF0a70e43b730eb1Ac63e8c76aB30049c930F` | `0xEd8CF0a70e43b730eb1Ac63e8c76aB30049c930F` | same |
| UniV4SpotReader | `0xfFE659393D1fAcd2981E14AE6336A71D72dde997` | `0xfFE659393D1fAcd2981E14AE6336A71D72dde997` | same |
| VestingVault | `0x7fE811677013Efa292B5213533AcF8fE3B2Ff78b` | `0x7fE811677013Efa292B5213533AcF8fE3B2Ff78b` | same |
| Zap | `0x8CAa855B49125390afa6Db615849cb6865C3720D` | `0xeeD131B8bEcBAF06A58fa5bFDD43e4488BFab080` | moved |
| Portal | `0x92C9A0Ebf2242C3fD354acAC51aad529c6E0142b` | `0x1d97F7c969067F68e3F900676f85d0Fce7BC21b9` | moved |

**Not regenerated in run A5 (no `ARC_RPC_URL`).** The committed rehearsal set (`portal9-predicted-addresses.anvil.json`,
the configure and baskets bundles, the nine canary bundles, the anchors and `portal9-rehearsal-log.anvil.txt`) is one
consistent run and stays as it is: the canary bundles read the deployed line (the Portal's predictions, the hook salts
mined against it), which only a rehearsal on an Arc fork can produce, and a half-regenerated set fails `verify_batch`'s
target checks. `predict` and `bundle` were run and give the table above; **the whole set is regenerated by the next
full rehearsal** (`tools/portal9-rehearsal --fresh all`, Andrew's round 4 / run A6), and the deploy's own `predict`
and `bundle` (runbook §5.3) always recompute from the build. The fork gas figures (§6) are re-measured there too.

## 11. AF-120 (run A5b, 2026-10-19): the address key

AF-120 (`audit/P9_AUDIT_FINAL_CHANGES.md` §4.10; spec v2.32 §0.24) changes the Portal (the address key and the creator
of record separated), renames the factories' first argument (`launcher`) and edits the NatSpec of
`IArgusV6Portal.sol` and `IArgusV6Factories.sol`. Run A5b's first build also edited two comments in
`ArgusV6Types.sol`; with `bytecode_hash = "ipfs"` that moved every contract importing it (LineControl, FeeRouter,
QuoteRegistry, the readers, ...), so the comments were reverted (`80d3c884`) and these figures are from the build
after it.

**Sizes** (`forge build --sizes -D warnings`, run A5b; gate 24,000): **Portal 21,225** (margin **2,775**; 3,351 to
EIP-170; run A5 21,208), **PartsFactory 22,930** (margin **1,070**; 1,646; unchanged), TokenFactory 11,806 (unchanged),
HookFactory 18,354, LaunchMath 13,041. Every other figure in §10's table is unchanged. `make sizes` OK.

**Predicted addresses** (the same rehearsal config, Safe `0xa9bf…95c5` and creation transaction as §10;
`tools/portal9-deploy predict`, run A5b, written outside the repository). The Portal moves with its bytecode; the
TokenFactory and PartsFactory with theirs (parameter names, the interface's NatSpec); LaunchMath, the HookFactory, the
CreatorRegistry, the LaneExecutor and the TakeoverDesk because their metadata covers an edited interface or their
constructor arguments name a moved address. The production LaunchMath address (same salt and deployer) is
`0x4D6BdAcCC1FdcD5C8626367E4F2C62fD0Edf96b9`.

| Contract | Run A5 (§10) | Run A5b | |
|---|---|---|---|
| AeroLiteTwapReader | `0x64416e1E02479263021Ee5Af9766de72d19b046D` | `0x64416e1E02479263021Ee5Af9766de72d19b046D` | same |
| BasketFactory | `0x266B3F1688e52488bC530f703da5A2D2BE4Cdc84` | `0x266B3F1688e52488bC530f703da5A2D2BE4Cdc84` | same |
| CreatorRegistry | `0x15595bbde004661b87b8f3Dd5A05742a791da9C8` | `0xaE763cAF3BE5803bfFD1457B7348a977416E0D08` | moved |
| FeeRouter | `0xa7e8E73f468a4C9F2cCa49e2188CbF47b7ED9f36` | `0xa7e8E73f468a4C9F2cCa49e2188CbF47b7ED9f36` | same |
| HookFactory | `0xa3cEC4976a96844e5c170811fdd3C34f64e8b6d9` | `0xda3EB4b24eEAa090F7393409c066513290cEbf95` | moved |
| IdentityClaims | `0x587b3779cF90564071045d1e537E9c929d89946f` | `0x587b3779cF90564071045d1e537E9c929d89946f` | same |
| LaneExecutor | `0x8440Bb4088357a528D840e50429A9ae52E4aE1e9` | `0x5B2Fa20b7DbD784b58e4Ce035709db545e6D5e55` | moved |
| LaunchMath | `0xf7051538CcCB7225048c97A5aDBDC08733c84497` | `0x4D6BdAcCC1FdcD5C8626367E4F2C62fD0Edf96b9` | moved |
| LineControl | `0x59d24e3A3Aed44B3008Dea11b7d25C945bE9795f` | `0x59d24e3A3Aed44B3008Dea11b7d25C945bE9795f` | same |
| PartsFactory | `0x10b9b8E20f24795F7c1ACb1d19757E0F337888f6` | `0x8bf93C6689250485ab7Fd409bCb017f1ed6bfb5C` | moved |
| QuoteRegistry | `0x83b13B8BfC1d5B6C8892B1Ab0f992Afbe58F61b9` | `0x83b13B8BfC1d5B6C8892B1Ab0f992Afbe58F61b9` | same |
| TakeoverDesk | `0x598A12eaECb26c0025305d997d3bA3ecE32682EE` | `0x4F993eBBf43abAc116ea78AB7215ac4c7B0B2417` | moved |
| TokenFactory | `0xb1dfa46EEa95165b2708672676501E4CB1931167` | `0x547F1BBd5d807c99dBA994B968d1B383afe00121` | moved |
| UniV3TwapReader | `0xEd8CF0a70e43b730eb1Ac63e8c76aB30049c930F` | `0xEd8CF0a70e43b730eb1Ac63e8c76aB30049c930F` | same |
| UniV4SpotReader | `0xfFE659393D1fAcd2981E14AE6336A71D72dde997` | `0xfFE659393D1fAcd2981E14AE6336A71D72dde997` | same |
| VestingVault | `0x7fE811677013Efa292B5213533AcF8fE3B2Ff78b` | `0x7fE811677013Efa292B5213533AcF8fE3B2Ff78b` | same |
| Zap | `0xeeD131B8bEcBAF06A58fa5bFDD43e4488BFab080` | `0xeeD131B8bEcBAF06A58fa5bFDD43e4488BFab080` | same |
| Portal | `0x1d97F7c969067F68e3F900676f85d0Fce7BC21b9` | `0x69D95eb6D012052EBa277F81E2867DAc45DeC843` | moved |

**For the off-chain predictors (the keeper and the site):** the CREATE2 formulas are unchanged; what changed is who
the key is. Pass the **caller of `launch`** (or the permit signer) as the first argument of `predictToken`,
`predictEscrow`, `predictLocker` and `hookInitCodeHash`, and to `tools/mine-hook-salt --launcher`; never the payout
wallet, even for a contract launcher whose wallet is its creator of record. The canaries are unchanged (the Safe is
launcher and payout wallet). The committed `.anvil` rehearsal set still predates both builds (§10): the next full
rehearsal regenerates it.

## 12. AF-121 and AF-122 (run A5c, 2026-10-19): `Launched` names the launcher

AF-121 (`audit/P9_AUDIT_FINAL_CHANGES.md` §4.10; spec v2.32 §0.24, R-POR-9) appends `address launcher` to `Launched`
(`IArgusV6Portal.sol`, `ArgusV6LaunchMath.emitLaunched`, the Portal's call). AF-122 applies the two
`ArgusV6Types.sol` comments run A5b held back (§11): with `bytecode_hash = "ipfs"` they change the metadata of every
contract that imports the file, which is almost all of the line.

**Sizes** (`make sizes`, run A5c; gate 24,000): **Portal 21,254** (margin **2,746**; 3,322 to EIP-170; run A5b
21,225), **LaunchMath 13,070** (margin 10,930; run A5b 13,041), **PartsFactory 22,930** (margin **1,070**; 1,646;
unchanged), TokenFactory 11,806 and HookFactory 18,354 (unchanged). Every other figure in §10's table is unchanged.
`make sizes` OK.

**Predicted addresses** (the same rehearsal config, Safe `0xa9bf…95c5` and creation transaction as §10 and §11;
`tools/portal9-deploy predict`, run A5c, written outside the repository). Every contract but the VestingVault moves:
AF-122's comments move each importer of `ArgusV6Types.sol` (directly or through an interface) and those whose
constructor arguments name a moved address; AF-121 moves the Portal and LaunchMath on its own as well. The two were
built together, so the table does not separate them. The VestingVault imports neither, and its unchanged address
confirms the config is the one §10 and §11 used. The production LaunchMath address (same salt and deployer) is
`0x50B1E69522704f0cec1b0Bf3f41D0e9a9DF1E916`.

| Contract | Run A5b (§11) | Run A5c | |
|---|---|---|---|
| AeroLiteTwapReader | `0x64416e1E02479263021Ee5Af9766de72d19b046D` | `0x4636314f9C77F83dFf96422e7bc9F4241cc051E3` | moved |
| BasketFactory | `0x266B3F1688e52488bC530f703da5A2D2BE4Cdc84` | `0x32b66790067eF2062ac51b9cDE77d171b71360a5` | moved |
| CreatorRegistry | `0xaE763cAF3BE5803bfFD1457B7348a977416E0D08` | `0x1166D8aD2e7E9D3540562737dBcF4E0B1e0b88cf` | moved |
| FeeRouter | `0xa7e8E73f468a4C9F2cCa49e2188CbF47b7ED9f36` | `0xeBaadD8683b529A17aceD837D9bda9E62055007e` | moved |
| HookFactory | `0xda3EB4b24eEAa090F7393409c066513290cEbf95` | `0x200af1095882957F2BADD4B1260FEd13E61E8408` | moved |
| IdentityClaims | `0x587b3779cF90564071045d1e537E9c929d89946f` | `0x742BB3E000581556C57052d44044782b2EAEc8FC` | moved |
| LaneExecutor | `0x5B2Fa20b7DbD784b58e4Ce035709db545e6D5e55` | `0xE74ecc2a41EF2DC9f3153e2e9Dbde0a8A9b088ec` | moved |
| LaunchMath | `0x4D6BdAcCC1FdcD5C8626367E4F2C62fD0Edf96b9` | `0x50B1E69522704f0cec1b0Bf3f41D0e9a9DF1E916` | moved |
| LineControl | `0x59d24e3A3Aed44B3008Dea11b7d25C945bE9795f` | `0xcB04593C61CA23660CE7ee770F1211f1Ee9EDC8C` | moved |
| PartsFactory | `0x8bf93C6689250485ab7Fd409bCb017f1ed6bfb5C` | `0x909F736206466656d009698491FD2d4CB5f19492` | moved |
| QuoteRegistry | `0x83b13B8BfC1d5B6C8892B1Ab0f992Afbe58F61b9` | `0x543cF4cd5FB10c1e1B4037Dd971844a84054226b` | moved |
| TakeoverDesk | `0x4F993eBBf43abAc116ea78AB7215ac4c7B0B2417` | `0xEa22A4Ac5052f4Ca9e7F3807ea0f10875eC78C4A` | moved |
| TokenFactory | `0x547F1BBd5d807c99dBA994B968d1B383afe00121` | `0xC7158E7Ce3C6DC28F1d1A383ff8a5390952fCbC0` | moved |
| UniV3TwapReader | `0xEd8CF0a70e43b730eb1Ac63e8c76aB30049c930F` | `0xAd3E6e63cCAfe4aff89FAd5eA76EA4e26f4e8c6f` | moved |
| UniV4SpotReader | `0xfFE659393D1fAcd2981E14AE6336A71D72dde997` | `0x820904BFc33130cDc332909f369104530eB77199` | moved |
| VestingVault | `0x7fE811677013Efa292B5213533AcF8fE3B2Ff78b` | `0x7fE811677013Efa292B5213533AcF8fE3B2Ff78b` | same |
| Zap | `0xeeD131B8bEcBAF06A58fa5bFDD43e4488BFab080` | `0xD37D1f235B3950c383f9C4E2414Cd67b0712a836` | moved |
| Portal | `0x69D95eb6D012052EBa277F81E2867DAc45DeC843` | `0xedB5e89801B764cC39ae75DF1F356d67Dc6A3574` | moved |

**For the keeper and site syncs:** `Launched` is now
`Launched(address indexed token, address indexed creator, address indexed quote, bytes32 poolId, address hook,
address escrow, address locker, uint256 positionId, uint8 payoutMode, bytes32 payoutHash, bytes32 identityKey,
uint16 buyTax, uint16 sellTax, uint16[4] alloc, uint16 treasuryBps, int24 tickStart, int24 tickBond,
uint256 quotePriceUsd, uint256 launchFee, address launcher)`, topic0
`0x9ad211c1348d630e40d203775284d9a4f7fb8a8fd5afc7395c3525bbcd210c73` (was
`0xbeab4017325c44f2a1b045bfaae7f7b9beb9852acc7ebbe0a1620cb79dc24a4c`). Its data is 20 words, and the first 19 are at
their old offsets. Show `launcher` as "launched by"; `creator` is the creator of record only, and a contract launcher
can make it any address. The canaries are unchanged: the Safe is both launcher and creator. The committed `.anvil`
rehearsal set still predates all three builds (§10); the next full rehearsal regenerates it.
