# Argus Portal 9: hand-off for Potato (start here)

- **Date:** 2026-10-07; **updated 2026-10-12 (section (0), spec v2.30)**. **Repository:** `iRedFox/ArgusPad`. **Written on:** `codex/argus-portal9-integration` (PR #143).
- **What this is.** The single entry point across the three draft PRs. Every line points at the file or commit that
  holds the fact. Where this file and a cited file differ, the cited file wins; report it. One owner instruction is
  recorded here first: the CTO monitor ships in a follow-up PR (M, 2026-10-07; (c)). M's 2026-10-07 answers to the
  spec's open questions (Q-27-1…5) and five hand-off rulings are in (c) and spec v2.27 §0.19, "M's answers". The
  current spec ~~is **v2.28**~~ was **v2.28** on 2026-10-07; **since 2026-10-12 it is v2.30** (section (0)) (`docs/portal9/ARGUS_PORTAL9_PRD_FINAL_v2.28_2026-10-07.md`): v2.27 plus §0.20, the basket
  cap measurement (session (o)).
- **Decisions register: [`docs/portal9/DECISIONS_REGISTER.md`](DECISIONS_REGISTER.md).** Every decision taken during
  the build that changes, adds to, or fills a gap in the spec, across all three PRs: who decided it, where it is
  recorded, the risk accepted, where it lives, and **how to change it** (a Safe call, a config value, or code plus
  re-audit). **Start with its "Top 10 for Potato to review"**, then the index; anything you disagree with can be
  changed there.
- **Added to the review list in session (o)** (spec v2.28 §0.20; report
  `docs/portal9/reports/BASKET_CAP_MEASUREMENT_2026-10-07.md`):
  1. **F1, a decision for you (Q-28-1; register DR-C-53, Top 10 #4).** At `priceReadGasCap` = 120,000 a griefed pool
     read can leave too little gas for the bond-price write, so `bondPriceUsd` reverts and loses that call's progress.
     Not reached by hook-driven refreshes at today's cap; I-16 holds; none at 150,000 or 500,000. Decide: fix before
     deploy (a QuoteRegistry change, a re-audit delta), or deploy as audited under M's interim rule that the Safe keeps
     the cap ≥ 150,000 (runbook §3, "Price-read gas cap").
  2. **F2, a classification to review (register DR-C-52).** M: a launch on a griefed price route counts as a worst case
     (≤ 15M), a launch on live routes as typical (≤ 12.5M). At 3 constituents: griefed typical shape 12,924,710, griefed
     worst 14,071,594, live typical 12,265,628.
  3. **The basket cap stays 3; the path to 4 is documented in spec v2.28 §0.20** (register DR-C-51).
- **Nothing here is approved for production.** All three PRs are drafts. Nothing has been deployed, signed or
  broadcast by these branches. Owner decisions are written as "M".

## Start here (2026-10-14): the four hand-off documents

> **Round 8 (2026-11-06): read first.** The internal review of the 2026-11-04 hand-off pack found no defect in the
> Portal 9 line, and five contract-level weaknesses in the add-on and `ArgusMigration` (C1…C5) plus tooling and text
> items (T1…T19): [`audit/round8/ROUND8_FINDINGS.md`](audit/round8/ROUND8_FINDINGS.md), recorded in
> `audit/P9_AUDIT_FINAL_CHANGES.md` §4.27. **There is no external audit** (the owner's ruling of 2026-11-05): the
> internal review rounds are the audit, AF-48 is CLOSED, and `$AUDIT` is ~~`cd2da081a2493f3f76e290d8a9a8801221f89572`~~
> ~~(`portal9-audit-2026-11-03`)~~ **`903aa7d9d0740c8417dc77215c70939646ebb711` (`portal9-audit-2026-11-08`, signed off 2026-11-09 by the round 9 re-test,
> `audit/round9/RETEST.md`)**. Read "after the external audit" below as "after the next review round". AF-350 is
> answered (§4.27), so "after the external auditor's view" below is met; M3 for an Argus token is M's per-token opt-in
> (AF-390). The fixes sit on `fix/r8-addon`, `fix/r8-keeper`, `fix/r8-tools` and `fix/r8-docs`, each with
> `audit/round8/FIXES_<AREA>.md`; any code change among them gets a re-test round before mainnet use. **Done: merged into `arc-chain`, re-tested in
> round 9 and tagged (above).** Create the Safe
> as v1.4.1 (T2; the Python tools refuse a v1.5.0 Safe, and **since 2026-11-08 the forge gate does too**,
> `audit/round8/FIXES_LEFTOVERS.md`). The site spec's W1, W2, W2a and W3 now carry round 8's wording (AF-397, still draft).

> **Round 9 (2026-11-09): start here.** `$AUDIT` = `903aa7d9d0740c8417dc77215c70939646ebb711`, tag **`portal9-audit-2026-11-08`** (pushed): `arc-chain` with Migrate and
> round 8's fixes merged, re-tested (`audit/round9/RETEST.md`; `export AUDIT=$(git rev-parse portal9-audit-2026-11-08^{})`).
> Contracts, tools and keeper are all at that commit; the keeper's F7 fix (`audit/round9/FIX_F7.md`) follows it on
> `arc-chain` (keeper paths are outside `AUDITED_PATHS`). The Run A23 note below is superseded.

> **Run A23 (2026-11-03, session (am-19)): ~~start here; the heads to use now~~ superseded by round 9 above.** Contracts: `portal9/audit-final-1`, the commit tagged
> **`portal9-audit-2026-11-03`** (`cd2da081`, the last commit that changes an audited path; annotated, local, not pushed; it supersedes
> `-10-30`, not moved); **it is `$AUDIT`** (`export AUDIT=$(git rev-parse portal9-audit-2026-11-03^{})`). The runbook's §6.8 and §9 (A23),
> and the records, are docs after the tag: read them at the branch's head. **Keeper:** `portal9/audit-final-1-keeper` **`ca2af9d2`**
> (run B18 and its two follow-ups, `keeper/HANDOFF.md` "Run B18"). **Site spec:** `portal9/audit-final-1-site` **`5f82d00a`** (run C9,
> §2.6, §6.2 O20…O27, §6.10). `contracts-portal9/src` is identical to `3fe7f7b7`'s, and deploy day is unchanged.
> **New: the v4 quote add-on,** enabled by the Safe only **after 12.11b**, never on deploy day. M3 is a keeper-fed recorded v4 price inside a Safe-set band;
> M1 is a Safe-set USD price with an expiry. Argus tokens use M1 at launch, M3 only opt-in per token ~~after the external auditor's view
> (AF-350)~~ **(2026-11-08: AF-350 is answered by round 8, `audit/round8/ROUND8_FINDINGS.md`; there is no external audit, and M3 for
> an Argus token is M's per-token opt-in, AF-390)**; Portal 7/8 tokens are M1-only. **Read:** [`addon/ADDON_CONTRACTS.md`](addon/ADDON_CONTRACTS.md) (the contracts and decisions),
> [`addon/V4_QUOTE_READER_DESIGN.md`](addon/V4_QUOTE_READER_DESIGN.md) (why), register DR-C-115, runbook §6.8 (how) and §9 (A23) (what was
> rehearsed and what could not be). **The add-on's review status:** ~~the external audit's scope (AF-48) now includes
> `contracts-portal9-addon` and `tools/portal9-addon-deploy`.~~ **(2026-11-08) reviewed in round 8 (C1 to C4; tools T9, T11; there
> is no external audit, AF-48 CLOSED); its fixes (`audit/round8/FIXES_ADDON.md`, `FIXES_TOOLS.md`) go through the re-test round with
> the rest of round 8, and the re-tested head becomes `$AUDIT` before mainnet use.** What stays open, with owners: `audit/P9_AUDIT_FINAL_CHANGES.md` §4.26
> (66: M 41, Potato 20, Andrew 4, the dev team 1).
>
> **Run A22 (2026-10-31, session (am-18)): the heads then (superseded by run A23).** Contracts: `portal9/audit-final-1`, the commit tagged
> **`portal9-audit-2026-10-30`** (`8cabeeb5`, tag object `456f351b`; run A21; annotated, local, not pushed; it supersedes
> `-10-28`, not moved); **it is `$AUDIT`** (`export AUDIT=$(git rev-parse portal9-audit-2026-10-30^{})`; run A22 is docs
> only, no audited path changed, no new tag). **Keeper:** `portal9/audit-final-1-keeper` **`3a5500ec`** (run B17:
> AF-369 fixed in `a4d79665`, the rehearsal driver reads a post-drop manifest, so after a drop 12.7 runs as normal;
> runbook §6.3 step 5, §9 (B17)). **Site spec:** `portal9/audit-final-1-site` **`baa158d0`** (run C8: Andrew's rounds 6
> and 7, site spec §6.9). **Spec** v2.32. The tag message names keeper `0f5ee432` and site `f7618e8d` (run A21's heads);
> use the heads above. What stays open or waiting, with owners: `audit/P9_AUDIT_FINAL_CHANGES.md` §4.25.
>
> **Run A17 (2026-10-27, session (am-13); M's rulings of 2026-10-27): five quotes at deploy, two baskets, seven
> canaries.** Aero fully launched on Arc on 2026-10-21 with a new CL factory (`0x7F83235643181E440433400a027618Cd50879751`)
> and liquidity is leaving the Aero Lite factory (read-only runs A16 / A16b). **GBPA is not admitted at deploy** (its
> Aero Lite route pool held about $17, 0.000263x its floor; the Safe admits it later, runbook §6.4, like WETH). The
> quotes at deploy are **USDC, EURC, cirBTC, XAUM, ARGUS**; the baskets **bUSDC-EURC, bUSDC-ARGUS**; the canaries
> **seven** at Safe tx nonces **3–9**, the fund at **10** (5 transfers), the claims at **11**, the unpause at **12**
> (`nonce()` **13**); bundle 1 **27 calls** (5 `admitQuote`, 4 `setPricePools`). As always the manifest written at
> 12.2 gives the counts and nonces. **EURC prices from its Uniswap v3 fee-500 pool alone** (band 0; register DR-C-109):
> its Aero Lite primary fell to 0.044x its floor, and the bond refresh reads the primary only, so EURC's and
> bUSDC-EURC's bond refresh failed (run A16b). One-pool quotes at deploy: XAUM, ARGUS, EURC (GBPA and WETH once
> admitted). Aero's new factory is approved later by a Safe batch after deploy (run A18 builds the tooling).
> **Run A20 (2026-10-28, session (am-16)): M's two decisions; `$AUDIT` is still the commit tagged
> `portal9-audit-2026-10-28`** (`11030c23`; docs only, no audited path changed, no new tag). **One Safe transaction is
> added after the unpause, step 12.11a:** `LineControl.addDexFactory(0x7F83235643181E440433400a027618Cd50879751, 2)`
> (`2` = `CL_TICKSPACING`), made by hand in the Safe UI at Safe tx nonce **13** right after 12.11, so the Safe's
> `nonce()` is **14** at the end (12.12, 12.13), not 13; it cannot be removed, so the signers run the runbook's
> six-point "12.11a checklist" (§6). Bundle 1, the manifest and every nonce up to the unpause are unchanged. **Then the
> keeper's `p9.yaml` `dexFactories`:** the three deploy-time factories (each with its creation block, to be read) and,
> after 12.11a, `0x7F83235643181E440433400a027618Cd50879751` (`kind: cl`, `fromBlock: "27050844"`); ~~with none the keeper marks no launch-token pool~~
> **corrected in round 8 (T3, 2026-11-06):** with none, the keeper still marks a pool on a factory LineControl lists once
> that pool's pending dividends reach the floor (keeper B16 `68b99660`, AF-354: the dividend pass marks a markable pool
> instead of paying it, `keeper/src/modules/p9/planner.ts:235`, `:256-271`); the list only adds earlier marking (AF-335,
> yours). **Archery v3 is not approved** as a price venue (DR-C-111): WETH is admitted on Aero's `0xad5e…` alone
> (runbook §6.4). Open or waiting: `audit/P9_AUDIT_FINAL_CHANGES.md` §4.23 (63 rows).
> **Run A19 (2026-10-28, session (am-15)): records only; `$AUDIT` is still the commit tagged `portal9-audit-2026-10-28`**
> (`11030c23`; no audited path changed, no new tag). **Keeper** `ec677d77` (run B15): Aero's `0x7F83` is in the example
> monitor file (copy it into the production one, Q-17); expect `p9:deeper-pool-unapproved` (warn) for EURC's and
> cirBTC's `0x7F83` pools from the first route check until the venue is approved (runbook §6.7); a drained primary pool
> and a failed bond refresh page critical; the guard keeps a choice down to 3/4 of its bar. **M's concentration rule**
> (DR-C-110): every route change after the deploy needs each pool at 7 days of history, a 7-day harmonic minimum of at
> least 0.25x its floor and no position above 80%; at the deploy a route that fails one goes to M (runbook §3.2, §6.4).
> **Archery v3** (read-only): readable by the deployed Aero Lite reader, ~~a possible later second pool for WETH, not a
> known venue (M's decision, a later audited run)~~ **declined by M, 2026-10-28 (run A20, DR-C-111; runbook §6.7):
> never approved, no pool or keeper entry; WETH is admitted on Aero's `0xad5e…` alone**. Open or waiting: `audit/P9_AUDIT_FINAL_CHANGES.md` §4.22 (64 rows).
> **Run A18 (2026-10-28, session (am-14)): the hand-off tag is `portal9-audit-2026-10-28`** (annotated, local, not pushed; it
> supersedes `-10-27`, which is not moved). Final heads: Contracts: `portal9/audit-final-1`, the commit tagged `portal9-audit-2026-10-28`
> (its full hash: `git rev-parse portal9-audit-2026-10-28^{}`, the tag message and the session log (am-14)); **it is the new `$AUDIT`**:
> `contracts-portal9/src` identical to `3fe7f7b7`'s and every deploy artefact to run A17's (`f74f4dea`), so the deploy
> is unchanged; `tools/deploy-config` and `script/` (the generated `postDeployVenues()` only) changed: Aero's full-launch
> CL factory `0x7F83` becomes a price venue after the deploy by a Safe batch (runbook §6.7, `venues.py`), then the
> planned route changes (runbook §6.5); `rpc.py` reads the official host serially (a head re-measure takes about 5 h
> there, runbook §3.2). **Keeper** `1a29cae1` (run B14: the TWAP guard picks its own venue, the deploy-day input is the
> band; **the external dead-man monitor H23 is required before `KEEPER_SEND=1`**). **Site spec** `f7618e8d`. **Spec**
> v2.32. What stays open or waiting, with owners: `audit/P9_AUDIT_FINAL_CHANGES.md` §4.21 (59 rows).
>
> ~~**The hand-off tag is `portal9-audit-2026-10-27`**~~ (run A17's block, for the record:) **The hand-off tag was `portal9-audit-2026-10-27`** (annotated, local, not pushed; it supersedes `-10-26`, which is
> not moved). Final heads: Contracts: `portal9/audit-final-1`, the commit tagged `portal9-audit-2026-10-27`: this
> branch's tip after run A17's records commit (its full hash: `git rev-parse portal9-audit-2026-10-27^{}`, the tag
> message and the session log (am-13); it cannot be written into the tagged commit itself); **it is the new `$AUDIT`**
> (`export AUDIT=$(git rev-parse portal9-audit-2026-10-27^{})`): `contracts-portal9/src` is identical to `3fe7f7b7`'s,
> so every predicted address stands, and `script/`, `tools/deploy-config`, `tools/portal9-broadcast` and the
> eventscan's tests changed since `-10-26`. **Keeper:** `portal9/audit-final-1-keeper` `1a29cae1` (run B14).
> **Site spec:** `portal9/audit-final-1-site` `f7618e8d`. **Spec:** v2.32. Rehearsed both ways with keeper `1a29cae1`
> (runbook §9 (A17)). What stays open or waiting, with owners: `audit/P9_AUDIT_FINAL_CHANGES.md` §4.20 (50 rows).
>
> **Run A15 (2026-10-26, session (am-12)): Andrew's round 6 recorded, keeper run B13, Circle's Arc Foundry, the two-pool
> EURC basket's gas.** The tag is **unchanged**: `portal9-audit-2026-10-26` (`cc6a2b41`), because **no audited path
> changed** (`contracts-portal9/foundry.toml`, `src`, `script`, `lib`, `remappings.txt`, `tools/portal9-deploy`,
> `tools/portal9-broadcast`, `tools/deploy-config`, `tools/portal9-eventscan`: `git diff cc6a2b41 HEAD --` empty); `git
> ls-remote` shows `portal9-audit-2026-10-25` and `portal9-audit-2026-10-26` on `origin` (read 2026-10-26). **Keeper:**
> `portal9/audit-final-1-keeper` **`bbade053`** (run B13, reconciled in `audit/P9_AUDIT_FINAL_CHANGES.md` §4.19: the
> set-based P8 preflight, the P8 holder census, the `KEEPER_MAX_GAS` bound at Arc's 16,777,216, AR-5 decoding, the
> duplicate-crank wait, the health endpoints, the lease release, skip runs, the alert watchdog; its tests 798 / 797 / 1
> skipped; the tag's message still names `14a9c77d`). **M's decision of 2026-10-26 (following Andrew's round-6 O1):
> Portal 8's dividend pushes stay with the old keeper after the crank cutover until the keeper's holder census is proved**
> ((b) item 4 below, register DR-OPS-20, runbook §10). **Andrew's round 6** (2026-10-24 to 26, at contracts `3fe7f7b7`,
> keeper `e84f5648`, site `b3fdee41`): no contract defect at any severity, the freeze holds; his findings are rows
> AF-209…AF-230 with owners: the runbook rules are in (§3.1 the TakeoverDesk's `approve` decodes like a token approve;
> §3 the cap stays ≤ 350,000 while a three-constituent basket is admitted; §6.6 `launchFee` and `treasuryBps`), the
> disclosure `DISCLOSURES.md` D-2 (a blocklisted wallet is paid once unblocked), and **Potato's items in
> `handoff/OPEN_QUESTIONS_FOR_POTATO.md` §6 (Q-22…Q-29): the site port's S1 High (the RPC transport drops a revert's
> error data, so every browser quote fails), S2, S3, S4, the claim signing service's C1 (split a claim above about 36
> tokens × five keys), and the copy (the migrator and snipe-list guidance, the badge copy with run A15's measured
> figures, where D-2 appears).** **"Forge cannot simulate Arc USDC" is true of plain Foundry only:** Circle's Arc Foundry
> (v0.8.0-2) runs the precompile, and run A15 rehearsed the whole deploy on an `arc-anvil` fork with no USDC stand-in,
> `canary-trade-usdc`'s dry run and 24 buys included (runbook §9 (A15)); the production path is unchanged (the deploy
> tools pin plain Foundry 1.7.1). **The two-pool EURC basket at the committed cap 150,000:** its bond refresh is one read
> (110,717 gas), a sparsely traded launch latches its badge when the swap carries about 455,000 gas (about 341,000 above
> its lowest passing limit; 670,000 at 350,000; 832,500 at 500,000), the worst launch shape is 13.27 M gas: under Arc's
> 16,777,216 (AF-247). What stays open or waiting, with owners: `audit/P9_AUDIT_FINAL_CHANGES.md` §4.19 (44 rows).
>
> **Run A14 (2026-10-26, session (am-11)): the hand-off tag `portal9-audit-2026-10-26`.** Final heads: Contracts:
> `portal9/audit-final-1`, the commit tagged **`portal9-audit-2026-10-26`** (annotated, ~~local, not pushed~~ (**corrected 2026-10-27, run A17, AF-263:** on `origin`, tag object `7c1533f2` → `cc6a2b41`, the local objects; read with `git ls-remote --tags origin`)): this branch's
> tip after run A14's records commit (its full hash: `git rev-parse portal9-audit-2026-10-26^{}`, the tag message and the
> session log (am-11); it cannot be written into the tagged commit itself). `contracts-portal9/src` is identical to
> `portal9-audit-2026-10-19` (`3fe7f7b7`) and `script/` to `portal9-audit-2026-10-25`'s, so the bytecode and every
> predicted address are unchanged; **`tools/deploy-config` changed again (the preflight's `--safe-nonce`, AF-202: the
> freshness extension after bundle 1, runbook §3.2, could never pass the preflight before) and `tools/portal9-broadcast`
> in text only, so the tag's audit scope includes them** (`audit/P9_AUDIT_FINAL_CHANGES.md` AF-48, AF-208). Keeper:
> `portal9/audit-final-1-keeper` **`14a9c77d`** (unchanged). Site spec: `portal9/audit-final-1-site` **`f7618e8d`**
> (unchanged). Spec: v2.32. Changelog: `audit/AUDIT_CHANGELOG.md` (am-11). It supersedes `portal9-audit-2026-10-25`
> (local), not moved (nor `-10-21`, `-10-19`, `-10-14`). The stale lines a hand-off review found are corrected in place
> (AF-203…AF-206): among them, **the keeper's first v4 backfill starts when Portal 9 goes to `MONITOR` right after stage
> B, not in the `SEND=0` shadow** (AF-205, AF-197), and **the `twapGuard` venue for the band-0 quotes XAUM, ARGUS, GBPA
> (and WETH once admitted) is M's decision** (AF-204; **updated 2026-10-27, run A18, AF-269:** since keeper run B14 the keeper picks it, and the deploy-day input is the
> band; **updated 2026-10-27, run A19, AF-299…AF-302:** keeper run B15 (`ec677d77`) adds `0x7F83` to the example monitor file
> (copy it into the production `p9MonitorFile`), warns `p9:deeper-pool-unapproved` for EURC's and cirBTC's `0x7F83` pools
> from the first route check (expected until runbook §6.7), pages critical on a drained primary pool and on a failed bond
> refresh, and keeps a guard choice down to 3/4 of the bar). What stays open or waiting, with owners:
> `audit/P9_AUDIT_FINAL_CHANGES.md` §4.18 (29 rows).
>
> **Run A13 (2026-10-25, session (am-10)): the hand-off tag `portal9-audit-2026-10-25`.** Final heads: Contracts:
> `portal9/audit-final-1`, the commit tagged **`portal9-audit-2026-10-25`** (annotated, ~~local, not pushed~~ (**corrected 2026-10-27, run A17, AF-263:** on `origin`, tag object `6f486d99` → `95c04a77`, the local objects; read with `git ls-remote --tags origin`)): this branch's
> tip after run A13's records commit (the tag message gives its hash: `git rev-parse portal9-audit-2026-10-25^{}`).
> `contracts-portal9/src` is identical to `portal9-audit-2026-10-19` (`3fe7f7b7`), so the bytecode and every predicted
> address are unchanged; **`contracts-portal9/script`, `tools/deploy-config` and `tools/portal9-deploy` changed in runs
> A12 and A13, so the tag's audit scope includes them** (`audit/P9_AUDIT_FINAL_CHANGES.md` AF-48, AF-201). Keeper:
> `portal9/audit-final-1-keeper` **`14a9c77d`** (run B12; its runs B11 and B12 reconciled in §4.17: the price-route
> alerts, the v4 pool backfill, the rehearsal driver reads the canary manifest). Site spec: `portal9/audit-final-1-site`
> **`f7618e8d`** (run C7, unchanged). Spec: v2.32. Changelog: `audit/AUDIT_CHANGELOG.md` (am-10). It supersedes
> `portal9-audit-2026-10-21` (`67caa621`, on `origin`), not moved (nor `-10-19`, `-10-14`). The canary manifest now
> names its `chainId` and `safe`, and the keeper's driver reads it (runbook 12.2, 12.7, §6.3). **The keeper's first v4
> pool backfill** (keeper run B12: from the PoolManager's first block 1,948,056) takes about 3,230 monitor passes, about
> 27 h, at the default 1,000-block chunk, or about 324 passes at a 10,000-block `eth_getLogs` range: ~~**run it during the
> keeper's `SEND=0` shadow period, before deploy day**, and read `/status` `v4Pools[].passesLeft`~~ (AF-189, AF-197). **Corrected 2026-10-26 (run A14, AF-205):** it cannot run in the `SEND=0` shadow before deploy day: the backfill runs inside the Portal 9 monitor (keeper `src/modules/p9/monitor-runner.ts:36`, the `v4-pools:<manager>` target), monitors exist only when `p9.yaml` is not `OFF` (`src/processes/crank.ts:89-95`), the P9 runtime needs the deployed addresses, and `handoff-check --pre-deploy` refuses `p9.yaml` `MONITOR` / `CRANK` (`scripts/handoff-check.ts:216-219`; all read at `14a9c77d`). **It starts when Portal 9 goes to `MONITOR` right after stage B** (runbook §10): at a 10,000-block `eth_getLogs` range (about 324 passes, about 2.7 h) it can finish before 12.7; at the default 1,000-block chunk (about 3,230 passes, about 27 h) the route alerts are incomplete until it does (`/status` `v4Pools[].caughtUp`, `passesLeft`); `KEEPER_RPC_CAPS` can only lower the range. What
> stays open or waiting, with owners: `audit/P9_AUDIT_FINAL_CHANGES.md` §4.17 (27 rows).
>
> **Run A12 (2026-10-25, session (am-9); M's rulings of 2026-10-25): six quotes at deploy, eight canaries, EURC on two
> pools.** WETH is not admitted at deploy (run A11 found its only pool at 0.743x its liquidity floor): the Safe admits it
> later by runbook §6.4. EURC prices from two TWAP pools (Aero Lite primary, Uniswap v3 fee 500, band 25). The canary set
> and every Safe nonce from 12.3 on come from the canary manifest `tools/portal9-deploy bundle` writes (eight canaries at
> Safe tx nonces 3–10, the fund at 11, the claims at 12, the unpause at 13); a quote that cannot price refuses the build
> unless named in `--skip-unpriced`; a drained canary is dropped with the nonces shifted (§6.3). Runbook §6.5 is the
> procedure for adding or replacing a price pool (alert, re-measure with the factory enumeration, M's decision, a Safe
> `setPricePools` bundle verified by `verify_batch.py`, the post-execution check, the follow-up PR). **The commit tagged
> `portal9-audit-2026-10-21` (`67caa621`) is no longer this branch's tip: `contracts-portal9/script` and
> `tools/deploy-config` changed (`contracts-portal9/src` did not, so every predicted address stands), so the next
> hand-off tag's audit scope includes the changed `script/` and `tools/deploy-config`.** Details:
> `audit/P9_AUDIT_FINAL_CHANGES.md` §4.16, register DR-C-107 and DR-C-108, the session log (am-9).
>
> **Final heads (2026-10-21, run A8, session (am-6); re-made by run A9, session (am-7)): the hand-off tag
> `portal9-audit-2026-10-21`.**
> Contracts: `portal9/audit-final-1`, the commit tagged **`portal9-audit-2026-10-21`** (annotated, ~~local, not
> pushed~~ **corrected 2026-10-21 (run A10):** on `origin`, tag object `3253f21f` → `67caa621`): this branch's tip after
> run A9's records commit, `67caa621fed53c2586a66d9d6df3e415ba30d76e` (the tag message and the session log (am-7) give
> it too; run A8's tag on `f3a4db60` was deleted, never pushed, and made again there).
> `contracts-portal9/src` and `script` are identical to `portal9-audit-2026-10-19` (`3fe7f7b7`; `src/` = `45f3f996`'s),
> so the bytecode and every predicted address are unchanged. Keeper: `portal9/audit-final-1-keeper` ~~`09850bac`~~
> **`379218e2`** (run B9). Site spec: `portal9/audit-final-1-site` **`f7618e8d`** (run C7). Spec:
> [`ARGUS_PORTAL9_PRD_FINAL_v2.32_2026-10-19.md`](ARGUS_PORTAL9_PRD_FINAL_v2.32_2026-10-19.md). Changelog:
> [`audit/AUDIT_CHANGELOG.md`](audit/AUDIT_CHANGELOG.md) (am-6), (am-7). What stays open or waiting, with owners:
> [`audit/P9_AUDIT_FINAL_CHANGES.md`](audit/P9_AUDIT_FINAL_CHANGES.md) §4.14 (21 rows). It supersedes `portal9-audit-2026-10-19`
> (`3fe7f7b7`, on `origin`), which is not moved (nor `portal9-audit-2026-10-14`, `e1fac943`).
>
> ~~**Final heads (2026-10-19, run A6, session (am-3); the contracts head moved by run A6b, session (am-4)).**
> Contracts: `portal9/audit-final-1`, the commit tagged **`portal9-audit-2026-10-19`** (local, not pushed (**corrected 2026-10-21, run A9:** on `origin` since 2026-10-20, tag object `15dc369a` → `3fe7f7b7`); re-made on
> run A6b's tip after its AF-136 fix `9e28c23e`, `script/` and `test/` only; `src/` = `45f3f996`'s). Keeper: `portal9/audit-final-1-keeper`
> **`e84f5648`**. Site spec: `portal9/audit-final-1-site` **`8d47e8f3`**. Spec:
> [`ARGUS_PORTAL9_PRD_FINAL_v2.32_2026-10-19.md`](ARGUS_PORTAL9_PRD_FINAL_v2.32_2026-10-19.md). Changelog:
> [`audit/AUDIT_CHANGELOG.md`](audit/AUDIT_CHANGELOG.md). What stays open or waiting, with owners:
> [`audit/P9_AUDIT_FINAL_CHANGES.md`](audit/P9_AUDIT_FINAL_CHANGES.md) §4.11. It supersedes
> `portal9-audit-2026-10-14` (`e1fac943`, not moved); the text below names that earlier state.~~ (superseded by run A8, above)

The final hand-off is four documents in [`docs/portal9/handoff/`](handoff/), written for Potato's dev team ~~and the
external auditor~~ **(2026-11-08: there is no external auditor; the internal review rounds are the audit)**, at the commit tagged `portal9-audit-2026-10-14` (keeper `f2c99fbc`, PR #152; site spec `7c226ee8` on
top of `d5ea6a6d`, PR #153). Read them first; everything below this section is kept as history.
- [`PORTAL9_SCOPE_AND_HANDOFF.md`](handoff/PORTAL9_SCOPE_AND_HANDOFF.md): the final scope (contracts, mechanics,
  invariants, accepted limits, deploy outline, keeper and site, audit history and evidence).
- [`PORTAL9_VESTING_VAULT.md`](handoff/PORTAL9_VESTING_VAULT.md): the vesting vault and the dev lock.
- [`OPEN_QUESTIONS_FOR_POTATO.md`](handoff/OPEN_QUESTIONS_FOR_POTATO.md): the technical questions only Potato's team
  can answer, each with our default.
- [`PORTAL9_DECISIONS_CHANGELOG.md`](handoff/PORTAL9_DECISIONS_CHANGELOG.md): every decision so far, by area.

The open-items text below ((0.4), (0.5), (b), (f)) stays as it was written; where it and the four documents differ,
the documents (and the files they cite) are current.

**How to read the citations.** `[P9]` = `codex/argus-portal9-integration` (PR #143), `[SITE]` =
`codex/argus-portal9-site` (PR #144), `[KEEP]` = `codex/argus-gk5` (PR #142), `[KFIX]` =
`codex/argus-gk5-handoff-fixes` (the keeper's latest hand-off fixes; see the warning in (a)). Paths are from the
repository root. Line numbers are at the head named in (a); `[KFIX]` citations are at `b821d65c` except where a line
names `c683d1e3` (the cutover runbook).

## (0) Update, 2026-10-12: Delta D1, Tooling D1, the lane removal and the vesting vault (spec v2.30)

Everything below (a)–(f) was written on 2026-10-07 and is kept; where it is stale, a "v2.30" note says so. **Read this
section first.** The current spec is **v2.30**, `docs/portal9/ARGUS_PORTAL9_PRD_FINAL_v2.30_2026-10-12.md`; its §0.21
(v2.29) and §0.22 (v2.30) record every owner ruling since this file was written. Decisions by area, each with its status
and owner: [`DECISIONS_TREE.md`](DECISIONS_TREE.md). The register: DR-C-54…DR-C-90, DR-D-25…DR-D-31, DR-S-30, DR-S-31, DR-K-13,
DR-OPS-33…DR-OPS-36 are new since (o).

**Where the work is (git, read 2026-10-12).** None of it is on PR #143 yet. Each branch is cut from the one before:
`codex/argus-portal9-integration` (#143) at `0105ca95` → `portal9/delta-decided` (Delta D1) → `portal9/deploy-tooling-d1`
(Tooling D1) → `portal9/spec-v2.29` → `portal9/vault-design` → `portal9/lane-removal` → **`portal9/vesting-vault`**.
The remote-tracking refs show `origin/portal9/vesting-vault` at `b435a2e6` (V5); the v2.30 window's commits on top of it
are local and not pushed. **Bringing the chain into #143 is M's step (OPEN, M).**

### (0.1) What changed since 2026-10-07

| What | In one line | Record |
|---|---|---|
| **Delta D1** (2026-10-09) | Seven owner-ruled contract changes: price-read gas floor 150,000 on chain (closes F1), bond-read reserve 186,000 (187,000 since C10, 2026-10-12; **204,000 since R2-C-2, 2026-10-13** (DR-C-94): single- and two-hop routes, 3+ hops an accepted limit; site headroom 804,000), ten distinct wired addresses, the checked cast, one DEX-factory kind correction, LineControl paused at construction, IDENTITY launches not takeover-eligible | `DELTA_D1.md`; spec §0.21 item 1 |
| **Tooling D1** (2026-10-10) | Twelve deploy-tooling items: all seven quotes at deploy (**run A12, 2026-10-25: six; WETH is admitted later, DR-C-107**), EURC and ARGUS TWAP-only (**run A12: EURC on two TWAP pools, DR-C-108**), official RPCs only, freshness in the gate, stage B re-runnable, the Safe's creation verified in forge, `verify_batch.py` + anchor sheet, the Portal 8 treasury Safe refused as team / buyback, `tools/portal9-broadcast` | `TOOLING_D1.md`; spec §0.21 item 2 |
| **Lane removal** (2026-10-10) | No buyback-and-lock: `Lane.LOCK` deleted, `alloc` four shares, the BUY group burns only; IA3-008 closed by removal | `LANE_REMOVAL.md`; spec §0.21 item 10 |
| **Vesting vault V0–V5** (2026-10-11/12) | The Portal size pass (21,234 bytes, 2,766 under 24,000); `ArgusV6VestingVault` (built in house: G1, Redbullish out); the optional **partial** dev lock of the opening buy; the vault in stage A; the EURC canary carries a dev lock | `SESSION_LOG.md` (x), (y), (z); `V5.md`; spec §0.22 |
| **Spec v2.30** (2026-10-12) | §6.13 rewritten (R-LV-1 removed, R-VV-1…R-VV-13); every vault ruling in §0.22 | spec §0.22 |

### (0.2) The vault and the dev lock, in brief (spec §5 step 12, §6.13)

- **`ArgusV6VestingVault`**: one immutable singleton, no admin. Anyone can lock any ERC-20 under a schedule (type (a):
  one unlock; type (b): equal tranches) within fixed limits (first tranche ≥ 1 day; last 7 days…1,825 days; interval
  1–365 days; count 1–260). Each lock pays only its beneficiary, **fixed forever** at lock time; anyone may trigger a
  release. The Safe is its only privileged address and may sweep only the surplus above the locked total.
- **The dev lock at launch** (`LaunchParams.devLock`): the launcher may lock a share (`lockBps`) of the opening buy's
  output for the opening-buy recipient; the rest goes to that recipient liquid. `OpeningBuy` is unchanged; the vault's
  `Locked` carries the locked part. A bad schedule reverts the whole launch (no Portal pre-check; the site pre-checks).
  Locked tokens earn no dividends (the vault is excluded on every launch).
- **New selectors:** `launch` `0x5c093a86`, `launchWithPermit` `0x4ec8cc7f` (the site and keeper ABIs change).

### (0.3) Deploy changes (runbook, v2.30 notes)

- **Stage A deploys the vault** by CREATE2 with the Safe as sweeper: 17 line contracts (was 16). The Portal wires it in
  slot 7. **Runbook §1 row 10 (the lock vault input) is removed**: nothing to supply; a config that still names
  `addresses.lockVault` is refused. `CheckPortal9` pins the vault (DEPLOY-16: code hash, sweeper, limits, slot 7).
- **The EURC canary carries a partial dev lock** (half of a $50 opening buy locked for the Safe in 7 daily tranches, half
  liquid to the Safe). **12.1 must fund that opening buy before 12.2**, whose dry run refuses otherwise; 12.6 prints
  `PORTAL9_CANARY_DEVLOCK`; 12.11's event scan expects exactly one `Locked`.
- **The Safe holds its canary dev-lock tokens (M, 2026-10-12, final)**: the liquid half and every tranche as it is
  released to it; no sell-back for them, no code; what the treasury does with them later is outside the runbook
  (runbook §6.1, last part; register DR-OPS-34). This replaces M's earlier same-day ruling (they follow the sell-back
  rule), whose gap is now closed. The EURC canary carrying the dev lock is M's ruling too (M✓B, DR-OPS-35).

### (0.4) Done, and open

**Done (code and records, not yet regenerated or audited externally):** the D1 deltas, the lane removal, the vault and
dev lock (unit, fuzz, invariant and mutation evidence: vault 57 / 57 killed with 1 equivalent, dev lock 17 / 17), the
deploy changes, the heavy suites (`ArgusV6DeployScripts.t.sol` 8 / 8, `IA3DeployChecks.t.sol` 59 / 59); last full run
794 forge tests passed, 0 failed (`V5.md` §7).

**Decided 2026-10-12 (M, final; session (ac)):** C9, the live Uniswap v4 protocol fee: **disclose and monitor** (spec §15; the text for the site and the launch docs is [`DISCLOSURES.md`](DISCLOSURES.md) D-1; the keeper alerts; DR-OPS-36). C10: the bond-read reserve is **187,000** (`3339d39f`; the site headroom **787,000**; DR-C-90). §8.4: the keeper's `eth_call` fallback is a degraded mode with a critical alert only, never normal operation (DR-K-13). G5: the site is a **spec for Potato** (row 13; DR-S-31).

**Decided 2026-10-13 (M, final; session (ah)):** R2-C-2 (audit round 2), option A: the bond-read reserve is
**204,000** (`b41aa913`; DR-C-94). I-16 covers single-hop and two-hop Universal Router routes through a Portal 9 pool
(the pool first or last, both token orderings; worst two-hop tail 169,752, margin 20.17%); routes of three or more hops
are an accepted limit (spec §15; such a swap can revert, no loss of funds). The site headroom becomes **804,000**; a swap
below ~542,500 gas skips the read. The local `.anvil` artifacts were regenerated for the new hook init code hash.

**Open, by owner** (spec v2.30 §0.22 D; `DECISIONS_TREE.md` for all of them):

| Owner | Item | Why it matters |
|---|---|---|
| M | Bring the branch chain into #143 and push | nothing here is on a PR |
| ~~M~~ closed | ~~I8c (Delta D1's deferred item).~~ **MOOT (M confirmed, 2026-10-12; DR-C-87).** The 10-08 review (now in `audit/yoga-sources/`) never names it; by elimination it is its vault-rewrite guards (`audit/RECONCILE_1008.md` §4) | confirm the reading; on it, I8c is moot (the executor's lock path is gone) |
| M | G9: who "the dev team" is, per item ((0.5) 14) | every "dev team" owner in this file and the tree |
| M | G10: the heads-up to Potato that the lock lane is gone and the contracts changed again (pending send) | Potato reviews against stale contracts until sent |
| M | The texts of S2, S3, S4 and K3 (no text anywhere) | carried as IDs only |
| ~~M~~ closed | ~~How the USDC canary buys at 12.5 are quoted and sent (pre-existing: forge cannot simulate an Arc USDC transfer)~~ **Closed: `tools/portal9-broadcast canary-trade-usdc` sends them with cast (AF-18, M 2026-10-17; runbook 12.5 (b))**; "forge cannot simulate" is plain Foundry's forge (run A15, 2026-10-26, round-6 R6: Arc Foundry's can; the tool's code first run on an `arc-anvil` fork in run A15, runbook §9 (A15)) | 12.5 on the real chain |
| M | Approve the regenerated config hash (DEPLOY-15) | stage A refuses an unapproved config |
| dev team | The regeneration window: predicted addresses, `.anvil` bundles, anchor sheet, rehearsal fixture and log | every address, bundle and anchor is stale until then |
| dev team | Keeper (re-inventory against PR #145) and site (PR #144: the dev-lock UI, E19; the ABIs and selectors) | the keeper and site still speak the pre-vault ABIs |
| dev team (keeper window) | The keeper's alert on any `ProtocolFeeUpdated` for a Portal 9 or Portal 8 pool, and its scan of 24,730,314 → head (unverified) (C9, DR-OPS-36) | the protocol fee is live on Arc |
| dev team (site window) | The site spec for Potato on `portal9/site-spec` (G5, DR-S-31): the portable logic and the dev-lock / lane-removal changes, the C9 disclosure (`DISCLOSURES.md` D-1), the headroom ~~787,000~~ **804,000** (R2-C-2, 2026-10-13) | Potato ports it into `arguspad` |
| M | The 10-08 review's "reserved-address sweep" (no definition in the review) and whether `check-reqs` keeps counting comments (`audit/RECONCILE_1008.md` §2–§3) | B1008-9's last part; coverage evidence |
| Potato | The items in (0.5) | each blocks a step named there |

### (0.5) What Potato must do, and what each blocks

**Corrected 2026-10-21 (run A7):** every row's status set to the current one (the "Status (run A7)" column; the earlier text kept, struck
where it no longer holds). Sources: `audit/P9_AUDIT_FINAL_CHANGES.md` §3.1, §4.8, §4.11; `DECISIONS_TREE.md` §6.

Rows 6–15: the texts are from M's 2026-10-11 handoff §4–§5 (supplied by M in chat on 2026-10-12; the Yoga originals did not reach
`docs/portal9/inbox/`). Before that they were IDs with "M to supply". S2, S3, S4 (and K3) still have no text anywhere:
"M to supply" (nothing is guessed). Rows 1–5 are in the repo, with their source.

| # | Item | What to do | Why it blocks what | Source | Status (run A7, 2026-10-21) |
|---|---|---|---|---|---|
| 1 | **CI billing** | Fix GitHub Actions billing ((b) item 1) | Every job on every PR fails within seconds; no required check can pass, so no CI evidence exists at any current head | (b) item 1; (f) "CI" | **OPEN, Potato.** Then the runner (AF-46, INPUT, M: self-hosted, or hosted with at least 64 GB) and one green hosted run per job (AF-28, AF-46) |
| 2 | **Safe owners and threshold** | Supply the owner list and threshold: `addresses.safeOwners`, `addresses.safeThreshold` | Null today: `verify_batch.py` refuses to run and the preflight lists them as missing, so **no Safe batch can be verified or signed** (bundle 1 at step 6 onward, the canary batches, the anchor sheet) | `TOOLING_D1.md` "Open items"; runbook §1 row 2 (corrected in v2.30), §3.1 | **OPEN: an input, Potato** (`audit/P9_AUDIT_FINAL_CHANGES.md` §4.8 #3) |
| 3 | **Treasury add-on: full address and type** (module or guard) | Supply the add-on's full address (partial `0x2b02…500D`) and whether it is a module or a guard | `addresses.treasuryAddOn` is null and no check reads it: the DEPLOY-5..8 rule that a wallet with the add-on enabled is refused as the team or buyback wallet stays **Open** until then (the code check follows, dev team) | `TOOLING_D1.md` "Open items"; runbook §7 item 5; register DR-D-26 | **OPEN, Potato (Q-15).** The check is not written: it cannot be until the address and type are known |
| 4 | **QuickNode probe** | Run `keeper/scripts/probe.ts` (read-only) and `finality-probe.ts` ((b) item 3) | `caps.simulate` must be `"supported"`: `eth_simulateV1` is Portal 9's mandatory keeper preflight; without it Portal 9 cranking does not run | (b) item 3; register DR-OPS-18, DR-K-02 | **OPEN: an action, Potato.** The probes now take `KEEPER_RPC_URLS` from the environment and refuse a host that is neither official nor in `operations.json` `rpc.paidNodeHosts` (AF-26c), so M fills that first (§4.8 #5) |
| 5 | ~~**The external auditor**~~ **`$AUDIT`, the reviewed commit** (2026-11-08) | ~~Commission the audit~~ ~~**M commissions and manages it (AF-48; corrected 2026-10-31, run A22)**~~ **Nothing to commission (2026-11-08): there is no external audit (the owner's ruling of 2026-11-05)** ((d) item 5; spec §0 item 2) | ~~The P6 gate (§9.3) needs it, and `$AUDIT` (runbook §1 row 16) is its commit: no deploy without it. **Scope now includes the vesting vault and the dev lock** (spec v2.30 §12 P6); the package carries the GOV-02 note ((d) item 5)~~ **(2026-11-08) The internal review rounds are the audit. `$AUDIT` (runbook §1 row 16) is the commit the last round signed off; no deploy runs at any other commit** | spec §0 item 2, §9.3, §12; runbook §1 row 16 | **CLOSED (the owner's ruling of 2026-11-05; AF-48 CLOSED in round 8, T1).** `$AUDIT` = `cd2da081a2493f3f76e290d8a9a8801221f89572` (tag `portal9-audit-2026-11-03`) until the re-test round signs off round 8's fixes, which change audited paths; then the re-tested head, under a new tag. **Signed off 2026-11-09: `$AUDIT` = `903aa7d9d0740c8417dc77215c70939646ebb711` (tag `portal9-audit-2026-11-08`, `audit/round9/RETEST.md`).** ~~Potato~~ ~~**WAITING: the external audit follows the code and M manages it** (M, 2026-10-16; AF-48); its scope is~~ **The earlier `$AUDIT` tags, kept as history:** ~~the audit tag `portal9-audit-2026-10-19`~~ **corrected 2026-10-21 (run A10):** the hand-off tag `portal9-audit-2026-10-21` (`67caa621`): `tools/portal9-deploy` binds `$AUDIT` to `AUDITED_PATHS` (~~`tools/portal9-deploy:282-284`~~ **`tools/portal9-deploy:307-309` at run A14's head, 2026-10-26; cite `AUDITED_PATHS` by name if it moves again**), which include `tools/portal9-deploy`, `tools/portal9-broadcast`, `tools/deploy-config` and `tools/portal9-eventscan`, and three of those changed after `3fe7f7b7` (run A8, `71b22b5d`, `d6b6a83e`; `tools/portal9-broadcast` did not). So the audit signs off the tree at `67caa621`: `contracts-portal9/src` and `script`, byte-identical to `3fe7f7b7`'s, plus the other audited paths (`foundry.toml`, `lib` and the four tools paths). **Run A13 (2026-10-25):** the scope is the tree at **`portal9-audit-2026-10-25`** (AF-201): `src/` still `3fe7f7b7`'s, `script/`, `tools/deploy-config` and `tools/portal9-deploy` as changed by runs A12 and A13. **Run A14 (2026-10-26):** the tree at **`portal9-audit-2026-10-26`** (AF-208; `tools/deploy-config` changed again: the preflight's `--safe-nonce`, AF-202; `tools/portal9-broadcast` text only). **Run A17 (2026-10-27):** the tree at **`portal9-audit-2026-10-27`** (AF-268; `script/`, `tools/deploy-config`, `tools/portal9-broadcast` and the eventscan's tests changed: GBPA out at deploy, EURC on its v3 pool alone; `src/` still `3fe7f7b7`'s). **Run A18 (2026-10-28):** the tree at **`portal9-audit-2026-10-28`** (AF-294; `tools/deploy-config`, `script/` and the tests changed: the post-deploy venue path, the official host's limits; the deploy unchanged) **Run A21 (2026-10-30; unchanged in run A22, 2026-10-31):** the tree at **`portal9-audit-2026-10-30`** (`8cabeeb5`; AF-373; `script/` and the tools changed: T1–T6, step 12.11b; `src/` still `3fe7f7b7`'s) |
| 6 | **G4** (~~OPEN, Potato~~ **RULED, M 2026-10-15, confirmed 2026-10-16: three independent signing services, 2-of-3; AF-01, AF-70**; Potato names the services and supplies the three addresses, added last) | The identity signer arrangement. M ruled I4 on 2026-10-08 "signers held separately, independent 2-of-3" (M's summary; the original 10-08 review's D3 is a recommendation with "M's call" empty, `audit/RECONCILE_1008.md` §5); Potato answered on 2026-10-09 that the identity add-on "auto-verifies (signs the 2 of 3)", which conflicts. Answer: one process / host or two? Does the add-on sign blindly or check? Who holds each key (P4)? | Blocks the signer docs, `identityColdSigner`, the GOV-02 note, the unpause criteria (split keys or the R-ID-11 monitor live), the ID-2 expiry. ~~**The repo records option A** (one service holds 2 of 3; register DR-OPS-01, under review since v2.29); the 2026-10-08 I4 ruling is not in the repo~~ The repo records the independent services since run A (DR-OPS-01 rewritten, DR-OPS-37; the I4 ruling in `audit/P9_AUDIT_FINAL_CHANGES.md` §3.1) | M's 2026-10-11 handoff §4–§5; DR-OPS-01 | **RULED (M, 2026-10-15; confirmed 2026-10-16).** INPUT, Potato: the three services' addresses (§4.8 #1); the preflight refuses until they are filled |
| 7 | **G6** (OPEN, Potato; deferred to the keeper cutover) | The deployer wallet as the hot keeper key for swapBack / bond / dispatch (Potato, 2026-10-09 Q5: the owner after cutover = the deployer wallet of all contracts) | Unsafe if that wallet holds any admin role | M's 2026-10-11 handoff §4–§5 | **OPEN, Potato** (deferred to the keeper cutover; `DECISIONS_TREE.md` §6) |
| 8 | **G7** (OPEN, Potato) | The Portal 9 team Safe's address and who creates it (Potato, 2026-10-09 Q6, agreed: Portal 9 gets its own team Safe, never `0x1D79`) | Every Safe-owned contract and the config's `addresses.safe` | M's 2026-10-11 handoff §4–§5 | **OPEN: an input, Potato** (§4.8 #3; `predict` needs it, AF-126) |
| 9 | **G8 / SITE-3** (OPEN, Potato) | Are the `argus-keeper` writes on? Check `railway logs --service argus-keeper --environment production` for `SERVICE_ROLE=keeper` (Potato, 2026-10-09 Q3: unsure, will check) | The same service as register DR-OPS-31 (its start command) | M's 2026-10-11 handoff §4–§5; DR-OPS-31 | **OPEN, Potato** |
| 10 | **P1** (OPEN, Potato) | Does Redbullish hold any admin key on Portals 1–8? Rotate any he holds. Who is the immutable sweeper of `0xf616…` (the Portal 8 lock vault)? | Redbullish is out (G1) | M's 2026-10-11 handoff §4–§5 | **OPEN, Potato** |
| 11 | **K2** (~~OPEN, Potato~~ **decided**) | The Portal 8 failover before the old keeper stops | Stopping the old keeper stops Portal 8's cranks and claims (register DR-OPS-20, Top 10 #9) | M's 2026-10-11 handoff §4–§5 | **Decided (AF-25; CONFIRMED by M, 2026-10-16):** the new keeper's Portal 8 failover crank is on at cutover, and the cutover preflight (`cutover-compare.ts preflight`, keeper `34f0fa6a`) marks the old keeper stoppable only after a full live P8 pass; the order is runbook §10. Potato runs it at the cutover; nothing to decide |
| 12 | **S1** (~~OPEN, owner per G9~~) | The three off-chain monitors | — | M's 2026-10-11 handoff §4–§5 | **Decided, DONE in the site spec** (`R2 J6`, CONFIRMED 2026-10-16; AF-34, `portal9/audit-final-1-site`): every monitor has an owner and the claim alerts go through the keeper's webhook |
| 12a | **S2, S3, S4** | No text anywhere: M to supply | Not recorded | — | **Decided: `R2 J6` is taken as their content** (`audit/P9_AUDIT_FINAL_CHANGES.md` §3.1 notes): S2 the endpoints (AF-32), S3 the name (AF-33), S4 the port's steps (AF-35), all DONE on the site branch. M's own texts never arrived |
| 13 | **G5** (**decided**, M, 2026-10-12: the site is a SPEC for Potato: the `ark-web` UI is frozen; the portable logic and the dev-lock / lane-removal changes go into a spec Potato ports into `arguspad`, written in the site window on `portal9/site-spec`; DR-S-31) ~~(OPEN, M)~~ | The site scope now that Potato owns the site in `arguspad` (Potato, 2026-10-09 Q1: port into arguspad, "I will manage the site"). Recommendation on record: freeze the ark-web UI; ship only the portable logic (launch authorization, the getLogs split SITE-30/31, the claim-monitor rules SITE-50/51/53, signer-log reconciliation) plus the lane-removal / dev-lock changes as a spec for Potato | PR #144's future | M's 2026-10-11 handoff §4–§5 | **Decided (M, 2026-10-12)**; the spec is `portal9/audit-final-1-site` `8d47e8f3` (`docs/portal9/site/SITE_SPEC_FOR_POTATO.md`) |
| 14 | **G9** (OPEN, M) | Who "the dev team" is, per item: testnet row 18, the seven builder defaults (DR-D-05, DR-D-20, DR-D-24, DR-S-06, DR-S-27, DR-OPS-05, DR-OPS-27; each "B" in the register), K3, S1–S4 | Every "dev team" owner | M's 2026-10-11 handoff §4–§5 | **OPEN, M** (`DECISIONS_TREE.md` §6). K3 is decided through `R2 J5` (AF-26, AF-27, DONE) |
| 15 | **G10** (M, pending send) | The heads-up to Potato that the lock lane is gone and the contracts changed again (Delta D1, lane removal, vesting vault) | — | M's 2026-10-11 handoff §4–§5 | **OPEN (pending send), M** (`DECISIONS_TREE.md` §6); this hand-off and its "Final heads" note carry the same facts |

Also open for Potato in the same handoff, already rows 2–5 or (b): the treasury add-on's full address and type, the Safe
owners and threshold, the QuickNode probe, the GitHub Actions billing fix~~, the independent external auditor~~.
**(2026-11-08: no external auditor; the internal review rounds are the audit, row 5.)**

(Spec §2's goals G4, G6 and G7, "no key can redirect an existing creator stream except…", "platform revenue lands
80/20…" and "everything a keeper needs is permissionless…", share the labels but are product goals, not open items; the
G-items above are M's list.) The earlier actions in (b) still apply, with the v2.30 notes there.

## (a) What is in each PR, and the merge order

| PR | Branch | Base (read live from GitHub, 2026-10-07) | Pushed head | What it carries |
|---|---|---|---|---|
| **#143** contracts, deploy tooling, audit | `codex/argus-portal9-integration` | `arc-chain` | `d2e7467e` (read 2026-10-07, session (o)), plus the (o) commit (spec v2.28) once M pushes | The Portal 9 contract line (`contracts-portal9/src/`, spec v2.28 `docs/portal9/ARGUS_PORTAL9_PRD_FINAL_v2.28_2026-10-07.md`, the hand-off spec); deploy scripts (`contracts-portal9/script/`); the deploy helper `tools/portal9-deploy`, preflight and measurer (`tools/deploy-config/`); event scan (`tools/portal9-eventscan/`); local rehearsal (`tools/portal9-rehearsal`); the internal audit (`docs/portal9/audit/`); the runbook `docs/portal9/deploy/DEPLOY_RUNBOOK.md` |
| **#144** site, indexers, claim monitor, integrations | `codex/argus-portal9-site` | `codex/argus-portal9-integration` (stacked on #143) | `2a9b75f2` (read 2026-10-07, session (o)) | Site pages `ark-web/app/portal9/*`, `ark-web/app/create/portal9`; APIs `ark-web/app/api/portal9/*`; indexers `ark-web/tools/portal9-indexer/`; their supervisor `ark-web/tools/portal9-service/`; claim monitor `ark-web/lib/portal9ClaimMonitor.ts` (`ark-web/tools/portal9-claims/README.md`); integrations `ark-web/integrations/` (DefiLlama, GeckoTerminal; local only, nothing submitted: `ark-web/integrations/README.md:5`); operator guide `ark-web/DEPLOYING.md` |
| **#142** Global Keeper | `codex/argus-gk5` | `arc-chain` | `2da61d50` (read 2026-10-07, session (o); merges `[KFIX]` through `c683d1e3`) | `keeper/` (the keeper service, its Railway image `keeper/deploy/Dockerfile.railway`, `keeper/railway.toml`, the operator checklist `keeper/HANDOFF.md`, the soak harness and audit reports) |

**Merge order.**
1. **#143 first**, into `arc-chain`.
2. **Then #144, retargeted to `arc-chain`.** It is stacked on #143 today. Its root `SESSION_LOG.md` already equals the
   frozen copy that #143's `make ci` pins (blob `90ece721`; `[SITE]` `ark-web/SESSION_LOG.md:163` records the move), so
   that gate passes once it targets `arc-chain` (the #144 PR body, (j) push). Its CI already runs on
   both bases (`[SITE]` `.github/workflows/ark-web.yml:36-39`).
3. **#142 is independent** (base `arc-chain`; `[KEEP]` `.github/workflows/keeper.yml:2`). It can merge before or after.

**Merge method: M's recommendation (2026-10-07; Potato merges).** Merge #143 with a **merge commit, not a squash**.
#144 carries merge commits of #143's branch; a squash leaves #144, retargeted, re-carrying #143's diff and likely
conflicting (register DR-OPS-32; spec v2.27 §0.19 answer 1).

**Unpushed work M must push before Potato reads this** (re-measured 2026-10-07, session (o), with `git ls-remote`):
- #143: the (o) commit (spec v2.28, §0.20; the register, runbook and this file), on top of the pushed `d2e7467e`.
- #144: nothing; `2a9b75f2` is pushed (it merges #143's `d2e7467e`, so it carries spec v2.27 and the (n) answers, and
  adds the site's sessions (l) and (m)). It does not yet carry the (o) commit (spec v2.28).
- #142: `2da61d50` is pushed and merges `[KFIX]` through `c683d1e3` (the cutover runbook). The history below is as it
  was read in session (n):
  - (n) reading, kept for history: `[KFIX]` `b821d65c` is 3 commits ahead of `3d9ed679` and fast-forwards onto it (`03cf8354`, `cbe7a90e`,
    `b821d65c`: volume bootstrap, H-1 and H-2 fixed, `--help`, backup/restore). It is not on GitHub yet; it goes to
    #142's branch with `git push origin b821d65c:codex/argus-gk5` (a fast-forward). **The keeper citations below are to
    `[KFIX]`**; at `3d9ed679` the checklist lacks step 0 and lists H-1 / H-2 as open. Since then the branch has moved to
    `c683d1e3` (3 more commits: the cutover runbook `keeper/docs/CUTOVER_RUNBOOK.md`, a read-only shadow comparison and
    two review rounds); `c683d1e3` also fast-forwards `3d9ed679` and is not on GitHub either (read 2026-10-07 with
    `git ls-remote`). Which head goes to #142 is M's call.

## (b) Potato's actions, in order

The owner's list, reordered where a step depends on another: the `argus-keeper` check before the site service
(item 5), the lock vault before the deploy inputs (item 8). **v2.30:** item 8 is gone (the vault is deployed in stage A); see (0.5) for the current list.

1. **Fix GitHub Actions billing.** Since about 2026-10-06 23:00 UTC every job on all three PRs fails within seconds with
   "The job was not started because recent account payments have failed or your spending limit needs to be increased"
   (run 37569509787 on #142; quoted in `[KFIX]` `keeper/HANDOFF.md:141-144`). Until this is fixed no required check
   can pass on any PR.
2. **Set CI inputs and required checks.**
   - Repository variable **`PORTAL9_RUNNER`**: one runner label, ~~a GitHub larger runner with **≥ 16 GB** or a
     self-hosted runner~~ **Corrected 2026-10-21 (run A7):** **a self-hosted runner, or a GitHub larger runner with at least 64 GB** (AF-46:
     `R2`'s cold build needed 31.5 GB resident plus about 19 GB of swap; the runner is M's decision, a spend), **Linux
     with passwordless sudo** (`[P9]` `.github/workflows/portal9.yml:19-36`). The `gate`
     and `invariants` jobs run out of memory on 8 GB (`docs/portal9/audit/IA_V_C2_REPORT.md` § IA-V-C3, "GitHub CI is not part of this verdict").
   - Secret **`ARC_RPC_URL`**: the fork lanes fail without it, by design (`[P9]` `.github/workflows/portal9.yml:4`).
   - The same secret also feeds the `contracts-ark` workflow's fork lane, which runs on all three PRs and was red before
     billing broke (run 37528839051).
   - Required checks on `arc-chain`: the keeper's `test` and `image` (`[KFIX]` `keeper/HANDOFF.md:138-140`), plus the
     portal9 and ark-web jobs once they have run green.
3. **Measure QuickNode** with `keeper/scripts/probe.ts` (read-only): `[KFIX]` `keeper/HANDOFF.md` step 2 (from line
   146). Run it now from a checkout (Node 24, `cd keeper && npm ci`, the URL in `KEEPER_RPC_URLS`, never on the command
   line; line 155), or later in the keeper's service shell after steps 0–1. **Above all `caps.simulate` must be
   `"supported"`**: `eth_simulateV1` is Portal 9's mandatory preflight (`[KFIX]` `keeper/src/core/rpc/pool.ts:1126-1132`). If it is not, enable `eth_simulateV1` on the Enterprise plan or
   add a second endpoint; there is no per-method routing (`keeper/HANDOFF.md:176-189`). Run `finality-probe.ts` too.
4. **Railway: the Global Keeper service.** Follow `[KFIX]` `keeper/HANDOFF.md` "Potato checklist" (line 8) in order:
   step 0 volume bootstrap (`KEEPER_BOOTSTRAP=1`, files onto `/state`, then **delete** `KEEPER_BOOTSTRAP`; lines
   20-62), step 1 service from `deploy/Dockerfile.railway` (line 64), step 2 the probe, step 3 `KEEPER_SEND=0` then
   the 72 h SEND=0 run (H10, line 234) before `SEND=1`, step 4 the external dead-man monitor (line 249; **required before `KEEPER_SEND=1`**, M 2026-10-26, AF-238, keeper
   `11475196`), step 5
   procedures, step 6 the alert catalogue. Give it a name distinct from the existing `argus-keeper` service (item 5).
   **Cutover from the old keeper** (Portals 6/7/8): `[KFIX]` `keeper/docs/CUTOVER_RUNBOOK.md` at `c683d1e3`, with M's
   rulings (2026-10-07; register DR-OPS-20, DR-OPS-21):
   - **the shadow run is 72 h, as three 24 h comparison windows, all passing, with at least one Global Keeper restart
     (a redeploy) inside them** (this is keeper HANDOFF H10's 72 h `KEEPER_SEND=0` run; runbook §A.1–§A.2);
   - **hard step: enable Portal 8 in the Global Keeper's crank and holder paths before the old keeper stops** (H12;
     runbook §0 item 5 lists the settings: `p8.yaml` `mode: CRANK`, `send: true`, failover with a team decision and
     floors, `send.json` `modules.p8` and `modules.holders`, the holder file, holder wallets and keystores). Otherwise
     stopping the old keeper stops Portal 8's cranks and dividend claims. **Run A15 (2026-10-26; M's decision of
     2026-10-26, following Andrew's round-6 O1; keeper run B13 `bbade053`):** the hard step is the **crank** path; **the
     old keeper's Portal 8 dividend pushes keep running after the crank cutover** (C2 names its dividend schedule apart
     from its cranks) **until the Global Keeper's holder census is proved** (keeper `docs/CUTOVER_RUNBOOK.md` §0 item 5:
     `p8Holders.behind` 0 and `caughtUp` = `launches` for a full day, the old keeper's 24 h of `claimDividendsFor`
     recipients within the keeper's `holders` rows, one holder planner pass with `modules.holders: false`); register
     DR-OPS-20's run-A15 note, `audit/P9_AUDIT_FINAL_CHANGES.md` AF-210 / AF-243;
   - then the runbook's §B sequence, §C acceptance window and §D rollback.
5. **The existing `argus-keeper` Railway service: confirm its start command. A Potato input (M, 2026-10-07; register
   DR-OPS-31).** It is ark-web's fills indexer, not the
   Global Keeper (`[SITE]` `ark-web/DEPLOYING.md:38`). `ark-web/railway.json`'s `startCommand` overrides the image's
   CMD, so a service using it has run `next start`, never `container-entrypoint.sh`'s keeper branch; on #144 it is
   `sh tools/portal9-service/start.sh` (`[SITE]` `ark-web/railway.json:5`), which keeps that behaviour for
   `SERVICE_ROLE=keeper` (`ark-web/tools/portal9-service/start.sh:12-18`). Routing it to the entrypoint would turn on
   production keeper writes: M's decision. Check with `railway logs --service argus-keeper` (site PR body (j),
   open question 1). Do this before item 6: deploying #144 changes `railway.json` for every service that uses it,
   `argus-keeper` included.
6. **Railway: the site service with its indexer supervisor.** `[SITE]` `ark-web/DEPLOYING.md`:
   - the four index runners run inside `argus-web` beside `next start` (M, 2026-10-06 (j); line 190);
   - the volume at `/data` and `PORTAL9_INDEX_DB_PATH=/data/portal9-index.sqlite` (lines 226, 234); never delete
     the index database in place (line 284);
   - the tokens and variables (lines 124-135, 166-184, 233-245), including `PORTAL9_CLAIM_MONITOR_TOKEN`
     (`openssl rand -hex 32`);
   - **the proxy-hops check on staging** before launch and after any change in front of Railway (section from line
     291; line 300). Two result rows say stop and tell M.
7. **The identity signing services: three independent services, 2-of-3** (M's I4 ruling, restated in `R2 J1`, RULED
   2026-10-15; P9 audit final changes AF-01, AF-70). ~~Option A: one service holds 2 of the 3 signer keys; the third
   is held cold.~~ Each of the three keys is held by its **own** signing service, on separate infrastructure, so one
   breach cannot sign a claim. One of the three is the backup key that does not sign in normal operation (a claim it
   signs alerts, R-ID-11), is **never a Safe owner key** (a Safe signer person may hold it as a separate key), and goes
   in `addresses.identityColdSigner`. Potato names the services and supplies the three addresses (deploy inputs, added
   last). Source: `[P9]` `DEPLOY_RUNBOOK.md` §1 row 9. The X / GitHub verification addon in
   front of the service is Potato's; details pending (`DEPLOY_RUNBOOK.md` §1, "Identity verification in front of the
   signing service"). The signer services are not in #144 (`[SITE]` `ark-web/lib/portal9SignerLogs.ts:9`).
8. ~~The lock vault (Redbullish), R-LV-1. Deployed and verified before Portal 9. No deploy without it
   (`DEPLOY_RUNBOOK.md` §1 row 10; spec v2.27 §0 item 1).~~ **v2.30: nothing to do.** The vesting vault is built in
   house (G1) and deployed in stage A with the line; runbook §1 row 10 is removed ((0.3)).
9. **Every deploy input**: `[P9]` `DEPLOY_RUNBOOK.md` §1 rows 1–18 (row 10 removed in v2.30), including row 9's `identityColdSigner` and row 18
   (who holds the Portal 1–7 treasury EOA key and each of the Portal 8 treasury Safe's 4 owner keys). Then the
   preflight (§2). The re-measure, M's diff approval and the preflight must fall within one day (row 15: at most
   170,000 blocks old), and re-run the preflight immediately before stage A: ~~freshness is checked at the preflight
   only, so stage A must also fall inside that window~~ **Corrected 2026-10-21 (run A7):** freshness is checked by **the preflight and the forge
   gate** (`_requireFresh`, in `_requireReady` at every stage, checker and canary entry point, since Tooling D1 I9b:
   `contracts-portal9/script/Portal9DeployBase.sol`), so stage A, and every later gated step, must fall inside that
   window; past it, runbook §3.2's freshness extension applies (AF-11, AF-110) (runbook §1 row 15, §2;
   `AUDIT_CHANGELOG.md` (j)).
10. **The deploy itself**, by `DEPLOY_RUNBOOK.md` §3 and the command text in `docs/portal9/PORTAL9_DEPLOY_SCRIPTS_REPORT.md`
    §5.3. **Rule (M, 2026-10-07): never run the forge deploy, bundle or canary scripts directly; go through
    `tools/portal9-deploy`.** The only direct `forge script` runs allowed are the ones the tool has no subcommand for
    (stage A and B simulations and broadcasts, the canary trade, crank and read-only status), each in §3's order with
    no config or predicted-file change in between: before stage A broadcasts, a change means restarting from step 1
    (re-measure, M's approval, preflight, then step 3); after a stage A or B broadcast it is a stop (tell M). `CanaryPortal9Claim` only if M says so. M confirmed
    this reading on 2026-10-07. A reverted canary batch is regenerated with 12.2 only if `nonce()` is still 3; **after a
    canary has launched, follow runbook §6.3** (M, 2026-10-07): check the state, then re-execute the signed batch or
    rebuild that one batch at the current price and re-sign it at the same nonce (the rebuild is a hand-built batch, confirmed by M 2026-10-07 (p) as an exception to the tool-first rule: no go from M needed first); §6.3 lists when to stop and tell M.
    Full list: runbook §3, "The tool-first rule"; it overrides §4 and §5.3 of the deploy-scripts report where they differ.
11. **Live acceptance**: first the canary sell-back by hand (§6.1, step 12.12), then runbook §6.2 (step 12.13),
    including **driving the trade panel's sell path once by hand** (M, 2026-10-06; runbook §6.2).

## (c) Decisions log

A summary. The full register, with alternatives, risks and how to change each decision, is
[`DECISIONS_REGISTER.md`](DECISIONS_REGISTER.md).

| Date | Decision | Where recorded |
|---|---|---|
| 2026-10-06 | Spec **v2.26** rulings (M): UI gas figures are estimates; no relayer in v1; Permit2 ships in v1; trading-UI bullet; IA3-005 accepted without a measured pre-fix red; the Zap address only from `portal9-predicted-addresses.json` `.line.Zap` | `[P9]` spec v2.27 §0.18 items 1–7 (unchanged from v2.26) |
| 2026-10-07 | Spec **v2.27**, the hand-off reconciliation (documentation only): option A written into the signer passages; the runbook's recorded steps written into §8.4, §8.4c and §10; stale rows fixed; five questions for M (Q-27-1…5), all answered the same day (row (n) below) | `[P9]` spec v2.27 §0.19 |
| 2026-10-06 | **Q-26-1** closed: no separate USDC/ARGUS Zap **buy** limitation; the note meant the v1 sell limitation (v2.16 R12 Q6, IA2 U-1) | spec v2.27 §0.18 item 4 and the Q-26-1 row; §8.1 aligned in v2.27 (§0.19 item 13) |
| since v2.10 | **80/20 FeeRouter**: `buybackBps` default 8,000 (80% buyback / 20% team), **Safe-adjustable** 0–10,000 (`setBuybackBps`, `onlySafe`); deploys at 8,000 | spec v2.27 §0 item 10, §6.12 R-FR-2 / R-FR-3; `contracts-portal9/src/ArgusV6FeeRouter.sol:178`; runbook §1 rows 6, 14 |
| before v2.26 | buybackWallet is the existing ARGUS dev wallet, a hot EOA (accepted) | spec v2.27 §6.12 R-FR-3; runbook §1 row 6 |
| 2026-10-06 | **Option A** identity signers (2 of 3 in one service, third cold) | runbook §1 row 9; `[P9]` `docs/portal9/SESSION_LOG.md` (i); spec v2.27 §0.19 item 11 (R-ID-3, §8.2, §13 ID1, §14 GOV-02, §15) |
| 2026-10-06 | Canary sell-back by hand to the 12.1 funder; panel sell path driven once by hand | runbook §6.1, §6.2 |
| 2026-10-06 | Root `SESSION_LOG.md` frozen; log in `docs/portal9/SESSION_LOG.md` | `[P9]` `AGENTS.md`, `CLAUDE.md`; `make ci` target `session-log` |
| 2026-10-06 (j) | Rulings 1–5: forge gate pins Arc's values from one source; teamWallet may be the Safe; freshness 170,000 blocks; `identityColdSigner`; rehearsal with the real keeper | `[P9]` `docs/portal9/audit/AUDIT_CHANGELOG.md` (j); runbook §1 rows 7, 9, 15, §9 (j) |
| 2026-10-06 (j) | Index runners run inside `argus-web` on its volume (OPS-M2) | `[SITE]` `ark-web/DEPLOYING.md:203` |
| 2026-10-06 | **QuickNode Enterprise** as production RPC; **Railway, 24 GB** host. Potato's decision, recorded by M | `[KFIX]` `keeper/HANDOFF.md:14-15` |
| 2026-10-06h | **O-15**: keep signing Portal 9 sends at `KEEPER_MAX_GAS` (Arc charges gas used) | `[KFIX]` `keeper/HANDOFF.md:371` (§A item 1) |
| 2026-10-06h | Step-3b items accepted as-is (burst drain time, RSS above 300 MiB on a 24 GB host, gas at 50 launches, 4th reorg recovery refused) | `[KFIX]` `keeper/HANDOFF.md` §A item 2 (from line 380) |
| 2026-10-06 (h); 2026-10-07 | **CTO monitor deferred**; not built until M answers three spec questions (h). **It ships in a follow-up PR, not in #144** (M, 2026-10-07; `docs/portal9/audit/AUDIT_CHANGELOG.md` entry (k)) | `[SITE]` `ark-web/tools/portal9-cto-monitor/README.md:3` |
| 2026-10-06 (e) | Signer services out of scope for #144 | `[SITE]` `ark-web/lib/portal9SignerLogs.ts:9` |
| 2026-10-06 | Other site rulings: forfeits, the 80% leg stays `ProtocolRevenue`, JSON bearer-only, GeckoTerminal unverified | `[SITE]` `ark-web/integrations/README.md:21-28` |
| 2026-10-07 | The two (j) questions stay logged, not fixed (J-R2-SC, Medium, pre-existing; the canary Low); the tool-first rule instead | runbook top and §3; `AUDIT_CHANGELOG.md` row J-R2-SC and entry (k) |
| 2026-10-07 (n) | **M's answers** (recorded in place in spec v2.27, no version bump): (1) merge #143 with a merge commit (recommendation; Potato merges); (2) the tool-first reading confirmed; (3) a canary batch that reverts after a launch has a procedure, runbook §6.3; (4) the `argus-keeper` start command is a Potato input; (5) Q-27-1: the Global Keeper PRD governs the keeper, spec §8.4 is interim coverage it supersedes where they differ; (6) Q-27-2: A4 after the final unpause, not a deploy gate; (7) Q-27-3: Q-B8 and Q-B12 confirmed as built; (8) Q-27-4: Potato commissions the external audit (see (d)); (9) Q-27-5: a cold-key-signed claim is an anomaly the claim monitor must flag, built in the follow-up PR with the CTO monitor; (10) keeper cutover: 72 h shadow as three 24 h windows with a restart, and Portal 8 enabled in the GK's crank and holder paths before the old keeper stops | `[P9]` spec v2.27 §0.19 "M's answers"; register DR-OPS-32, DR-D-01, DR-D-21, DR-OPS-31, DR-K-12, DR-OPS-03, DR-C-50, DR-OPS-01, DR-S-29, DR-OPS-20, DR-OPS-21; runbook §6.3 |
| 2026-10-07 (o) | Spec **v2.28**, the basket cap measurement (§0.20): **`MAX_CONSTITUENTS` stays 3** (M), the path to 4 documented; measured figures replace the "~420k griefed" model; **a griefed price route is a worst-case launch (≤ 15M), live routes typical (≤ 12.5M)** (M); **F1 open for Potato** (Q-28-1) with M's interim rule `priceReadGasCap` ≥ 150,000 | `[P9]` spec v2.28 §0.20; register DR-C-51…DR-C-53; runbook §3; `docs/portal9/reports/BASKET_CAP_MEASUREMENT_2026-10-07.md` |
| 2026-10-07 (p) | **Runbook §6.3's canary-batch rebuild is a tool-first exception** (M): rebuilding that one batch at the current price and re-signing it at the same nonce needs no go from M first; §6.3's stop-and-tell-M conditions are unchanged | runbook §3, §6, §6.3, §8; register DR-D-01, DR-D-21; spec v2.28 §0.19 answer 3 (recorded in place) |

Earlier keeper rulings (H22a/H22c quarantine, H14, `--ack-record-change`, scripts in the image): `[KFIX]`
`keeper/HANDOFF.md` §0, from line 574.

## (d) Audit trail

**#143, contracts and deploy tooling.**
1. **Internal audit gate G-IA.** Scope `docs/portal9/audit/IA_SCOPE.md`; IA-1/2/3 findings `IA1_FINDINGS.md`,
   `IA2_FINDINGS.md`, `IA3_FINDINGS.md`; remediation `IA_R1_REPORT.md`, `IA_R2_REPORT.md`, `IA_R3_REPORT.md`,
   `IA_M2_REPORT.md`; verification and the verdict **G-IA DECLARED** in `IA_V_C2_REPORT.md` § IA-V-C3. G-IA excludes
   GitHub CI, the real-vault delta review, ~~the external audit~~ and live acceptance. **(2026-11-08: there is no
   external audit, the owner's ruling of 2026-11-05; the review rounds after G-IA, through round 8 and its re-test, are
   the audit, item 5.)**
2. **Pre-handoff audits of the deploy tooling:** (h) `docs/portal9/audit/PRE_HANDOFF_DELTA_2026-10-06.md` (three
   rounds, no High); (i) and (j) in `docs/portal9/audit/AUDIT_CHANGELOG.md` (i: three rounds; j: two rounds × 2
   reviewers + 2 verifications). Tests per finding: `AUDIT_TEST_INDEX.md` (§12 for (j)).
3. **Rehearsal:** runbook §9, `docs/portal9/deploy/R18_GK15_LOCAL_REHEARSAL_2026-10-06.md`.
4. **Raw evidence** (logs, mutation results): `outputs/argus/PRE_HANDOFF_2026-10-06/`, `…06i/`, `…06j/` on M's
   machine; not in the repository. Ask M for a copy.

5. ~~**External audit:**~~ ~~Potato commissions it~~ ~~**M manages it**~~ **The audit: the internal review rounds (the owner's ruling of 2026-11-05; recorded 2026-11-08)** (~~M, 2026-10-07, Q-27-4; spec v2.27 §0 item 2~~ **corrected 2026-10-31, run A22:** M, 2026-10-16; AF-48, as (0.5) row 5 and `audit/P9_AUDIT_FINAL_CHANGES.md` say). ~~Not started; the auditor
   is not named; `$AUDIT` is its commit (runbook §1 row 16).~~ **There is no external audit; AF-48 is CLOSED (round 8,
   `audit/P9_AUDIT_FINAL_CHANGES.md` §4.27). The review rounds are the audit, the last is round 8
   (`audit/round8/ROUND8_FINDINGS.md`), and its fixes go through a re-test round. `$AUDIT` (runbook §1 row 16) is the
   commit the last round signed off: ~~today `cd2da081a2493f3f76e290d8a9a8801221f89572` (tag `portal9-audit-2026-11-03`),
   then the re-tested head under a new tag~~ today `903aa7d9d0740c8417dc77215c70939646ebb711` (tag `portal9-audit-2026-11-08`, round 9).** ~~**Option A changes GOV-02's basis**: put this note
   in the audit package's GOV-02 text~~ **Withdrawn (AF-70, P9 audit final changes, 2026-10-16): the signers are
   independent (M, 2026-10-15), so GOV-02 stays "reduced and accepted" on an independent 2-of-3 set and the note below
   is NOT carried into the audit package** (kept struck for the record) ~~in the audit package's GOV-02 text~~ (spec §0.11 Q1 describes that text: "the approved Portal 8 fix (the Safe
   approves each claim) was replaced by a 2-of-3 signer set, accepted in §15"):

   > **Note on GOV-02 (option A, M 2026-10-06).** `ArgusV6IdentityClaims` is deployed as audited (`MIN_THRESHOLD`
   > 2; production signer set 3, threshold 2), but the keys are not independent at deploy: one signing service holds
   > two of the three keys, and the third is held cold, outside the Safe's owner keys. The "reduced and accepted"
   > disposition was given on a 2-of-3 **independent** set. Until the Safe moves the keys to independent services
   > (`setSignerSet`, no redeploy), **one compromised signing service can sign any identity claim**, and claims pay
   > out immediately with no limit. Mitigations: the Safe can pause, rotate or replace the signer set. Detection is
   > specified but **not yet in place**: spec R-ID-11 requires the claim monitor to compare every claim with the
   > signing service's logs and to flag any claim signed with the cold key, but the monitor shipped for launch is
   > event-only, sends no alerts, and has signer-log reconciliation disabled; the cold-key check is deferred to a
   > follow-up release. Please review GOV-02 on this basis (spec v2.27 §0.19 item 11, §14, §15).

**#144, site.** `[SITE]` `ark-web/PORTAL9_SITE_PRE_HANDOFF_AUDIT_2026-10-06.md`: rounds 1–3 (§2), round 4 and two
rounds on the session (j) work (§6). Rounds 1–3: 0 High; 21 Medium, 20 fixed, 1 accepted (R3-M4); OPS-M2 closed
(line 5). Round 4: 1 Medium (R4-M1), fixed. The (j) new-work rounds: 2 High and 4 Medium, all fixed (§6 table).
Evidence §3 and §6; session log `ark-web/SESSION_LOG.md`. Not run: Docker / BuildKit, Railway, Node 22 (line 161).

**#142, keeper: three audit steps.**
1. **Step 1, soak and chaos:** `keeper/soak/REPORT_2026-10-06.md`.
2. **Step 2, adversarial audit:** `keeper/AUDIT_STEP2_2026-10-06.md` (5 High, 19 Medium, 51 Low, 1 hand-off), round
   notes `keeper/docs/audit-step2/`, repros `keeper/test/audit/`.
3. **Step 3, fixes:** 3a in `AUDIT_STEP2` §8, 3b in §9 (results and logged Lows there).
4. **Hand-off fixes** (`[KFIX]`): two adversarial review rounds, `keeper/HANDOFF.md` §B.1 (from line 417).
Per-step summaries: `keeper/HANDOFF.md` §0, "Reconciliation against the code" (from line 547). Soak run data:
`keeper/soak/runs/` (local, M's machine).

## (e) Accepted risks and logged Lows

| Item | Pointer |
|---|---|
| ~~Option A: until the keys are split, one compromised signing service can sign any identity claim. The external auditor must be told …~~ **Closed (AF-01, AF-70; M, 2026-10-15):** three independent signing services; GOV-02 reduced and accepted on an independent 2-of-3 set; no note in the audit package. Open: the three service addresses (Potato, added last) | runbook §1 row 9; spec v2.31 §0.23 |
| Until the follow-up PR, nothing flags a claim signed with the cold identity key (M ruled it an anomaly to flag) | register DR-S-29; spec R-ID-11 |
| buybackWallet is a hot EOA | runbook §1 row 6 |
| J-R2-SC (Medium, pre-existing): forge does not verify `safeCreationTx`; logged, not fixed (M, 2026-10-07), covered by the tool-first rule | `AUDIT_CHANGELOG.md` row J-R2-SC, entry (k); runbook top and §3 |
| (j) Lows: the canary path trusts the predicted line and Portal on a direct forge run (exposure: the seed approvals and canary-fund amounts, bounded by what the Safe holds; on a direct `CanaryPortal9Trade`, the trader's balances of the canary quotes, USDC gas included); stage B trusts the predicted line; MultiSendCallOnly literal (tests only); venue order exact in forge; freshness only at the preflight | `AUDIT_CHANGELOG.md` (j), (k) |
| (i) round-3 Lows | `AUDIT_CHANGELOG.md` (i) |
| (h) Lows, logged not fixed | `PRE_HANDOFF_DELTA_2026-10-06.md` §3 "Logged, not fixed" |
| IA3-005 without a measured pre-fix red; ~~IA3-008 carried to the real-vault review~~ IA3-008 closed by the lane removal (v2.29); V-A-05, V-A-08, N7 accepted behaviour in v2.25 §15 (M's sign-off of those lines is not recorded in the audit log) | spec v2.27 §0.18 item 6; `IA_V_C2_REPORT.md` § IA-V-C3 "Recorded limits" |
| Site: R3-M4 accepted; 24 residual Lows; R4-L5, R4-L6; (j) new-work Lows | `[SITE]` audit report §2 (line 77), §4, §6 |
| Keeper: step-3b accepted items; O-15; reorg-loop alert accepted by design | `[KFIX]` `keeper/HANDOFF.md` §A, step 5 (line 278) |
| Keeper logged Lows: R1-L7, R2-L4 (hand-off fixes); step-3b Lows | `[KFIX]` `keeper/HANDOFF.md` §B.1; `AUDIT_STEP2` §9 |

## (f) Open items

| Item | State | Pointer |
|---|---|---|
| Lock vault | ~~Redbullish; no deploy without it~~ **Done (v2.30):** built in house, deployed in stage A ((0.2), (0.3)) | spec v2.30 §0.22, §6.13 |
| Identity verification addon | Potato's; details pending | runbook §1, after the table |
| Who runs the claim monitor | open, spec §13 ID1 | runbook §1 row 9 |
| Claim monitor: flag a claim signed with the cold key | **open build item** (M, 2026-10-07): recover the signers from each claim's calldata in `[SITE]` `ark-web/lib/portal9ClaimMonitor.ts`; deferred to the follow-up PR with the CTO monitor | register DR-S-29; spec v2.27 §0.19 answer 9 |
| Spec questions for M (v2.27) | **none open**: Q-27-1…5 answered by M on 2026-10-07 ((c), row (n)) | `[P9]` spec v2.27 §0.19, "M's answers" |
| **F1: price-read write reserve (Q-28-1)** | **Closed (v2.29): M ruled I5, the 150,000 floor is on chain (Delta D1).** Was: **open, Potato decides**: fix before deploy, or deploy as audited under the interim rule (the Safe keeps `priceReadGasCap` ≥ 150,000) | `[P9]` spec v2.28 §0.20 item 4; register DR-C-53; runbook §3 |
| `argus-keeper` start command | a Potato input: confirm it ((b) item 5) | register DR-OPS-31 |
| Keeper cutover | runbook committed on `[KFIX]` at `c683d1e3`, on #142 since `2da61d50` (read (o)); M's rulings in (b) item 4 | register DR-OPS-20, DR-OPS-21 |
| CTO monitor | deferred to a follow-up PR | `[SITE]` `ark-web/tools/portal9-cto-monitor/README.md` |
| ~~External audit~~ **The audit (`$AUDIT`)** | ~~not started;~~ ~~**Potato commissions it** (M, 2026-10-07)~~ ~~**it follows the code and M manages it** (M, 2026-10-16; `P9_AUDIT_FINAL_CHANGES.md` §6);~~ ~~option A changes GOV-02's basis, so the package carries the GOV-02 note in (d) item 5~~ no GOV-02 note (AF-70: independent signers); ~~`$AUDIT` is its commit~~ **Closed (2026-11-08 note): there is no external audit (the owner's ruling of 2026-11-05; AF-48 CLOSED). The internal review rounds are the audit; `$AUDIT` is the commit the last round signed off, `cd2da081a2493f3f76e290d8a9a8801221f89572` today, then the head the re-test of round 8's fixes signs off ((d) item 5)** **Now `903aa7d9d0740c8417dc77215c70939646ebb711` (tag `portal9-audit-2026-11-08`).** | runbook §1 row 16; spec v2.31 §0.23; `audit/P9_AUDIT_FINAL_CHANGES.md` §4.27 |
| Overnight keeper soak (disk ≤ 1 MiB/day) | **finished; the disk target is missed and accepted for the hand-off** (M, 2026-10-07). Run `overnight-3b` (10.25 h, keeper `c5adaba8`): all 8 H findings were harness artifacts, no keeper `src/` change. Re-run on the final code: 13 of 13 reorgs applied on the first attempt (3 in a 90 min soak, 10 in 5 chaos passes), 0 findings. Disk after the 6 h retention window: **+3.48 MB/day** (about 3.3 MiB/day, about 1.2 GiB a year) against ≤ 1 MiB/day. Tightening retention (report item 10) is **Potato's call**: keeper retention, code plus re-audit | `[KEEP]` `keeper/soak/REPORT_2026-10-06.md:399` (headline), `:413` (disk), `:548-550`, `:572` (re-run), `:342` (item 10); `keeper/AUDIT_STEP2_2026-10-06.md:664` (target) |
| CI | **No check has passed at any current head.** Billing has blocked every job since about 2026-10-06 23:00 UTC (failures within seconds; e.g. #143 run 37630660497, #144 at `30443d23` run 37574427833). Before that: #142's keeper `test` and `image` passed (`fe5ae8c9`, run 37528838782); #144's ark-web passed (`107b7279`, `07864810`, `d7e4c4da`); `contracts-ark`'s fork lane and `verify` were red (e.g. run 37528839051); #143's `gate` / `invariants` jobs were killed in the cold compile on 8 GB, and its fork jobs need `ARC_RPC_URL`. `[KFIX]` `keeper/HANDOFF.md:12, :141` ("never run") is wrong on this point | (b) items 1–2; `IA_V_C2_REPORT.md` § IA-V-C3; `gh run list --repo iRedFox/ArgusPad` |
| Docker image | Keeper: built and smoke-tested in CI at `fe5ae8c9` (run 37528838782, 2026-10-06); not built at `3d9ed679` or `b821d65c` (billing; the Mac's engine answers HTTP 500). Site (ark-web) image: never built | `gh run view 37528838782 --repo iRedFox/ArgusPad`; `[SITE]` audit report line 161 |
| Railway | nothing deployed; bootstrap, `railway ssh` and volume copy unverified on Railway | `[KFIX]` `keeper/HANDOFF.md:11-12` |
| Mainnet deployment manifest | does not exist until deploy | `[SITE]` `ark-web/DEPLOYING.md:270-272` |
| Forge `safeCreationTx` (J-R2-SC), canary line binding | J-R2-SC (Medium, pre-existing) and the (j) canary Low: logged, not fixed (M, 2026-10-07); covered by the tool-first rule | runbook top and §3; `AUDIT_CHANGELOG.md` (k) |
