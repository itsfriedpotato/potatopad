# Portal 9: final scope and hand-off

- **Date:** 2026-10-14. **Repository:** `iRedFox/ArgusPad`. **Audited code:** the tag `portal9-audit-2026-10-14` =
  `e1fac943` (branch `portal9/vesting-vault`, PR #151; pushed). This file and its three siblings were written at
  `2e350dd8`, cleaned at `e1fac943`, and corrected after the tag in a docs-only commit (session log (aj-3)); `src/`,
  `script/`, `tools/` and the tests are unchanged by it. Read-only references, both pushed: keeper `f2c99fbc` (PR #152)
  and site spec `7c226ee8` (PR #153's head).
- **Tag:** use `portal9-audit-2026-10-14` to name the audited state. **Since audit round 3 (2026-10-19) the line's
  `src/` differs from the tag** (AF-100…AF-103: the Portal, the TakeoverDesk, the Zap; AF-120: the Portal and the
  factories' parameter names; AF-121 / AF-122: the `Launched` event, LaunchMath, and the types' comments); ~~a new tag
  is run A6's~~ **the new audit tag is `portal9-audit-2026-10-19`** (run A6, below).
- **Updated 2026-10-28 (session (am-16), run A20): M's two decisions of 2026-10-28; no new tag.** Docs only: no
  audited path changed (`git diff 11030c23 HEAD` over them is empty), so **`$AUDIT` is still the commit tagged
  `portal9-audit-2026-10-28`** (`11030c23`). (1) Archery v3 is not approved as a price venue (one EOA owns the factory
  and its fee roles, no source or audit, a 659 s oracle under the $10,000 cost target, unknown LPs); M revisits it only
  with matching published source, a multisig or timelock owner, a raised cardinality and DR-C-110 passing (DR-C-111).
  WETH is admitted on Aero's `0xad5e…` alone. (2) Aero's `0x7F83` goes into `LineControl.dexFactories` by one Safe
  transaction made by hand right after the unpause, runbook step **12.11a**, `addDexFactory(0x7F83…, 2)` at Safe tx
  nonce 13, so **`nonce()` is 14 at the end** (DR-C-112); bundle 1 and the nonce plan up to the unpause are unchanged.
  `markPool` has no time bound, so a pool made on `0x7F83` before the listing can still be marked after it.
  - **Contracts, tooling, docs:** `portal9/audit-final-1`, its tip after run A20's records commit; `$AUDIT` and the tag
    unchanged. Keeper `ec677d77`, site spec `f7618e8d`, spec v2.32. What stays open or waiting:
    `audit/P9_AUDIT_FINAL_CHANGES.md` §4.23 (63 rows).
- **Updated 2026-10-28 (session (am-15), run A19): keeper run B15, M's concentration rule, Archery v3 read-only; no new
  tag.** Docs only: no audited path changed (`git diff 11030c23 HEAD` over them is empty), so **`$AUDIT` is still the
  commit tagged `portal9-audit-2026-10-28`** (`11030c23`). Keeper run B15 (`ec677d77`) recorded: `0x7F83` in the
  example monitor file, `p9:deeper-pool-unapproved` (expected for EURC's and cirBTC's `0x7F83` pools until runbook
  §6.7), a drained primary and a failed bond refresh critical, the guard's keep floor. M's rule for every post-deploy
  route change: 7 days of history, a 7-day harmonic minimum >= 0.25x the floor, no position above 80% (DR-C-110;
  advisory columns, no tool change). Archery v3 (a Velodrome Slipstream v1 fork, EOA-owned, no published source or
  audit): read correctly by the deployed Aero Lite reader, ~~its WETH pool a possible later second pool behind Aero's
  `0xad5e…`; adding it is a later audited run~~ **declined by M, 2026-10-28 (run A20, DR-C-111; runbook §6.7): WETH is
  admitted on Aero's `0xad5e…` alone**. `0x7F83` in LineControl's DEX factories recommended (AF-326).
  - **Contracts, tooling, docs:** `portal9/audit-final-1`, its tip after run A19's records commit; `$AUDIT` and the tag
    unchanged. Keeper `ec677d77`, site spec `f7618e8d`, spec v2.32. What stays open or waiting:
    `audit/P9_AUDIT_FINAL_CHANGES.md` §4.22 (64 rows).
- **Updated 2026-10-28 (session (am-14), run A18): Aero's full-launch CL factory as a post-deploy price venue; the
  hand-off tag `portal9-audit-2026-10-28`.** The deploy is unchanged (`src/` and every deploy artefact identical to run A17's `f74f4dea`;
  both rehearsals at the pin gave run A17's figures). After the deploy the Safe may approve `0x7F83` (runbook §6.7, one
  `setPriceVenue` batch built by `venues.py` and verified by `verify_batch.py`), then move routes onto it (runbook §6.5:
  EURC and cirBTC two-pool with v3 primaries, WETH and GBPA admitted on it); its pool code was compared with Aero's
  published source (every executable byte equal) and proven on a fork. Keeper run B14 recorded (the guard picks its own
  venue; H23 required before `KEEPER_SEND=1`). `rpc.py` reads the official host serially (runbook §3.2).
  - **Contracts, tooling, docs:** `portal9/audit-final-1`, the commit tagged **`portal9-audit-2026-10-28`** (annotated, local, not
    pushed; `git rev-parse portal9-audit-2026-10-28^{}`): **the new `$AUDIT`**. Keeper `1a29cae1`, site spec `f7618e8d`, spec v2.32. What
    stays open or waiting: `audit/P9_AUDIT_FINAL_CHANGES.md` §4.21 (59 rows).
- **Updated 2026-10-27 (session (am-13), run A17): GBPA out at deploy after Aero's full launch.** M's rulings of
  2026-10-27: **GBPA is not admitted at deploy** (its Aero Lite route pool drained to Aero's new CL factory
  `0x7F83235643181E440433400a027618Cd50879751`, read-only runs A16 / A16b; the Safe admits it later, runbook §6.4). So:
  **five quotes at deploy** (USDC, EURC, cirBTC, XAUM, ARGUS), **two baskets** (bUSDC-EURC, bUSDC-ARGUS), **seven
  canaries** at Safe tx nonces 3–9, the fund at 10 (5 transfers), the claims at 11, the unpause at 12 (`nonce()` 13),
  bundle 1 27 calls; every count and nonce from the canary manifest. **EURC prices from its Uniswap v3 fee-500 pool
  alone** (band 0; DR-C-109): its Aero Lite primary fell to 0.044x its floor and the registry's bond refresh reads the
  primary only, so EURC's and bUSDC-EURC's bond refresh failed (run A16b). The one-pool quotes at deploy: XAUM, ARGUS,
  EURC. Aero's new factory is approved later by a Safe batch after deploy (run A18 builds the tooling).
  - **Contracts, tooling, docs:** `portal9/audit-final-1`, the commit tagged **`portal9-audit-2026-10-27`** (annotated,
    local, not pushed): this branch's tip after run A17's records commit (`git rev-parse portal9-audit-2026-10-27^{}`; the
    tag message and the session log (am-13) give it). **The new `$AUDIT`:** `contracts-portal9/src` is identical to
    `portal9-audit-2026-10-19` (`3fe7f7b7`), so every predicted address stands; `contracts-portal9/script`,
    `tools/deploy-config`, `tools/portal9-broadcast` and `tools/portal9-eventscan`'s tests changed since
    `portal9-audit-2026-10-26` (not moved). **Keeper:** `portal9/audit-final-1-keeper` `1a29cae1` (run B14). **Site
    spec:** `portal9/audit-final-1-site` `f7618e8d`. **Spec:** v2.32. Open or waiting: `audit/P9_AUDIT_FINAL_CHANGES.md`
    §4.20 (50 rows, with owners).
- **Updated 2026-10-26 (session (am-12), run A15): Andrew's round 6 and keeper run B13 recorded, his runbook rules added,
  the native-USDC canary path rehearsed on Circle's Arc Foundry, the two-pool EURC basket's gas re-measured.** No audited
  path changed, so the tag stays `portal9-audit-2026-10-26` (`cc6a2b41`; on `origin` with `-10-25`, read 2026-10-26).
  - **Keeper:** `portal9/audit-final-1-keeper` at **`bbade053`** (run B13; `audit/P9_AUDIT_FINAL_CHANGES.md` §4.19
    AF-231…AF-244; tests 798 / 797 / 1 skipped). **M's decision (2026-10-26, following Andrew's O1): Portal 8's dividend
    pushes stay with the old keeper after the crank cutover until the keeper's holder census is proved** (register
    DR-OPS-20's run-A15 note; the keeper's `CUTOVER_RUNBOOK.md` §0 item 5).
  - **Andrew's round 6** (2026-10-24 to 26): no contract defect, the freeze holds; the rows AF-209…AF-230; Potato's items
    `OPEN_QUESTIONS_FOR_POTATO.md` §6 (Q-22…Q-29: the site port's S1–S4, the claim service's C1, the copy).
  - **Runbook:** §3.1 step 5 (the TakeoverDesk's `approve` decodes like a token approve), §3's cap rule (≤ 350,000 with a
    three-constituent basket), §6.6 (`launchFee`, `treasuryBps`), §9 (A15); `DISCLOSURES.md` D-2.
  - **Arc Foundry:** "the USDC precompile cannot be simulated" is plain Foundry's limit; on an `arc-anvil` fork the whole
    rehearsal ran with no stand-in, `canary-trade-usdc`'s code included (24 buys); the `arc-fork` CI job (informational).
  - **Still WAITING or INPUT:** unchanged (AF-01, AF-28, AF-46, AF-47, AF-48, AF-96, AF-123, AF-130); the OPEN rows and
    their owners are in §4.19 (44 rows; new: AF-217…AF-221 (Potato), AF-230 (M), AF-232…AF-241 (M; AF-241 Potato)).
- **Updated 2026-10-26 (session (am-11), run A14): the preflight after bundle 1, the stale hand-off lines, the hand-off
  tag `portal9-audit-2026-10-26`.** Run A14 fixed `preflight.py` for runbook §3.2's freshness extension after bundle 1
  (`--safe-nonce N`, accepted above 0 only with an extension approval; AF-202), corrected the stale lines a hand-off
  review found (AF-203…AF-206: among them the v4 backfill starts at the `MONITOR` step after stage B, AF-205, and the
  band-0 quotes' guard venue is M's decision, AF-204; **updated 2026-10-27, run A18, AF-269:** since keeper run B14 the
  keeper picks it, and the deploy-day input is the band), re-ran every check and the rehearsal with the extension end to
  end (AF-207) and made the tag (AF-208).
  - **Contracts, tooling, docs:** `portal9/audit-final-1`, the commit tagged **`portal9-audit-2026-10-26`** (annotated,
    ~~local, not pushed~~ (**corrected 2026-10-27, run A17, AF-263:** on `origin`, tag object `7c1533f2` → `cc6a2b41`, the local objects; read with `git ls-remote --tags origin`)): this branch's tip after run A14's records commit (`git rev-parse portal9-audit-2026-10-26^{}`).
    `contracts-portal9/src` is identical to `portal9-audit-2026-10-19` (`3fe7f7b7`) and `script/` to
    `portal9-audit-2026-10-25`'s; **`tools/deploy-config` changed again (AF-202) and `tools/portal9-broadcast` in text**,
    so **the tag's audit scope includes them** (AF-48, AF-208).
  - **Keeper:** `portal9/audit-final-1-keeper` at **`14a9c77d`** (unchanged). **Its first v4 pool backfill starts when
    Portal 9 goes to `MONITOR` right after stage B** (it runs inside the Portal 9 monitor, which `handoff-check
    --pre-deploy` refuses): about 324 passes / about 2.7 h at a 10,000-block `eth_getLogs` range, before 12.7; about
    3,230 / about 27 h at the default, the route alerts incomplete until `/status` `v4Pools[].caughtUp` (AF-205, AF-197).
  - **Site spec:** `portal9/audit-final-1-site` at **`f7618e8d`** (unchanged).
  - **Spec:** `docs/portal9/ARGUS_PORTAL9_PRD_FINAL_v2.32_2026-10-19.md`. **Changelog:** `docs/portal9/audit/AUDIT_CHANGELOG.md`
    (entry (am-11)).
  - **Superseded:** `portal9-audit-2026-10-25` (local), `portal9-audit-2026-10-21` (`67caa621`, on `origin`),
    `portal9-audit-2026-10-19` (`3fe7f7b7`, on `origin`), `portal9-audit-2026-10-14` (`e1fac943`): none moved.
  - **Still WAITING or INPUT:** unchanged (AF-01, AF-28, AF-46, AF-47, AF-48, AF-96, AF-123, AF-130); the OPEN rows and
    their owners are in §4.18 (29 rows; new: AF-204 (M), AF-206 (keeper)).
- **Updated 2026-10-25 (session (am-10), run A13): keeper runs B11 and B12 reconciled, the hand-off tag
  `portal9-audit-2026-10-25`.** Run A13 reconciled keeper runs B11 and B12 (`docs/portal9/audit/P9_AUDIT_FINAL_CHANGES.md`
  §4.17: AF-184…AF-192 DONE; the keeper residuals AF-193…AF-197 OPEN for M), gave the canary manifest its `chainId` and
  `safe` (AF-198; the keeper's driver checks them), fixed the runbook lines that predated B12 (AF-199), rehearsed with
  the final keeper (AF-200: the driver's `expectedLaunchesFrom` `manifest`, 8 of 8) and made the tag.
  - **Contracts, tooling, docs:** `portal9/audit-final-1`, the commit tagged **`portal9-audit-2026-10-25`** (annotated,
    ~~local, not pushed~~ (**corrected 2026-10-27, run A17, AF-263:** on `origin`, tag object `6f486d99` → `95c04a77`, the local objects; read with `git ls-remote --tags origin`)): this branch's tip after run A13's records commit (the tag message gives its hash).
    `contracts-portal9/src` is identical to `portal9-audit-2026-10-19` (`3fe7f7b7`), so the bytecode and every predicted
    address (the deploy-scripts report §12) are unchanged; **`contracts-portal9/script`, `tools/deploy-config` and
    `tools/portal9-deploy` changed in runs A12 and A13**, so **the tag's audit scope includes them** (AF-48, AF-201).
  - **Keeper:** `portal9/audit-final-1-keeper` at **`14a9c77d`** (run B12, `keeper/HANDOFF.md` "Run B11", "Run B12").
    **Its first v4 pool backfill** (from the PoolManager's first block 1,948,056) takes about 3,230 monitor passes, about
    27 h, at the default 1,000-block chunk, or about 324 passes at a 10,000-block `eth_getLogs` range: ~~run it during the
    keeper's `SEND=0` shadow period, before deploy day~~; `/status` `v4Pools[].passesLeft` shows the real count (AF-189, AF-197).
    **Corrected 2026-10-26 (run A14, AF-205):** it cannot run in the `SEND=0` shadow before deploy day: the backfill runs inside the Portal 9 monitor (keeper `src/modules/p9/monitor-runner.ts:36`, the `v4-pools:<manager>` target), monitors exist only when `p9.yaml` is not `OFF` (`src/processes/crank.ts:89-95`), the P9 runtime needs the deployed addresses, and `handoff-check --pre-deploy` refuses `p9.yaml` `MONITOR` / `CRANK` (`scripts/handoff-check.ts:216-219`; all read at `14a9c77d`). **It starts when Portal 9 goes to `MONITOR` right after stage B** (runbook §10): at a 10,000-block `eth_getLogs` range (about 324 passes, about 2.7 h) it can finish before 12.7; at the default 1,000-block chunk (about 3,230 passes, about 27 h) the route alerts are incomplete until it does (`/status` `v4Pools[].caughtUp`, `passesLeft`); `KEEPER_RPC_CAPS` can only lower the range.
  - **Site spec:** `portal9/audit-final-1-site` at **`f7618e8d`** (run C7; unchanged, re-checked).
  - **Spec:** `docs/portal9/ARGUS_PORTAL9_PRD_FINAL_v2.32_2026-10-19.md`. **Changelog:** `docs/portal9/audit/AUDIT_CHANGELOG.md`
    (entry (am-10)).
  - **Superseded:** `portal9-audit-2026-10-21` (`67caa621`, on `origin`), not moved; `portal9-audit-2026-10-19`
    (`3fe7f7b7`, on `origin`), not moved; `portal9-audit-2026-10-14` (`e1fac943`), not moved.
  - **Still WAITING or INPUT:** AF-01 (Potato), AF-28 and AF-46 (M), AF-47 (Andrew), AF-48 (M), AF-96 (Potato), AF-123
    and AF-130 (Andrew's round 4); the OPEN rows and their owners are in §4.17 (M: AF-125, AF-127, AF-128, AF-131, AF-161,
    AF-170, AF-171, AF-193…AF-197; Potato: AF-126, AF-132…AF-135, AF-163, AF-183).
- **Updated 2026-10-25 (session (am-9), run A12): Portal 9's price routes after run A11.** M's rulings of 2026-10-25:
  **WETH is not admitted at deploy** (its only pool at 0.743x its floor at head 27,832,504; the Safe admits it later,
  runbook §6.4; Tooling D1 I2 reversed for WETH only, register DR-C-107) and **EURC prices from two TWAP pools** (Aero
  Lite primary, Uniswap v3 fee-500 `0x6fd5F2fb831940DcD61A98c5B3aCB7D8C6f3bFc1`, band 25; PRICE-1 reversed for EURC
  only, DR-C-108). So: **six quotes at deploy, eight canaries** (USDC, EURC, cirBTC, XAUM, ARGUS, GBPA, bUSDC-EURC,
  bUSDC-ARGUS) at Safe tx nonces 3–10, the fund at 11, the claims at 12, the unpause at 13 (`nonce()` 14), bundle 1
  29 calls. `tools/portal9-deploy bundle` writes **the canary manifest** (the set built, the nonce plan; a quote that
  cannot price refuses the build unless named in `--skip-unpriced`; `canary-manifest --drop` for a drained quote,
  runbook §6.3); `measure.py` enumerates every QUOTE/USDC pool of the three venues and prints an admission table
  (`remeasure.py routes` warns on a better pool); runbook §6.5 is the procedure for adding or replacing a price pool;
  `price_pools.py` builds the Safe batch `verify_batch.py` verifies. **Contracts, tooling, docs:** `portal9/audit-final-1`
  past `67caa621`: `contracts-portal9/script` and `tools/deploy-config` changed, `contracts-portal9/src` did not (the
  bytecode and every predicted address stand), so **the next hand-off tag's audit scope includes the changed `script/`
  and `tools/deploy-config`**; no tag made or moved in run A12. Keeper and site: unchanged (`0220297c` run B10,
  `f7618e8d`); their lines that still say seven quotes, nine canaries or EURC on one pool are listed in
  `audit/P9_AUDIT_FINAL_CHANGES.md` §4.16 (report only).
- **Updated 2026-10-21 (session (am-7), run A9): keeper run B9, the hand-off tag re-made.** Run A9 reconciled keeper
  run B9 (`docs/portal9/audit/P9_AUDIT_FINAL_CHANGES.md` §4.14: AF-160, AF-162, AF-164 DONE; residuals AF-169…AF-172)
  and corrected the status of `portal9-audit-2026-10-19` (on `origin` since 2026-10-20, tag object `15dc369a`). Run
  A8's local tag (on `f3a4db60`, never pushed) was deleted and made again on the new tip.
  - **Contracts, tooling, docs:** `portal9/audit-final-1`, the commit tagged **`portal9-audit-2026-10-21`** (annotated,
    ~~local, not pushed~~ **corrected 2026-10-21 (run A10):** on `origin`, tag object `3253f21f` → `67caa621`): this
    branch's tip after run A9's records commit, `67caa621fed53c2586a66d9d6df3e415ba30d76e` (the tag message gives it too).
    `contracts-portal9/src` and `script` are identical to `portal9-audit-2026-10-19` (`3fe7f7b7`), so the bytecode and
    every predicted address (the deploy-scripts report §12) are unchanged.
  - **Keeper:** `portal9/audit-final-1-keeper` at **`379218e2`** (run B9, `keeper/HANDOFF.md` "Run B9").
  - **Site spec:** `portal9/audit-final-1-site` at **`f7618e8d`** (run C7, site spec §6.8; unchanged).
  - **Spec:** `docs/portal9/ARGUS_PORTAL9_PRD_FINAL_v2.32_2026-10-19.md`. **Changelog:** `docs/portal9/audit/AUDIT_CHANGELOG.md`
    (entry (am-7)).
  - **Superseded:** `portal9-audit-2026-10-19` (`3fe7f7b7`, on `origin`), not moved; `portal9-audit-2026-10-14`
    (`e1fac943`), not moved.
  - **Still WAITING or INPUT:** AF-01 (Potato), AF-28 and AF-46 (M), AF-47 (Andrew), AF-48 (M), AF-96 (Potato), AF-123
    and AF-130 (Andrew's round 4); the OPEN rows and their owners are in §4.14.
- **Updated 2026-10-21 (session (am-6), run A8): the hand-off tag `portal9-audit-2026-10-21`** (superseded by run A9's
  heads, above). Run A8 reconciled
  keeper run B8 and site run C7 (`docs/portal9/audit/P9_AUDIT_FINAL_CHANGES.md` §4.13, AF-145…AF-164) and cleared run
  A7's leftovers (tooling and documents only).
  - **Contracts, tooling, docs:** `portal9/audit-final-1`, the commit tagged **`portal9-audit-2026-10-21`** (annotated,
    local, not pushed): this branch's tip after run A8's records commit (the tag message gives its hash).
    `contracts-portal9/src` and `script` are identical to `portal9-audit-2026-10-19` (`3fe7f7b7`), so the bytecode and
    every predicted address (the deploy-scripts report §12) are unchanged.
  - **Keeper:** `portal9/audit-final-1-keeper` at **`09850bac`** (run B8, `keeper/HANDOFF.md` "Run B8").
  - **Site spec:** `portal9/audit-final-1-site` at **`f7618e8d`** (run C7, site spec §6.8).
  - **Spec:** `docs/portal9/ARGUS_PORTAL9_PRD_FINAL_v2.32_2026-10-19.md`. **Changelog:** `docs/portal9/audit/AUDIT_CHANGELOG.md`
    (entry (am-6)).
  - **Superseded:** `portal9-audit-2026-10-19` (`3fe7f7b7`), not moved; `portal9-audit-2026-10-14` (`e1fac943`), not moved.
  - **Still WAITING or INPUT:** AF-01 (Potato), AF-28 and AF-46 (M), AF-47 (Andrew), AF-48 (M), AF-96 (Potato), AF-123
    and AF-130 (Andrew's round 4); the OPEN rows and their owners are in §4.13.
- **Updated 2026-10-19 (session (am-4), run A6b): the contracts head moves, the tag is re-made.** Run A6b fixed AF-136
  (`9e28c23e`: the rehearsal gate's block-hash probe returns `0x00 ‖ hash`, so EIP-3541 never refuses an `0xEF…` hash;
  `script/` and `test/` only) and re-proved the build (forced full build, `make ci` with `ARC_RPC_URL`, `make
  test-fork` 199 / 199, a full rehearsal whose `.anvil` set equals run A6's apart from fork-time values). The local
  tag **`portal9-audit-2026-10-19`** was deleted (it was never pushed then) and made again, annotated, on this branch's tip
  after run A6b's hand-off commit; `src/` is still `45f3f996`'s. Keeper **`e84f5648`** and site spec **`8d47e8f3`**
  unchanged. Changelog entry (am-4). Still WAITING: AF-123 and AF-130 (Andrew's round 4), AF-48 (the external audit).
- **Closed 2026-10-19 (session (am-3), run A6): the final heads** (superseded by run A8's, above). The P9 audit final changes are reconciled
  (`docs/portal9/audit/P9_AUDIT_FINAL_CHANGES.md` §4.11: every row AF-01…AF-137 with its final status; the rows still
  open or waiting, each with its owner).
  - **Contracts, tooling, docs:** `portal9/audit-final-1`, the commit tagged **`portal9-audit-2026-10-19`** (annotated,
    local, not pushed; **corrected 2026-10-21 (run A9):** `portal9-audit-2026-10-19` is on `origin` (tag object `15dc369a` → `3fe7f7b7`, pushed 2026-10-20; `git ls-remote --tags origin "portal9-audit-*"`), not moved): this branch's tip after run A6's records commit (re-made on run A6b's tip, above). Its `contracts-portal9/src/` is byte-identical
    to `45f3f996` (run A5c), so the predicted addresses in the deploy-scripts report §12 stand.
  - **Keeper:** `portal9/audit-final-1-keeper` at **`e84f5648`** (run B7; ABIs vendored at `45f3f996`).
  - **Site spec:** `portal9/audit-final-1-site` at **`8d47e8f3`** (run C6).
  - **Spec:** `docs/portal9/ARGUS_PORTAL9_PRD_FINAL_v2.32_2026-10-19.md`. **Changelog:**
    `docs/portal9/audit/AUDIT_CHANGELOG.md` (entry (am-3)).
  - **Superseded:** `portal9-audit-2026-10-14` (`e1fac943`) names the round-2 state; it is not moved.
- **Refreshed 2026-10-19 (session (am), run A5) for audit round 3** (`R3`; `docs/portal9/audit/P9_AUDIT_FINAL_CHANGES.md`
  §4.10; spec **v2.32** §0.24; M confirmed every R3 recommendation): **J10** the opening buy may cross the bond
  (AF-100); **J11** a contract launcher's creator of record is its WALLET payout wallet (AF-101); a rejected takeover's
  fee goes to the router (AF-102); the Zap's amount error and whitelist policy (AF-103, AF-105); the dust sells
  accepted (AF-104); dRPC retired (AF-107); the deploy tooling's round-3 fixes (AF-108…AF-111); everything derived from
  the build regenerated (AF-112). The keeper (run B6, AF-113…AF-116) and site (run C5, AF-117…AF-119) rows are on
  their branches. Each change is marked in place below.
- **Refreshed again 2026-10-19 (session (am-1), run A5b) for AF-120** (run A5's finding 1, the dev team's fix): J11's
  two roles are separate. The **address key** of a launch's token, escrow, locker and hook is always the launcher
  (the caller of `launch`, a contract too, or the permit signer); the **creator of record** is as J11 ruled (a contract
  launcher's WALLET payout wallet). The prediction views take the launcher; `tools/mine-hook-salt --launcher`.
- **Refreshed again 2026-10-19 (session (am-2), run A5c) for AF-121 / AF-122** (run A5b's finding 1; M's ruling):
  `Launched` ends with **`address launcher`** (unindexed), so the log names who launched even when the creator of
  record is someone else (a contract can name any address as its payout wallet). New topic0
  `0x9ad211c1348d630e40d203775284d9a4f7fb8a8fd5afc7395c3525bbcd210c73`, 20 data words; the keeper's and the site's
  syncs decode it. `ArgusV6Types.sol`'s comments name the launcher (AF-122).
- **Refreshed 2026-10-16 for the P9 audit final changes** (session (al), branch `portal9/audit-final-1`; source of truth
  `docs/portal9/audit/P9_AUDIT_FINAL_CHANGES.md`, spec **v2.31** §0.23; AF-81). `src/` is unchanged (still the tag's);
  what changed: tests and CI (AF-40…AF-46), the deploy tooling and runbook (AF-10…AF-17, AF-61, AF-91, AF-93), the
  documents (AF-70…AF-79) and the register (AF-82). Keeper rows are on `portal9/audit-final-1-keeper`, site rows on
  `portal9/audit-final-1-site`. Each change is marked in place below with its AF row.
- **Refreshed 2026-10-17 (session (al-2), run A2)** for M's rulings of 2026-10-17 and the reconcile: the USDC canary buys
  from `tools/portal9-broadcast canary-trade-usdc` (AF-18), the preflight's signer-key check over all three keys
  (AF-04), the R-ID-3 recovery test with two breached services (AF-83), DR-S-29 restated (AF-84), and one list of the
  deploy inputs added last (AF-85: `audit/P9_AUDIT_FINAL_CHANGES.md` §4.8). The keeper rows (AF-20…AF-29, AF-24b, AF-24c,
  AF-26b, AF-26c; AF-28 in part, no hosted run; AF-28b's three residuals queued) are done on
  `portal9/audit-final-1-keeper` at `6941a652`, and the site rows (AF-30…AF-39, AF-62 / AF-63's copy, AF-94, AF-95,
  AF-97 with five tokens) on `portal9/audit-final-1-site` at `38f03c10`, each with its commit in the changes file and
  spec v2.31 §0.23. Both branches are local (not pushed).
- **For:** Potato's development team and their external auditor. No earlier knowledge of the project is assumed.
- **Rule used throughout:** every number, address, name and behaviour below comes from the repository at `787c1e40` or
  from the two pinned references. Each section ends with a `Sources:` line. Where the repository is silent, the text
  says "Not stated in the repository". Where two sources disagree, the later or ruling source is used and the
  disagreement is noted. Figures marked "computed" were worked out for this document from the named inputs.

## Contents

- [Terms](#terms)
- [How to use this document](#how-to-use-this-document)
- [1. What Portal 9 is and what it replaces](#1-what-portal-9-is-and-what-it-replaces)
- [2. Where everything is](#2-where-everything-is)
- [3. Every contract](#3-every-contract)
- [4. Key mechanics](#4-key-mechanics)
- [5. The vesting vault, in one page](#5-the-vesting-vault-in-one-page)
- [6. Invariants and their tests](#6-invariants-and-their-tests)
- [7. Accepted limits and known risks](#7-accepted-limits-and-known-risks)
- [8. The deploy procedure, in outline](#8-the-deploy-procedure-in-outline)
- [9. The keeper and the site spec](#9-the-keeper-and-the-site-spec)
- [10. Audit history and evidence](#10-audit-history-and-evidence)

## Terms

| Term | Meaning |
|---|---|
| **Argus (M)** | The Argus owner, who rules on every decision. Written "Argus (M)" with a date. |
| **Potato** | The team taking over the project. Potato owns the site (`arguspad`), commissions the external audit and runs the deploy with the Safe signers. |
| **The builder** | The developer who wrote this line. "Accepted by Argus (M)" means Argus (M) confirmed a builder choice. |
| **Portal 8 / Portal 9** | Argus launchpad generations on Arc (chain id 5042). Portal 9 is new; Portal 8 is the one it replaces for new launches. |
| **V6 line** | Portal 9's contracts. Every contract is named `ArgusV6…`. |
| **Launch** | One `ArgusV6Portal.launch` (or `launchWithPermit`) transaction. It creates a token, its hook, escrow and locker, and a Uniswap v4 pool. |
| **Quote** | The asset a launch trades against: USDC, EURC, cirBTC, XAUM, WETH, ARGUS, GBPA, or a basket (run A12: WETH is admitted after deploy, runbook §6.4). |
| **Basket** | An ERC-20 that holds fixed amounts of 2–3 admitted quotes per unit; it can be a quote itself. |
| **Leg** | A buy or a sell. |
| **Tax** | The creator's fee per leg, 100–1,000 basis points (1–10%), paid in the quote. |
| **Surcharge** | The anti-snipe charge in the first 3 seconds of a pool (9,900 bps in second 0, 618 in second 1, 19 in second 2, 0 after). It goes to the platform. |
| **`treasuryBps`** | The platform's share of every fee, taken first (default 3,000 = 30%, max 7,000). |
| **Lanes / allocation** | The rest of each fee is split by the launch's `alloc` into four shares: creator, burn, dividends, liquidity. |
| **ERC-6909 claim** | A balance inside the Uniswap v4 PoolManager. The hook books fees as 6909 claims instead of moving tokens. |
| **Bond / bonded** | A flag and event set once a launch's market cap, in USD, reaches $45,000. No funds move. |
| **Bond read** | The hook's call to the price registry to check the bond. It gets a capped gas stipend and keeps a reserve back so the swap always finishes. |
| **Universal Router (UR) route, hops** | A swap sent through Uniswap's router. A "two-hop" route passes through two pools. |
| **Zap** | `ArgusV6Zap`: buys or sells a basket-quoted launch with USDC or a constituent in one transaction. |
| **Safe** | The new Portal 9 admin Safe (a multisig). It holds every admin power listed in spec §7 and nothing else. |
| **Pauser** | A separate key that can only pause new launches. |
| **Deployer** | The deploy key. It sends the CREATE2 deploys and the one-shot wiring calls, then has no power. |
| **Keeper** | The off-chain service (the Global Keeper) that sends permissionless maintenance transactions (cranks, dividend pushes, payouts). |
| **Crank** | A permissionless call to the lane executor that spends a launch's burn or liquidity budget by buying the launch token. |
| **CTO** | "Community takeover": a holder applies, with a deposit, to take over an abandoned launch's creator stream; the Safe approves. |
| **Payout modes** | `WALLET` (one address), `SPLIT` (2–10 addresses), `IDENTITY` (an X or GitHub account, paid through signed claims). |
| **Creator of record** | The wallet that created the launch (the permit signer on `launchWithPermit`; since v2.32, a contract launcher's WALLET payout wallet, J11, AF-101). Its claims count as activity that blocks a CTO. It never keys the launch's addresses: the launcher does (AF-120). It is not proof of who launched: `Launched.launcher` is (AF-121). |
| **Dev lock** | An optional lock, at launch, of part of the opening buy's tokens in the vesting vault. |
| **Vesting vault** | `ArgusV6VestingVault`: a singleton that holds any ERC-20 under fixed vesting schedules. |
| **CREATE2** | Deployment at an address computed in advance from a salt and the init code. |
| **Stage A / stage B / wire** | The two deploy stages: stage A deploys 17 line contracts; stage B deploys the Portal, makes the one-shot setter calls and ends with `Portal.wire`. |
| **Canary** | A real launch made by the Safe at deploy (one per quote and per standard basket) to prove the line before the final unpause. |
| **Register IDs** | `DR-C-95` and similar: entries in `docs/portal9/DECISIONS_REGISTER.md` (C = contracts, D = deploy tooling, S = site, K = keeper, OPS = operations). |
| **Finding IDs** | `IA2-003`, `R2-C-2`, `RA-C-1` and similar: audit findings, listed in `docs/portal9/audit/AUDIT_CHANGELOG.md`. |
| **Requirement IDs** | `R-POR-4`, `R-VV-6` and similar: numbered requirements of the spec; `docs/portal9/REQUIREMENTS.md` indexes them. |
| **Invariant IDs** | `I-1`…`I-18` and `V-1`…`V-4`, `VV`: spec §9.1. |

Sources: spec `docs/portal9/ARGUS_PORTAL9_PRD_FINAL_v2.30_2026-10-12.md` §1, §3, §7; `docs/portal9/DECISIONS_REGISTER.md`
"How to read an entry"; `docs/portal9/POTATO_HANDOFF.md` (0.5); `contracts-portal9/src/ArgusV6Portal.sol:74-75`.

## How to use this document

| You want | Read |
|---|---|
| What Portal 9 is, where the code is, how to build it, every contract, the main mechanics, the invariants, the accepted risks, the deploy outline, the audit evidence | **This file** |
| The vesting vault and the dev lock in full (functions, limits, events, tests, mutation, deploy) | [`PORTAL9_VESTING_VAULT.md`](PORTAL9_VESTING_VAULT.md) |
| Questions Potato must answer, and inputs Potato must supply | [`OPEN_QUESTIONS_FOR_POTATO.md`](OPEN_QUESTIONS_FOR_POTATO.md) |
| Every decision taken during the build, who took it, and how to change it | [`PORTAL9_DECISIONS_CHANGELOG.md`](PORTAL9_DECISIONS_CHANGELOG.md) (from `docs/portal9/DECISIONS_REGISTER.md`) |
| The full requirements | The spec, `docs/portal9/ARGUS_PORTAL9_PRD_FINAL_v2.30_2026-10-12.md` (v2.30) |
| The deploy, step by step | `docs/portal9/deploy/DEPLOY_RUNBOOK.md` (command text in `docs/portal9/PORTAL9_DEPLOY_SCRIPTS_REPORT.md` §5.3) |
| The keeper's operator checklist | keeper `f2c99fbc`, `keeper/HANDOFF.md` |
| What the site must build | site spec `7c226ee8`, `docs/portal9/site/SITE_SPEC_FOR_POTATO.md` |
| Every finding and its proof | `docs/portal9/audit/AUDIT_CHANGELOG.md`, `docs/portal9/audit/AUDIT_TEST_INDEX.md` |

Where this file and a cited file differ, the cited file wins (the register and `POTATO_HANDOFF.md` state the same rule).

Sources: `docs/portal9/DECISIONS_REGISTER.md` header; `docs/portal9/POTATO_HANDOFF.md` header; `docs/portal9/deploy/DEPLOY_RUNBOOK.md` header.

---

## 1. What Portal 9 is and what it replaces

**What it is.** Portal 9 is a new, immutable launchpad line on Arc that replaces Portal 8 for new launches. One
transaction, `ArgusV6Portal.launch`, deploys a fixed 1,000,000,000-token ERC-20, its Uniswap v4 tax hook, its escrow and
its liquidity locker by CREATE2. It seeds the whole supply single-sided into a v4 pool against an admitted quote. It
makes a tiny burned "seed buy" ($0.01 of the quote) and, optionally, an opening buy for the creator, part of which can be
locked in the vesting vault. Every swap pays the creator's 1–10% tax in the quote. The hook books it as ERC-6909 claims
to the launch's escrow and accrues a per-swap dividend on the token. The escrow splits fee income into the platform
share (to the 80/20 FeeRouter) and four lanes: creator payout, holder dividends, and burn and liquidity budgets spent by
a permissionless lane executor. There are no proxies, no upgrades and no `selfdestruct`.

**What it keeps from Portal 8** (spec §1): every fee and tax is taken in the quote asset; per-swap dividend accrual;
single-sided seeding with the whole supply locked as LP; burn and liquidity lanes; CREATE2 determinism.

**What it changes** (spec §1, items 1–15, with the Portal 8 audit finding each one answers in §14):

| # | Change | Related Portal 8 finding (spec §14), where §14 names one |
|---|---|---|
| 1 | The fee is exactly the creator's 1–10% tax per leg. Portal 8's hidden 1% base fee is gone; the pool LP fee is 0 | HOOK-01 (High): "1% base fee stacks on every leg (2–11%)" |
| 2 | Fees are booked as ERC-6909 claims (no first-buy revert, no blocklist trading brick); the forced dev buy is replaced by a seed buy that burns | HOOK-02, HOOK-03, PORTAL-03 |
| 3 | Vanity token addresses by CREATE2 (default `3e3` suffix) | — |
| 4 | Every lane is permissionless and quote-agnostic (keeper-friendly) | — |
| 5 | A Safe (or the pauser) can pause new launches | — |
| 6 | The platform share is Safe-adjustable 0–70% (default 30%), new launches only | — |
| 7 | Supply is fixed at 1B | — |
| 8 | Creator-controlled lanes skip only the surcharge, never the tax | PORTAL-01 (opening buy now taxed) |
| 9 | A rebuilt CTO process (application, deposit, Safe approval) | CREATOR-01, -02 |
| 10 | Platform revenue is split automatically 80/20 (buyback / team) | — |
| 11 | Identity fees are paid under a 2-of-3 signer set, not one hot key (~~at deploy, one service holds two keys: option A~~ **three independent signing services, one key each: M, 2026-10-15; AF-01, AF-70**) | GOV-02 (High), reduced and accepted on the independent set |
| 12 | X / GitHub identity fees claimable to any wallet, immediately, without limits | CREATOR-05 |
| 13 | Crank manipulation protection: a rate-limited reference tick, price-bounded one-sided cranks, a per-launch buyback bucket | EXEC-01, -02, -03, -05 (redesigned) |
| 14 | Hard-coded USD start market cap ($2,500) and USD bond milestone ($45,000), the same for every quote | — |
| 15 | Basket quotes (e.g. USDC/ARGUS 50/50) | — |

One item of the "keeps" list changed during the build: the **lock lane was removed** (Argus (M), 2026-10-10) and the
vault was re-scoped to an optional, partial dev-supply lock at launch (spec v2.30).

**Goals and non-goals** (spec §2). Goals G1–G7 include: a trader pays exactly the configured tax plus only the 3-second
surcharge (G1); no swap reverts because of fee delivery (G2); every escrow is solvent to the wei (G3); no key can
redirect an existing creator stream except the listed Safe powers, an approved CTO, or a Safe-approved request from the
leg's own wallet (G4); revenue lands 80/20 (G6); everything a keeper needs is permissionless (G7). Non-goals: the
Global Keeper covering Portals 1–9 (a separate PRD), buyback automation, paying out in another asset, any change to
Portal 8 or earlier contracts, upgradeability, a configurable base or pool fee, a trustless identity proof.

**What happens to Portal 8** (spec §11). On cutover day the Safe revokes every Portal 8 quote (`setQuoteRevoked`), which
stops new Portal 8 launches (its `launch()` is permissionless and still charges 2–11%), and the site points at Portal 9.
Existing Portal 8 launches keep running unchanged. Portal 8 operational items O1–O10 and A4 (forwarding the Portal 1–7
treasury EOA and the Portal 8 treasury Safe into the new FeeRouter, after the final unpause) are listed in §11.
**O1 (disable the Portal 8 attest module) is recorded as NOT done** (at the Portal 8 audit's block 23,839,338) and is the Portal 8 audit's High; the spec says to
do it before Portal 9. At launch the Global Keeper runs Portal 9 only; the old keepers keep Portals 6–8 and the treasury
`split()`.

**Spec version.** The current spec is **v2.30** (`docs/portal9/ARGUS_PORTAL9_PRD_FINAL_v2.30_2026-10-12.md`). Its §0
lists open items and records every owner ruling (§0.21 for v2.29, §0.22 for v2.30). `docs/portal9/README.md`,
`POTATO_HANDOFF.md` (0) and the register all name v2.30 (README corrected from v2.28 on 2026-10-14, session (aj-2)). Older
spec files in the folder are history. `docs/portal9/audit/REVIEW_GUIDE.md` (written 2026-10-05) is useful for its reading
order; since (aj-2) it points at v2.30 and marks the placeholder lock vault as superseded, but its reading-order table
still describes the "burn + lock" BUY group, gone since the lane removal. `POTATO_HANDOFF.md` (0.4)'s "last full run 794
forge tests" is superseded by the 856 of §10.2.

Sources: spec v2.30 §1, §2, §3, §4.1, §4.2, §11, §14; `docs/portal9/README.md`; `docs/portal9/POTATO_HANDOFF.md` (0);
`docs/portal9/audit/REVIEW_GUIDE.md` §1; `docs/portal9/LANE_REMOVAL.md` header.

---

## 2. Where everything is

### 2.1 Repository, branches, pull requests

The repository is `iRedFox/ArgusPad`; the main branch is `arc-chain`. Foundry root: `contracts-portal9/`. Documents:
`docs/portal9/`. Tools: `tools/`.

| PR | Branch | What it holds (as GitHub and the repository state it) | Where stated |
|---|---|---|---|
| #142 | `codex/argus-gk5` (base `arc-chain`) | The Global Keeper (`keeper/`: the service, its Railway image, `keeper/HANDOFF.md`, the soak harness and audit reports) | `POTATO_HANDOFF.md` (a) |
| #143 | `codex/argus-portal9-integration` (base `arc-chain`) | The Portal 9 contract line, deploy scripts, deploy tools (`tools/portal9-deploy`, `tools/deploy-config/`, `tools/portal9-eventscan/`, `tools/portal9-rehearsal`), the internal audit, the runbook. Head read 2026-10-07: `d2e7467e`; the later work is cut from `0105ca95` on it | `POTATO_HANDOFF.md` (a), (0) |
| #144 | `codex/argus-portal9-site` (stacked on #143) | Site pages, APIs, indexers, claim monitor and integrations under `ark-web/`. Its UI is frozen: the site is now a spec Potato ports into `arguspad` (Argus (M), 2026-10-12, DR-S-31) | `POTATO_HANDOFF.md` (a), (0.5) row 13 |
| #145 | `portal9/keeper-day1` (base `codex/argus-gk5`, #142) | "Global Keeper D1: Portal 9 day-one readiness": the keeper's "Day-one D1" commits, 14 over its base, head `b0e5c962` (`1000dcd2` among them), including the `eth_call` fallback ruled a degraded mode (DR-K-13); the keeper follow-up (#152) is cut from it | GitHub (`gh pr view`); `git log origin/codex/argus-gk5..origin/portal9/keeper-day1`; spec §0.22 K13 |
| #146 | `portal9/delta-decided` (base `codex/argus-portal9-integration`, #143, at `0105ca95`) | "Portal 9 Delta D1: the decided contract changes (stack 1/6)": 12 commits, `b35efce1` (I5, `MIN_PRICE_READ_GAS_CAP` 150,000) … `6d543084` (test sweep results); head `6d543084` | GitHub; `git log` of the range |
| #147 | `portal9/deploy-tooling-d1` (base #146) | "Portal 9 Tooling D1: deploy gates, seven quotes, Safe-creation check (stack 2/6)": 13 commits, `adcd8948` (PRICE-1, EURC and ARGUS TWAP-only) … `23686c8b` (`TOOLING_D1.md`, change log, session log) | GitHub; `git log` of the range |
| #148 | `portal9/spec-v2.29` (base #147) | "Portal 9 spec v2.29: M's rulings of 2026-10-07…10 (stack 3/6)": 2 commits, `125b0a6d` (owner rulings through 2026-10-10), `b23ed4d5` (I7 accepted; lock lane removal pending) | GitHub; `git log` of the range |
| #149 | `portal9/vault-design` (base #148) | "Portal 9 vesting vault design (stack 4/6)": 1 commit, `8002ff1d` (the lock lane removal and dev-supply vesting vault design) | GitHub; `git log` of the range |
| #150 | `portal9/lane-removal` (base #149) | "Portal 9: lock lane removed, BUY = burn only (stack 5/6)": 4 commits, `077f682f` (contracts: `Lane.LOCK`, `alloc[4]`, burn-only BUY group) … `57a308e8` (docs and spec) | GitHub; `git log` of the range |
| #151 | **`portal9/vesting-vault`** (base #150) | "Portal 9: ArgusV6VestingVault, partial dev lock, V5 deploy line, regeneration and rehearsal (stack 6/6)": 82 commits, `4181b9fc` … `e1fac943`: 77 to `6981aef7` (session log (ai)), then the five hand-off commits `da133857` … `e1fac943`; head **`e1fac943`** (the tag), pushed | GitHub; `git log` of the range; `gh pr view 151 --json commits`; `git ls-remote origin` (2026-10-14) |
| #152 | `portal9/keeper-followup` (base `portal9/keeper-day1`, #145) | "Global Keeper: Portal 9 follow-up (lane removal, vendored ABIs, C9 monitor, DR-K-13, KEEP items)": 24 commits, `da94e3cb` … `f2c99fbc`; with both keeper audit rounds' fixes; pinned here at **`f2c99fbc`** | GitHub; `git log` of the range; runbook §9 "(final)"; `KEEPER_SITE_FINDINGS.md` Part 1 (at `f2c99fbc`) |
| #153 | `portal9/site-spec` (base `portal9/vesting-vault`, #151) | "Portal 9 site spec for Potato (G5)": 6 commits, `05518943` … `d5ea6a6d`, then **`7c226ee8`**, which only extends the 2,300,000 Zap gas floor to Zap buys; PR head **`7c226ee8`**, pushed | GitHub; `git log` of the range; register DR-S-32, DR-S-33; `KEEPER_SITE_FINDINGS.md` Part 2 (at `f2c99fbc`) |

Notes:
- `POTATO_HANDOFF.md` (0), written 2026-10-12, says "None of it is on PR #143 yet" and that bringing the chain into
  #143 is Argus (M)'s step. The round 2 findings file (2026-10-13) names PRs #146–#151 for that chain; it is the later
  record. Its scope (base `0105ca95`, head `59143672`) "covers Delta D1, Tooling D1, the lane removal, the vesting vault
  V0–V6 and the regeneration window" (`docs/portal9/audit/round2/CONTRACTS_TOOLING_FINDINGS.md` lines 3–5).
- All hand-off commits are pushed: `origin/portal9/vesting-vault` is `e1fac943`, `origin/portal9/site-spec` `7c226ee8`,
  `origin/portal9/keeper-followup` `f2c99fbc` (`git ls-remote origin`, 2026-10-14; `gh pr view` heads of #151 and #153
  the same). ~~The docs-only correction commit after the tag (session log (aj-3)) is local.~~ **AF-81 (2026-10-16):** that
  commit, `cfd928f6`, is pushed (on `origin/portal9/vesting-vault` and `origin/portal9/audit-final-changes`).
- The PR rows (number, title, head and base branch) were read with `gh pr view <n> --json
  number,title,headRefName,baseRefName,state` on 2026-10-14 (all nine open); commit counts and ends with `git log --oneline
  origin/<base>..origin/<head>` after a fetch the same day.
- `POTATO_HANDOFF.md` (a) recorded Argus (M)'s 2026-10-07 recommendation: merge #143 into `arc-chain` with a merge
  commit, not a squash (register DR-OPS-32). It predates PRs #146–#153.
- **CI:** `POTATO_HANDOFF.md` (f) (written 2026-10-07) records that no GitHub Actions check had passed at any current
  head because billing has blocked every job since about 2026-10-06; no later record says this changed. Every test result in this document is a local run.
- `CLAUDE.md` / `AGENTS.md` rule: the root `SESSION_LOG.md` is frozen (blob `90ece721`, content of `97536097`);
  sessions log in `docs/portal9/SESSION_LOG.md`; `make ci`'s first target (`session-log`) enforces it.

### 2.2 The audited state

- Contracts: `contracts-portal9/src/` is byte-identical at `e8faa2af`, `da133857` and `787c1e40` (no `src/` change since
  the bond-read reserve became 204,000 at `b41aa913`).
- Tag (round 2): `portal9-audit-2026-10-14` = `e1fac943` (annotated, pushed; superseded, not moved, by `portal9-audit-2026-10-19`, run A6, §0 above). `contracts-portal9/src/`, `script/` and `test/`, and the
  root `tools/`, are identical at `6981aef7`, `787c1e40` and `e1fac943` (`git diff` over them is empty).

### 2.3 Build settings (frozen)

From `contracts-portal9/foundry.toml` (there is no `remappings.txt`):

| Setting | Value | Why (from the file's comments) |
|---|---|---|
| `solc_version` | `0.8.26`, `auto_detect_solc = false` | Arc's PoolManager and PositionManager were built with 0.8.26+commit.8a97fa7a |
| `evm_version` | `cancun` | Portal 8 and Arc's v4 stack use it |
| `optimizer` / `optimizer_runs` | `true` / `200` | Frozen for the line (v2.13) |
| `via_ir` | `true` | Set in P1d-2 so the Portal fits |
| `bytecode_hash` / `cbor_metadata` | `ipfs` / `true` | Exact matches on Etherscan need the metadata hash |
| `build_info`, `extra_output` | `true`, `["storageLayout"]` | Standard-JSON inputs come from build-info (`make stdjson`) |
| `auto_detect_remappings` | `false` (IA3-003) | The bytecode and every CREATE2 address must not depend on the build machine |
| `remappings` | `@openzeppelin/contracts/=lib/openzeppelin-contracts/contracts/`, `@uniswap/v4-core/=lib/v4-core/`, `@uniswap/v4-periphery/=lib/v4-periphery/`, `v4-core/=lib/v4-core/src/`, `v4-periphery/=lib/v4-periphery/`, `permit2/=lib/permit2/`, `solmate/=lib/v4-core/lib/solmate/` (tests only), `forge-std/=lib/forge-std/src/` | — |
| fuzz runs | 512 (default profile), 5,000 (`ci`) | — |
| invariant runs × depth | 256 × 500 (default), 512 × 500 (`ci`) | Not compiler settings |
| `[rpc_endpoints] arc` | `${ARC_RPC_URL}` | Read-only fork tests |

Any change to the compiler settings after the first deploy breaks exact matches for every later launch. After a
checkout that changes `foundry.toml`, run `forge clean` first. The runbook asserts
`git diff --quiet "$AUDIT" -- ':/contracts-portal9/foundry.toml'` before every build. Toolchain used for the recorded
runs: Foundry / anvil 1.7.1, Python 3.14.6, node 24.21.

### 2.4 Building and testing within 16 GB

All commands run from `contracts-portal9/`. Make targets (`contracts-portal9/Makefile`):

| Target | What it does |
|---|---|
| `make ci` | `session-log` → `build` (`forge build -D warnings`) → `sizes` (every `src/` contract < 24,000 bytes) → `test` (all but `test/*/fork/*`) → `reqs-strict` → `audit-index` → `pytests`. No network. |
| `make ci-fork` | `build` + the fork suites only (`test/*/fork/*`), one thread by default (`FORK_THREADS`); refuses without `ARC_RPC_URL` |
| `make fullline-invariants` | The full-line invariant suite alone; fails unless the three `VV` invariants ran and passed |
| `make session-log` | Fails unless the root `SESSION_LOG.md` (HEAD and working tree) is blob `90ece721…` |
| `make reqs-strict` | `python3 ../tools/check-reqs --strict`: every on-chain MUST requirement cited by at least one test |
| `make audit-index` | `python3 ../tools/audit-log/check.py --strict`: every row of `AUDIT_TEST_INDEX.md` names a test that exists at HEAD |
| `make pytests` | The tool unit tests: `tools/deploy-config`, `tools/portal9-eventscan/tests`, `tools/p4b-crank-replay`, `tools/check-reqs-tests` |
| `make stdjson` | `tools/portal9-deploy etherscan --verify` (run only at the audited commit) |
| `make mutate`, `make mutate-check` | Mutation runs (hours); `mutate-check` only checks each mutant still matches its source |

**On a 16 GB machine, do not run `make ci` or a whole `forge test` in one go.** The practice recorded for the last
full run (session log entry dated 2026-10-13, "Re-audit…", "Final run"):
- one forge command at a time;
- the non-fork files of a test group together (`--no-match-path 'test/*/fork/*'`), then each fork file alone with
  `--threads 1`;
- each `test/ia` and `test/deploy` file alone;
- the two heavy files alone, last: `test/ia/IA3DeployChecks.t.sol` (max RSS 7.04 GB) and
  `test/deploy/fork/ArgusV6DeployScripts.t.sol` (max RSS 6.69 GB);
- builds that do not need the tests: `FOUNDRY_SKIP` set to every `test/` directory except `test/rehearsal` (used for the
  rehearsal builds; not a compiler setting).
- Fork tests read **`ARC_RPC_URL`** only and fail at `setUp` without it; use a keyed RPC (the public endpoint returned
  HTTP 429 in earlier runs). Never commit a keyed URL.
- Then `make pytests`, `make audit-index`, `make session-log`, `python3 ../tools/check-reqs --strict`, `make mutate-check`.

Sources: `docs/portal9/POTATO_HANDOFF.md` (0), (a), (f); `docs/portal9/audit/round2/CONTRACTS_TOOLING_FINDINGS.md` lines 3–5;
`docs/portal9/DECISIONS_REGISTER.md` DR-S-31, DR-S-32, DR-S-33, DR-OPS-32; spec §0.22 (K13); keeper `f2c99fbc`
`keeper/HANDOFF.md`; `docs/portal9/deploy/DEPLOY_RUNBOOK.md` §3, §9 "(final)"; `contracts-portal9/foundry.toml`;
`contracts-portal9/Makefile`; `docs/portal9/audit/REVIEW_GUIDE.md` §5; `docs/portal9/SESSION_LOG.md` entries dated
2026-10-13 ("Re-audit…" Final run and checks; "R2-C-2…" Final run); `CLAUDE.md`; git refs.

---

## 3. Every contract

### 3.1 Deploy order and the predicted-address scheme

- **Order** (`docs/portal9/deploy/portal9-deploy-config.json` `.deploy.order`, `script/Portal9DeployBase.sol`): stage A
  deploys 17 line contracts, numbered 1–17 below, from the **plain** build; stage B deploys the Portal (18) from the build
  **linked** to `ArgusV6LaunchMath`'s address, then the one-shot setters, then `Portal.wire`.
- **Every line address is CREATE2 through the canonical deployer** `0x4e59b44847b379578588920cA78FbF26c0B4956C`, with
  `salt = keccak256("argus.portal9.v1:<Name>")` (`saltNamespace` `argus.portal9.v1`). Checked for this document with
  `cast keccak`: `"argus.portal9.v1:LineControl"` gives `0xf0035a0f…e5a1`, `"argus.portal9.v1:VestingVault"`
  `0xeb6fe444…0604`, `"argus.portal9.v1:Portal"` `0x8a5f3408…e679`, each equal to the config's `.deploy.salts`. The
  address is `keccak256(0xff ‖ deployer ‖ salt ‖ keccak256(initCode))` (`_c2Address`), so it depends on the constructor
  arguments (the Safe, pauser, deployer, wallets) and on the exact bytecode.
- **Per-launch contracts** use salts that fold in the Portal and the launcher (R-FAC-2): token
  `keccak(portal, launcher, tokenSalt)`; escrow `keccak(portal, launcher, partsSalt)`; locker
  `keccak(portal, launcher, partsSalt, "locker")`. The launcher is the caller of `launch` (an EOA or a contract,
  whatever its payout wallet) or the signer of `launchWithPermit`, never the creator of record when the two differ
  (AF-120; the views' first argument). The **hook salt is mined per launch**, off-chain, so the hook address
  carries the permission bits `0x28EC` (`tools/mine-hook-salt`, `script/MineHookSalt.s.sol`, `script/HookSaltMiner.sol`).
  The hook's init code embeds the Portal, the predicted escrow and locker, and the PositionManager.
- `tools/portal9-deploy predict` writes `docs/portal9/deploy/portal9-predicted-addresses.json`, the only source of
  every address for the site, keeper and indexers (runbook §4). Only the local rehearsal copy
  `portal9-predicted-addresses.anvil.json` exists today; it is never a source for Arc.

### 3.2 Roles

| Role | Who | Source |
|---|---|---|
| **Safe** | A new Safe v1.4.1 or v1.5.0, threshold ≥ 2, no modules or guards, created in the Safe UI with nothing else in the creation transaction. Every `onlySafe` function (`base/ArgusV6SafeOwned.sol`, immutable `safe`) | spec §7, §10 step 1; runbook §1 rows 1–3 |
| **Pauser** | A separate key; only `LineControl.pause()` | spec §7 |
| **Deployer** | Constructor argument of every contract with a one-shot setter; calls those setters once in stage B | spec R-POR-11 |
| **Portal** | The only caller of the factories, `CreatorRegistry.bind`, `Escrow.bind`, the hook's and token's bind calls | spec R-FAC-1, §5 |
| **Keeper** | No on-chain role; it calls permissionless functions | spec §8.4 |
| **Anyone** | Launch, trade, crank, claim (paying the payee), push dividends, release vested locks, refresh the bond price | per contract below |

### 3.3 The 17 line contracts and the Portal

Runtime sizes: the seven marked † were recorded in the last full run's fresh builds ("runtime sizes unchanged (TaxHook
15,429, HookFactory 18,354, Portal 21,234, PartsFactory 22,930, LaunchMath 13,041, VestingVault 5,460, Zap 7,886)").
**All sizes in the tables were also computed for this document** as the byte length of `deployedBytecode.object` in
`contracts-portal9/out/<C>.sol/<C>.json`; every recorded figure matches. The CI gate is < 24,000 bytes.

| # | Contract | Purpose | Key external functions → who may call | Constructor args (stage A) / immutables and constants that matter | Runtime bytes |
|---|---|---|---|---|---|
| 1 | `ArgusV6LineControl` | Line config: pause, `treasuryBps`, DEX-factory list, pauser, launch fee | `pause` → Safe or pauser; `unpause`, `setPauser`, `setTreasuryBps`, `setLaunchFee`, `addDexFactory`, `correctDexFactoryKind` (once per factory) → Safe | `(safe, pauser)`. `MAX_TREASURY_BPS` 7,000; `MAX_LAUNCH_FEE` 50e6 (50 USDC). Paused from construction | 2,342 |
| 2 | `ArgusV6QuoteRegistry` | Quote admission, decimals, `minCrankRaw`, price pools (1–3 per quote), USD prices, the shared bond price | `admitQuote`, `setRevoked`, `setMinCrankRaw`, `setPriceVenue`, `setPriceReader`, `setPricePools`, `setPriceReadGasCap`, `setBasketFactory` (one-shot) → Safe; `admitBasket` → the BasketFactory only; `bondPriceUsd`, `refreshBondPrice`, `priceUsd` (view) → anyone | `(safe, argusFeeOnTransferException)`. `MIN_PRICE_READ_GAS_CAP` 150,000; `MAX_PRICE_READ_GAS_CAP` 500,000; default 150,000; `PRICE_READ_GAS_OVERHEAD` 10,000; max 3 pools | 13,664 |
| 3 | `ArgusV6FeeRouter` | Receives all platform revenue; splits it 80/20 into two per-leg ledgers | `redeem`, `distribute`, `withdraw`, `sweepNativeDust` → anyone; `setWallets`, `setBuybackBps`, `setBasketFactory` (one-shot) → Safe; `unlockCallback` → PoolManager | `(safe, poolManager, buybackWallet, teamWallet)`. `MAX_BUYBACK_BPS` 10,000; `NATIVE_DUST_UNIT` 1e12; `NATIVE_DUST_GAS` 100,000 | 5,112 |
| 4 | `ArgusV6VestingVault` | Holds any ERC-20 under fixed vesting schedules; the dev lock at launch | `lock`, `release`, `releaseMany` → anyone; `sweep` (surplus only) → `sweeper` (the Safe) | `(safe)` as immutable `sweeper`. Limits: first unlock ≥ 1 day; end 7–1,825 days; interval 1–365 days; count 1–260. See §5 | 5,460 † |
| 5 | `ArgusV6LaneExecutor` | Permissionless cranks: BUY group (burn) and LIQUIDITY group, shared anchor, one bucket level per group | `crank`, `crankBuy`, `crankLiquidity` → anyone; `setPortal` → deployer, once; `unlockCallback` → PoolManager | `(poolManager, positionManager, deployer)`. Constants from `ArgusV6Fees`: `MAX_STEP` 10, `MAX_MOVE` 100, `K` 10, `MIN_FILL_BPS` 5,000, `BUCKET_WINDOW` 1,200 blocks. **No pause** | 17,465 |
| 6 | `ArgusV6IdentityClaims` | X / GitHub identity fee claims under a signer set; the Safe's identity powers | `claim` → anyone (relays signatures); `setSignerSet`, `setPaused`, `addProvider`, `reassign`, `migrateIdentity`, `migrateTokens`, `emergencySweep`, `emergencySweepIdentity` → Safe; `wire` → deployer, once | `(safe, deployer, poolManager)`. `MIN_THRESHOLD` 2; `MAX_SIGNERS` 7; `MAX_TOKENS_PER_CLAIM` 50 | 12,079 |
| 7 | `ArgusV6CreatorRegistry` | Payout config, payee set, `lastActive`, creator of record, recovery, payout-change requests, CTO and identity write paths | `bind` → Portal; `recoverLeg`, `recoverClosedLeg`, `approvePayoutRequest` → Safe; `requestPayoutChange`, `cancelPayoutRequest` → the leg's own wallet; `heartbeat` → a payee; `heartbeatBySig` → anyone with the payee's signature; `ctoApply` → TakeoverDesk; `reassignIdentity`, `migrateIdentity`, `markIdentityActive` → IdentityClaims; `markActive` → the launch's escrow; `wire` → deployer, once | `(safe, deployer)`. Split 2–10 legs; `REQUEST_TTL` 7 days | 12,022 |
| 8 | `ArgusV6TakeoverDesk` | CTO applications, deposits, atomic approval; permanent | `applyForTakeover`, `expire` (after the lapse), `withdrawRefund`, `withdrawRefundToken`, `withdrawRouterFees` → anyone; `approve`, `reject`, `rejectAll`, `setHoldBps`, `setBurnBps`, `setFee`, `setLapse`, `setMinAge`, `setInactivityWindow` → Safe; `cancelAll` → CreatorRegistry; `wire` → deployer, once | `(safe, deployer, usdc, CreatorRegistry, FeeRouter)`. `MAX_PENDING_PER_TOKEN` 10; inactivity window 3–30 days; `MAX_MIN_AGE` 7 days; `MAX_LAPSE` 60 days; hold 100–2,000 bps; `MAX_FEE` 5,000 USDC | 9,806 |
| 9 | `ArgusV6TokenFactory` | CREATE2 deploy of the launch token | `deployToken` → Portal; `setPortal` → deployer, once | `(deployer)` | 11,806 |
| 10 | `ArgusV6PartsFactory` | CREATE2 deploy of the escrow and the locker | `deployEscrow`, `deployLocker` → Portal; `setPortal` → deployer, once | `(deployer, poolManager, positionManager, LaneExecutor)` | 22,930 † |
| 11 | `ArgusV6HookFactory` | CREATE2 deploy of the hook at the mined salt | `deployHook` → Portal; `setPortal` → deployer, once | `(deployer)` | 18,354 † |
| 12 | `ArgusV6UniV3TwapReader` | Uniswap v3 TWAP price reader | view functions only; registered by the Safe through `QuoteRegistry.setPriceReader` | no constructor args | 3,917 |
| 13 | `ArgusV6AeroLiteTwapReader` | Aero Lite TWAP price reader | view functions only | no constructor args | 3,913 |
| 14 | `ArgusV6UniV4SpotReader` | Uniswap v4 current-price reader (cross-check only, never alone) | view functions only | no constructor args | 1,966 |
| 15 | `ArgusV6BasketFactory` | Safe-only creation of basket tokens from admitted quotes | `create` → Safe | `(safe, QuoteRegistry)`. `MIN_CONSTITUENTS` 2; `MAX_CONSTITUENTS` 3 | 9,209 |
| 16 | `ArgusV6Zap` | Buy or sell a basket-quoted launch with USDC or a constituent in one transaction | `buy`, `sell` → anyone; `setPoolWhitelisted` → Safe; `unlockCallback` → PoolManager; `uniswapV3SwapCallback` → the active pool | `(safe, poolManager, BasketFactory)` | 7,886 † |
| 17 | `ArgusV6LaunchMath` | Deployed, linked library: launch maths, `checkWiring`, `validatePayout`, `emitLaunched`, `devLock` | Run by DELEGATECALL from the Portal, in the Portal's context | no constructor; no owner, no state | 13,041 † |
| 18 | `ArgusV6Portal` (stage B) | Launch orchestration; the only caller of the factories | `launch`, `launchWithPermit` → anyone (the creator; a relayer only with the creator's signature); `previewTerms` and views → anyone; `wire` → deployer, once; `unlockCallback` → PoolManager | `(deployer, poolManager, positionManager, universalRouter, LineControl, QuoteRegistry, FeeRouter)` (from the predicted file's constructor args and the immutables). `PORTAL_VERSION` 9; `START_MCAP_USD` 2,500e18; `BOND_MCAP_USD` 45,000e18; `SEED_USD_CENTS` 1; `MAX_BUNDLE` 1; `TICK_SPACING` 200; `MAX_SNIPE` 25; `HOOK_FLAGS` 0x28EC | 21,234 † |

**Per-launch contracts** (deployed by the factories in each launch; not line contracts):

| Contract | Purpose | Key external functions → who may call | Immutables / constants | Runtime bytes (computed) |
|---|---|---|---|---|
| `ArgusV6Token` | 1B fixed ERC-20 with the per-swap dividend ledger and exclusions | ERC-20 functions → anyone; `markPool` (classify a DEX pool through an approved factory) → anyone; `exclude`, `bindHook` → Portal; `accrueQuoteReward` → hook; `consumeClaim` → escrow | `TOTAL_SUPPLY` 1,000,000,000e18; `FACTORY_CALL_GAS` 30,000; immutable `portal` | 7,853 |
| `ArgusV6TaxHook` | The launch's fee machine: tax, surcharge, 6909 booking, dividend accrual, reference tick, bond latch | `beforeInitialize`, `beforeSwap`, `afterSwap` (and add-liquidity / donate gates) → PoolManager; `bindSnipeList`, `bindBond` → Portal; `refreshBond` → anyone | Immutables: PoolManager, Portal, escrow, locker, PositionManager, router, lane executor, QuoteRegistry, quote, `buyTaxBps`, `sellTaxBps`. `BOND_READ_GAS` 600,000; `BOND_READ_RESERVE` 204,000; refresh 120 / 1,200 blocks; `BOND_NEAR_TICKS` 13,863 | 15,429 † |
| `ArgusV6Escrow` | Lanes and 6909-aware accounting; creator, identity and dividend payouts; lane budgets | `claimCreator`, `claimCreatorLeg`, `claimDividends`, `claimDividendsFor`, `pushTreasury` → anyone; `drawBudget`, `refundBudget` → the lane executor; `payIdentity`, `emergencySweepIdentity` → IdentityClaims; `settleCreator`, `settleIdentityChange`, `recoverClosedLeg` → CreatorRegistry; `bind` → Portal | immutable `portal`, `poolManager` | 14,900 |
| `ArgusV6Locker` | Holds the LP position, add-only; stores the range | `increaseLiquidity` → the lane executor; `bindPosition` → Portal | immutable `portal`, `positionManager`, `laneExecutor` | 5,639 |
| `ArgusV6Basket` (per basket) | Fully collateralised basket ERC-20 | `mint`, `redeem`, ERC-20 functions → anyone | constituents and unit amounts immutable; `MAX_SLOTS` 4 | 4,383 |

### 3.4 Stage B and the wire

Stage B (`script/DeployPortal9Portal.s.sol`, `script/Portal9PortalStage.sol`), 9 transactions, all from the deploy key:
1. the Portal (CREATE2, salt `argus.portal9.v1:Portal`, linked build);
2. `LaneExecutor.setPortal`; `IdentityClaims.wire(CreatorRegistry, Portal)`;
   `CreatorRegistry.wire(Portal, TakeoverDesk, IdentityClaims)`; `TakeoverDesk.wire(Portal)`; `setPortal` on the three
   factories (each skipped if the chain already holds this value, refused if it holds another);
3. `Portal.wire(PortalWiring)`: ten addresses (TokenFactory, PartsFactory, HookFactory, lane executor,
   CreatorRegistry, TakeoverDesk, IdentityClaims, **vesting vault in slot 7**, BasketFactory, Zap), each non-zero,
   pairwise distinct (`DuplicateWiredAddress`), plus seven `portal()` reads and the cross-checks of R-POR-11. No quote is
   admitted after stage B and LineControl is paused, so no launch can start.

Before stage B, `tools/portal9-deploy prewire` recomputes the predictions and `CheckPortal9PreWire` checks every line
address has code and the vault is this build's `ArgusV6VestingVault(Safe)`.

Sources: `contracts-portal9/script/Portal9DeployBase.sol` (`_salt`, `_c2Address`, the stage A constructor list);
`contracts-portal9/script/Portal9PortalStage.sol` (`_deployPortal`); `contracts-portal9/src/**` (modifiers, constants,
immutables, read for this table); `docs/portal9/deploy/portal9-deploy-config.json` `.deploy`;
`docs/portal9/deploy/portal9-predicted-addresses.anvil.json`; `contracts-portal9/out/*/*.json` (sizes, computed);
`docs/portal9/SESSION_LOG.md` entry dated 2026-10-13 "Re-audit…" Checks (recorded sizes); `docs/portal9/LANE_REMOVAL.md` §2;
spec §4.1, §5, §6.1–§6.16, §7, R-FAC-2, R-POR-11; runbook §3, §4.

---

## 4. Key mechanics

### 4.1 Launching

**Entry points.** `ArgusV6Portal.launch(LaunchParams p)` (selector `0x5c093a86`) and
`launchWithPermit(LaunchParams p, PermitData d)` (`0x4ec8cc7f`). Plain `launch` pulls only from `msg.sender`'s own
allowance. `launchWithPermit` replaces the approval with one signature that commits to the whole `LaunchParams` through
`launchDigest = keccak256(abi.encode(LAUNCH_TYPEHASH, chainid, portal, keccak256(abi.encode(p)), signer, totalAmount,
deadline))`: on USDC an EIP-3009 `receiveWithAuthorization` with `nonce = launchDigest`; on other quotes one Permit2
`permitWitnessTransferFrom` with witness = `launchDigest`. A relayer cannot change any field.

**`LaunchParams` fields** (`src/types/ArgusV6Types.sol`): `name` (≤ 64 bytes), `symbol` (≤ 16 bytes, not equal to an
admitted quote's symbol, exact bytes), `tokenSalt`, `hookSalt` (mined for bits `0x28EC`), `partsSalt`, `buyTaxBps` and
`sellTaxBps` (100–1,000), `alloc` (`uint16[4]`: creator, burn, dividends, liquidity; sum 10,000), `quote`, `payout`
(`PayoutConfig`), `snipeList` (≤ 25, no duplicates, no reserved addresses), `openingBuyQuote`, `openingBuyRecipient`,
`minTokensOut`, `devLock` (`DevLock {lockBps, firstUnlockAfter, interval, count}`; `count == 0` = none), `maxSeedQuote`,
`expectedTermsHash`, `deadline`, `maxLaunchFee`. There is no `totalSupply`, no `payoutAsset`, no base or pool fee.

**The launch flow** (spec §5, one transaction, all-or-nothing):

| Step | What happens | Main refusals |
|---|---|---|
| 0 | Not paused; `block.timestamp ≤ deadline` | `LaunchesPaused`, `LaunchExpired` |
| 0b | Launch fee: `launchFee ≤ maxLaunchFee`; pulled in USDC to the FeeRouter (skipped at 0; 0 at deploy) | `LaunchFeeTooHigh`, `LaunchFeeUnpaid` |
| 1 | Quote admitted, not revoked, `decimals()` re-read, price available (skipped for USDC) | `QuoteNotAdmitted`, `QuoteRevoked`, `DecimalsMismatch`, `PriceUnavailable` |
| 2 | Recompute the terms hash; must equal `expectedTermsHash` | `TermsChanged(expected, actual)` |
| 3 | Validate params: taxes, an exact dividend share, name, symbol, snipe list, payout config, dev lock | named errors; `BadDevLock`, `DevLockWithoutBuy` |
| 4–5 | Deploy token, escrow, locker, hook, keyed on the launcher (`msg.sender`, or the permit signer; never the payout wallet, AF-120) | `TokenSaltUsed`, `HookMismatch` |
| 6 | Token exclusions, then frozen: PoolManager, PositionManager, Portal, escrow, locker, hook, lane executor, vesting vault, TakeoverDesk, IdentityClaims, FeeRouter, `0x…dEaD` | — |
| 7, 7b | Bind token, snipe list, escrow (snapshots `treasuryBps`, `alloc`, quote, `minCrankRaw`, router, executor, registries); anchor the ticks in USD from `priceUsd(quote)` | `SharesMismatch`, `PriceUnavailable` |
| 8 | Initialise the pool (dynamic fee, tick spacing 200); seed the whole supply single-sided into the locker | `SeedFailed` |
| 9–10 | `CreatorRegistry.bind` (the creator of record: `msg.sender`, the permit signer, or, for a contract launcher's WALLET launch, `payout.wallet`: J11, AF-101); bind the bond and dividend share in the hook | per §6.9; `SharesNotWired`; `ContractLauncherWithoutWallet` (before step 0b's pull) |
| 11 | **Seed buy (mandatory):** $0.01 of the quote (0.01 USDC on USDC), ≤ `maxSeedQuote`, fee-exempt, tokens to `0x…dEaD` | `SeedTooExpensive`, `SeedFailed` |
| 12 | **Opening buy (optional):** taxed, surcharge-exempt; ~~no bond crossing;~~ may cross the bond (J10, AF-100, spec v2.32); `out ≥ minTokensOut`. With a dev lock, `locked = floor(out × lockBps / 10,000)` goes into the vault for the recipient, the rest liquid | ~~`BundleCrossedTheBond`~~ (removed, AF-100), `Slippage`, vault refusals |
| 13 | Record `LaunchRecord`; emit `Launched` (its last field, `launcher`, is the address key: who launched, AF-121) | — |

**Quote kinds.** `TOKEN` or `BASKET` (`QuoteRegistry.kind`). USDC is `isUsd` (priced at $1). ~~The seven quotes at
deploy are USDC, EURC, cirBTC, XAUM, WETH, ARGUS, GBPA~~ ~~**The six quotes at deploy are USDC, EURC, cirBTC, XAUM, ARGUS,
GBPA; WETH is a known quote the Safe admits later (run A12, 2026-10-25, DR-C-107)**~~ **The five quotes at deploy are
USDC, EURC, cirBTC, XAUM, ARGUS; WETH and GBPA are known quotes the Safe admits later (runs A12 and A17, DR-C-107,
DR-C-109)**; the two standard baskets are `bUSDC-EURC` (USDC, EURC) and
`bUSDC-ARGUS` (USDC, ARGUS) (deploy config).

**Terms hash and preview.** `termsHash = keccak256(abi.encode(PORTAL_VERSION, treasuryBps, launchFee, quote,
quote.decimals, quote.priceSourceHash, quote.minCrankRaw, START_MCAP_USD, BOND_MCAP_USD, basketCompositionHash,
SEED_USD_CENTS, buyTaxBps, sellTaxBps, alloc))`. Every value the launch snapshots from LineControl or QuoteRegistry is
in it, so a Safe change between preview and launch makes the launch refuse. `previewTerms(quote, buyTax, sellTax, alloc)`
(selector `0x78a639da`) returns `(hash, seedAmountNow, treasuryBps, launchFee, priceUsed)`. The seed amount and the ticks
are not hashed (they move with the price); `maxSeedQuote` and `minTokensOut` bound them. `devLock` is not in the terms
hash; it is signed through `launchDigest`.

**Opening buy.** One recipient (`MAX_BUNDLE` 1), no size cap ~~below the bond (accepted, AR-3)~~; **since v2.32 it may
cross the bond** (J10, AF-100; AR-3 struck). It never latches the bond itself: the first public-class swap of the
next block does (the latch compares the block-opening tick). The swap amount is a checked cast (`SafeCast.toInt256`).

**Gas.** Spec gate: typical launch target ≤ 12,000,000, hard limit ≤ 12,500,000; worst case ≤ 15,000,000 and ≤ 50% of
Arc's block gas limit. Recorded for the dev lock (p1d unit): no lock 11,484,457 typical / 12,935,879 worst; worst with a
100% lock 13,144,669; Arc fork worst 100% (Permit2 batch) 13,098,528.

### 4.2 The tax hook

- **Fee.** Per leg, exactly the leg tax: `pips = legBps × 100`; LP fee overridden to 0 on every swap; taken in
  `beforeSwap` when the quote is the specified side, in `afterSwap` otherwise; one callback carries it. `MIN_FEE_BPS` 100
  and `MAX_FEE_BPS` 1,000 are defined once, in `ArgusV6Fees`.
- **Booking.** ERC-6909 mint, never `take`: `mint(escrow, fee − reclassified)` and `mint(router, surcharge + reclassified)`,
  with `reclassified = min(reclassified, fee)`.
- **Exemption classes.** FULL (no tax, surcharge or accrual): escrow, lane executor, FeeRouter, the Portal's seed.
  SURCHARGE-ONLY: the Portal's opening buy, and a snipe-listed `tx.origin` from launch block + 1 while the 3-second
  window is live. Everyone else pays tax plus surcharge (tax + surcharge ≤ 9,900 bps of the gross).
- **Allocation (the four shares).** After the treasury share, the remainder is split by `alloc` into creator, burn,
  dividends and liquidity. The dividend share must be exact: `(10,000 − treasuryBps) × div` divisible by 10,000.
  Dividends accrue per swap on the token's ledger; with no eligible holders the slice is reclassified to the router.
- **Reference tick.** A rate-limited `refTick` (`MAX_STEP` 10 ticks per block) that the lane executor reads through
  `effectiveRefTick()`.
- **Outside-liquidity gate.** `beforeAddLiquidity` refuses any add not from the launch's own position (the locker, or the
  PositionManager acting for the Portal or the locker); `beforeDonate` always refuses.

**The bond latch.** The bond is "live USD": a launch is marked bonded when a fresh read confirms market cap ≥
`BOND_MCAP_USD` ($45,000) at the block-opening price. Only public-class swaps latch (never the seed, opening buy,
snipe-listed origins in the window, or the executor). The bond level is refreshed every 120 blocks when within 4× of the
bond (`BOND_NEAR_TICKS` 13,863), else every 1,200 blocks, from the quote's one shared bond price
(`QuoteRegistry.bondPriceUsd`). The latch is a flag and `Bonded` event only; no funds move.

**How the read is bounded** (`ArgusV6TaxHook._sharedBondPrice`):
- If `gasleft() ≤ BOND_READ_RESERVE` (204,000), the read is skipped. Otherwise the stipend is
  `min(gasleft() − 204,000, BOND_READ_GAS)` with `BOND_READ_GAS` = 600,000.
- Any revert, bad data, `ok = false`, zero price or lack of gas reads as "no price"; the swap never reverts (I-16).
- **Skip threshold:** measured on a 2,500-gas grid, a single-hop swap sent with less than **about 542,500** gas skips
  the read, buys and sells (register DR-C-94; was about 525,000 at the earlier 187,000 reserve). For a two-hop route the
  transaction-level threshold is higher by the first hop's gas (RA-S-5).
- **Site headroom:** `BOND_READ_GAS + BOND_READ_RESERVE` = **804,000**; the site sends trades with
  `estimate × 12/10 + 804,000` where the hook can read (an unbonded launch on a non-USD quote, which includes every basket).
- **Why 204,000:** the worst measured tail after the read on a two-hop UR route is 169,752; × 1.2 = 203,703, rounded up
  (Argus (M), 2026-10-13, DR-C-94).

**Final coverage (DR-C-95, option D, Argus (M), 2026-10-13; Zap buys and RA-T-4, Argus (M), 2026-10-14).** The reserve
stays 204,000:

| Path | Status | Measured need (the read failing) |
|---|---|---|
| UR routes of 1 and 2 hops through a Portal 9 pool, the pool first or last, both token orderings | **Guaranteed by ≥ 20%** (I-16) | 2 hops: 169,752 by the keep method (20.17%); 160,038 by the completion method (27%). 1 hop: 155,214 (C10's 24 layouts) / 147,052 |
| Zap buys (three legs) | **Covered without the 20% margin** (a thin-margin case) | 198,995 (204,000 / 198,995 = 1.025) |
| UR routes of 3 or more hops | **Accepted limit**: may revert when the registry uses its whole stipend; never a loss of funds | 223,732 (logged) / 213,906 |
| Every Zap sell | **Accepted limit**, same consequence | worst 841,554 (three legs paying USDC); 1 leg 442,841; to constituents 236,029 |

**Site rule (DR-S-33):** every Zap call, buys included, is sent with gas `max(estimate × 12/10 + headroom,
PORTAL9_ZAP_MIN_GAS)`, `PORTAL9_ZAP_MIN_GAS` = **2,300,000**; UR routes through a Portal 9 pool use at most two hops.
Covering every Zap sell by the 20% rule would need 1,010,000, above Argus (M)'s 350,000 stop.

### 4.3 Fees and routing

- **Escrow → router.** `Escrow.pushTreasury()` (anyone) pays the treasury lane plus `poolForfeitRaw` to the router as a
  6909 transfer (no unlock), any remainder in ERC-20; with nothing owed it still emits `TreasuryPushed(0, 0)`.
- **Router.** `FeeRouter.redeem(quote)` burns held 6909 into the ERC-20; `distribute(token)` splits the whole unallocated
  balance by `buybackBps` (8,000 at deploy) into two per-leg ledgers; `withdraw(leg, token)` pays that leg's current
  wallet. The legs are independent. Basket tokens are redeemed into their constituents before the split (R-BSK-6). USDC
  is accounted only through the `0x3600…0000` ERC-20; `sweepNativeDust` handles sub-1e12 native dust.
- **Surcharge and reclassified dividends** go straight to the router as 6909.
- **Buyback** is manual: the 80% wallet buys back with its own tooling (non-goal of automation).
- **Launch fee**: 0 at deploy (cap 50 USDC), paid to the router in the launch transaction.
- **Safe powers here:** `setWallets` (also redirects balances already owed), `setBuybackBps`.

### 4.4 The lane executor and the keeper's cranks

- `crank(token)`, `crankBuy(token)`, `crankLiquidity(token)` are permissionless. The keeper calls `crank(token)` (no
  amount).
- **BUY group = the burn lane:** one `drawBudget(size, BURN)`, one swap, every token bought sent straight to `0x…dEaD`.
  **LIQUIDITY group:** buys and adds to the locker's position (add-only). BUY only; the executor never sells.
- **Guards:** a shared per-launch anchor and bound (`min_up(anchor, spot)`); the reference moves at most `MAX_STEP` 10
  ticks per block; one executed crank per group per `K` = 10 blocks; no crank below `MIN_FILL_BPS` (50%) of
  `min(full, fairQ)` or with a budget below the launch's `minCrankRaw` (~$1 in quote units, snapshotted); a buyback
  bucket per group: `CAP = θ/2` of price impact, refilling `CAP` per 1,200 blocks (θ = round-trip ticks; 201 at 1%/1%).
  Skips never revert and change no state.
- Unspent quote returns through `refundBudget`. The executor has **no pause** (accepted, §15).
- Keeper preflight: `eth_simulateV1`, sending only cranks that would execute; explicit gas limits; it reads `Cranked` /
  `CrankSkipped` after each transaction.

### 4.5 Escrow and claims

- **Accounting:** receipts are balance-derived over the ERC-20 balance + the 6909 balance + every drawn or paid counter
  + `token.totalReclassifiedRaw()`; lane entitlement = share × receipts − drawn. Donations are split as income; their
  dividend share goes to the router.
- **Creator lane:** `WALLET` → `claimCreator()` (or `claimCreator(epoch)`); `SPLIT` → `claimCreatorLeg(epoch, i)`, each leg
  independent; `IDENTITY` → paid only on IdentityClaims' instruction (`payIdentity`). All claims are permissionless, pay
  the payee, succeed with nothing owed and emit `CreatorClaimed`. A self-claim (current epoch) or a claim by the creator
  of record records activity.
- **Epochs:** a CTO or identity reassign / migrate closes the epoch; old legs stay pull-claimable forever. A recovery
  (`recoverLeg`) changes one leg's address only and opens no epoch.
- **Dividends:** `claimDividends()` (pull) and `claimDividendsFor(holder)` (push; pays the holder). Payout is always the
  quote.
- **Payout changes after launch** are only: Safe recovery, a Safe-approved request from the leg's own wallet
  (`requestPayoutChange` → `approvePayoutRequest`), a CTO, or the Safe's identity powers.

### 4.6 Baskets and the Zap

- `BasketFactory.create(constituents, unitAmounts, name, symbol)` is Safe-only and admits the basket in the
  QuoteRegistry (`admitBasket` accepts only the factory). 2–3 constituents (`MAX_CONSTITUENTS` 3, Argus (M), DR-C-51;
  the path to 4 is documented in spec §0.20).
- `Basket.mint` / `redeem`: exact fixed quantities, rounding against the user; always fully collateralised (I-14).
- Basket price = Σ unit amount × constituent price; `ok = false` if any constituent fails.
- `Zap.buy` / `sell`: USDC or a constituent in, through Safe-whitelisted pools (`setPoolWhitelisted`); the Zap ends every
  transaction holding nothing. ARGUS taxes transfers through its own v3 pool, so a USDC/ARGUS basket's Zap sell delivers
  the constituents instead of USDC (§15).
- Gas: see §4.2; every Zap call is sent with ≥ 2,300,000 gas by the site.

### 4.7 Identity claims, the creator registry and the takeover desk (CTO)

- **Identity.** Providers X and GitHub at launch (config `identityProviders`); the Safe adds more (add-only).
  `IdentityClaims.claim(Claim, sigs)`: EIP-712 signatures from `threshold` distinct signers (2 of 3), nonce and expiry;
  pays the signed recipient immediately, no limits, up to 50 tokens per claim. ~~**Option A at deploy** (Argus (M),
  2026-10-06): one signing service holds 2 of the 3 keys, the third is cold; the Safe can split them later with
  `setSignerSet`.~~ **Three independent signing services, one key each, 2-of-3** (Argus (M), 2026-10-15; AF-01,
  AF-70; spec v2.31 R-ID-3): one breach cannot sign a claim; the addresses are deploy inputs (Potato, added last). Safe powers: signer set and pause, add provider, reassign (never-claimed launches), migrate, remap
  tokens, emergency sweeps (to any address).
- **Creator registry.** Holds each launch's payout config, payee set, `lastActive` and creator of record. Activity
  (payee self-claim, heartbeat, identity claim, creator-of-record claim, payout change) updates `lastActive`; keeper or
  third-party claims never do.
- **Takeover desk.** `applyForTakeover(token, tweetId, contact)` pulls 10% of supply (`holdBps` 1,000) and a 250 USDC
  fee. `approve(token, appId)` (Safe) requires exactly one open application, `minAge` passed, not lapsed (14 days), and
  no payee activity for `inactivityWindow` (3 days); atomically it hands the stream to the applicant, burns 5% of supply
  (`burnBps` 500) and returns the rest of the deposit. Refunds are pull balances: the deposit always, the fee too on an
  expiry or a cancellation; **on a rejection the fee goes to the router** (v2.32, AF-102: a contest griefer pays 250
  USDC per round). Identity-mode launches are not
  takeover-eligible (`IdentityLaunchNotTakeoverEligible`, Delta D1 I11). Deploy values: deploy config `.line.takeoverDesk`.

### 4.8 Pause and LineControl

`LineControl` starts paused (Delta D1 I9). `pause()` by the Safe or the pauser; `unpause()` by the Safe only. The pause
affects **only** `Portal.launch`: swaps, claims, cranks, CTO and identity keep working (I-13). The deploy re-pauses in
bundle 1 (idempotent) and the final step is `LineControl.unpause()` after the canaries.

### 4.9 Price readers and the QuoteRegistry

- Pool-only pricing (no Chainlink). Each quote has 1–3 price pools on Safe-approved venues; readers: Uniswap v3 TWAP,
  Aero Lite TWAP, Uniswap v4 current price (a cross-check only; never prices alone).
- Rule: one pool → its TWAP; two → they must agree within `maxDeviationBps` (their mean); three → the median. A pool
  whose read fails or whose liquidity has drained is left out; with none left, `ok = false`. A v4 current-price pool
  never prices alone, and no day-1 route uses one. Reads are gas-capped: `priceReadGasCap` 150,000–500,000 (floor
  enforced on chain since Delta D1 I5), with a 64/63 gas-starvation guard.
- **Shared bond price:** one stored price per quote from its primary pool, reused by every launch on that quote;
  `refreshBondPrice(quote)` is permissionless; `setPricePools` clears it.
- **Deploy routes (Tooling D1 PRICE-1, Argus (M), 2026-10-08; ~~run A12, 2026-10-25: EURC on two TWAP pools, Aero Lite primary and Uniswap v3 fee 500, band 25, DR-C-108~~; run A17, 2026-10-27: EURC on its Uniswap v3 fee-500 pool alone, band 0, DR-C-109; ARGUS TWAP-only; one-pool quotes at deploy XAUM, ARGUS, EURC, GBPA and WETH once admitted):** ~~EURC and ARGUS are TWAP-only (one pool each, band 0)~~;
  rule: never add a v4 route next to two TWAPs.
- Safe changes to price pools are instant and reach every existing launch's bond level (accepted, §15).

### 4.10 What the lane removal removed (Argus (M), 2026-10-10)

No buyback-and-lock in Portal 9. Removed: `Lane.LOCK` (the last enum member, so indices 0–3 are unchanged); `alloc`
went from `uint16[5]` to `uint16[4]`; the executor's BUY group burns only; `_lock`, `retryLock`, `lockPending`,
`LockDeferred`, `LOCK_VAULT_GAS` and the placeholder `IArgusLockVault` were deleted; the Portal's
`laneExecutor.lockVault()` cross-check was deleted. Kept: the tenth wiring slot (now the vesting vault). IA3-008 is closed
by removal. Executor runtime 20,011 → 17,465 bytes.

Sources: spec v2.30 §3, §5, §6.1 (R-POR-2, -4, -5, -6, -13), §6.2 (R-HOOK-1…12), §6.4, §6.5, §6.7, §6.8 (R-QR-3, -7),
§6.9–§6.12, §6.14, §6.15, §6.16, §8.4, §9.1 I-16, §9.2, §15, R-VV-13; `contracts-portal9/src/ArgusV6TaxHook.sol:88-107`,
`:376-440`; `contracts-portal9/src/types/ArgusV6Types.sol:88-116`; `contracts-portal9/src/ArgusV6Portal.sol:70-97`;
`contracts-portal9/src/libraries/ArgusV6Fees.sol`; `docs/portal9/DECISIONS_REGISTER.md` DR-C-51, DR-C-94, DR-C-95, DR-S-32,
DR-S-33; site spec `7c226ee8` §0, §1.7; `docs/portal9/LANE_REMOVAL.md` §1–§2; `docs/portal9/deploy/portal9-deploy-config.json`
(`quoteOrder`, `baskets`, `line`); `docs/portal9/deploy/DEPLOY_RUNBOOK.md` §1 "Price sources".

---

## 5. The vesting vault, in one page

**What it is.** `ArgusV6VestingVault` is one immutable singleton, built in house (Argus (M), G1; the earlier plan to use
a vault from another builder, Redbullish, was dropped). It holds any ERC-20 under per-lock schedules: type (a) one
unlock, or type (b) equal tranches. It has no owner, admin, proxy, initializer, `delegatecall` or `selfdestruct`. Each
lock pays only its beneficiary, fixed forever at lock time. The only privileged address is the immutable `sweeper` (the
Portal 9 Safe), which may take only the surplus above `lockedTotal[token]` and cannot release, shorten, redirect or
reduce any lock.

**Where it sits.** Deployed in stage A (4th of 17) by CREATE2 with constructor `(Safe)`. The Portal wires it in **slot 7**
of `PortalWiring` (`vestingVault`). Every launch excludes it from dividends (§5 step 6), binds it as the token's `vault`,
and reserves it (`isReserved`). `CheckPortal9` pins its code hash, sweeper, limits and slot 7 (DEPLOY-16).

**Who deposits.** Anyone, for any beneficiary (`lock(token, amount, beneficiary, firstUnlockAfter, interval, count)`).
At launch, the Portal deposits the **dev lock**: `locked = floor(out × lockBps / 10,000)` of the opening buy, for the
opening-buy recipient, through `ArgusV6LaunchMath.devLock`; the rest goes to the recipient liquid. A bad schedule
reverts the whole launch (the Portal does not pre-check; the site calls `checkSchedule` first).

**Limits.** First unlock ≥ 1 day; last tranche 7–1,825 days; interval 1–365 days; count 1–260; amount ≥ count; the
credited amount is the measured balance change.

**How release works.** `release(id)` and `releaseMany(ids)` are permissionless; they pay only the lock's beneficiary
whatever is vested and unpaid. Vesting: 0 before `firstUnlock`; then `n` tranches vested; the last tranche pays the
exact remainder. After every transfer the vault re-reads its balance and reverts if it fell below `lockedTotal`.
`releaseMany` reverts as a whole on a lock whose token reverts on transfer (R2-C-1, accepted); single `release` still
pays.

**Size and evidence.** 5,460 bytes runtime. Invariants V-1…V-4 and VV (§6); mutation: the vault list 57 of 57 killed
with 1 equivalent.

**Full detail:** [`PORTAL9_VESTING_VAULT.md`](PORTAL9_VESTING_VAULT.md).

Sources: spec v2.30 §5 step 12, §6.13 (R-VV-1…R-VV-13), §7, §15 "Vesting vault"; `contracts-portal9/src/ArgusV6VestingVault.sol:56-75`;
`contracts-portal9/src/interfaces/IArgusV6Portal.sol:10-24`; runbook §1 row 10, §4; `docs/portal9/audit/mutation/vesting-vault/RESULTS.md`.

---

## 6. Invariants and their tests

All test paths are under `contracts-portal9/test/`. Each I-1…I-18 has one invariant on the all-real full-line fixture
(`fullline/ArgusV6FullLineInvariant.t.sol`, run alone by `make fullline-invariants`; the GitHub gate excludes the file
for time and a separate `invariants` job runs it). Clauses the full-line handler cannot reach stay covered by branch
unit tests (`INVARIANT_COVERAGE.md` §5).

| ID | Invariant (short; spec §9.1 has the full text) | Test | Other evidence named in the repository |
|---|---|---|---|
| I-1 | Trader pays exactly `ceil(legTax × gross)` (+ surcharge in the window), 4 swap shapes, both orderings, 6/8/18 decimals | `invariant_I_1_exactTaxEveryShape` | `INVARIANT_COVERAGE.md` §1 |
| I-2 | No swap reverts because of fee delivery | `invariant_I_2_noSwapRevertsFromFeeDelivery` | §1 |
| I-3 | Escrow solvency (ERC-20 + 6909 ≥ owed lanes + `rawLiability`) | `invariant_I_3_escrowsSolvent` | `p1b/ArgusV6EscrowInvariant.t.sol` (4 invariants) |
| I-4 | Creator-leg draws ≤ entitlement; leg failures isolated | `invariant_I_4_drawsWithinEntitlement` | §1 |
| I-5 | Router: withdrawn per leg ≤ distributed × share; legs isolated | `invariant_I_5_routerLegs` | §1 |
| I-6 | Only §7 powers change a creator stream | `invariant_I_6_streamsChangeOnlyByPowers` | `p2a/ArgusV6CreatorRegistryInvariant.t.sol`; IdentityClaims write surface: P3 tests |
| I-7 | Accrual never depends on the desk, IdentityClaims, router destinations or recipients | `invariant_I_7_accrualOnlyFromSwaps` | §1 |
| I-8 | Exclusions change only in the launch tx and via `markPool` | `invariant_I_8_exclusionsFrozen` | §1 |
| I-9 | CREATE2 targets fold in Portal and caller; salts not reusable; factories Portal-only | `invariant_I_9_factoriesPortalOnly` (refusal must be exactly `NotPortal`) | salt reuse: P1d tests |
| I-10 | Identity claims: signed recipient only, owed only, threshold signers, no replay, paused pays nothing | `invariant_I_10_identityClaims` | `p3/ArgusV6IdentityClaimsInvariant.t.sol` |
| I-11 | CTO rules, activity sources, refunds (the deposit; the fee unless rejected, AF-102), `expire` available | `invariant_I_11_cto` | `p2b/ArgusV6TakeoverDeskInvariant.t.sol` |
| I-12 | Lane executor bounds (bucket, bound, `MIN_FILL`, `minCrankRaw`, skips, `MAX_STEP`, one crank per K) | `invariant_I_12_laneExecutor` | `testFuzz_I_12_perGroupLevels`, `testFuzz_I_12_twoCranksPerBlock`; "quiet pools always crank": P4 tests |
| I-13 | The pause affects only `launch` | `invariant_I_13_pauseAffectsOnlyLaunch` (refusal must be exactly `LaunchesPaused`) | — |
| I-14 | Basket fully collateralised; exact mint/redeem; Zap empty after a tx | `invariant_I_14_basketCollateralisedZapEmpty` | `p2b/ArgusV6BasketInvariant.t.sol` |
| I-15 | Start mcap within one tick-spacing; bond latches only on a fresh read, never falsely | `invariant_I_15_bondNeverFalse` (**AF-41:** the harness now takes every launch's opening tick at the start of every handler call; R2's ci-profile failure was a harness artefact, its replay is `test_I15_zapBeforeSwapInBlock_AF41`; 512 × 500 passes) | start mcap, refresh lag, dead pools: P1c tests |
| I-16 | No oracle failure can revert a swap (coverage as in §4.2) | `invariant_I_16_oracleFailureNeverRevertsSwap` | `fullline/fork/BondLatchGasSweep.t.sol`, `fullline/fork/BondReadMultiHop.t.sol` |
| I-17 | Only the launch's own position adds liquidity | `invariant_I_17_onlyOwnPositionAddsLiquidity` | §1 |
| I-18 | No same-block attacker profit at any allowed tax | `invariant_I_18_noSameBlockProfit` | fork attack suite (P4) |
| V-1 | `lockedTotal[token] == Σ (amount − released)` | `vault/ArgusV6VestingVaultInvariant.t.sol::invariant_V1_V3_V4_locksAndTotalsAgree` | `invariant_R2_C_3_adversarialTokensKeepV1toV4` |
| V-2 | `lockedTotal[token] ≤ balance` (well-behaved tokens); re-checked after every transfer | `invariant_V2_lockedNeverExceedsBalance` | same |
| V-3 | `released ≤ vested(now) ≤ amount`; total released is exactly `amount` | `invariant_V1_V3_V4_locksAndTotalsAgree` | `vault/ArgusV6VestingVaultFuzz.t.sol` |
| V-4 | Beneficiary, token, amount and schedule never change; outbound transfers go to the beneficiary | `invariant_V1_V3_V4_locksAndTotalsAgree` | `vault/ArgusV6VestingVault.t.sol` |
| VV (R-VV-12) | With the real vault on the full line: locked dev supply is excluded from dividends, untaxed in and out, released only to its beneficiary | `invariant_VV_lockedDevSupplyExcludedFromDividends`, `invariant_VV_lockedDevSupplyUntaxedInAndOut`, `invariant_VV_lockedDevSupplyReleasedOnlyToBeneficiary` (full-line file) | `make fullline-invariants` fails unless all three ran and passed |

Requirement IDs for the vault (R-VV-1…R-VV-13) are in spec §6.13; `AUDIT_TEST_INDEX.md` §15 lists their tests.

**Stale text noted.** `AUDIT_TEST_INDEX.md` §3 still labels the full-line rows "every contract real but the lock vault",
and `INVARIANT_COVERAGE.md` §5 says "only the lock vault mocked". Since the vault build, the real vault is in the
full-line fixture (spec §9.1 VV; `AUDIT_CHANGELOG.md` row VV-3).

Sources: spec v2.30 §9.1; `docs/portal9/audit/INVARIANT_COVERAGE.md` §1, §5; `docs/portal9/audit/AUDIT_TEST_INDEX.md` §3, §15;
`contracts-portal9/test/fullline/ArgusV6FullLineInvariant.t.sol` (function names read at HEAD);
`contracts-portal9/test/vault/ArgusV6VestingVaultInvariant.t.sol`; `contracts-portal9/Makefile` (`fullline-invariants`);
`docs/portal9/V5.md` §5.

---

## 7. Accepted limits and known risks

### 7.1 Spec §15 accepted risks

Signed off by Argus (M) on the dates given in spec §15.

| Entry | What is accepted | Consequence |
|---|---|---|
| AR-2 | Snipe-listed EOAs may buy from launch block + 1 | They skip the surcharge in the 3-second window |
| ~~AR-3~~ | ~~The opening buy is uncapped below the bond~~ **Struck in v2.32 (J10, AF-100):** the opening buy is uncapped and may cross the bond | ~~Up to about 76% of supply can go to the opening buy~~ |
| AR-4 | The Safe is the final authority on CTOs | Trust in the Safe |
| AR-5 | Circle (or any issuer) may blocklist an address | A blocked recipient's own payout reverts; nobody else's does |
| Safe instant powers | Recovery, reassignment, migration, emergency sweep, router wallets and ratio, fee share | Notices are policy, not code |
| Unbounded identity risk | Claims are immediate and unlimited | A hacked social account drains that identity's balance; ~~under option A one compromised signing service can sign any claim until the Safe splits the keys~~ two compromised signing services (of three independent ones, AF-70) can sign any claim; no cancel window |
| Single price source for EURC and ARGUS (PRICE-1; AF-02, M 2026-10-15) | One TWAP pool each, no v4 cross-check | EURC's pool at 1.32× its liquidity floor; moving ARGUS's pool 5% costs about $3,289 at the floor; a manipulated TWAP sets start caps and bond levels on that quote; the keeper's deviation alert is the guard (AF-29) |
| Bond lag with the keeper's refresh off (AF-03, AF-73; M 2026-10-16) | The badge latches on the next read-capable swap (about 542,500 gas) unless the shared price is fresh | 11.4% of swaps can read; a 35 s median gap on an active pool, 266 s in the worst tenth; every Argus-site trade latches; the refresh can be turned on with no redeploy |
| Vault: double entry point, rebase and reflection yield (AF-62, AF-63) | Third-party tokens only; the Safe could sweep locked tokens through a second address, and yield is sweepable surplus | Only the Safe sweeps; documented in the vault doc §5.2 and the "Lock tokens" copy |
| Buyback pacing | The bucket caps buybacks at θ/2 per ~10 min | On hot launches buybacks trail fee income; a long-hold attacker can front-run buybacks for small, bucket-bounded profits |
| Crank-safety evidence | Fork tests reproduced the one-block result and ≈10-min floor for option C | (Reproduced on the real contracts in P4, spec §13 E1h) |
| 80% revenue to the hot dev wallet | `buybackWallet` is a hot EOA | Changeable by the Safe |
| No creator-initiated rotation without the Safe | A compromised creator key keeps claiming | Until the Safe recovers it or approves the leg's own request |
| Revenue | No hidden 1% | Platform revenue ~30% lower at the same volume and share |
| Directed launches | An identity that claimed then lost its account | Helped by `migrateIdentity` or the emergency sweep; `reassign` blocked once claimed |
| Live-USD bond | Bond depends on the quote's oracle; latch permanent; read only on swaps sent with ~542,500+ gas | The badge can be set by the quote's price rising; on launches traded mostly outside the site it can lag well beyond one interval; flag only |
| Bond-read reserve, 3+ hop routes (DR-C-94) | 204,000 sized for 1–2 hops | A 3+ hop route can revert when the registry burns its stipend; resent with more gas it succeeds; no funds lost |
| The Zap's swaps (RA-C-1, DR-C-95) | Every Zap sell is an accepted limit; Zap buys thin-margin | A Zap call with less gas than the site's 2,300,000 can revert; no funds lost |
| Uniswap v4 protocol fee (C9) | Enabled on Arc since block 24,430,314 (controller `0x2f2bd3F4…3782`), 125–1,000 pips per direction | Charged on top of the creator's tax if set on a Portal 9 pool; disclosed (`DISCLOSURES.md` D-1) and monitored by the keeper |
| No launch-price limit | No limit beyond R-QR-3's rules | A held, stale or thin-quote price is not checked on chain |
| Instant price-pool change (DEC-8) | The Safe can change price pools at once | A wrong source can mark every unbonded launch on that quote bonded, permanently |
| Creator of record keeps a launch CTO-proof | A free claim every 3 days blocks CTO | Remedy: the Safe moves the payee with `recoverLeg` on request |
| Contest griefing | A 10% holder can re-apply after each rejection | Costs the griefer one 10% deposit per round (returned) and, since v2.32 (AF-102), the 250 USDC fee per round (kept, to the router); the Safe rejects then approves in one batch |
| Dust sells in second 0 (v2.32, AF-104) | The tax rounds up and the surcharge rounds down | A sell of under 100 base units of the quote in the surcharge window can pay up to its whole gross |
| Snipe list keys on `tx.origin` | A listed bundler exempts everything it carries | Creator's choice |
| ARGUS taxes its own v3 pool transfers | A USDC/ARGUS basket's Zap sell delivers constituents, not USDC | — |
| FEES-7, FEES-4 | Accepted as Low / Info, skipped (2026-10-07) | No change |
| Gas and seed share one USDC balance | A launch spending the whole balance reverts | Site should warn under ~$0.10 left |
| The lane executor has no pause | A fault reaches every launch | Guarded by testing and audit only |
| `minCrankRaw` fixed in quote units | Its dollar value drifts | Sub-floor budgets on dead launches stay unspent |
| Blocklisted escrow | Issuer blocklists an escrow | That launch's cranks revert and its lanes stop; others unaffected |
| HOOK-11 clamp edge | `receipts()` can over-count by a whole-wei excess | Needs ~1e11 carry retirements; bounded |
| Arc's WETH depends on USDC's blocklist | A Circle-blocklisted address cannot move WETH | Same as a blocklisted escrow, router or payee |
| A stray at the Zap goes to the next caller | A token sent to the Zap outside a zap | Sender's loss |
| Basket constituent issuer risk | An issuer blocklisting a basket or the router | Freezes mint/redeem; or leaves basket fee tokens in the router |
| Refused launch on a migrated identity key | No Portal pre-check | Reverts at step 9 after ~10.3M gas; only the sender pays |
| Pump-and-hold delayed, not removed | Long holds | Small profit possible (fork: +296 USDC after 2 h at a 16% budget) |
| Vesting vault (in house) | A bug reaches every lock | In audit scope; unit, fuzz, invariant, mutation evidence |
| Fixed beneficiary | A beneficiary can never change | If unusable (lost keys, blocklisted), the tokens can never be released to anyone |
| Outside the vault's isolation guarantee | Negative-rebasing, extra-debit and blocklisting tokens | Isolation among locks of the same token can fail or a release can revert; the vault reverts rather than cross locks |
| Non-Portal-9 tokens' dividends become surplus | A token that does not exclude the vault | Its dividends to the vault are recoverable only by the Safe's `sweep` |
| Late schedule refusal | No Portal pre-check of the dev-lock schedule | A malformed schedule reverts the launch after the deploys; costs gas, never funds |
| Permissionless release | Anyone can trigger a vested release | The beneficiary receives at a time it did not choose |
| Block time (DEC-3) | Every window is a block count | Faster blocks shrink windows in real time (e.g. bucket refills faster) |
| V-A-03 | Uncapped inflow list | ~2,232 gas per distinct inflow holder per later accrual in the same transaction; an estimate can run out of gas |
| V-A-05 | Unmarked pools and non-markable lenders stay eligible holders | A borrower earns the lender's displaced share; protection depends on `markPool` |
| Deny-by-default (IA-F2) | Tokens received from an excluded address | Earn nothing on later accruals in that transaction; earn from the next |
| V-A-06 / IA3-008 | — | V-A-06 closed by deny-by-default; IA3-008 closed by the lane removal |
| V-A-08 | Fork-origin PR CI can show a green fork job with no tests | Never fork evidence |
| N6 | Locker bytecode has `DECREASE_LIQUIDITY(0)` + `TAKE_PAIR` | The zero decrease preserves principal |
| N7 | `address(0)` accepted on a snipe list | Inert |
| Fork-only mutant evidence | Zap mutants Z3–Z9, Z13, Z16 killed by fork tests only | Offline killers are a coverage gap |
| Fork gas variance | Basket suite vs isolated rerun differ by +4,420 gas | Use the isolated column for the gas gate |

### 7.2 Accepted audit findings

From `AUDIT_CHANGELOG.md`'s master table (status "Accepted"), plus the keeper's accepted round 2 Info findings.

| ID | Severity | What | Status | Consequence |
|---|---|---|---|---|
| GOV-02 (Portal 8) | High | One hot key attests identities | Accepted (§15, unbounded identity risk); V6 uses a 2-of-3 set, ~~option A at deploy~~ **independent at deploy (AF-70)** | See §7.1 |
| HOOK-03 (Portal 8) | Medium | Blocklisted escrow / treasury | Payout side accepted (AR-5); trading brick fixed | A blocked recipient's payout reverts |
| PORTAL-13 (Portal 8) | Medium | Opening buy uncapped | Accepted (AR-3) | §7.1 |
| CREATOR-01 (Portal 8) | Medium | Takeover not as designed | Redesigned; Safe authority accepted in part (AR-4) | §7.1 |
| HOOK-04 (Portal 8) | Low | Snipe-listed origin buys surcharge-free | Accepted (AR-2) | §7.1 |
| HOOK-11 (Portal 8) | Info | Underflow and lifetime cap | Fixed; clamp edge accepted | §7.1 |
| J-R2-SC | Medium | Forge required `safeCreationTx` but did not verify it | Accepted (Argus (M), 2026-10-07; superseded since Tooling D1 I6: the forge gate now verifies the creation) | Covered by the tool-first rule |
| R2-T-6 | Low | DEPLOY-15 approval is an unauthenticated hash file | Binding fixed; the approval stays procedural (Argus (M), 2026-10-13, DR-D-34) | Someone with write access to the operator's checkout who edits both the config and the approval passes every gate; the clean clone and Argus (M)'s commit are the control |
| R2-T-10 (part) | Info | Tooling notes | Partly fixed; the rest accepted (DR-D-37) | e.g. `safe_creation` treats a missing receipt field as OK; the `$TMPDIR` RPC cache is trusted on read; no code-hash pin on the CREATE2 factory |
| R2-C-1 | Low | `releaseMany` is all-or-nothing against planted locks | Accepted (DR-C-91; spec R-VV-6 note) | A stranger can make `releaseMany(locksOf(b))` revert; `release(id)` still pays; no wei at risk |
| R2-C-4 | Info | Locks naming a creator can be forged; per-beneficiary index spammable | Accepted (DR-C-92) | The dev lock is identified only by the launch transaction's `Locked` with depositor = Portal |
| R2-C-5 | Info | `correctDexFactoryKind`'s premise holds for single-shape factories only | Accepted (DR-C-93) | No new power (the Safe can already add any factory) |
| RA-C-1 | Medium | The Zap's sell tail after the bond read exceeds 204,000 | Accepted, §15 entry (DR-C-95, option D); **AF-60 (2026-10-16): §15 and I-16 now state the real condition, a gas band, even with a working registry (DR-C-97)** | §4.2 |
| AF-61 | Low | `wire` does not check the vault slot against the PoolManager, PositionManager, FeeRouter or Portal | Accepted on chain; stage B and the pre-wire check refuse it (DR-C-98) | A wrong config is refused before `wire` |
| AF-62, AF-63 | Low | Vault: double-entry-point tokens; rebase / reflection yield | Accepted, documented (DR-C-99, DR-C-100) | §7.1 |
| RA-T-1 | Low | A loopback proxy passes the rehearsal guard's block-hash tie | Accepted (DR-D-38) | The tie proves the same chain only; the attacker must already be on the deploy machine |
| RA-T-7 | Info | `_otherLocksOf` walks every lock of the Safe | Accepted (DR-D-41) | Spam locks make `CanaryPortal9Status` slower, never wrong |
| RA-T-8 | Info | Event-scan cross-check coverage can shrink under rate limits | Accepted (DR-D-41) | Read `crossChecked` / `chunks` in each scan report |
| R2-K-10, R2-K-11, R2-K-12 (keeper) | Info | Rehearsal guard loopback-only; secrets check; simulation up to 1 s ahead on Arc | Accepted (Argus (M), 2026-10-13) | Keep rehearsal databases private; time-based logic can prove up to 1 s early and skip on chain |

Also recorded as not fixed in code, with §15 lines: V-A-05, V-A-08, N7 (and N4, a measurement). One open item in the
change log: the treasury add-on check (part of Tooling D1 DEPLOY-5..8) is **Open**, pending Potato's input.

Sources: spec v2.30 §15; `docs/portal9/audit/AUDIT_CHANGELOG.md` master table (Counts; the IA-V section, the 2026-10-06 rulings-and-review section, round 2,
re-audit and Portal 8 sections); `docs/portal9/DECISIONS_REGISTER.md` DR-C-91…95, DR-D-34, DR-D-37, DR-D-38, DR-D-41;
keeper `f2c99fbc` `docs/portal9/audit/round2/KEEPER_SITE_FINDINGS.md` Summary.

---

## 8. The deploy procedure, in outline

This is a list only. The runbook is the procedure; its command text is `PORTAL9_DEPLOY_SCRIPTS_REPORT.md` §5.3.

**Runbook sections** (`docs/portal9/deploy/DEPLOY_RUNBOOK.md`): the tool-first rule (top and §3); §0 what exists; §1
inputs Potato must supply; §2 preflight; §3 deploy order, Safe transactions and expected nonces (§3.0 broadcasting from
a key; §3.1 signing any Safe batch); §4 predicted addresses; §5 verification by hand (Etherscan); §6 canary and the final
unpause (§6.1 trader sell-back; §6.2 post-deploy live acceptance; §6.3 a canary batch that reverts); §7 Portal 1–8
treasury forwarding (A4); §8 abort and rollback points; §9 dry-run evidence.

**Steps** (runbook §3 table): 1 fresh clone at `$AUDIT`, Safe created, inputs filled, config re-measured and approved; 2
optional rehearsal; 3 `predict`, `bundle`, `etherscan --verify`; 4 `safe-creation`, then stage A (17 transactions); 5
`prewire`, then stage B (9 transactions, ends with `portal.wire`); 6 Safe bundle 1 (configure, 31 calls, `pause()` first,
`setPriceReadGasCap` ≥ 150,000); 7–8 fund and Safe bundle 2 (baskets, 6 calls); 9 `IdentityClaims.setSignerSet`; 10
`check --safe-nonce 3` and the event scan `--stage configured` on two RPCs; 11 Etherscan verification by hand; 12.1–12.13
the canaries, trader buys, convergence, keeper crank, claims, CTO and recovery dry-runs, per-launch verification, final
check and scan, **`LineControl.unpause()`**, sell-back, live acceptance.

**Tools:**

| Tool | Role |
|---|---|
| `tools/portal9-deploy` | `launchmath`, `predict`, `bundle`, `check`, `prewire`, `safe-creation`, `etherscan`, `etherscan-launch`; never broadcasts or signs |
| `tools/portal9-broadcast` | The only way a key broadcasts (`stage-a`, `stage-b`, `canary-trade`, `canary-claim`; **AF-10: `canary-crank` refused, 12.7 is the keeper's driver**; **AF-18: `canary-trade-usdc`, the three USDC-moving canary buys with cast, 8 rounds, the fill less 1%**); hardware wallet or keystore only; refuses an unapproved config, a stand-in role (AF-93) and a URL as `--rpc-url` (AF-13: `--rpc-url arc`) |
| `tools/deploy-config/remeasure.py` (AF-11, AF-91) | `freshness`, `diff`, `approve` (banded), `check`: the freshness extension (runbook §3.2) |
| `tools/deploy-config/verify_batch.py` | `anchors` and `verify`: decodes and binds every call and argument of a Safe batch, checks owners, threshold and the SafeTx hash against an out-of-band anchor sheet |
| `tools/deploy-config/preflight.py`, `measure.py`, `safe_creation.py` | Input preflight, config re-measure, Safe creation check |
| `tools/portal9-eventscan` | Read-only log replay, `--stage configured` and `--stage final`, run twice on two RPCs |
| `tools/portal9-rehearsal` | The whole path on a loopback anvil fork with stand-in accounts |

**The canaries:** ~~nine Safe launches (USDC, EURC, cirBTC, XAUM, WETH, ARGUS, GBPA, bUSDC-EURC, bUSDC-ARGUS) at Safe
nonces 3–11, a fund batch (nonce 12), a claims batch (nonce 13), then the unpause (nonce 14 → `nonce()` 15)~~ **eight
Safe launches since run A12 (USDC, EURC, cirBTC, XAUM, ARGUS, GBPA, bUSDC-EURC, bUSDC-ARGUS; no WETH canary) at Safe
nonces 3–10, a fund batch (nonce 11), a claims batch (nonce 12), then the unpause (nonce 13 → `nonce()` 14)** ~~;~~
**Run A17 (2026-10-27): seven Safe launches (USDC, EURC, cirBTC, XAUM, ARGUS, bUSDC-EURC, bUSDC-ARGUS; no WETH or GBPA
canary) at Safe nonces 3–9, a fund batch (nonce 10), a claims batch (nonce 11), then the unpause (nonce 12 → `nonce()`
13); every count and nonce from the canary manifest `tools/portal9-deploy bundle` writes (a skipped or dropped canary
shifts them, runbook §6.3)**. The EURC
canary carries a partial dev lock (half of a $50 opening buy locked for the Safe in 7 daily tranches); the Safe keeps
those tokens (Argus (M), 2026-10-12, DR-OPS-34).

**The event scans:** `--stage configured` after step 10 and `--stage final` at 12.11, each twice on two independent
allowed RPCs with the same `--to-block` (since dRPC's retirement, AF-107: the paid node and `rpc.mainnet.arc.io`); both
must be `CLEAN` with equal log totals; the final scan expects exactly one
Portal-deposited `Locked`.

**Inputs the deploy config still needs** (`docs/portal9/deploy/portal9-deploy-config.json`, null or empty today):
- `addresses.safe`, `addresses.safeCreationTx`, `addresses.safeOwners`, `addresses.safeThreshold`
- `addresses.pauser`, `addresses.deployer`, `addresses.buybackWallet`, `addresses.teamWallet`
- `addresses.canaryTrader`, `addresses.keeper`, `addresses.identityColdSigner`, `addresses.treasuryAddOn`
- `addresses.hotKeys` (empty list; empty is allowed)
- `line.identitySigners.signers` (empty; three addresses, ascending)
- a re-measured config (`measuredAtBlock` is still 23,926,200; must be within 170,000 blocks of the head), approved by
  Argus (M), with its sha256 in `portal9-deploy-config.approval.json` (`sha256`, `approvedBy`, `approvedAt` are null)

The config's `.spec` and `.status` fields are informational and still read v2.18 (`.spec`
`ARGUS_PORTAL9_PRD_FINAL_v2.18_2026-10-03.md`, `.status` "APPROVED (v2.18 §0.10) …"; `portal9-deploy-config.anvil.json`'s
`.spec` is the same); they are left as they are, since the config's sha256 is part of the deploy gate.

**Runbook §1 rows not in the config:** row 8 (a paid `ARC_RPC_URL` and a second RPC, `ARC_RPC_URL_2`: the paid node and `rpc.mainnet.arc.io`, one each, since dRPC's retirement, AF-107), row 16
(the audited commit `$AUDIT`, after the external audit), row 17 (funding), row 18 (confirm the Portal 1–7 treasury EOA and
the Portal 8 treasury Safe, and who holds their keys). Row 10 (the old lock vault) is removed. Potato's questions about
these inputs are in [`OPEN_QUESTIONS_FOR_POTATO.md`](OPEN_QUESTIONS_FOR_POTATO.md).

Runbook §0, §3, §4 and §9 all say stage A is 17 CREATE2 deploys (§0 read 16 until session (aj-2), 2026-10-14).

Sources: `docs/portal9/deploy/DEPLOY_RUNBOOK.md` top, §0–§4, §6, §9; `docs/portal9/deploy/portal9-deploy-config.json`
and `portal9-deploy-config.approval.json` (null fields read with `jq`); `docs/portal9/DECISIONS_REGISTER.md` DR-OPS-34;
`docs/portal9/POTATO_HANDOFF.md` (0.3).

---

## 9. The keeper and the site spec

### 9.1 The keeper (`f2c99fbc`, PR #152)

**What it does for Portal 9** (spec §8.4, keeper `HANDOFF.md`): quote-agnostic lane cranks (`crank(token)`) at about a $1
cadence, preflighted with `eth_simulateV1` and sent only when they would execute, each with an explicit gas limit;
dividend pushes; `pushTreasury`, then router `redeem`, `distribute`, `withdraw`; creator-leg claims (in the rehearsal the
keeper's `claimCreatorLeg` paid before the Safe's claims batch); an optional `refreshBondPrice` duty (OFF by default:
`params.bondRefresh.enabled`); monitoring. At launch it runs Portal 9 only. It has no vault release job. It uses ABIs
vendored from the contracts at `e8faa2af` (12 ABIs, 486 pins).

**Alerts that matter** (keeper `HANDOFF.md` §6 and "Re-audit fixes"):

| Alert | Severity | Meaning |
|---|---|---|
| `module-gated:<chain>:<wallet>:<nonce>` | warn, then **critical** after the lane's stale window (2 min at defaults) | A pending nonce waits because its module's gate is closed for a reason other than an explicit `"<module>": false` in `send.json`; the lane takes no new work meanwhile (RA-K-1, DR-K-14). **It also goes critical when all sending is stopped** (`"send": false` or `KEEPER_SEND=0`), one alert per pending nonce: **accepted as built by Argus (M), 2026-10-14 (DR-K-15)** |
| `rpc:simulate-fallback` | critical | Degraded mode: no endpoint serves `eth_simulateV1`, sends gated on `eth_call` (DR-K-13) |
| `v4-protocol-fee:<poolId>`, `v4-protocol-fee-controller` | critical | The protocol fee or its controller changed for a Portal 9 / Portal 8 pool (C9, D-1) |
| `c9:not-watching`, `c9:p8-unwatched` | critical | The C9 watch is off, or has no valid Portal 8 source (RA-K-2, RA-K-5) |
| `second-sender`, `lease-lost`, `nonce-gap`, `unsettled`, `stuck` | critical | Sending-lane integrity |
| `p9:r-cr-7:<token>` | critical | A keeper wallet is a launch's creator or payee |
| `p9:insolvent:<token>`, `p9:buy-backlog:<token>` | warn | Escrow below owed; burn-lane backlog |

Keeper tests at `f2c99fbc`: 655 / 654 pass / 0 fail / 1 skipped (`keeper/docs/FOLLOWUP_2026-10-12.md`, "Re-audit
fixes"). Operator checklist, inputs and procedures: keeper `f2c99fbc` **`keeper/HANDOFF.md`**.

### 9.2 The site spec (`7c226ee8`, on PR #153's `d5ea6a6d`)

The `ark-web` UI (PR #144) is frozen; Potato ports the portable logic into `arguspad` from
**`docs/portal9/site/SITE_SPEC_FOR_POTATO.md`** (Argus (M), 2026-10-12, G5, DR-S-31). It is a spec, not code, ABIs or an
address list. What the site team builds from it:
- §1: the contract changes since PR #144: the four-share allocation; the dev lock (`LaunchParams.devLock`); the vesting
  vault; new selectors and errors; identity launches not takeover-eligible; **§1.7 the gas rules** (headroom 804,000 as a
  named value derived from the two contract constants; UR routes ≤ 2 hops; every Zap call ≥ 2,300,000,
  `PORTAL9_ZAP_MIN_GAS`).
- §2: the dev-lock UI Argus (M) ruled (E19): the launch-form dev lock, the "Dev supply locked" badge (keyed on the launch
  transaction's `Locked` with depositor = Portal), the beneficiary's locks with Release, "Lock tokens" for any token.
- §3: the logic to carry over from PR #144 (launch authorization, the getLogs split, claim-monitor rules, signer-log
  reconciliation).
- §4: the Uniswap v4 protocol-fee disclosure (D-1), published only while the keeper's `/status` `c9` shows it is watching.
- §5: ABIs and addresses (from the predicted-address manifest); §6: checklist and open items; §7: where PR #144
  contradicts the current spec.
- Appendices: `APPENDIX_A_ERRORS.md` (every new error with selector and draft message), `APPENDIX_B_PR144_LOGIC.md`.

Site questions for Potato are in [`OPEN_QUESTIONS_FOR_POTATO.md`](OPEN_QUESTIONS_FOR_POTATO.md).

Sources: spec v2.30 §8.4, §8.4b, §11; keeper `f2c99fbc` `keeper/HANDOFF.md` (Day-one D1, Keeper follow-up, Re-audit
fixes, §6 Alert catalogue), `keeper/docs/FOLLOWUP_2026-10-12.md`; `docs/portal9/DECISIONS_REGISTER.md` DR-K-13…16, DR-S-31…33;
runbook §9 "(final)"; site spec `7c226ee8` `docs/portal9/site/SITE_SPEC_FOR_POTATO.md` header, §0, §1.7, contents.

---

## 10. Audit history and evidence

### 10.1 Rounds and dispositions

| Round | Scope and date | Findings file(s) | Findings and disposition (counted from the files) |
|---|---|---|---|
| Portal 8 external audit, mapped to V6 | Portal 8 audit of 2026-09-27; regression map R15a–R16b | `docs/portal9/audit/AUDIT_REGRESSION_MAP.md`; change log "Portal 8 external audit" | **55** rows: High 2, Medium 9, Low 31, Info 13. Computed from the table: Fixed or redesigned 36; fixed with a part accepted 3 (CREATOR-01, HOOK-03, HOOK-11); accepted whole 3 (GOV-02, PORTAL-13, HOOK-04); off-chain 6; not applicable 6; fixed-pending-verify 1 (GOV-04, with IA3-005) |
| Round 1: internal audit IA-0…IA-3 | `portal9/ia-base` `4f507edc`, 2026-10-04; scope `IA_SCOPE.md` | `IA0_REPORT.md`, `IA1_FINDINGS.md`, `IA2_FINDINGS.md`, `IA3_FINDINGS.md` | **21** findings in 20 rows (IA1-001 = IA3-001): Critical 1, High 2, Medium 3, Low 2, Info 12 (counted from the table). **19 Fixed** (verified by IA-V-C2), **1 Fixed-pending-verify** (IA3-008, closed by the lane removal), 0 Open |
| Round 1 verification and fixes: IA-V, IA-F | 2026-10-05 | `IA_V_C2_REPORT.md`; change log "IA-V verification" | **19** rows: High 1, Medium 2, Low 1, Info 15; 15 Fixed, 4 not fixed in code (V-A-05, V-A-08, N7 with §15 lines; N4 a measurement) |
| Pre-handoff tooling reviews | 2026-10-06 | `PRE_HANDOFF_DELTA_2026-10-06.md`; change log sections "Pre-handoff review…", "Pre-handoff Lows…" and the rulings-and-review section, all dated 2026-10-06 | Pre-handoff: **8 Medium, all Fixed**, no High. The later two review sections: 15 rows (computed), all Fixed or Done except J-R2-SC (accepted) |
| Round 2: contracts and tooling | `0105ca95`…`59143672` (PR #151), 2026-10-13 | `docs/portal9/audit/round2/CONTRACTS_TOOLING_FINDINGS.md` | **15**: Critical 0, High 0, Medium 2, Low 10, Info 3. Fixed 10 (incl. R2-C-2 by the 204,000 reserve); accepted 3 (R2-C-1, R2-C-4, R2-C-5); partly fixed, partly accepted 2 (R2-T-6, R2-T-10) |
| Round 2: keeper and site spec | keeper PR #152, site spec PR #153, 2026-10-13 | keeper `f2c99fbc` `docs/portal9/audit/round2/KEEPER_SITE_FINDINGS.md` | **27**: Medium 8 (keeper 3, site 5), Low 11, Info 8. Fixed 24; accepted 3 (R2-K-10, -11, -12) |
| Re-audit: contracts and tooling | head `e8faa2af`, 2026-10-13 | `docs/portal9/audit/round2/REAUDIT_CONTRACTS_TOOLING.md`; `RA-C-1_first_party_tail_measurement.md` | **12** (RA-C-1, RA-T-1…11): Medium 1. **7 fixed-pending-verify, 4 accepted (RA-C-1, RA-T-1, RA-T-7, RA-T-8), 1 closed by measurement (RA-T-4)** |
| Re-audit: keeper and site spec | keeper `86d03f21`, site spec `6382deda`, 2026-10-13 | keeper `f2c99fbc` `docs/portal9/audit/round2/REAUDIT_KEEPER_SITE.md` | **10**: Medium 1 (RA-K-1), Low 5, Info 4. **All 10 fixed** (DR-K-14, DR-K-16, DR-S-32) |

Owner-ruled change sets are also in the master table as "Fixed-pending-verify": F1 (Low, closed by Delta D1 I5), Delta
D1 (7 rulings), Tooling D1 (12 items; the treasury add-on check Open), the lane removal (1), the vesting vault V0–V5 (7
rows), the 10-08 implementation review's test and CI backlog (10 rows). "Fixed-pending-verify" means no independent
verification run has reviewed the fix yet.

**The external audit has not happened.** Spec §9.3: no mainnet deploy until an independent audit reports zero open
Critical or High; every Medium fixed or accepted in writing by Argus (M). Potato commissions it (Argus (M), 2026-10-07,
Q-27-4); its scope includes the vesting vault and the dev lock (spec §12 P6). Draft package: `AUDIT_PACKAGE_DRAFT.md`.

### 10.2 Tests

**AF-81 (2026-10-16), the P9 audit final run A** (`portal9/audit-final-1`, on a 16 GB machine: no full cold build;
targeted builds from a warm cache): `make test` **69 suites, 663 passed, 0 failed** (R2: 68 / 660 at the tag; new: the F1
band suite and three tests); `forge build -D warnings` passes after the three `view` fixes and 67 forge-lint annotations
(AF-40); I-15 alone at 512 × 500: pass, 256,000 calls; `make pytests` deploy-config 277, eventscan 61, replay 6,
check-reqs 18; `check-reqs --strict` PASS (119 / 119, and 28 / 28 amended requirements dated, AF-44); `make
audit-index` 762 rows (§22–§23 new), 0 misses. Fork suites not run (no `ARC_RPC_URL` on that machine). Session log (al).

From the last recorded full run (session log entry dated 2026-10-13, "Re-audit…", local, one command at a time):
- **Forge: 856 passed, 0 failed.** Groups: p1a 84 + 15, p1b 50 + 8, p1c 36 + 8, p1d 60 + 9, p2a 42, p2b 83 + 8, p3 38 + 2,
  p4a 33 + 8, p4b 0 + 40 + 8, p4c 9, p8diff 7 + 11, fullline 30 + 4 + 16 + 5, integration 25 + 3, vault 44, `test/ia` 45,
  `test/deploy` 57, heavy `IA3DeployChecks` 59 and `ArgusV6DeployScripts` 9.
- **Tooling (`make pytests`):** deploy-config 256, eventscan 61, replay 6, check-reqs 13 (336 in all, computed).
- **Checks:** `tools/check-reqs --strict` PASS; `make audit-index` **730 rows**, 0 misses; `make session-log` ok; all 78
  `src/` artifacts byte-identical between fresh builds of `e8faa2af` and HEAD.
- **Keeper:** 655 tests, 654 pass, 0 fail, 1 skipped (§9.1).
- No later full forge run is recorded. One later partial run: the vault suites with `--gas-report` at `4b44a5da`,
  44 passed, 0 failed (session log (aj-2); `PORTAL9_VESTING_VAULT.md` §8.2). The hand-off commits after the full run
  change no `src/`, `script/`, `tools/` or test file (`git diff 6981aef7 e1fac943` over them is empty;
  session log (aj), (aj-2)).

### 10.3 Mutation

| Run | Where | Result |
|---|---|---|
| Full run, 14 lists, 2026-10-06 | `docs/portal9/audit/mutation/SUMMARY.md` | 245 generated, 236 killed, 9 equivalent, 0 survived (sums computed from its table) |
| Vault, dev lock, executor (lane removal), 2026-10-12 | `mutation/vesting-vault/RESULTS.md` | vault 57 / 57 killed + 1 equivalent; dev lock 17 / 17 at this first run (P23r included; the list is 16 since V5, `docs/portal9/V5.md`); executor 2 / 2 |
| Executor and deploy gates, 2026-10-13 | `mutation/vesting-vault/RESULTS_EXECUTOR_DEPLOYGATES.md` | executor 31 / 31; deploygates 62 killed + 1 equivalent; three small deploygates lists 4 / 4 |
| The 204,000 reserve and affected lists, 2026-10-13 | `mutation/vesting-vault/RESULTS_BOND_RESERVE.md` | bondreserve 2 / 2 (BR1 = 187,000, BR2 = 203,000); hook, quoteregistry, token, feemath, basket, zap, devlock, portal re-run: no survivor |
| Re-audit tooling fixes, 2026-10-13 | `mutation/vesting-vault/RESULTS_REAUDIT.md` | forge 49 / 49 killed; Python (`pymutate`) final 216 killed, 2 equivalent, 0 survivors |
| List integrity | session log, 2026-10-13 "Re-audit…" Checks | `make mutate-check`: 40 lists, 448 mutants; `pymutate --check`: 8 lists, 218 |

How mutation works: `docs/portal9/audit/MUTATION_COVERAGE.md` (`tools/mutate/`). **Dev-lock list count:** the list holds 16
(`tools/mutate/mutants/devlock.json`), as the change log (row VV-4) and the later `RESULTS_BOND_RESERVE.md` run show
(16 / 16); spec v2.30 §15 says 16 of 16 (fixed in session log (aj-2)). `RESULTS.md` keeps 17 as its first run (P23r
included, moved to `portal.json` in V5), with a dated note (2026-10-14, (aj-2)) above its unchanged table.

### 10.4 The last rehearsal (runbook §9 "(final)", 2026-10-14)

A fresh anvil 1.7.1 fork of Arc at block 23,926,200, contracts at `da133857` (`src/` = `e8faa2af`), the keeper's own
driver from `f2c99fbc` at step 12.7, 05:15–05:26 UTC; no step resumed, no fix needed.

| Step | Result |
|---|---|
| Predictions and bundles 1–2 | Byte-identical to the committed ones (predicted file sha256 prefix `f8e1943c6c64`) |
| Stage A / pre-wire / stage B | 17 transactions, 38,214,365 gas / 36 checks, 0 mismatches / 9 transactions, 5,382,528 gas |
| Safe batches | `verify_batch` PASSED on all 13 bundles on the node before each execution, every argument re-derived or bounded |
| Checker and configured scan | 264 / 0 and 26 / 0; 53 logs, CLEAN |
| Canaries | 9 Safe launches, 11.21–11.75M gas each; the EURC dev lock id 1 (9,418,116,356,338,815,469,488,573 raw, first unlock 1791054548) |
| Trader buys | 8 rounds × 33 transactions, all status 1 (3.27–4.44M gas a round) |
| Convergence | 9 / 9 after 50 blocks |
| Keeper at 12.7 | 9 / 9 launches, 30 passes, 0 refusals, 80 sends all proved, 17,571,947 gas |
| Claims, dry-runs | Nothing left to claim (the keeper paid first); 9 / 9 dry-runs |
| Final check and scan | 264 / 0 and 26 / 0; 194 logs, 3 `Locked` (the dev lock plus two planted rehearsal-only locks, classed third-party), CLEAN, `crossChecked` 1 |
| Unpause | `launchesPaused` false, Safe `nonce()` 15 |
| Totals | 313 logged sends + the keeper's 80, all status 1; 15 Safe executions |

Raw log: the last section of `docs/portal9/deploy/portal9-rehearsal-log.anvil.txt` (headed "Hand-off final", from line
5519; summary at line 6236).

Sources: `docs/portal9/audit/AUDIT_CHANGELOG.md` (Counts, master table, the 2026-10-14 entry); `docs/portal9/audit/round2/CONTRACTS_TOOLING_FINDINGS.md`
Summary; `docs/portal9/audit/round2/REAUDIT_CONTRACTS_TOOLING.md`; keeper `f2c99fbc` `docs/portal9/audit/round2/KEEPER_SITE_FINDINGS.md`
and `REAUDIT_KEEPER_SITE.md` Summaries; `docs/portal9/audit/REVIEW_GUIDE.md` §4; spec v2.30 §9.3, §12, §14;
`docs/portal9/POTATO_HANDOFF.md` (0.5) row 5, (c); `docs/portal9/SESSION_LOG.md` entry dated 2026-10-13 "Re-audit…"
(Final run, Checks, Part 4); `docs/portal9/audit/mutation/**`; `docs/portal9/audit/MUTATION_COVERAGE.md`;
`docs/portal9/deploy/DEPLOY_RUNBOOK.md` §9 "(final)"; `docs/portal9/deploy/portal9-rehearsal-log.anvil.txt` lines 5519–6247.
