# Portal 9 deploy runbook (P7, Arc mainnet): the hand-off pack for Potato

- **Date:** 2026-10-06. **Branch:** ~~`codex/argus-portal9-integration` (PR #143, base `arc-chain`)~~
  `portal9/audit-final-1`, the commit tagged ~~`portal9-audit-2026-10-19`~~ ~~**`portal9-audit-2026-10-21`** (run A8, re-made by run A9 on its tip, 2026-10-21; keeper `379218e2`; `src/` and
  `script/` identical to `portal9-audit-2026-10-19`'s, so every address and bundle below stands)~~ ~~**`portal9-audit-2026-10-26`**~~
  **Today's values (round 9, 2026-11-09): `$AUDIT` is the tag `portal9-audit-2026-11-08` on `903aa7d9d0740c8417dc77215c70939646ebb711` (`arc-chain` with Migrate and round 8's
  fixes merged; `src/` tree `1d6915f4` unchanged; `export AUDIT=$(git rev-parse portal9-audit-2026-11-08^{})`; record
  `docs/portal9/audit/round9/RETEST.md`). The keeper's F7 fix (`docs/portal9/audit/round9/FIX_F7.md`) is on `arc-chain`
  after the tag, outside the audited paths. Superseded, not moved: run A23's values (2026-11-03), the tag
  `portal9-audit-2026-11-03` on `cd2da081` with keeper `ca2af9d2` (`portal9/audit-final-1-keeper`,
  run B18 and its follow-ups) and site spec `5f82d00a` (`portal9/audit-final-1-site`, run C9); `src/` identical to `3fe7f7b7`'s; the line's
  predicted file unchanged (sha256 `7b62a9ab…3943`), the add-on's `dbac925f…95fb4`. This runbook's §6.8 and §9 (A23) are docs after the tag:
  read them at the branch's head. Superseded, not moved:**
  ~~**`portal9-audit-2026-10-30`**~~ (run A21, 2026-10-30; keeper `0f5ee432`, site `f7618e8d`; on `8cabeeb5`, tag object
  `456f351b`; `src/` identical to `3fe7f7b7`'s; the predicted file unchanged (sha256 `7b62a9ab…3943`); `script/` (CheckPortal9's
  post-unpause stage) and the tools changed (§4.24); it supersedes `-10-28`, not moved. **Use now (run A22, 2026-10-31):
  this tag (`8cabeeb5`) with keeper `3a5500ec` (`portal9/audit-final-1-keeper`, run B17: AF-369 fixed in `a4d79665`,
  the rehearsal driver reads a post-drop manifest) and site spec `baa158d0` (`portal9/audit-final-1-site`, run C8);
  the tag message's keeper and site are run A21's.** Run A18's tag, for the record:)
  ~~**`portal9-audit-2026-10-28`**~~ (run A18, 2026-10-28; keeper `1a29cae1`, site `f7618e8d`; its full commit hash is `git rev-parse
  portal9-audit-2026-10-28^{}`, also in the tag message and the session log (am-14); `src/` identical to `3fe7f7b7`'s and every deploy
  artefact, the `.anvil` set included, to run A17's `f74f4dea`, so every address and bundle below stands; `script/` (the
  generated `postDeployVenues()`, read by no deploy script) and `tools/deploy-config` changed (the post-deploy venue path,
  §6.7; the official host's limits, §3.2); it supersedes `-10-27`, not moved. Run A17's tag, for the record:
  `portal9-audit-2026-10-27` (run A17, 2026-10-27; keeper `1a29cae1`, site `f7618e8d`; its full commit hash is `git
  rev-parse portal9-audit-2026-10-27^{}`, also in the tag message and the session log (am-13); `src/` identical to
  `portal9-audit-2026-10-19`'s, so every predicted address stands; `script/`, `tools/deploy-config` and
  `tools/portal9-broadcast` changed in run A17, so the bundles are the `.anvil` set regenerated in §9 (A17); it supersedes
  `-10-26`, not moved. Run A14's tag, for the record: `portal9-audit-2026-10-26`
  (run A14, 2026-10-26; keeper `14a9c77d`, site `f7618e8d`; its full commit hash is `git rev-parse portal9-audit-2026-10-26^{}`,
  also in the tag message and the session log (am-11): it cannot be written into the tagged commit itself; `src/`
  identical to `portal9-audit-2026-10-19`'s, so every predicted address below stands; `script/`, `tools/deploy-config`,
  `tools/portal9-deploy` and `tools/portal9-broadcast` changed since, in runs A12–A14, so the bundles are the `.anvil`
  set regenerated in §9 (A12)). It supersedes `portal9-audit-2026-10-25` (run A13; not moved). **Spec:** ~~v2.26
  (`docs/portal9/ARGUS_PORTAL9_PRD_FINAL_v2.26_2026-10-06.md`)~~ v2.32
  (`docs/portal9/ARGUS_PORTAL9_PRD_FINAL_v2.32_2026-10-19.md`), §10 deployment, §11 migration, §8.4 / §8.4c.
  **Corrected 2026-10-21 (run A7):** the branch, the spec and the tag, and the stale lines run A7 found (AF-138: §1 rows 5, 8, 17, the
  known-values note, §2's counts, §3 steps 4, 5 and 7, the price-read cap's line, §3.2, §5 items 2, 4 and 5, §6.3),
  each marked where it stands.
- **Run A12 (2026-10-25, M's rulings of 2026-10-25; `docs/portal9/audit/P9_AUDIT_FINAL_CHANGES.md` §4.16): six quotes
  at deploy, eight canaries, EURC on two pools, the canary manifest.** WETH is **not admitted at deploy** (run A11 found
  its only pool at 0.743x its liquidity floor at head 27,832,504, so `priceUsd(WETH)` was not ok and no second WETH/USDC
  pool qualified; Tooling D1 I2 reversed for WETH only): the Safe admits it later by **§6.4**. EURC prices from **two
  TWAP pools** (Aero Lite primary, Uniswap v3 fee-500 `0x6fd5F2fb831940DcD61A98c5B3aCB7D8C6f3bFc1`, band 25 bps;
  PRICE-1 reversed for EURC only). Bundle 1 is 29 calls; the canaries are **eight** (USDC, EURC, cirBTC, XAUM, ARGUS,
  GBPA, bUSDC-EURC, bUSDC-ARGUS) at Safe tx nonces **3–10**, the fund at 11, the claims at 12, the unpause at 13
  (`nonce()` 14 after). **Every count and nonce from 12.3 on is read from the canary manifest**
  `docs/portal9/deploy/portal9-canary-manifest.json`, written at 12.2 by `tools/portal9-deploy bundle` (the canary set
  actually built, and since run A13 the chain and Safe it belongs to, `chainId` / `safe`, refused elsewhere when they
  are not the config's; `tools/portal9-deploy canary-manifest` prints the plan): a quote that cannot price at 12.2 refuses the
  build unless named in `--skip-unpriced <QUOTE>` (never silent; §6.3), and a canary whose batch reverts after the build
  because its quote drained is dropped by `canary-manifest --drop` ~~with every later nonce shifted~~ (**run A21: no nonce
  moves; the dropped canary's nonce is consumed by a Safe rejection**) (§6.3). **§6.5** is the
  procedure for adding or replacing a price pool (an alert, a read-only re-measure with the factory enumeration, M's
  decision, a Safe `setPricePools` bundle verified by `verify_batch.py`, the post-execution check, the follow-up PR).
  `script/` and `tools/deploy-config` changed in this run, so **the next hand-off tag's audit scope includes them**
  (the `$AUDIT` commit changes; `contracts-portal9/src` did not, so every predicted address stands).
- **Run A17 (2026-10-27, M's rulings of 2026-10-27; `docs/portal9/audit/P9_AUDIT_FINAL_CHANGES.md` §4.20): five quotes
  at deploy, seven canaries, EURC on its Uniswap v3 pool alone.** Aero fully launched on Arc on 2026-10-21 with a new CL
  factory, `0x7F83235643181E440433400a027618Cd50879751`, and liquidity is leaving the Aero Lite factory for it (runs A16
  and A16b, read-only, head 28,070,266). **GBPA is not admitted at deploy** (its Aero Lite route pool held about $17,
  0.000263x its floor; its new pool is on `0x7F83`, which the registry cannot price from until the Safe approves it):
  the Safe admits it later by **§6.4**, like WETH. **EURC prices from the v3 fee-500 pool alone** (band 0; §1 "Price
  sources"). Bundle 1 is **27 calls** (5 `admitQuote` + 4 `setPricePools`); the canaries are **seven** (USDC, EURC,
  cirBTC, XAUM, ARGUS, bUSDC-EURC, bUSDC-ARGUS) at Safe tx nonces **3–9**, the fund at **10** (5 transfers), the claims
  at **11**, the unpause at **12** (`nonce()` **13** after), as the canary manifest gives them (§9 (A17)). Nothing in
  this run approves `0x7F83` or adds a pool on it: run A18 builds that path (a Safe batch after deploy). `script/` and
  `tools/` changed again, so the hand-off tag `portal9-audit-2026-10-27` is the new `$AUDIT` (`src/` unchanged).
- **Run A20 (2026-10-28, M's decisions of 2026-10-28; `docs/portal9/audit/P9_AUDIT_FINAL_CHANGES.md` §4.23): one Safe
  transaction after the unpause, step 12.11a.** Aero's full-launch factory `0x7F83235643181E440433400a027618Cd50879751`
  goes into `LineControl.dexFactories` by **`LineControl.addDexFactory(0x7F83…, 2)`** (`2` = `CL_TICKSPACING`), made by
  hand in the Safe UI at Safe tx nonce **13** (the manifest's `unpause.nonceAfter`) right after 12.11's unpause, so the
  Safe's `nonce()` is **14 at the end** (12.12, 12.13), not 13. Bundle 1, the manifest and the nonce plan up to the
  unpause are unchanged (no audited path changed; `$AUDIT` is still `portal9-audit-2026-10-28`). Archery v3 is not
  approved as a price venue (§6.7, register DR-C-111).
- **Run A21 (2026-10-30, M's decisions of 2026-10-30 and Andrew's round 7; `docs/portal9/audit/P9_AUDIT_FINAL_CHANGES.md`
  §4.24): a second Safe transaction after the unpause, step 12.11b.** Aero's `0x7F83` is approved as an
  `AERO_LITE_TWAP` price venue on deploy day (`QuoteRegistry.setPriceVenue(0x7F83…, AERO_LITE_TWAP, true)`, §6.7's
  procedure, built by `venues.py` and checked by `verify_batch.py`) at Safe tx nonce **14**, right after 12.11a, so the
  Safe's `nonce()` is **15 at the end** (12.12, 12.13). It approves the venue only: no route changes on deploy day.
  12.11a and 12.11b are in the canary manifest's plan (`dexFactory`, `priceVenue`): every tool and check reads their
  nonces there. A canary dropped by §6.3 no longer shifts any nonce: its nonce is consumed by a Safe rejection.
- **Round 10 (owner ruling 2026-11-09; agreed by M (Slabz) on 2026-11-10, as relayed by the owner;
  `docs/portal9/audit/round10/RETEST.md`): the owner Safe is the existing 2-of-3 ops Safe
  `0xf5A088fd51f93f798AD3f11e13B737DeD990eeEB`, used as it is, `buybackWallet` among its owners.** M also agreed (the
  same relay) that the identity signers are off at deploy: `setSignerSet` (step 9) sets the keyless set, three
  hash-derived addresses for which no key exists, and the Safe sets real signers later; `line.identitySigners` and
  `addresses.identityColdSigner` are filled after the re-measure (`measure.py --write` resets the signers). M's
  approval of the final config is still the approval file after the re-measure (`remeasure.py approve --by M`). For that Safe only, the
  ruling replaces §1 rows 1 and 2 and the deploy-scripts report's §5.1 / IA-R3c rules that the Safe is new, has executed
  nothing before bundle 1 (`nonce()` 0), has no module, and that `buybackWallet` is not an owner. Its owners are
  `buybackWallet` (the ARGUS dev wallet `0x7d613c63…beE4`), `0x80e550d9…5C02` and `0x9d8E7171…44a7`, threshold 2; on
  2026-11-10 it had two modules (`0xb4f1f596…204b`, the identity attest module, then `0x09F375Ce…d7Ca`, the quote
  admission module) and `nonce()` 16. **Owner ruling, 2026-11-10: the owner keeps both modules with their current keys
  through the deploy, and rotates or removes them after Portal 9; no Safe transaction before the deploy, so N stays 16.**
  The config's `safePin` records what was reviewed: singleton, owners, threshold, fallback handler, the modules in list
  order with their runtime code hashes (an empty list is valid), `expectedLiveNonce` and `reviewedThroughBlock`. A pin
  may also hold, per kept module, a key that must be off (`moduleKeyGetters` must not answer `moduleDeniedKeys` unless
  `moduleOffGetters` answers true; a code hash pins the code, not the key in its storage); the committed pin holds none,
  by the ruling above. The tools honour it only while every pinned fact holds on chain
  (`tools/deploy-config/safe_pin.py`; the forge gate's `_safePinProblem` and checks 3, 12, 14), and only for
  `Portal9ArcConstants.PINNED_OPS_SAFE`; any drift refuses. Unchanged: v1.4.1 only, guard and module guard empty, the
  creation transaction verified, and every other operational key refused as an owner. **Nonces, without an off-by-one:
  `expectedLiveNonce` (N) is the Safe's `nonce()` when its history was reviewed (transactions 0 .. N - 1; N = 16 today:
  reviewed through nonce 15, block 23,247,684), it must still read N before bundle 1, and bundle 1 signs at Safe tx
  nonce N. The deploy's Safe transaction k (k = 0..14) signs at N + k** (the plan below, §3 "Round 10: the plan with
  base N"); the preflight's and `prewire`'s default is N. Before bundle 1 the preflight also refuses any log the Safe
  emitted after `reviewedThroughBlock` (30,475,061 today, p9-opsafe-review's full scan) except `SafeReceived` (value
  sent to it) and the pinned modules' own executions: an X / GitHub claim through the site makes the attest module
  execute from the Safe (`SafeModuleTransaction` and `ExecutionFromModuleSuccess` naming the module, and `SignMsg` from
  its SignMessageLib delegatecall in the same transaction, whose `signedMessages(hash)` must read 0 at the head: no
  standing signed message), which moves no `nonce()`. A module not in the pin, a
  `SignMsg` without a pinned module's execution, an owner transaction, an `approveHash`, or any owner, threshold,
  module, guard, handler or singleton change is refused. The token funding of 12.1 logs from the token contracts, not
  the Safe. Any Safe transaction before the deploy moves N: then read the chain again and re-pin before the preflight
  and before M approves the config. **Also round 10 (2026-11-10):** `addresses.teamWallet` is the owner's treasury fee
  Safe `0xDa7809Cbc5EfbB07b1d602121d32FFCC702D20b8` (owner ruling); `rpc.paidNodeHosts` holds the owner's QuickNode
  host `aged-autumn-lambo.arc-mainnet.quiknode.pro` (host only, §1 row 8; the keyed URL stays in `ARC_RPC_URL`); and
  every JSON-RPC request the Python tools send carries a fixed User-Agent (the official host answers urllib's default
  with HTTP 403, so `tools/portal9-deploy`'s `--rpc-url arc` checks refused that host before).
- **What this is.** The P7 sequence in the order Potato and the Safe signers run it, built only from what already
  exists. **The authoritative command text is `docs/portal9/PORTAL9_DEPLOY_SCRIPTS_REPORT.md` §5.3** (written in R17,
  updated through IA-F3b and IA-M2). This runbook adds the inputs list (§1), a preflight (§2), the Safe-nonce table
  (§3), the post-step checks, verification by hand (§5), forwarding (§7) and abort points (§8). Where this file and
  §5.3 differ, §5.3 wins (except the tool-first rule, §3, which overrides it); report the difference.
- **Who does what.** Potato and the Safe signers do the real deploy. **M (or Potato) runs every broadcast with the
  deploy key's wallet flag; an agent never does.** Nothing here signs, holds or reads a key.
- **Evidence it matches the scripts:** the dry run on a local anvil fork, §9.
- **P9 audit final changes, run A (2026-10-16, session (al); `docs/portal9/audit/P9_AUDIT_FINAL_CHANGES.md` §4.2):**
  - **AF-13:** no RPC URL on any command line. Set the URLs once in the shell's environment (§3, "Shell setup") and
    pass `--rpc-url arc` (and `arc2` for the second RPC); `ARC_RPC_URL` must be on an official Arc host or the host
    pinned in `rpc.paidNodeHosts` (§1 row 8).
  - **AF-10:** the USDC canary buys (12.5) and the canary cranks (12.7) do not run from forge. **AF-18 (M,
    2026-10-17; run A2):** the USDC canary buys run from `tools/portal9-broadcast canary-trade-usdc` (cast against the
    real node); the canary cranks from the keeper's driver.
  - **AF-11 / AF-91:** a freshness extension (§3.2) for a deploy that runs past 170,000 blocks, and bounds on every
    re-measured value (`tools/deploy-config/remeasure.py`).
  - **AF-12:** §6.3's canary recovery rewritten against the current ABI (Safe nonces ~~3–11~~ 3–10 since run A12), with the dev-lock case.
  - **AF-14:** §8: launches are paused from construction.
  - **AF-16 / AF-93 / AF-61:** tighter batch bounds and the anchor sheet's live values (§3.1); bundles bound to the
    predicted file; stand-ins and a vault at an excluded address refused by the gate.
  - **AF-17:** `tools/portal9-rehearsal --fresh`.
  - **AF-25:** the keeper cutover order (§10).
- **v2.30 (2026-10-12, session (aa); spec v2.30 §0.22, `docs/portal9/V5.md`):** the vesting vault is deployed **in stage A** with the line (17 line contracts; no external input: §1 row 10 is removed); the **EURC canary carries a partial dev lock** (12.1 funds its opening buy before 12.2; 12.2's EURC batch carries the lock; 12.6 prints and checks `PORTAL9_CANARY_DEVLOCK`; 12.11's event scan expects exactly one `Locked`); ~~the Safe's canary dev-lock tokens follow the sell-back rule (12.12, §6.1; **a gap OPEN**)~~ **the Safe holds its canary dev-lock tokens** (M, 2026-10-12, final; §6.1, last part; no sell-back, no step); and the USDC canary buy at 12.5 cannot be quoted by forge against the real chain (**OPEN**, pre-existing). The §9 rehearsal record predates V5; the regeneration window (predicted addresses, `.anvil` bundles, anchor sheet, rehearsal fixture and log) has not run.

> 🔴 **RULE (M, 2026-10-07): never run the forge deploy, bundle or canary scripts directly. Always go through
> `tools/portal9-deploy`**, whose subcommands run their gates first (`safe-creation` and `check` verify the Safe's
> creation transaction; `bundle` re-predicts and refuses a predicted file that differs). The only direct `forge script`
> runs allowed are the ones the tool has no subcommand for (it never broadcasts or signs), listed in §3, "The
> tool-first rule", in that table's order. **This rule overrides §4 and §5.3 of the deploy-scripts report where they
> differ.** The rehearsal on an `.anvil.json` copy (§3 step 2) is exempt. **Run A23: the add-on adds no exception:** its deploy goes through `tools/portal9-broadcast addon-deploy`, its Safe batches through `addon_batch.py`, `venues.py` and `price_pools.py`, and no direct `forge script` of `DeployAddon` broadcasts (§6.8).
>
> **Why: M ruled (2026-10-07) that two (j) findings stay logged, not fixed** (`docs/portal9/audit/AUDIT_CHANGELOG.md`,
> row J-R2-SC, the (j) entry's Lows, and entry (k)):
> 1. **J-R2-SC (Medium, pre-existing): forge never verified `safeCreationTx`.** ~~Every forge entry point only checks
>    that it is recorded when `addresses.safe` is set (IA-M2)~~ **Superseded (Tooling D1 I6, M 2026-10-08/10; noted
>    stale by audit round 2, R2-T-10):** every gated forge entry point (`_requireReady`) now verifies the creation
>    transaction itself (the receipt and its logs, DR-D-02); `tools/deploy-config/safe_creation.py` still verifies it
>    off chain, through `tools/portal9-deploy safe-creation`, `check` and the live preflight.
> 2. **(j) Low: the canary path trusts the predicted file's line and Portal** when `CanaryPortal9.s.sol` runs
>    directly. `tools/portal9-deploy bundle` re-predicts first. Exposure on a direct run: the seed approvals and the
>    canary-fund amounts, bounded by what the Safe holds of the canary quotes (§1 row 17); on a direct
>    `CanaryPortal9Trade`, the trader's balances of the canary quotes (its canary fund plus its USDC gas).

## 0. What already exists (do not rebuild)

| Piece | Path | What it does | Evidence |
|---|---|---|---|
| Deploy config | `docs/portal9/deploy/portal9-deploy-config.json` | Every input; addresses `null` until filled (v2.18 Q6). Generated by `tools/deploy-config/measure.py`; do not hand-edit numbers | R12b, v2.18 §0.10 |
| Rehearsal config | `portal9-deploy-config.anvil.json` | The same, with stand-ins (`_standIns`). **Never a source for Arc** (v2.26 §0.18 item 7) | R18 |
| Config measurer | `tools/deploy-config/measure.py` | Re-measures pools and Safe code hashes at a block; `--write` keeps filled addresses | §5.3 step 1 |
| Safe creation verifier | `tools/deploy-config/safe_creation.py` (via `tools/portal9-deploy safe-creation`) | IA-F3b: the Safe's creation transaction is exactly the Safe UI's, nothing else | `test_safe_creation.py` |
| **Preflight (new)** | `tools/deploy-config/preflight.py` | Lists every missing / stand-in / wrong input at once; read-only (§2) | `test_preflight.py`, 43 tests (25 through (h), 10 new in (i), 8 in (j)); `test_arc_constants.py`, 24 (6 in (j): the generated Solidity); `test_rpc.py`, 3 |
| Known Arc values (new, (i)) | `tools/deploy-config/arc_constants.py` | Arc's PoolManager, PositionManager, Universal Router, Permit2 (spec v2.26 header), USDC (§3), the CREATE2 deployer (§10), and `measure.py`'s quotes, factories, pools and v4 pool keys, DEX kind ids, standard baskets and Zap whitelist; EIP-55; duplicated JSON keys refused. Used by the preflight and by `tools/portal9-deploy` before every subcommand | `test_arc_constants.py`, `test_portal9_deploy.py` KnownArc |
| **Broadcast wrapper (Tooling D1)** | `tools/portal9-broadcast` | DEPLOY-10..15: the only way a key broadcasts (stages A/B, canary trade, claim; **AF-10: `canary-crank` is refused, 12.7 runs from the keeper's driver**): hardware wallet or keystore only, the approved config hash, no `CANARY_*` override (~~the keeper stopped for 12.7~~, retired by AF-10); the scripts set explicit gas limits and the canary minimum out (§3.0) | `test_portal9_broadcast.py`, `ToolingD1GateFork` |
| **Batch verifier (Tooling D1)** | `tools/deploy-config/verify_batch.py` | DEPLOY-1..4: decodes every call of a Safe batch, refuses a call to the Safe itself and any non-zero gas field, checks the owners and threshold on chain against `addresses.safeOwners` / `safeThreshold`, and the SafeTx hash against the out-of-band anchor sheet (§3.1) | `test_verify_batch.py` |
| Deploy helper | `tools/portal9-deploy` | `launchmath`, `predict`, `bundle [--rpc-url --safe-nonce]`, `check`, `safe-creation`, `etherscan [--verify]`, `etherscan-launch` (§5 item 4, new in (g)). Refuses `--broadcast` and every wallet flag; refuses remapping overrides (IA-F3). Since (i): refuses a config whose infrastructure addresses are not Arc's known values or whose mixed-case addresses fail EIP-55, and (production config) an `--rpc-url` that is a loopback host, a local node or not chain 5042 | R17, IA-F3, (i) |
| Gate | `contracts-portal9/script/Portal9DeployBase.sol` | `_requireNonNull` / `_requireReady` / `_requireSafe` (15 Safe checks) / `_requireCanaryReady`, at every forge entry point | IA3-005, IA-R3b–d, IA-F3b |
| Stage A | `script/DeployPortal9Line.s.sol` | 17 CREATE2 deploys from the plain build (16 before V5 added the vesting vault); each address asserted equal to its prediction | R17 |
| Stage B | `script/DeployPortal9Portal.s.sol`, `Portal9PortalStage.sol` | The Portal from the linked build, the one-shot setters, `portal.wire` | R17 |
| Safe bundles | `script/Portal9SafeBundle.s.sol`, `script/CanaryPortal9.s.sol` (`CanaryPortal9SafeBundles`) | Transaction Builder JSON + `.md` notes, checksummed | R17, R17c, R17d |
| Checker | `script/CheckPortal9.s.sol`, `CheckPortal9Portal.s.sol` | Read-only; both builds | IA3-006 |
| Canary scripts | `CanaryPortal9Trade`, `CanaryPortal9Status`, `CanaryPortal9Crank`, `CanaryPortal9Claim` | Trader buys (**AF-10:** on Arc only the canaries whose buy moves no Arc USDC; the rest are listed `PORTAL9_CANARY_KEEPER_BUY` and bought by `tools/portal9-broadcast canary-trade-usdc`, AF-18), convergence, cranks (**AF-10: rehearsal only**; on Arc the keeper's driver), fallback claim | R17c/d |
| **Price pools and venues after deploy (run A12; run A18)** | `tools/deploy-config/price_pools.py`, `tools/deploy-config/venues.py` | `price_pools.py`: the Safe batch that admits a quote later or changes a quote's pools (§6.4, §6.5), a pool on any known venue of its kind; `venues.py` (run A18): the Safe batch that approves a known POST-DEPLOY price venue (Aero's `0x7F83`) or withdraws a venue no live route uses (§6.7), with `evidence` (the venue's pins read live) and `post-check` (the approval executed; a registration simulated from the Safe). Both built offline and verified by `verify_batch.py` | `test_price_pools.py`, `test_venues.py` |
| **Freshness and bounds (AF-11, AF-91)** | `tools/deploy-config/remeasure.py` | `freshness` (the measurement's age at the head), `diff` (what a re-measure changed, with each pinned value's band), `approve` (M's approval: the sha256, the pinned values and the previous approval), `check` | `test_remeasure.py` |
| Event scan | `tools/portal9-eventscan/eventscan.py` | Read-only log replay; `--stage configured` / `final` | P7-EVENTSCAN, IA-M2 |
| Rehearsal | `tools/portal9-rehearsal` | The whole path on a loopback anvil fork, canonical Safe 1.4.1, impersonated owners | R18, GK15 (`R18_GK15_LOCAL_REHEARSAL_2026-10-06.md`) |
| Fork test | `test/deploy/fork/ArgusV6DeployScripts.t.sol` | Prediction == deployment, bundles, checker, one launch per quote | R17 |

## 1. Inputs Potato must supply

Every row is checked by the preflight (§2) unless it says otherwise; the forge gate re-checks at each entry point.
"Null today" means `null` in the committed config.

| # | Input | Where it goes | Null today | Validated by |
|---|---|---|---|---|
| 1 | **Round 10 (owner ruling 2026-11-09): the existing ops Safe `0xf5A0…eeEB`, as it is, pinned by `safePin` (the round 10 note at the top); the rest of this row is the fresh-Safe rule it replaces for that Safe.** **The Safe**: a NEW Safe ~~v1.4.1 or v1.5.0~~ **v1.4.1 only (round 8, T2): `verify_batch.py` accepts only v1.4.1's MultiSendCallOnly `0x9641d764fc13c8B624c04430C7356C1C7C8102e2`; a v1.5.0 Safe proposes through `0xA83c336B20401Af773B6219BA5027174338D1836` and would stop the deploy at bundle 1, after the line is bound to it. ~~In the Safe UI, pick version 1.4.1 when creating it~~ **(2026-11-08) the Safe UI on Arc now creates v1.5.0 only: send
the v1.4.1 creation as one direct `createProxyWithNonce` call in the Safe UI's own shape (same factory, singleton,
`setup` call and fallback handler as a Safe UI creation; `safe_creation.py` checks it), then add it in the Safe UI as an
existing Safe and never upgrade it**, ~~created in the Safe UI on Arc~~ through ~~that version's~~ **v1.4.1's** canonical SafeProxyFactory, **nothing else in the creation transaction** | `addresses.safe` | yes | preflight: not a stand-in; live: code, its own code hash in `safeChecks.proxyCodeHashes` **(a v1.5.0 proxy's is refused up front, with the reason)**, `VERSION()` ~~1.4.1/1.5.0~~ **1.4.1**; `safe_creation.py` (and `tools/portal9-deploy safe-creation`) refuses a creation through the v1.5.0 factory before anything else; threshold ≥ 2, `nonce()` 0, no operational key an owner. Gate: `_requireSafe`, all 15 checks (§5.1 of the report; spec §10 step 1) |
| 2 | **Safe owners and threshold** (round 10: the ops Safe's three owners, `buybackWallet` among them, and threshold 2, also in `safePin`; `buybackWallet` as an owner is admitted for that Safe only) | ~~not in the config: they live on the Safe.~~ **Since Tooling D1 (DEPLOY-1..4, §3.1): also in the config, `addresses.safeOwners` and `addresses.safeThreshold`, so `verify_batch.py` can check every batch against them** (corrected in v2.30: this row predated it). Record the owner list and threshold in the deploy session log too | yes (both) | threshold ≥ 2 (§7: "e.g. 2-of-3 or 3-of-5"); no owner is the deployer, pauser, a `hotKeys` entry, `canaryTrader`, `keeper` or `buybackWallet` (preflight live, gate check 12, checker), nor `identityColdSigner` (preflight live, (j): row 9). The hot EOA (the ARGUS dev wallet, `buybackWallet`) is not an owner (§7): **checked since PH-6** (2026-10-06 (h)); before, this row claimed a check nothing ran |
| 3 | **Safe creation transaction hash** | `addresses.safeCreationTx` | yes | 32-byte hash (preflight); `safe_creation.py` verifies it (preflight live; `tools/portal9-deploy safe-creation`, §5.3 step 4). Every forge entry point refuses a Safe without it (IA-M2). **Since Tooling D1 I6 the forge gate verifies the creation itself** (`_verifySafeCreation`, last in `_requireReady`): it reads the receipt (`vm.rpc`) and that block's logs and refuses unless one canonical SafeProxyFactory (pinned code hash) logged `ProxyCreation(addresses.safe)` and the Safe's only logs are one `SafeSetup` whose `to` is zero, or the version's canonical SafeToL2Setup (pinned address and code hash) with one `ChangedMasterCopy`; `safe_creation.py` applies the same rule off chain |
| 4 | **Pauser**: a separate key that can only pause | `addresses.pauser` | yes | not null / stand-in / the Safe / the deployer; not a Safe owner |
| 5 | **Deploy key** (not the hot EOA), funded with ~~about 42M gas in USDC (Arc gas; this dry run: 41,966,239 execution gas for 25 transactions, R18: 41,158,760)~~ **Corrected 2026-10-21 (run A7):** **~50M gas in USDC** (Arc gas): the final line measured **43,619,380 gas for 26 transactions** (stage A 17, 38,232,544; stage B 9, 5,386,836; runs A6 and A6b, §9), plus a 15% margin for a re-sent transaction and the gas price moving. The deploy key signs stages A and B ~~only~~ **and, after deploy day, the v4 quote add-on's deploy (§6.8 A; round 8, T17): 4 transactions, ~~3,674,598 gas in the rehearsal (§9 (A23); signed limits 5,386,248, which is what the balance must cover before the first is sent)~~ (2026-11-08) 3,914,857 gas in the re-test round 9 rehearsal at `675734cb`, after round 8 moved the add-on (§9 (A23) measured 3,674,598 before it); signed limits 5,733,068, which is what the balance must cover before the first is sent. Keep the deploy key funded after deploy day for it: about 6M gas in USDC on top of the line's (still enough on 2026-11-08: the signed limits are 5,733,068, below 6,000,000), or top it up before §6.8 A** | `addresses.deployer` | yes | not the Safe, not `buybackWallet` (spec §10 step 2; R-FR-3: the dev wallet is the hot EOA), not a Safe owner |
| 6 | **buybackWallet: the existing ARGUS dev wallet**, receives 80% (`line.buybackBps` 8,000) | `addresses.buybackWallet` | yes | not null / stand-in; ≠ deployer; **never the Portal 8 treasury Safe `0x1D79…767f`** (Tooling D1 DEPLOY-5..8, preflight and gate). FeeRouter constructor + bundle 1 `setWallets` (R-FR-3). ⚠️ It is the hot EOA, accepted by M (R-FR-3) |
| 7 | **teamWallet: a NEW team treasury**, receives 20%. **It may be the Safe itself** (M, 2026-10-06 (j)): the preflight and the forge gate admit `teamWallet` = `addresses.safe` (tests: `test_ruling2_team_wallet_may_be_the_safe`, `test_J_gateAdmitsTheSafeAsTeamWallet`). The 20% then accrues to the Safe: anyone can call `FeeRouter.withdraw(TEAM, token)`, an ERC-20 transfer to the Safe; native dust goes by `sweepNativeDust` with a 100,000-gas stipend (not measured against a Safe proxy here) | `addresses.teamWallet` | yes | not null / stand-in; ≠ buybackWallet (R-FR-3); may equal the Safe; **never the Portal 8 treasury Safe `0x1D79…767f`** (Tooling D1 DEPLOY-5..8, preflight and gate; the Portal 9 team Safe stays null until supplied) |
| 8 | **Paid RPC** for the deploy, and a **second, independent** RPC for the event scans. **Official endpoints only (Tooling D1 I9a, M 2026-10-08):** `ARC_RPC_URL` (the paid one), or Arc's `https://rpc.mainnet.arc.io`; nothing else. ~~`/ https://rpc.drpc.mainnet.arc.io`~~ **AF-107 (M, 2026-10-16): dRPC is retired**, so the allowlist is `rpc.mainnet.arc.io` plus the pinned `rpc.paidNodeHosts`, and the two RPCs are the paid node and `rpc.mainnet.arc.io` (one as `ARC_RPC_URL`, the other as `ARC_RPC_URL_2`) | **not in the config**: `ARC_RPC_URL` and `ARC_RPC_URL_2` in the deploy shell. `rpc.endpoints` holds the official endpoint `measure.py` uses, `rpc.mainnet.arc.io` (it never writes `ARC_RPC_URL` there); leave it | n/a | preflight `--rpc-url` / `--rpc-url-2`: **each** answers chain 5042 (the second since PH-L1), neither a local node (anvil/hardhat/ganache by `web3_clientVersion`, or a loopback host; a LAN node such as M's own is allowed), the two differ after normalising scheme, host case, default port and trailing slash; short and octal IPv4 loopback forms (`127.1`, `0177.0.0.1`) are refused too ((i)). **Since Tooling D1 I9a** each is refused unless it is `ARC_RPC_URL` or an official Arc endpoint (preflight, `tools/portal9-deploy`, the event scan, `rpc.py`); a 429 retries the same endpoint after a back-off. `tools/portal9-deploy` runs the same loopback / client / chain tests on its own `--rpc-url` for the production config ((i)). Free endpoints are rate-limited (R18 D6: a 408 killed a fork node). **AF-13 (P9 audit final, 2026-10-16):** every tool takes `--rpc-url arc` / `arc2` (the URL from `ARC_RPC_URL` / `ARC_RPC_URL_2`), never a URL, and `ARC_RPC_URL` / `ARC_RPC_URL_2` are refused unless their host is an official Arc host or one of `rpc.paidNodeHosts` in the config: ~~**Potato supplies the paid node's host name** (host only, no key) for `rpc.paidNodeHosts` (empty today), before the re-measure~~ **Corrected 2026-10-21 (run A7):** **Potato gives M the QuickNode host** (host only, no key), and **M fills it in both places**: the deploy config's `rpc.paidNodeHosts` (empty today; part of the approved sha256, so before M approves the re-measured config) and the keeper's `operations.json` `rpc.paidNodeHosts` (before the new keeper's first start on Railway) (`audit/P9_AUDIT_FINAL_CHANGES.md` §4.8 rows 4–5; register DR-OPS-40) |
| 9 | **Identity signer set**: 3 signer addresses, threshold 2. ~~**Option A (M, 2026-10-06):** … one signing service holds 2 of the 3 keys; the third is held cold …~~ **Independent services (M's I4 ruling, restated in `R2 J1`; RULED 2026-10-15, confirmed 2026-10-16; AF-01, AF-70):** the three keys are held by **three independent signing services**, one key each, on separate infrastructure, so 2-of-3 means two breaches, not one. `IdentityClaims` stays as audited (`MIN_THRESHOLD` 2); no redeploy (`setSignerSet`). **Potato names the three services and supplies their addresses** (an input added last, at deploy prep: M, 2026-10-16). One of the three is the backup key that does not sign in normal operation (`identityColdSigner`, below; a claim it signs alerts, R-ID-11); the cold-key flag and the signer-log reconciliation are owned by whoever runs the services (AF-34 (c)). GOV-02 stays "reduced and accepted" on an independent 2-of-3 set | `line.identitySigners.signers` (ascending); `count` 3 and `threshold` 2 are already set. **The cold key: `addresses.identityColdSigner`** ((j), M's ruling 4), one of the three | empty list; `identityColdSigner` null | preflight: exactly 3, strictly ascending, distinct, not stand-ins, ~~none equal to any of the eight role addresses (`addresses.safe` … `keeper`)~~ **AF-04 (M, 2026-10-17; DR-D-08 over all three keys): none is a Safe owner (offline: `addresses.safeOwners`; live: the Safe's owners on chain), the deployer, the pauser or any other role address (every address in `addresses.*`, `hotKeys` included)**. **The cold key ((j)):** required (absent or null refuses), one of the three signers, not a stand-in, and never the deployer, the pauser, the keeper, the canary trader, a `hotKeys` entry, `buybackWallet` or `teamWallet` (offline), **nor any Safe owner (live)**. **A Safe signer PERSON may hold the cold key, as a separate key: never one of their Safe owner keys.** ~~The two hot signer keys are not compared to the Safe's owners.~~ **AF-04: every signer key is compared, the same rule for all three.** The Safe sets them at §5.3 step 9; the checker requires them. **Still open (spec §13 ID1):** who runs the claim monitor (AF-34: the claim alerts go through the keeper's webhook). ~~**Spec wording that option A departs from** …~~ **AF-70 (2026-10-16):** with independent services the spec's own wording (§1 item 11, R-ID-3, §8.2, §13 ID1, §14 GOV-02) holds as written; spec v2.31 restates every option-A passage, and the audit package carries no option-A note (withdrawn) |
| 10 | ~~Lock vault (Redbullish's, R-LV-1, DEC-4): deployed and verified before Portal 9~~ **Removed (v2.30; V5, spec §10 step 3 item 4).** The vesting vault is a line contract: stage A deploys it by CREATE2 with `addresses.safe` as its sweeper, and `CheckPortal9` pins it (DEPLOY-16). Nothing to supply. A config that still has `addresses.lockVault` (even `null`) is refused by the preflight and the forge loader | ~~`addresses.lockVault`~~ (key refused) | — | — |
| 11 | **Keeper**: the production keeper wallet | `addresses.keeper` | yes | not null / stand-in / the Safe / the deployer ((i): the deploy key signs stages A and B only); not a Safe owner (hot key). The canary refuses while null (`_requireCanaryReady`) |
| 12 | **Canary trader**: a team wallet | `addresses.canaryTrader` | yes | same as the keeper |
| 13 | **Other hot keys** (crank keys, desk ops: every EOA that signs operationally) | `addresses.hotKeys` | empty list | each not null / stand-in / the Safe; none a Safe owner. `canaryTrader` and `keeper` are included automatically (IA-R3d 1). Empty is allowed |
| 14 | **Launch fee** | `line.launchFee` | 0 | spec §10 step 4: `launchFee = 0`. The preflight refuses any other value; a fee needs M's spec ruling first. Same for `treasuryBps` 3,000 and `buybackBps` 8,000. **Run A15:** the rules for any later change of the fee or the treasury share are §6.6 (round-6 O5, O6) |
| 15 | **Re-measured config** at the head, approved by M | the whole file (`measure.py --block <head> --no-head --write`) | still at the R12b pin 23,926,200 | preflight refuses `measuredAtBlock` absent, not an integer, ≤ 23,926,200, or (live) above the RPC's head; and a `headCheck` whose `proposedValuesHold` is not `true` ((i)). **Freshness ((j), M's ruling 3): live, `measuredAtBlock` may be at most 170,000 blocks below the RPC's head (~24 h at ~0.508 s per block); older is refused: re-measure.** **Since Tooling D1 I9b the forge gate (`_requireReady`, every stage, checker and canary entry point) refuses the same against `block.number`, and a `measuredAtBlock` above the head.** An optional top-level `measuredAtBlockMaxAge` (blocks, 1 to 170,000) may only LOWER that limit; any other value is refused offline and the live check keeps 170,000. `measure.py --write` keeps it, and keeps `addresses.identityColdSigner`. Plan the re-measure, M's diff approval and the preflight inside one day. `--no-head` writes `"headCheck": null`, which the preflight admits by design (PH-5; before, the runbook's own command produced a config it refused). **Re-measure before filling row 9:** `--write` keeps filled addresses but resets `line.identitySigners.signers` to `[]` (fails closed: the preflight then refuses). M approves the diff (§5.3 step 1) |
| 16 | **The audited commit** `$AUDIT` | the shell (`export AUDIT=…`), §5.3 | n/a | ~~external audit gate (§9.3, P6) passed~~ **no external audit (owner, 2026-11-05): the review rounds are the audit gate; `$AUDIT` is the commit the last round signed off**; `foundry.toml` asserted unchanged before every build. `tools/portal9-deploy` refuses the production config without `AUDIT`, or when the checkout differs from it (PH-2). **Corrected 2026-10-21 (run A10):** the full 40-hex commit hash: `audit_problems` in `tools/portal9-deploy` refuses a tag name, a branch or a short hash (~~`tools/portal9-deploy:305-306`~~ **`tools/portal9-deploy:330-331` at run A14's head, 2026-10-26; `AUDITED_PATHS` `:307-309`; cite them by name if they move again**). ~~Today's value: `67caa621fed53c2586a66d9d6df3e415ba30d76e`, the commit of the hand-off tag `portal9-audit-2026-10-21`~~ ~~**Today's value (run A14, 2026-10-26): the commit of the hand-off tag `portal9-audit-2026-10-26`: `export AUDIT=$(git rev-parse portal9-audit-2026-10-26^{})` (the hash cannot be written into the tagged commit itself; the tag message and the session log (am-11) give it)**~~ ~~**Today's value (run A17, 2026-10-27): the commit of the hand-off tag `portal9-audit-2026-10-27`: `export AUDIT=$(git rev-parse portal9-audit-2026-10-27^{})` (the hash cannot be written into the tagged commit itself; the tag message and the session log (am-13) give it)**~~ ~~**Today's value (run A18, 2026-10-28): the commit of the hand-off tag `portal9-audit-2026-10-28`: `export AUDIT=$(git rev-parse portal9-audit-2026-10-28^{})` (the tag message and the session log (am-14) give it)**~~ ~~**Today's value (run A22, 2026-10-31): the commit of the hand-off tag `portal9-audit-2026-10-30`, `8cabeeb58ea7f83f965c696b1e3e92e670c5ac6a`: `export AUDIT=$(git rev-parse portal9-audit-2026-10-30^{})` (the tag message and the session log (am-17) give it; unchanged by run A22, which changed no audited path)**, subject to the external audit (if it needs changes, `$AUDIT` is the commit it signs off)~~ **Today's value (round 8, the owner's ruling of 2026-11-05: there is no external audit; the internal review rounds are the audit, and `$AUDIT` is the commit they signed off): the commit of the hand-off tag `portal9-audit-2026-11-03`, `cd2da081a2493f3f76e290d8a9a8801221f89572`: `export AUDIT=$(git rev-parse portal9-audit-2026-11-03^{})` (AF-48 closed). That commit is the tree the tools accept. Any code change after it (round 8's fixes on `fix/r8-tools` and the add-on's branch change audited paths) makes every tool refuse until the next review round re-tests it and its commit becomes `$AUDIT`; read "after the external audit" anywhere in this runbook as "after the next review round"** |
| 17 | **Funding** | the treasury, at the steps below | n/a | deploy key gas (#5); bundle 2's basket amounts (step 7, read from `portal9-safe-bundle-baskets.md`, generated after the re-measure); canary seeds + the trader's buys (step 12.1, totals in `portal9-safe-bundle-canary-fund.md`, ~~about $2,940 in R17d~~ **Corrected 2026-10-21 (run A7):** ~$2,940 was R17d's seven canaries; **run A12 (2026-10-25): the canary trader buys for eight canaries (no WETH canary: WETH is not admitted at deploy, §6.4), six quotes funded, read the totals from `portal9-safe-bundle-canary-fund.md` once 12.2 has written it;** for the ~~**nine**~~ it ~~is~~ was **~$3,780** of the trader's buys (9 × 8 buys × $50 + 500 bps, the rule of the committed `portal9-safe-bundle-canary-fund.anvil.md`); ~~**for the eight the same rule gives ~$3,360 (8 × 8 buys × $50 + 500 bps; run A14, 2026-10-26)**~~ **run A17
(2026-10-27): seven canaries (no GBPA canary either: GBPA is not admitted at deploy, §6.4), five quotes funded (USDC,
EURC, cirBTC, XAUM, ARGUS); the same rule gives ~$2,940 (7 × 8 buys × $50 + 500 bps)**, plus the EURC canary's $50 opening buy and the seeds (about $0.01 each in the rehearsal); **the exact totals come from the production `portal9-safe-bundle-canary-fund.md` after 12.2**, which prices them at that block, so fund 12.1 with a margin); the trader's own USDC gas |
| 18 | **Portal 1–7 treasury EOA and Portal 8 treasury Safe**: confirm the two addresses (§7; both re-read live at block 24,639,000, 2026-10-06 (h)), and supply who holds the EOA's key and **which person holds each of the Safe's 4 owner keys** (the owner addresses and the 3-of-4 threshold are now read live, §7; the key holders are not in the repo or on chain) | not in the config: §7 is a post-deploy step, not a deploy input, so the preflight does not check it | n/a | by hand, before §7: re-read owners/threshold (§7 command) and confirm they still equal §7's table |
| 19 | **The v4 quote add-on's config (after deploy day; §6.8, DR-C-115):** none typed: `tools/portal9-addon-deploy predict --production` writes `docs/portal9/addon/addon-config.json` and `addon-predicted-addresses.json` from `addresses.safe` and the line's predicted file; each Safe step's temp config adds an `addon` block | `docs/portal9/addon/`, the temp config | not deploy-day inputs; the files do not exist until the Safe does | `tools/portal9-broadcast addon-deploy`'s gates; `verify_batch.py addon-<op>` |
| 20 | **The dedicated add-on keeper key (§6.8 C):** a new wallet, role `addon` in `operations.json`, keystore on the keeper's host, topped up like a crank wallet. Not the crank wallet `addresses.keeper`: `addon_batch.py` refuses it in production and `handoff-check` warns on a crank wallet and refuses a holder or the hub | `operations.json`, `p9.yaml` `params.addon.keeper`, `addon.keeper` and `addon.keepers` in the temp config | open (Potato; keeper H2) | `handoff-check`; `p9:addon-keeper-mismatch` |

**Identity verification in front of the signing service (row 9).** The X / GitHub verification that decides whether
the signing service signs a claim is **Potato's** (an "addon" he mentioned; details pending). It is off-chain and not
in this repo; nothing here checks it.

**Known Arc values ((i), pre-handoff Lows 11 and 13).** Rows 1–18 are the inputs (row 10 removed in v2.30: no input). The infrastructure addresses already
in the config are not inputs: the preflight and `tools/portal9-deploy` refuse any that differs from Arc's known value
(`tools/deploy-config/arc_constants.py`: `addresses.poolManager`, `positionManager`, `universalRouter`, the canary
script's `PERMIT2`, all four from the spec v2.26 header; `deploy.usdc` and `quotes.USDC.address`, spec §3;
`addresses.create2Deployer`, spec §10; `argusFeeOnTransferException`, the quotes, the venue and DEX factories and the
price pools, from `measure.py`'s constants). **Since (j) (M's ruling 1) the forge gate compares them too:** `_requireArcPins`
(in `_requireReady`, and in the offline entry points: both predictions and `Portal9SafeBundle`) refuses a config whose
`chainId`, PoolManager, PositionManager, Universal Router, `deploy.usdc`, `quotes.USDC.address`, CREATE2 deployer,
`argusFeeOnTransferException`, or any `safeChecks` singleton / fallback-handler / proxy row differs from
`script/Portal9ArcConstants.sol`, and the canary trade compiles in that file's `PERMIT2`. **`Portal9SafeBundle` also
refuses ((j) review round 2) any measured value it sends on chain that differs from the same file** (`_requireMeasuredPins`:
the quote order, each quote's address, `isUsd`, `admitAtDeploy`, `flags` and band, each price pool's factory, pool and
full `v4Key`, the price venues, the DEX factories and kind ids, the baskets' constituents and the Zap whitelist, in
`measure.py`'s order). Not pinned anywhere: the measured-at-block numbers (TWAP windows, liquidity floors,
`minCrankRaw`, basket unit amounts), which a re-measure changes and M approves in the diff (**Corrected 2026-10-21 (run A7):** so bundle 2's
amounts, which step 7 funds, come from `portal9-safe-bundle-baskets.md` as generated after the re-measure, never from an
earlier copy). That file is generated from
`arc_constants.py` (`python3 tools/deploy-config/arc_constants.py --write-sol`; `--check-sol` verifies it), and `make
ci` fails while they differ: one source of truth. The Python checks pin the same values first (`tools/portal9-deploy` refuses before every subcommand). The same checks pin each v4 cross-check pool's full `v4Key` (forge builds the pool from it, not from
`poolId`), the DEX factories' `kindId`, the standard baskets' constituent addresses and the Zap whitelist, which the
Safe bundles send to the chain. **The Zap whitelist rule (AF-105, `R3`; M 2026-10-18; register DR-C-105):** the Safe
whitelists **standard Uniswap v3 and Aero Lite pools only**, each confirmed against its factory (the pool is the
factory's `getPool` for its two tokens and fee or tick spacing, and its code is the factory's pool code), at deploy and
on every later `setPoolWhitelisted`: a whitelisted pool is paid whatever its swap callback asks in the leg's input
token, so a non-standard pool could take up to the call's slack (AF-103). Every mixed-case address must pass its EIP-55 checksum, and a `0X` prefix is refused;
an all-one-case address (lowercase or uppercase) carries no checksum and is allowed: each operator input in that form
is printed as a `NOTE:` line (paste the checksummed form where you have it), the measured rest as one count line. A
JSON key that appears twice in an object is refused (readers may disagree on which value wins). **A known-value
refusal is a stop:** the fix is never an edit of the config to match; if an Arc address legitimately changed, that is
an `arc_constants.py` / `measure.py` change (and, since (j), a regenerated `script/Portal9ArcConstants.sol`), an
audited path, so it goes to M (spec ruling, then a new `$AUDIT`).

**By-design nulls (not inputs).** A v4 spot pool has no TWAP, so `measure.py` writes `null` for its observation and
window fields (`quotes.<Q>.pricePools[i].measured.*`) and for `headCheck.headroomOfPinFloors.<v4 pool id>.harmonic*`.
The preflight skips exactly these (`BY_DESIGN_NULL` in `preflight.py`) and reports any other null. Since Tooling D1
(PRICE-1) no route has a v4 pool, so the committed config has none of them.

**Price sources (Tooling D1 PRICE-1, M's ruling 2026-10-08; run A12, M's rulings 2026-10-25).** ~~EURC and ARGUS are
**TWAP-only**: one pool each (EURC the Aero TWAP, ARGUS the v3 TWAP), band (`maxDeviationBps`) 0, as `setPricePools`
requires for one pool.~~ **Run A12:** ARGUS is TWAP-only (the v3 pool, band 0); ~~**EURC prices from two TWAP pools**, the
Aero Lite pool `0xbe080aC37ad1305DFCc9521F5e6F68CFDc41B7fa` (primary) and the Uniswap v3 fee-500 pool
`0x6fd5F2fb831940DcD61A98c5B3aCB7D8C6f3bFc1` (the v3 factory's `getPool(EURC, USDC, 500)`; cardinality 1,000 at the pin
block, $76k balances and a 9 bps agreement with the Aero pool over 7 days at run A11's head), band 25 bps (PRICE-1
reversed for EURC only).~~ **Run A17 (M, 2026-10-27; DR-C-109): EURC is TWAP-only at deploy, on the Uniswap v3 fee-500
pool `0x6fd5F2fb831940DcD61A98c5B3aCB7D8C6f3bFc1` alone, band 0; the Aero Lite pool
`0xbe080aC37ad1305DFCc9521F5e6F68CFDc41B7fa` is no longer a route pool.** The reason (run A16b, read-only, head
28,070,266): after Aero's full launch (2026-10-21, a new CL factory `0x7F83235643181E440433400a027618Cd50879751`) the
Aero Lite pool fell to 0.044x its floor ($29k, under R-QR-4's $30,000) while the v3 pool held 17.4x ($97k); the
registry kept pricing EURC from the v3 pool (it skips a pool under its floor), but the bond refresh reads `pricePools[0]`
only (`_refreshBond`), so EURC's bond refresh and bUSDC-EURC's basket bond failed (§6.5's primary-pool rule). EURC's
deepest pool is now on `0x7F83` (`0x6f57…3742`, $426k), which the registry cannot price from until the Safe approves
the venue (run A18). EURC's committed values (re-measured at the pin 23,926,200, as in run A12): window 960 s, floor
517,077,775,894, `minCrankRaw` 888,258, price $1.1258002 (the v3 TWAP alone); bUSDC-EURC's EURC unit 444,129; the Zap
whitelist's EURC pool is the v3 pool (each basket constituent's primary). The keeper's TWAP guard (DR-K-20) covers EURC
as a one-pool quote (its own second venue since keeper run B14). **The one-pool quotes at deploy: XAUM, ARGUS, EURC
(GBPA and WETH once admitted); two pools: cirBTC.** **WETH is not admitted at deploy** (I2 reversed for WETH only): its one pool, the Aero Lite
WETH/USDC pool, is configured (`quotes.WETH`, `admitAtDeploy` false, `notAdmittedReason`) but bundle 1 sends no
`admitQuote` or `setPricePools` for it; §6.4 admits it later. **Run A17 (M, 2026-10-27): GBPA is not admitted at
deploy either**, in the same shape (`quotes.GBPA`, `admitAtDeploy` false, `notAdmittedReason`; its Aero Lite pool
`0x5e9331bf2731887556F7064CEBCA00BA6d0b02AE` drained to Aero's new factory, run A16b); bundle 1 sends no call for it.
Their former v4 spot cross-checks are not routes. **Rule:
never add a v4 route next to two TWAPs** (a three-pool route whose median can sit on the v4 spot price). Any later
route change is a Safe `setPricePools` M rules on first (**§6.5**: the procedure, with the factory enumeration's
admission table), and the tooling's `measure.py` `ROUTES` (and the regenerated `script/Portal9ArcConstants.sol`) change
with it in a follow-up PR.

## 2. Preflight (read-only; run before step 1 is committed, and again before stage A)

```bash
# Machine: the deploy Mac, the fresh clone of §5.3 step 1, repo root. No key.
python3 tools/deploy-config/preflight.py --rpc-url arc --rpc-url-2 arc2   # AF-13: the aliases; the URLs stay in the env
```

It prints one `REFUSED:` line per problem and `Portal9 preflight REFUSED: N problem(s). Do not start stage A.` (exit
1), or `Portal9 preflight PASSED` (exit 0). Without `--rpc-url` it still checks the file and counts the skipped live
checks as a problem, so it never passes offline. It also prints `NOTE:` lines (never a refusal) for all-lowercase
addresses, which carry no EIP-55 checksum. **AF-91:** with an approved config it also refuses an approval whose
recorded values are not this config's, or that took a pinned value outside its band without M's `--accept` (§3.2).
**Run A14 (2026-10-26, AF-202):** `--safe-nonce N` (default 0) for the preflight after bundle 1's freshness extension
(§3.2): accepted above 0 only with an extension approval; the live `nonce()` must equal N exactly.
**It is a pre-check, not the gate:** the forge gate, `safe-creation`
and the checker still run at their steps. ~~**Against the committed config today it refuses with 13 problems offline and 14 with both RPCs** (re-measured 2026-10-06 (j); were 12 / 12 in (h) and (i)).~~ **Corrected 2026-10-21 (run A7):** **against the committed config it refuses with 15 problems offline** (re-run offline in run A7 at `3fe7f7b7`): the seven required role addresses, `safeCreationTx` and the cold key null (9), `safeOwners` and `safeThreshold` null (2), `measuredAtBlock` still the R12b pin, the signer set empty, the approval's sha256 null, and "no --rpc-url"; the counts below predate the `safeOwners` / `safeThreshold`, approval and AF-04 checks. **The live count is not re-measured (run A7)**; the anvil config refuses 21 offline (run A7). The (j) record, kept: (j) adds `.addresses.identityColdSigner is null` (both modes) and, live, the freshness refusal `measuredAtBlock 23,926,200 is 747,409 blocks below the RPC's head 24,673,609, more than the limit 170,000` (thirdweb's head at the (j) run). With the RPCs, "no --rpc-url" is replaced by "addresses.safe None is not an address: the live Safe checks and the creation check did not run" (PH-4); both RPCs pass. The anvil config: 20 (was 19). Listed in §9.

**`deploy.requiredAddresses` and the preflight list the same 7 addresses (aligned 2026-10-21, run A8, AF-144).**
`measure.py` defines `REQUIRED_ADDRESSES` (`INPUT_ADDRESSES + CANARY_ADDRESSES`: `safe`, `pauser`, `deployer`,
`buybackWallet`, `teamWallet`, `canaryTrader`, `keeper`) and writes it as `deploy.requiredAddresses` on `--write`;
`preflight.py`'s `REQUIRED_ADDRESSES` is that same list (imported), so step 1's re-measure keeps the field at 7 and the
two cannot drift (`test_preflight.py` `test_AF_144_required_addresses_are_one_list`). Both committed configs carry the
7. The field is still read by no forge script or tool; the change moved no prediction and no bundle (run A8: the
`.anvil` predictions and bundles 1–2 regenerated byte for byte). Fill all seven (§1 rows 1, 4–7, 11, 12).
~~The config's `deploy.requiredAddresses` (`portal9-deploy-config.json:849-855`: `safe`, `pauser`, `deployer`, `buybackWallet`, `teamWallet`) is written by `measure.py` from its `INPUT_ADDRESSES` (`tools/deploy-config/measure.py:187`, `:911`): the addresses stage A and B need. `canaryTrader` and `keeper` are its `CANARY_ADDRESSES` (`:189`, "required by the canary only", v2.22 R17c Q5), kept on `--write` the same way. The preflight requires all seven (`REQUIRED_ADDRESSES`, `tools/deploy-config/preflight.py:71`), because the deploy as a whole needs them; the forge gate checks the canary pair at the canary (`_requireCanaryReady`). **Nothing checks against the config's list:** no forge script or tool reads `deploy.requiredAddresses` (only `measure.py` writes it, and `test_preflight.py` asserts that it names no `lockVault` and that `requiredCode` is `["safe"]`). Why it is not aligned: a hand edit would be undone by step 1's mandatory re-measure (`measure.py --write` rewrites the list from `INPUT_ADDRESSES`) and would show in M's diff as a change; aligning the generator is a tooling change outside run A7. So: fill all seven (§1 rows 1, 4–7, 11, 12); the preflight's list is the one that refuses.~~ (run A7's note, superseded: the field was `INPUT_ADDRESSES`, 5 of the 7.)

## 3. Deploy order, Safe transactions and expected nonces

**Shell setup (AF-13, once per deploy shell; P9 audit final changes, 2026-10-16).** No command below carries an RPC
URL: argv is visible to every process on the machine and lands in shell history. The URLs live in the environment only,
and every command names the alias: `--rpc-url arc` (`ARC_RPC_URL`, through `contracts-portal9/foundry.toml`'s
`[rpc_endpoints] arc`) or, for the event scans' second RPC, `arc2` (`ARC_RPC_URL_2`, the Python tools only).

```bash
# Machine: the deploy Mac, the clean clone at $AUDIT, repo root. Paste each URL at the silent prompt (not echoed, not in history).
read -rs ARC_RPC_URL && export ARC_RPC_URL       # the paid node; its host is in rpc.paidNodeHosts (§1 row 8)
read -rs ARC_RPC_URL_2 && export ARC_RPC_URL_2   # the second, independent RPC (an official Arc endpoint)
export FOUNDRY_CONFIG="$PWD/contracts-portal9/foundry.toml"   # so `cast ... --rpc-url arc` resolves the alias from the repo root
cast chain-id --rpc-url arc                       # 5042
```

Without `FOUNDRY_CONFIG`, `cast` run from the repository root reads `arc` as a file path and fails; with it, every
`cast` and `forge` command resolves the alias. The tools refuse a URL given as `--rpc-url` (exit 2, host only).

Steps are §5.3's numbers. "Safe tx nonce" is the nonce the signers sign at; "`nonce()` after" is what the Safe reads
after it executes, which is what `--safe-nonce` and `PORTAL9_SAFE_NONCE` take (gate check 15). Each Transaction
Builder batch is **one** Safe transaction (MultiSendCallOnly). A Safe transaction that reverts as a whole uses no
nonce; every executed rejection adds one (record it). A mismatch is a stop. **Round 10: the numbers in the table
below are a fresh Safe's (N = 0); with the pinned ops Safe read them as N + k, N = `safePin.expectedLiveNonce` (the
round 10 note at the top):**

**Round 10: the plan with base N** (N = `safePin.expectedLiveNonce`, the ops Safe's `nonce()` before bundle 1; the
canaries as the manifest builds them, seven since run A17; a §6.3 drop moves none of these)

| Step | Safe transaction | Safe tx nonce | `nonce()` after | N = 16 (today's pin) |
|---|---|---|---|---|
| 1 to 5 (preflight, stage A, prewire, stage B) | none | none | N | 16; `preflight` and `prewire` default to N; stages A and B expect N |
| 6 | bundle 1 | N | N + 1 | 16 → 17 |
| 8 | bundle 2 | N + 1 | N + 2 | 17 → 18 |
| 9 | `setSignerSet` | N + 2 | N + 3 | 18 → 19 |
| 10, 12.2 | none (`check --safe-nonce N+3`, `bundle --safe-nonce N+3`) | none | N + 3 | 19 |
| 12.3 | the seven canaries | N + 3 … N + 9 | N + 10 | 19 … 25 → 26 |
| 12.4 | the canary fund (`fund.safeTxNonce`) | N + 10 | N + 11 | 26 → 27; 12.5 and 12.6 at 27 |
| 12.8 | the claims (`claims.safeTxNonce`) | N + 11 | N + 12 | 27 → 28; 12.11's `check --safe-nonce 28` |
| 12.11 | `LineControl.unpause()` | N + 12 | N + 13 | 28 → 29 |
| 12.11a | `addDexFactory` | N + 13 | N + 14 | 29 → 30 |
| 12.11b | `setPriceVenue` | N + 14 | N + 15 | 30 → 31; 12.12 and 12.13 at 31 |

Before stage A, a `safe-creation` or preflight refusal that the creation transaction "could not be read" or "was not
found" can be the official host answering null for an old transaction (seen once on 2026-11-10 for the ops Safe's,
block 19,870,284): run it again; never loosen it.

**The tool-first rule (M, 2026-10-07; this reading confirmed by M the same day, (n)).** Never run the forge deploy,
bundle or canary scripts directly; always go through `tools/portal9-deploy`. Each subcommand runs its gates first: `safe-creation` and `check` verify the Safe's
creation transaction, `bundle` re-predicts and refuses a predicted file that differs (`require_predictions_current`).
This rule overrides §4 and §5.3 of the deploy-scripts report where they differ. The rehearsal on an `.anvil.json` copy
(step 2) is exempt.
- **Through the tool only, never by hand:** the predictions (`predict`), `Portal9SafeBundle` and
  `CanaryPortal9SafeBundles` (`bundle`), both checkers (`check`), `safe-creation`, `etherscan`, `etherscan-launch`.
- **The only direct `forge script` runs allowed** (the tool has no subcommand for these, and never broadcasts or
  signs), each with §5.3's exact command and in this table's order:
  - stage A, simulate then broadcast (step 4), only after `safe-creation` printed `Safe creation verified` in the same
    step;
  - stage B, simulate then broadcast (step 5), straight after stage A;
  - `CanaryPortal9Trade` (12.5; on Arc it buys only the canaries whose buy moves no Arc USDC, AF-10; the other three
    through `tools/portal9-broadcast canary-trade-usdc`, cast, AF-18) and the read-only
    `CanaryPortal9Status` (12.6, 12.10, §6.1), only after `bundle --rpc-url arc --safe-nonce 3` (12.2) and the Safe
    steps 12.3–12.4. **`CanaryPortal9Crank` is rehearsal-only since AF-10** (it refuses a production config): 12.7
    runs from the keeper's driver;
  - `CanaryPortal9Claim` (the fallback claim): never, unless M says so in the deploy session.
- **No change in between.** From step 3 on, run from the same checkout, config and
  `portal9-predicted-addresses.json`. **Before stage A broadcasts**, a change (including a re-measure after a freshness
  refusal) means restarting from step 1 (§8 "Before stage A"): the re-measure, M's diff approval and commit, the
  preflight (§2), then step 3 (`predict`, `bundle`, `etherscan --verify`), then `safe-creation`. **After any stage A or
  stage B broadcast, a change is a stop: tell M** (§8). Not covered by this rule and unchanged: report §4's `--fork-url`
  simulation is not used on deploy day; §8's stage-B partial recovery (`cast send` of the missing setters, not a forge
  script) stays as §8 writes it. 12.2 cannot be re-run once a canary has launched:
  `CanaryPortal9SafeBundles` refuses a launched token, and the gate refuses `--safe-nonce 3` at a later nonce; a
  canary batch that reverts then is handled by §6.3 (M asked for it, 2026-10-07; its step 3 is a hand-built batch,
  confirmed by M, 2026-10-07 (p), as an exception to this rule: no go from M needed first). Never
  run any of these ad hoc, out of order, or to "try" something.
- **Why (M, 2026-10-07: logged, not fixed; `AUDIT_CHANGELOG.md` J-R2-SC and (k)):** (1) J-R2-SC (Medium,
  pre-existing): forge did not verify `safeCreationTx` (superseded by Tooling D1 I6: `_requireReady` verifies it;
  R2-T-10); (2) (j) Low: the canary
  path trusts the predicted file's line and Portal on a direct forge run (exposure: the seed approvals and canary-fund
  amounts, bounded by the Safe's holdings; on a direct `CanaryPortal9Trade`, the trader's balances of the canary quotes, its
  USDC gas included). Only the tool's gates and this order cover both.

| Step | Who | What | Safe tx nonce | `nonce()` after | Check after |
|---|---|---|---|---|---|
| 1 | team, M | Fresh clone at `$AUDIT`, `forge clean` once; Safe created in the Safe UI; fill §1; re-measure; M approves; commit | — | 0 | §2 preflight; `git diff --quiet "$AUDIT" -- ':/contracts-portal9/foundry.toml'` |
| 2 | optional | Rehearse the filled config (`.anvil.json` copy, `tools/portal9-rehearsal all`; AF-17: a second run in the same checkout takes `--fresh`, which moves the previous run's Safe-state file aside, and `TMPDIR` defaults to `/tmp` on Linux). **The copy must keep the anvil file's `_standIns` block:** without it the tool treats the file as the production config and, since (i), refuses the rehearsal's loopback `--rpc-url` | — | — | §9 |
| 3 | M | `tools/portal9-deploy predict`, `bundle`, `etherscan --verify` (offline) | — | 0 | §4; every contract `recompiledEqual: true` |
| 4 | M | `tools/portal9-deploy safe-creation --rpc-url arc`, then stage A simulate, then broadcast (both via `tools/portal9-broadcast stage-a [--simulate]`, §3.0; ~~**17 transactions, 38,214,353 gas in the V5 rehearsal** (§9 (V5); 16 and 36,372,511 before the vault)~~ **Corrected 2026-10-21 (run A7):** **17 transactions, 38,232,544 gas** in the final rehearsals (§9 (A6), (A6b))) | — | 0 | prints `Safe creation verified`; each of the 17 `line.*` addresses in the predicted file has code (`cast code`) |
| 5 | M | `tools/portal9-deploy prewire --rpc-url arc` (audit round 2 R2-T-3, read-only; `portal9-broadcast stage-b` runs it again itself; re-audit RA-T-11: `--safe-nonce N`, default 0, is the Safe's expected `nonce()` as for `check`; stage B itself still expects 0, IA-F3b, so a rejection executed before stage B stops the deploy there: re-plan with M), then stage B simulate, then broadcast (`tools/portal9-broadcast stage-b [--simulate]`, §3.0; 9 transactions, ~~**5,382,528 gas in the V5 rehearsal** (5,593,728 before)~~ **Corrected 2026-10-21 (run A7):** **5,386,836 gas** in the final rehearsals (§9 (A6), (A6b)); ends with `portal.wire`) | — | 0 | prewire prints `Portal9 pre-wire check passed`; the Portal has code at `portal.address`; no quote admitted, so no launch can start |
| 6 | Safe | **Bundle 1** `portal9-safe-bundle-configure.json` (~~31 calls since Tooling D1 I2: 7 `admitQuote` + 6 `setPricePools`~~ ~~**29 calls since run A12: 6 `admitQuote` + 5 `setPricePools` (EURC's with two pools); no WETH call**~~ **27 calls
since run A17: 5 `admitQuote` + 4 `setPricePools`; no WETH or GBPA call**; `pause()` first), checked against its `.md`; its `setPriceReadGasCap` call must be **≥ 150,000** ("Price-read gas cap" below). ~~**Gas: 2,524,016** executed for the 31 calls (run A6's rehearsal, Safe nonce 1, `portal9-rehearsal-log.anvil.txt`; added 2026-10-21, run A8; R17's 2,008,555 was for 27; run A12's rehearsal measures the 29, §9 (A12))~~ ~~**Gas: 2,338,555** executed for the 29 calls (§9 (A12), (A13); run A14, 2026-10-26; 2,524,016 was nine-canary history: run A6's 31 calls; R17's 2,008,555 was for 27)~~ **Gas: 1,937,890** executed for the 27 calls (§9 (A17), plain; 1,942,693 on Arc Foundry) | 0 | 1 | `launchesPaused()` = `true`; `priceReadGasCap()` ≥ 150,000; `admitted(WETH)` = `false`; **`admitted(GBPA)` = `false` (run A17)** |
| 7 | treasury | Fund the Safe with bundle 2's amounts (`portal9-safe-bundle-baskets.md`; **Corrected 2026-10-21 (run A7):** the file step 3 generated from the re-measured config, whose basket unit amounts the re-measure sets) | — | 1 | Safe balances ≥ the approve amounts |
| 8 | Safe | **Bundle 2** `portal9-safe-bundle-baskets.json` (6 calls) | 1 | 2 | the Safe's constituent balances are back (each test transfer returns) |
| 9 | Safe | `IdentityClaims.setSignerSet(<line.identitySigners.signers>, 2)` (Safe UI contract interaction) | 2 | 3 | `cast call <IdentityClaims> "signers()(address[])"` = the config's 3 |
| 10 | M | `tools/portal9-deploy check --rpc-url arc --safe-nonce 3`, then the event scan `--stage configured` twice (two RPCs, same `--to-block`; re-audit RA-T-8: read `rpc.crossChecked` against `rpc.chunks` in each report, and re-run when a rate limit left chunks on one answer; RA-T-3: never a loopback node; RA-T-9: the scan is bound to `$AUDIT` like the deploy tools) | — | 3 | `Portal9 check passed` twice; both scans `CLEAN`, equal `logs.total`; commit both reports |
| 11 | team | Verification by hand (§5) | — | 3 | each singleton verified |
| 12.1 | treasury | Fund the Safe: seeds + the trader's buys **+ the EURC canary's opening buy** (v2.30: one canary buy's worth of EURC, $50 at the live price, which the EURC launch spends itself; `V5.md` §2.6). **All of it before 12.2:** 12.2's dry run of the EURC launch (DEPLOY-11's minimum) refuses, with a message saying so, while the Safe lacks the EURC seed and the opening buy. **Record every funding transaction hash** in the deploy session log (§6.1's return reads one) | — | 3 | the Safe's EURC balance ≥ the EURC seed + one $50 buy at the live price |
| 12.2 | M | `tools/portal9-deploy bundle --rpc-url arc --safe-nonce 3` (read-only). **Run A12:** it also writes **the canary manifest** `portal9-canary-manifest.json` (the set built, the nonce plan every step below reads; `tools/portal9-deploy canary-manifest` prints it; **run A13:** its `chainId` and `safe`, the config's, checked at the build against the RPC's `eth_chainId` and every canary batch's `chainId` / `createdFromSafeAddress`, so `canary-manifest`, the later steps and the keeper's driver refuse a manifest of another chain or Safe). **A quote that cannot price now refuses the whole build, naming it** (`priceUsd` not ok: its pool under its floor); to build the other canaries without it, re-run with `--skip-unpriced <QUOTE>` (one per skipped quote), after telling M: the skip is recorded in the manifest, never silent | — | 3 | ~~11 canary files + `.md` written (9 launches, fund, claims; Tooling D1 I2)~~ ~~**10 canary files + `.md` (8 launches, fund, claims) and the manifest (`counts.canaries` 8, `skipped` empty), since run A12**~~ **9 canary files + `.md` (7 launches, fund, claims) and the manifest (`counts.canaries` 7, `skipped` empty), since run A17**. **v2.30:** the EURC file's `launch` carries the opening buy to the Safe, `DevLock(5,000, 1 day, 1 day, 7)` and `minTokensOut` = the dry run's full output less 1%; its `.md` describes the lock |
| 12.3 | Safe | Canary ~~USDC, EURC, cirBTC, XAUM, WETH, ARGUS, GBPA, bUSDC-EURC, bUSDC-ARGUS~~ ~~**USDC, EURC, cirBTC, XAUM, ARGUS, GBPA, bUSDC-EURC, bUSDC-ARGUS (run A12: no WETH)**~~ **USDC, EURC, cirBTC, XAUM, ARGUS, bUSDC-EURC, bUSDC-ARGUS (run A12: no WETH; run A17: no GBPA)** (this order: admitted quotes in `quoteOrder`, then baskets; **the manifest's `canaries[]`, each at its `safeTxNonce`**). A batch that reverts because its quote drained since 12.2: §6.3. **v2.30:** the EURC batch approves `maxSeedQuote + openingBuyQuote`; its launch locks half of the opening buy in the vesting vault for the Safe and sends half to the Safe | ~~3…11~~ ~~3…10~~ **3…9** | ~~12~~ ~~11~~ **10** (the manifest's `fund.safeTxNonce`) | after each: `launchesPaused()` = `true`; `allowance(Safe, Portal)` = 0 |
| 12.4 | Safe | `portal9-safe-bundle-canary-fund.json` (~~7~~ ~~6~~ **5** transfers to the trader: USDC, EURC, cirBTC, XAUM, ARGUS; no GBPA since run A17) | ~~12~~ ~~11~~ **10** | ~~13~~ ~~12~~ **11** (`fund.nonceAfter`) | the trader received exactly the batch's amounts |
| 12.5 | trader | **Ruled (AF-10, `R2 J4`, M 2026-10-15: fix; AF-18, M 2026-10-17: the cast tool): the USDC canary buys do not run from forge.** Forge simulates every broadcast call first (DEPLOY-10's gas dry run), and revm cannot run Arc USDC's 0x1800 precompile (**plain Foundry's revm; run A15, 2026-10-26, Andrew's round-6 R6:** Circle's Arc Foundry, v0.8.0-2, runs the precompile, and the rehearsal's `REHEARSAL_USDC=native` mode proved both of 12.5's paths on an `arc-anvil` fork, §9 (A15); the deploy tools pin plain Foundry 1.7.1, so this rule stands), so any buy that moves Arc USDC cannot broadcast from forge on mainnet. **(a) forge:** `tools/portal9-broadcast canary-trade --rpc-url arc --sender <canaryTrader> <wallet> --safe-nonce 11` (**run A12:** the manifest's `fund.nonceAfter`, ~~12 with eight canaries~~ **11 with seven since run A17**; ~~13~~ ~~12~~) (`CanaryPortal9Trade`) × 8 rounds, one block apart, each buy's minimum out its quote less 1% (DEPLOY-11): it buys the ~~6~~ ~~5~~ **4** canaries whose buy moves no Arc USDC (EURC, cirBTC, XAUM, ARGUS; ~~WETH~~ no WETH canary since run A12, ~~GBPA~~ no GBPA canary since run A17) and prints `PORTAL9_CANARY_KEEPER_BUY <name> <token>` for the 3 that do (USDC, and bUSDC-EURC / bUSDC-ARGUS, whose basket mint moves USDC). **(b) cast (AF-18):** `tools/portal9-broadcast canary-trade-usdc --rpc-url arc --sender <canaryTrader> <wallet>` (`--safe-nonce` defaults to the manifest's `fund.nonceAfter`, ~~12~~ **11 since run A17**; ~~13~~) buys exactly those 3 with `cast` against the node (which runs the precompile): the same 8 rounds, one block apart (it waits for a new block between rounds), the same $50 buy at the live `priceUsd`, the same minimum out (the Universal Router's exact fill, read with an impossible minimum as `V4TooLittleReceived`, less 1%, never zero), the same wallet rule (DEPLOY-13), and every gate of (a), each run in Python before the first send (AF-86 item 6; no forge script runs against mainnet for them, as forge cannot read Arc USDC): the approved-config hash (DEPLOY-15), the frozen build settings, the `$AUDIT` binding, Arc's known values, an official Arc RPC, the predicted file recomputed (R2-T-3), the preflight's offline problems including every stand-in role address (AF-93), the measurement's freshness (the head at most the config's limit above `measuredAtBlock`, and not below it; AF-11) and the Safe's `nonce()` ~~13~~ **= the manifest's `fund.nonceAfter`, ~~12 with eight canaries (run A14, 2026-10-26)~~ 11 with seven (run A17, 2026-10-27)** (or `--safe-nonce`), read again before every round (AF-86 run A4 item 1: a Safe transaction executed mid-step stops the run before the next round, with its resume point); `--rpc-url arc` on every cast command line, each send's gas limit `cast estimate` × 130% + 25,000, and each send announced first (`<name>: sending <what> to <address>`), so every hardware-wallet prompt has its context. A basket canary mints first, only the shortfall of the units the trader already holds (each constituent approved to the basket for `amountsFor(shortfall, true)`, `mint(shortfall, trader)`; a resumed run whose mint was mined mints nothing again, AF-86 item 5). Run (a)'s first round first: its `PORTAL9_CANARY_KEEPER_BUY` tokens must equal (b)'s `canary-trade-usdc:` line. **Deploy-day dry run (AF-109, R3), before the real buys:** `tools/portal9-broadcast canary-trade-usdc --rpc-url arc --sender <canaryTrader> <wallet> --simulate` runs every gate above and then every read of a round against the real node, **sending nothing** (no `cast send`; the wallet is never asked to sign): per canary the live `priceUsd` and the $50 buy amount, the trader's balances, a `cast estimate` of every approval the real run sends, each basket's `mint(shortfall, trader)` as an `eth_call` with the trader's constituent allowances to the basket overridden (`cast call --override-state-diff`; the allowance slot found by probing the token's storage; a token whose allowance is not a plain mapping, such as a precompile view, is printed `SKIPPED`, checked live by the real run), and the fill read with the trader's Permit2 allowance (quote, Universal Router; Permit2's slot-1 mapping, the amount and the deadline) overridden. It prints `PORTAL9_CANARY_USDC_PLAN` and `PORTAL9_CANARY_USDC_DRYRUN <name> <token> … buy raw <n> [mint <n> ok|SKIPPED] fill <n> min out <n> approve gas <g,…>` for the three, then `the dry run read 3 canaries, nothing sent`; any refusal is `--simulate: STOP: … (nothing was sent)`: fix it before the real run. Tested against the fake node (`test_portal9_broadcast.py` `AF_109`); first real use on deploy day (run A5 had no Arc RPC). On any stop (a failed send, a read or decode error, a wait for the next block) it prints `STOP in round R at NAME after N buys` and the resume command (`--start-round R --start-at NAME`): read the error first; the buys before it stand. It reads the trader's **pending** nonce (`cast nonce --block pending`, AF-86 run A4 item 1, so a send broadcast but not yet mined counts) before each send and again on any failure: when the nonce moved, the line says the transaction MAY BE MINED, and when that send was the swap the resume point is the next canary: check the explorer, and resume at the named canary itself if the swap is not there; when it was an approval or a mint, the line names it: wait until the explorer shows it mined or dropped, then resume at the same canary | — | ~~13~~ ~~12~~ **11** | (a) each round broadcasts ~~6~~ ~~5~~ **4** buys and lists the 3 others; (b) 24 lines `PORTAL9_CANARY_USDC_BUY <round> <name> <token> … tx <hash> block <n>`, then `24 buys, every receipt status 1`; each round's blocks above the last round's |
| 12.6 | anyone | `CanaryPortal9Status` (`PORTAL9_SAFE_NONCE` = the manifest's `fund.nonceAfter`, ~~12~~ **11**) until `PORTAL9_CANARY_CONVERGED N/N` with N = the manifest's `counts.canaries` (~~9/9~~ ~~8/8~~ **7/7** since run A17; the script reads the canary set from the manifest) | — | ~~13~~ ~~12~~ **11** | every `PORTAL9_CANARY_TOKEN` line shows the Safe twice; **v2.30:** exactly one `PORTAL9_CANARY_DEVLOCK <name> <token> <id> <amount> <released> <firstUnlock>` line, the EURC canary's (the script checks that the launch block holds exactly one lock of that token for the Safe **deposited by the Portal**, with the canary's schedule from the launch: audit round 2 R2-T-2), then `PORTAL9_CANARY_OTHER_LOCKS EURC <n>`: other locks of the token for the Safe, by third parties (the vault is permissionless), ignored; record the id, and record `n` if it is not 0. **Run A21 (R3; Andrew's round 7): with EURC's canary skipped at 12.2 (`--skip-unpriced EURC`) or dropped by §6.3 (the manifest's `skipped` / `dropped` name EURC), ZERO `PORTAL9_CANARY_DEVLOCK` lines (and no `PORTAL9_CANARY_OTHER_LOCKS` line) is expected, not a stop**: the dev lock rides on the EURC canary's launch, which was never made (the script prints the line only for the dev-lock canary in the manifest's set, `CanaryPortal9.s.sol` `_isDevLockCanary`); the final scan then expects no Portal-deposited `Locked` either. Record it with the skip or drop |
| 12.7 | keeper | **AF-10 (`R2 J4`; as in every rehearsal since (ag), §9): the keeper's driver cranks the ~~9~~ N canary launches (N = the manifest's `counts.canaries`, ~~8 since run A12~~ **7 since run A17**; ~~the keeper's `rehearse-p9` takes its expected count from the config's admitted quotes and baskets, which equals N unless a quote was skipped or dropped, §6.3: then stop and tell M before 12.7~~ **since keeper run B12 (`dc11cd59`, 2026-10-25; run A13) the keeper's `rehearse-p9` takes its expected launches from the manifest itself** (`PORTAL9_CANARY_MANIFEST`, else the file beside the predicted file; the report's `expectedLaunchesFrom` is `manifest`), so a skipped or dropped canary is not expected, and it refuses a manifest of another chain, Safe or config; if its count still differs from N, stop and tell M before 12.7)** **Since keeper `a4d79665` (run B17, AF-369; run A22, 2026-10-31) this is also the path after a §6.3 drop: the driver reads the post-drop manifest (a gap only where a rejection of a dropped canary sits; the fund, claims, unpause, `dexFactory` and `priceVenue` read from the manifest) and expects N without the dropped canary (§9 (B17)); if the driver refuses the manifest, stop and tell M before 12.7** (the production keeper, `addresses.keeper`, its Portal 9 module in `CRANK` with sending on, configured with the deployment from the predicted file; **AF-238 (M, 2026-10-26; run A18): sending on, `KEEPER_SEND=1`, only once the external dead-man monitor (keeper HANDOFF step 4, H23) polls `/healthz` and pages on a channel separate from the keeper's bot**); the keeper is **not** stopped, and the forge `canary-crank` is refused (`tools/portal9-broadcast`, and `CanaryPortal9Crank` itself on a production config). Wait for the keeper's per-duty proof of every launch (`crankBuy` and `crankLiquidity` each N / N, every send proved; the keeper's `/status` and journal) | — | ~~13~~ ~~12~~ **11** | the keeper's journal: N / N (~~8 / 8~~ **7 / 7**) launches cranked, every send proved, status 1 |
| 12.8 | Safe | `portal9-safe-bundle-canary-claims.json` (~~9~~ ~~8~~ **7** `claimCreator`; the manifest's `claims.file`, the rebuilt file after a §6.3 drop) | ~~13~~ ~~12~~ **11** (`claims.safeTxNonce`) | ~~14~~ ~~13~~ **12** (`claims.nonceAfter`) | the Safe's quote balances rose |
| 12.9 | anyone | CTO and recovery dry-runs, `eth_call` only | — | ~~14~~ ~~13~~ **12** | no revert; `creatorOfRecord` still the Safe |
| 12.10 | M, team | `tools/portal9-deploy etherscan-launch --rpc-url arc --token <the ~~9~~ ~~8~~ 7 canary tokens, the manifest's `canaries[].token`> --verify` (read-only), then the per-launch seeds by hand (§5 item 4) | — | ~~14~~ ~~13~~ **12** | every part `recompiledEqual: true`; each seed page an exact match |
| 12.11 | M, Safe | `check --safe-nonce 12` (~~14~~ ~~13~~; the manifest's `claims.nonceAfter`, run A17), event scan `--stage final` twice (it reads the manifest beside the config: a skipped or dropped canary has no `Launched`) (**v2.30:** expects exactly one Portal-deposited vesting-vault `Locked`, the EURC canary's; other depositors' locks are listed as third-party activity, R2-T-1), then **`LineControl.unpause()`** | ~~14~~ ~~13~~ **12** (`unpause.safeTxNonce`) | ~~15~~ ~~14~~ **13** (`unpause.nonceAfter`) | §6 |
| 12.11a | Safe | **Run A20 (M, 2026-10-28; register DR-C-112; AF-326): list Aero's full-launch CL factory for `markPool`, right after 12.11's unpause, before 12.12.** ONE Safe transaction **made by hand in the Safe UI** (contract interaction, as step 9's `setSignerSet`; not in bundle 1, no tool builds it): to **`LineControl`** = `jq -r .line.LineControl docs/portal9/deploy/portal9-predicted-addresses.json` (the address 12.11's `check` verified), value 0, call **`addDexFactory(address factory, uint8 kind)`** (selector `0x21a8c1cc`) with `factory` = **`0x7F83235643181E440433400a027618Cd50879751`** and `kind` = **`2`** (`VenueKind.CL_TICKSPACING`, `contracts-portal9/src/types/ArgusV6Types.sol:47`; the config's `kindId` 2, `line.dexFactories`). **Add-only, never removable** (the kind can be corrected once, `correctDexFactoryKind`): every signer runs §6's "12.11a checklist" before signing. ~~After a §6.3 drop the nonce is the manifest's shifted `unpause.nonceAfter`~~ **Run A21 (T1): a §6.3 drop moves no nonce** (the dropped canary's nonce is a Safe rejection), so 12.11a stays at `dexFactory.safeTxNonce` | **13** (`dexFactory.safeTxNonce` = `unpause.nonceAfter`; run A21: from the manifest) | **14** (`dexFactory.nonceAfter`) | `cast call <lc> "dexFactories(address)(bool,uint8)" 0x7F83235643181E440433400a027618Cd50879751 --rpc-url arc` prints `true` and `2`; the receipt holds exactly one `DexFactoryAdded(0x7F83…, 2)` from `<lc>`; `launchesPaused()` still `false`; then the keeper's `p9.yaml` entry (§6); then 12.11b |
| 12.11b | Safe | **Run A21 (M, 2026-10-30; register DR-C-113): approve Aero's `0x7F83` as an `AERO_LITE_TWAP` price venue on deploy day, right after 12.11a, before 12.12.** ONE Safe transaction, ONE call, §6.7's procedure: `python3 tools/deploy-config/venues.py bundle --factory 0x7F83235643181E440433400a027618Cd50879751 --out docs/portal9/deploy/portal9-safe-bundle-price-venue-AERO_CL.json` (the manifest's `priceVenue.file`) = `QuoteRegistry.setPriceVenue(0x7F83235643181E440433400a027618Cd50879751, bytes32("AERO_LITE_TWAP"), true)` to `.line.QuoteRegistry`, then `verify_batch.py anchors` and every signer's `verify` at the manifest's `priceVenue.safeTxNonce` (§3.1; `verify` refuses any other nonce). **It approves the venue only: no route changes on deploy day** (EURC, cirBTC, WETH and GBPA stay on §6.5's gated sequence and M's concentration rule). **Run A23: the v4 quote add-on comes after this step and after 12.13, never on deploy day (§6.8, DR-C-115).** §6's "12.11b" and its checklist (the SafeTx hash from `tools/portal9-deploy safe-tx-hash --step 12.11b`, out of band) | **14** (`priceVenue.safeTxNonce` = `dexFactory.nonceAfter`) | **15** (`priceVenue.nonceAfter`) | `cast call <qr> "priceVenues(address)(bool,bytes32)" 0x7F83235643181E440433400a027618Cd50879751 --rpc-url arc` prints `true` and `0x4145524f5f4c4954455f54574150…` (`AERO_LITE_TWAP`); the receipt holds exactly one `PriceVenueSet(0x7F83…, false, 0, true, AERO_LITE_TWAP)` from `<qr>`; §6.7 step 4's `venues.py post-check` passes; no `PricePoolsSet`; then the keeper note (§6) |
| 12.12 | trader | **Sell-back by hand** (v1 ruling, M 2026-10-06): sell every canary token, return every balance to the wallet that funded 12.1 (§6.1). **v2.30 (M, 2026-10-12, final):** the Safe's EURC canary dev-lock tokens are **not** part of this step: **the Safe holds them** (§6.1, last part) | — | ~~15~~ ~~14~~ ~~13~~ ~~14~~ **15** (after 12.11b, run A21; the manifest's `priceVenue.nonceAfter`) | the trader holds 0 of each canary token, quote and basket |
| 12.13 | Potato | **Post-deploy live acceptance** by hand (§6.2): the trade panel's sell path once | — | ~~15~~ ~~14~~ ~~13~~ ~~14~~ **15** (after 12.11b, run A21) | §6.2's pass column |

Exact commands for every row: §5.3 of the report (steps 1–12.11, 12.11a since run A20, 12.11b since run A21). Before every command that builds (every
`tools/portal9-deploy` subcommand, every `forge script`, the checker), assert
`git diff --quiet "$AUDIT" -- ':/contracts-portal9/foundry.toml'` exits 0 (§5.3, IA-R3c). The `:/` roots the pathspec at
the repository top, so it holds from any directory (PH-2: the old `-- foundry.toml` named no file from the repo root
and always exited 0). `export AUDIT=<the audited commit>` in the deploy shell: with the production config,
`tools/portal9-deploy` refuses without it, and refuses a checkout that differs from it (PH-2) or a shell whose forge
resolves any other compiler setting (PH-1).

**Price-read gas cap: ≥ 150,000, enforced on chain** (closed: Q-28-1 / F1, spec v2.30 §13 and §0.20 item 4, closed in
v2.29 by Delta D1 I5, §0.21; `MIN_PRICE_READ_GAS_CAP = 150_000`, `src/ArgusV6QuoteRegistry.sol:40`; register DR-C-53).
History: M's interim rule of 2026-10-07 (spec v2.28 §0.20 item 4) had the Safe keep the cap ≥ 150,000 because at the
then floor of 120,000 a griefed pool read could leave too little gas for the bond-price write, so `bondPriceUsd`
reverted and lost that call's progress; there were no reverts at 150,000 or 500,000.
Where the Safe sets or changes the cap:
- **Bundle 1 (step 6)** sets it from the config's `priceReadGasCap` (`docs/portal9/deploy/portal9-deploy-config.json:327`; ~~`:343`~~, corrected 2026-10-21, run A7;
  committed 150000; `script/Portal9SafeBundle.s.sol:126-134`). Before generating the bundle, confirm the config value is
  ≥ 150,000, and confirm the bundle `.md`'s `QuoteRegistry.setPriceReadGasCap(...)` line shows the same value.
  **Since Tooling D1 I5 / DEPLOY-17 the tools enforce it:** the preflight and `tools/portal9-deploy`
  (`arc_constants.floor_problems`) and the forge gate's `_requireMeasuredPins` (run by `Portal9SafeBundle` and the
  canary) refuse a `priceReadGasCap` below 150,000 and any price pool that is not a TWAP with `twapWindow` ≥ 600 s.
- **Any later `setPriceReadGasCap`** (Safe-only, instant, range 150,000–500,000 since Delta D1 I5; spec §7 (admin powers),
  §8 "a wrong value set"): the contract refuses a value below 150,000.
- **Run A15 (2026-10-26; Andrew's round-6 O3 / R1): while any three-constituent basket is admitted, the cap stays at or
  below about 350,000.** The hook forwards at most `BOND_READ_GAS` (600,000) to the registry's bond read after keeping its
  204,000 reserve, and each pool read needs `cap × 64 / 63 + 10,000` gas left before it runs: with two non-USD
  constituents the second read does not fit above about 350,000, so a public swap cannot refresh such a basket's bond
  level inside the hook's budget and a sparsely traded basket launch never latches its badge; at the 500,000 maximum the
  worst launch shape on a three-constituent basket exceeds Arc's per-transaction gas cap (16,777,216). **Today: 150,000
  and two two-constituent baskets (bUSDC-EURC, bUSDC-ARGUS): met.** Run A15 measured the two-pool EURC basket at
  150,000, 350,000 and 500,000 (`audit/P9_AUDIT_FINAL_CHANGES.md` AF-247; `test/fullline/fork/BasketEurcTwoPoolGas.t.sol`).
  The bond-refresh ruling (D-1, the keeper's duty off) stays. The Safe checks this rule before any `setPriceReadGasCap`
  and before admitting a basket of three constituents (§6.5 step 2).

Since Tooling D1 I5 the preflight, `tools/portal9-deploy` and the forge gate enforce the floor on the config (above);
the checker (`script/CheckPortal9.s.sol`) compares the live value with the config. A later `setPriceReadGasCap` the Safe
signs outside the bundles cannot go below 150,000 (the contract refuses it); any value above that is the signers' check
(and `verify_batch.py` prints its decoded argument, §3.1).

### 3.0 Broadcasting from a key (Tooling D1 DEPLOY-10..15, M 2026-10-08)

Every transaction a key sends (stage A and B by the deploy key, the canary trades, cranks and claims) goes through
**`tools/portal9-broadcast <step>`** (`stage-a`, `stage-b`, `canary-trade`, `canary-claim`; `canary-crank` is refused
since AF-10; `canary-trade-usdc` since AF-18), never a
hand-typed `forge script --broadcast` or `cast send`. It runs the same checks as `tools/portal9-deploy` first, then forge
(`canary-trade-usdc`: then `cast`, rules 1–5, 7 and 8 below as written, rule 3 as `cast estimate` × 130% + 25,000,
rule 8 as the preflight's offline problems, AF-86 item 6):

1. **Hardware wallet or keystore only (DEPLOY-13).** Exactly one of `--ledger`, `--trezor` or `--account <keystore>`.
   There is no private-key flag, and it refuses while any `*PRIVATE_KEY*` / `*MNEMONIC*` variable is set.
2. **The approved config only (DEPLOY-15).** After M approves the config diff (§5.3 step 1), record the approval
   with `python3 tools/deploy-config/remeasure.py approve --by M [--baseline <the config before the re-measure>]`
   (AF-91, since 2026-10-16: it writes `sha256` (what `tools/portal9-broadcast approve-hash` prints), `approvedBy`,
   `approvedAt`, the config's pinned measured `values` and the `previous` approval into
   `docs/portal9/deploy/portal9-deploy-config.approval.json`, and refuses a value outside its band unless M names it
   with `--accept PATH`; §3.2) and commit it. The wrapper and every broadcasting forge entry point
   (`_requireApprovedConfig`) refuse while it is null or differs: **a changed config never broadcasts.** Any later
   config change needs a new approval.
3. **Explicit gas limits (DEPLOY-10).** Each broadcast call carries its own gas limit, set in the scripts (`_send`): the
   call dry-run as the sender, plus an upper bound of its intrinsic gas, × 130% + 25,000. A call whose dry run reverts
   is refused before anything is sent.
4. **No overrides in production (DEPLOY-12).** The production config refuses every `CANARY_*` override
   (`CANARY_SEED_TOLERANCE_BPS`, `CANARY_BUY_USD`, `CANARY_DEADLINE_SECONDS`) and a `CANARY_CREATOR` other than the Safe
   (the wrapper sets it); a rehearsal config (`_standIns`) runs only on a local anvil fork.
5. **Canary buys have a minimum out (DEPLOY-11):** the buy's quote (the same buy run as the trader on the current
   state, reverted) less 1%; a zero quote refuses.
6. ~~**Stop the hosted keeper during step 12.7 (DEPLOY-14)**; `canary-crank` refuses without `--keeper-stopped`.~~
   **Retired by AF-10 (P9 audit final changes, 2026-10-16):** 12.7 runs from the keeper's driver, so the keeper is not
   stopped and `canary-crank` is refused. The `--keeper-stopped` flag is removed (AF-86 item 11): passing it exits 2.
7. **`--rpc-url arc` only (AF-13).** A URL as `--rpc-url` is refused (exit 2); forge's command line gets `arc`.
8. **A stand-in role address is refused by the gate itself (AF-93):** before any production broadcast,
   `_requireApprovedConfig` refuses an anvil default account, a rehearsal stand-in, a low placeholder or a
   16-zero-digit pattern in any role (it was the preflight alone).

### 3.1 Signing any Safe batch (Tooling D1 DEPLOY-1..4, M 2026-10-08)

Every Safe transaction of §3 (bundles 1 and 2, the signer set, each canary batch, the claims, the unpause, and any later
batch) is signed only after these steps, in order:

1. **Inputs.** `addresses.safeOwners` (the owner list) and `addresses.safeThreshold` are in the config; null today
   (Potato supplies them). `tools/deploy-config/verify_batch.py` refuses to run while either is null.
2. **Anchor sheet** (once per set of batches, by M, from the clean clone at `$AUDIT`):
   `python3 tools/deploy-config/verify_batch.py anchors --bundle <b1.json> [--bundle <b2.json> ...] --nonce <first
   nonce> --out portal9-safe-tx-anchors.json` (add `--rpc-url arc` for the canary, fund and claims batches: a
   basket or escrow target is identified on chain only, R2-T-7, and so are their arguments, RA-T-2). It decodes every
   call, refuses any call to the Safe itself or to an unknown target, any non-zero value, and (re-audit RA-T-2) any
   argument that is not re-derived or inside its allowed set (configure, baskets and claims byte for byte; a canary's
   launch parameters and amounts, the fund's recipient and bounded amounts: register DR-D-39; **AF-16, 2026-10-16:** a
   canary's `maxSeedQuote` at most 1.10 × the live seed and the dev-lock canary's opening buy at most 1.10 × $50 at the
   live price, where they were 2 × and 1.5 ×; **AF-93:** a bundle whose `meta.portal9PredictedSha256` is not the
   predicted file's sha256 is refused, and the production config refuses a bundle without it), and writes
   each batch's file sha256, nonce and **SafeTx hash** (EIP-712, all five gas fields 0), and for a canary batch its
   **`liveValues`** (the live seed, `maxSeedQuote` and its cap; the dev-lock canary's live $50 buy, opening buy and
   cap: AF-16), which M sends with the hashes and each signer compares out of band. The committed
   `docs/portal9/deploy/portal9-safe-tx-anchors.json` is a placeholder: **pending regeneration** (its hashes depend on
   the predicted addresses, which changed with the lane removal and the stage-A vault, V5; it is regenerated in the regeneration window).
3. **Out of band.** M sends the sheet's hashes to every signer over a channel that is not the one carrying the batch
   files (e.g. read aloud on a call, or a signed message), and **confirms each signer out of band** (a call to the
   person, not a reply to a message): this tool checks the owner set on chain, not who holds each key.
4. **Each signer, before signing:** `python3 tools/deploy-config/verify_batch.py verify --bundle <b.json> --nonce <n>
   --anchors <the sheet as received out of band> --safe-tx <the transaction the Safe UI proposes, exported as JSON>
   --rpc-url arc`. It refuses unless every call decodes, no call targets the Safe, the proposed transaction
   equals the batch with **all five gas fields 0** (safeTxGas, baseGas, gasPrice, gasToken, refundReceiver), the
   SafeTx hash equals the sheet's, and on chain the Safe's owners and threshold equal the config's and `nonce()` is
   not past `<n>`. **Audit round 2 R2-T-7:** `--rpc-url` is required (without it `verify` refuses: nothing is verified
   offline); every call's `to` must be the predicted line or Portal, a config quote, basket constituent or pinned
   infrastructure address, or (read on chain) a basket of the line's BasketFactory or a canary launch's escrow; every
   `value` 0; every target with code; the MultiSendCallOnly the canonical `0x9641d764…` with its pinned code hash.
   **Re-audit RA-T-2:** every call's ARGUMENTS too, as at step 2 (an extra transfer, another spender, recipient, amount
   or launch parameter is refused); the PASSED line names the bundle kind it bound, and it prints the canary's live
   values (AF-16) for the comparison with the sheet. **RA-T-3 / AF-13:** `--rpc-url` is `arc` (`ARC_RPC_URL` on an
   official Arc host or a pinned paid host) or an official endpoint; a loopback node is refused for the production
   config.
   Then sign only if the **hardware wallet** shows the same SafeTx hash as the sheet.
5. **Run A15 (2026-10-26; Andrew's round-6 O2): a call to the TakeoverDesk's `approve(address,uint256)` decodes like a
   token approve.** The desk's `approve(token, appId)` (R-CTO-4, Safe-only) has ERC-20 `approve(spender, amount)`'s
   selector `0x095ea7b3`, so a Safe or wallet screen, and `verify_batch.py`'s decoded call, may show "approve spender
   for amount" with the **token as the spender and the application number as the amount**. The call is correct. Before
   signing any batch that carries one, the signer checks that **the call's target is the TakeoverDesk** (the predicted
   file's `line.TakeoverDesk`, §4), not a token, and reads the two arguments as **(token, application id)**. `verify_batch.py`
   prints it as `approve(address,uint256)` `{'spender': <token>, 'value': <appId>}` (measured in run A15: its ABI index is
   keyed by selector and names the inputs from the ERC-20 ABI; `tools/deploy-config` is an audited path, so it is not
   changed for this); no deploy batch of §3 calls the desk. A rename of the desk's function waits for any future
   contract change.



### 3.2 Freshness extension: a deploy that runs past 170,000 blocks (AF-11, AF-91; P9 audit final changes, 2026-10-16)

**Why.** `measuredAtBlock` may be at most 170,000 blocks (~24 h at ~0.508 s) below the head ((j) M's ruling 3). Past
it, the preflight, the forge gate (`_requireFresh`: stages A and B, the pre-wire check, the checker, every canary
script) and therefore every step refuse; re-measuring changes the config, so its approved sha256 (DEPLOY-15) stops
matching and nothing broadcasts until M approves again. **`R2 J4`** found no procedure for this (ruled "fix all").
Watch the margin at every step: `python3 tools/deploy-config/remeasure.py freshness --rpc-url arc` prints the blocks
left (exit 1 once stale). Run the extension **before** it reaches 0 when a step that needs hours is next (the Safe
signatures of 12.3), or when it refuses.

```bash
# Machine: the deploy Mac, the clean clone at $AUDIT, repo root. Read-only RPC; no key.
python3 tools/deploy-config/remeasure.py freshness --rpc-url arc         # blocks left; exit 1 when stale
cp docs/portal9/deploy/portal9-deploy-config.json "$TMPDIR/config.before.json"
H=$(cast block-number --rpc-url arc)
python3 tools/deploy-config/measure.py --block "$H" --no-head --write     # re-measure at the head (keeps every input
#   but line.identitySigners.signers, which --write resets to []: re-enter the three signer addresses now, §1 rows 9, 15)
python3 tools/deploy-config/remeasure.py diff --against "$TMPDIR/config.before.json"   # M reads every change
# M, after reading the diff (each out-of-band value named explicitly, or none):
python3 tools/deploy-config/remeasure.py approve --by M [--accept <path> ...]
python3 tools/deploy-config/preflight.py --rpc-url arc --rpc-url-2 arc2   # PASSED again
git add docs/portal9/deploy/portal9-deploy-config.json docs/portal9/deploy/portal9-deploy-config.approval.json
git commit -m "Portal 9 deploy: config re-measured at $H and approved (freshness extension, runbook §3.2)"
```

**How long a head re-measure takes (run A18 item 8, 2026-10-27/28; measured on the official host).** Since run A18
`rpc.py` reads a remote endpoint serially by default (one request a second, every `eth_getLogs` sent at most 2,000
blocks and one address, any failure that is not an answer backed off to a 10-minute cap; `tools/deploy-config/README.md`),
which the official host accepts (run A16b needed its own client for this). **Measured:** `measure.py --block 28184551
--no-head` on a temp config, with the enumeration (296 QUOTE/USDC pools: 26 TWAP pools, 270 hookless v4 pools; the v4
index scanned from the committed cursor 24,004,120), on `https://rpc.mainnet.arc.io`: **18,002 requests in 18,112 s
(5 h 2 min), not one retry**: 16,445 `eth_getLogs` pieces (the v4 index about 2,100, about 35 min; the 26 TWAP pools' 7
days about 13,700, about 4 h; the v4 pools' 7 days about 600) and 1,555 reads (`eth_getStorageAt` 1,105, `eth_call`
391, `eth_getCode` 57). The paid node (`ARC_RPC_URL` on a pinned `rpc.paidNodeHosts` host; unavailable to run A18, so
an estimate, not a measurement) takes wider queries: with `--max-rps 20 --log-range 10000 --log-addresses 0` the same
re-measure is the 659 questions `measure.py` asks plus the 1,555 reads, about 2,200 requests, **about 10 minutes**
(serial, so latency-bound at about 0.25 s a request). **Plan for it:** a head re-measure on the official host is a
half-day job (start it the evening before; a re-run at the same block is served from the cache in seconds), the paid
node's minutes; a pin re-measure from the cache is seconds on either.

**The bounds (AF-91, CONFIRMED by M 2026-10-16: "pin bounds, not values").** `approve` compares every pinned measured
value with the last approved one: each price pool's `twapWindow` within 2× (and never below 600 s, DEPLOY-17), each
`minLiquidity` within 4×, each quote's `minCrankRaw` and each basket unit amount within 2×, `priceReadGasCap` exactly.
A value outside its band (a decimal slip is 10×) is refused until M names it (`--accept quotes.EURC.minCrankRaw`, the
path `diff` prints); the approval records it under `outOfBand`, and the preflight refuses an approval file that holds
an out-of-band change M did not accept, and (AF-86 run A4 item 2) a production config whose approval's `sha256` is
not the config file's own (`"0x"` + its sha256; null included), as every broadcast refuses. The first approval at P7 has no previous approval with values: pass
`--baseline` the config before the re-measure (`git show "$AUDIT":docs/portal9/deploy/portal9-deploy-config.json`).

**The expected out-of-band values on deploy day (run A17, 2026-10-27, AF-254).** Computed offline from run A16b's
measurements file (head 28,070,266, 2026-10-27 03:18 UTC; no new RPC): `measure.py`'s proposal at that head under the
committed routes (five quotes, EURC on its v3 pool alone), against the committed config's pinned values, by
`remeasure.py`'s bands. **Four values would be out of band**, and M would name each with `--accept`:

| Path (`--accept`) | Committed (pin) | At A16b's head | Factor (band) | Why |
|---|---|---|---|---|
| `quotes.ARGUS.minCrankRaw` | 62,202,229,300,080,814,174 | 166,640,961,727,577,199,167 | 2.68x (2x) | ARGUS's price fell about 62.6% (run A16b: $0.016077 at the pin → $0.006016; the 4,440 s TWAP in its measurements file gives $0.006001); $1 of ARGUS is more ARGUS. M accepted ARGUS's price-driven values on deploy day (2026-10-27) |
| `baskets.bUSDC-ARGUS.unitAmounts[1]` | 31,101,114,650,040,410,112 | 83,320,480,863,788,597,248 | 2.68x (2x) | the same price fall: the basket's $0.50 of ARGUS |
| `quotes.ARGUS.pricePools[0].twapWindow` | 1,200 s | 4,440 s | 3.7x (2x) | at the lower liquidity no window reaches the $10,000 target (it needs about 13,208 s at the 7-day minimum), so the heuristic proposes the longest the pool's history allows (4,499 s ceiling, whole minutes): advisory, flagged |
| `quotes.EURC.pricePools[0].minLiquidity` | 517,077,775,894 | 4,069,713,581,935 | 7.87x (4x) | the v3 pool's 7-day median liquidity grew as EURC's liquidity left Aero Lite; the floor is 25% of it (the head's headroom 2.21x) |

Every other pinned value stays in its band at that head; the nearest edges: XAUM's window 960 s → 1,800 s (1.875x of
2x), cirBTC's Aero Lite floor 0.501x (of 4x), ARGUS's floor 0.655x. The two other values run A16b listed against the
old config (GBPA's floor, EURC's Aero Lite floor) are not pinned any more (GBPA is admitted later; the Aero Lite pool is
not a route pool). **This list is for A16b's head only.** A fresh A16b-style read-only check (the factory enumeration
and `remeasure.py diff` against the committed config, every RPC user serial at the official host) **runs within a day
of the deploy**; M's `--accept` names exactly the values that check lists out of band, each with its reason; any other
out-of-band value, or a reason that does not hold, is a stop.

**M's concentration rule on the deploy-day re-measure (M, 2026-10-27; register DR-C-110; run A19).** The re-measure's
admission table shows run A18's three columns for every TWAP pool (`7d`, `hmin/fl`, `top pos`; README rule 7). They are
**advisory: they do not gate `eligible`, the preflight or any tool, and no tool changes.** M's rule (§6.4): (a) at least
7 days of history, (b) `hmin/fl` at least 0.25, (c) `top pos` at most 0.80. **Record the three values of every deploy
route pool. A deploy route that fails any of them is shown to M, who decides** (keep the route and deploy, re-measure
later, or change the route by an audited change), and the decision goes in the deploy session log; it is never a
silent refusal. Read the values, not the `A18` column, which applies run A18's stricter defaults (1.0 and 0.5, AF-315).
At A18's head (28,184,551) every deploy route passed M's rule (§6.4's table: the lowest `hmin/fl` EURC's v3 pool at 1.22,
the highest `top pos` the same pool's 0.28). For every route change after the deploy the rule is a stop, not a note
(§6.4, §6.5).

**After bundle 1: the extension mode (AF-110, R3; the Safe's `nonce()` is 1 or more).** Bundle 1 (Safe tx nonce 0)
writes the measured values on chain: each quote's price pools (`twapWindow`, `minLiquidity`), its `minCrankRaw`, the
baskets' units. From then on the checker compares the chain with the config value by value (`CheckPortal9`:
`minCrankRaw`, each pool's `twapWindow` and `minLiquidity`), so a full re-measure, which moves those values, makes
`check` refuse and cannot be undone without new Safe transactions. **Never run `measure.py --write` once `nonce()` is
1 or more.** Instead, move only `measuredAtBlock`; every value stays as M approved it and as bundle 1 wrote it:

```bash
# Machine: the deploy Mac, the clean clone at $AUDIT, repo root. Read-only RPC; no key.
cast call "$(jq -r .addresses.safe docs/portal9/deploy/portal9-deploy-config.json)" "nonce()(uint256)" --rpc-url arc  # >= 1
python3 tools/deploy-config/remeasure.py extend --rpc-url arc     # measuredAtBlock -> the head; no other byte changes;
#   refuses while nonce() is 0 (then the full re-measure above is the procedure)
git diff docs/portal9/deploy/portal9-deploy-config.json           # M reads it: exactly one line, measuredAtBlock
# M approves the new hash (values exact: no band, no --accept; refused if any pinned value moved):
python3 tools/deploy-config/remeasure.py approve --by M --extension
N=$(cast call "$(jq -r .addresses.safe docs/portal9/deploy/portal9-deploy-config.json)" "nonce()(uint256)" --rpc-url arc | cut -d' ' -f1)
python3 tools/deploy-config/preflight.py --rpc-url arc --rpc-url-2 arc2 --safe-nonce "$N"   # PASSED again
#   run A14 (AF-202): --safe-nonce N is the Safe's live nonce(); accepted above 0 only with the extension approval
#   just recorded; nonce() must equal N exactly; before run A14 this preflight refused every nonce() but 0
git add docs/portal9/deploy/portal9-deploy-config.json docs/portal9/deploy/portal9-deploy-config.approval.json
git commit -m "Portal 9 deploy: measuredAtBlock extended to <head> after bundle 1 (runbook §3.2, AF-110)"
```

The approval records `extension` (the new `measuredAtBlock`); the preflight refuses an extension approval whose values
are not exactly the previous approval's. **Run A14 (2026-10-26, AF-202): the preflight after bundle 1.** ~~The block
above ended in `preflight.py --rpc-url arc --rpc-url-2 arc2` and "PASSED again"~~: until run A14 `preflight.py` refused
any Safe whose `nonce()` was not 0 ("it has executed a transaction before bundle 1 (gate check 15)") with no extension
exemption, so the extension could never pass it (the AF-110 tests checked only that the freshness refusal went away).
Now `--safe-nonce N` (default 0; the meaning of `tools/portal9-deploy check --safe-nonce N`) names the expected
`nonce()`: above 0 it is accepted **only** when the approval beside the config is an extension approval (the
`approve --extension` just run), and the live `nonce()` must then equal N exactly (a Safe transaction executed since
refuses by name: read `nonce()` again and pass the live value). A normal approval, no approval (a rehearsal config) or
an unreadable one keeps expecting 0 and refuses the option by name; every other live check is unchanged
(`test_remeasure.py` `A14PreflightSafeNonce`; mutants `tools/mutate/py-mutants/deploytools-a14.json`). `--rpc-url-2 arc2` is the paid node (`ARC_RPC_URL_2`, its host pinned in
`rpc.paidNodeHosts`) when `arc` is the official endpoint, or the other way round: since dRPC's retirement (AF-107, M
2026-10-16) `rpc.mainnet.arc.io` is the only official endpoint. Tested offline (`test_remeasure.py`
`AF110ExtensionAfterBundle1`); the rehearsal-fork test (`AF110RehearsalFork`) runs only with `ARC_RPC_URL` set ~~and was
not run in run A5 (no Arc RPC): Andrew's round 4~~; **Corrected 2026-10-21 (run A7):** run A6 ran it with `ARC_RPC_URL` (official host): **2 / 2
passed** (`AUDIT_TEST_INDEX.md` AF-110, `[A6-fork]`).

**Where the deploy stands decides what follows** (re-measured values change no address: the salts and constructor
arguments are not measured; `prewire` and `check` re-derive the predictions and stop on any difference):
- **Before stage A:** continue from §3 step 3 (`predict`, `bundle`, `etherscan --verify`) with the new config.
- **Paused between stages** (after stage A or B, before bundle 1): run `tools/portal9-deploy prewire --rpc-url arc`
  (before stage B) or `check --rpc-url arc --safe-nonce <n>` (after it); both must pass with the new config. Then
  regenerate every bundle not yet executed (`bundle`; the canary bundles from 12.2 only while `nonce()` is 3) and
  re-anchor it (§3.1): a bundle built from the old config carries the old values.
- **Paused mid-stage** (a partial stage A or B broadcast): finish the stage first as §8 says (its re-run skips what
  exists and refuses a changed value), with the extension done before the re-run, so the gate's freshness check passes.
- **After bundle 1** (`nonce()` 1 or more, a canary launched or not): the extension mode above, never a full
  re-measure (AF-110). The batches still to execute keep their signed values (§6.3 handles a price move); the
  extension only lets the remaining forge and checker steps run again.

## 4. Predicted addresses: the one source of every address

- `tools/portal9-deploy predict` (§5.3 step 3) writes `docs/portal9/deploy/portal9-predicted-addresses.json`:
  `line.*` (17 contracts since V5, the vesting vault 4th; 16 before; stage A, plain build), `portal.address` (stage B, linked build), the constructor args, and
  the inputs it was predicted for (`chainId`, `deployer`, `safe`; `lockVault` until V5: a file that names it is now refused). Stage A
  refuses a file that disagrees with its own prediction; `_requirePredictedMatches` checks only chain, deployer, Safe and
  the absence of `lockVault`. **Stage B cannot re-derive the line** (its linked build's init code differs, R17 Q5); so
  (audit round 2 R2-T-3) **before stage B**, `tools/portal9-deploy prewire --rpc-url` recomputes the predictions (line
  and Portal) and refuses unless the file equals them, then `CheckPortal9PreWire` (plain build, read-only) requires
  every line address with code and the vault to be this build's `ArgusV6VestingVault(Safe)` (DEPLOY-16's code hash and
  sweeper). `tools/portal9-broadcast stage-b` runs it first; stage B itself also checks the vault slot (code,
  `sweeper()`, its runtime but for the metadata tail) before the irreversible `wire`.
- **Rule (spec v2.26 §0.18 item 7, R-BSK-5, normative):** every off-chain consumer (site, keeper, indexer, deploy and
  canary tooling) reads the Zap from `.line.Zap` in this file, never a hardcoded address; a manifest value is a copy of
  that field. **This runbook applies the same rule to every address:** LineControl, QuoteRegistry, FeeRouter, Portal
  and the rest are read from this file (`.line.<Name>`, `.portal.address`). Consumers keep their on-chain wiring checks
  (the Portal's `Wired` event, `isReserved`, the Zap's `poolManager` and `basketFactory`).
- **The `.anvil.json` copy is never a source for Arc** (§0.18 item 7). It does not exist for Arc yet: nothing is
  deployed. Commit the Arc file on deploy day, after stage B, and hand its hash to the site, keeper and indexer owners.
- Stage A's first block (for the event scans) comes from Foundry's broadcast record:
  `contracts-portal9/broadcast/DeployPortal9Line.s.sol/5042/run-latest.json` (`tools/portal9-eventscan/README.md`).

## 5. Verification by hand (spec v2.12 DEC-6, §8.4c)

**No verification service and no keeper module** (DEC-6). The team submits by hand on Arc's Etherscan
(arc.etherscan.io, §8.4c) at §5.3 step 11, then seeds the per-launch types from the canary at step 12.10.

1. **Generate the inputs** (§5.3 step 3, from the clean clone at `$AUDIT`):
   `tools/portal9-deploy etherscan --verify`. It writes `docs/portal9/deploy/etherscan/<Name>.standard-input.json` per
   contract and `index.json` (compiler, build, constructor args, creation-bytecode SHA-256), and recompiles every input
   with solc 0.8.26 to prove it reproduces the build. **Not committed** (v2.20 Q12; the folder is git-ignored).
2. **Per singleton** (~~17: the 16 `line.*` + the Portal~~ **Corrected 2026-10-21 (run A7):** **18: the 17 line contracts, the vesting vault
   among them since V5, plus the Portal**), on the explorer's "Verify and Publish":
   compiler type **Solidity (Standard-Json-Input)**, compiler **v0.8.26+commit.8a97fa7a**, license MIT (the sources'
   SPDX), the file `<Name>.standard-input.json`, contract name from `index.json` `contracts.<Name>.contract`
   (e.g. `src/ArgusV6Portal.sol:ArgusV6Portal`), constructor arguments `index.json` `contracts.<Name>.constructorArgs`
   without the `0x`. The Portal's input carries `ArgusV6LaunchMath`'s address in `settings.libraries` (the linked
   build, v2.14 Q-R8-10, v2.20 R17 Q5); every other contract uses the plain build.
3. **Byte-match:** each verified page must say exact match (the CBOR metadata hash is kept, DEC-6). A partial match
   means a different build: stop and compare `creationBytecodeSha256`.
4. **Per-launch seeds (step 12.10).** One canary launch's token, hook, escrow and locker, so Etherscan's similarity
   match covers every later launch (§8.4c). Generate their inputs (read-only, no key; the clean clone at `$AUDIT`, after
   stage B, so the broadcast record exists):
   ```bash
   # Machine: the deploy Mac, the clean clone at $AUDIT, repo root. No key. Read-only RPC.
   git diff --quiet "$AUDIT" -- ':/contracts-portal9/foundry.toml'
   # PORTAL9_SAFE_NONCE: the Safe's nonce() at this step, the manifest's claims.nonceAfter (12 with seven canaries since run A17;
   #   13 with eight in run A12; read from the manifest, never a constant; the gate refuses any other, IA-F3b)
   TOKENS=$(cd contracts-portal9 && PORTAL9_SAFE_NONCE=$(jq -r .claims.nonceAfter ../docs/portal9/deploy/portal9-canary-manifest.json) \
     CANARY_CREATOR=$(jq -r .addresses.safe ../docs/portal9/deploy/portal9-deploy-config.json) forge script script/CanaryPortal9.s.sol:CanaryPortal9Status --rpc-url arc | awk '/PORTAL9_CANARY_TOKEN/{print $3}')
   python3 tools/portal9-deploy etherscan-launch --rpc-url arc --token $TOKENS --verify
   ```
   It writes `docs/portal9/deploy/etherscan/launches/<token>/` (git-ignored, like the singletons): per part
   `<Token|Hook|Escrow|Locker>.standard-input.json` and `index.json` with `contract`, `constructorArgs` (no `0x`, ready
   to paste), `constructorArgsDecoded`, `address` and the proofs. How it reads the launch: the `Launched` event (scanned
   from the stage B broadcast record's first block in 1,000-block windows; `--from-block N` overrides), the Portal's
   `launches(token)` record, the Portal's immutables, and every part's own getters, all at one pinned block; it **refuses**
   on any disagreement, on zero or two `Launched` logs, or if a factory is not this Portal's. Every part comes from the
   plain build (its factory is a stage A contract). Per part it requires two proofs: `keccak(creation ++ args)` equals
   the factory's own on-chain `tokenInitCodeHash` / `hookInitCodeHash` / `escrowInitCodeHash` / `lockerInitCodeHash`
   (so the args are the ones the factory deployed with), and the runtime equals `eth_getCode` with only the compiler's
   immutable slots masked. `--verify` repeats both on solc 0.8.26's recompilation of the emitted file, and requires the
   recompiled creation code to equal the build's: `recompiledEqual: true`. Any `false` exits 1. **Proven on the
   rehearsal's 7 canary launches (2026-10-06 (g), local fork): 28/28 parts `recompiledEqual: true`** (§9); **Corrected 2026-10-21 (run A7):** and on
   the final line's **nine** canary launches, **36 / 36 parts** (§9 (A6)); **run A12: eight canaries, 32 parts** (§9 (A12)); **run A17: seven canaries, 28 parts** (§9 (A17)).
   On the explorer, per part: the same form as item 2, the file `<Part>.standard-input.json`, the contract name and the
   constructor arguments from `index.json`. Seed **one** launch (the USDC canary); check that a second launch's pages
   show the similar-match.
5. ~~Sourcify too (§10 step 5 "Sourcify and Etherscan"): the same standard-JSON inputs.~~ **Corrected 2026-10-21 (run A7):** **No Sourcify:**
   AF-75 (M's I11 ruling, as `R2 J1` restates it) dropped it from spec §10 step 5; the Etherscan team takes over
   verification after a one-time handover (register DR-OPS-13).
6. Watch coverage after launch (§12 metric; Portal 8: 27% of per-launch contracts verified nowhere).

## 6. Canary and the final unpause (as rehearsed, §9)

- **While paused, always.** Every canary launch is one Safe transaction `approve(Portal, maxSeedQuote)` → `unpause` →
  `launch` (the Safe is creator and payout wallet) → `pause` → `approve(Portal, 0)`; a basket's first approves and
  mints (8 calls) (spec §10 step 6, v2.22 R17c). **v2.30:** the EURC canary's batch approves `maxSeedQuote + openingBuyQuote`, and its `launch` makes the opening buy with the partial dev lock (spec §10 step 6). Before and after each, `launchesPaused()` reads `true`, and an
  `eth_call` of `Portal.launch` from any other address reverts `LaunchesPaused` (the rehearsal checks both).
- `maxSeedQuote` = seed at generation + 5% (`CANARY_SEED_TOLERANCE_BPS`). If the price moves more than that before
  execution, the whole Safe transaction reverts and nothing changes (no nonce used): regenerate (step 12.2) and re-sign **only if `nonce()` is still 3 (so no canary has launched)**. After a canary has
  launched, 12.2 refuses: follow §6.3 (re-execute, or rebuild that one batch at the current price; the rebuild is
  confirmed by M, 2026-10-07 (p), as a tool-first exception: no go from M needed first), which also says when to stop and tell M.
- Then trades (12.5; AF-18: the USDC-moving buys from `canary-trade-usdc`), convergence (12.6), keeper cranks (12.7,
  the keeper's driver, AF-10), the Safe's claims (12.8), CTO / recovery dry-runs
  (12.9), seeds (12.10).
- **Final unpause (12.11), in this order, nothing between:**
  1. `git diff --quiet "$AUDIT" -- ':/contracts-portal9/foundry.toml'`, then `tools/portal9-deploy check --rpc-url arc
     --safe-nonce 12` (**run A12:** the manifest's `claims.nonceAfter`, `jq .claims.nonceAfter
     docs/portal9/deploy/portal9-canary-manifest.json`; ~~14~~ ~~13~~; 12 with seven canaries since run A17) prints `Safe creation verified` and `Portal9 check passed` twice.
  2. `TO=$(cast block-number --rpc-url arc)`, then the event scan `--stage final` against `--rpc-url arc` and
     `--rpc-url arc2` (AF-13: `ARC_RPC_URL`, `ARC_RPC_URL_2`) with the same `--from-block` / `--to-block`; both `Portal9 eventscan CLEAN` (exactly one
     `Launched` per admitted quote and standard basket, the Safe the creator; **v2.30:** exactly one vesting-vault `Locked` deposited by the Portal, the EURC canary's: beneficiary the Safe, the canary's interval and count, `firstUnlock` = its block's timestamp + 1 day (R2-T-9), amount = floor(`OpeningBuy.tokensOut` × 5,000 / 10,000) of the same transaction), equal `logs.total`. **Audit round 2 R2-T-1:** a `Locked` from any other depositor is printed as `third-party lock (activity, not compared)` and listed under `thirdPartyLocks` in the report; it is never a difference (anyone may lock any token for anyone). Look at each one, note it in the deploy session log, and do not treat it as a failure. The scan refuses an endpoint whose head is below `--to-block` and re-reads an empty chunk (R2-T-9). Commit both reports.
  3. **No Safe transaction between the scan and the unpause.** The Safe executes `LineControl.unpause()` at nonce ~~14~~
     ~~13~~ **12** (the manifest's `unpause.safeTxNonce`; run A17).
  4. `cast call <lc> "launchesPaused()(bool)"` prints `false`; `nonce()` is ~~15~~ ~~14~~ **13** (`unpause.nonceAfter`).
- A failing checker or a scan difference means **no unpause**.
- **Step 12.11a, right after the unpause: `0x7F83` into LineControl's DEX factories (run A20; M's decision 2026-10-28,
  register DR-C-112; AF-326).** One Safe transaction, by hand in the Safe UI, at Safe tx nonce **13** (the manifest's
  `unpause.nonceAfter`; since run A21 its `dexFactory.safeTxNonce`); nothing else between 12.11 and it. `nonce()` is
  **14** after it; ~~and stays 14 through 12.12 and 12.13~~ then 12.11b (run A21) at 14, so 12.12 and 12.13 run at
  **15**. **What it does:** `LineControl.addDexFactory(factory, kind)` (`contracts-portal9/src/ArgusV6LineControl.sol:78-83`;
  `onlySafe`, `src/base/ArgusV6SafeOwned.sol:21-24`) stores `(approved: true, kind)` and emits
  `DexFactoryAdded(address indexed factory, VenueKind kind)` (`src/interfaces/IArgusV6LineControl.sol:35-36`); it
  reverts `ZeroAddress` on the zero address and `DexFactoryAlreadyAdded` on a listed factory. **There is no removal**
  (R-LC-3, add-only); the Safe can correct a listed factory's kind **once** (`correctDexFactoryKind`, `:86-96`). Its one
  reader is `Token.markPool` (R-TOK-5), so the listing lets anyone exclude a launch token's pools on `0x7F83` from
  dividends. **12.11a checklist (every signer, before signing; record each in the deploy session log):**
  1. **Target:** the Safe UI's "To" equals `jq -r .line.LineControl docs/portal9/deploy/portal9-predicted-addresses.json`,
     the LineControl 12.11's `check` verified; value **0**; operation **CALL** (not DELEGATECALL).
  2. **Selector:** the data starts `0x21a8c1cc` = `addDexFactory(address,uint8)` (`cast sig "addDexFactory(address,uint8)"`).
  3. **Both arguments, decoded in the Safe UI against this runbook:** `factory` =
     `0x7F83235643181E440433400a027618Cd50879751`, `kind` = **`2`** (`CL_TICKSPACING`: `V2` 0, `V3_FEE` 1,
     `CL_TICKSPACING` 2, `ALGEBRA` 3, `src/types/ArgusV6Types.sol:44-49`; never 1, which would make every `markPool`
     through it revert). The whole data is exactly
     `0x21a8c1cc0000000000000000000000007f83235643181e440433400a027618cd508797510000000000000000000000000000000000000000000000000000000000000002`
     (`cast calldata "addDexFactory(address,uint8)" 0x7F83235643181E440433400a027618Cd50879751 2`).
  4. **The factory's code hash** against `KNOWN_VENUES`' pin (`tools/deploy-config/arc_constants.py`, key `AERO_CL`,
     `factoryCodeHash`): `cast codehash 0x7F83235643181E440433400a027618Cd50879751 --rpc-url arc` prints
     `0xa1e59904fa067e5c6dd0fb484a46a61a49eb583dac80777bb51c9544d551af77`; or §6.7 step 1's
     `python3 tools/deploy-config/venues.py evidence --factory 0x7F83235643181E440433400a027618Cd50879751 --rpc-url arc`
     prints `evidence: MATCHES every pin`. **Stop** on a difference: M decides.
  5. **It is Aero's:** `clFactory` in dromos-labs/metadex-slipstream-public `deployment-addresses/cl-arc.json` (commit
     `cf1ae46f81`; run A18), and §6.7 step 1's reads (`isTargetFactoryApproved` true in Aero's FactoryRegistry
     `0xCe44907DC45D3BFa3f5f6035B0e6E8B22D780A42`; `owner()` Aero's 3-of-7 Safe `0x42255e3C2d0b71a0b006243148fdF1a71d054cE0`).
  6. **State before:** `launchesPaused()` `false` (12.11 executed); the Safe's `nonce()` ~~13 (`unpause.nonceAfter`)~~
     **the manifest's `unpause.nonceAfter`** (`jq .unpause.nonceAfter docs/portal9/deploy/portal9-canary-manifest.json`,
     equal to `dexFactory.safeTxNonce`; 13 with seven canaries; Andrew's round 7, R2);
     `cast call <lc> "dexFactories(address)(bool,uint8)" 0x7F83235643181E440433400a027618Cd50879751 --rpc-url arc`
     prints `false` and `0` (not yet listed; bundle 1 lists only `line.dexFactories`' three).
  7. **The SafeTx hash, out of band (run A21; Andrew's round 7, R2).** Before anyone signs, M runs the read-only
     `tools/portal9-deploy safe-tx-hash --step 12.11a --rpc-url arc`, which builds the call from the canary manifest
     (`dexFactory`: the factory, the kind, the nonce) and the predicted LineControl, computes the SafeTx hash from the
     Safe's live `domainSeparator()` and checks it equals the Safe's own `getTransactionHash(...)` (`eth_call`), and prints
     `PORTAL9_SAFE_TX_HASH 12.11a 0x…`. M sends that hash to every signer **out of band** (as the anchor sheet, §3.1);
     **a signer signs only if the hardware wallet shows exactly that hash.** Test vector: on the rehearsal Safe
     `0xa9bf19e95cd5a03ab4e7d8aa0b7f4f7e357395c5` at nonce 13 (LineControl `0xcB04593C61CA23660CE7ee770F1211f1Ee9EDC8C`)
     the hash is `0x94d557bee896155c8037f948860b1203db23faf9945fa023353cd86f2857694f` (Andrew's, reproduced by the tool
     and by the rehearsal Safe's own `getTransactionHash`, §9 (A21); `test_portal9_deploy.R2SafeTxHash`). **12.11a stays
     by hand** in the Safe UI (Andrew: a verified batch kind can follow in a later audited run; register DR-C-112).
  **After:** the row's check (`true`, `2`; one `DexFactoryAdded`). Record the date, the nonce and the transaction hash
  here and in the deploy session log. **The event scan from here on reports `0x7F83` as `EXTRA dexFactories`** (it
  compares with the deploy-time `line.dexFactories`; AF-333): ~~expected, not a fault~~ with `--stage final`, as AF-295's venue drift; 12.11's
  scans ran before it.
  **Run A21 (T6; Andrew's round 7): the post-unpause stage.** From 12.11 on, the scan and the checker have a stage for
  the line as it is after the unpause, so neither fails nor reports 12.11a as drift: `tools/portal9-eventscan/eventscan.py
  ... --stage post-unpause --after 12.11a` (and `--after 12.11b` after 12.11b) expects `launchesPaused` false, exactly
  one `DexFactoryAdded(0x7F83…, 2)` and, after 12.11b, exactly one `PriceVenueSet(0x7F83…, false, 0, true,
  AERO_LITE_TWAP)`, both read from the canary manifest's `dexFactory` / `priceVenue`; launches (and their dev locks) by
  anyone but the Safe, and trades, are listed, never differences. `tools/portal9-deploy check --rpc-url arc --safe-nonce
  <the step's nonceAfter> --stage post-unpause --after 12.11a|12.11b` checks the same on the views (the factory listed
  with its kind, the venue approved with its kind, and not before their steps). AF-333 is closed by this stage.
  **Why the minutes before it do not matter (run A20's reads; AF-331).** `markPool(a)`
  (`src/ArgusV6Token.sol:262-297`) is permissionless and idempotent and has no time bound: it reads the factory's listing
  at the call (`dexFactories(factory)`, `:276-277`) and confirms the pool by the factory's own `getPool(t0, t1, int24
  tickSpacing)` (`:288-289`), so **a launch token's pool created on `0x7F83` before this transaction can be marked once
  it executes.** Such a pool can exist from the first canary launch (12.3), not only from the unpause. Until it is marked
  it is an eligible holder (V-A-05): it accrues dividends; at the mark they move to `poolForfeitRaw` (`:304-315`) and
  reach the router through `Escrow.pushTreasury`. One leak: anyone may call `Escrow.claimDividendsFor(pool)`
  (`src/ArgusV6Escrow.sol:477-480`, "pays the holder, never the caller") before the mark, which pays the pool's accrued
  dividends into the pool itself, ~~where a CL pool cannot return them (AF-334; true of every unmarked pool on any factory)~~
  **(round 8, T3) where a v3 or CL pool strands them; a Uniswap v2 pair does not lose them, but anyone can take them
  with the pair's `skim`** (AF-334; true of every unmarked pool on any factory).
  **The keeper, after it** (keeper `ec677d77`, read only; the keeper's own change, Potato's input): ~~the keeper marks pools
  only on the factories in its `p9.yaml` `params.dexFactories` (`keeper/src/modules/p9/factories.ts`; omitted, the
  watcher is off), and only once~~ **(round 8, T3; AF-354, `keeper/src/modules/p9/planner.ts:235`, `:256-271`) the keeper
  marks a pool with or without `params.dexFactories`: once a holder's pending reaches the dividend floor it would be paid,
  and for a holder with code the keeper first simulates `token.markPool(holder)` and plans the mark instead of the payment
  when it succeeds (it succeeds only for a factory `LineControl.dexFactories` lists). `params.dexFactories` only adds
  earlier marking: its watcher (`keeper/src/modules/p9/factories.ts`) finds the factory's pools and marks them before they
  accrue the floor, which closes the `claimDividendsFor` window above sooner. The watcher marks a factory's pools only once `LineControl.dexFactories` lists the factory with the configured kind (`:80-85`: a
  configured factory not yet listed is reported "configured factory is not approved for cl" at every scan and scanned no
  further). So add, **after** this transaction executes:
  `{ address: "0x7F83235643181E440433400a027618Cd50879751", kind: cl, fromBlock: "27050844" }` (the factory's creation
  block, so pools made before the listing are found, ~~`:107`~~), beside the deploy-time three
  (`line.dexFactories`: `0xf0db…3918` `v3`, `0xb89D…1d03` `cl`, `0x89e5…9eba` `v2`, each from its own creation block),
  applied as the keeper's HANDOFF says for a `p9.yaml` change. The keeper then plans `markPool` for each found pool of a
  Portal 9 launch not yet excluded (~~`keeper/src/modules/p9/planner.ts:410-428`~~), when its module sends.
  **Run A21 (R7): checked against keeper run B16's scan (keeper `0f5ee432`, read with `git -C`; HANDOFF "Run B16"
  item 2(c), `keeper/src/modules/p9/factories.ts:75-115`, `config/modules/p9.yaml.example:19-22`).** `fromBlock` stays
  each factory's **creation** block (unchanged above: `27050844` for `0x7F83`). The scan is no longer one scan per
  (factory, launch) from `fromBlock`: it keeps **one forward cursor per factory** (`p9_anchors` `factory:<factory>`)
  from max(`fromBlock`, the Portal 9 deployment block), records every `PoolCreated` of the factory with both tokens, and
  gives each factory created before the deployment **one one-time backfill** from its creation block up to the
  deployment (`factory-backfill:<factory>`), read only once every forward cursor is at the head (a launch token's
  address is predictable before the deploy, so a pool can predate it). A configured factory that `LineControl` does not
  list with the configured kind is still reported "configured factory is not approved for cl" and not scanned
  (`factories.ts:167-172`). On the official host the scan keeps the serial rules (2,000-block windows, one address, 1 s).
  Since B16 (item 2) the planner also gates `claimDividendsFor(holder)` on a holder with code by an `eth_call` of
  `token.markPool(holder)` and plans the mark instead (`planner.ts:240-280`; AF-334's mitigation).
- **Step 12.11b, right after 12.11a: `0x7F83` approved as a price venue (run A21; M's decision 2026-10-30, register
  DR-C-113).** One Safe transaction, one call, at Safe tx nonce **14** (the manifest's `priceVenue.safeTxNonce`, which is
  `dexFactory.nonceAfter`); nothing else between 12.11a and it. `nonce()` is **15** after it, and stays 15 through
  12.12 and 12.13. **What it does:** `QuoteRegistry.setPriceVenue(0x7F83235643181E440433400a027618Cd50879751,
  bytes32("AERO_LITE_TWAP"), true)` (`contracts-portal9/src/ArgusV6QuoteRegistry.sol:301-307`, `onlySafe`): the
  registry accepts pools on `0x7F83` in a later `setPricePools`, read by the deployed `ArgusV6AeroLiteTwapReader` (the
  kind's reader, bundle 1's `setPriceReader`); it emits `PriceVenueSet(factory, oldApproved, oldKind, newApproved,
  newKind)` = `(0x7F83…, false, 0, true, AERO_LITE_TWAP)`. **It approves the venue only: no route changes on deploy
  day.** EURC, cirBTC, WETH and GBPA stay on §6.5's gated sequence ("After §6.7") and M's concentration rule (§6.4), each
  its own batch on its own day. The procedure is §6.7's, on deploy day:
  1. **The evidence (§6.7 step 1), recorded in the deploy session log before the batch:** `venues.py evidence --factory
     0x7F83235643181E440433400a027618Cd50879751 --rpc-url arc` prints `evidence: MATCHES every pin`, and Aero's own
     listing (`isTargetFactoryApproved` true in `0xCe44…2A42`, `owner()` `0x4225…4cE0`) as 12.11a's checklist points 4 and 5.
  2. **The batch:** `python3 tools/deploy-config/venues.py bundle --factory 0x7F83235643181E440433400a027618Cd50879751
     --out docs/portal9/deploy/portal9-safe-bundle-price-venue-AERO_CL.json` (the manifest's `priceVenue.file`), then
     `verify_batch.py anchors --bundle <it> --nonce "$(jq .priceVenue.safeTxNonce docs/portal9/deploy/portal9-canary-manifest.json)"
     --out "$TMPDIR/venue-anchors.json"` and each signer's `verify` at that nonce (§3.1; `verify` refuses any other nonce
     for this file, run A21). It can be built and anchored any time before (it is offline), and is signed only after
     12.11a has executed.
  3. **12.11b checklist (every signer, before signing; record each):** (1) `verify_batch.py verify` PASSED at the
     manifest's `priceVenue.safeTxNonce`; (2) the Safe UI's decoded call is `setPriceVenue` to `.line.QuoteRegistry`,
     value 0, CALL, with `factory` `0x7F83235643181E440433400a027618Cd50879751`, `kind_`
     `0x4145524f5f4c4954455f54574150000000000000000000000000000000000000`, `approved_` `true`; (3) the state before:
     `launchesPaused()` `false`, `dexFactories(0x7F83…)` `(true, 2)` (12.11a executed), `nonce()` = the manifest's
     `priceVenue.safeTxNonce`, `priceVenues(0x7F83…)` `(false, 0x00…)`; (4) **the SafeTx hash** (run A21, R2; as 12.11a's
     point 7): `tools/portal9-deploy safe-tx-hash --step 12.11b --rpc-url arc` computes it from the Safe's live domain and
     the Safe's own `getTransactionHash`, M sends it to every signer out of band, and a signer signs only if the hardware
     wallet shows exactly that hash (it equals the anchor sheet's).
  4. **After:** §3's row check (`priceVenues` `(true, AERO_LITE_TWAP)`, one `PriceVenueSet`), and §6.7 step 4's
     `venues.py post-check` (an `eth_call` from the Safe of `setPricePools(EURC, [0x6f57… on the venue], 0)` passes; no
     route changes). The event scan's post-unpause stage (`--stage post-unpause --after 12.11b`, run A21) expects exactly
     one `DexFactoryAdded(0x7F83…, 2)` and exactly one `PriceVenueSet(0x7F83…, false, 0, true, AERO_LITE_TWAP)`.
  5. **The keeper (no change, no restart):** within one `routeCheckBlocks` (about 5 min) of 12.11b the keeper's
     `p9:deeper-pool-unapproved` alerts for EURC's and cirBTC's `0x7F83` pools
     (`p9:deeper-pool-unapproved:EURC:0x6f57b4c22155cef09f17184c954f227ff0493742`,
     `p9:deeper-pool-unapproved:cirBTC:0x86a68d86465bcf19779454e1b4d31368740503c7`) **resolve on the next route check**;
     they become `p9:deeper-pool` / `p9:route-thin` candidates, opening §6.5 at the normal pace (M's concentration rule
     gates each route change), and EURC's TWAP guard may switch (`p9:twap-guard-venue:EURC`, AF-264). Record each.

### 6.1 Trader sell-back (12.12): by hand in v1

**Ruling (M, 2026-10-06):** in v1 the canary trader's sell-back (v2.23, R17d Q4: sell the canary tokens, return every
remaining balance to the treasury) is done **by hand**; no script. After 12.11. The trader signs with its own wallet;
an agent never does. Record every transaction hash in the deploy session log. Two ways; the result must be the same.

**A. The site's trade panel** (the trader's wallet connected). Per canary launch (~~7~~ 8 since run A12, the manifest's `canaries[]`; tokens from `CanaryPortal9Status`,
§5 item 4): open the launch's trade panel, Sell, the whole balance, receive the launch's quote (a basket launch can
also sell through the Zap to USDC or to the constituents). Read the preview and its minimum received before signing;
sign the Permit2 approval, then the swap. The site's preview is the router's exact fill at the quote block (site e2e
E2E-ROUTER and E2E-ZAP, 2026-10-06 (g): received = preview, fee = preview fee). **Check after each:** the receipt's
status is 1; the trader's balance of that canary token is 0; the quote received is at least the minimum.

**B. `cast` with Universal Router calldata.** Exactly what was proven on the local fork (§9 (g)). Per canary token:

```bash
# Machine: the canary trader's Mac, the clean clone at $AUDIT, repo root. W = the trader's own wallet flag
# (e.g. W=(--ledger --from <canaryTrader>)); no key is ever pasted. TOKEN = one canary token.
CFG=docs/portal9/deploy/portal9-deploy-config.json; P=docs/portal9/deploy/portal9-predicted-addresses.json
PORTAL=$(jq -r .portal.address "$P"); UR=$(jq -r .addresses.universalRouter "$CFG")
TRADER=$(jq -r .addresses.canaryTrader "$CFG"); PERMIT2=0x000000000022D473030F116dDEE9F6B43aC78BA3
# 1. The pool key, from the Portal's record (hook, quote, tokenIsToken0); fee = the dynamic-fee flag, spacing 200
read -r HOOK QUOTE T0 < <(cast call "$PORTAL" \
  "launches(address)(address,address,address,address,bytes32,uint256,int24,int24,bool)" "$TOKEN" --rpc-url arc |
  awk 'NR==1{h=$1} NR==4{q=$1} NR==9{t=$1} END{print h, q, t}')
if [[ $T0 == true ]]; then KEY="($TOKEN,$QUOTE,8388608,200,$HOOK)"; Z=true; else KEY="($QUOTE,$TOKEN,8388608,200,$HOOK)"; Z=false; fi
AMT=$(cast call "$TOKEN" "balanceOf(address)(uint256)" "$TRADER" --rpc-url arc | cut -d' ' -f1)
DEADLINE=$(( $(cast block --rpc-url arc -f timestamp) + 1800 ))
sellcall() { # $1 = the minimum quote out. V4_SWAP: SWAP_EXACT_IN_SINGLE, SETTLE_ALL (token), TAKE_ALL (quote)
  local swap settle take inner
  swap=$(cast abi-encode "f(((address,address,uint24,int24,address),bool,uint128,uint128,uint256,bytes))" "($KEY,$Z,$AMT,$1,0,0x)")
  settle=$(cast abi-encode "f(address,uint256)" "$TOKEN" "$AMT")
  take=$(cast abi-encode "f(address,uint256)" "$QUOTE" "$1")
  inner=$(cast abi-encode "f(bytes,bytes[])" 0x060c0f "[$swap,$settle,$take]")
  cast calldata "execute(bytes,bytes[],uint256)" 0x10 "[$inner]" "$DEADLINE"
}
# 2. Approvals: the token to Permit2, Permit2 to the Universal Router (until DEADLINE)
cast send "$TOKEN" "approve(address,uint256)" "$PERMIT2" "$AMT" "${W[@]}" --rpc-url arc
cast send "$PERMIT2" "approve(address,address,uint160,uint48)" "$TOKEN" "$UR" "$AMT" "$DEADLINE" "${W[@]}" --rpc-url arc
cast call "$PERMIT2" "allowance(address,address,address)(uint160,uint48,uint48)" "$TRADER" "$TOKEN" "$UR" --rpc-url arc
# 3. The exact fill: simulate with an impossible minimum. The router reverts V4TooLittleReceived(min, received)
#    (0x8b063d73, raw on a Portal 9 pool: E2E-REVERT); the second word is the fill at this block.
SIM=$(cast call "$UR" "$(sellcall 340282366920938463463374607431768211455)" --from "$TRADER" --rpc-url arc 2>&1 || true)
HEX=$(grep -o '0x8b063d73[0-9a-fA-F]\{128\}' <<<"$SIM" | head -1)
if [[ -z "$HEX" ]]; then echo "STOP (no V4TooLittleReceived; do not sell): $SIM"; else
OUT=$(cast abi-decode "f()(uint256,uint256)" "0x${HEX:10}" | sed -n 2p | cut -d' ' -f1); MIN=$(python3 -c "print($OUT * 99 // 100)")
echo "fill $OUT, minimum $MIN"
# 4. Sell with a 1% bound (only with a positive fill: a pasted block never reaches cast send otherwise)
if [[ "$OUT" =~ ^[0-9]+$ ]] && (( MIN > 0 )); then cast send "$UR" "$(sellcall "$MIN")" "${W[@]}" --rpc-url arc
else echo "STOP: fill $OUT is not a positive number"; fi; fi
```

**Check after each step:** (2) both receipts status 1, and the Permit2 allowance prints `AMT` and `DEADLINE`;
(3) `fill` is a positive number (any other revert is a **stop**: read it, do not raise the bound); (4) the receipt's
status is 1, `balanceOf(TRADER)` of the token is **0**, and the trader's quote balance rose by at least `MIN`.
A failed sell (price moved more than 1%) reverts and costs only gas: repeat from 3.

**Then return every balance to the treasury.** **Ruling (M, 2026-10-06):** the sell-back balances go to **the wallet
that funded step 12.1** (`TREASURY` below; record its address in the deploy session log). One transfer per token, each
followed by a balance check:

```bash
# Machine: the canary trader's Mac, same shell (bash or zsh). TREASURY = the wallet that funded step 12.1 (M's ruling,
# above); FUND_TXS = EVERY 12.1 funding transaction hash, space-separated, from the session log. The funders are read
# from those transactions' token Transfer logs into the Safe (a Safe or contract treasury is its own `from` there, not
# the owner who executed it). The loop stops unless there is exactly one funder and it is TREASURY.
SAFE=$(jq -r .addresses.safe docs/portal9/deploy/portal9-deploy-config.json | tr A-F a-f)
FUNDERS=$(for H in $(echo "$FUND_TXS"); do cast receipt "$H" --json --rpc-url arc; done | jq -r --arg s "$SAFE" '
  .logs[] | select(.topics[0] == "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef"
                   and (.topics[2][26:] | ascii_downcase) == ($s[2:])) | "0x" + (.topics[1][26:] | ascii_downcase)' | sort -u)
echo "TREASURY=$TREASURY; funder(s) of the 12.1 transactions into the Safe: ${FUNDERS:-none}"
FUND=docs/portal9/deploy/portal9-safe-bundle-canary-fund.json; BF=$(jq -r .line.BasketFactory "$P")
N=$(cast call "$BF" "basketCount()(uint256)" --rpc-url arc | cut -d' ' -f1)
BASKETS=$(for ((i = 0; i < N; i++)); do cast call "$BF" "basketAt(uint256)(address)" $i --rpc-url arc; done)
USDC=0x3600000000000000000000000000000000000000; GAS_RESERVE=${GAS_RESERVE:-5000000}  # 5 USDC kept for gas (6 dp)
for T in $(jq -r '.transactions[].to' "$FUND"; echo "$BASKETS"); do
  [[ "$TREASURY" =~ ^0x[0-9a-fA-F]{40}$ && "$FUNDERS" == "$(tr A-F a-f <<<"$TREASURY")" ]] ||
    { echo "STOP: TREASURY is not the single 12.1 funder (see the funder line above)"; break; }
  # Tooling D1 DEPLOY-5..8: the canary is never funded from the Portal 8 treasury Safe
  [[ "$(tr A-F a-f <<<"$TREASURY")" != "0x1d79df4e2e8bf1847e9a07bbaa9aed67ea09767f" ]] ||
    { echo "STOP: the canary was funded from the Portal 8 treasury Safe 0x1D79 (Tooling D1 DEPLOY-5..8)"; break; }
  B=$(cast call "$T" "balanceOf(address)(uint256)" "$TRADER" --rpc-url arc | cut -d' ' -f1)
  # Arc: native gas and 0x3600 are ONE balance, so the full USDC balance cannot also pay this transfer's gas.
  [[ "$(tr A-F a-f <<<"$T")" == "$USDC" ]] && B=$(( B > GAS_RESERVE ? B - GAS_RESERVE : 0 ))
  [[ "$B" == 0 ]] && continue
  cast send "$T" "transfer(address,uint256)" "$TREASURY" "$B" "${W[@]}" --rpc-url arc
  LEFT=$(cast call "$T" "balanceOf(address)(uint256)" "$TRADER" --rpc-url arc | cut -d' ' -f1)
  if [[ "$(tr A-F a-f <<<"$T")" == "$USDC" ]]; then echo "USDC left for gas: $LEFT"; elif [[ "$LEFT" != 0 ]]; then echo "STOP: $T left $LEFT"; break; fi
done
```

The canary-fund batch names the ~~7~~ ~~6~~ **5** quotes the trader was funded in (USDC, EURC, cirBTC, XAUM, ARGUS; Tooling D1 I2; **run A12: no WETH; run A17: no GBPA**); the baskets are
the two basket quotes the basket launches sell into. Basket tokens may be returned as they are, or redeemed by the
treasury later. The trader's native USDC kept for gas (`GAS_RESERVE`) is not part of this step: on Arc the USDC ERC-20 and the gas balance are one balance, so the loop leaves the reserve and prints it (PH-L7; the (g) fork run could not see this, its USDC was `ArcUsdcAnvilStandIn` with gas in anvil ETH). Return the reserve last, by hand, to the same `TREASURY`, leaving only that transfer's gas. **If 12.1 was funded from
more than one wallet** (e.g. ARGUS from the dev wallet), the ruling names "the wallet" in the singular: stop and ask M
which wallet receives each token before sending anything (the loop already stops: more than one funder). A funding
transfer that reaches the Safe through a router or disperse contract, or as native value with no Transfer log, also
reads as the wrong funder and stops; resolve it by hand.

**The Safe's canary dev-lock tokens (v2.30; ruling M, 2026-10-12, final).** The EURC canary's opening buy leaves the Safe
holding half of its output liquid, and the vesting vault holding the other half for the Safe in 7 daily tranches, the
first one day after the canary launch (`DevLock(5,000, 1 day, 1 day, 7)`; spec §10 step 6). **Ruling: the Safe HOLDS
these tokens**: the liquid half, and every tranche as it is released to it. Anyone may release a vested tranche
(`release(id)` on the vault, the id from 12.6's `PORTAL9_CANARY_DEVLOCK` line); it always pays the Safe. There is **no
sell-back for them and no step in this runbook**: they are not part of 12.12, and what the treasury does with them later
is outside the runbook. The canary trader's sell-back above is unchanged. (This replaces M's earlier ruling of the same
day, that they follow the sell-back rule, and closes the gap it left: no Safe-batch builder, anchor rows, per-tranche
step or proceeds destination is needed. Spec v2.30 §0.22 N1, C3; register DR-OPS-34.)

### 6.2 Post-deploy live acceptance (by hand; step 12.13)

A checklist of the by-hand checks on the live line that no script runs. Record each result (and every transaction
hash) in the deploy session log. The Safe's `nonce()` here is ~~**14** (after 12.11a; run A20)~~ **15** (after 12.11b;
run A21; the manifest's `priceVenue.nonceAfter`); neither check sends a Safe transaction.

| # | Check | Who | Pass |
|---|---|---|---|
| 1 | **Drive the trade panel's sell path once by hand** on the live site. **Preferred, inside 12.12:** the trader sells at least one canary token through the panel (§6.1 A); that sell is this check, recorded as such. **If 12.12 used only way B** (the trader then holds no canary token): with a team wallet Potato controls (never the Safe, the deploy key or the treasury), buy about $5 of one canary token in the panel, then sell the whole balance in the panel, reading the preview and its minimum received and signing the Permit2 approval and the swap; return what is left to the 12.1 funder (§6.1's ruling) | Potato, or the trader when the 12.12 sell counts | receipt status 1; the received amount is at least the preview's minimum; that wallet's balance of the token is 0 |
| 2 | **C9, the live Uniswap v4 protocol fee (M, 2026-10-12: disclose and monitor; DR-OPS-36).** The site and the launch docs show `docs/portal9/DISCLOSURES.md` D-1; the keeper's alert on `ProtocolFeeUpdated` from Arc's PoolManager covers every canary pool (Portal 9) and Portal 8's pools; read each canary pool's `protocolFee` (`getSlot0`) and record it | Potato (site, docs); the keeper's operator (alert) | the text is live; the alert names the canary pools; each canary pool's `protocolFee` recorded (0 or not) |

**Ruling (M, 2026-10-06):** the site e2e tests (E2E-ROUTER, E2E-ZAP; §6.1 A) are accepted as the evidence for the
panel sell path before deploy; item 1 is the one live confirmation of it. It is not a gate for the unpause (12.11 is
already done).
Row 2 (C9) is not a gate either: M's ruling is to disclose and monitor; no ruling makes it an unpause condition.

**Round 8 (T9): the sign-off record, which every add-on step requires (§6.8).** When both rows have passed, the person who
ran them records it (read-only; it refuses unless 12.11b has executed: `nonce()` at least the manifest's
`priceVenue.nonceAfter`, launches unpaused, and `QuoteRegistry.priceVenues(0x7F83235643181E440433400a027618Cd50879751)`
= (true, `AERO_LITE_TWAP`) on chain):

```bash
python3 tools/deploy-config/acceptance.py record --by "<who ran 6.2>" --evidence "<the session log entry; row 1's tx>" --rpc-url arc
python3 tools/deploy-config/acceptance.py check --rpc-url arc     # prints `12.13 sign-off: holds (record and chain)`
```

It writes `docs/portal9/deploy/portal9-acceptance-12.13.json` beside the canary manifest, bound to the manifest's chain,
Safe and sha256, the live `nonce()` and block, the venue, the name and the date. Commit it with the session log entry.
Without it, `verify_batch.py` refuses every add-on batch and `tools/portal9-broadcast addon-deploy` refuses to simulate.

### 6.3 A canary batch reverts after a canary has launched (`nonce()` ~~4–10~~ 4–9 since run A17; M, 2026-10-07; rewritten for AF-12, 2026-10-16; the drained-quote path added by run A12, 2026-10-25)

M's ruling (2026-10-07, (n); spec v2.27 §0.19 answer 3): this case gets a written procedure. Before it, the only
action was "stop and tell M". It applies when one of the ~~nine~~ ~~eight~~ **seven** 12.3 canary Safe transactions (Safe tx nonces
~~3–11~~ ~~3–10~~ **3–9** since run A17; **the manifest's `canaries[].safeTxNonce`**) reverts **after at least one earlier canary
executed**. If the **first** canary (Safe tx nonce 3) reverts, `nonce()` is still 3: regenerate with 12.2 and re-sign
(§6, §8); this section does not apply.

**Run A12 (M, 2026-10-25): the two canary-set paths, both recorded in the canary manifest** (`portal9-canary-manifest.json`,
`tools/portal9-deploy canary-manifest` prints it; `PORTAL9_CANARY_MANIFEST` names a variant):
- **A quote that cannot price at 12.2** (its pool under its liquidity floor, so `QuoteRegistry.priceUsd` is not ok; a
  basket whose constituent cannot): `bundle --rpc-url arc --safe-nonce 3` **refuses the whole build and names the quote**
  (`Portal9 canary: <Q> cannot price now ...; no canary file was written`). It never skips on its own. Tell M. If M
  decides to go on without it, re-run with `--skip-unpriced <Q>` (one flag per skipped quote; a flag naming a quote that
  prices is refused, so a stale flag never skips a live canary): the other canaries are built, the manifest records the
  skip under `skipped`, and every later step takes its count and nonces from the manifest (12.3's order, 12.5's and
  12.6's `--safe-nonce`, 12.6's N/N, 12.7's count, 12.11's `check --safe-nonce`, the final scan's launch set). The
  skipped quote stays admitted (bundle 1 admitted it); its canary launch is simply not made. **Before 12.7, give the
  keeper's operator the manifest** (`PORTAL9_CANARY_MANIFEST`, or the file beside the predicted file): ~~the keeper's
  `rehearse-p9` expects one launch per admitted quote and basket from the config (report-only item, run A12), so with a
  skipped quote its count differs from the manifest's until the keeper reads the manifest too~~ **since keeper run B12
  (`dc11cd59`, 2026-10-25; run A13) the keeper's `rehearse-p9` takes its expected launches from the manifest** (its
  `canaries`; the report's `expectedLaunchesFrom` is `manifest`), so the skipped quote is neither expected nor waited
  for, and it refuses a manifest of another chain, Safe or config (`chainId`, `safe`, the quotes' addresses).
- **A quote that drains between 12.2 and its own batch** (the pool falls under its floor after the build): its Safe
  batch reverts in launch step 1, inside `Portal.launch` (`previewTerms` / the seed read fails: no live price), the
  whole Safe transaction reverts and **uses no nonce**; the batches signed after it were signed for the later nonces.
  ~~which are now one too high~~ **Run A21 (T1): they keep them**: the dropped canary's nonce is consumed by a Safe
  rejection, so nothing signed moves. The path, **step 5 below**; it changes no config value (AF-110).
- **`--skip-unpriced` at the build compacts the nonces, and that stays (run A21, T1):** it acts at 12.2, before anything
  is signed, so the plan it writes simply has no row for the skipped quote; nothing signed can be left at a stale nonce.

**AF-12 (P9 audit final changes; `R2 J4`, ruled "fix all").** The procedure as written through 2026-10-14 failed at
its first command: it named the pre-V5 `launch` selector (`0x59a8d3e5`) and a five-word allocation, its nonces were
off by two (seven canaries), and it had no case for the EURC canary's dev lock (whose `approve(Portal)` is
`maxSeedQuote + openingBuyQuote`). It is rewritten here against the current ABI: `Portal.launch(LaunchParams)` is
`0x5c093a86`, `previewTerms(address,uint16,uint16,uint16[4])` returns `(hash, seedAmountNow, treasuryBps, launchFee,
priceUsed)`, the canary's taxes are 300 / 500 and its allocation `[2000,4000,2000,2000]` (`CanaryPortal9.s.sol`
`BUY_TAX`, `SELL_TAX`, `_alloc`). The rebuild script locates every word by its position in `LaunchParams` (spec v2.30
R-POR-2), not by its value, and checks the batch's shape against the generator's. It is tested against the committed
rehearsal batches (USDC, the EURC dev lock, a basket): `tools/deploy-config/test_runbook.py`. ~~**Not yet dry-run on the
rehearsal fork** (P9 audit final run A had no Arc RPC to fork): run it there in the regeneration window before deploy.~~
**Corrected 2026-10-21 (run A7):** **dry-run on the rehearsal fork in Andrew's round 3** (`R3`, the B2 pass: the nine canary bundles read, three
rebuilt; as run A7's brief records it, `R3`'s page is not in this repository).

**Why 12.2 cannot be used.** `CanaryPortal9SafeBundles` refuses the whole run once any canary token is launched
(`contracts-portal9/script/CanaryPortal9.s.sol`, "already launched"), and the gate refuses `--safe-nonce 3` at a later
nonce. So the batch is **rebuilt from its own file**: the same calls, targets and order, with only the price-dependent
words changed. The rebuild is a hand-built Safe batch made outside `tools/portal9-deploy`, by the helper script below
(docs, not a tool; outside AUDITED_PATHS). **M confirmed it as an exception to the tool-first rule (M, 2026-10-07 (p)): step 3
needs no go from M first.** Every other rule in §3 still holds, and no forge script is run.

**What can move.** The launch's terms hash does not include the price (`ArgusV6Portal._terms`), so a price move breaks
only `maxSeedQuote` (the seed is one cent of the quote at the live price; a quote whose price fell by more than about
4.8% since 12.2, so that the seed exceeds the 5% tolerance added to it, makes the launch revert `SeedTooExpensive`),
and time breaks only the deadline (`LaunchExpired`, 7 days from the 12.2 read by default). Those are the only words
this procedure changes: `approve(Portal, …)`, `Portal.launch`'s `maxSeedQuote` (and, if needed, its `deadline`), and
for a basket `Basket.mint`'s amount and each constituent's `approve(basket, amountsFor(maxSeedQuote, true))`.
**The EURC dev-lock canary:** its `approve(Portal)` is `maxSeedQuote + openingBuyQuote`; the rebuild changes it to
`NEW_MAX + openingBuyQuote` and leaves the opening buy, its recipient, its `minTokensOut` and the lock terms as signed.
Its opening buy can also revert `Slippage()` (the output fell below `minTokensOut`: the EURC price fell more than about
1% since 12.2); that word cannot be re-derived by hand: **a `Slippage()` revert is a stop** (tell M).

**State of the line.** Launches are paused: the reverted Safe transaction undid all of its calls, its own `unpause`
included, and used no nonce. `nonce()` is N = 3 + k, where k canaries executed, the first k of the 12.3 order (the
manifest's). Those k launches exist and stay (canary launches are internal; the Safe is creator). The failed canary's
quote is still in the Safe. The batches signed for nonces N+1 … ~~11~~ ~~10~~ 9, the canary-fund (~~12~~ ~~11~~ 10) and the claims
(~~13~~ ~~12~~ 11) wait behind nonce N (the manifest's `safeTxNonce` values; seven canaries since run A17).

**1. Check the state** (read-only; any unexpected answer is a stop):

```bash
# Machine: the deploy Mac, the clean clone at $AUDIT, repo root, bash or zsh, the §3 shell setup (FOUNDRY_CONFIG,
# ARC_RPC_URL). Read-only; no key.
CFG=docs/portal9/deploy/portal9-deploy-config.json; P=docs/portal9/deploy/portal9-predicted-addresses.json
SAFE=$(jq -r .addresses.safe "$CFG"); PORTAL=$(jq -r .portal.address "$P"); LC=$(jq -r .line.LineControl "$P")
cast call "$LC" "launchesPaused()(bool)" --rpc-url arc   # must print true
cast call "$SAFE" "nonce()(uint256)" --rpc-url arc       # N (4 to 11)
MAN=docs/portal9/deploy/portal9-canary-manifest.json   # run A12: the canary set and nonces come from the manifest
for f in $(jq -r '.canaries[].name' "$MAN"); do      # 12.3's order (Safe tx nonces 3 to 9 with seven canaries, run A17)
  T=$(jq -r --arg n "$f" '.canaries[] | select(.name == $n) | .token' "$MAN")
  echo "$f $T $(jq -r --arg n "$f" '.canaries[] | select(.name == $n) | .safeTxNonce' "$MAN") $(cast call "$PORTAL" "isPortal9Launch(address)(bool)" "$T" --rpc-url arc)"
done   # must print true for exactly the first N-3 names and false for the rest
```

Then, for the failed canary (`NAME` = its name in the loop above), save the script below once as
`$TMPDIR/rebuild-canary.py` (outside the repository; it writes nothing unless `NEW` is set) and read the batch:

```bash
unset NEW NEW_MAX NEW_NEEDS NEW_DEADLINE   # read-only mode
export B=docs/portal9/deploy/portal9-safe-bundle-canary-$NAME.json
python3 "$TMPDIR/rebuild-canary.py"   # prints QUOTE, OLD_MAX, TERMS, DEADLINE (EURC: OPENING, MIN_OUT; a basket: OLD_NEEDS)
QUOTE=<the printed QUOTE>
cast call "$PORTAL" "previewTerms(address,uint16,uint16,uint16[4])(bytes32,uint256,uint16,uint256,uint256)" \
  "$QUOTE" 300 500 "[2000,4000,2000,2000]" --rpc-url arc   # 1st: terms hash, 2nd: the seed now
SEED=$(cast call --json "$PORTAL" "previewTerms(address,uint16,uint16,uint16[4])(bytes32,uint256,uint16,uint256,uint256)" \
  "$QUOTE" 300 500 "[2000,4000,2000,2000]" --rpc-url arc | python3 -c 'import json,sys; print(json.load(sys.stdin)[1])')
cast call "$QUOTE" "allowance(address,address)(uint256)" "$SAFE" "$PORTAL" --rpc-url arc   # must be 0
date +%s   # compare with DEADLINE
```

Taxes 300 / 500 and allocation `[2000,4000,2000,2000]` are the canary's (its `.md` row for `Portal.launch` prints
them). The revert is explained only if the terms hash equals `TERMS` **and** either `SEED` is above `OLD_MAX` or the
time is past `DEADLINE`. Anything else is a stop, a `Slippage()` revert included.

The script (`$TMPDIR/rebuild-canary.py`; run from the repository root; Python 3 standard library only):

```python
import importlib.machinery, importlib.util, json, os, sys, time
# AF-12: Portal.launch(LaunchParams) = 0x5c093a86. Its calldata words after the selector: word 0 is the tuple's offset
# (0x20), then LaunchParams' head in field order (spec v2.30 R-POR-2): 15 openingBuyQuote, 17 minTokensOut,
# 22 maxSeedQuote, 23 expectedTermsHash, 24 deadline.
LAUNCH, APPROVE, MINT = "0x5c093a86", "0x095ea7b3", "0x94bf804d"
OPEN, MIN_OUT, MAX, TERMS, DEADLINE = 15, 17, 22, 23, 24
B = json.load(open(os.environ["B"])); tx = B["transactions"]
W = lambda d: [d[10 + 64 * i:74 + 64 * i] for i in range((len(d) - 10) // 64)]
sel = lambda t: t["data"][:10]
L = [i for i, t in enumerate(tx) if sel(t) == LAUNCH]
assert len(L) == 1, "not one Portal.launch (0x5c093a86)"
lw = W(tx[L[0]]["data"])
assert int(lw[0], 16) == 32 and len(lw) > DEADLINE, "Portal.launch's calldata is not LaunchParams' shape"
portal = int(tx[L[0]]["to"], 16)
old, opening = int(lw[MAX], 16), int(lw[OPEN], 16)
A = [i for i, t in enumerate(tx) if sel(t) == APPROVE and int(W(t["data"])[0], 16) == portal and int(W(t["data"])[1], 16)]
assert len(A) == 1 and int(W(tx[A[0]]["data"])[1], 16) == old + opening, \
    "not one approve(Portal, maxSeedQuote + openingBuyQuote)"
M = [i for i, t in enumerate(tx) if sel(t) == MINT]
C = [i for i, t in enumerate(tx) if M and sel(t) == APPROVE and int(W(t["data"])[0], 16) == int(tx[M[0]]["to"], 16)]
print(f"QUOTE={tx[A[0]]['to']} OLD_MAX={old} TERMS=0x{lw[TERMS]} DEADLINE={int(lw[DEADLINE], 16)}"
      + (f" OPENING={opening} MIN_OUT={int(lw[MIN_OUT], 16)}" if opening else "")
      + (f" OLD_NEEDS={','.join(str(int(W(tx[c]['data'])[1], 16)) for c in C)}" if M else ""))
if "NEW" not in os.environ:
    sys.exit(0)
NEW_MAX = int(os.environ["NEW_MAX"]); NEEDS = [int(x) for x in os.environ.get("NEW_NEEDS", "").split(",") if x]
# AF-111 (R3): every new word is a uint256 > 0 (format(v, "064x") would write a longer word, or a minus sign), and a new
# deadline is in the future (a past one makes the rebuilt launch revert LaunchExpired).
assert 0 < NEW_MAX < 2 ** 256 and NEW_MAX + opening < 2 ** 256, "NEW_MAX must be > 0 and < 2**256"
assert all(0 < n < 2 ** 256 for n in NEEDS), "every NEW_NEEDS amount must be > 0 and < 2**256"
edits = [(A[0], 1, NEW_MAX + opening), (L[0], MAX, NEW_MAX)]
if os.environ.get("NEW_DEADLINE"):
    assert time.time() < int(os.environ["NEW_DEADLINE"]) < 2 ** 256, "NEW_DEADLINE must be in the future"
    edits.append((L[0], DEADLINE, int(os.environ["NEW_DEADLINE"])))
if M:
    assert len(M) == 1 and int(W(tx[M[0]]["data"])[0], 16) == old, "Basket.mint is not maxSeedQuote"
    assert C == list(range(len(C))) and len(NEEDS) == len(C), "NEW_NEEDS: one amount per constituent, in order"
    edits += [(M[0], 0, NEW_MAX)] + [(c, 1, n) for c, n in zip(C, NEEDS)]
else:
    assert not NEEDS, "NEW_NEEDS is for a basket canary only"
for i, j, v in edits:
    d = tx[i]["data"]; s = 10 + 64 * j
    print(f"call {i + 1}, word {j}: {int(d[s:s + 64], 16)} -> {v}")
    tx[i]["data"] = d[:s] + format(v, "064x") + d[s + 64:]
o = json.load(open(os.environ["B"]))["transactions"]
assert len(o) == len(tx) and all((a["to"], a["value"], len(a["data"]), a["data"][:10]) == (b["to"], b["value"], len(b["data"]), b["data"][:10]) for a, b in zip(o, tx))
n = sum(x != y for a, b in zip(o, tx) for x, y in zip(W(a["data"]), W(b["data"])))
assert n <= len(edits), "more than the price words changed"
sys.path.insert(0, "tools/deploy-config")
ld = importlib.machinery.SourceFileLoader("p9d", "tools/portal9-deploy")
p9 = importlib.util.module_from_spec(importlib.util.spec_from_loader("p9d", ld)); ld.exec_module(p9)
B["meta"]["name"] += " (rebuilt, runbook 6.3)"; B["meta"]["checksum"] = p9.tx_builder_checksum(B)
json.dump(B, open(os.environ["NEW"], "w"), indent=2)
print(f"wrote {os.environ['NEW']}: {n} word(s) changed; checksum {B['meta']['checksum']}")
```

The rebuilt file keeps `meta.portal9PredictedSha256` (AF-93), so `verify_batch.py` still binds it to the predicted
file; its `meta.name` gains " (rebuilt, runbook 6.3)", which `verify_batch` accepts (that suffix only; AF-86 item 7)
and reads the same kind from, so the rebuilt file gets every check of its kind at 3.5, AF-16's live bounds included
(the rebuild is outside the anchor sheet: compare by hand, below).

**2. Without rebuilding: re-execute the signed batch.** If `SEED` has come back to `OLD_MAX` or below and `DEADLINE`
has not passed, the Safe transaction already signed at nonce N is still valid: execute it again from the Safe queue.
No new signature.

**3. Rebuild at the current price and re-sign at nonce N.**
1. `NEW_MAX` = the seed now plus 5%, rounded up as the generator does (`_withTol`), in Python's exact integers
   (shell `$(( ))` is 64-bit and overflows on an 18-decimal seed such as ARGUS's, about 6.5e17):
   `NEW_MAX=$(python3 -c 'import sys; s=int(sys.argv[1]); print(s + (s * 500 + 9999) // 10000)' "$SEED")`.
   A basket (one line; paste it whole):

   ```bash
   NEW_NEEDS=$(cast call --json "$QUOTE" "amountsFor(uint256,bool)(uint256[])" "$NEW_MAX" true --rpc-url arc | python3 -c 'import json,sys; f=lambda x: sum(map(f,x),[]) if isinstance(x,list) else [x]; print(",".join(map(str,f(json.load(sys.stdin)))))')
   ```

   (comma-separated, in the basket's constituent order). Never copy numbers from `cast`'s plain output: it appends
   annotations such as `[6.531e17]`. If `DEADLINE` is less than 24 hours away or past,
   `NEW_DEADLINE=$(( $(date +%s) + 604800 ))` (the generator's 7 days); otherwise leave `NEW_DEADLINE` unset.
2. The Safe must hold enough for **everything still to come**, not only this batch. For each token this batch pulls
   (the quote, or a basket's constituents; for EURC, `NEW_MAX + OPENING`), `cast call <token>
   "balanceOf(address)(uint256)" "$SAFE" --rpc-url arc` must be at least: this batch's new amount, plus every amount
   the later canary batches (nonces N+1 … ~~11~~ the last canary's, 9 with seven since run A17) pull from that token, plus
   the canary-fund batch's (nonce ~~12~~ the manifest's `fund.safeTxNonce`, 10 since run A17) transfers
   of it (read both from their `.md` files; USDC, EURC and ARGUS are also basket constituents). If not, the wallet that
   funded 12.1 sends the difference to the Safe, and the hash is recorded with the 12.1 hashes (§6.1's return reads
   them).
3. `export NEW=docs/portal9/deploy/portal9-safe-bundle-canary-$NAME.rebuilt.json NEW_MAX NEW_NEEDS NEW_DEADLINE`, then
   `python3 "$TMPDIR/rebuild-canary.py"` again. It prints every word it changes (`call i, word j: old -> new`), refuses
   (`AssertionError`) if `NEW_MAX` or a `NEW_NEEDS` amount is not in (0, 2^256), if `NEW_DEADLINE` is not in the future
   (AF-111), if the batch does not have the expected shape or if anything besides those words would change,
   and writes the rebuilt batch with `meta.checksum` from `tools/portal9-deploy`'s own Transaction Builder checksum.
4. Two people check the printout before anyone signs: exactly two words change (`approve(Portal)` and
   `Portal.launch`'s `maxSeedQuote`), three with a new deadline, and for a basket also `Basket.mint` and one per
   constituent approve; every new value is the one computed in 3.1 (for EURC the approve is `NEW_MAX + OPENING`).
5. Import the rebuilt file in the Transaction Builder and propose it **at nonce N** (it replaces the queued, reverted
   one). Each signer checks the Safe UI's decoded calls against the original batch's `.md`: same targets, same
   selectors, same order; only the values from 3.4 differ. Execute.
6. After it executes: the 12.3 checks (`launchesPaused()` true; `allowance(Safe, Portal)` 0), the canary's token
   `isPortal9Launch` true, `nonce()` N+1, and for EURC 12.6's `PORTAL9_CANARY_DEVLOCK` line. Record the rebuilt file,
   its checksum and the transaction hash in the deploy session log.

**4. The batches after it.** Before executing each later canary batch (nonces N+1 … ~~11~~ 10), run step 1 for it: if its
seed is still within its `OLD_MAX` and its deadline holds, execute it as signed; otherwise steps 2–3 at its own nonce.
The canary-fund (12.4, nonce ~~12~~ 11) and claims (12.8, nonce ~~13~~ 12) batches are never rebuilt this way (a dropped
canary's claims batch is rebuilt by step 5's tool, not by hand); before executing the canary-fund batch, check again
that the Safe holds each of its transfer amounts.

**5. The drained quote: drop the canary; its nonce becomes a Safe rejection (run A12, M 2026-10-25; rewritten in run
A21 for Andrew's round-7 T1).** When step 1 shows the revert is
the quote's price source, not its seed or deadline (the launch reverts in its first step because `QuoteRegistry.priceUsd`
is not ok: `cast call <QuoteRegistry> "priceUsd(address)(uint256,uint256,bool)" "$QUOTE" --rpc-url arc` prints `false`
last; the pool is under its liquidity floor), a rebuild cannot help: no price, no launch. **Tell M.** M decides between
waiting (re-execute the signed batch when the pool recovers: step 2) and dropping the canary. If M drops it, **no config
value changes** (AF-110): the admitted quote stays admitted with its pools; only the canary set changes. **No nonce
moves (run A21, T1).** ~~The drop shifted every later safeTxNonce / nonceAfter down by one~~: Andrew's round 7 found that
the signed batches keep their nonces while the shifted plan re-signs them one lower, so the old fund batch, signed at
its original nonce, could execute again at the new claims nonce. Now:

- the dropped canary's own nonce is **consumed by a Safe rejection**: a 0-value CALL to the Safe itself with empty data
  at that nonce, exactly what the Safe UI's **Reject** builds on the queued (reverting) transaction. The tool writes its
  record (`portal9-safe-tx-rejection-<NAME>.json`, `meta.name` "Portal 9 rejection of canary <NAME> at Safe tx nonce
  <N> (runbook 6.3)") and the manifest lists it under `rejections`; `verify_batch.py` anchors and verifies it like any
  batch (one transaction, to the Safe, value 0, empty data, at the manifest's nonce only);
- **every later batch keeps its nonce** (the canaries after it, the fund, the claims, the unpause, 12.11a, 12.11b);
- the one batch that must change, **the claims batch without the dropped canary's escrow, is rebuilt at its SAME
  nonce** (`portal9-safe-bundle-canary-claims.rebuilt.json`), so only one version can ever execute there. The file it
  replaces is listed under `superseded` by sha256, and **`verify_batch.py` refuses it at every nonce**: every signer
  who signed it **discards that signature** (in the Safe UI, the rebuilt batch is proposed at the claims nonce and the
  old proposal is replaced; it is never executed);
- the drop is **refused for a canary whose nonce has already executed** (the tool reads the Safe's `nonce()` live: a
  canary at or above it can be dropped, one below it cannot);
- `verify_batch.py` binds every batch the manifest plans to its manifest nonce (`verify --nonce` of any other is
  refused), so no file can be verified at a moved nonce.

```bash
# Machine: the deploy Mac, the clean clone at $AUDIT, repo root, the §3 shell setup. Read-only RPC (the Safe's nonce()).
tools/portal9-deploy canary-manifest                                     # the plan before the drop (read it to M)
tools/portal9-deploy canary-manifest --drop "$NAME" --rpc-url arc \
  --reason "priceUsd(<QUOTE>) not ok at block <B>: pool <P> under its floor; M dropped it <date>"
#   moves NAME to `dropped`; NO nonce moves; writes the rejection record for NAME's nonce
#   (portal9-safe-tx-rejection-$NAME.json, under `rejections`), and the claims batch without NAME's escrow at the SAME
#   claims nonce (portal9-safe-bundle-canary-claims.rebuilt.json; the old claims file under `superseded`)
tools/portal9-deploy canary-manifest                                     # the plan after: every nonce as before, plus the REJECTION line
R=$(jq -r --arg n "$NAME" '.rejections[] | select(.name == $n) | .safeTxNonce' "$MAN")
# Anchor the two new files at their manifest nonces (§3.1 step 2); every other batch keeps its anchor and signatures:
python3 tools/deploy-config/verify_batch.py anchors --rpc-url arc --nonce "$R" --out "$TMPDIR/anchors-rejection.json" \
  --bundle "docs/portal9/deploy/$(jq -r --arg n "$NAME" '.rejections[] | select(.name == $n) | .file' "$MAN")"
python3 tools/deploy-config/verify_batch.py anchors --rpc-url arc --nonce "$(jq .claims.safeTxNonce "$MAN")" \
  --out "$TMPDIR/anchors-claims-rebuilt.json" --bundle "docs/portal9/deploy/$(jq -r .claims.file "$MAN")"
```

Then: **(1) the rejection at nonce `R`:** in the Safe UI, open the queued (reverted) canary transaction at nonce `R` and
press **Reject**; each signer runs `verify_batch.py verify --bundle <the rejection record> --nonce "$R" --anchors
<the sheet> --safe-tx <the Safe UI's proposal> --rpc-url arc` and signs only if the hardware wallet shows the sheet's
hash; execute it (`nonce()` `R + 1`). **(2) the canaries after it, the fund batch, 12.11's unpause and 12.11a / 12.11b:
as signed, at their own nonces** (each still verifies at its manifest nonce only; the fund batch's dropped share is
accepted unbounded when the dropped quote no longer prices, only if the file is the one the build wrote, the manifest's
`fund.sha256`). **(3) the claims:** the rebuilt file at the claims nonce, verified and signed anew; **discard every
signature of the old claims batch** (the manifest's `superseded`; `verify_batch.py` refuses it at any nonce). The
manifest's `skipped` and `dropped` canaries are refused by `verify`, so the dropped batch cannot be signed by mistake.
12.3–12.11b continue with the manifest's numbers, all unchanged: 12.5's and 12.6's `--safe-nonce` is `fund.nonceAfter`,
12.6 converges N/N with the new `counts.canaries`, 12.8 executes `claims.file` (the rebuilt one), 12.11's `check
--safe-nonce` is `claims.nonceAfter` and its scan reads the manifest (no `Launched` expected on the dropped quote);
**12.11a and 12.11b are signed at `dexFactory.safeTxNonce` and `priceVenue.safeTxNonce`, which a drop never moves**.
**The signed canary-fund batch is executed as it is** (at its own nonce): it still carries the dropped quote's buys,
which the trader returns at 12.12 with the rest (§6.1; a quote that cannot price cannot be bought, so the trader holds
it unspent). **Before 12.7, give the keeper's operator the new manifest** (since keeper run B12 the keeper's
`rehearse-p9` expects the manifest's `canaries`; ~~**run A21 found: keeper `0f5ee432`'s `rehearse-p9` refuses a manifest
whose canary nonces have a gap**, "breaks the plan", so after a drop its rehearsal driver cannot read the manifest until
a keeper run accepts `rejections`, AF-369: until then, after a drop, stop and tell M before 12.7, as for any count
the keeper cannot match~~ **since keeper `a4d79665` (run B17, AF-369; corrected in run A22, 2026-10-31) it reads the
post-drop manifest: a gap in the canaries' nonces is accepted only where a rejection of a canary listed in `dropped`
sits, at that canary's own nonce, and the fund, claims, unpause, `dexFactory` (12.11a) and `priceVenue` (12.11b) are
read from the manifest, each one Safe transaction at the next nonce. So after a drop 12.7 runs as normal, the dropped
canary not expected (rehearsed: §9 (B17)). The driver refuses any other gap, a rejection of a canary that is not
dropped or at another nonce, two rejections for one canary, a dropped canary without its rejection (a pre-A21 shifted
drop), a superseded file as `claims.file`, and a 12.7 count that is not the canaries': if it refuses the manifest, or
its expected count differs from the manifest's, stop and tell M before 12.7**). Record the drop,
the reason, the rejection's and the rebuilt claims file's checksums and the new anchor rows in the deploy session log.

**Stop and tell M** (do not unpause; launches stay paused, so the line is safe to leave as it is) if:
- `launchesPaused()` is false, any `allowance(Safe, Portal)` is not 0, or the launched canaries are not exactly the
  first N−3 of the 12.3 order (the manifest's `canaries[]`);
- `priceUsd(<quote>)` is not ok for the failed canary's quote (its pool drained): the revert is not a seed or deadline
  move, so steps 2–3 cannot help; M decides between waiting and step 5 (run A12);
- 12.2 refused with `<Q> cannot price now` and no `--skip-unpriced` decision from M exists yet (run A12): the build
  wrote nothing; never pass the flag without M;
- the manifest's counts disagree with what the Safe executed (`canary-manifest` against `nonce()` and the
  `isPortal9Launch` loop of step 1), or the keeper's expected launch count differs from the manifest's at 12.7 (or,
  run A22, its driver refuses the manifest);
- the terms hash from `previewTerms` differs from the batch's `TERMS` (a Safe setting or a price source changed since
  12.2), or the revert is explained by neither the seed nor the deadline (a `Slippage()` revert of the EURC canary's
  opening buy included);
- the script refuses, or its printout or the Safe UI's decode shows any other difference;
- a re-executed or rebuilt batch reverts again, or the canary-fund batch reverts or the Safe is short of its amounts;
- 12.5 refuses for lack of a canary quote ("the trader lacks the buy's quote"; `canary-trade-usdc`: "the trader holds
  … under the buy's …"): the canary-fund batch was priced at
  12.2 with the same 5% margin, so a quote that fell further leaves the trader short. `forge script` simulates the
  whole round before it broadcasts, so a refused round sends nothing, but earlier rounds may already have bought;
  `canary-trade-usdc` sends buy by buy, so its STOP line names the round and canary it stopped at.

Never run 12.2, `CanaryPortal9SafeBundles` or any canary forge script outside §3's list to recover, and never
hand-edit any other batch (the drop's rebuilt claims batch is the tool's, `canary-manifest --drop`).

### 6.4 Admitting a quote that was not admitted at deploy: WETH and GBPA (run A12, M's ruling 2026-10-25; generalised in run A17, M's rulings 2026-10-27)

**Run A23 (DR-C-115): this section is for a route on an already-approved TWAP venue. A recorded route or an M1 route is §6.8's**, and differs here: no
`measure.py` admission table (a recorded route has `measure.py --recorded-route`, and an M1 route has no pool to measure), DR-C-110 as amended (DR-C-110's
update), and for M3 a band and 7 days of the recorder's samples before the route. `price_pools.py bundle --quote <Q> --admit` is the same tool; WETH may take either path, M's call on the day.

**Run A17 (2026-10-27): the procedure below is the same for every quote with `admitAtDeploy` false: WETH (run A12) and
GBPA (run A17, DR-C-109).** Read `<Q>` for WETH in it: the temp directory `$TMPDIR/<Q>-admit`, `price_pools.py …
--quote <Q> --admit`, the batch `portal9-safe-bundle-price-pools-<Q>.json` (`meta.name` `Portal 9 price pools <Q>
(runbook 6.4)`), the post-execution reads on `<Q>`'s address. **What it checks, in order:** (1) the re-measure's
admission table: the route pool's row `eligible` (code; cardinality above 1 and an initialised oldest observation; a
window ceiling of at least 600 s; liquidity and a 7-day median above 0; balances of at least R-QR-4's $30,000), its
headroom at least 1.5 (the smaller of L now / floor and harmonic L / floor), and no `flags:` line naming `<Q>`; (2)
`remeasure.py routes`: no warning for `<Q>` (a better pool is a route change: §6.5's step 2 on the same temp config,
before step 2 here); (3) `remeasure.py diff`: M reads `<Q>`'s `twapWindow`, `minLiquidity` and `minCrankRaw`; (4)
`price_pools.py check --admit`: `admitAtDeploy` false and the registry's rules (1 to 3 pools, the primary a TWAP, at
most one v4 pool, never a v4 pool next to two TWAPs, every window at least 600 s, band 0 for one pool, `minLiquidity`
above 0); (5) `verify_batch.py` re-derives both calls from the temp config at `anchors` and at every signer's `verify`;
(6) the post-execution reads. **Every route pool must be on an approved price venue**: a factory the Safe approved with
`setPriceVenue` (at deploy: Uniswap v3 `0xf0db7b58379503491d857dB50AC9ece64c653918`, Aero Lite
`0xb89Df768aF2CFE637ceB352c587Fe8edAf491d03`, and the v4 PoolManager for cross-checks); `setPricePools` reverts on any
other factory's pool, and `measure.py` enumerates only those venues. **Run A18 (2026-10-27):** `measure.py` also
enumerates the known POST-DEPLOY venue, Aero's full-launch factory `0x7F83…9751` (`vkey` `AERO_CL*` in the table, never
the `winner`: `postDeployWinner`), and a route may use it once the Safe has approved it (§6.7): `verify_batch.py`'s
`verify` then reads `priceVenues` on chain and refuses a pool whose venue is not approved with its kind.

**What run A16b found (read-only, head 28,070,266, 2026-10-27; AF-255…AF-261): both quotes' best pools are now on
Aero's new CL factory `0x7F83235643181E440433400a027618Cd50879751`**, which the registry cannot price from until the
Safe approves it as a venue (run A18 builds that path, before ~~the external audit~~ **the next review round (round 8)**: the venue batch and its reader,
`measure.py`'s enumeration of the new factory, and the checks below; nothing in run A17 approves it). WETH's committed
Aero Lite pool `0x6F302dECb49fB30B2D2c609BDD16e04e7Dd096FC` sat at 0.61x its committed floor; its pool on `0x7F83`,
`0xad5eea00214715cce97cdc4d0d13e9ee2b57eace`, held about $471k. GBPA's Aero Lite pool
`0x5e9331bf2731887556F7064CEBCA00BA6d0b02AE` held about $17 (0.000263x); its pool on `0x7F83`,
`0xF343caBe8bF938a7E413824CAea37bFD7aFA9708`, about $161k. **So both admissions wait for run A18.** **GBPA also waits
for at least 7 days of history on a pool not dominated by one rebalancing position:** its `0x7F83` pool is one
manager-run position burned and re-minted every few blocks, with only dust before block 27,957,486, so its in-range
liquidity drops to dust between a burn and its re-mint (harmonic liquidity 0.107x the committed floor over 840 s and
0.0017x over 86,400 s at A16b's head), and its 7-day median is not meaningful before about 2026-11-02. The floor rule
(25% of the 7-day time-weighted median, never above the harmonic liquidity over the window) assumes liquidity that
stays in range; today's tools do not measure how many positions make it up. **Run A18 extends the tools** (the new
venue, and for GBPA the history and position-concentration check); until then M reads, for the record, the pool's
`Mint` / `Burn` log over the 7 days (owner, range, liquidity), as run A16b did.
**Run A18 (2026-10-27): the tools are extended.** The venue batch (§6.7, `venues.py`); `measure.py` enumerates
`0x7F83`'s pools; and each pool's row carries run A18's rule columns (`a18Rules`: the pool's 7 days of history, the
7-day minimum of the window's harmonic liquidity against the floor, the largest single position's share of in-range
liquidity; `tools/deploy-config/README.md` "Rules", rule 7). **They are advisory, not part of `eligible`, until M
approves their defaults** (run A18 found that at the literal threshold the committed EURC, XAUM and GBPA route pools
fail the harmonic-minimum rule at the pin; `audit/P9_AUDIT_FINAL_CHANGES.md` §4.21, item 4): until then M reads them, and
~~**a pool whose `a18Rules` fail is not admitted** (GBPA's condition above).~~ **Run A19: M's rule below replaces this
sentence.** WETH's and GBPA's admissions are steps 3 and 4 of §6.5's planned sequence after §6.7.

**M's concentration rule (M, 2026-10-27; register DR-C-110; run A19).** For **every post-deploy route change** (an
admission here, a pool added, replaced or re-ordered by §6.5, every step of §6.5 "After §6.7"), each pool of the
proposed route must pass all three, read from the re-measure's admission table at that day's head:

- **(a) at least 7 days of history in the pool** (`7d` yes: the pool had code at the history's first block,
  `codeAtHistoryStart`);
- **(b) the 7-day minimum of the window's harmonic liquidity at least 0.25x the proposed floor** (`hmin/fl` >= 0.25;
  `a18Rules.harmonicMinOverFloor`);
- **(c) no single position above 80% of the pool's in-range liquidity** (`top pos` <= 0.80;
  `a18Rules.largestPositionShare`, liquidity-weighted over the week; a lower bound, README rule 7). **A `top pos` with an
  attributed share near 0 says nothing** (the pool's liquidity all predates the week, as Archery's pools in run A19,
  AF-315): then (c) needs a Mint / Burn census from the pool's creation before the pool is proposed.

**A pool failing any of them is not proposed.** At the deploy itself (§3.2's re-measure), a deploy route that fails
one is **shown to M, who decides** (record the decision in the deploy session log); it is never a silent refusal and
the tools do not refuse it. **The columns stay advisory: they do not gate `eligible` and no tool changes** (M's
ruling). **Read the numbers, not the `A18` column:** `measure.py`'s own pass/fail (`A18`, `a18Rules.pass`) still
applies run A18's defaults (`A18_HARMONIC_MIN_OVER_FLOOR` 1.0, `A18_MAX_POSITION_SHARE` 0.5), which are stricter than
M's rule, so a pool can read `A18` fail and pass M's rule (a `hmin/fl` between 0.25 and 1.0, or a `top pos` between
0.5 and 0.8); M's thresholds go into `measure.py` and `tools/deploy-config/README.md` at the next audited change
(AF-315).
**Run D3 (2026-11-02): done (AF-315):** `A18` and `a18Rules.pass` now apply 0.25 and 0.80, so the column and M's rule agree.

**What the rule says today** (run A18's head re-measure at 28,184,551, 2026-10-28 UTC, AF-286 and AF-291;
`hmin/fl` and `top pos` as measured; nothing re-measured in run A19 for these pools):

| Pool | Role | (a) 7 days | (b) `hmin/fl` (>= 0.25) | (c) `top pos` (<= 0.80) | M's rule |
|---|---|---|---|---|---|
| EURC v3 `0x6fd5…bFc1` | deploy route | yes | 1.22 | 0.28 | **passes** |
| cirBTC v3 `0x8291…db41` | deploy route (primary) | yes | 3.99 | 0.002 | **passes** |
| cirBTC Aero Lite `0xd945…2782` | deploy route (second) | yes | 2.26 | 0.14 | **passes** |
| XAUM v3 `0x5E82…8A52` | deploy route | yes | 4.0 | 0.0 | **passes** |
| ARGUS v3 `0x6A3b…1e02` | deploy route | yes | 3.79 | 0.003 | **passes** |
| WETH Aero Lite `0x6F30…96FC` | route, not admitted | yes | 1.99 | 0.13 | **passes** (headroom 2.39 at that head) |
| GBPA Aero Lite `0x5e93…02AE` | route, not admitted | yes | 1.0 | **0.99** | **fails (c)** (and not eligible: $17) |
| EURC `0x7F83` `0x6f57…3742` | §6.5 step 1 | **no** | **0** | **0.92** | **fails (a), (b), (c)** |
| cirBTC `0x7F83` `0x86a6…03c7` | §6.5 step 2 | **no** | **0** | 0.35 | **fails (a), (b)**; passes (c) |
| WETH `0x7F83` `0xad5e…eace` | §6.5 step 3 | **no** | **0** | 0.52 | **fails (a), (b)**; passes (c) |
| GBPA `0x7F83` `0xF343…9708` | §6.5 step 4 | **no** | **0** | **0.998** | **fails (a), (b), (c)** |

The `0x7F83` pools fail (a) and (b) only because they are younger than the week (run A19, AF-325: created at blocks
27,060,381–27,063,753, 2026-10-21 05:01–05:29 UTC, so (a) can pass from about 05:01–05:29 UTC 2026-10-28; (b) once the
week no longer covers a pool's first thin hours, for GBPA not before about 2026-11-03) (their series starts at zero
liquidity before they existed), so (a) and (b) are decided on the day. **So, plainly:** every deploy route passes; **EURC's
two-pool upgrade (§6.5 step 1) waits until its `0x7F83` pool has no LP over 80%** (one position held 92% of its in-range
liquidity-time), as well as its 7 days; **WETH's admission on `0xad5e…` passes (c)** (0.52) **and needs (a) and (b) on the
day**; cirBTC's step 2 likewise passes (c) and needs (a) and (b); **GBPA waits** (one manager-run position at 0.998, on
either pool). (The brief of run A19 quoted GBPA's `0x7F83` pool at 95%: that is the pin figure of GBPA's Aero Lite
pool; at A18's head the `0x7F83` pool read 0.998. Both fail (c).)


WETH is a known, not-admitted quote at deploy (`quotes.WETH.admitAtDeploy` false, `notAdmittedReason`): run A11
measured its only pool, the Aero Lite WETH/USDC pool `0x6F302dECb49fB30B2D2c609BDD16e04e7Dd096FC`, at 0.743x its
committed liquidity floor at head 27,832,504, so `priceUsd(WETH)` was not ok, and no second WETH/USDC pool qualified on
any venue (the enumeration, §6.5 step 2). **The Safe admits it later, when a re-measure shows the pool passes R-QR-4
with at least 1.5x headroom** (`HEADROOM_FLAG`). No basket uses WETH, so nothing else waits on it. Three steps, each a
record in the deploy session log:

**1. A read-only re-measure, on a temp config** (the committed config is not touched; `measure.py --write` on it is
never run after bundle 1, AF-110):

```bash
# Machine: the deploy Mac, the clean clone at $AUDIT, repo root, the §3 shell setup. Read-only RPC; no key.
cp docs/portal9/deploy/portal9-deploy-config.json "$TMPDIR/weth-admit/portal9-deploy-config.json"   # mkdir -p first
H=$(cast block-number --rpc-url arc)
python3 tools/deploy-config/measure.py --config "$TMPDIR/weth-admit/portal9-deploy-config.json" --block "$H" --no-head \
  --write --measurements "$TMPDIR/weth-admit/measurements.json"
#   prints the admission table: the WETH row of the Aero Lite pool must read `eligible`, its `headrm` (headroom, the
#   smaller of L now / floor and harmonic L / floor) >= 1.5, its `$@win` (cost to move 5% over the window) and TVL;
#   `flags:` must hold no WETH line (no "headroom ... (< 1.5x)", no "ROUTE POOL NOT ELIGIBLE")
python3 tools/deploy-config/remeasure.py routes --measurements "$TMPDIR/weth-admit/measurements.json"   # 0 WETH warnings
python3 tools/deploy-config/remeasure.py diff --against docs/portal9/deploy/portal9-deploy-config.json \
  --config "$TMPDIR/weth-admit/portal9-deploy-config.json"      # M reads the WETH lines: twapWindow, minLiquidity, minCrankRaw
python3 tools/deploy-config/price_pools.py check --config "$TMPDIR/weth-admit/portal9-deploy-config.json" --quote WETH --admit
```

The temp config carries `quotes.WETH` re-measured at `$H` (its `twapWindow`, `minLiquidity`, `minCrankRaw`,
`priceUsd1e18AtPin`), with `admitAtDeploy` still false: it is the **argument source** of step 2. Record `$H`, the WETH
row of the admission table and the `diff` lines. **Stop** if the row is not eligible, its headroom is under 1.5, or a
flag names WETH: WETH waits. **Run A19: stop too if the pool fails M's concentration rule** (above: (a) 7 days, (b)
`hmin/fl` >= 0.25, (c) `top pos` <= 0.80; record the three values).

**2. M decides, then one Safe batch, verified before signing** (§3.1; the batch is built offline from the temp config
and bound to it, so a changed value is refused):

```bash
python3 tools/deploy-config/price_pools.py bundle --config "$TMPDIR/weth-admit/portal9-deploy-config.json" --quote WETH \
  --admit --out docs/portal9/deploy/portal9-safe-bundle-price-pools-WETH.json
#   ONE Safe transaction, 2 calls, both to the predicted QuoteRegistry (`.line.QuoteRegistry`):
#   1. admitQuote(WETH 0x128cC466B61f542da60c70e3aA11c10e19B84EDB, TOKEN, isUsd=false, minCrankRaw=<quotes.WETH.minCrankRaw>,
#      flags=0)                                            (R-QR-1; the arguments as bundle 1 would have sent them)
#   2. setPricePools(WETH, [{AERO_LITE_TWAP factory 0xb89Df768…, pool 0x6F302dEC…, v4Key zero, twapWindow
#      <quotes.WETH.pricePools[0].twapWindow>, minLiquidity <quotes.WETH.pricePools[0].minLiquidity>}], maxDeviationBps 0)
#                                                          (R-QR-3 / R-QR-4; one pool, so band 0)
N=$(cast call "$SAFE" "nonce()(uint256)" --rpc-url arc | cut -d' ' -f1)
python3 tools/deploy-config/verify_batch.py anchors --config "$TMPDIR/weth-admit/portal9-deploy-config.json" \
  --bundle docs/portal9/deploy/portal9-safe-bundle-price-pools-WETH.json --nonce "$N" --out "$TMPDIR/weth-admit/anchors.json"
# each signer (§3.1 step 4), with the same --config: verify_batch re-derives both calls from the temp config and checks
# the registry's rules (1-3 pools, the primary a TWAP, at most one v4, never a v4 beside two TWAPs, window >= 600 s,
# band 0 for one pool, minLiquidity > 0), then the owners, threshold, nonce and the SafeTx hash against the sheet:
python3 tools/deploy-config/verify_batch.py verify --config "$TMPDIR/weth-admit/portal9-deploy-config.json" \
  --bundle docs/portal9/deploy/portal9-safe-bundle-price-pools-WETH.json --nonce "$N" --anchors <the sheet, out of band> \
  --safe-tx <the Safe UI's proposal> --rpc-url arc
```

The batch's `meta.name` is `Portal 9 price pools WETH (runbook 6.4)`; `verify_batch` reads the kind from it. A batch
whose config says `admitAtDeploy` true, or whose pools break a rule, is refused at both `check` and `verify`.
**Run A21 (T2; Andrew's round 7): the temp config is pinned and recorded.** `price_pools.py`, `verify_batch.py` (`anchors`,
`verify`) and `remeasure.py` (`diff`, `approve`) take every argument from `--config`, so each refuses a `--config` whose
quotes are not the committed deploy config's (each quote's `address` and `decimals`, and no quote added or missing). The
batch names the temp config's sha256 (`meta.portal9ConfigSha256`), every anchor row records the `--config` sha256 it was
made from (`configSha256`), and each signer's `verify` refuses another file; `remeasure.py diff` prints it. Record that
sha256 with M's decision in the deploy session log (an approval of the temp config, `remeasure.py approve --config
<temp>`, records it too).

**3. The post-execution check** (read-only; record each):

```bash
QR=$(jq -r .line.QuoteRegistry docs/portal9/deploy/portal9-predicted-addresses.json); WETH=0x128cC466B61f542da60c70e3aA11c10e19B84EDB
cast call "$QR" "admitted(address)(bool)" "$WETH" --rpc-url arc                       # true
cast call "$QR" "minCrankRaw(address)(uint256)" "$WETH" --rpc-url arc                 # = the temp config's quotes.WETH.minCrankRaw
cast call "$QR" "pricePools(address)((address,bool,bytes32,address,bytes32,bool,uint8,uint32,uint128)[],uint16)" "$WETH" --rpc-url arc
#   one entry: the Aero pool, the temp config's twapWindow and minLiquidity; band 0. Run A21 (R4; Andrew's round 7):
#   the view returns PricePool[] (src/types/ArgusV6Types.sol:167-177: reader, currentPriceOnly, kind, pool, poolId,
#   quoteIsToken0, usdDecimals, twapWindow, minLiquidity) and the band; the signature before run A21 read them in
#   another order. Each entry: (reader, false, bytes32("AERO_LITE_TWAP"), the pool, 0x00…, quoteIsToken0, 6,
#   twapWindow, minLiquidity). setPricePools' INPUT is PricePoolSpec (:155-161: factory, pool, v4Key, twapWindow,
#   minLiquidity); verify_batch.py decodes that one from the batch.
cast call "$QR" "priceUsd(address)(uint256,uint256,bool)" "$WETH" --rpc-url arc      # ok = true, a live price
```

Then a keeper pass showing WETH's pool measured (`p9:price-liquidity:WETH:<id>` inactive, the pool above its floor in
the keeper's `/status`; ~~run A12's report-only item names what the keeper at `0220297c` emits~~ **run A14, 2026-10-26: the final
keeper `14a9c77d` emits `p9:price-liquidity-warn` and `p9:route-thin` since keeper run B11 (`3eb75d53`, `9aeb6415`), and
`p9:price-liquidity` is critical when no other route pool prices the quote since B12 (`0ec0f851`)**). **Run A19 (2026-10-27;
keeper run B15, `ec677d77`): no keeper alert opens this procedure** (a quote that is not admitted is never
route-checked, so neither `p9:deeper-pool` nor `p9:deeper-pool-unapproved` names its pools): M opens it, after §6.7 and
§3.2's re-measure (§6.5 "After §6.7", steps 3 and 4). After the batch, the admitted quote's first route check covers it:
its one pool is its primary, so `p9:price-liquidity` on it is critical (B15); and its route pool is never its own TWAP
guard, so the guard chooses among the other venues' pools (for WETH: the Aero Lite pool `0x6F30…96FC` at 0.61x its floor
at A16b's head and the hookless v4 pools: a `v4Only` choice or `p9:twap-guard-missing:WETH`; for GBPA most likely
missing; B15 found #9, AF-312). Record the guard's state from `/status` `twapGuard[]`. `CheckPortal9` is a
deploy-time check (its `admitAtDeploy` branch expects WETH **not** admitted, and since run A17 GBPA) and is not re-run
after this step. The follow-up PR records the admission: `measure.py`'s `NOT_AT_DEPLOY` keeps WETH (the deploy-time fact, the config's
`admitAtDeploy` is history, never rewritten) and the runbook notes the date, nonce and transaction hash here (the same
for GBPA, run A17).

### 6.5 Adding or replacing a price pool after deploy (run A12, M's ruling 2026-10-25)

**Run A23 (DR-C-115): recorded and M1 routes differ (§6.8 F).** A recorded pool can stand alone or beside a TWAP pool under the rules below; its `pool` is the asset,
its `v4Key` empty, its window at least 600 s. An M1 pool has window 0. **The keeper's alerts differ:** `p9:deeper-pool`, `-unapproved` and `p9:route-thin` apply to a recorded route and not to an M1 route, whose only
checks are its expiry and `p9:addon-m1-divergence` (keeper `ca2af9d2`, HANDOFF "Run B18" item 3). `p9:twap-guard-missing` does not fire for a recorded route with no second venue: the band is on chain.

**Adding a pool always stays a Safe decision; no tool submits a transaction.** The six steps, each recorded in the
deploy session log:

1. **An alert opens it.** The keeper's `p9:price-liquidity:<quote>:<id>` (a route pool's measured liquidity under its
   `minLiquidity`) or `p9:deeper-pool:<quote>:<id>` (a deeper pool than the route's exists on a venue), or the
   ~~warn-level forms the brief names for a later keeper,~~ warn-level `p9:price-liquidity-warn` and `p9:route-thin` (~~not emitted by
   the keeper at `0220297c`: run A12's report-only item~~ **run A14, 2026-10-26: emitted since keeper run B11, `3eb75d53` / `9aeb6415`;
   `p9:price-liquidity` itself is critical when no other route pool prices the quote since B12, `0ec0f851`; final keeper
   `14a9c77d`**). A `remeasure.py routes` warning from a freshness re-measure
   (§3.2) opens it too. **Run A19 (2026-10-27; keeper run B15, `ec677d77`, read with `git -C`): which alert opens
   which step.** `p9:price-liquidity:<quote>:<pool>` on the route's **primary** (`pricePools[0]`) is **critical** even
   while another pool still prices the quote (its payload: `primary: true`, `bondRefresh`, the admitted `baskets` using
   the quote): it opens **this procedure at once, by the primary-pool rule below** (re-order or replace the route; the
   bond refresh fails until then). On a non-primary pool it is warn while another route pool is above its floor (B12's
   rule) and opens this procedure at the normal pace. **`p9:bond-refresh-failed:<quote>`** (critical; only with the
   bond-refresh duty on, off at deploy, D-1) means the same thing seen from the refresh: check the primary's
   `p9:price-liquidity` and follow the primary-pool rule. `p9:deeper-pool:<quote>:<pool>` and `p9:route-thin` open
   step 2 here (a deeper pool on an **approved** venue). **`p9:deeper-pool-unapproved:<quote>:<pool>`** (warn) does
   **not** open this procedure: the pool is on a configured venue the registry has not approved (`setPricePools` would
   revert `VenueNotApproved`), so it opens **§6.7** (a venue approval, M's decision), and this procedure only after it.
2. **A read-only re-measure with the factory enumeration, on a temp config.** As §6.4 step 1, for the quote `Q`, with
   the committed config copied to `$TMPDIR/pool-<Q>/portal9-deploy-config.json` and `measure.py --config <it> --block $H
   --no-head --write --measurements <it>.measurements.json`. The admission table prints **every** `Q`/USDC pool the
   venues hold at `$H` (Uniswap v3 at every enabled fee tier, Aero Lite at every tick spacing, the hookless v4 pools of
   the PoolManager's index), each with its verdict, balances, liquidity, cardinality, proposed window and floor,
   manipulation cost and headroom, and the winner. **Run A15 (round-6 O3 / R1): if the change adds a basket or changes a
   basket's constituents (a three-constituent basket), the price-read gas cap rule in §3 applies: at or below about
   350,000 while such a basket is admitted; check the live `priceReadGasCap()` here and record it.** To propose a route change, edit **the temp config's**
   `quotes.<Q>.pricePools` and `maxDeviationBps` by hand to the proposed pools (the values from the table's rows:
   `twapWindow`, `minLiquidity`; never the committed config; **round 8 (T10): every quote's `minCrankRaw`, windows and floors must stay within AF-91's bands of the committed config's (2x, 2x, 4x; a new pool's window within 2x of the quote's committed primary; `isUsd`, `flags`, `admitAtDeploy` exact), or `verify_batch.py`, `price_pools.py` and `addon_batch.py` refuse the temp config; a value M accepts outside its band is named in the temp config's `_acceptOutOfBand` list, which every tool prints as a WARNING**), then `price_pools.py check --config <temp> --quote <Q>`
   (the registry's rules). **Record:** `$H`, the admission table (the whole `admission.<Q>` block of the measurements
   file), the proposed pools and the proposed band. Rules: 1 to 3 pools; the primary a TWAP; at most one v4 pool; never
   a v4 pool next to two TWAPs; every TWAP window ≥ 600 s; band 0 for one pool, in (0, 10,000] for more (25 bps is the
   committed two-TWAP band). **Run A19 (M, 2026-10-27; DR-C-110): every pool of the proposed route must pass M's
   concentration rule** (§6.4: (a) 7 days of history, (b) `hmin/fl` >= 0.25, (c) `top pos` <= 0.80; read the values, not
   the `A18` column); a pool that fails any of them is not proposed. **Record** the three values of each pool.
3. **M decides** (the table, the proposal, the band; the winner is advice, never a change by itself).
4. **The Safe `setPricePools` bundle, verified with `verify_batch.py`:** `python3 tools/deploy-config/price_pools.py
   bundle --config <temp> --quote <Q> --out docs/portal9/deploy/portal9-safe-bundle-price-pools-<Q>.json` (ONE Safe
   transaction, one call: `QuoteRegistry.setPricePools(<Q>, <pools>, <band>)`; `meta.name` `Portal 9 price pools <Q>
   (runbook 6.5)`), then §3.1 with `--config <temp>` on `anchors` and every signer's `verify`: `verify_batch.py` re-derives
   the call from the temp config and refuses unless the pools pass **the 1–3 pool rule, the primary is a TWAP, at most one
   v4 pool, and never a v4 pool next to two TWAPs** (and the window floor, the band rule, `minLiquidity` > 0, no
   duplicate), then the owners, threshold, nonce and SafeTx hash as for every batch. `setPricePools` clears the quote's
   shared bond price (R-QR-7): the next crank reads the new primary pool. **Run A21 (T4; Andrew's round 7): admitted on chain.** Pass
   `--rpc-url arc` to `price_pools.py check` and `bundle`: the registry's `admitted(<Q>)` decides (each prints `admitted,
   from the chain` or `from the config`), so **WETH or GBPA, once admitted by §6.4, gets its pool replaced here** (no
   `--admit`; the config's `admitAtDeploy` stays false, the deploy-time fact), and an admitted quote is never admitted
   twice. `verify_batch.py verify` (always on chain) refuses a 6.5 batch for a quote the registry does not admit and a
   6.4 batch for one it does. Offline, the config's `admitAtDeploy` decides, as before.
5. **The post-execution check and a keeper pass:** `cast call <QuoteRegistry> "pricePools(address)((address,bool,bytes32,address,bytes32,bool,uint8,uint32,uint128)[],uint16)" <Q> --rpc-url arc` (§6.4 step 3's signature, run A21) shows
   exactly the proposed pools and band; `priceUsd(<Q>)` is ok; then one keeper pass showing the new pool measured
   (`p9:price-liquidity:<Q>:<new id>` evaluated, inactive) and the alert of step 1 cleared.
6. **The same change applied to the tooling, in a follow-up PR:** `measure.py` `ROUTES[<Q>]` (and `maxDeviationBps`),
   `python3 tools/deploy-config/arc_constants.py --write-sol` (the regenerated `script/Portal9ArcConstants.sol`), the
   committed config re-measured **at the pin** for the record of what the tooling expects (`measure.py --head-block
   24004120 --write`, as run A12 did; after bundle 1 the deploy no longer reads it, AF-110), `test_arc_constants.py` and
   the runbook's §1 "Price sources". `script/` and `tools/deploy-config` are audited paths: the PR moves `$AUDIT`.

**After §6.7: the planned route changes (run A18, M's brief 2026-10-27; written before the deploy).** Once the Safe has
approved Aero's full-launch factory `0x7F83…9751` as an `AERO_LITE_TWAP` venue (§6.7, its post-execution check done),
four changes follow, **each its own Safe batch with its own measurement gate at that day's head** (steps 2–5 above):
a read-only re-measure on a temp config (`measure.py --config <temp> --block $H --no-head --write`), the admission
table's rows of every pool in the proposed route `eligible`, headroom at least 1.5, no `flags:` line naming the quote,
~~their `a18Rules` passing (M reads them while they are advisory, §6.4)~~ **M's concentration rule passing for every
pool of the proposed route** (run A19, DR-C-110, §6.4: (a), (b) at 0.25x, (c) at 80%; the columns stay advisory and the
`A18` column applies stricter defaults, so read the values), `remeasure.py routes`, the two TWAPs of a two-pool
route agreeing within the band at `$H` (their rows' `twapUsd`), `price_pools.py check`, then the batch built from the
temp config (`price_pools.py bundle`) and verified (`verify_batch.py`: offline the known venues, at `verify` the venue
approved on chain), its post-execution reads and a keeper pass. The temp config's rows on the new venue name
`"venue": "AERO_LITE_TWAP"`, `"factory": "0x7F83235643181E440433400a027618Cd50879751"`, the pool, and the table row's
`twapWindow` and `minLiquidity`. Steps 1 and 2 in either order; 3 and 4 when their gates pass.

| Step | Quote | The route after | Primary, and why (the bond rule above) | Batch |
|---|---|---|---|---|
| 1 | EURC | `[v3 0x6fd5F2fb831940DcD61A98c5B3aCB7D8C6f3bFc1, 0x7F83's EURC/USDC 0x6f57b4c22155cef09f17184c954f227ff0493742 (spacing 1)]`, band **25** | **The v3 pool**: it is EURC's committed, longest-lived pool (cardinality 1,000; 17.4x its floor at run A16b's head) on a venue that has not moved, and the bond refresh and bUSDC-EURC's basket bond read `pricePools[0]` only; `0x7F83`'s pool is deeper (about $426k at A16b's head) but days old, its liquidity just migrated and gauge-incentivised (it can move again). Re-order later, by this procedure, only when the `0x7F83` pool has 7 days of history, passes ~~run A18's rules~~ M's concentration rule (run A19) and has been the steadier of the two. **Run A19: this step waits until `0x6f57…` has no LP above 80% of its in-range liquidity (0.92 at A18's head), besides (a) and (b)**. The Zap whitelist (each basket constituent's primary) is unchanged. EURC is cross-checked on chain again (two TWAPs, band 25), and the keeper's TWAP guard drops EURC (a two-pool route needs none; AF-264) | `price_pools.py bundle --quote EURC` (runbook 6.5): one `setPricePools` |
| 2 | cirBTC | `[v3 0x82916bee18fCEF517B26C72d7Cb5F13694E1dB41, 0x7F83's cirBTC/USDC 0x86a68d86465bcf19779454e1b4d31368740503c7 (spacing 50)]`, band **25**: the Aero Lite second pool `0xd945…2782` replaced | **The v3 pool, unchanged**: the deepest and oldest cirBTC pool ($11.24M, 4.03x its floor at A16b's head); only the second pool moves, off the draining Aero Lite pool (1.055x at A16b's head). **Run A19 (M's rule): `0x86a6…` passes (c) (0.35 at A18's head) and needs (a) and (b) on the day** | `price_pools.py bundle --quote cirBTC` (6.5): one `setPricePools` |
| 3 | WETH | `[0x7F83's WETH/USDC 0xad5eea00214715cce97cdc4d0d13e9ee2b57eace (spacing 50)]`, band **0**: admitted (§6.4) | **The only pool**: WETH's committed Aero Lite pool `0x6F30…96FC` sat at 0.61x its floor at A16b's head, and `0x7F83`'s pool held about $471k; a one-pool quote's bond reads that pool. No basket uses WETH. The temp config's `quotes.WETH.pricePools` is that one row; its `minCrankRaw` the table's price (`ceil($1 / twapUsd)` in raw units). **Run A19 (M's rule): `0xad5e…` passes (c) (0.52 at A18's head) and needs (a) and (b) on the day** | `price_pools.py bundle --quote WETH --admit` (runbook 6.4): `admitQuote` + `setPricePools` |
| 4 | GBPA | `[0x7F83's GBPA/USDC 0xF343caBe8bF938a7E413824CAea37bFD7aFA9708 (spacing 1)]`, band **0**: admitted (§6.4) | **The only pool, and only once it passes ~~run A18's rules~~ M's concentration rule (run A19, DR-C-110)**: at least 7 days of history (it held only dust before block 27,957,486, so not before about 2026-11-03), the 7-day minimum of its window's harmonic liquidity ~~above the floor~~ at least 0.25x the floor, and no single position above 80% of its in-range liquidity (0.998 at A18's head) (run A16b: one manager-run position burned and re-minted every few blocks). Until then GBPA waits | `price_pools.py bundle --quote GBPA --admit` (6.4): `admitQuote` + `setPricePools` |

**The keeper at each step (run A19; keeper run B15, `ec677d77`).** Step 1 (EURC two-pool): the next route check drops
EURC's TWAP guard (`p9:twap-guard-venue:EURC` `dropped`: a two-pool route needs none) and `0x6f57…` becomes a route
pool, so its `p9:deeper-pool` resolves; from then a drained **v3 primary** is critical (`p9:price-liquidity`,
`primary: true`, `baskets` naming bUSDC-EURC), a drained `0x6f57…` warn while the v3 pool prices. Step 2 (cirBTC):
the same, with the v3 primary unchanged. Steps 3 and 4: §6.4's keeper paragraph (the quote's one pool is its primary;
its guard falls to other venues' pools).

`price_pools.py` builds each from a temp config whose pools sit on the post-deploy venue (tested,
`tools/deploy-config/test_price_pools.py` `A18PlannedRoutes`); after each, the follow-up PR of step 6 records it
(`measure.py` `ROUTES` for a route change; `NOT_AT_DEPLOY` keeps WETH and GBPA, the deploy-time fact).

**The primary-pool rule (run A17, 2026-10-27; run A16b's EURC finding, AF-252).** The bond path depends on the
primary pool. A two-pool quote whose primary pool (`pricePools[0]`) falls under its floor **still prices**: the
registry leaves out a pool under its floor (`_tokenPrice`, `contracts-portal9/src/ArgusV6QuoteRegistry.sol:425-446`),
so the other pool prices alone. **Its bond refresh fails:** `_refreshBond` reads `pricePools[0]` only (`:498-511`), so
`refreshBondPrice` returns not ok and the shared bond price ages, and so does every basket bond that uses the quote
(`_basketBond`, `:476-490`, stops at the first constituent that fails). Run A16b measured exactly this for EURC (its
Aero Lite primary at 0.044x its floor, its v3 pool at 17.4x) and bUSDC-EURC. **Rule: the primary is the route's most
stable pool** (the deepest and longest-lived, the least likely to drain), chosen at step 2 and stated in the record;
**when the primary drains** (its `p9:price-liquidity` or `p9:price-liquidity-warn`, a `remeasure.py routes` warning, or
a re-measure's flag), **re-order or replace the route promptly**: step 2's re-measure, M, and one `setPricePools` with
the healthy pool first (step 4), which also clears the shared bond price so the next refresh reads the new primary. Do
not wait for the other pool to drain too: until the change the quote's launches price but cannot refresh their bond.
At deploy only cirBTC has two pools (its primary the Uniswap v3 pool, 4.03x its floor at A16b's head; its Aero Lite
second pool 1.055x, its liquidity moving to `0x86a68d86465bcf19779454e1b4d31368740503c7` on `0x7F83`).
~~**The keeper (read at `1a29cae1`, run B14's record on `portal9/audit-final-1-keeper`, read only, AF-253):**
`p9:price-liquidity:<quote>:<pool>` is `warn`, not critical, while any other route pool of the quote is above its own
floor, whether or not the drained pool is the primary (`keeper/src/modules/p9/monitor.ts:795-805`, run B12 item 2), and
its note says another pool still prices the quote; the bond-refresh duty (`keeper/src/modules/p9/planner.ts`
`bondRefresh`, off by default, D-1) drops a refresh that simulates to `(0,false)` with no alert. So the keeper does
not page on a drained primary while the other pool prices: a keeper item for a later run, not changed here. Until then
the operator treats `p9:price-liquidity` on `pricePools[0]` of a two-pool quote as urgent.~~
**Run A19 (2026-10-27): the keeper pages on a drained primary since keeper run B15** (`f0145e80`; record `ec677d77`,
read with `git -C`; AF-253 DONE): `p9:price-liquidity:<quote>:<pool>` is **critical whenever the pool is the route's
primary** and under its floor, even while another pool prices the quote (payload `primary: true`, `bondRefresh`, the
admitted `baskets` whose composition includes the quote, or `basketsUnknown`); a non-primary pool keeps B12's rule;
and a bond refresh the keeper attempts that does not prove raises **`p9:bond-refresh-failed:<quote>`** (critical; in
the simulation or the receipt; resolved by the next proved refresh; never fires while the duty is off, its default at
deploy, D-1, so on deploy day the primary's `p9:price-liquidity` is the signal, checked every `routeCheckBlocks`). Either
critical alert is this rule's trigger: re-order or replace the route promptly (step 2 onwards).

### 6.6 Later Safe changes of `launchFee` and `treasuryBps` (run A15, 2026-10-26; Andrew's round-6 O5, O6)

Both are LineControl setters (Safe-only, instant; they apply to NEW launches only: the Portal snapshots both into each
launch's terms, `previewTerms`). The deploy sets `launchFee` **0** and `treasuryBps` **3,000** (§1 row 14; the preflight
refuses any other value at deploy; a change needs M's spec ruling first). For any later change, two rules from round 6:

1. **`setLaunchFee` above zero only with an unblocklisted fee router (O5).** The launch fee is a USDC transfer to the
   FeeRouter inside `launch`; if the router is on Circle's USDC blocklist, **every launch reverts** while the fee is above
   zero. Before raising the fee: `cast call 0x3600000000000000000000000000000000000000 "isBlacklisted(address)(bool)"
   <line.FeeRouter> --rpc-url arc` must print `false`; and if the router is ever blocklisted while the fee is above zero,
   the Safe's immediate remedy is `setLaunchFee(0)` (the Portal's router wiring is one-shot, R-POR-11, so "moving the
   router" means a new line deployment: M's decision, not a Safe transaction). The keeper's `p9:ar-5` alert names a
   blocklisted router leg (keeper run B13). The
   spec's AR-5 row gets this case at the next bump (R9). The contract's bound: `MAX_LAUNCH_FEE` 50 USDC.
2. **Keep `treasuryBps` above zero (O6).** At zero, with a launch whose allocation puts 100% of the fee into the
   dividends lane, every fee a trader pays comes back to holders, so a holder's wash trading becomes free: the treasury
   share is what makes it cost something. The contract allows [0, 7,000] (`MAX_TREASURY_BPS`); the line's 3,000 stands,
   and the Safe never sets 0.

Each change is one Safe transaction, verified as every batch (§3.1), recorded in the deploy session log with the reason
and the live value read back (`launchFee()`, `treasuryBps()`); `CheckPortal9` compares both with the config, so a change
outside the config makes the checker report a mismatch until the config and `$AUDIT` follow (§6.5 step 6's rule).

### 6.7 Approving a price venue after deploy (run A18, M's brief 2026-10-27; AF-255)

**Run A21 (M, 2026-10-30; DR-C-113): this procedure runs on deploy day as 12.11b** (§3, §6), right after 12.11a, at the
manifest's `priceVenue.safeTxNonce` (14): its evidence (step 1), M's decision (step 2: taken, 2026-10-30), the batch
(step 3), the post-execution check (step 4) and the keeper note (step 5) are 12.11b's. The route changes (step 6, §6.5
"After §6.7") stay after the deploy, each on its own day with its own gate. The record below (step 3's `N`) is
`priceVenue.safeTxNonce`, not a fresh `nonce()` read.

**M decides; the Safe executes; no tool sends a transaction.** A venue here is a factory in
`tools/deploy-config/arc_constants.py` `KNOWN_VENUES` with stage `POST_DEPLOY`: today only **Aero's full-launch CL
factory `0x7F83235643181E440433400a027618Cd50879751`** (Slipstream v1.1.0, created at block 27,050,844; kind
`AERO_LITE_TWAP`, read by the deployed `ArgusV6AeroLiteTwapReader`, so no `src/` change and no new reader: the registry
keys venues by factory address, `setPriceVenue(factory, kind, approved)`, `contracts-portal9/src/ArgusV6QuoteRegistry.sol:301-307`).
Bundle 1 never approves it: the preflight, `verify_batch.py`'s configure re-derivation and the forge gate refuse it
there (run A18 item 2). Until this procedure has run, no pool on it can be registered (`setPricePools` reverts
`VenueNotApproved`) and the keeper's guard never chooses one (it reads `priceVenues`, AF-274).

**What opens it, and what to expect at deploy (run A19, 2026-10-27; keeper run B15 `340877e1`, record `ec677d77`,
read with `git -C`).** The keeper's **`p9:deeper-pool-unapproved:<quote>:<pool>`** (warn, informational): a pool on a
venue in the keeper's monitor file that the registry has not approved, verified and valued as a candidate would be,
holding more dollars than the route's weakest pool, naming the venue. It is M's prompt to consider this procedure; it
never pages critical and never changes a route. **Expected from the first route check after the deploy, not a fault:**
`p9:deeper-pool-unapproved:EURC:0x6f57b4c22155cef09f17184c954f227ff0493742` (about $426k at A16b's head against EURC's v3
route pool, about $97k), and `p9:deeper-pool-unapproved:cirBTC:0x86a68d86465bcf19779454e1b4d31368740503c7` (about $481k)
if it holds more than cirBTC's Aero Lite second pool. Both stay active until this procedure's batch executes; the
next route check after it resolves them (step 5). WETH and GBPA are not admitted at deploy, so no route check runs for
them and nothing names their `0x7F83` pools: their step is §6.4, opened by M after this procedure and §3.2's re-measure.

1. **The evidence, each recorded in the deploy session log** (read-only; `$QR` as in §6.4):
   ```bash
   NEW=0x7F83235643181E440433400a027618Cd50879751; REG=0xCe44907DC45D3BFa3f5f6035B0e6E8B22D780A42
   cast call $REG "isTargetFactoryApproved(address)(bool)" $NEW --rpc-url arc        # true: Aero's own FactoryRegistry
   cast call $NEW "owner()(address)" --rpc-url arc      # 0x42255e3C2d0b71a0b006243148fdF1a71d054cE0 (Aero's 3-of-7 Safe,
   cast call $NEW "voter()(address)" --rpc-url arc      #   Aero Lite's owner too); voter 0x382409fad8503FbCdbB27A4211551fa03e884078
   python3 tools/deploy-config/venues.py evidence --factory $NEW --rpc-url arc
   #   the factory's runtime code hash, poolImplementation() (0x1642634C8CB1C9f1B84c9a1a08534F8c3F4E89f8), its code hash,
   #   the EIP-1167 clone code every pool holds, tickSpacings() (1, 10, 50, 100, 150, 200, 250), each against the pins
   #   (arc_constants KNOWN_VENUES, read at block 28,173,121): "evidence: MATCHES every pin"
   ```
   and **the published deployment** (dromos-labs/metadex-slipstream-public, `deployment-addresses/cl-arc.json` at commit
   `cf1ae46f81`: `clFactory` is `0x7F83…9751`) and **the bytecode check** of the pool implementation against Aero's
   published source (run A18 item 5: `audit/P9_AUDIT_FINAL_CHANGES.md` AF-261 and the §4.21 row for item 5). **Stop** if
   `evidence` names a difference (the factory or its implementation changed since the pins): M decides, and the pins
   are re-measured in a PR first (`KNOWN_VENUES`, `--write-sol`; an audited path).
2. **M decides** (the evidence above; recorded with the date).
3. **One Safe batch, verified before signing** (§3.1):
   ```bash
   python3 tools/deploy-config/venues.py bundle --factory $NEW --out docs/portal9/deploy/portal9-safe-bundle-price-venue-AERO_CL.json
   #   ONE Safe transaction, ONE call, to the predicted QuoteRegistry (.line.QuoteRegistry):
   #   setPriceVenue(0x7F83235643181E440433400a027618Cd50879751, bytes32("AERO_LITE_TWAP"), true)
   #   meta.name `Portal 9 price venue approve AERO_CL (runbook 6.7)`
   N=$(cast call "$SAFE" "nonce()(uint256)" --rpc-url arc | cut -d' ' -f1)
   python3 tools/deploy-config/verify_batch.py anchors --bundle docs/portal9/deploy/portal9-safe-bundle-price-venue-AERO_CL.json \
     --nonce "$N" --out "$TMPDIR/venue-anchors.json"
   # each signer: verify re-derives the one call from the known list (it refuses any other factory, kind, flag or target,
   # and a DEPLOY venue), re-reads the venue's pins on chain, then the owners, threshold, nonce and the SafeTx hash
   python3 tools/deploy-config/verify_batch.py verify --bundle docs/portal9/deploy/portal9-safe-bundle-price-venue-AERO_CL.json \
     --nonce "$N" --anchors <the sheet, out of band> --safe-tx <the Safe UI's proposal> --rpc-url arc
   ```
4. **The post-execution check** (read-only; nothing is sent; record each):
   ```bash
   cast call $QR "priceVenues(address)(bool,bytes32)" $NEW --rpc-url arc
   #   (true, 0x4145524f5f4c4954455f54574150000000000000000000000000000000000000) = (true, bytes32("AERO_LITE_TWAP"))
   python3 tools/deploy-config/venues.py post-check --factory $NEW --rpc-url arc --quote EURC \
     --pool 0x6f57b4c22155cef09f17184c954f227ff0493742 --twap-window <a window the pool serves> --min-liquidity 1
   #   setPricePools(EURC, [that pool on the new venue], 0) passes in an eth_call from the Safe: the registry's
   #   _validatePool and the reader's confirm(factory, spec) accept a pool on the venue (no route changes)
   ```
   No route changes here: every quote keeps pricing from its registered pools until a §6.5 / §6.4 batch moves it.
5. **The keeper's monitor file** (`p9MonitorFile`; Potato's deploy input, Q-17; a keeper change, not this repo's;
   `audit/P9_AUDIT_FINAL_CHANGES.md` §4.21 item 7): a second `cl` entry in `priceFactories`, beside Aero Lite's:
   ```json
   { "factory": "0x7F83235643181E440433400a027618Cd50879751", "kind": "cl", "tiers": [1, 10, 50, 100, 150, 200, 250] }
   ```
   and **no new reader binding**: `readers` is keyed by the reader the registry binds to a venue KIND
   (`priceReader(kind)`), and the AERO_LITE_TWAP kind keeps `ArgusV6AeroLiteTwapReader` (its `{ "mode": "v3" }` entry
   covers both factories). The keeper at `1a29cae1` accepts two `cl` entries (it refuses only two entries naming the same
   address, `duplicate price factory`, `keeper/src/modules/p9/monitor-runtime.ts:97`; tiers 1 to 100 values below
   2^23), probes every entry at every tier (`getPool(token0, token1, int24)`, `:107-131`), and checks each candidate in
   `StandardLiquidityMonitor.alternatives` (`monitor-liquidity.ts`: the venue approved in `priceVenues` with a reader bound
   to its kind, the pool's `factory()` equal to the entry's, `getPool` confirming it): a factory the registry has not
   approved yields no candidate, so the entry may go in before this batch executes. ~~Then a restart;~~ `/status` lists
   `0x7F83`'s pools among each quote's route candidates (`p9:deeper-pool`, `p9:route-thin`) and the TWAP guard's
   candidates (AF-264, AF-274). **Run A19 (2026-10-27): keeper run B15 (`340877e1`) puts this entry in
   `deploy/p9-monitor.json.example` as a production value, so the production `p9MonitorFile` carries it from the
   deploy** (copy it from the example; Q-17), and before this batch its pools raise only
   `p9:deeper-pool-unapproved` (above). **No restart:** `priceVenues` is read at every route check, so within one
   `routeCheckBlocks` (about 5 min) after the batch executes the keeper (record each): resolves
   `p9:deeper-pool-unapproved` for EURC's and cirBTC's pools, makes them `p9:deeper-pool` / `p9:route-thin`
   candidates, and switches EURC's TWAP guard from its v4-only choice (`0xeb0f…d1ae`) to `0x6f57…3742`
   (`p9:twap-guard-venue:EURC` `switched`, "a better class qualified"; AF-264). ARGUS and XAUM are unchanged (no pool on
   `0x7F83`). A de-approval takes them out again at the next route check.
6. **Then the planned route changes** (§6.5, "After §6.7"), each its own Safe batch with its own measurement gate.
   **Run A19 (M, 2026-10-27; DR-C-110): the venue approval itself moves no route, so M's concentration rule (§6.4) does
   not gate this batch; it gates each route change that follows**, pool by pool. At A18's head every `0x7F83` pool was
   under 7 days old (so (a) and (b) fail until it is), and EURC's and GBPA's pools fail (c) as well (§6.4's table).

**The venues considered (run A20, M's decision 2026-10-28; register DR-C-111).** Approved after the deploy by this
procedure: **Aero's `0x7F83` only.** **Considered and declined: Archery v3** (`0xc481038c013fe96f38ce7a2dc417b2b1b78b16a4`,
run A19's read below). M's reasons: one EOA owns the factory and both fee-manager roles; Archery publishes no source and
no audit, so its bytecode cannot be checked against source as Aero's was (run A18 item 5); its oracle reaches only
659 s, so a 5% move over 600 s costs about $4.6k, under the $10,000 target (AF-322); and its WETH positions' holders
are unknown. **No Archery venue, pool or keeper entry is proposed, built or approved.** WETH is admitted after the deploy
on Aero's `0xad5e…` alone (§6.4; §6.5's "After §6.7" row 3, band 0). **M revisits it only if all of these hold:**
(1) Archery publishes source that matches the deployed bytecode (the factory, the pool implementation and the clone,
immutables masked); (2) the factory's owner and both fee-manager roles (`swapFeeManager`, `unstakedFeeManager`) have
moved to a multisig or a timelock; (3) the pool's oracle cardinality is raised so that its window's 5%-move cost meets
`TARGET_COST_USD` ($10,000); (4) the pool passes M's concentration rule (DR-C-110, §6.4) on the day. Even then adding it
is an audited change (AF-324's list) and M's decision first.

**~~Another CL venue on Arc, not known to the tooling~~ Declined by M, 2026-10-28 (above): Archery v3 (run A19, read-only at 28,229,236; AF-316…AF-324).**
Archery's factory `0xc481038c013fe96f38ce7a2dc417b2b1b78b16a4` is a Velodrome Slipstream v1 fork (6-field `slot0`,
`getPool(…, int24 tickSpacing)`; not a Uniswap v3 fork), owned by one EOA, with no published source or audit. The
deployed `ArgusV6AeroLiteTwapReader` reads its pools exactly, so it could be approved as an `AERO_LITE_TWAP` venue
(never `UNI_V3_TWAP`: that reader reverts on them) with no `src/` change. Its WETH/USDC pool `0x072c…4dc7` (about $193k,
33.9 days old) and cirBTC/USDC pool `0x9485…f562` (about $227k) pass M's concentration rule; its EURC/USDC pool fails
it; its oracle caps windows at 659 s. ~~A candidate second pool for WETH, `[0x7F83 0xad5e… primary, Archery 0x072c…]`,
band 25.~~ (Run A20: not a candidate; M declined it.) **It is not a known venue:** `venues.py` refuses it, and adding it (pins, a fork test, a bytecode check, this
batch, the keeper's monitor-file entry) is an audited change for a later run, ~~M's decision first~~ only after the four
revisit conditions above hold and M decides (AF-323, AF-324; run A20, DR-C-111).

**Not this procedure: LineControl's DEX factories (run A19, AF-326).** A price venue (`QuoteRegistry.priceVenues`) is not a
`LineControl.dexFactories` entry (R-LC-3, the add-only list `markPool` reads to exclude a launch token's DEX pools from
dividends, R-TOK-5). Approving `0x7F83` here does not let `markPool` mark a launch token's pool on it; that needs
`LineControl.addDexFactory(0x7F83…, CL_TICKSPACING)`, ~~for which no batch tool exists yet (AF-326: M's decision, an
audited change)~~ **step 12.11a since run A20 (M, 2026-10-28, DR-C-112): one Safe transaction by hand right after the
unpause, `kind` 2, with its checklist (§6)**, so it is done before this procedure runs.

**Withdrawing a venue** (`setPriceVenue(factory, kind, false)`; any known venue): `venues.py bundle --factory <F>
--withdraw --rpc-url arc --out …` first reads, on chain, every config quote the registry admits and its live
`pricePools` (a TWAP pool's venue is its `factory()`, a current-price-only pool's the PoolManager it names), and
**refuses while any live route uses the venue**: the registry keeps pricing a pool on a withdrawn venue (a withdrawal
stops new registrations only, R-QR-3), so a withdrawal under a live route would leave a route that can never be
re-registered; re-point the route first (§6.5). `meta.name` `Portal 9 price venue withdraw <KEY> (runbook 6.7)`;
`verify_batch.py` re-reads the live routes at `anchors` (which then needs `--rpc-url arc`) and at every signer's
`verify`.

**After execution, the record:** the runbook notes here the date, the Safe nonce and the transaction hash; the tooling
keeps `0x7F83`'s stage `POST_DEPLOY` (the deploy-time fact; bundle 1 and the gate never send it) and the pins as
measured.

### 6.8 Adding a v4 quote (the add-on) (run A23, M's decisions of 2026-11-01 and 2026-11-02; register DR-C-115)

**Never on deploy day.** Nothing here starts before 12.11b has executed and 12.13 has passed; deploy day, the canary manifest and every
nonce in it are unchanged. `verify_batch.py` refuses an add-on batch at a nonce inside the deploy's plan, while `nonce()` is below the
manifest's `priceVenue.nonceAfter` (15), and while launches are paused. **Round 8 (T9): those three let a Safe Reject at nonce 14 in
place of 12.11b through. Now `verify_batch.py` (every add-on batch) and `tools/portal9-broadcast addon-deploy` also refuse unless
`QuoteRegistry.priceVenues(0x7F83235643181E440433400a027618Cd50879751)` is (true, `AERO_LITE_TWAP`) on chain (the factory pinned in
`arc_constants`, never the manifest's) and the 12.13 sign-off record exists and is bound to this manifest (§6.2, `acceptance.py`).** **M decides each step; the Safe executes; no tool sends a Safe
transaction.** The contracts and the reasons: `docs/portal9/addon/ADDON_CONTRACTS.md`. Rehearsed in §9 (A23).

**Which model for which token (DR-C-115):**

| Token | Model | Note |
|---|---|---|
| A real asset on a v4 pool with USDC (a stock-like token, WETH) | **M3**, `V4_RECORDED_TWAP` | hookless key, band ceiling `hi / lo` ≤ 4 |
| An Argus token (a Portal 9 launch) | **M1** at launch, `SAFE_SET_PRICE`. M3 only opt-in per token, after ~~the external auditor's view~~ **the next review round's view (round 8: no external audit)** (AF-350) | hooked key, ceiling `hi / lo` ≤ 2 |
| A Portal 7 or 8 token | **M1 only** | the tools and `setNamedHook` refuse their hooks |

**Every batch, the same way (§3.1):** build it with the command shown, from a temp config `C` (the deploy config plus an `addon` block,
`tools/deploy-config/README.md`, "The v4 quote add-on's Safe batches"; `quotes` stay the committed ones, a new asset goes in `addon.assets`), then

```bash
python3 tools/deploy-config/verify_batch.py anchors --bundle B.json --nonce N --config C --canary-manifest docs/portal9/deploy/portal9-canary-manifest.json --rpc-url arc --out B.anchors.json
# M sends the sheet's hash out of band; each signer, before signing:
python3 tools/deploy-config/verify_batch.py verify  --bundle B.json --nonce N --config C --canary-manifest docs/portal9/deploy/portal9-canary-manifest.json --anchors B.anchors.json --safe-tx <the Safe UI's JSON> --rpc-url arc
```

**Round 8 (T11): `--canary-manifest` is needed with a temp config** (the tools find a manifest only beside a config named `portal9-deploy-config<variant>.json`; without it every add-on batch was refused and the scan stopped). The four lines fixed in round 8: these two, the scan below, and the `bundle` lines that lacked `--out` (and `--rpc-url` where the op reads the chain); `test_runbook.py` parses every §6.8 command with its tool's own argument parser. One call per Safe transaction: each step below is one signature, at the next nonce (`nonce()`, first 15). **After each step:**

```bash
tools/portal9-deploy check --stage post-unpause --after addon --addon-config C --safe-nonce <nonce() now> --rpc-url arc
python3 tools/portal9-eventscan/eventscan.py --stage post-unpause --after addon --config C --canary-manifest docs/portal9/deploy/portal9-canary-manifest.json --from-block <stage A's block> --to-block <now> --rpc-url arc
```

Both must pass: `check` 0 mismatches (**round 8, T12: and `add-on routes: N checked ..., 0 mismatches`: every route of C onto the add-on, read on chain, is C's, with its feed and band or its unexpired Safe price**), the scan `CLEAN`. They read the add-on's predicted file and the config's `addon` block, so a step outside C shows as `EXTRA`.

#### A. The add-on's deploy (once)

Inputs (§1 row 19): `addresses.safe` set, the line deployed. Not a Safe step: the deployer's wallet, as stage A. The clean clone at `$AUDIT` (the audit scope includes the add-on, AF-48; round 8: AF-48 is closed, `$AUDIT` is §1 row 16's, and a changed add-on needs the next review round first).

```bash
tools/portal9-addon-deploy predict --production     # writes docs/portal9/addon/addon-config.json and addon-predicted-addresses.json from the line's files; commit them
tools/portal9-broadcast addon-deploy --rpc-url arc --sender <deployer> (--ledger | --trezor | --account NAME) --simulate
# read the simulation; then the same line without --simulate (it simulates again first, and a failed simulation sends nothing):
tools/portal9-broadcast addon-deploy --rpc-url arc --sender <deployer> (--ledger | --trezor | --account NAME)
```

**The deploy key signs it (§1 row 5; round 8, T17): 4 transactions, ~~3,674,598 gas in the rehearsal, each sent with an explicit limit (5,386,248 together)~~ (2026-11-08, the re-test round 9 rehearsal at `675734cb`, after round 8 moved the add-on) 3,914,857 gas, each sent with an explicit limit (5,733,068 together, inside §1 row 5's 6M top-up); check its USDC balance covers the limits before `--simulate`.** Stage A's gates apply: hardware wallet or keystore only, no raw key in the environment, `--sender` the deployer, a production config with the
approved hash, the frozen builds of both projects, `$AUDIT`, Arc's known values, an official RPC, the Safe's creation, both predicted files recomputed.
**It reads `Portal.quoteRegistry()` on chain and refuses before stage B.** Each address must hold the predicted file's runtime hash afterwards
(`venues.py evidence` reads them). The Safe's `nonce()` does not move. Rerunning after a partial broadcast skips what is there.

#### B. Enabling the add-on (once; five Safe transactions)

| Step | Build | Call | After it |
|---|---|---|---|
| 1 | `addon_batch.py bundle --op set-reader --subject V4_RECORDED_TWAP --config C --out B.json` | `QuoteRegistry.setPriceReader("V4_RECORDED_TWAP", recordedReader)`. **The reader is reserved line-wide for good** | `check`, scan |
| 2 | `venues.py bundle --factory <recorder> --config C --out B.json` | `setPriceVenue(recorder, "V4_RECORDED_TWAP", true)` | `venues.py evidence --factory <recorder> --config C --rpc-url arc` prints `MATCHES every pin`; `check`, scan |
| 3 | `addon_batch.py bundle --op set-reader --subject SAFE_SET_PRICE --config C --out B.json` | `setPriceReader("SAFE_SET_PRICE", safeReader)` | `check`, scan |
| 4 | `venues.py bundle --factory <feed> --config C --out B.json` | `setPriceVenue(feed, "SAFE_SET_PRICE", true)` | `venues.py evidence --factory <feed> …`; `check`, scan |
| 5 | `addon_batch.py bundle --op keeper --subject <addon keeper> --config C --out B.json` | `recorder.setKeeper(<addon keeper>, true)`; the address must be `addon.keeper` in C, and true in `addon.keepers` | `cast call <recorder> "isKeeper(address)(bool)" <addon keeper> --rpc-url arc` prints `true`; `check`, scan |

#### C. The keeper goes in BEFORE the first `addFeed` (keeper run B18, found item 12)

`addFeed` stores the feed's first sample. A feed the keeper is not yet feeding ages from that moment, and its 7 days have a gap. So, after step 5 and before any step D1:

1. **A dedicated key** (§1 row 20): `operations.json` `wallets[]` gains the address with **role `addon`**: that lane only pokes, takes no crank work, and is topped up like a crank wallet. Its keystore on the keeper's host.
2. **`p9.yaml` `params.addon`:** `recorder`, `keeper` (the key above), `feeds` (`all` with `fromBlock` the recorder's deployment block, or a list of assets), `maxDevTicks` 20. **Editing `p9.yaml` needs a keeper restart;** `addFeed` itself does not, as the duty polls. **The feeding duty runs on the paid node, not the official host** (M, 2026-11-02).
3. **`send.json` `modules.addon: true`** (needs `send: true`, `KEEPER_SEND=1`, and the crank's `send: true`). `modules.p9` does not apply, so feeding can run with the cranks off.
4. **The monitor file:** `readers` gains `{ "mode": "recorded", "recorder": … }` and `{ "mode": "safe", "feed": … }`, and `addon` its `m1Pools` and `m1DivergenceWarnBps` (M's band, no default) for any M1 asset.
5. `handoff-check` (full, `--post-deploy`): an `addon` keeper passes, a crank wallet warns on stderr, a holder or the hub is refused. `/status` shows `addon.feeds[]`. **`p9:addon-keeper-mismatch` (critical) until this is right:** the duty sends nothing.

#### D. An asset on M3: `addFeed`, 7 days, `setBand`, then admit and route

1. **Only for a hook the recorder must name** (rare; never Portal 7/8): `addon_batch.py bundle --op named-hook --subject <hook> --config C --out B.json`.
2. **`addFeed`:** `addon_batch.py bundle --op add-feed --subject <asset> --config C --rpc-url arc --out B.json`, from `addon.assets.<asset>.feed`: the full key, the defaults **30 s, 150 s, 10 samples**, and `minLiquidity`. The tools refuse the contracts' floors, `WindowTooThin`, a key without the asset or with another counter, and a hook off the allowlist. A Portal 9 launch's own TaxHook passes (read from `Portal.launches(asset).hook`) only under DR-C-115's opt-in.
3. **7 days of samples (DR-C-110 (a), as amended).** The keeper feeds; a quote cannot price yet (`BandNotSet`). `p9:addon-feed-stale:<asset>` warns on a gap (it stays a warning until a route exists). Then, read-only: `python3 tools/deploy-config/measure.py --recorded-route <asset> --recorder <recorder> --portal <portal> --rpc-url arc` must show **(a)** 7 days of the recorder's samples, **(b)** the sampled harmonic liquidity's minimum ≥ 0.25 × the floor, **(c)** no position above 80%, a Portal 9 locker's position exempt. On a hooked pool it also prints design §5.2's no-arbitrage push cost. Advisory, as DR-C-110; M reads it.
4. **`setBand`:** `addon_batch.py bundle --op set-band --subject <asset> --config C --rpc-url arc --out B.json`, `addon.assets.<asset>.band`. **`hi / lo` ≤ 4 on a hookless key, ≤ 2 on a hooked one** (M, 2026-11-02), by the key read on chain; set around the 7-day range of 600-s means. `post-check` then: `venues.py post-check --factory <recorder> --config C --rpc-url arc --quote <asset> --pool <asset> --twap-window 600 --min-liquidity <n>` passes.
5. **Admit and route, one Safe transaction, two calls:** `python3 tools/deploy-config/price_pools.py bundle --config C --quote <asset> --admit --rpc-url arc --out B.json` (`admitQuote`, then `setPricePools` with `{factory: recorder, pool: asset, v4Key: 0, twapWindow: 600, minLiquidity}`, band 0 alone). Without `--admit` for an admitted quote.
6. **Read back:** `cast call <qr> "priceUsd(address)(uint256,uint256,bool)" <asset> --rpc-url arc` prints a price inside the band and `true`. If a placeholder `minCrankRaw` was used: `setMinCrankRaw` to $1 of the asset. Restart nothing: the monitor's `quotes` stream sees the admission.

#### E. An asset on M1: `setPrice`, then admit and route

1. **`setPrice`:** `addon_batch.py bundle --op set-price --subject <asset> --config C --rpc-url arc --out B.json`, `addon.assets.<asset>.price` (`priceUsd1e18`, `expiry`). Refused: an expiry at or before now or beyond the feed's maximum (7 days), a change above 50% of the last price unless the batch carries `overrideMaxChange` true (a WARNING at every step). **Nothing checks a Safe price against a market:** the signers do.
2. **Admit and route:** `price_pools.py bundle --config C --quote <asset> --admit --rpc-url arc --out B.json` (`{factory: feed, pool: asset, v4Key: 0, twapWindow: 0, minLiquidity: 1}`).
3. **Read back:** `priceUsd(asset)` prints exactly the Safe's price and `true`.
4. **`set-price` again before each expiry.** `p9:addon-m1-expiring:<asset>` warns within 24 h and is critical once expired or cleared. An expired quote refuses new launches; existing launches keep trading.

#### F. Moving a quote between M1 and M3

`setPricePools` moves it; `priceSourceHash` changes, so a launch signed against the old terms re-previews, and the shared bond price is cleared.

- **M1 → M3:** D1–D4 (the route stays on M1 throughout; `confirm` refuses until the feed covers the window and has a band), then `price_pools.py bundle --config C --quote <asset> --rpc-url arc --out B.json` with the recorded pool. For an Argus token this is the opt-in: AF-350 first.
- **M3 → M1:** E1, then `price_pools.py bundle` with the Safe price pool, then optionally G.

#### G. Removing a feed

`addon_batch.py bundle --op remove-feed --subject <asset> --config C --out B.json` (`addon.assets.<asset>.removeFeed` true). **The recorder refuses while a live route reads the feed:** re-point the route first (F). A later `addFeed` starts a new ring and a new 7 days. A venue's withdrawal: §6.7's, and it sees only the assets its config lists.

#### H. Incidents

| Alert | What it means | What to do |
|---|---|---|
| `p9:addon-feed-stale:<asset>` warn, then **critical** at `maxAge` with a route | The keeper has missed slots. At `maxAge` the reader refuses `Stale`: new launches on the quote refuse `PriceUnavailable`, existing launches keep trading | The keeper's wallet balance, `send.json` `modules.addon`, `p9:addon-poke-skip-run:<asset>`, the paid node. No Safe step: the next stored samples recover it (`minSamples` inside the window) |
| `p9:addon-unreadable:<asset>:OutsideBand`, `p9:addon-band-edge:<asset>` | The recorded price is past, or within 20% of the width of, a band edge | **Decide first whether the market moved or the pool was pushed.** If the market: `set-band` around the new range, inside the ceiling. If pushed: leave it refusing. Do not widen a hooked band past 2 |
| `p9:addon-unreadable:<asset>:LiquidityBelowFloor`, `…:WindowLiquidityBelowFloor` | The pool's liquidity is under the floor, now or over the window. After depth returns, reads refuse for up to nearly a window | `set-feed-params` only with M's decision. A drained pool is a reason to move the quote (F), not to lower the floor |
| `p9:addon-m1-expiring:<asset>` | §E4 | `set-price` |
| A wrong Safe price | | ~~**`clearPrice`:** `addon_batch.py bundle --op clear-price --subject <asset> --config C --out B.json` (`addon.assets.<asset>.clearPrice` true): the reader refuses from then on. A stored bond price can outlive it by about 10 minutes (`ADDON_CONTRACTS.md` §2.3)~~ **Round 8 (C3): never `clearPrice` alone. Correct it or stop it in ONE Safe transaction, §H.1 below** |
| `p9:addon-keeper-mismatch` | `recorder.isKeeper` false, or no keystore here | Step 5 or §C |

#### H.1 A wrong Safe price: correct it, or stop it, in one Safe transaction (round 8, C3)

**Why one transaction.** The registry stores a bond price per quote. After `clearPrice` alone, that stored price, the wrong
one, still serves the bonded latch for up to 119 blocks (about 1 minute) and a launch's bond level for up to 1,199 blocks
(about 10 minutes), and the Safe has no call that purges it. Two calls in the same Safe transaction (MultiSendCallOnly)
leave no block in between:

- **To correct the price** (the market is fine, the number was wrong): `feed.setPrice(asset, corrected, expiry, override)`
  then `QuoteRegistry.refreshBondPrice(asset)`, which stores the corrected price as the bond price at once. In C:
  `addon.assets.<asset>.price` = the corrected `priceUsd1e18` and `expiry` (and `overrideMaxChange` true if the change is
  above 50% of the last price set: a WARNING at every step), `clearPrice` absent. The feed keeps the last price set
  through `clearPrice` (`baselineOf`, round 8 C2), so a correction after a stop is compared with the stopped price; and
  without the flag it takes one change per block, so the tool refuses a baseline set in the head block (rebuild a block
  later).

  ```bash
  python3 tools/deploy-config/addon_batch.py bundle --op correct-price --subject <asset> --config C --rpc-url arc --out B.json
  ```

- **To stop the quote pricing** (no price is right now): `QuoteRegistry.setPricePools(asset, the same spec)` then
  `feed.clearPrice(asset)`. Re-setting the route unchanged clears the shared bond price (§F); the clear then makes the
  reader refuse, so new launches on the quote refuse `PriceUnavailable` and existing launches keep trading. In C:
  `addon.assets.<asset>.clearPrice` true and the quote's route exactly as it is on chain (the tool reads
  `pricePools(asset)` and refuses any difference: this is not a route change).

  ```bash
  python3 tools/deploy-config/addon_batch.py bundle --op stop-price --subject <asset> --config C --rpc-url arc --out B.json
  ```

Then, as every batch: `verify_batch.py anchors` / `verify` (§3.1; `verify` simulates each of the two calls from the Safe
when the batch is the Safe's next transaction), the Safe, `check` and the scan. Read back: correct, `priceUsd(asset)`
prints the corrected price and `true`; stop, `priceUsd(asset)` prints `false`. A later restart
of the quote is §E (a new `set-price`, which needs `clearPrice` absent from C). Both ops refuse a quote whose route is not
on the Safe feed, and they need `--rpc-url` (the route and the price are read on chain).

## 7. Portal 1–8 treasury forwarding into the router (A4)

- **What the spec requires.** R-FR-1: the FeeRouter receives "forwarded funds from the Portal 1–7 treasury EOA and the
  Portal 8 treasury Safe". §8.4: this forwarding is "a **manual or Safe action** with the owners' keys, not a keeper
  duty". §11 lists it under Portal 8 ops: "A4 forwarding plus the manual 80/20 split".
- **Owner rules for the Portal 8 treasury Safe `0x1D79DF4e2e8BF1847e9a07bBAa9aEd67EA09767f` (Tooling D1 DEPLOY-5..8,
  M 2026-10-08):**
  1. It is **never Portal 9's team or buyback wallet**: the preflight and the forge gate (`_requireNonNull`, every entry
     point) refuse it in `addresses.teamWallet` or `addresses.buybackWallet`. The Portal 9 team Safe address stays
     `null` until Potato supplies it.
  2. **A4 forwards only its non-USDC tokens** into the FeeRouter. Its USDC (and `0x3600`, the same balance) stays.
  3. **The canary (step 12.1) is funded from a named wallet that is not `0x1D79`**: name it in the deploy session log
     before 12.1; §6.1's return loop stops if the funder is `0x1D79`.
  4. **Any batch that spends from `0x1D79` starts with `split()`** (the treasury add-on's split, as its first call).
  5. **Pending (open item):** a wallet with the **treasury add-on** enabled is refused as the team or buyback wallet too,
     once Potato supplies the add-on's full address (partial `0x2b02…500D`) and type (module or guard). The config
     field `addresses.treasuryAddOn` is `null` until then; no check reads it yet.
- **It is a post-deploy step, not a deploy step and not a gate** for the unpause; §10 does not list it. Do it after
  12.11. The preflight does not check its inputs (§1 row 18).
- **The source wallets (found in the repo, 2026-10-06 (g); confirm them live before sending anything):**

  | Source | Address | Evidence | Missing (Potato) |
  |---|---|---|---|
  | Portal 1–7 treasury EOA | `0x934DEA9Ab179De155db10519aA89a8C418C50705` | `contracts-ark/DEPLOYED.md:1563` ("is an EOA (code `0x`, re-read 2026-09-09)"); every `treasury` row in `DEPLOYED.md` (lines 18, 108, 378, 582, 668, 720, 1010, 1106); `freeze-portal5.json:386`, `freeze-portal6.json:375`, `freeze-portal7.json:513` (`ARGUS_V4_HOOKED_TREASURY`, "Immutable, no setter") | who holds its key |
  | Portal 8 treasury Safe | `0x1D79DF4e2e8BF1847e9a07bBAa9aEd67EA09767f` | `docs/portal9/PORTAL9_P0_REPORT.md:164` ("the 3-of-4 **Safe** … (`Portal.treasury()` live)"); Portal 8 = `ArgusV5Portal` `0xeed7559B8A6ABf64427dc41Cb5cc6400109C5D93` (`portal8-baseline/MATCH_REPORT.md:9`), `treasury` an immutable (`ArgusV5Portal.sol:125` in its std-json) | which person holds each owner key |

  **Observed live (read-only, 2026-10-06 (h), block 24,639,000, 23:35:27 UTC; identical on `https://5042.rpc.thirdweb.com`
  and `https://arc.drpc.org`, both `eth_chainId` 5042).** These are observations at that block, not inputs: re-read them
  before §7 runs.

  | Read | Value |
  |---|---|
  | `ArgusV5Portal.treasury()` | `0x1D79DF4e2e8BF1847e9a07bBAa9aEd67EA09767f` (the Safe above) |
  | Safe `VERSION()` / code size | `"1.5.0"` / 123 bytes (a proxy) |
  | Safe `getThreshold()` | **3** |
  | Safe `getOwners()` (4, in the Safe's linked-list order) | `0xb06656EdC6598813e74A0056dC6b0e1360F26419`, `0xd366C84A9B1d606bC3c303d04c1A8EdefB68ad90`, `0x8684BFB66F4Ccd3a4230f6a54d31640bb099d393`, `0xf2C56290bBb26bEbC0ff53E02b0c82841Ae0FB6b` |
  | Safe `nonce()` | 0 (it has never executed a Safe transaction) |
  | Safe modules (`getModulesPaginated(0x1, 10)`) / guard slot | none / `0x0` |
  | Safe USDC: ERC-20 `balanceOf` / 6909 claim on the PoolManager (id `uint160(0x3600…0000)`) | 77,381,696,544 (77,381.696544 USDC) / 0 |
  | Portal 1–7 treasury `0x934D…0705` code | `0x` (an EOA, as `DEPLOYED.md:1563` says) |

  ```bash
  # Machine: any Mac, read-only, no key. Re-read before forwarding; the values must equal the table above
  # (a changed owner set or threshold is a stop: find out why before anyone signs).
  S=0x1D79DF4e2e8BF1847e9a07bBAa9aEd67EA09767f
  cast call "$S" "getThreshold()(uint256)" --rpc-url arc
  cast call "$S" "getOwners()(address[])" --rpc-url arc
  cast call "$S" "getModulesPaginated(address,uint256)(address[],address)" 0x0000000000000000000000000000000000000001 10 --rpc-url arc
  ```

  Which person holds which of the 4 owner keys (and the Portal 1–7 EOA's key) stays a **Potato input**: it is not on chain.

  Not the treasury: the Portal 5–8 **admin** Safe `0xf5A088fd51f93f798AD3f11e13B737DeD990eeEB` (2-of-3; spec v2.26
  line 1965, `contracts-ark/ADMIN_SAFE_READINESS.md:24`). Live check before forwarding (read-only):
  `cast call 0xeed7559B8A6ABf64427dc41Cb5cc6400109C5D93 "treasury()(address)" --rpc-url arc` must print the
  Safe above, and `cast code 0x934DEA9Ab179De155db10519aA89a8C418C50705 --rpc-url arc` must print `0x` (without `--rpc-url` it reads `ETH_RPC_URL` or localhost, and passes on any chain).
- **ERC-20 (the normal case).** From each source wallet, `transfer(<line.FeeRouter>, amount)` of each ERC-20 (USDC
  through `0x3600…0000`; R-FR-1: on Arc native USDC and `0x3600` are one balance). Then anyone calls
  `FeeRouter.distribute(token)` (splits the whole unallocated balance by `buybackBps`) and `withdraw(leg, token)` per leg
  (R-FR-2). `pending(leg, token)` shows what each leg is owed. Sub-1e12 native dust: `sweepNativeDust()`.
  **Portal 8 pays its treasury in ERC-20**: its hook `take`s the fee to the splitter and the treasury inside the swap
  ("No ERC-6909 custody yet", `ArgusV5TaxHook.sol:86`; `take(q, treasury, …)` at `:563`, both in
  `portal8-baseline/ArgusV5TaxHook/ArgusV5TaxHook.std.json`), and its escrow's `claimTreasury` pays
  `IERC20(quoteAsset).safeTransfer(treasury, amount)` (`ArgusV5PayoutEscrow.sol:255`). So the Safe is expected to
  hold ERC-20, not 6909.
- **ERC-6909 claims, if a source holds any: forward them directly; do not redeem first.** From the code:
  - `FeeRouter.redeem(quote)` reads the router's **own** claim balance, `poolManager.balanceOf(address(this),
    Currency.wrap(quote).toId())`, and burns and takes exactly that inside one unlock (`ArgusV6FeeRouter.sol:66-79`).
    It is permissionless, and anything it takes is then an ERC-20 balance that `distribute` splits.
  - v4's ERC-6909 `transfer(receiver, id, amount)` only moves the balance: no receiver callback, nothing the router
    must implement (`contracts-portal9/lib/v4-core/src/ERC6909.sol:25-33`). `Currency.toId` is `uint160(currency)`
    (`lib/v4-core/src/types/Currency.sol:110-112`), so the id is the token address.
  - Hence: the source calls `PoolManager.transfer(<line.FeeRouter>, uint160(token), amount)`, then anyone calls
    `FeeRouter.redeem(token)` and `distribute(token)`. This is the same path Portal 9's own escrows use (`pushTreasury`
    sends its 6909 claims with `poolManager.transfer(router, quoteId(), …)` and only the remainder as ERC-20: `src/ArgusV6Escrow.sol:508-511`).
  - **Conditions.** (1) The claims must be on the router's PoolManager, Portal 9's `0x8366a39CC670B4001A1121B8F6A443A643e40951`
    (`addresses.poolManager` in the config; the FeeRouter's constructor immutable, `FeeRouter.poolManager()` after
    stage A). **Resolved 2026-10-06 (h): Portal 8 uses the same PoolManager**, so a Portal 8 claim forwarded to the
    FeeRouter is redeemable there by `redeem(token)`. Read live at block 24,639,000 on both public RPCs, from three
    `address public immutable poolManager` getters: `ArgusV5Portal` `0xeed7…5D93` (`ArgusV5Portal.sol:119`), the sample
    Portal 8 hook `ArgusV5TaxHook` `0xa41f…60Cc` (`ArgusV5TaxHook.sol:136`) and `ArgusV5HookFactory` `0xA7a0…aD97`
    (`ArgusV5Factories.sol:83`; sources in `portal8-baseline/<Name>/*.std.json`): all three return
    `0x8366a39CC670B4001A1121B8F6A443A643e40951` (24,009 bytes of code). Portal 8's escrow has no `poolManager()` getter
    (the call reverts). Every Portal 8 hook is built by that factory with its `poolManager`, so the result holds for
    every Portal 8 pool; re-read the Portal's getter before forwarding:
    `cast call 0xeed7559B8A6ABf64427dc41Cb5cc6400109C5D93 "poolManager()(address)" --rpc-url arc` must print
    `0x8366…0951`. A claim on any other PoolManager must be redeemed there by its holder and forwarded as ERC-20.
    At that block the Safe held **no** USDC 6909 claim (0 above); other ids were not enumerated (6909 has no
    enumeration: read `balanceOf(Safe, uint160(token))` for each quote before forwarding). (2) Id 0 (native): `redeem(address(0))`
    takes native USDC into the router's `receive()`; distribute it as `distribute(0x3600…0000)` (`distribute(NATIVE)` is
    a no-op alias, R-FR-1). (3) A balance check before and after each step: `cast call <PoolManager>
    "balanceOf(address,uint256)(uint256)" <source or router> <uint160(token)>`.
- **The FeeRouter address comes from the predicted file** (`.line.FeeRouter`, §4), never typed.
- §11 O9 (the treasury report, "including 6909") is not this step.

## 8. Abort and rollback points

Nothing deployed can be removed. The line is safe to abandon at every point below **because launches are paused** (or
no quote is admitted) until 12.11; abandoning means "do not continue", not "undo".

| Point | State if you stop | How to stop or recover |
|---|---|---|
| Before stage A | only the Safe exists | Fix the input and restart from step 1. A `safe-creation` refusal: create a new Safe (§5.1) and restart (round 10, the pinned ops Safe: a "could not be read" / "not found" refusal may be the official host's null for its old creation transaction, run it again; any other refusal: stop and tell M). Round 10: a pin refusal before stage A (a Safe transaction or module execution since the review, a module, owner or key that drifted) is fixed by reviewing it and re-pinning (N, `reviewedThroughBlock`, the modules), then M's approval of the config and the preflight again |
| During stage A (partial broadcast) | some CREATE2 contracts exist | Re-run the same command (inputs unchanged): `_c2Deploy` skips an address that already has the predicted code. **If any input changes, stop and tell M** (§3 tool-first rule): every prediction changes and the deployed ones are orphaned (no quote, no wiring) |
| During stage B (partial broadcast) | the Portal and some one-shot setters ran | **Re-run stage B (Tooling D1 I9c, M 2026-10-08):** `_c2Deploy` skips the Portal, and each of the 7 setters and `portal.wire` is skipped when the chain already holds this config's value (`portal()` on LaneExecutor, TakeoverDesk and the three factories; `registry()` / `portal()` on IdentityClaims; `portal()` / `takeoverDesk()` / `identityClaims()` on CreatorRegistry; the Portal's `wired()` and its wiring slots), and **refused** when it holds any other value: then stop and tell M (a one-shot cannot be corrected). The re-run sends only the missing calls, in order, from the deploy key (each is deployer-only). Then `check` (§5.3 step 10). Before I9c a re-run reverted at the first setter that had run (PH-L1b) |
| After stage B, before bundle 1 | ~~`launchesPaused` = false but no quote admitted: no launch can start (deploy-scripts report §8 Q1)~~ **`launchesPaused` = true since construction** (AF-14, `R2 J4`, `R2 J9`; Delta D1 I9, R-LC-1 v2.29: the `LineControl` constructor sets it and emits `LaunchesPausedSet(false, true, deployer)`), and no quote is admitted: no launch can start | Stop freely: nothing to do. Launches stay paused until 12.11's `unpause`; bundle 1's `pause()` re-asserts it. If `launchesPaused()` ever reads `false` here, stop and tell M (nothing but the Safe's `unpause` sets it) |
| Bundle 1 / 2 / signer set | paused (bundle 1 calls `pause()` first) | A reverting batch uses no nonce: fix and regenerate. A wrong value set: the Safe re-sets it (spec §7, admin powers), except the one-shot `setBasketFactory` calls; a price-read gas cap only to a value ≥ 150,000 (§3, "Price-read gas cap"). A signed batch you will not execute: **burn its nonce** with a Safe UI "Reject" at the same nonce (the §5.4 step 5 pattern). Round 10: with the pinned ops Safe these are Safe tx nonces N, N + 1, N + 2 (§3, the plan with base N) |
| A measurement older than 170,000 blocks (any step) | paused, or nothing deployed | Every gate refuses (`_requireFresh`, the preflight). Run the freshness extension (§3.2, AF-11): re-measure, M's diff and approval, the preflight; then continue from where §3.2 says |
| 12.2 refuses: a quote cannot price (run A12) | paused; nothing written | **Tell M.** `bundle --skip-unpriced <Q>` builds the other canaries only on M's decision (§6.3); the skip is in the manifest, never silent |
| Checker mismatch / scan difference (10, 12.11) | paused | **Stop.** Find the cause (the unexpected Safe transaction, the extra registry entry) before anything else |
| A canary batch reverts | paused; no nonce used | If `nonce()` is still 3 (so no canary has launched): regenerate (12.2) at the current price and re-sign. Otherwise **§6.3** (M, 2026-10-07): re-execute the signed batch, or rebuild that one batch at the current price and re-sign it at the same nonce (the rebuild is a tool-first exception, confirmed by M 2026-10-07 (p); no go needed first); **a quote that drained (no live price): §6.3 step 5, M decides, `canary-manifest --drop` shifts the nonces (run A12)**; §6.3 lists when to stop and tell M |
| A canary misbehaves after it executed | paused; the canary launch exists | Do not unpause. Canary launches are internal (the Safe is creator); they stay on chain |
| After 12.11 | open | The pauser or the Safe calls `LineControl.pause()`: stops **new launches only**; existing launches keep trading (§7, I-13). There is no other rollback |

## 9. Dry-run evidence (2026-10-06, local anvil fork; (A23) first below: the v4 quote add-on, run A23, 2026-11-03; (B17) next: (A21)'s drop rehearsal re-run with keeper `a4d79665` at 12.7, keeper run B17, 2026-10-31; (A21) next: 12.11a, 12.11b and a drop, run A21, 2026-10-30; (A17): five quotes and seven canaries rehearsed both ways, run A17, 2026-10-27; (A15) next: the native-USDC path on Circle's Arc Foundry, run A15, 2026-10-26; (g) added below; the V5 line rehearsed 2026-10-12, below; audit round 2's gates rehearsed 2026-10-13; R2-C-2's reserve 204,000 rehearsed 2026-10-13; the final keeper rehearsed 2026-10-14, first below)

### (A23) The v4 quote add-on rehearsed: the pin both ways, then a recent block with real routes (2026-11-02/03 UTC, run A23, session (am-19))

**What ran.** Commit `0099639f` in three throwaway worktrees, keeper `ca2af9d2` from `git archive` with `npm ci` in a scratch
directory. No mainnet broadcast. Everything that reached the host went through `docs/portal9/addon/rpc_pacer.py`
(`ARC_RPC_URL` in the pacer's environment only; anvil's `--fork-url` is the loopback pacer). The evidence, the drivers and
the pacer's log: `docs/portal9/addon/a23/`.

**The host.** It kept answering 429s, so the pacer ran at **2.5 s** (never under 1.05 s) instead of 1.05 s, and the runs were
one at a time. Through all three runs: **11,586 requests, 11,448 answered 200, 137 answered 429 (the last at 06:17 UTC), one
400**; shortest start-to-start gap 1.050 s, none under 1 s; 50 `internal-retry` resends after `-32014`. Each 429 was waited
out. No user-agent changed and nothing routed around a refusal. `eth_getLogs`: 1,835. Of those, 1,826 are `measure.py`
through `rpc.py`'s defaults (at most 2,000 blocks, one address). The other 9 are the keeper `RpcPool`'s capability probe:
from its code, at most 500 blocks and one address (its multi-address rungs ask `head − 5`, above the fork block, so anvil
answers them). **The pacer logs the method, not the parameters, so that rests on the code, not on the log.**

#### (A) The pin 23,926,200, plain anvil and Circle's Arc Foundry

Plain: Foundry anvil 1.7.1, the USDC stand-in. Arc: `arc-anvil` v0.8.0-2, native USDC. Both: the full deploy through 12.11b,
12.7 by the keeper's driver, then `compare_deploy_day.py`, the add-on through `addon_main`, the M1 enable sequence through
anchors and verify, a launch, check and scan.

| Step | Plain: gas | Arc: gas | `nonce()` after |
|---|---|---|---|
| stage A / stage B | 17 tx 38,232,544 / 9 tx 5,386,836 | same | 0 |
| add-on before stage B | **refused** ("stage B has not run") | **refused** | 0 |
| bundle 1 | 1,937,890 | 1,942,693 | 1 |
| bundle 2 | 2,878,992 | 2,900,306 | 2 |
| signers | 238,241 | 238,241 | 3 |
| `check` | passed | passed | 3 |
| canaries (7) | 11,211,643; 11,696,876; 11,258,982; 11,215,316; 11,216,210; 11,392,229; 11,391,963 | 11,201,096; 11,696,876; 11,258,982; 11,215,316; 11,216,210; 11,377,503; 11,377,273 | 4…10 |
| fund the trader | 278,680 | 265,755 | 11 |
| 12.7, the keeper's driver | 7 launches, 30 passes, 272 actions | 7 launches, 30 passes, 803 actions (see the departures) | 11 |
| claims | 741,957 | 737,359 | 12 |
| unpause | 60,544 | 60,544 | 13 |
| 12.11a `setDexFactory` | 79,036 | 79,036 | 14 |
| 12.11b `setPriceVenue` | 104,623 | 104,623 | 15 |
| **Deploy-day comparison** | see below | see below | 15 |
| `addon_main --simulate`, then the broadcast | 4 tx **3,674,598** (2,057,561; 906,940; 380,507; 329,590; signed limits 2,991,977; 1,327,486; 572,198; 494,587) | same | 15 (no Safe step) |
| a batch at nonce 14 (inside the plan) | **refused** | **refused** | 15 |
| `setPriceReader` V4_RECORDED_TWAP | 105,009 | 105,009 | 16 |
| `setPriceVenue` recorder | 104,635 | 104,635 | 17 |
| `setPriceReader` SAFE_SET_PRICE | 104,941 | 104,941 | 18 |
| `setPriceVenue` feed | 104,623 | 104,623 | 19 |
| `recorder.setKeeper` | 78,853 | 78,853 | 20 |
| `setPrice` COOL | 80,299 | 80,299 | 21 |
| `setPricePools` COOL (admit and route) | 361,685 | 361,685 | 22 |
| `priceUsd(COOL)` | 12,345,678,900,000,000, `true` (before: 0, `false`) | same | 22 |
| a launch on COOL | 11,130,315; token `0x603E…c2A3`, `launchCount` 8 | 11,130,315; token `0xc217…2B0E`, `launchCount` 8 | 22 |
| `check --after addon` / scan `--after addon` | 251 checks, 0 mismatches / **CLEAN** (175 logs) | 251, 0 / **CLEAN** (156 logs) | 22 |

COOL (`0xeb64…5b37`) is a real token, not a committed quote, as in D3. The Arc column's bundle, canary, trader and claims
differences are the native USDC's token behaviour (the keeper's and the trade step's transaction counts differ with it too).

**The gates.** `tools/portal9-broadcast addon-deploy` refused, through the CLI, each of: a rehearsal config (DEPLOY-12), raw
key material in the environment, no wallet flag, two wallet flags (DEPLOY-13), a sender that is not `addresses.deployer`.
DEPLOY-12 is the first of those, so **the CLI cannot run on a rehearsal config by design**. The add-on's deploy therefore
ran through `addon_main` with three named substitutions and every other gate as written: `signer_checks` → `--unlocked`;
`require_approved` → the forge gate's rehearsal branch; `addon_env` → the `.anvil` files. The real wallet and approval gates
have not run end to end on any chain.

**The deploy-day comparison, against the committed `.anvil` set (`A-*/compare.txt`). Both runs give the same result:**
"deploy day: every target, selector and call the same; every other byte the same".

- Byte-identical: the predicted file; bundles `configure` and `baskets` (json and md); `canary-claims` (json and md).
- Equal but for one field: the canary manifest's `fund.sha256`, which follows the fund file.
- Differing only in time- and price-dependent words, per file:

| File | Words that differ |
|---|---|
| `canary-USDC`, `canary-cirBTC` | `deadline` |
| `canary-EURC` | `deadline`, approve amount, `openingBuyQuote`, `minTokensOut`, `maxSeedQuote` |
| `canary-XAUM`, `canary-ARGUS` | `deadline`, approve amount, `maxSeedQuote` |
| `canary-bUSDC-EURC`, `canary-bUSDC-ARGUS` | `deadline`, approve amounts (3), mint amount, `maxSeedQuote`, `expectedTermsHash` |
| `canary-fund` | transfer amounts (5) |

#### (B) A recent block, 28,876,000 (after 27,050,844), plain anvil

The line as D3 deployed it: no canaries (manifest: unpause 3, 12.11a 4, 12.11b 5), holders topped up on the fork, the anvil
config's `measuredAtBlock` set locally. The add-on then ran through the same `addon_main`.

| Step | Gas | `nonce()` after |
|---|---|---|
| The line through 12.11b; the add-on's deploy | 4 tx 3,674,598 | 6 |
| A batch at nonce 5 (inside the plan) | **refused** | 6 |
| Readers, venues, `setKeeper`; check and scan | 105,009; 104,635; 104,941; 104,623; 78,853; 251 / 0, CLEAN | 7…11 |
| M1 on the canary token: `setPrice`, route | 80,299; 361,770; `priceUsd` 2,610,798,162,417 | 12, 13 |
| Alerts, M1 route: 1 h left, then expired, then a new price | warn; critical and `priceUsd` false; new price 63,503 resolves | 14 |
| `addFeed` WETH (real hookless v4 pool), canary (its own hooked pool) | 234,873; 277,020 | 15, 16 |
| **The week, simulated:** 340 half-hourly samples on each feed, clock moved 1,800 s each, real swaps now and then | | 16 |
| `setFeedParams` to the defaults: 30 s / 150 s / 10 samples | 69,259; 69,283 | 17, 18 |
| **The keeper's duty, `rehearse-p9 --addon`, unedited** (below) | wrapped poke 60,925; signed limit about 95.8k | 18 |
| Bands refused: 4+× hookless; 2+× hooked; D3's 3× hooked | **refused** by `addon_batch.py` | 18 |
| `setBand` WETH (3.000×), canary (exactly 2.000×) | 86,947; 86,875 | 19, 20 |
| `setPricePools` WETH (admit and route) | 433,451; `priceUsd` 2,334,877,870,029,451,776,863 | 21 |
| The canary M1 → M3 (first try; see the departures) | 181,831; `priceUsd` 2,629,399,857,179 | 22 |
| Launch on the recorded WETH quote | 11,220,784; token `0x051F…E4c6`, `launchCount` 4, level −177,800 | 22 |
| A swap past the level with a thin feed | 373,966: **no latch and no revert** | 22 |
| **The latching swap** (feed fresh) | 369,998; `BondPriceUpdated`, `BondLevelUpdated`, `Bonded` at open tick −102,788 | 22 |
| Band edge (`setBand`) | 69,847: `p9:addon-band-edge` warn | 23 |
| Out of band (`setBand`) | 69,847: critical, and `p9:quote-unpriced` critical; `priceUsd` false; an existing launch trades (257,431); a new launch **refused** (`0xcb08be81`) | 24 |
| Back in band | 67,047: cleared | 25 |
| Stale with a route | `p9:addon-feed-stale` **critical** on both, `addon-unreadable:…:Stale` critical, `priceUsd` false; 12 samples clear all of it | 25 |
| `measure.py --recorded-route` | **WETH passes:** (a) 455 samples over 7.18 days, largest gap 1,816 s; (b) 3.9999 × floor; (c) largest position 0.1529. **Canary passes:** (a) 454 samples, 1,815 s; (b) 3.9999 ×; (c) exempt, a Portal 9 locker's position | 25 |
| Switch, live: M3 → M1 | `setPrice` 63,521, route 130,815; `priceUsd` 2,892,339,842,896; `addon-m1-expiring` warn at 24 h left; check and scan clean | 26, 27 |
| Switch, live: **M1 → M3 from a valid price** | 181,831; `priceUsd` 2,629,399,857,179; the M1 alert gone; check 251 / 0, scan **CLEAN** (1,050 logs) | 28 |

Check and scan `--after addon` ran after each group of steps (10 times): 251 checks, 0 mismatches and CLEAN each time. The first try, after the enabling steps, failed on my wiring (forge cannot read a config outside the tree), was fixed and re-run at the same nonce.

**The duty.** 60 samples; 60 early ticks sent nothing; 83 pokes proved in the journal (42 WETH, 41 canary); 26 live swap rounds
during feeding; ticks moved [−198720, 404785] → [−198763, 404818]. A stale tick refused as `TickMoved(-198754,-197734,20)` with
the keeper's nonce unmoved. `consult(600)` answered.

**B18's "warning past maxAge with no route", never re-run until now: re-run, and it holds.** Both feeds warn with no route;
`consult` refuses `Stale(194,150)`; asserted by the keeper's own script.

#### Departures, and what to read with care

1. **The week is simulated** in (B): 7.18 days by moving the clock, 1,800 s a sample, so (a)'s gap of about 1,815 s is my own
   choice. (b) and (c) therefore measure a week I made: **both passes show that the tool and the route work, and say nothing
   about the real pools' week.** The floors were set at measured depth ÷ 4, which is why (b) reads 3.9999.
2. **`measure` ran after the routes, not before** as §6.8 orders it. Its first run failed silently (no `--rehearsal`; the stage
   did not raise). It was found in review and re-run at nonce 25. So (B) shows that the measure passes on the routes, not that
   it gated them.
3. **The first M1 → M3 switch started from an expired price:** the simulated week (7.08 d) outran the 6 d expiry, so `priceUsd`
   was already false. The switch was re-done live from a valid price (last two table rows). **Both are recorded.**
4. **The latch needed real gas.** At an estimated limit `refreshBondPrice` is a no-op (38,806, no log), because
   `QuoteRegistry._read` gives up when `gasleft()` is under the cap (150,000) × 64/63 plus overhead. With real gas it writes
   (116,506 in a trace). This is known and handled by the keeper (`events.ts:30`, proof by `BondPriceUpdated`). A swap's
   bounded read that fails latches nothing and reverts nothing, as designed.
5. **The latching tick is far past the level** (−102,788 against −177,800), because my thin-feed buys had pushed it there first.
   It shows the latch fires, not at what price it would on a real market.
6. **The canary launched after the unpause through the Portal,** not through a canary batch; two earlier tries had already
   mined (`0x66B8…`, `0x7C9d…`, from before the `LaunchExpired` fix: an idle anvil's next block jumps by wall clock), so
   `launchCount` is higher than the table implies. The canary token is the third, `0x5D7e…92D7`.
7. **The rehearsal keeper is the crank address,** `0xf39f…`. A fork has no dedicated key. The production refusal is tested by
   unit tests (`addon_keeper_problem`; mutants A23-3…6), not here.
8. **Keeper recovery shows one poke per tick:** the recovery tick in `rehearse-p9`'s report sends WETH's, and the canary's warn
   remains until the next tick. In production the tick is every second. Not a defect.
9. **`monitor_pass.ts` is my wiring of the keeper's monitor.** It binds only the add-on's readers, so the line's other quotes
   print "liquidity reader binding missing". That is my wiring, not a keeper gap, and it does not touch the add-on alerts.
10. **Local-only changes in the worktrees:** `rehearsal_safe.py`'s urlopen timeout 120 → 1800 s (cold reads through a 2.5 s
    pacer), not committed; `ETH_RPC_TIMEOUT=1800`.
11. **Retries:** an earlier plain attempt lost its fork to forge's fork timeout (kept: `A-plain/attempt1.out`). In the plain run
    tabled here, `cast send` stopped waiting after 120 s though the launch had mined, and that step was finished from its receipt
    (`A-plain/finish.out`). Arc's keeper driver
    hit its receipt timeout at 12.7 under slow reads and **`crank` was re-run on the same fork** (hence 803 actions against 272);
    its `passesCompleted` is still 30.

#### What neither run can show

- **A real 7 days of samples,** on the paid node, with a real dedicated `addon` key on the hosted keeper. The keeper's report
  itself lists "hosted restart and seven-day operation" and "identity recovery/CTO lifecycle" as not demonstrated.
- **The real wallet and approval gates** on `addon-deploy` (hardware wallet or keystore, `require_approved`), and real Safe
  owners signing: every Safe step here is impersonated.
- ~~**The audit outcome:** AF-350's question to the auditor, including whether M3 is ever right for an Argus token.~~
  **(2026-11-08) Answered:** there is no external audit (the owner's ruling of 2026-11-05); round 8 answered AF-350
  (`../audit/round8/ROUND8_FINDINGS.md`), and M3 for an Argus token stays M's per-token opt-in (AF-390).
- **A real market:** every swap during feeding is mine. No arbitrageur, no manipulator with capital, no real depth changing
  under a band. Manipulation cost stays design §5.2's arithmetic.
- **Real Arc block production and fees:** both anvils mine on demand. Slot timing against real blocks, gas price and
  inclusion delay for pokes are not exercised. Native USDC with the recorder's feeds was not run at the recent block: (B) is plain anvil with the stand-in.
- **A real Portal 7/8 token on M1 through its life,** and the site (run C9) reading these routes: the site is not in this run.
- **The official host's limits in production:** keeper B18's found item 8 stands; only the pacer enforces spacing here.

### (B17) A21's drop rehearsal re-run with keeper `a4d79665` at 12.7 (2026-10-31 UTC, keeper run B17; recorded in run A22, session (am-18))

**What changed since (A21) run 3:** only the keeper. Keeper run B17 fixed AF-369 in **`a4d79665`** (record
`3a5500ec`): `rehearse-p9` reads the post-drop manifest (§6.3 step 5, row 12.7), so the drop rehearsal ran through 12.7
with the keeper's driver instead of `CanaryPortal9Crank`. Run by the keeper session, not this branch: the commit tagged
`portal9-audit-2026-10-30` (`8cabeeb5`) in a throwaway worktree (its five submodules copied at the tag's recorded
commits, no network clone; nothing in it committed, removed after); the keeper from `git archive a4d79665` with `npm ci`
in a scratch directory; **plain anvil 1.7.1 forked at 23,926,200** from the official host (its URL from `rpc.py`'s
`OFFICIAL_ENDPOINTS`, on anvil's argv only, as in (A17) / (A18) / (A21); `--compute-units-per-second 25`), port 8575;
**`REHEARSAL_DROP=EURC`**, the USDC stand-in, no `REHEARSAL_CRANK`; 18:10–18:44 UTC. The first two starts stopped at
step `usdc` on the host's `-32603 internal error` for one account read at the pin (intermittent); the third ran without
a stop. At convergence the chain was snapshotted: **path B** ran A21's way (`REHEARSAL_CRANK=canary`, then 12.8) to
measure the claims, then `evm_revert` and **path A**, the keeper's driver at 12.7 and every step through `postcheck`.
Source: keeper `3a5500ec:keeper/HANDOFF.md` "Run B17 (2026-10-31)" (copied in the session log, (am-18)); not re-run here.

| Step | Gas | `nonce()` after |
|---|---|---|
| stage A / stage B | 17 tx 38,232,544 / 9 tx 5,386,836 | 0 |
| bundle 1 / bundle 2 / signers | 1,937,890 / 2,767,003 / 238,241 | 1 / 2 / 3 |
| `check` | `Portal9 check passed` | 3 |
| 12.2 manifest | 7 canaries, 0 skipped; plan 3–9, fund 10, claims 11, unpause 12, 12.11a 13, 12.11b 14 | 3 |
| 12.3 USDC (nonce 3) | 11,211,643 | 4 |
| 12.3 EURC (nonce 4): **dropped** | `--drop USDC` refused ("its Safe tx nonce 3 has already executed"); `--drop EURC --rpc-url`: no nonce moved, the rejection anchored and verified, the old claims file REFUSED (SUPERSEDED); **the rejection: 52,631**; `isPortal9Launch(EURC canary)` false | 5 |
| 12.3 cirBTC, XAUM, ARGUS (5–7) | 11,258,982; 11,215,316; 11,216,210 | 6–8 |
| 12.3 bUSDC-EURC, bUSDC-ARGUS (8–9) | 11,392,229; 11,391,999 | 9–10 |
| 12.4 fund (nonce 10) | 278,680 (the signed batch, EURC's share included) | 11 |
| 12.5 | 8 × 24 transactions, all status 1 | 11 |
| 12.6 | `CONVERGED 6/6` after 150 blocks (23,926,635); plant skipped (no EURC canary), zero `DEVLOCK` | 11 |
| **12.7 (path A, keeper `a4d79665`)** | **`expectedLaunchesFrom` `manifest`: 6 expected = 6 discovered = `launchCount` 6 = `counts.canaries` 6** (`droppedCanaries` [EURC]; `safeNoncePlan`: canaries 3, 5–9, rejection EURC 4, fund 10, claims 11, unpause 12, 12.11a 13, 12.11b 14); 30 passes; **54 sends, all proved, 0 refused**; 11,472,633 gas (`crankBuy` 6, 2,322,303; `crankLiquidity` 6, 3,855,551; `claimDividendsFor` 6, 1,209,464; `claimCreatorLeg` 6, 1,100,414; `pushTreasury` 6, 794,688; `redeem` 6, 470,472; `distribute` 6, 886,507; `withdraw` 12, 833,234); all five duties proved on each launch | 11 |
| 12.8 claims, the rebuilt file (nonce 11) | **path A 643,696**; path B (after `CanaryPortal9Crank`, 6 tx 4,968,983) **1,117,163** (A21's figure, reproduced) | 12 |
| 12.9 dry-runs | ctoApply / recoverLeg ok on all six; creator of record the Safe | 12 |
| 12.11 unpause (nonce 12) | 60,544 | 13 |
| 12.11a `addDexFactory(0x7F83…, 2)` (nonce 13) | 79,036; SafeTx hash `0x94d557be…694f`, Andrew's vector reproduced; `dexFactories` = (true, 2) | 14 |
| 12.11b `setPriceVenue(0x7F83…, AERO_LITE_TWAP, true)` (nonce 14) | 104,623; SafeTx hash `0x2c657100…3599` = the anchor sheet's; `verify` at the pin REFUSED on the venue's 0-byte code (expected, as (A21)) | 15 |
| post-unpause | `CheckPortal9` post-unpause **233 / 0**; scan `--stage final` 3 differences (pause, `dexFactories`, `priceVenues`, as (A21)); **`--stage post-unpause --after 12.11b` CLEAN** | 15 |

**Why the rebuilt claims cost 1,117,163 in (A21)'s drop run and 643,696 here.** Not the claims file, the tokens or the
drop: path B and path A executed the same rebuilt batch at the same nonce on the same chain state up to 12.7 and differ
only in who cranked. (A21)'s drop run cranked with `CanaryPortal9Crank`, which only cranks (no `claimCreatorLeg`, no
`redeem`), so **every escrow still owes the creator at 12.8**: each `claimCreator()` pays a non-zero leg, and `_pay`
(`contracts-portal9/src/ArgusV6Escrow.sol:556-571`) unlocks the v4 PoolManager to **burn and take the escrow's ERC-6909
claim** when its ERC-20 balance is short, then transfers to the Safe (about 186,000 gas an escrow). **Keeper-cranked**
(path A, and (A21)'s normal run), the keeper's `claimCreatorLeg` already paid the Safe and `redeem` moved the claims to
ERC-20 during 12.7, so **the claims owe nothing at 12.8**: no storage write, no unlock, no transfer, **about 107,000 an
escrow** (741,957 / 7 ≈ 106,000 in (A21)'s normal run; 741,957 → 643,696 is the one escrow fewer). The Safe ends with
the same USDC either way.

**Bundle 2: 2,767,003 here against (A21)'s 2,877,709–2,903,971 (about 2.88–2.90M)**, as the keeper session observed it;
the record gives no explanation and none is claimed here.

**Not done in this re-run:** the Arc Foundry run and the no-drop plain run (unchanged since (A21): the keeper change is
the post-drop manifest only). Nothing generated is committed on this branch.

### (A21) Through 12.11a and 12.11b, with keeper `0f5ee432`, plus a drop rehearsal (2026-10-30 UTC, run A21, session (am-17))

**Three runs at the pin (block 23,926,200), one after the other, never two nodes on the official host at once.** The
keeper at **`0f5ee432`** (run B16b's tip) from `git archive` into a temporary directory (`npm ci`, Node 24.21.0; the
keeper repository not touched); each anvil forked from the official host, its URL from `rpc.py`'s `OFFICIAL_ENDPOINTS`
(keyless, on anvil's own argv as in (A17) / (A18): anvil reads its fork URL from argv only), `--compute-units-per-second
25`. The tools ran against the loopback node (`_standIns`). `tools/portal9-rehearsal` gained steps `dexfactory` (12.11a),
`venue` (12.11b), `postcheck` and the `REHEARSAL_DROP` mode (§6.3 step 5). **Aero's `0x7F83` has no code at the pin
(created at 27,050,844):** `addDexFactory` and `setPriceVenue` do not probe it, so both execute; `verify_batch.py verify`'s
live pin read of the venue refuses at the pin (code hash of 0 bytes, as expected); **the venue's pins were read at the
live head instead: `venues.py evidence --factory 0x7F83… --rpc-url arc` at head 28,709,751: `evidence: MATCHES every pin`**
(factory code hash `0xa1e5…af77`, `poolImplementation()` `0x1642…89f8` and its code hash, the clone, `tickSpacings()`).

| Step | `nonce()` after | 1. Plain anvil 1.7.1 (21:01–21:12 UTC, incl. a cold build) | 2. Arc Foundry `arc-anvil` v0.8.0-2, native USDC (21:13–21:17) | 3. Drop rehearsal, plain (21:18–, EURC dropped) |
|---|---|---|---|---|
| stage A / pre-wire / stage B | 0 | 17 tx 38,232,544 / 36 / 0 / 9 tx 5,386,836 | the same | the same |
| bundle 1 (27 calls) | 1 | 1,937,890 | 1,942,693 | 1,937,890 |
| bundle 2 / signers | 2 / 3 | 2,879,024 / 238,241 | 2,903,971 / 238,241 | 2,877,709 / 238,241 |
| `check` | 3 | **230 / 0** | 230 / 0 | 230 / 0 |
| 12.2 manifest | 3 | 7 canaries, 0 skipped; plan 3–9, fund 10, claims 11, unpause 12, **12.11a 13, 12.11b 14** | the same | the same |
| 12.3 USDC (nonce 3) | 4 | 11,211,643 | 11,201,096 | 11,211,643 |
| 12.3 EURC (nonce 4) | 5 | 11,747,750 | 11,747,686 | **dropped:** `--drop USDC` refused first ("its Safe tx nonce 3 has already executed"); `--drop EURC --rpc-url`: no nonce moved, the rejection anchored and `verify` PASSED, the old claims file REFUSED (SUPERSEDED); **the rejection executed at nonce 4: 52,631 gas**; EURC not launched |
| 12.3 cirBTC, XAUM, ARGUS (5–7) | 6–8 | 11,369,457; 11,215,316; 11,279,014 | 11,357,868; 11,215,316; 11,277,635 | 11,369,630; 11,264,452; 11,276,782 |
| 12.3 bUSDC-EURC, bUSDC-ARGUS (8–9) | 9–10 | 11,442,337; 11,454,812 | 11,427,525; 11,438,739 | 11,442,251; 11,453,465 |
| 12.4 fund (nonce 10) | 11 | 278,680 | 265,755 | 278,680 (the signed batch, EURC's share included) |
| 12.5 | 11 | 8 × 27 transactions | 8 × 12 (forge) + `canary-trade-usdc`: dry run read 3, 24 buys all status 1 | 8 × 24 |
| 12.6 | 11 | `CONVERGED 7/7` (23,926,615); one `DEVLOCK` (EURC) | 7/7 (23,926,722) | **6/6** (23,926,635); **zero `DEVLOCK` lines (R3)**; plant skipped (no EURC canary) |
| 12.7 | 11 | keeper `0f5ee432`: 7 expected = 7 discovered (`manifest`), 30 passes, **62 sends, 0 refused** | the same | `CanaryPortal9Crank` (6 tx, 4,968,648): **keeper `0f5ee432`'s `rehearse-p9` refuses the post-drop manifest** ("cirBTC's Safe tx nonce 5 -> 6 breaks the plan from 3"; AF-369) |
| 12.8 claims (nonce 11) | 12 | 741,957 | 737,359 | **the rebuilt file** (6 escrows): 1,117,163 |
| 12.11 unpause (nonce 12) | 13 | 60,544 | 60,544 | 60,544 |
| **12.11a** `addDexFactory(0x7F83…, 2)` (nonce 13) | **14** | **79,036**; `safe-tx-hash --step 12.11a` = **`0x94d557bee896155c8037f948860b1203db23faf9945fa023353cd86f2857694f`, Andrew's vector, reproduced from the rehearsal Safe** (its domain and its own `getTransactionHash`); `dexFactories` = (true, 2) | the same hash; 79,036 | the same hash; 79,036 |
| **12.11b** `setPriceVenue(0x7F83…, AERO_LITE_TWAP, true)` (nonce 14) | **15** | **104,623**; `safe-tx-hash --step 12.11b` `0x2c657100e46ff65c3d4e736eb10b6679f9e92583083eb9707ef128a6db433599` = the anchor row; `priceVenues` = (true, AERO_LITE_TWAP) | the same | the same |
| post-unpause | 15 | `CheckPortal9` post-unpause after 12.11b **233 / 0**; the scan `--stage final`: 3 differences (pause, `dexFactories`, `priceVenues`: why T6); **`--stage post-unpause --after 12.11b` CLEAN** (the planted locks listed as third-party) | the same | the same |
| R4 | — | `pricePools(address)((address,bool,bytes32,address,bytes32,bool,uint8,uint32,uint128)[],uint16)` on EURC: `(reader 0xAd3E…8c6f, false, UNI_V3_TWAP, 0x6fd5…bFc1, 0, false, 6, 960, 517077775894)`, band 0 | — | — |

**Generated files against the committed `.anvil` set (A17's, read by A18):** bundles 1–2, the claims batch and the predicted
file **byte-identical** in both runs, and the venue batch (new) identical between them; the manifest equal to the
committed one (its run-A21 entries `dexFactory`, `priceVenue`, `rejections`, `superseded` included) **except `fund.sha256`**, which follows
the fund file; the canary and fund batches differ in their time- and price-dependent words only (the deadline, and
with the fork's wall-clock TWAP `maxSeedQuote` and its approvals, EURC's opening buy and `minTokensOut`, the baskets' mint
and terms words, the fund amounts; every target and selector equal). Nothing generated is committed: the `.anvil` set
was restored after each run, the keeper `.sqlite`, the Safe state, the venue batch and the drop's files moved out of the
repository; the log's three sections are committed. **Found on the way:** the rehearsal script's dev-lock grep stopped the
first drop run after the canaries (zero matches under `pipefail`, R3's case): fixed, and the run resumed from 12.4 on the
same chain.

### (A18) The deploy unchanged: rehearsed again at the pin, plain and on Circle's Arc Foundry, nothing regenerated (2026-10-28 UTC, run A18, session (am-14))

**Run A18 changed no deploy input** (its venue path is after the deploy, §6.7), so both rehearsals are a proof, not a
regeneration: the keeper at `1a29cae1` in a clean temporary worktree (`npm ci`, Node 24.21.0, removed after);
`ARC_RPC_URL` the official host on each anvil's own argv, `--compute-units-per-second 25`, the two runs one after the
other and with no other RPC user. **1. Plain anvil 1.7.1** (`127.0.0.1:8574`, the (A17) flags), 00:29:54–00:33:17 UTC,
every step in one attempt. **2. `REHEARSAL_USDC=native` on `arc-anvil` v0.8.0-2** (`127.0.0.1:8573`; network `arc`,
Zero6), 00:36:13–00:39:31 UTC, every step in one pass (a first attempt, on a fork started a minute earlier, stopped at
its first funding transfer on the official host's `-32014 internal error` for one account read: a fresh fork, then this
run). Both against (A17), step by step: stage A 17 tx 38,232,544 / stage B 9 tx 5,386,836 / pre-wire 36 / 0 (the same);
bundle 1 27 calls **1,937,890** (native **1,942,693**), bundle 2 **2,877,581** (**2,904,099**), signers 238,241; `check`
**230 / 0**; the manifest 7 canaries, 0 skipped; the canaries at nonces 3–9 (USDC 11,211,643 / 11,201,096; EURC
11,747,686; XAUM 11,215,316; bUSDC-EURC 11,442,251 / 11,427,525; bUSDC-ARGUS 11,453,465 / 11,438,739; cirBTC 11,369,805;
ARGUS 11,277,635); the fund at 10 (**278,680** / **265,755**); the trader 8 × 27 (native 8 × 12, then `canary-trade-usdc`'s
dry run read 3 canaries and 24 buys every receipt status 1); `PORTAL9_CANARY_CONVERGED 7/7` at 23,926,615 / 23,926,722;
the keeper 7 = 7 from the manifest, 30 passes, **62 sends all proved** (272 actions); the claims at 11 (**741,957** /
**737,359**); the unpause at 12 (60,544); **`nonce()` 13**. Every figure equals (A17)'s except the gas of canary launches
whose inputs follow the run's clock (the deadline word, and the TWAP the launch reads as the fork mines at wall-clock
timestamps): plain cirBTC (A17 11,357,912) and bUSDC-ARGUS (11,453,512), native cirBTC (11,368,260), XAUM (11,264,452)
and ARGUS (11,276,782), as (A17)'s own two runs differed. **The regenerated bundles 1–2, the claims bundle, the manifest
and the predicted file were byte-identical to the committed ones in both runs**; the canary and fund batches differed in
their deadline words only. Nothing is committed from either run: the `.anvil` set was restored, the keeper `.sqlite` and
the Safe state moved out of the repo, and `git diff f74f4dea HEAD -- docs/portal9/deploy` is empty but this runbook.

### (A17) Five quotes, seven canaries, EURC on its v3 pool: the `.anvil` set regenerated, rehearsed on plain anvil and on Circle's Arc Foundry (2026-10-27 UTC, run A17, session (am-13))

**Two rehearsals, both end to end in one attempt each, both with the keeper at its tip `1a29cae1` (run B14) in a clean
temporary worktree** (`git worktree add --detach`, `npm ci`, Node 24.21.0, removed after). `ARC_RPC_URL` the official
host (from `rpc.py`'s `OFFICIAL_ENDPOINTS`, exported, never typed) on each anvil's own argv, `--compute-units-per-second
25`, the two runs one after the other (never both nodes on the host at once). The configs are run A17's (GBPA not
admitted, EURC on the Uniswap v3 fee-500 pool alone, re-measured at the pin), so the bundles changed and **the `.anvil`
set is regenerated and committed from the plain run** as in (A12): bundles 1–2, the **seven** canary bundles and
sidecars (the GBPA files removed), the fund and claims bundles, the canary manifest, both anchor sheets (regenerated with
`verify_batch.py anchors` against the plain fork after its run, with the rehearsal Safe and its two owners in a temp copy
of the config: bundles 1–2 at nonces 0–1, the seven canaries, the fund and the claims at nonces 3–11, every argument
re-derived or bounded, AF-16's live values printed), the keeper report and this log's two sections. **The predicted file
is byte-identical** (`src/` unchanged since `3fe7f7b7`). The run's keeper `.sqlite` and Safe-state files were moved out
of the repo after each run ((A15)'s found item), and the anvil config's run-time fields (the created Safe, the signer
set) restored.

**1. Plain anvil 1.7.1, the USDC stand-in** (`127.0.0.1:8574`, `--accounts 0 --auto-impersonate --chain-id 5042
--retries 20 --fork-retry-backoff 2000 --compute-units-per-second 25 --hardfork prague`), 14:46–14:50 UTC, 3 min 58 s.

| Step | (A17) | (A15) plain |
|---|---|---|
| stage A / pre-wire / stage B | 17 tx 38,232,544 / 36 / 0 / 9 tx 5,386,836 | the same |
| bundle 1 (nonce 0) | **27 calls**, **1,937,890** gas (5 `admitQuote`, 4 `setPricePools`; EURC's one pool) | 29 calls, 2,338,555 |
| bundle 2 / signers (nonces 1, 2) | 2,877,581 (bUSDC-EURC's units 444,129) / 238,241 | 2,966,218 / 238,241 |
| `check` | `Portal9 check passed`, **230 / 0** (GBPA's admitted checks and EURC's second pool gone; one "NOT admitted" check for GBPA) | 256 / 0 |
| 12.2 | the manifest: **7 canaries (5 quotes + 2 baskets), 0 skipped**; `nonce()` after the canaries 10, the fund 11, the claims 12, the unpause 13 | 8; 11 / 12 / 13 / 14 |
| 12.3 | seven canary Safe transactions at nonces **3–9**: USDC 11,211,643; EURC **11,747,686** (one price pool read); cirBTC 11,357,912; XAUM 11,215,316; ARGUS 11,277,635; bUSDC-EURC **11,442,251**; bUSDC-ARGUS 11,453,512; `launchesPaused` true before and after each, every `allowance(Safe, Portal)` 0; `PORTAL9_CANARY_DEVLOCK EURC … 1` | eight at 3–10 (EURC 11,836,191; GBPA 11,271,919; bUSDC-EURC 11,530,780) |
| 12.4 | the fund at nonce **10**, **278,680** gas: **five** transfers (USDC, EURC, cirBTC, XAUM, ARGUS), each received exactly | nonce 11, 327,237, six |
| 12.5 | `CanaryPortal9Trade` × 8 rounds, **27 transactions a round** (216 in all), every receipt status 1 | 30 a round, 240 |
| REHEARSAL-ONLY: the audit's two attacks | `lockCount` 3, `lockCountOf(Safe)` 2, `PORTAL9_CANARY_OTHER_LOCKS EURC 1` | the same |
| 12.6 | `PORTAL9_CANARY_CONVERGED 7/7` after 100 mined blocks (block 23,926,615) | 8/8 (23,926,643) |
| 12.7 | the keeper's driver at **`1a29cae1`**: `expectedLaunchesFrom` `manifest`, **7 expected = 7 discovered**; 30 passes, 0 refusals, **62 sends, all proved** (`crankBuy` 7, `crankLiquidity` 7, `pushTreasury` 7, `claimDividendsFor` 8, `claimCreatorLeg` 7, `redeem` 7, `distribute` 7, `withdraw` 12) | `bbade053`: 8 = 8, 71 sends |
| 12.8–12.9 | the claims at nonce **11**, 741,957 gas (7 `claimCreator`); dry runs 7 / 7 | nonce 12, 844,020; 8 / 8 |
| 12.11 | the unpause at nonce **12** (60,544 gas); `launchesPaused` false; **`nonce()` 13** | nonce 13; `nonce()` 14 |

**2. `REHEARSAL_USDC=native` on Circle's Arc Foundry**, no stand-in (`arc-anvil` v0.8.0-2 from `~/.arc-foundry/v0.8.0-2/bin`,
never on PATH; `127.0.0.1:8573`, the same flags without `--hardfork`; `web3_clientVersion` `anvil/v1.7.1`,
`anvil_nodeInfo.network` **`arc`**, hardfork Zero6), 14:55–14:59 UTC, 3 min 37 s, every step in one pass ((A15) needed
one fix on the way, the temp manifest's place; none now).

| Step | (A17) native | (A15) native |
|---|---|---|
| stage A / pre-wire / stage B | 17 tx 38,232,544 / 36 / 0 / 9 tx 5,386,836 | the same |
| bundle 1, 2, signers | nonces 0, 1, 2: **1,942,693** (27 calls), **2,904,099**, 238,241 | 2,343,358 (29), 2,992,608, 238,241 |
| `check` | **230 / 0** | 256 / 0 |
| 12.2 | the manifest: 7 canaries, 0 skipped; **byte-identical to the plain run's** (as are bundles 1–2 and the claims bundle) | 8, byte-identical |
| 12.3 | nonces **3–9**: USDC 11,201,096 (the launch, seed and opening-buy transfers through the real precompile); EURC 11,747,686; cirBTC 11,368,260; XAUM 11,264,452; ARGUS 11,276,782; bUSDC-EURC 11,427,525; bUSDC-ARGUS 11,438,739; `PORTAL9_CANARY_DEVLOCK EURC … 1` | 3–10 (EURC 11,836,191; bUSDC-EURC 11,516,054) |
| 12.4 | the fund at nonce **10**, **265,755** gas: five transfers (USDC 840,020,900 raw through the precompile) | nonce 11, 314,312, six |
| 12.5 (a) | forge's `CanaryPortal9Trade` × 8 rounds buys the **four** canaries whose buy moves no USDC (ARGUS, EURC, XAUM, cirBTC; the temp manifest lists the three USDC-moving ones as dropped for these rounds only): **12 transactions a round** (1,746,756; 1,548,375; then ~1,256,000 gas) | five, 15 a round |
| 12.5 (b) | `tools/portal9-broadcast canary-trade-usdc`'s code (`run_usdc_buys`) from the unlocked stand-in trader: `usdc_canaries`, `require_fresh` and `require_safe_nonce` (**11**, before every round) live; **the `--simulate` dry run read all three** (USDC, bUSDC-EURC, bUSDC-ARGUS: the live price, the $50 buy, each basket's mint as an overridden `eth_call`, each approval's estimate, the fill and the minimum out; nothing sent), then **24 buys, every receipt status 1** (the production-only CLI gates named as not run, as (A15)) | the same three, Safe nonce 12 |
| 12.6 | `PORTAL9_CANARY_CONVERGED 7/7` after 200 mined blocks (block 23,926,722) | 8/8 (23,926,760) |
| 12.7 | the keeper's driver at `1a29cae1`: 7 = 7 (manifest), 30 passes, 0 refusals, **62 sends, all proved** (the USDC launch's cranks and pushes native) | 8 = 8, 71 |
| 12.8–12.9 | the claims at nonce **11**, 737,359 gas (the Safe's USDC 1,169,638,599 before and after: the keeper's `claimCreatorLeg` paid first); dry runs 7 / 7 | nonce 12 |
| 12.11 | the unpause at nonce **12** (60,544 gas); **`nonce()` 13** | 13; 14 |

**What is committed from these runs.** The plain run's `.anvil` set (listed above) and this log's two sections (`# R18
rehearsal log (2026-10-27T14:46Z) … USDC mode standin`, `… (2026-10-27T14:55Z) … USDC mode native`). The native run's
fork-time files (the seven canary batches and the fund batch with their sidecars: the same calls, targets and selectors,
the launch deadlines and the price-dependent words differ; its keeper report) are not committed; its manifest and the
configure, baskets and claims batches equalled the plain run's byte for byte.

### (A15) The native-USDC canary path on Circle's Arc Foundry, no stand-in; the standard rehearsal with keeper B13 (2026-10-26 UTC, run A15, session (am-12))

**Two rehearsals, both end to end, both with the final keeper `bbade053` (run B13) in a clean temporary worktree
(`git worktree add`, `npm ci`, Node 24.21.0, removed after).** `ARC_RPC_URL` the official host (from `rpc.py`'s
`OFFICIAL_ENDPOINTS`, never typed) on each anvil's own argv. Nothing in `src/`, `script/` or the audited tools changed
(`git diff cc6a2b41 HEAD --` over every audited path is empty), so the predicted file and the manifest are byte-identical
to the committed ones in both runs.

**1. `REHEARSAL_USDC=native` on Circle's Arc Foundry (Andrew's round-6 R6).** `arc-anvil` from `circlefin/arc-foundry`
v0.8.0-2 (foundry 1.7.1-dev `d497bee`, installed beside the pinned toolchain at `~/.arc-foundry/v0.8.0-2/bin/`, never on
PATH: the build and the deploy tools keep plain forge / cast / anvil 1.7.1), a fresh fork of Arc at 23,926,200
(`127.0.0.1:8573`, `--accounts 0 --auto-impersonate --chain-id 5042 --retries 20 --fork-retry-backoff 2000
--compute-units-per-second 25`; `web3_clientVersion` `anvil/v1.7.1`, so every `anvil/*` guard passes;
`anvil_nodeInfo.network` **`arc`**, hardfork Zero6). **Step `usdc` installs NO stand-in: the node runs Arc's USDC
precompiles** (`0x1800…0000` still the `0xef` marker, the real implementation `0xC6AD…3cA6` behind the proxy; measured
first by hand: a holder's `transfer` of 1 USDC, status 1, 73,746 gas, Arc's double `Transfer` log, the native balances
moved). 15:07–15:12 UTC: `tools/portal9-rehearsal --fresh all` passed every step to 12.4 in one pass, stopped at the
first forge trade round on forge's `fs_permissions` (the mode's temp manifest was in `$TMPDIR`, which forge may not read:
moved beside the real manifest, the tool's only fix), and the steps `trade` to `unpause` were then run one by one on the
same fork, all passing.

| Step | Result (native; the plain (A14) figure in brackets where it differs) |
|---|---|
| gas | the two stand-in Safe owners get **5 USDC** each (R7; 2 before), the Safe 5, the deployer 10, the trader 5, the keeper 20 then `anvil_setBalance` |
| standins | the canonical Safe created (259,568 gas) and verified; `nonce()` 0 |
| stage A / pre-wire / stage B | 17 tx, **38,232,544** gas / 36 / 0 / 9 tx, **5,386,836** (unchanged: the bytecode is `3fe7f7b7`'s) |
| bundle 1, 2, signers | Safe tx nonces 0, 1, 2: **2,343,358** (2,338,555: the real implementation's `decimals` / balance reads cost a little more than the stand-in's), **2,992,608** (2,966,218), 238,241 |
| `check` | `Portal9 check passed`, **256 / 0** |
| 12.2 | the manifest: 8 canaries (6 quotes + 2 baskets), 0 skipped; chain 5042, Safe `0xa9bf…95c5`; **byte-identical to the committed one** |
| 12.3 | eight canary Safe transactions at nonces **3–10** (USDC 11,201,096 (11,211,643); EURC 11,836,191; cirBTC 11,369,805 (11,366,522); XAUM 11,264,452 (11,215,316); ARGUS 11,277,635; GBPA 11,271,919; bUSDC-EURC 11,516,054 (11,530,780); bUSDC-ARGUS 11,438,739 (11,453,512)): **the USDC canary's launch, seed and opening-buy transfers ran through the real precompile**; `launchesPaused` true before and after each, every `allowance(Safe, Portal)` 0; `PORTAL9_CANARY_DEVLOCK EURC … 1` |
| 12.4 | the fund at nonce **11**, **314,312** gas (327,237): six transfers, the trader received exactly the batch's amounts (USDC 840,026,242 raw through the precompile) |
| 12.5 (a) | forge's `CanaryPortal9Trade` × 8 rounds buys the **five** canaries whose buy moves no USDC (ARGUS, EURC, GBPA, XAUM, cirBTC: production's shape, through a temp manifest listing the three USDC-moving ones as dropped, for these rounds only): 15 tx a round (approve, the Permit2 approve, the swap, per canary), 2,208,525; 1,960,158; then ~1,583,000 gas a round |
| 12.5 (b) | **`tools/portal9-broadcast canary-trade-usdc`'s code (`run_usdc_buys`) against the Arc Foundry node, from the unlocked stand-in trader:** `usdc_canaries` read the set on chain and matched the config (USDC `0x7035…AC11`, bUSDC-EURC `0xb873…1c79`, bUSDC-ARGUS `0x4b41…3CD4`); `require_fresh` (AF-11) and `require_safe_nonce` (12, before every round) passed; **the `--simulate` dry run (AF-109) read all three: `PORTAL9_CANARY_USDC_PLAN` and `_DRYRUN` lines with the live price (USDC 1e18, bUSDC-EURC 0.99995, bUSDC-ARGUS 0.99965), the $50 buy (50,000,000 raw; 50.0025 and 50.0175 units), each basket's `mint` of the shortfall as an `eth_call` with the constituent allowances overridden (`ok`), each approval's `cast estimate` (55,772; 55,832 / 55,831 / 45,933; 55,820 / 49,466 / 45,933), the exact fill read as `V4TooLittleReceived` and the minimum out (the fill less 1%), "the dry run read 3 canaries, nothing sent"**; then **24 real buys** (3 canaries × 8 rounds, one block apart: `wait_next_block` satisfied by `anvil_mine`), each round's `approve(Permit2)`, Permit2 `approve`, the baskets' constituent approvals and `mint` of the shortfall, and the swap at the exact fill less 1%, every send `cast estimate` × 130% + 25,000 then `cast send --unlocked`: **"24 buys, every receipt status 1"** (blocks 23,926,430–23,926,542). The CLI entry point itself was not run: it refuses a rehearsal config (DEPLOY-12) and a loopback node (RA-T-3) by design; the production-only gates it would run first (`signer_checks` and the wallet flag, `require_approved`, `require_build_settings`, `require_audit_binding`, `require_known_arc`, `require_arc_rpc`, `require_predictions_current`, `require_offline_clean`) are named as not run in the log |
| REHEARSAL-ONLY: the audit's two attacks | as (A14): `lockCount` 3, `lockCountOf(Safe)` 2, `PORTAL9_CANARY_OTHER_LOCKS EURC 1` |
| 12.6 | `PORTAL9_CANARY_CONVERGED 8/8` after 200 mined blocks (block 23,926,760; 100 in the plain runs: the USDC rounds mined blocks of their own) |
| 12.7 | the keeper's driver at **`bbade053`** (B13; its rehearsal lane and runtime at `ARC_MAX_TX_GAS` 16,777,216): `expectedLaunchesFrom` `manifest`, 8 expected = 8 discovered; 30 passes, 0 refusals, **71 sends, all proved** (`crankBuy` 8, `crankLiquidity` 8, `pushTreasury` 8, `claimDividendsFor` 9, `claimCreatorLeg` 8, `redeem` 8, `distribute` 8, `withdraw` 14): **the USDC launch's cranks and dividend pushes moved real native USDC** |
| 12.8–12.9 | the claims at nonce **12** (the Safe's USDC 1,169,633,256 before and after: the keeper's `claimCreatorLeg` paid first, as in (A14)); dry runs 8 / 8 |
| 12.11 | the unpause at nonce **13** (60,544 gas); `launchesPaused` false; **`nonce()` 14** |

**What this proves and what it does not.** On an EVM that runs Arc's USDC precompile, every USDC-moving step of the
deploy (the USDC canary's launch, the fund, `canary-trade-usdc`'s 24 buys with their dry run, the keeper's USDC cranks
and pushes, the claims) executes as the plain rehearsal's stand-in predicted: the same transaction counts, nonces and
outcomes, the USDC figures the same, the gas within tens of thousands. It does not prove the production entry point's
gates, the wallet flag (`--ledger` / `--trezor` / `--account`) or the official host: those are deploy day's. The Arc
Foundry node ran a `Zero6` fork; mainnet is past it.

**2. The standard rehearsal (plain anvil 1.7.1, the stand-in; as (A14)) with keeper `bbade053`.** `127.0.0.1:8574`,
`--hardfork prague`. Attempts 1 and 2 (25 CU/s) stopped at `usdc` and at `gas` on the official host's `-32603 internal
error` at a fork's first account fetches (the host under bursts, as (A13) and (A14): the native run had just consumed
its share). Attempt 3 at `--compute-units-per-second 15` (15:15–15:19 UTC) passed every step to 12.6, then the keeper's
driver refused with `discovery head regressed`: **the native run's keeper store (`portal9-keeper-rehearsal.anvil.sqlite`,
cursor at block 23,926,760) was still beside the report**, above this fork's head, which `--fresh` does not move aside
(found, not fixed: remove the `.sqlite` between rehearsals; (A14) removed it after its run). With it removed, `crank` to
`unpause` ran on the same fork (15:19–15:20 UTC). Every figure is (A14)'s: stage A 17 tx 38,232,544; stage B 9 tx
5,386,836; bundle 1 **2,338,555**; bundle 2 2,966,218 (2,966,090); signers 238,241; `check` 256 / 0; the manifest
byte-identical; the eight canaries at nonces 3–10 with (A14)'s gas to within 2; the fund 327,237; 8 × 30 = 240 trader
buys all status 1; converged 8/8 after 100 blocks (block 23,926,643); the keeper's driver 8 = 8, 30 passes, 0 refusals,
**71 sends all proved**; the claims 844,020 (the Safe's USDC unchanged); dry runs 8 / 8; the unpause 60,544, **`nonce()`
14**.

**3. The fork suites on Arc Foundry's forge (the `arc-fork` CI job's shape, round-6 R6).** `arc-forge test
--match-path 'test/*/fork/*' --threads 1` with its own `--out out/arc --cache-path cache/arc` (a cold build of the 342
files: 1,466 s, 9.6 GB resident; the same solc 0.8.26 and settings), `ARC_RPC_URL` the official host: **28 suites, 204 /
204 in 99.6 s**, the same result as plain forge's `make test-fork` (28 suites, 204 / 204 in 47 s), the cheatcode mocks
(`test/arc/ArcUsdcPrecompiles.sol`) included. `.github/workflows/portal9.yml`'s new `arc-fork` job runs the same on
GitHub (informational, `continue-on-error`; the Linux x86_64 archive pinned by its published sha256; never
`foundry-rs/foundry-toolchain`); hosted CI is still blocked (AF-28), so it has not run there.

**What is committed from these runs, and what is not.** **Committed:** this log's two sections (`# A15-native …`, `# A15
…`; the two aborted plain attempts wrote only their header lines, not kept). **Not committed** (fork-time values only,
so (A13)'s files are kept): the eight canary batches and the fund batch with their sidecars (the same calls, targets
and selectors; the launch deadline and the price-dependent words differ), the keeper report (71 `actionId`s and
`finishedAt`), the anvil config (the created Safe written into it; restored); the manifest, the predicted file and the
configure, baskets and claims batches did not change at all. The run's `.sqlite` and Safe-state files were removed.

### (A14) The preflight after bundle 1 rehearsed with the extension (2026-10-26 UTC, run A14, session (am-11))

`tools/portal9-rehearsal --fresh all` on a fresh anvil 1.7.1 fork of Arc at 23,926,200 (`127.0.0.1:8571`; `ARC_RPC_URL`
the official host, taken from `rpc.py`'s `OFFICIAL_ENDPOINTS` and put on anvil's own argv, never typed; `--accounts 0
--auto-impersonate --chain-id 5042 --hardfork prague --retries 20 --fork-retry-backoff 2000`), `REHEARSAL_KEEPER_ROOT` a
clean temporary worktree of the keeper at **`14a9c77d`** (`git worktree add`, `npm ci` 17 packages, Node 24.21.0,
removed after), the build cache warm from this run's `forge build --force`. **Three attempts.** Attempts 1 and 2
(11:46 and 11:47 UTC, `--compute-units-per-second 100`) stopped at step `usdc`, the fork's first upstream account fetch
(the USDC implementation `0xC6AD…3cA6`) answering `-32603 internal error` from the official host, the same failure as
(A13)'s attempt 1; probed by hand, the host answered that account's `eth_getTransactionCount` at the pin five times in a
row at a 3 s spacing and then refused the next five accounts asked in a burst, so the error is the host under bursts,
not the account. Each anvil was stopped and its state removed. **Attempt 3 (11:49–11:53 UTC, 3 min 51 s wall) at
`--compute-units-per-second 25` passed every step in one pass.** `predict`: the predicted file equals the recomputed
predictions (byte-identical to the committed one, as since `3fe7f7b7`); bundle 1 29 calls, bundle 2 as in (A12).

| Step | Result |
|---|---|
| stage A / B | 17 tx, 38,232,544 gas / `prewire` 36 / 0, then 9 tx, 5,386,836 gas (unchanged since (A12)) |
| bundle 1, 2 | Safe tx nonces 0, 1: **2,338,555** and 2,966,090 gas; `nonce()` 1, 2 |
| `check` | `Portal9 check passed`, **256 / 0** |
| signers | Safe tx nonce 2 (238,241 gas) → `nonce()` 3 |
| 12.2 `bundle --rpc-url --safe-nonce 3` | the manifest: 8 canaries (6 quotes + 2 baskets), 0 skipped, 0 dropped; built at block 23,926,252, Safe `nonce()` 3; chain 5042, Safe `0xa9bf…95c5`: **byte-identical to the committed (A13) manifest** |
| 12.3 the eight canaries | Safe tx nonces 3–10 (USDC 11,211,643; EURC 11,836,191; cirBTC 11,366,522; XAUM 11,215,316; ARGUS 11,277,635; GBPA 11,271,919; bUSDC-EURC 11,530,780; bUSDC-ARGUS 11,453,512; (A13)'s to within 2 gas); `launchesPaused` true before and after each; `allowance(Safe, Portal)` 0 after each; `PORTAL9_CANARY_DEVLOCK EURC … 1` |
| 12.4 fund | Safe tx nonce 11 (327,237 gas): six transfers; `nonce()` 12 = the manifest's `fund.nonceAfter` |
| 12.5 trades | 8 × 30 = 240 buys, all status 1 (2.92–3.95 M gas a round) |
| 12.6 | `PORTAL9_CANARY_CONVERGED 8/8` after 100 mined blocks (block 23,926,643) |
| 12.7 | the keeper's driver at `14a9c77d`: `expectedLaunchesFrom` `manifest`, 8 expected = 8 discovered; 30 passes, 0 refusals, **71 sends, all proved** (`crankBuy` 8, `crankLiquidity` 8, the treasury, claim, redeem, distribute and withdraw duties as in (A13)); the report differs from the committed one only in its `actionId`s and `finishedAt` |
| 12.8 claims | Safe tx nonce 12 (844,020 gas): the Safe's USDC 1,169,633,256 before and after; `nonce()` 13 |
| dry runs | `ctoApply` from the desk and `recoverLeg` from the Safe: ok on all eight |
| 12.11 unpause | Safe tx nonce 13 (60,544 gas); `launchesPaused` false; **`nonce()` 14** = the manifest's `unpause.nonceAfter` |

**The freshness extension after bundle 1, end to end (AF-202), on the same fork at `nonce()` 14, in a temp copy of the
`.anvil` config** (the one the run wrote the created Safe into): `remeasure.py freshness` 810 blocks old, 169,190 left;
`remeasure.py extend --rpc-url <the loopback>` moved `measuredAtBlock` 23,926,200 → 23,927,010 and no other byte (the
`diff` is that one line; the Safe's `nonce()` 14 read); `_standIns` stripped from a second copy (DEPLOY-15: a rehearsal
config is never approved) and `approve --by M --extension --baseline <the copy before>` recorded the extension (25 pinned
values exact, `outOfBand` none, `extension.measuredAtBlock` 23,927,010); `remeasure.py check` PASSED; `preflight.py
--safe-nonce 14` offline: nothing about the option, the approval accepted, the 15 refusals all the rehearsal config's
stand-ins and "no --rpc-url"; the same with a normal approval: `--safe-nonce 14 above 0 is accepted only after bundle
1 … the approval is not an extension approval`; `--rpc-url` on the loopback: refused before any request (RA-T-3, as
designed, so the CLI never runs its live checks against a local node). The live Safe checks were then run in process
against the fork with only the two production-only guards answering (the official-endpoint and local-node refusals
stay in the list): at `safe_nonce` 14 **no nonce refusal**, the Safe's code hash, `VERSION()` 1.4.1, owners, threshold
and creation transaction all verified; at `safe_nonce` 0 the list gains exactly `the Safe's nonce() is 14, not 0: it
has executed a transaction before bundle 1 (gate check 15)`. The scripts and outputs are in the session log (am-11).

**What is committed from this run, and what is not.** The regenerated `.anvil` set was compared with (A13)'s value by
value. **Committed (a real change):** this log (`portal9-rehearsal-log.anvil.txt`, attempt 3's section; the two aborted
attempts wrote only their two header lines, not kept). **Not committed (fork-time values only, so (A13)'s files are
kept):** the manifest and the predicted file are byte-identical; the eight canary batches and the fund batch with their
sidecars differed only in calldata words (the launch deadline, the price-dependent amounts the fork's clock moves) and
so `meta.checksum`; the claims batch did not change at all; the keeper report only in its 71 `actionId`s and
`finishedAt`. So both anchor sheets stand, `test_runbook.py`'s pin (44421737) stands, `portal9-deploy-config.anvil.json`
keeps its committed placeholder Safe (restored), and the run's `.sqlite` and Safe-state files were removed.

### (A13) The final keeper (`14a9c77d`) at 12.7 reads the manifest; the manifest names its chain and Safe (2026-10-26 UTC, run A13, session (am-10))

`tools/portal9-rehearsal --fresh all` on a fresh anvil 1.7.1 fork of Arc at 23,926,200 (`127.0.0.1:8571`; `ARC_RPC_URL`
the official host, on anvil's own argv), `REHEARSAL_KEEPER_ROOT` a clean temporary worktree of the keeper at
**`14a9c77d`** (run B12; `git worktree add`, `npm ci` 17 packages, removed after), Node 24.21.0, `FOUNDRY_SKIP` every
`test/` directory but `test/rehearsal`. **Two attempts.** Attempt 1 (01:48 UTC) stopped at the first step after `node`
(`usdc`): the fork's first upstream account fetch answered `-32603 internal error` (the official host; the forge-side
error names the USDC implementation `0xC6AD…3cA6`); the anvil was stopped, its state removed, and a fresh fork started.
**Attempt 2 (01:50–01:54 UTC, 3 min 53 s wall): every step passed in one pass.** `predict`: the predicted file equals
the recomputed predictions (byte-identical to the committed one, as since `3fe7f7b7`); bundle 1 13,726 bytes (29
calls), bundle 2 3,888 bytes, as in (A12).

| Step | Result |
|---|---|
| stage A / B | 17 tx, 38,232,544 gas / `prewire` 36 / 0, then 9 tx, 5,386,836 gas (unchanged since (A12)) |
| bundle 1, 2 | Safe tx nonces 0, 1: 2,338,555 and 2,966,090 gas; `nonce()` 1, 2 |
| `check` | `Portal9 check passed`, **256 / 0** |
| signers | Safe tx nonce 2 → `nonce()` 3 |
| 12.2 `bundle --rpc-url --safe-nonce 3` | the manifest: **8 canaries (6 quotes + 2 baskets), 0 skipped, 0 dropped; built at block 23,926,252, Safe `nonce()` 3; chain 5042, Safe `0xa9bf…95c5`** (the two fields are new in run A13; the tool checked them against the fork's `eth_chainId` and every canary batch before writing) |
| 12.3 the eight canaries | Safe tx nonces 3–10, 11.21–11.84 M gas each (USDC 11,211,643; EURC 11,836,191; cirBTC 11,366,524; XAUM 11,215,316; ARGUS 11,277,635; GBPA 11,271,919; bUSDC-EURC 11,530,780; bUSDC-ARGUS 11,453,512); `launchesPaused` true before and after each; `allowance(Safe, Portal)` 0 after each |
| 12.4 fund | Safe tx nonce 11 (327,237 gas): six transfers to the trader; `nonce()` 12 = the manifest's `fund.nonceAfter` |
| 12.5 trades | 8 × 30 = 240 buys, all status 1 |
| 12.6 | `PORTAL9_CANARY_CONVERGED 8/8` after 100 mined blocks (block 23,926,643) |
| 12.7 | the keeper's driver at **`14a9c77d`**: **`expectedLaunchesFrom` `manifest`** (`canaryManifest` = the `.anvil` manifest, `canaries` its eight, `skippedCanaries` and `droppedCanaries` empty), **8 expected = 8 discovered**; 30 passes, 0 refusals, **71 sends, all proved** (`crankBuy` 8, `crankLiquidity` 8, `pushTreasury` 8, `claimDividendsFor` 9, `claimCreatorLeg` 8, `redeem` 8, `distribute` 8, `withdraw` 14; all five duties proved on each of the eight launches); the driver accepted the regenerated manifest with its `chainId` and `safe` (it refuses either when they are not the deployment's) |
| 12.8 claims | Safe tx nonce 12 (844,020 gas): the Safe's USDC 1,169,622,756 before and after (nothing to claim yet, as in every rehearsal); `nonce()` 13 |
| dry runs | `ctoApply` from the desk and `recoverLeg` from the Safe: ok on all eight, the creator of record still the Safe |
| 12.11 unpause | Safe tx nonce 13 (60,544 gas); `launchesPaused` false; **`nonce()` 14** = the manifest's `unpause.nonceAfter` |

**What is committed from this run, and what is not.** The regenerated `.anvil` set was compared with (A12)'s value by
value. **Committed (real changes):** `portal9-canary-manifest.anvil.json` (`chainId` 5042 and `safe` added, the
`_comment` says so; every other value identical, `builtAtBlock` 23,926,252 included), `portal9-keeper-rehearsal.anvil.json`
(the driver's new fields `expectedLaunchesFrom`, `canaryManifest`, `canaries`, `skippedCanaries`, `droppedCanaries`; the
same 71 sends and journal; new `actionId`s and `finishedAt`), and this log. **Not committed (fork-time values only, so
(A12)'s files are kept):** the eight canary batches and the fund batch with their sidecars differed only in the launch
deadline word (1791572849 → 1791572689), the price-dependent amounts the fork's clock moves (the EURC opening buy
44,421,737 → 44,419,516 and its `minTokensOut`; the ARGUS, XAUM and EURC seeds and approvals; the baskets' mint amounts
and the terms hash; the fund's five transfer amounts) and, from those, `meta.checksum`; the USDC, GBPA and cirBTC
batches differed in the deadline alone. So both anchor sheets stand, `test_runbook.py`'s pin (44421737) stands, and the
claims batch did not change at all. `portal9-deploy-config.anvil.json` keeps its committed placeholder Safe (the run
writes the created Safe, its creation transaction and the stand-in signers into it; restored), the predicted file is
byte-identical, and the run's `.sqlite` and Safe-state files were removed.

### (A12) Six quotes, eight canaries, EURC on two pools: the `.anvil` set regenerated (2026-10-25 UTC, run A12, session (am-9))

`tools/portal9-rehearsal --fresh all` on a fresh anvil 1.7.1 fork of Arc at 23,926,200 (`127.0.0.1:8571`; `ARC_RPC_URL`
the official host, on anvil's own argv), `REHEARSAL_KEEPER_ROOT` a clean worktree of the keeper at **`0220297c`** (run
B10; made with `git worktree add`, removed after), Node 24.21.0, `FOUNDRY_SKIP` every `test/` directory but
`test/rehearsal`; 23:28–23:32 UTC, 3 min 57 s wall; every step passed in one attempt. The regenerated `.anvil` set is
committed: the configs (re-measured at the pin with the fixed head 24,004,120: EURC on two pools, WETH not admitted),
bundles 1–2, **eight** canary bundles and sidecars (the WETH files removed), the fund and claims bundles, **the canary
manifest** `portal9-canary-manifest.anvil.json`, the two anchor sheets (regenerated with `verify_batch.py anchors` against
the fork after the run, with the rehearsal Safe and its owners in a temp copy of the config: bundles 1–2 at nonces 0–1,
the eight canaries, the fund and the claims at nonces 3–12, every argument re-derived or bounded, AF-16's live values
printed), the keeper report and this log's section. The predicted file is byte-identical (`src/` unchanged).

| Step | Result |
|---|---|
| Predictions and bundles 1–2 | `portal9-predicted-addresses.anvil.json` equals the recomputed predictions (17 line contracts, the Portal `0xedB5e898…3574`); bundle 1 **29 calls** (6 `admitQuote`, 5 `setPricePools`, EURC's with two pools), bundle 2 6 |
| Stage A / pre-wire / stage B | 17 transactions, **38,232,544 gas** / 36 checks, 0 mismatches / 9 transactions, **5,386,836 gas** (as (A6), (A6b): the bytecode is unchanged) |
| Bundle 1 / bundle 2 / signer set | Safe nonces 1 / 2 / 3: **2,338,555** gas (29 calls; (A6): 2,524,016 for 31) / 2,966,329 / 238,241 |
| Checker (step 10) | `CheckPortal9`: **256 checks, 0 mismatches** (264 with nine canaries: WETH's admission rows gone, EURC's second pool added) |
| 12.2 | `bundle --rpc-url --safe-nonce 3`: 10 canary files (8 launches, fund, claims) and **the manifest: 8 canaries (6 quotes + 2 baskets), 0 skipped; nonce() after the canaries 11, after the fund 12, after the claims 13, after the unpause 14**; built at block 23,926,252 |
| 12.3 | 8 canary Safe transactions, Safe tx nonces **3–10** (`nonce()` 4…11), **11.21–11.84M gas**; before and after each `launchesPaused` true, a trader `launch` reverts `LaunchesPaused`, every allowance to the Portal 0; `PORTAL9_CANARY_DEVLOCK EURC 0xc89428a0…bc52 1 9417192158183172683371295 0 1791054460` (the EURC canary token and vault lock id are (A6)'s; the amount follows EURC's two-pool price) |
| 12.4 | the fund bundle at nonce **11** (`nonce()` 12), **6 transfers** (USDC, EURC, cirBTC, XAUM, ARGUS, GBPA), 327,237 gas; the trader received exactly the batch's amounts |
| 12.5 | 8 rounds × **30** transactions (8 canaries; 33 with nine), all status 1 (3.95M, 3.55M, then 2.92M gas a round) |
| REHEARSAL-ONLY: the audit's two attacks | as (A6): a stranger's 1-wei WETH lock for itself and its lock of 1 raw unit of the EURC canary token for the Safe (`lockCount` 3, `lockCountOf(Safe)` 2); `PORTAL9_CANARY_OTHER_LOCKS EURC 1` |
| 12.6 | `PORTAL9_CANARY_CONVERGED 8/8` after 100 mined blocks (block 23,926,643) |
| 12.7 | the keeper's driver at **`0220297c`**: **`expectedLaunches` 8 (from the config's admitted quotes and baskets) = 8 discovered = the manifest's `counts.canaries`**; 30 passes, 0 refusals, **71 sends, all included and proved** (`crankBuy` 8, `crankLiquidity` 8, `pushTreasury` 8, `claimDividendsFor` 9, `claimCreatorLeg` 8, `redeem` 8, `distribute` 8, `withdraw` 14; 80 with nine canaries) |
| 12.8–12.9 | the claims bundle at nonce **12** (`nonce()` 13; 844,020 gas; nothing left: the keeper's `claimCreatorLeg` paid first, the Safe's USDC 1,169,565,004 before and after); dry-runs 8 / 8 |
| 12.11 | the unpause at nonce **13**: `launchesPaused` false, Safe `nonce()` **14** (the manifest's `unpause.nonceAfter`) |
| Totals | **14 Safe executions** (bundles 1–2, the signer set, 8 canaries, the fund, the claims, the unpause); the trader's 240 buys and the keeper's 71 sends all status 1 |

Not run here: the event scans and `etherscan-launch --verify` (run A6's evidence stands for the unchanged bytecode; the
eventscan's expected launch set now follows the manifest, `test_eventscan.py` `TestCanaryManifest`). Raw log: this
run's section of `portal9-rehearsal-log.anvil.txt` (headed `# A12 rehearsal log`).

### (A6b) AF-136's fix rehearsed: the `.anvil` set unchanged (2026-10-20 UTC, run A6b, session (am-4))

The same procedure as (A6), on contracts `9e28c23e` (AF-136: the rehearsal gate's block-hash probe returns
`0x00 ‖ blockhash(n)`, so EIP-3541 no longer refuses an `0xEF…` hash; `script/` and `test/` only, `src/` =
`45f3f996`'s): `tools/portal9-rehearsal --fresh all` on one fresh anvil 1.7.1 fork of Arc at **23,926,200**
(`127.0.0.1:8571`, the (V5) flags, `ARC_RPC_URL` official host on anvil's argv), `FOUNDRY_SKIP` for every `test/`
directory but `test/rehearsal`, the keeper's driver from `portal9/audit-final-1-keeper` **`e84f5648`** at 12.7
(`REHEARSAL_KEEPER_ROOT` the keeper worktree, node 24.21.0). **One attempt**, 02:57–03:01 UTC, every step passed, no
endpoint error. The figures equal (A6)'s: stage A 17 transactions, 38,232,544 gas; stage B 9, 5,386,836;
`CheckPortal9` 264 / 0; the nine canaries, 8 × 33 trades, `PORTAL9_CANARY_CONVERGED 9/9` at 23,926,621; the keeper
9 / 9 launches, 30 passes, the same 350 actions (80 sends, as (A6)); claims at nonce 14, unpause at 15. Peak resident memory
(sampled every 2 s): forge 2.13 GB, anvil 0.40 GB, node 0.35 GB, all sampled processes 2.82 GB.

**Compared with (A6)'s committed set:** byte-identical: the predictions (all 18 equal report §12), bundles 1–2, the
canary-fund and claims bundles. Differing only in fork-time values, so **nothing was committed** (the set stays
(A6)'s, `3135b845`): the nine canary launch bundles and sidecars (the launch `deadline` 1,791,572,663 →
1,791,572,673, the checksum with it; the bUSDC-ARGUS launch's `expectedTermsHash` too, because that basket's
`minCrankRaw` is "$1 of basket at the admission price" and ARGUS is TWAP-priced: 1,000,049,997,500,124,926 in (A6),
1,000,099,994,999,999,963 here; recomputing the hash with (A6)'s value gives (A6)'s `0x6478d058…` exactly); the keeper
fixture (`finishedAt` and the random `actionId`s only); the anvil config (the run's own Safe, creation transaction
and stand-in signers, as in every run). The run's log section and its Safe state and sqlite went to the run's
scratchpad, not to this log. anvil stopped; its `~/.foundry/anvil/tmp` state (796 MB, 1 entry) removed.

### (A6) The final build rehearsed, the `.anvil` set regenerated (2026-10-19, run A6, session (am-3))

`tools/portal9-rehearsal --fresh all` on one fresh anvil 1.7.1 fork of Arc at **23,926,200** (`127.0.0.1:8571`,
forking from `ARC_RPC_URL`, official host; the same flags as (V5)), `FOUNDRY_SKIP` for every `test/` directory but
`test/rehearsal`, the build of `45f3f996` (`src/` of runs A5…A5c: AF-100…AF-103, AF-120…AF-122).
- **Step 12.7:** the keeper's own driver from `portal9/audit-final-1-keeper` **`e84f5648`** (run B7: ABIs vendored at
  `45f3f996`, `checkLaunchedBy`), `REHEARSAL_KEEPER_ROOT` the keeper worktree, node 24.21.0.
- 23:47–23:51 UTC, no step resumed, no fix needed. Two earlier attempts were discarded with their nodes (outputs moved
  to the run's scratchpad, the committed set restored before the next): (1) `canary` refused at `canary-bUSDC-ARGUS`:
  the local-rehearsal gate's block-hash probe (`Portal9DeployBase._blockhashProbe`) returns `blockhash(n)` as contract
  code, and that fork's `blockhash(23,926,279)` began with `0xEF`, which EIP-3541 refuses
  (`CreateContractStartingWithEF`); rehearsal-only, about 1 in 256 per gated call (AF-136); (2) the endpoint answered
  `-32603 internal error` to one account fetch at step `gas` and the transaction stayed pending (transient).

| Runbook step | Result |
|---|---|
| 1, 3 | Safe `0xA9BF19e9…95c5` (the same canonical-factory address as every earlier run); `predict`: the 17 line contracts and the Portal (`0xedB5e898…3574`) equal the deploy-scripts report §12, every one moved since (final) but the VestingVault's |
| 4, 5 | stage A **17 transactions, 38,232,544 gas**; `prewire` 36 checks, 0 mismatches; stage B **9, 5,386,836 gas** |
| 6–10 | bundle 1 at nonce 0, bundle 2 at nonce 1, the signer set: `nonce()` 1, 2, 3 (gas used 2,524,016 for bundle 1's 31 calls, 2,884,576 for bundle 2's 6, 238,241 for the signer set; read from the log in run A8); `CheckPortal9` **264 / 0** |
| 12.1–12.4 | the nine canary Safe transactions (`nonce()` 4…12); `PORTAL9_CANARY_DEVLOCK EURC 0xc89428a0…bc52 1 9418116364651245640310052 0 1791054283` (vault lock id 1, 9,418,116.36 tokens); fund `nonce()` 13 |
| 12.5 | 8 rounds × 33 transactions, all status 1 (3.27–4.44M gas a round) |
| **REHEARSAL-ONLY: the planted locks** | `lockCount` 3, `lockCountOf(Safe)` 2; `PORTAL9_CANARY_OTHER_LOCKS EURC 1` |
| 12.6 | `PORTAL9_CANARY_CONVERGED 9/9` after 50 mined blocks (block 23,926,621) |
| 12.7 | the keeper's driver at **`e84f5648`**: 9 / 9 launches, 30 passes, **80 sends, all included and proved** (`crankBuy` 9, `crankLiquidity` 9, `pushTreasury` 9, `claimDividendsFor` 10, `claimCreatorLeg` 9, `distribute` 9, `redeem` 9, `withdraw` 16); all five duties proved on each launch; **`checkLaunchedBy`: every canary's `Launched.launcher` is the Safe** |
| 12.8–12.9 | the claims bundle at nonce 13: `nonce()` 14 (nothing left: the Safe's USDC 1,169,627,905 before and after; the keeper's `claimCreatorLeg` paid first); dry-runs 9 / 9 |
| 12.11 | scan `--stage final`, 23,926,209–23,926,996 (the block before the unpause), with two spellings of the node: **194 logs** (9 `Launched`, 3 `Locked`: the dev lock compared, the two planted ones third-party), 0 unknown, **CLEAN**, `crossChecked` 1; **every `Launched` names the Safe as creator and as `launcher`**. `tools/portal9-deploy etherscan-launch --verify` on the nine canaries: **36 / 36 parts** initCode == factory, runtime == `eth_getCode`, `recompiledEqual`, each launch's `launcher` the Safe.<br>`unpause` → `launchesPaused` false, `nonce()` **15** |

313 logged sends + the keeper's 80, all status 1; 15 Safe executions. **Committed (AF-112's remainder):** the `.anvil`
predictions, bundles 1–2, the eleven canary bundles and sidecars, both SafeTx anchor sheets (regenerated by
`verify_batch.py anchors` from the run's config, Safe owners `0xa11ce` / `0xb0b01`, threshold 2; each of the 13
anchors equals the digest the Safe executed at that nonce), the keeper fixture, this run's log section, and
`launch_verify.py`'s fixture (the USDC canary, re-captured at block 23,926,996). The anvil config keeps its placeholder
Safe; the Safe state and the keeper's sqlite moved out. Peak memory: forge 2.95 GB resident (the largest process), all
sampled processes 2.6 GB, anvil 0.39 GB (16 GB Mac). anvil stopped; `~/.foundry/anvil/tmp` (796 MB, 1 entry) removed.

### (final) The hand-off rehearsal: the final keeper `f2c99fbc` at step 12.7 (2026-10-14)

The same procedure as (ai): one fresh anvil 1.7.1 fork of Arc at **23,926,200** (`127.0.0.1:8571`, the same flags), with
`FOUNDRY_SKIP` for every `test/` directory but `test/rehearsal`.
- **Contracts:** `da133857`, `src/` byte-identical to `e8faa2af` (the reserve 204,000; DR-C-95 decided, option D: no
  `src/` change).
- **Tooling:** as (ai). `verify_batch anchors` + `verify --rpc-url` the node before every Safe execution.
- **Step 12.7:** the keeper's own driver from a pinned `git archive` of **`f2c99fbc`** (`portal9/keeper-followup`, PR
  #152, the re-audit fixes RA-K-1…RA-K-5; node 24.21).
- Log section "Hand-off final (aj)", with the manual commands' results appended; 05:15–05:26 UTC; no step resumed, no
  fix needed.

| Runbook step | Result |
|---|---|
| 1, 3 | Safe `0xA9BF19e9…95c5` verified; `predict` / `bundle`: the predictions and bundles 1–2 byte-identical (predicted `f8e1943c6c64`, as (ai)) |
| 4, 5 | stage A **17 transactions, 38,214,365 gas**; `prewire` 36 checks, 0 mismatches; stage B **9, 5,382,528 gas** (all as (ai)) |
| 6–8 | before each Safe execution: `verify_batch anchors` + `verify --rpc-url` the node.<br>Bundle 1 at nonce 0 (SafeTx `0x05e301ac…fbdd`) and bundle 2 at nonce 1 (`0x37fddf96…1a94`): **PASSED, every argument re-derived** (the same hashes as (ai)).<br>`nonce()` 1, 2, 3 |
| 10 | `CheckPortal9` and `check --safe-nonce 3`: **264 / 0** and **26 / 0**; scan `--stage configured`, 23,926,209–23,926,246: 53 logs, 0 unknown, **CLEAN** |
| 12.1–12.4 | the nine canary bundles (nonces 3–11) and the fund bundle (12), anchored in one sheet: each `verify` **PASSED**.<br>9 canary Safe transactions (`nonce()` 4…12, 11.21–11.75M gas); `PORTAL9_CANARY_DEVLOCK EURC 0x3f3FF62F…9a1A 1 9418116356338815469488573 0 1791054548` (the amount as (ai)); fund `nonce()` 13, exact |
| 12.5 | 8 rounds × 33 transactions, all status 1 (3.27–4.44M gas a round) |
| **REHEARSAL-ONLY: the planted locks** | as (ai): `lockCount` 3, `lockCountOf(Safe)` 2; `CanaryPortal9Status` still finds lock id 1, `PORTAL9_CANARY_OTHER_LOCKS EURC 1` |
| 12.6 | `PORTAL9_CANARY_CONVERGED 9/9` after 50 mined blocks |
| 12.7 | the keeper's driver at **`f2c99fbc`**: 9 / 9 launches, 30 passes, 0 refusals, **80 sends, all proved, status 1** (its journal: 80 included), 17,571,947 gas (`crankBuy` 9, 3,553,266; `crankLiquidity` 9, 5,907,313) |
| 12.8–12.9 | the claims bundle at nonce 13 (byte-identical to the committed one): `verify` **PASSED, re-derived** (SafeTx `0x041f5621…82ac`).<br>Claims `nonce()` 14 (nothing left: the keeper's `claimCreatorLeg` paid first); dry-runs 9 / 9 |
| 12.11 | `check --safe-nonce 14`: 264 / 0 and 26 / 0.<br>Scan `--stage final`, 23,926,209–23,926,994, with two spellings of the node (with and without the trailing slash): **194 logs** (9 `Launched`, 3 `Locked`: the dev lock compared, the two planted ones third-party), 0 unknown, **CLEAN**, `crossChecked` 1.<br>`unpause` → `launchesPaused` false, `nonce()` **15** |

313 logged sends + the keeper's 80, all status 1; 15 Safe executions. Restored as (ai): the anvil config, the canary
bundles and the fund (timing only), the keeper fixture. The Safe state and the keeper's sqlite moved out. anvil
stopped; `~/.foundry/anvil/tmp` (795 MB, 1 entry) removed.

### (ai) The re-audit's tooling fixes: the deploy re-proved with every argument bound (2026-10-13)

The same procedure as (ah): one fresh anvil 1.7.1 fork of Arc at **23,926,200** (`127.0.0.1:8571`, the same flags), with
`FOUNDRY_SKIP` for every `test/` directory but `test/rehearsal`.
- **Contracts:** `e72d721f`, `src/` byte-identical to `e8faa2af` (RA-C-1 STOPPED: the reserve stays 204,000).
- **Tooling:** the re-audit's fixes (`618640bb`).
  - **`verify_batch` (RA-T-2)** anchored and verified every bundle against the node before its Safe execution: every
    argument re-derived (configure, baskets, claims) or inside its allowed set (the canaries and the fund).
  - Loopback reads accepted only for this `_standIns` config (RA-T-3); `prewire` with its default `--safe-nonce 0`
    (RA-T-11).
- **Step 12.7:** the keeper's own driver from a pinned `git archive` of **`86d03f21`** (node 24.21).
- Log section "Re-audit (ai)", with the manual commands' results appended; 04:07–04:18 UTC; no step resumed, no fix
  needed.

| Runbook step | Result |
|---|---|
| 1, 3 | Safe `0xA9BF19e9…95c5` verified; `predict` / `bundle`: the predictions and bundles 1–2 byte-identical (predicted `f8e1943c6c64`, as (ah)) |
| 4, 5 | stage A **17 transactions, 38,214,365 gas** (as (ah)); `prewire` 36 checks, 0 mismatches; stage B **9, 5,382,528 gas** |
| 6–8, **RA-T-2** | before each Safe execution: `verify_batch anchors` + `verify --rpc-url` the node.<br>Bundle 1 at nonce 0 (SafeTx `0x05e301ac…fbdd`) and bundle 2 at nonce 1 (`0x37fddf96…1a94`): **PASSED, every argument re-derived**.<br>`nonce()` 1, 2, 3 |
| 10 | `CheckPortal9` and `check --safe-nonce 3`: **264 / 0** and **26 / 0**; scan `--stage configured`, 23,926,209–23,926,246: 53 logs, 0 unknown, **CLEAN** |
| 12.1–12.4, **RA-T-2** | the nine canary bundles (nonces 3–11) and the fund bundle (12), anchored in one sheet: each `verify` **PASSED**.<br>On the node: the hook salts re-mined, the terms hashes from `previewTerms`, the seed bounds, the deadlines, the fund caps at the live prices.<br>9 canary Safe transactions (`nonce()` 4…12); `PORTAL9_CANARY_DEVLOCK EURC 0x3f3FF62F…9a1A 1 9418116356338815469488573 0 1791054646`; fund `nonce()` 13, exact |
| 12.5 | 8 rounds × 33 transactions, all status 1 (3.27–4.44M gas a round) |
| **REHEARSAL-ONLY: the planted locks** | as (ah): `lockCount` 3, `lockCountOf(Safe)` 2; `CanaryPortal9Status` still finds lock id 1, `PORTAL9_CANARY_OTHER_LOCKS EURC 1` |
| 12.6 | `PORTAL9_CANARY_CONVERGED 9/9` after 50 mined blocks |
| 12.7 | the keeper's driver at `86d03f21`: 9 / 9 launches, 30 passes, 0 refusals, **80 sends, all proved, status 1**, 17,573,129 gas (`crankBuy` 9, 3,554,579; `crankLiquidity` 9, 5,907,182) |
| 12.8–12.9, **RA-T-2** | the claims bundle at nonce 13, after the launches (its escrows on chain): `verify` **PASSED, re-derived** (SafeTx `0x041f5621…82ac`).<br>Claims `nonce()` 14 (nothing left: the keeper's `claimCreatorLeg` paid first); dry-runs 9 / 9 |
| 12.11 | `check --safe-nonce 14`: 264 / 0 and 26 / 0.<br>Scan `--stage final`, 23,926,209–23,926,994: **194 logs** (9 `Launched`, 3 `Locked`: the dev lock compared, the two planted ones third-party), 0 unknown, **CLEAN**.<br>The endpoint given twice: CLEAN, but `crossChecked` 0: answers are keyed by URL, so the same URL is one endpoint. Two spellings of it (with and without the trailing slash): CLEAN, `crossChecked` 1.<br>`unpause` → `launchesPaused` false, `nonce()` **15** |

313 logged sends + the keeper's 80, all status 1; 15 Safe executions. Restored as before:
- the anvil config;
- the canary bundles and the fund (timing only: deadlines, seed and opening-buy amounts, `minTokensOut`, fund amounts,
  and the basket canaries' terms hashes, whose `minCrankRaw` comes from the live price at admission). The hook salts
  equal `7735dfd6`'s, and the claims bundle came out byte-identical;
- the keeper fixture.

The Safe state and the keeper's sqlite moved out. anvil stopped; `~/.foundry/anvil/tmp` (794 MB) removed.

### (ah) R2-C-2: the line at the bond-read reserve 204,000 (2026-10-13)

The same procedure as (ag) (one fresh anvil 1.7.1 fork of Arc at **23,926,200**, `127.0.0.1:8571`, the same flags,
`FOUNDRY_SKIP` for every `test/` directory but `test/rehearsal`), at contracts `7735dfd6`: `src/` = `b41aa913`, the one
change being `ArgusV6TaxHook.BOND_READ_RESERVE` 204,000 (M, 2026-10-13; DR-C-94), so a new hook init code hash, the hook
salts re-mined and the local artifacts regenerated in `7735dfd6` (HookFactory `0xc20d7960…5066` is the only line address
that moved). Step 12.7 ran the keeper's own driver from a pinned `git archive` of `portal9/keeper-followup` **`9f4a20c0`**
(node 24.21). Log section "R2-C-2: reserve 204,000"; 20:53–21:07 UTC; no step resumed, no fix needed.

| Runbook step | Result |
|---|---|
| 1, 3 | Safe `0xA9BF19e9…95c5` verified; `predict` / `bundle`: the predictions and bundles 1–2 regenerated byte-identical to `7735dfd6` |
| 4 | stage A **17 transactions, 38,214,365 gas** ((ag) + 12: the HookFactory's new bytes) |
| 5 | `prewire`: **36 checks, 0 mismatches**; stage B **9, 5,382,528 gas** (as (ag)), its vault check passed |
| 6–10 | `nonce()` 1, 2, 3; `CheckPortal9` and `check --safe-nonce 3`: **264 / 0** and **26 / 0**; scan `--stage configured`, 23,926,209–23,926,246: 53 logs, 0 unknown, **CLEAN** |
| 12.1–12.4 | 9 canary Safe transactions (`nonce()` 4…12, 11.21–11.75M gas); `PORTAL9_CANARY_DEVLOCK EURC 0x3f3FF62F…9a1A 1 9418116364651245638144806 0 1791054389`; fund `nonce()` 13, exact |
| 12.5 | 8 rounds × 33 transactions, all status 1 (3.27–4.44M gas a round) |
| **REHEARSAL-ONLY: the audit's two attacks** | as (ag): a stranger's 1-wei WETH lock for itself and its lock of 1 raw unit of the EURC canary token for the Safe (`lockCount` 3, `lockCountOf(Safe)` 2); `CanaryPortal9Status` still finds lock id 1, `PORTAL9_CANARY_OTHER_LOCKS EURC 1` |
| 12.6 | `PORTAL9_CANARY_CONVERGED 9/9` after 50 mined blocks |
| 12.7 | the keeper's driver: 9 / 9 launches, 30 passes, 0 refusals, **80 sends, all proved**, 17,551,640 gas (`crankBuy` 9, 3,555,048; `crankLiquidity` 9, 5,906,223) |
| 12.8–12.9 | claims `nonce()` 14 (nothing left: the keeper's `claimCreatorLeg` paid first); dry-runs 9 / 9 |
| 12.11 | `check --safe-nonce 14`: 264 / 0 and 26 / 0; scan `--stage final`, 23,926,209–23,926,994: **194 logs** (9 `Launched`, 3 `Locked`: the dev lock compared, the two planted locks third-party), 0 unknown, **CLEAN**; again with the endpoint given twice: **CLEAN**; `unpause` → `launchesPaused` false, `nonce()` **15** |

313 logged sends + the keeper's 80, all status 1; 15 Safe executions. Restored as before: the anvil config, the canary
bundles (timing only: deadlines and amounts; the mined hook salts equal `7735dfd6`'s) and the keeper fixture (blocks and
random action ids only); the Safe state and the keeper's sqlite moved out.

### (ag) Audit round 2: the deploy re-proved end to end (2026-10-13)

The same procedure as (V5) and the keeper-fixture re-run below (one fresh anvil 1.7.1 fork of Arc at **23,926,200**,
`127.0.0.1:8571`, the same flags, `FOUNDRY_SKIP` for every `test/` directory but `test/rehearsal`), at contracts `1ba39e3f`
(`src/` byte-identical to `59143672`), with the gates audit round 2 changed: the forge gate's `_standIns` rule (R2-T-8:
`REHEARSAL_RPC` loopback, anvil, and the block-hash tie, on every gated run), `tools/portal9-deploy prewire` and stage
B's own vault check (R2-T-3), `CanaryPortal9Status`'s dev lock by depositor (R2-T-2), and the event scan's third-party
locks, endpoint head check and `firstUnlock` (R2-T-1, R2-T-9). Step 12.7 ran the keeper's own driver from a pinned
`git archive` of `portal9/keeper-followup` **`b99a2b04`** (node 24). Log section "Audit round 2"; 15:54–16:05 UTC; no step
resumed, no fix needed.

| Runbook step | Result |
|---|---|
| 1, 3 | Safe `0xA9BF19e9…95c5` verified; `predict` / `bundle`: the predictions and bundles 1–2 regenerated byte-identical |
| 4 | stage A **17 transactions, 38,214,353 gas** (the gas of (V5), to the unit) |
| 5 | `prewire`: the file equals the recomputed predictions; **36 checks, 0 mismatches** (`Portal9 pre-wire check passed`); stage B **9, 5,382,528 gas**, its vault check passed on the linked build |
| 6–10 | `nonce()` 1, 2, 3; `CheckPortal9` and `check --safe-nonce 3`: **264 / 0** and **26 / 0**; scan `--stage configured`, 23,926,209–23,926,246: 53 logs, 0 unknown, **CLEAN** |
| 12.1–12.4 | 9 canary Safe transactions (`nonce()` 4…12, 11.21–11.75M gas); `PORTAL9_CANARY_DEVLOCK EURC 0x3f3FF62F…9a1A 1 9419964552702742334572278 0 1791054709` (the Portal-deposited lock of the launch block); fund `nonce()` 13, exact |
| 12.5 | 8 rounds × 33 transactions, all status 1 (3.27–4.44M gas a round) |
| **REHEARSAL-ONLY: the audit's two attacks** | after the trades (`step_plant`, never in production): a stranger (`0x…BAD1`) locks **1 wei of WETH** (an unrelated token) for itself and **1 raw unit of the EURC canary token for the Safe**; the vault takes both (`lockCount` 3, `lockCountOf(Safe)` 2); `CanaryPortal9Status` still finds lock id 1 and prints `PORTAL9_CANARY_OTHER_LOCKS EURC 1` |
| 12.6 | `PORTAL9_CANARY_CONVERGED 9/9` after 50 mined blocks, the planted locks present |
| 12.7 | the keeper's driver: 9 / 9 launches, 30 passes, 0 refusals, **80 sends, all proved**, 17,574,159 gas (`crankBuy` 9, 3,555,511; `crankLiquidity` 9, 5,907,280) |
| 12.8–12.9 | claims `nonce()` 14 (nothing left: the keeper's `claimCreatorLeg` paid first); dry-runs 9 / 9 |
| 12.11 | `check --safe-nonce 14`: 264 / 0 and 26 / 0; scan `--stage final`, 23,926,209–23,926,994: **194 logs** (9 `Launched`, 3 `Locked`: the EURC dev lock compared, `firstUnlock` = its block + 1 day, and the two planted locks listed as third-party activity), 0 unknown, **CLEAN**; again with the endpoint given twice (cross-checked): **CLEAN**; `unpause` → `launchesPaused` false, `nonce()` **15** |

313 logged sends ((V5)'s keeper re-run 307 + the 6 planted-lock transactions) + the keeper's 80, all status 1; 15 Safe
executions. Restored as before: the anvil config (its placeholder Safe), the canary bundles (timing-dependent), and the
keeper fixture (blocks shifted by the planted transactions and random action ids only: the same launches and duty
evidence); the Safe state and the keeper's sqlite moved out.

### (V5) Full rehearsal of the V5 line (2026-10-12, the regeneration window)

`tools/portal9-rehearsal` step by step on one fresh loopback anvil fork of Arc at **23,926,200** (`127.0.0.1:8571`,
anvil 1.7.1, forking from `ARC_RPC_URL` (official host), `--chain-id 5042 --auto-impersonate --accounts 0 --hardfork
prague --compute-units-per-second 100 --retries 20 --fork-retry-backoff 2000`), `src/` at `256b3821` (the vesting vault
in stage A, C10's reserve 187,000; 204,000 since R2-C-2, rehearsed in (ah) above), plus the production read-only commands the script does not run: `tools/portal9-deploy
check` (both builds) at nonces 3 and 14, and the event scan `--stage configured` / `--stage final` on the local node.
Log: `portal9-rehearsal-log.anvil.txt` (section "V5 regeneration"); generated files: commit "Vesting vault: regenerated
local deploy artifacts". Builds used `FOUNDRY_SKIP` for every `test/` directory but `test/rehearsal` (16 GB machine; not a
compiler setting); the `usdc` step's `forge inspect` compiles only its stand-in.

| Runbook step | Result |
|---|---|
| 1 | canonical Safe 1.4.1 proxy `0xA9BF19e9…95c5` created (tx `0x73a66869…aa19`, block 23,926,207); `Safe creation verified` |
| 3 | `predict` + `bundle`: 17 line contracts (`line.VestingVault`, no `lockVault`) + the Portal `0x92C9A0Eb…142b`; bundle 1 31 calls, bundle 2 6 |
| 4–5 | stage A **17 transactions, 38,214,353 gas**; stage B **9, 5,382,528**; all status 1 |
| 6, 8, 9 | bundle 1, bundle 2, `setSignerSet`: `nonce()` 1, 2, 3 |
| 10 | `CheckPortal9` (DEPLOY-16 vault pins included) and `tools/portal9-deploy check --safe-nonce 3`: **264 checks, 0 mismatches** (plain), **26, 0** (linked); event scan `--stage configured`, blocks 23,926,209–23,926,246: 53 logs, 0 unknown, no `Locked`, **CLEAN** |
| 12.1–12.3 | all seven quotes funded; 11 canary files (9 launches, fund, claims); 9 canary Safe transactions, `nonce()` 4…12 (11.2–11.8M gas each); before and after each `launchesPaused` true, a trader `launch` reverts `LaunchesPaused`, every allowance to the Portal (and to the basket) 0; 9 `PORTAL9_CANARY_TOKEN` lines, the Safe as creator and payee |
| 12.2 / 12.6 dev lock | the EURC canary's lock: `PORTAL9_CANARY_DEVLOCK EURC 0x3f3FF62F…9a1A 1 9418116364651245638144806 0 1791054389` (vault lock id 1, 9,418,116.36 tokens locked for the Safe, none released, first unlock one day after the launch) |
| 12.4 | canary-fund: `nonce()` 13; the trader received exactly each of the 7 amounts |
| 12.5–12.6 | 8 rounds × 33 transactions, all status 1 (3.27–4.44M gas a round); `PORTAL9_CANARY_CONVERGED 9/9` after 50 mined blocks |
| 12.7 | `CanaryPortal9Crank` from the keeper (`REHEARSAL_CRANK=canary`): 9 transactions, 7,621,559 gas, all status 1. **Re-run with the keeper's driver (2026-10-13, keeper fixture):** a second fresh fork, the same steps and figures to the gas (stage A / B, nonces 1–15, `check` 264 / 0 and 26 / 0 at nonces 3 and 14, configured scan 53 logs CLEAN, 9 canaries, 8 × 33 trades, converged 9 / 9 after 50 blocks), step 12.7 by `keeper/scripts/rehearse-p9.ts` at `portal9/keeper-followup` `994ddf95` (`REHEARSAL_KEEPER_ROOT`, no `REHEARSAL_CRANK`): 9 / 9 launches discovered, 30 passes, 80 sends all proved, 17,532,124 gas (`crankBuy` 9, 3,555,503; `crankLiquidity` 9, 5,907,251); all five duties proved on each launch; fixture `portal9-keeper-rehearsal.anvil.json` regenerated. Claims then had nothing to claim (the Safe's USDC 1,169,386,407 before and after, as in (j)); final scan blocks 23,926,209–23,926,988, 192 logs (9 `Launched`, exactly one `Locked`), 0 unknown, CLEAN; `nonce()` 15 |
| 12.8 | claims: `nonce()` 14; the Safe's USDC 1,167,905,904 → 1,169,585,904 |
| 12.9 | CTO and recovery `eth_call` dry-runs on all 9: ok; creator of record still the Safe |
| 12.11 | `check --safe-nonce 14`: 264/0 and 26/0; event scan `--stage final`, blocks 23,926,209–23,926,627: 154 logs (9 `Launched`, **exactly one vesting-vault `Locked`**, the EURC canary's), 0 unknown, **CLEAN**; `unpause` → `launchesPaused` false, `nonce()` **15** |

316 logged sends, all status 1; 15 Safe executions, each with 2 `approveHash`. **Fixed in this run (tooling, not
`src/`):** (1) the gate's `_creationReceiptHead` read a fixed `(blockHash, blockNumber)` head, and anvil 1.7.1's receipt
carries `blobGasPrice`, which sorts first: stage A's simulation reverted in that decode; the decode now skips
up to two leading EIP-4844 keys and still fails closed (Arc's official RPCs send neither key; `test_I6_receiptHeadReads
EveryReceiptShape`); (2) `step_fundcanary` funded five quotes since Tooling D1 I2 admitted XAUM and GBPA: the XAUM canary
batch reverted for want of its seed; both are now funded from real holders (`H_XAUM`, `H_GBPA`), and a holder without
native gas gets local gas (`anvil_setBalance`, REHEARSAL-ONLY, logged); (3) the keeper's rehearsal driver
(`portal9/keeper-followup` `fcb07c49`, read from a `git archive` copy) refuses a nine-launch line ("expected five quotes
plus two baskets"), so `step_crank` gained `REHEARSAL_CRANK=canary`, which runs step 12.7's production command
(`CanaryPortal9Crank`) instead. The run was resumed on the same node after (2) (at `fundcanary`, already-held tokens
skipped) and after (3) (at `crank`); both resumptions are in the log. The keeper fixture
`portal9-keeper-rehearsal.anvil.json` was regenerated on 2026-10-13 (`37d41ef4`) by a second full rehearsal with the
keeper's own driver at 12.7 (`994ddf95`, nine launches from the config): 9 / 9 cranked (row 12.7). The committed anvil config keeps its placeholder Safe; the run's
filled copy (Safe, creation tx, signers) is not committed, as in (f) and (j).


Raw files: `~/Desktop/"Agent Mac"/outputs/argus/R18_RUNBOOK_DRYRUN_2026-10-06f/` (`deploy/` the generated config,
predictions, bundles and log; `run/` the checker, event-scan and crank outputs; `driver/` the exact driver scripts,
their stdout and the node log). Not committed: a fresh rehearsal regenerates them (as for GK15); the committed
`.anvil.*` files were restored byte for byte afterwards.

- **Node:** anvil 1.7.1 on `127.0.0.1:8571` (8556 was taken by another session's node), fork of Arc at block
  **23,926,200** through the free `https://5042.rpc.thirdweb.com`, `--compute-units-per-second 100 --retries 20
  --fork-retry-backoff 2000`, the Foundry fork cache reused from `$TMPDIR/p9-r18/home`, `--chain-id 5042
  --hardfork prague`.
- **Driver:** `tools/portal9-rehearsal` steps in its own order, plus the production commands it does not run:
  `tools/portal9-deploy check --safe-nonce 3` and `--safe-nonce 12` (both builds), the event scan `--stage configured`
  and `--stage final` (one local endpoint), and `CanaryPortal9Crank` from the keeper.

### Results

| Runbook step | Dry run (2026-10-06, 20:51–21:02 UTC) |
|---|---|
| 1 | canonical Safe 1.4.1 proxy created; `Safe creation verified` (block 23,926,208, 2 logs, none unexpected) |
| 3 | `predict` + `bundle`: the 17 predictions and both batches written |
| 4–5 | stage A 16 transactions, 36,372,511 gas; stage B 9, 5,593,728; total **41,966,239**, all status 1 |
| 6, 8, 9 | bundle 1, bundle 2, `setSignerSet`: `nonce()` 1, 2, 3 |
| 10 | `tools/portal9-deploy check --safe-nonce 3`: **240 checks, 0 mismatches** (plain) and **26, 0** (linked); event scan `--stage configured`, blocks 23,926,210–23,926,246: 48 logs, 0 unknown, **CLEAN** |
| 12.2–12.3 | 9 canary batch files; 7 canary Safe transactions, `nonce()` 10; before and after each `launchesPaused` true, a trader `launch` reverts `LaunchesPaused`, every allowance to the Portal (and to the basket) 0 |
| 12.4 | canary-fund: `nonce()` 11; the trader received exactly each of the 5 amounts |
| 12.5–12.6 | 8 rounds × 27 transactions, all status 1; `PORTAL9_CANARY_CONVERGED 7/7` after 100 mined blocks |
| 12.7 | `CanaryPortal9Crank` from the keeper: 7 transactions, 7,183,919 gas, all status 1 |
| 12.8 | claims: `nonce()` 12; the Safe's USDC 1,167,937,405 → 1,169,617,405 |
| 12.9 | CTO and recovery `eth_call` dry-runs on all 7: ok; creator of record still the Safe |
| 12.11 | `check --safe-nonce 12`: 240/0 and 26/0; event scan `--stage final`, blocks 23,926,210–23,926,619: 132 logs (7 `Launched`), 0 unknown, **CLEAN**; `unpause` → `launchesPaused` false, `nonce()` **13** |

256 logged sends (gas funding, stages A and B, trades), 13 Safe executions (each with 2 `approveHash`) and 7 cranks:
0 failures. The runbook's commands matched what the scripts do at every step; no script was changed.

**The keeper driver at step 12.7: resolved in (j).** In this (f) dry run the keeper's own rehearsal driver failed
before sending anything (`eth_getLogs` over more than 1,000 forked blocks), and `CanaryPortal9Crank` ran in its place.
The keeper fixed the log-range bug (`argus-portal9/keeper` `c5adaba8`), and the (j) rehearsal below ran the crank step
with the real driver: no fallback. The fallback (`CanaryPortal9Crank`) stays the production command of step 12.7.
`step_crank` finds the driver at `$REHEARSAL_KEEPER_ROOT/scripts/rehearse-p9.ts` (default `$ROOT/keeper`; this repository
has none, so set it) and runs whatever is checked out there: **the commit is not pinned**, so record it with each run.

### (j) Full rehearsal with the real keeper driver (2026-10-07 UTC, local anvil fork)

`tools/portal9-rehearsal all` at `0d9884a9` (the (j) gate pins in force), one fresh loopback anvil fork of Arc at
**23,926,200** (`127.0.0.1:8571`, anvil 1.7.1, free `https://5042.rpc.thirdweb.com`, `--compute-units-per-second 100
--retries 20 --fork-retry-backoff 2000`, the Foundry fork cache reused, `--chain-id 5042 --hardfork prague
--auto-impersonate`), `REHEARSAL_KEEPER_ROOT=~/Desktop/"Agent Mac"/argus-portal9/keeper` (head `c5adaba8`, read only),
node 24.21.0. The committed `.anvil.*` files were restored byte for byte afterwards (SHA-256 before = after). Raw:
`~/Desktop/"Agent Mac"/outputs/argus/PRE_HANDOFF_2026-10-06j/rehearsal/`.

| Step | Result |
|---|---|
| all 22 steps | exit 0, 09:01:28–09:03:57 UTC; 256 logged sends, every one status 1, 0 failures |
| stage A / B | 16 transactions, 36,372,511 gas / 9, 5,593,728 gas (the (f) figures, to the gas) |
| bundles 1, 2, signers; check | `nonce()` 1, 2, 3; `CheckPortal9` **240 checks, 0 mismatches** |
| canary, canary-fund, trades | `nonce()` 10, 11; 8 × 27 trades; `PORTAL9_CANARY_CONVERGED 7/7` after 100 mined blocks |
| **crank (12.7): the keeper's real driver** | probe: `logsMaxRange` 500, 7/7 launches discovered; **30 passes completed, 0 refusals**; each of the 7 launches `crankBuy`, `crankLiquidity`, `pushTreasury`, `claimDividendsFor`, `claimCreatorLeg` proved once; journal: 8 duty kinds proved (`distribute`, `redeem` 7 each, `withdraw` 12). The driver lists as **not demonstrated**: identity recovery / CTO lifecycle, hosted restart and seven-day operation |
| claims, dry-runs, unpause | `nonce()` 12; CTO and recovery `eth_call` dry-runs ok on all 7; `unpause`: `launchesPaused` false, `nonce()` **13** |

One difference from (f), by design of the keeper: its `claimCreatorLeg` duty already paid each creator leg to the Safe,
so the Safe's claims batch (12.8) executed with nothing left to claim (the Safe's USDC 1,169,638,405 before and after;
(f): 1,167,937,405 → 1,169,617,405 when the batch did the claiming). Production order is unchanged: the batch is
harmless when the keeper got there first.

### (g) Per-launch verification inputs and the trader sell-back (2026-10-06 (g), local anvil fork)

Two fresh loopback anvil forks of Arc at 23,926,200 (port 8612, free `arc.drpc.org`, `--compute-units-per-second 50`,
fork cache), each built by `tools/portal9-rehearsal` in a throwaway copy of this branch (node … canary; the second also
`fundtrader`, `trade`). The committed `.anvil.*` files were not touched. Raw files:
`~/Desktop/"Agent Mac"/outputs/argus/LAUNCH_VERIFY_E2E_2026-10-06g/`.

| What | Result |
|---|---|
| `tools/portal9-deploy etherscan-launch --token <7 canary tokens> --verify` | **28/28 parts** (7 launches × token, hook, escrow, locker): `initCodeHashEqual`, `runtimeEqual` and `recompiledEqual` all `true`; 65 s; every `Launched` found from the stage B record's first block; no refusal |
| the encodings | each part's args equal `cast abi-encode` byte for byte (the USDC canary, kept as the test fixture) |
| §5 item 4's `TOKENS=` line | with `PORTAL9_SAFE_NONCE` set to the Safe's `nonce()`, prints the 7 tokens the rehearsal logged (without it, the gate refuses, IA-F3b) |
| §6.1 B sell-back, all 7 canaries | each fill read from the simulated `V4TooLittleReceived`; each sell status 1 with a 1% bound; **received = the simulated fill exactly** on all 7; the trader's token balance 0 after each. 3 launches with the token as currency0 (EURC, ARGUS, bUSDC-ARGUS), 4 as currency1 |
| §6.1 return to the treasury | 7 transfers (USDC, EURC, cirBTC, WETH, ARGUS, bUSDC-EURC, bUSDC-ARGUS), all status 1; the trader's balance of each 0 after |

The sell-back ran from the trader's address by anvil impersonation (`--unlocked`), the only change from §6.1's text as
it stood then. The 12.1-funder check (`FUND_TXS` / `FUNDERS`) was added in (i), after this run, and was exercised only
with a stubbed `cast` (real `jq`), in bash and zsh, not on the fork.
The site panel path (§6.1 A) was not driven through the UI; the site e2e proves its preview equals the fill.

**Preflight against the real config** (`portal9-deploy-config.json`, committed): **REFUSED, 12 problems offline** —
`addresses.safe`, `safeCreationTx`, `pauser`, `deployer`, `buybackWallet`, `teamWallet`, `lockVault`,
`canaryTrader`, `keeper` null; `measuredAtBlock` still the R12b pin; `line.identitySigners.signers` empty; no
`--rpc-url`. With `--rpc-url https://5042.rpc.thirdweb.com --rpc-url-2 https://arc.drpc.org`: 11 (the RPCs pass); 12 since
PH-4 (2026-10-06 (h): the skipped live Safe checks are now a problem, not a silent skip). The anvil config: 19.
**(j):** 13 offline (+ `addresses.identityColdSigner` null), 14 with both RPCs (+ the null, + the ~24 h freshness
refusal: the R12b pin is 747,409 blocks below the head), anvil config 20. Raw: `outputs/argus/PRE_HANDOFF_2026-10-06j/preflight-*.txt`.

### Where the rehearsal differs from this runbook (by design; not script bugs)

| Runbook step | Rehearsal | Why it is acceptable |
|---|---|---|
| 1 Safe created in the Safe UI | `rehearsal_safe.py create` through the canonical v1.4.1 factory; 2 impersonated owners, approved-hash signatures | `safe_creation.py` verifies the creation the same way |
| 4–5 broadcast with a wallet flag | `--unlocked` stand-in sender | no key exists on the node |
| 7 / 12.1 treasury funding | transfers from real holders, impersonated | — |
| 10 / 12.11 `tools/portal9-deploy check` | `step_check` runs only the plain-build `CheckPortal9`; the dry run added `portal9-deploy check` (both builds) | covered in §9 |
| 10 / 12.11 event scans, two RPCs | not run by the rehearsal script; the (f) dry run and the V5 rehearsal ran each once on the local node | two RPCs only exist on Arc |
| 12.7 `CanaryPortal9Crank` | the keeper's production driver (`argus-portal9/keeper/scripts/rehearse-p9.ts` at `c5adaba8`, 30 passes; it passed in (j)); the (f) dry run ran `CanaryPortal9Crank` when that driver failed | the driver exercises the keeper that will run in production; `CanaryPortal9Crank` stays step 12.7's command; V5 (2026-10-12): `CanaryPortal9Crank` (`REHEARSAL_CRANK=canary`), the driver at `fcb07c49` predating the nine launches; the keeper fixture run (2026-10-13): the driver again, at `994ddf95` (nine launches from the config, the vendored ABIs at `96fb5094`), 9 / 9 cranked |
| v2.23 trader sell-back | not done by the rehearsal; proven separately in (g) on a fork (§9 (g)) | by hand in v1 (§6.1, 12.12) |
| `usdc` step | Arc's USDC precompile replaced by `ArcUsdcAnvilStandIn` | anvil cannot run it; REHEARSAL-ONLY |
| lock vault | `MockLockVault` until V5 | since V5 the real vesting vault is a stage-A contract, no stand-in; rehearsed in §9 (V5) with the EURC dev lock |
| The report's §5.2 / `PORTAL9_R18_REHEARSAL.md` list `check` before `signers` | the script runs `signers` then `check`, as §5.3 steps 9–10 do | the old report text is stale; the script and §5.3 agree |

## 10. Keeper cutover order (AF-25; P9 audit final changes, CONFIRMED by M 2026-10-16)

**Decision (K2; `R2 J5`; RV1 §4, I10 cutover).** At cutover the new Global Keeper's **Portal 8 failover crank is on**,
and the old keeper is not marked stoppable until a **cutover preflight** has seen the new keeper's Portal 8 module live
(not `module-gated`) for a full pass. Reason: stopping the old keeper with the failover off leaves Portal 8 launches
uncranked, with no alert. The keeper side (the preflight command, the `p8:cutover-pass` record) is built on the keeper
branch (`portal9/audit-final-1-keeper`, run B, `34f0fa6a`); the procedure is the keeper's `docs/CUTOVER_RUNBOOK.md`
§B. This section fixes the order for the deploy team. The cutover is **decoupled from the Portal 9 launch**: at launch
the Global Keeper runs Portal 9 only (12.7 cranks the canaries from it), and the old keepers keep Portals 6–8 until
the steps below.

1. **Failover on, beside the old keeper (keeper runbook §B step 0).** The Global Keeper's `p8.yaml` `mode: CRANK`,
   `send: true`, `params.failover.enabled: true` with a non-empty `teamDecision` (e.g. `"AF-25: P8 failover on at
   cutover (M, 2026-10-16)"`) and its `floors`; `send.json` `p8: true`; `KEEPER_SEND=1` (the external dead-man monitor, H23, already
   live and paging: AF-238, 12.7). Portals 6 and 7 stay off.
   Both keepers now crank Portal 8 with separate keys (some sends are no-ops; the keeper's criterion C.2 counts them).
2. **Cutover preflight.** `node /app/scripts/cutover-compare.ts preflight` on the Global Keeper's host. It prints
   `oldKeeperStoppable: true` and exits 0 **only** when the crank's Portal 8 record is under 120 s old, the P8 send gate
   has been open with the registry complete while every known Portal 8 launch was planned once in a row (a full pass),
   and no `module-gated` alert is firing for a P8 nonce. Anything else (exit non-zero, `false`) is a wait, never a
   stop of the old keeper. Record the output in the deploy session log.
3. **Only then stop the old keeper's cranks** (keeper runbook §B steps 1–2): stop the Railway keeper's cranking, confirm nothing in
   flight (`cutover-compare.ts inflight`), then switch Portals 6 and 7 on in the Global Keeper (§B step 3). **Run A15
   (2026-10-26; M's decision of 2026-10-26, following Andrew's round-6 O1; keeper run B13 `bbade053`): the old keeper's
   Portal 8 dividend pushes are NOT stopped here.** They keep running (its dividend schedule kept, or its service kept
   for them alone: C2 names it apart from its cranks) until the Global Keeper's holder path has found every Portal 8
   holder and is proved: `p8Holders.behind` 0 and `caughtUp` = `launches` for a full day while launches keep being
   found, a 24 h window of the old keeper's `claimDividendsFor` recipients within the keeper's `holders` rows, one holder
   planner pass at `modules.holders: false` (keeper `docs/CUTOVER_RUNBOOK.md` §0 item 5; the batched census is B13
   `e1001068`: before it the holder's walk could not converge, about 68 days and falling behind). Stopping the pushes
   before that proof leaves Portal 8 holders unpaid. Register DR-OPS-20's run-A15 note.
4. **Acceptance window** (keeper runbook §C, 24–72 h): `cutover-compare.ts acceptance`; its rollback is §D.

Never stop the old keeper's cranks before step 2 passes, never stop its Portal 8 dividend pushes before the holder proof
above (run A15), and never give the old keeper Portal 9. Since keeper run B13 the preflight is set-based (every launch
the registry knows planned once in the current live window; a restart inside the window keeps the set; a launch found
after "stoppable" makes it false again until planned, `p8:launch-unplanned` after a pass window): a count of passes no
longer satisfies it.

