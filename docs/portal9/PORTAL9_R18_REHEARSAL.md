# Portal 9: deploy rehearsal on a local anvil fork of Arc (spec v2.20 §10 step 0, run R18)

- **Date:** 2026-10-03. **Run:** R17b + R18 (W1), branch `portal9/deploy-scripts`. **Spec:** `ARGUS_PORTAL9_PRD_FINAL_v2.20_2026-10-03.md` (v2.20, 203,067 bytes, SHA-256 `101b6673…5dd36d5`).
- **Node:** anvil 1.7.1 on `127.0.0.1:8545`, forked from Arc mainnet (chain 5042) at block **23,926,200** through thirdweb (`https://5042.rpc.thirdweb.com`, one of R12b's archive RPCs), `--accounts 0 --auto-impersonate`. No key existed on the node and none was read. Every write went to that node. The fork RPC cache was under `$TMPDIR`. The node was stopped at the end.
- **Result: the whole production sequence ran end to end.**
  - Prediction, stage A from the plain build, prediction from the linked build, stage B, bundle 1, Safe funding, bundle 2, the checker, the stand-in signer set, unpause.
  - One launch on each of the five quotes and each of the two standard baskets.
  - Eight public buys on each launch through Arc's real UniversalRouter, then one `crank` and one creator claim on each.
  - **325 transactions, all status 1, 156,062,647 gas.**
- **No production deploy script needed a code fix.** `DeployPortal9Line`, `DeployPortal9Portal`, `CheckPortal9` and both bundle files (applied transaction by transaction from the Safe address) ran unchanged. The fixes are in the runbook, the tooling and the test stand-ins (§4).
- The checker passed: **152 checks after bundle 1** (first node), **158 after bundle 2** (final node), 0 mismatches each time.
- Every address equals its prediction. The stage-A predictions are the ones `tools/portal9-deploy predict` wrote before anything was sent, and the Portal (`0x1fDD…26cD`) is the one predicted from the linked build.

## 1. What ran, and in which state

| | Production (P7) | This rehearsal |
|---|---|---|
| Chain | Arc mainnet | anvil fork of Arc at 23,926,200, Prague rules (Arc is Prague: its headers carry `requestsHash` and the EIP-2935 contract has code) |
| Config | `portal9-deploy-config.json` (re-measured at P7) | `portal9-deploy-config.anvil.json`: the committed v2.18 values unchanged, plus labelled stand-ins for the six null inputs |
| Safe | the new Safe, executing each bundle as one batch | `StandInSafe` (code, `getOwners` = `0x0A11CE`, `0x0B0B`, `receive`) at `0x37ED…2328`; each bundle transaction sent **from the Safe address**, one by one, unlocked |
| Pauser / deploy key / wallets | real | `0x9A05…9A05` / `0xDe91…0DE9` / `0xb0B0…0B0B`, `0x7Ea0…007e`: no keys |
| Lock vault | Redbullish's (R-LV-1) | `MockLockVault` at `0xA719…68A8`, deployed on the node first |
| USDC | Arc's proxy + precompile | Arc's proxy, with `ArcUsdcAnvilStandIn` as its implementation code (§4.1 D1) |
| Funding | M / the treasury | real fork holders, impersonated (§3); **no balance was written** |
| Canary creator / keeper | an internal wallet | `0xC4EA…C4EA70` / `0x4EE9…4EE9` |

The stand-in Safe and vault are CREATE addresses of an operator stand-in, `0x1818…1818`, at nonces 0 and 1. That lets the config name them before they exist; the driver checks the nonce.

## 2. The exact command sequence that worked

Machine: M's Mac, repo root `~/Desktop/"Agent Mac"/argus-portal9`.

```bash
# the node (nothing else on 8545; checked with lsof first)
mkdir -p $TMPDIR/p9-r18/home && HOME=$TMPDIR/p9-r18/home anvil --host 127.0.0.1 --port 8545 --accounts 0 \
  --auto-impersonate --fork-url https://5042.rpc.thirdweb.com --fork-block-number 23926200 --retries 20 \
  --fork-retry-backoff 2000 --compute-units-per-second 100 --chain-id 5042 \
  --state $TMPDIR/p9-r18/state.json --state-interval 60

# everything else, in order (each step can also run alone: tools/portal9-rehearsal <step>)
cd ~/Desktop/"Agent Mac"/argus-portal9 && tools/portal9-rehearsal all
```

`tools/portal9-rehearsal` refuses unless the node answers `anvil/…` on chain 5042. Every step and its exact command are in `docs/portal9/deploy/portal9-rehearsal-log.anvil.txt`, with every transaction hash and its gas (494 lines). The steps are:

| # | Step | What it runs |
|---|---|---|
| 1 | `node` | guard; starts the log |
| 2 | `usdc` | `anvil_setCode 0xC6AD…3cA6 <ArcUsdcAnvilStandIn runtime>` (rehearsal-only, §4.1 D1) |
| 3 | `gas` | `cast send <stand-in> --value N ether --from 0xe08a…2dfc --unlocked` (a real holder; native = USDC on Arc) |
| 4 | `standins` | `forge create test/deploy/ArgusV6DeployScripts.t.sol:StandInSafe` and `test/mocks/MockLockVault.sol:MockLockVault`, `--unlocked --from 0x1818…1818 --broadcast` |
| 5 | `predict` | `PORTAL9_CONFIG=docs/portal9/deploy/portal9-deploy-config.anvil.json tools/portal9-deploy predict`, then `… bundle` (offline) |
| 6 | `stageA` | `forge script script/DeployPortal9Line.s.sol:DeployPortal9Line --rpc-url http://127.0.0.1:8545 --unlocked --sender 0xDe91…0DE9 --broadcast --slow` |
| 7 | `stageB` | `forge script script/DeployPortal9Portal.s.sol:DeployPortal9Portal --rpc-url http://127.0.0.1:8545 --unlocked --sender 0xDe91…0DE9 --broadcast --slow --libraries src/libraries/ArgusV6LaunchMath.sol:ArgusV6LaunchMath:0x4593414a298C0602EaAEB870720769B592F05331 --out out/linked --cache-path cache/linked` |
| 8 | `bundle1` | each `transactions[i]` of `portal9-safe-bundle-configure.anvil.json`: `cast send <to> <data> --from <Safe> --unlocked` |
| 9 | `fundsafe` | holders → Safe: 1.0 USDC, 0.444217 EURC, 40 ARGUS (31.10 needed) |
| 10 | `bundle2` | each transaction of `portal9-safe-bundle-baskets.anvil.json`, from the Safe |
| 11 | `check` | `forge script script/CheckPortal9.s.sol:CheckPortal9 --rpc-url http://127.0.0.1:8545` (no broadcast) |
| 12 | `signers` | Safe: `IdentityClaims.setSignerSet([0x51,0x52,0x53], 2)`, then `LineControl.unpause()` |
| 13 | `fundcreator` | holders → creator: 2,000 USDC, 2,000 EURC, 0.02 cirBTC, 0.5 WETH, 150,000 ARGUS |
| 14 | `launch` | `forge script script/CanaryPortal9.s.sol:CanaryPortal9Launch … --unlocked --sender 0xC4EA…C4EA70 --broadcast` |
| 15 | `trade` | `anvil_mine 10`, then 8 × (`CanaryPortal9Trade` from the creator; `anvil_mine 1`) |
| 16 | `converge` | `CanaryPortal9Status` (read-only) until all 7 references equal their pool tick, mining 50 blocks at a time |
| 17 | `crank` | `CanaryPortal9Crank` from the keeper (`CANARY_CREATOR` set) |
| 18 | `claim` | `CanaryPortal9Claim` from the creator |

The P7 sequence written from this is in `PORTAL9_DEPLOY_SCRIPTS_REPORT.md` §5.3.

## 3. Funding (impersonated holders, no balance written)

Holders were found from `Transfer` logs in the 5,000 blocks before the pin. Each is an EOA (no code) with the balance read at the pin.

| Asset | Holder | Balance at the pin | Sent to |
|---|---|---|---|
| USDC (native, gas) | `0xe08a…2dfc` | 56,762.80 | stand-ins' gas; Safe 1.0 USDC; creator 2,000 |
| EURC | `0x7b79…e1d5` | 1,605,156 | Safe 0.444217; creator 2,000 |
| cirBTC | `0x04c4…b49c` | 0.4505 | creator 0.02 |
| WETH | `0x15dd…5315` | 1.4289 | creator 0.5 |
| ARGUS | `0x79c2…3e2c` | 560,286 | Safe 40; creator 150,000 |

A holder existed for every asset, so no balance was written. The Safe received ARGUS without a transfer fee from that holder (40.000 arrived).

## 4. Gas

Receipt gas (intrinsic included) on the node. Stages A/B and the canary steps are forge's receipts, the bundles and funding come from `cast send --json`, and the two stand-in deploys from `cast receipt`.

| Step | Transactions | Gas |
|---|---|---|
| Stage A (16 CREATE2 deploys) | 16 | **35,569,391** |
| Stage B (Portal, 7 setters, `portal.wire`) | 9 | **5,589,369** |
| **Deploy, stages A+B** | **25** | **41,158,760** (R17 estimated ~41.1M) |
| Bundle 1 (configure) | 27 | 2,792,780 |
| Bundle 2 (baskets) | 6 | 3,132,091 |
| Signer set / unpause | 1 / 1 | 205,679 / 28,075 |
| Canary launches (7 launches + 13 approvals / basket mints) | 20 | 76,575,723 |
| Canary buys (8 rounds × 7 swaps + approvals and basket mints) | 216 | 22,287,649 |
| Cranks | 7 | 7,325,517 |
| Creator claims | 7 | 1,441,848 |
| Rehearsal-only (gas funding 5, Safe/creator funding 8, stand-in deploys 2) | 15 | 1,114,525 |
| **Total** | **325** | **156,062,647** |

- **At Arc's base fee at the pin (20 gwei), the deploy costs 41,158,760 × 20 gwei ≈ 0.82 USDC.** The largest single transaction is PartsFactory at 4,900,356 gas, well under the 30M block.

Per stage-A deploy (gas): LineControl 489,616 · QuoteRegistry 3,027,709 · FeeRouter 1,125,873 · LaneExecutor 4,380,344 · IdentityClaims 2,734,595 · CreatorRegistry 2,646,171 · TakeoverDesk 2,213,353 · TokenFactory 2,126,992 · PartsFactory 4,900,356 · HookFactory 3,987,919 · v3 reader 902,253 · Aero Lite reader 901,377 · v4 reader 479,907 · BasketFactory 2,044,911 · Zap 1,766,290 · LaunchMath 1,841,725.

Stage B (gas): Portal 4,877,039 · `LaneExecutor.setPortal` 45,181 · `IdentityClaims.wire` 68,313 · `CreatorRegistry.wire` 90,854 · `TakeoverDesk.wire` 45,737 · Token / Parts / Hook `setPortal` 44,969 / 45,058 / 44,969 · `portal.wire` 327,249.

**Launches** (gas):

| Quote | Gas |
|---|---|
| USDC | 10,722,188 |
| EURC | 10,802,149 |
| cirBTC | 10,865,593 |
| WETH | 10,813,963 |
| ARGUS | 10,809,007 |
| bUSDC-EURC | 10,820,337 |
| bUSDC-ARGUS | 10,826,878 |

All are ≤ 12M (§9.2).

**Cranks** (`crank(token)`, both groups each):

| Launch | Gas |
|---|---|
| USDC | 1,065,855 |
| EURC | 1,039,908 |
| cirBTC | 1,041,393 |
| WETH | 1,155,402 |
| ARGUS | 1,035,914 |
| bUSDC-EURC | 993,417 |
| bUSDC-ARGUS | 993,628 |

Every crank receipt carries 2 `Cranked`, 1 `Burned`, 1 `Locked` and 1 `LiquidityAdded` from the executor: BUY and LIQUIDITY both executed, with no skip. Each creator claim paid the creator lane's full budget (USDC 1.68, EURC 1.492571, …; the log has every amount).

USDC-path gas is the stand-in's, not Arc's precompile's (§5).

## 4.1 Every deviation and its fix

| # | Where the real run differed from the written sequence | Fix | Fixed in |
|---|---|---|---|
| D1 | **Arc USDC cannot run on anvil.** Measured: an impersonated holder's `transfer` dies in `0x1800…0000` with `OpcodeNotFound` (the `0xef` marker). The fork tests use cheatcode mocks; a node has no cheatcodes, and no contract can debit another account's native balance | `test/rehearsal/ArcUsdcAnvilStandIn.sol`, installed with `anvil_setCode` at the implementation address (`0xC6AD…3cA6`); the proxy stays. Balance = native / 1e12 + credit − debit, so holders start at their fork balances. Rehearsal-only, labelled | tooling (cannot be fixed on Arc's side; not a production step) |
| D2 | **Arc's WETH asks USDC whether the sender is blocklisted.** Measured: WETH `0x128c…4EDB`'s `transfer` calls a denylist `0x3ebE…F58e`, which calls `USDC.isBlacklisted(from)`. The first stand-in lacked it, and the transfer reverted with empty data | `isBlacklisted` added to the stand-in (returns false; the blocklist is not modelled) | tooling. Production consequence: Q2 |
| D3 | **The stand-in Safe could not receive gas** (no `receive`), and it must send the bundle transactions | `receive() external payable {}` on `StandInSafe` (a real Safe accepts native value) | test stand-in |
| D4 | **The written sequence (R17 §5.2 step 9, spec §10 step 6) puts the canary before `unpause`. That cannot run.** `ArgusV6Portal.sol:294` reverts every launch while `launchesPaused`, and there is no allowlist | The rehearsal ran signer set → `unpause` → canary (this run's order). The P7 runbook is rewritten the same way, with the pauser on standby (DEPLOY_SCRIPTS §5.3); the alternative is Q1 | runbook |
| D5 | **Arc's UniversalRouter decodes the 6-field `ExactInputSingleParams`** (with `minHopPriceX36`). Measured: the 5-field struct reverts in the router's `unlockCallback` at decode (2,076 gas) | `CanaryPortal9Trade` uses `IV4Router.ExactInputSingleParams` from the pinned v4-periphery | canary script |
| D6 | **anvil died mid-`anvil_mine`.** Each new block's EIP-2935 history write reads a fork slot. A 408 from drpc (the second fork URL) panicked anvil 1.7.1 (`mem/mod.rs:1324`, an unwrap) and the node was lost after the 56 buys. One `anvil_mine 250` also outlived cast's client timeout (~1 block/s against the rate-limited RPC) | Node: thirdweb only, `--retries 20 --fork-retry-backoff 2000`, `--state … --state-interval 60`. Driver: mine in chunks of 20 with `--rpc-timeout 600`, and check convergence every 50 blocks. The whole sequence was then re-run from a fresh node (the gas and hashes above are that run) | driver and node command |
| D7 | `tools/portal9-deploy bundle` always wrote the production file names, so a rehearsal config would overwrite them | a variant config `portal9-deploy-config.<v>.json` names every output `<file>.<v>.json` | tool (A4 commit) |
| D8 | Canary basket labels were off by one (an `n++` inside the assignment) | split the statement | canary script |
| D9 | Driver bugs: the `forge inspect <path>` form, a bash 64-bit overflow in a log line, `fundcreator` not idempotent | fixed | driver |
| D10 | The rehearsal log name `*.log` is git-ignored at the root | renamed to `portal9-rehearsal-log.anvil.txt` | driver |

The production scripts' own behaviour matched the written sequence everywhere:

- predictions == deployments;
- stage B refused nothing and its link guard passed;
- bundle 1 starts with `pause()`;
- the checker's mismatch count was 0;
- XAUM and GBPA were never admitted (the checker asserts it).

**Convergence:** after the last buy (block 23,926,617) the references were 252–473 ticks from their pool ticks. At `MAX_STEP` 10 ticks per block that is ≥ 48 blocks. All seven had converged by 23,926,779 (162 blocks later; the first measurement after the interrupted mine, D6).

## 5. What the rehearsal cannot show

1. **The real lock vault** (R-LV-1, still OPEN). `MockLockVault` recorded the `Locked` share; the real vault's terms, events (LV-q6) and failure modes are untested. Stage A refuses until a vault with code is in the config.
2. **The real Safe and its UI on Arc.**
   - Not shown: importing the batch files into the Transaction Builder (the `meta.checksum` follows the Builder's own algorithm, and the serializer matched the JavaScript byte for byte, but no UI has read the file);
   - not shown: owner signatures and the threshold;
   - not shown: the Safe executing each bundle as **one** `MultiSendCallOnly` batch. Here each transaction was a separate transaction from the Safe address. The batch is all-or-nothing and its gas differs: one transaction of ~2.8M (bundle 1) and ~3.1M (bundle 2), both far under 30M.
3. **Arc USDC itself** (D1):
   - the double `Transfer` log;
   - both blocklists;
   - EIP-3009 / `launchWithPermit`;
   - the precompile's gas.
4. **Signing:** the real deploy key's wallet (`--ledger` / keystore), its nonce handling over 25 transactions on a live chain, and Arc's real fee market. `--slow` was used, so each transaction was confirmed before the next.
5. **Arc's block timing:** anvil mined 1 block per transaction and 1 s per mined block. Arc's blocks are sub-second. The hook's 3-second window and the reference's per-block step behave per block; the rehearsal does not measure time-based effects at Arc's pace.
6. **Explorer verification:** submitting the Etherscan inputs and Sourcify, and the per-launch exact matches (§10 step 5).
7. **The P7 values:** the rehearsal used the values measured at 23,926,200. The re-measure at the P7 head and M's approval of it come later.
8. **Keeper infrastructure:** the crank here was one script call. The keeper's simulate-then-send loop (§8.4) is off-chain.

## 6. Files

- **New:**
  - `docs/portal9/deploy/portal9-deploy-config.anvil.json` (hand-written; the committed values plus labelled stand-ins).
  - The rehearsal outputs: `portal9-predicted-addresses.anvil.json`, `portal9-safe-bundle-{configure,baskets}.anvil.{json,md}`, `portal9-rehearsal-log.anvil.txt`.
  - `tools/portal9-rehearsal`, the local-only driver.
  - `contracts-portal9/script/CanaryPortal9.s.sol`: §10 step 6 as scripts (launch, trade, status, crank, claim). It works on any config; a production run needs a wallet flag instead of `--unlocked`.
  - `contracts-portal9/test/rehearsal/ArcUsdcAnvilStandIn.sol`.
  - This report.
- **Changed:**
  - `StandInSafe` (`receive`).
  - `contracts-portal9/.gitignore` (`broadcast/`).
  - `PORTAL9_DEPLOY_SCRIPTS_REPORT.md` §5 (the P7 sequence).
  - `docs/portal9/README.md` (one row).
- **`src/` and `foundry.toml`: untouched by this run.** `foundry.toml` gained p5-fixes' invariant profiles through the A2 merge.

## 7. Questions

1. **Canary before or after unpause (D4).** A launch is impossible while paused, so the spec's "canary, then unpause" cannot run as written. Options:
   - **(a) as rehearsed:** the Safe unpauses, the canary launches immediately and the pauser stands by. The line is public from the unpause on.
   - **(b) no public window:** one Safe batch: `unpause`, the seven canary launches with the **Safe as creator** (no `tx.origin` check in the Portal; the hook salts are mined offline for creator = Safe), then `pause`. Buys, cranks and claims follow while paused (they do not need launches), then a final `unpause`.

   I recommend (b) if a launch from the Safe is acceptable; it needs a small script change to emit the batch. Which?
2. **Arc's WETH consults Circle's USDC blocklist on every transfer** (D2). For a WETH-quoted launch, an escrow or wallet blocklisted by USDC's issuer cannot move WETH either. AR-5 / R14 Q1's analysis assumed only the quote's own issuer. Add WETH's dependence to §15?
3. **Canary funding and size.** Each canary launch needs its seed (1 cent) plus the buys that fund every lane past `minCrankRaw`: 8 × $50 per launch here, about $2,800 across seven launches, mostly recoverable by selling the canary tokens (minus the tax). Who funds it, from which wallet, and is $50 × 8 the right size?
4. **The rehearsal files in the repo** (§6, ~150 KB: the anvil config, its predictions, bundles and run log). Keep them committed as the R18 evidence, or keep only the config and the driver?
5. **Front-end / keeper encoding:** Arc's UniversalRouter takes the 6-field v4 swap struct (D5). Note it for the site and the keeper (off-chain backlog)?
6. **R18 again before P7?** Re-run `tools/portal9-rehearsal all` against the P7 re-measured config (with the head block as the pin) before the mainnet deploy? It is RPC-bound (the fork reads and the mined blocks); a fresh node plus the two via-IR predictions took well under an hour here.

## R17c: canary as Safe transactions

Run R17c, against spec v2.21 (§0.13 R18 Q1, §10 step 6, I-13), 2026-10-03, on branch `portal9/deploy-scripts`. It
supersedes this report's §2 rows 12–18 (`signers` with its unpause, `fundcreator`, `launch`, and the creator's trades, cranks and claim) and question 1. Everything
above is the R18 run as it was.

### What changed

- **The canary is one Safe transaction per canary launch.** Each one runs `approve(Portal, maxSeedQuote)` →
  `LineControl.unpause()` → `Portal.launch` → `LineControl.pause()`.
  - In each launch, the Safe is the creator and payout wallet, the hook salt is mined for the Safe, the parameters are
    the canary defaults (taxes 300/500, allocation 2,000 × 5) and there is no opening buy.
  - A basket's batch first approves its constituents and mints `maxSeedQuote` basket units (7 calls instead of 4). The
    Safe holds no basket units after bundle 2, so the batch cannot work without this.
  - The Arc quotes (USDC, EURC, cirBTC, WETH, ARGUS) need nothing extra. The native-USDC ERC-20 interface takes a
    plain `approve`.
- **Files.** `tools/portal9-deploy bundle --rpc-url <url>` writes `portal9-safe-bundle-canary-<name>.json` (7) and
  `portal9-safe-bundle-canary-claims.json`.
  - Each has a sidecar `.md` and the Transaction Builder checksum, in the R17b schema.
  - The canary needs the live line: the seed at the live price and the basket addresses. So it runs as a read-only
    forge script simulation after bundle 2 and the checker.
  - The script that launched from an EOA (`CanaryPortal9Launch`) is removed.
- **New order.** The driver (`tools/portal9-rehearsal`) and the runbook (`PORTAL9_DEPLOY_SCRIPTS_REPORT.md` §5.3) now
  run:
  1. stage A, stage B, bundle 1, bundle 2, the checker and the stand-in signer set;
  2. the seven canary Safe transactions;
  3. the canary trader's buys, convergence, the keeper's cranks and the Safe's claims batch;
  4. the CTO and recovery dry-runs as `eth_call`;
  5. the final `unpause`.

  The old "unpause, then canary" order is gone from both.
- **How the stand-in Safe runs a batch.** `StandInSafe.exec` runs a batch as ONE transaction by DELEGATECALLing Arc's
  MultiSendCallOnly v1.4.1 (`0x9641…02e2`, present at 23,926,200), the way the Transaction Builder does. An owner
  (`0x0A11CE`, unlocked) sends it. The stand-in checks no signatures.
- **Fork test** `test_deployScripts_canaryAsSafeTransactions`:
  - paused before and after each batch;
  - a non-Safe `launch` reverts `LaunchesPaused` between batches;
  - the Safe is creator of record and payee;
  - 8 buys per launch while paused;
  - every reference converges after 300 blocks;
  - each crank spends lane budget while paused;
  - the claims batch pays the Safe.

### Commands (run 2, the one that passed)

```
# the node: the R18 command with a NEW state file (fresh node, the fork cache under $TMPDIR/p9-r18/home reused)
HOME=$TMPDIR/p9-r18/home anvil --host 127.0.0.1 --port 8545 --accounts 0 --auto-impersonate \
  --fork-url https://5042.rpc.thirdweb.com --fork-block-number 23926200 --retries 20 --fork-retry-backoff 2000 \
  --compute-units-per-second 100 --chain-id 5042 --state $TMPDIR/p9-r17c/state2.json --state-interval 60
# everything, in order
RUN_LABEL="R17c run 2" tools/portal9-rehearsal all
#   node usdc gas standins predict stageA stageB bundle1 fundsafe bundle2 check signers fundcanary canarybundle
#   canary fundtrader trade converge crank claim dryrun unpause
```

All 309 transactions succeeded, 155,591,313 gas in total; the log is in
`deploy/portal9-rehearsal-log.anvil.txt` under `# R17c run 2`. The node was stopped afterwards.

| Step | Txs | Gas | Result |
|---|---|---|---|
| stage A / stage B | 16 / 9 | 35,569,391 / 5,589,369 | same as R18 |
| bundle 1 + bundle 2 (tx by tx, as R18) | 33 | 5,924,792 | |
| checker | 0 | — | 158 checks, 0 mismatches |
| signer set (no unpause) | 1 | 205,679 | |
| canary (7 Safe transactions) | 7 | 76,236,763 | table below |
| trades (8 rounds × 7 buys + approvals) | 216 | 22,482,323 | `launchesPaused = true` throughout |
| converge | — | — | 7/7 after 100 mined blocks (block 23,926,620) |
| cranks (keeper) | 7 | 7,324,078 | paused |
| the Safe's claims batch | 1 | 1,304,002 | the Safe's USDC 5,979,661 → 7,659,661 (+1.68 USDC on the USDC launch alone) |
| dry-runs (`eth_call`, from the desk / the Safe) | 0 | — | 7 × `ctoApply` ok, 7 × `recoverLeg` ok, creator of record unchanged |
| final unpause | 1 | 28,075 | `launchesPaused = false` |

### Gas per canary Safe transaction (Arc block: 30M)

| Canary | Calls | Rehearsal receipt gas | Fork test (`exec` only) | Tx hash (run 2) |
|---|---|---|---|---|
| USDC | 4 | 10,759,813 | 10,662,974 | `0x93e3e108…ee7acc` |
| EURC | 4 | 10,840,015 | 10,660,951 | `0x2a462765…7d9e8` |
| cirBTC | 4 | 10,917,256 | 10,691,133 | `0x3db4a89e…fc9b6` |
| WETH | 4 | 10,839,069 | 10,679,378 | `0x726b8433…e889` |
| ARGUS | 4 | 10,845,977 | 10,661,213 | `0x95b17602…19e66` |
| bUSDC-EURC | 7 | 11,011,646 | 10,828,444 | `0xf7ffeb06…694c1` |
| bUSDC-ARGUS | 7 | 11,022,987 | 10,826,307 | `0xd323a03c…eceac` |
| claims batch | 7 | 1,304,002 | — | `0x49accef9…812f4` |

The largest canary transaction is 11.02M gas, 36.7% of Arc's 30M block. The fork test asserts ≤ 15M for each.
- **Why the rehearsal is higher than the fork test** (+0.10M to +0.23M): the receipt includes the 21,000 intrinsic gas
  and ~2.5 KB of calldata, and the rehearsal's live seeds and mined blocks differ from the test's.
- **Not measured:** a real Safe 1.4.1 adds its signature checks, nonce and event on top of the stand-in. That is
  likely tens of thousands of gas; it does not change the margin.

### Deviations and fixes

| # | What | Fix |
|---|---|---|
| C1 | **Run 1 aborted at canary-EURC: `SeedTooExpensive` (`0x61f517dd`, traced with `cast call --trace`).** The batch set `maxSeedQuote` to exactly the seed read at generation (8,885); minutes later the live seed was 8,886 (ARGUS +0.01% too). The TWAP windows move with time even on a static fork. The USDC batch had gone through first. | `maxSeedQuote` = the seed read + 1% (`CANARY_SEED_TOLERANCE_BPS`, default 100, rounded up; since R17d, v2.22 R17c Q1: default 500 = 5%). The Safe approves exactly `maxSeedQuote`, and a basket mints `maxSeedQuote` units. The launch pulls the live seed. Because of this fix, "approve the Portal for exactly the seed" now means exactly `maxSeedQuote` (Q1). Run 2 ran on a fresh node. |
| C2 | Run 1: `step_canary` split the bundle paths on the space in `Agent Mac`; `jq` read a broken path (exit 2). | `while read` over one path per line. |
| C3 | The driver truncated the run log at `node`; the brief asks to append. | `node` appends a new `# <RUN_LABEL> rehearsal log` section. R18's log and run 1's partial log, with an ABORTED note, stay above run 2. |
| C4 | `_canaryTxs` hit "stack too deep" under via-IR after C1. | The basket prelude moved into `_basketPrelude`. |

C1 and C4 changed code committed in commit 2 (`40c259fe`). They are in this commit, and the fork test was re-run on
them.

### Questions

1. **Seed tolerance.** Is 1% over the seed read at generation right for P7? Measured on the static fork: an exact seed
   cannot survive even minutes. On mainnet, the batches wait for signatures. A rise of more than 1% before execution
   reverts the whole Safe transaction, harmlessly, and needs a regenerate and re-sign. *Answered in v2.22 §0.14 (R17c
   Q1): 5%; done in R17d.*
2. **Leftovers from the tolerance.** After each launch, up to 1% of the seed (≤ 0.01 cent) stays as the Safe's
   allowance to the Portal. A basket also leaves the same amount of basket units in the Safe. Only the Safe's own
   launches can use that allowance, because the Portal pulls from `msg.sender`. Accept, or add `approve(Portal, 0)` as
   a fifth call (~5k gas)? *Answered in v2.22 §0.14 (R17c Q2): reset; done in R17d (5 calls, a basket's 8).*
3. **Deadline.** Each canary launch's deadline is 7 days from the read block (`CANARY_DEADLINE_SECONDS`). OK?
4. **Claims as a Safe batch.** I added `portal9-safe-bundle-canary-claims.json`: one Safe transaction, `claimCreator()`
   on each canary escrow, with the escrows predicted from the Safe. `claimCreator` is permissionless (it pays the
   payee), so any wallet could do it instead. Keep the file?
5. **P7 wallets.** Which wallets are the canary trader and the keeper (not the Safe, not the deploy key)? And does the
   Safe send the trader's ~$2,800 from the treasury in its own transaction before step 12.4?
6. **A real Safe in the rehearsal.** Arc has the Safe 1.4.1 singleton (`0x41675C09…7461a`) and MultiSendCallOnly.
   The mandatory re-run before P7 (v2.21 R18 Q6) could use a real Safe proxy instead of the stand-in. The owners would
   approve hashes while unlocked, so no key is needed. That would measure the real overhead and exercise
   `execTransaction`. It changes the anvil config's Safe address. Do it?
7. **Bundles 1 and 2 as one transaction each.** The rehearsal still applies them transaction by transaction, as in
   R18. Run them through `exec` and MultiSendCallOnly like the canary (bundle 1 ~2.8M, bundle 2 ~3.1M gas)?
8. **P7 canary files.** Commit the canary batches generated against mainnet as deploy evidence, like the anvil ones?

### R17d

Run R17d, against spec v2.22 (§0.14 R17c Q1, Q2, Q5; §10 step 6; I-13), 2026-10-04, on branch
`portal9/deploy-scripts`. It applies v2.22's canary follow-ups and rehearses them on a fresh node. Not in this run (they
belong to the P7-prep rehearsal): a real Safe v1.4.1 proxy (R17c Q6) and bundles 1 and 2 as one Safe transaction each
(R17c Q7). The stand-in Safe and the tx-by-tx bundles 1 and 2 are as in R17c.

#### What changed

- **Seed tolerance 5%** (R17c Q1). `CANARY_SEED_TOLERANCE_BPS` defaults to 500. The USDC batch now approves 10,500 raw
  for a 10,000 seed (R17c: 10,100). The scripts, the batch summaries and the runbook say 5%; the R17c text above keeps
  its 1% as history, with a note.
- **Allowance reset** (R17c Q2). Each canary batch ends with `approve(Portal, 0)` on the token it approved: the quote,
  or for a basket the basket token. A quote's batch is 5 calls, a basket's 8. The basket mint pulls exactly the
  constituent approvals, so those end at 0 too. The spare basket units (≤ 5% of a one-cent seed) stay with the Safe.
- **`canaryTrader` and `keeper` in the deploy config** (R17c Q5), under `addresses`.
  - The production config has both null. `measure.py --write` keeps them once filled, like the six input addresses.
  - The anvil config has the existing stand-ins: trader `0xC4EA70…C4EA70`, keeper `0x4EE9E7…4EE9`.
  - Every canary script (`_ctx`) and `tools/portal9-deploy bundle --rpc-url` refuse on null with `Portal9: config
    address canaryTrader is null - fill it before running` (or `keeper`), and refuse either one equal to the Safe.
    The deploy stages and bundles 1 and 2 do not need them and do not check them.
  - `CanaryPortal9Trade` refuses a sender other than `canaryTrader`; `CanaryPortal9Crank` one other than `keeper`.
  - The driver reads both from the config instead of hard-coding them.
- **The canary-fund batch** (R17c Q5): `portal9-safe-bundle-canary-fund.json` + `.md`, written by `bundle --rpc-url`
  with the other canary files.
  - It is ONE Safe transaction: one `transfer(canaryTrader, amount)` per token, 5 here (USDC, EURC, cirBTC, WETH,
    ARGUS; the baskets' constituents are among them).
  - Each amount: for a quote, 8 × $50 at the live price (`QuoteRegistry.priceUsd`, the price the Portal reads),
    rounded up, plus 5% rounded up; for a basket, 8 × the constituents that minting one buy's basket units pulls
    (`amountsFor(units, true)`), plus 5%. The `.md` gives the per-launch breakdown of every amount.
  - `CanaryPortal9Trade` now buys $50 at the same live price (R17c bought `minCrankRaw × 50`, ~$50 at the pin price),
    so the funding is what the buys spend. It refuses a buy the trader cannot cover with a clear message.
  - The trader needs nothing else from the Safe: its Permit2 approvals are its own, made inside each buy. Its gas is
    separate (question 1).
  - The driver's `fundtrader` step now executes this batch from the stand-in Safe (an owner calls `exec`, as for the
    canary batches) instead of impersonating holders. The Safe itself is still funded by holders, as the treasury
    stand-in: `fundcanary` now sends it the seeds plus the trader's buys.
- **Order** (runbook §5.3 step 12): canary batches → **canary-fund batch** → trades → convergence → cranks → claims →
  dry-runs → final unpause.

#### Commands

```
# the node: the R18 command with a NEW state file (fresh node; fork cache under $TMPDIR/p9-r18/home)
HOME=$TMPDIR/p9-r18/home anvil --host 127.0.0.1 --port 8545 --accounts 0 --auto-impersonate \
  --fork-url https://5042.rpc.thirdweb.com --fork-block-number 23926200 --retries 20 --fork-retry-backoff 2000 \
  --compute-units-per-second 100 --chain-id 5042 --state $TMPDIR/p9-r17d/state.json --state-interval 60
# everything, in order
RUN_LABEL="R17d run 3" tools/portal9-rehearsal all
#   node usdc gas standins predict stageA stageB bundle1 fundsafe bundle2 check signers fundcanary canarybundle
#   canary fundtrader trade converge crank claim dryrun unpause
```

The run passed on the first attempt (exit 0). The log is in `deploy/portal9-rehearsal-log.anvil.txt` under
`# R17d run 3`, followed by a few read-only post-run reads. The node was stopped afterwards. Port 8545 was checked free
first.

#### What the run asserted (each line is in the log)

- **Paused around every canary transaction.** `launchesPaused = true` before and after each of the 7 canary Safe
  transactions. Between them, an `eth_call` of that batch's own `launch` from the trader reverted `LaunchesPaused`
  (`0x07b3e48e`), 7 of 7.
- **Allowance 0.** After each canary transaction, `allowance(Safe, Portal)` on the approved token was 0, 7 of 7. For
  both baskets, `allowance(Safe, basket)` was also 0 on each constituent. The driver also checked that each batch ends
  with exactly `approve(Portal, 0)`. Post-run, all 7 are still 0.
- **Creator.** `PORTAL9_CANARY_TOKEN` shows the Safe as creator of record and payee on all 7 launches.
- **The funding transaction.** Paused before and after. Every call was checked to be `transfer(canaryTrader, …)`
  before execution. Each balance delta equals the batch's amount exactly (table below).
- **While paused.** Trades (216 transactions; `launchesPaused = true` at the start of the step), convergence (7/7
  after 100 mined blocks, block 23,926,617), the keeper's cranks (paused), the Safe's claims batch (paused; the Safe's
  USDC 1,167,958,168 → 1,169,638,168, +1.68 USDC), the dry-runs (paused; 7 × `ctoApply` from the desk and 7 ×
  `recoverLeg` from the Safe as `eth_call`, each ok, creator of record unchanged).
- **The checker.** 158 checks, 0 mismatches.
- **The final unpause.** `launchesPaused = true` before, `false` after (28,075 gas).

#### Gas per canary Safe transaction (Arc block: 30M)

| Canary | Calls | Rehearsal receipt gas | Fork test (`exec` only) | Fork test vs R17c | Tx hash (run 3) |
|---|---|---|---|---|---|
| USDC | 5 | 10,744,168 | 10,666,740 | +3,766 | `0x7220836a…582381` |
| EURC | 5 | 10,825,042 | 10,664,716 | +3,765 | `0xdf3d6cd6…dc6a5` |
| cirBTC | 5 | 10,902,155 | 10,694,987 | +3,854 | `0x67e14e27…d581` |
| WETH | 5 | 10,825,592 | 10,684,874 | +5,496 | `0xa374bb97…4fbf` |
| ARGUS | 5 | 10,830,642 | 10,664,714 | +3,501 | `0x6fc502c6…cd98` |
| bUSDC-EURC | 8 | 10,995,669 | 10,831,388 | +2,944 | `0x1fe2ac46…390d` |
| bUSDC-ARGUS | 8 | 11,007,170 | 10,829,280 | +2,973 | `0xf3f08a66…5bba` |
| **canary-fund** | 5 | **270,258** | 124,052 | new | `0xdf7ff853…3c1e` |
| claims batch | 7 | 1,304,002 | — | unchanged | `0x8b06fbdb…89a1e` |

- The reset costs ~3–5.5k gas per batch (the fork test column, same block and seeds as R17c's test). The rehearsal's
  receipts are lower than R17c's for some batches (USDC 10,759,813 → 10,744,168) because the live seeds and the node
  state differ between runs; they are not comparable to a few thousand gas.
- The largest canary transaction is 11.01M gas, 36.7% of Arc's 30M block. The fork test asserts ≤ 15M for each.
- The canary-fund receipt (270,258) is about twice the fork test's `exec`-only figure (124,052). The receipt adds the
  21,000 intrinsic gas and the calldata; the two runs also use different USDC stand-ins (the test's `ArcUsdc.install`,
  the node's `ArcUsdcAnvilStandIn`). Not investigated further; either is under 1% of a block.

#### The canary trader's balances (`0xC4EA70…C4EA70`)

| Token | Before the fund batch | Received (= the batch) | After the fund batch | After the 8 rounds (post-run read) |
|---|---|---|---|---|
| USDC | 5,000,000 (the gas step's 5 native USDC) | 840,021,093 | 845,021,093 | 44,988,504 |
| EURC | 0 | 559,760,460 | 559,760,460 | 26,655,260 |
| cirBTC | 0 | 498,750 | 498,750 | 23,750 |
| WETH | 0 | 157,606,549,632,127,462 | 157,606,549,632,127,462 | 7,520,082,438,725,406 |
| ARGUS | 0 | 39,190,670,043,434,628,857,452 | same | 1,862,334,409,349,737,010,466 |

- The batch's breakdown: USDC = 420.00 (USDC launch) + 210.01 (bUSDC-EURC leg) + 210.01 (bUSDC-ARGUS leg); EURC =
  373.18 + 186.58 (bUSDC-EURC leg); cirBTC 0.0049875; WETH 0.1576; ARGUS 26,127.5 + 13,063.1 (bUSDC-ARGUS leg). In
  all, 7 × $420 = $2,940 at the live price.
- What the buys used: EURC and cirBTC exactly the generated need; WETH 0.01% less; ARGUS 0.01% more, and USDC 12,501
  raw (0.0125 USDC) more through the bUSDC-ARGUS leg. Each buy is priced at trade time, and the TWAPs moved by ~0.01%
  between generation and the trades. The 5% covers that with room to spare: what is left is ~4.76% of each amount
  (5/105), less that drift.
- The trader's gas does not show here: its native balance only went from 5 to 4.99999976 over 216 transactions
  (~10⁴ wei per gas on this node). See question 1 for Arc.

#### Steps, transactions and gas (run 3)

| Step | Txs | Gas | R17c run 2 |
|---|---|---|---|
| native gas to the stand-ins | 6 | 126,062 | same |
| stage A / stage B | 16 / 9 | 35,569,391 / 5,589,369 | same |
| bundle 1 + bundle 2 (tx by tx) | 33 | 5,924,747 | 5,924,792 |
| the Safe's bundle-2 funding (holders) | 3 | 211,308 | |
| signer set (no unpause) | 1 | 205,679 | same |
| the Safe's canary funding (holders: seeds + the trader's buys) | 5 | 293,143 | 4 (seeds only; USDC was already held) |
| canary (7 Safe transactions) | 7 | 76,130,438 | 76,236,763 |
| **canary-fund (1 Safe transaction)** | **1** | **270,258** | 5 holder transfers to the trader |
| trades (8 rounds × 7 buys + approvals) | 216 | 22,486,986 | 22,482,323 |
| cranks (keeper) | 7 | 7,323,712 | 7,324,078 |
| the Safe's claims batch | 1 | 1,304,002 | same |
| final unpause | 1 | 28,075 | same |
| **Total** | **306** | **155,463,170** | 309, 155,591,313 |

The two stand-in deployments (`forge create`, the Safe and the lock vault) are not in the total, as in R17c.

#### Deviations and fixes

| # | What | Fix |
|---|---|---|
| D1 | `_canaryFundTxs` hit "stack too deep" under via-IR (the per-token arrays plus the basket loop). | The running totals moved into a memory struct `CanaryFund`, and each launch's share into `_fundLaunch` / `_addFund`. In commit 2. |
| D2 | `forge fmt` re-wrapped two lines commit 2 did not otherwise touch. One of them carries a `forge-lint: disable-next-line(unsafe-typecast)` comment, which then pointed at the wrong line, and `forge build -D warnings` failed on the lint. | Both lines restored to their committed form. `make ci` does not run `fmt-check`. In commit 2. |
| — | The rehearsal itself: none. Run 3 passed on the first attempt. | — |

The fork test was re-run on commit 2 (6/6 in `ArgusV6DeployScripts.t.sol`). `make ci` was green at commits 1, 2 and 3:
545/545 tests in 53 suites, reqs 107/107 on-chain MUSTs cited.

#### Questions

1. **The trader's gas on Arc.** Arc's gas is USDC, paid from the same balance as the trader's USDC buys. The fund batch
   sends exactly the buys + 5%, with no separate gas line. The trader's 216 transactions used 22.49M gas. At Arc's
   gas price read on 2026-10-04 (20 gwei, `cast gas-price` on the public RPC, read-only) that is ~0.45 USDC, against
   ~40 USDC of tolerance on its USDC. The rehearsal cannot show this (the node's gas is nearly free). Leave it inside
   the tolerance, or add an explicit gas transfer (e.g. 5 USDC) to the fund batch?
2. **Live-price buys.** To make "exactly what its buys need" hold, `CanaryPortal9Trade` now buys $50 at the live price
   (the fund batch's price), not `minCrankRaw × 50` (~$50 at the pin price). Each buy is still priced at trade time,
   so it can differ from the funded amount by the price move since generation (~0.01% here). OK, or should the trade
   script instead spend exactly the funded amount ÷ 8 (bought at whatever price holds)?
3. **Where null refuses.** I made `canaryTrader` and `keeper` refuse only where they are used: the canary scripts and
   `bundle --rpc-url`. The deploy stages and bundles 1 and 2 run without them, so the line can be deployed before M
   names the trader. Is that the intended reading of "like every other null address", or should every script refuse?
4. **What the trader keeps.** After the canary the trader holds ~4.8% of each funded amount (~$140 in all here), plus
   the canary tokens it bought. §10 step 6 says the canary cost is mostly recovered by selling the canary tokens. Should
   the runbook add a step where the trader sells and returns the quotes to the treasury, or is that M's call at P7?
5. **Fork-test RPC fallback.** `test/deploy/ArgusV6DeployScripts.t.sol` still falls back to `https://arc.drpc.org`
   when `ARC_RPC_URL` is unset. v2.22 R16a Q3 removes that fallback from every fork test. That is R16a's change, not this
   run's, so I left it. Confirm it lands with R16a and reaches this file when the branches merge?
