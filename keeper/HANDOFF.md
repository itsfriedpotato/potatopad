# Global Keeper: hand-off blanks

Everything Potato fills in at hand-off. Started in GK-2 (2026-10-05); **every later GK run appends to it**,
and nothing is removed until it is filled, with who filled it and when.

Format: one row per blank. *Source* is the run that created it. *Blocks* is what cannot happen until it is filled.

## 1. Infrastructure and secrets (Potato's side)

| # | Blank | Source | Blocks | Notes |
|---|---|---|---|---|
| H1 | **Railway project + a persistent volume** | M, GK-2 | GK-6 | The volume holds `KEEPER_DB_PATH` (SQLite, WAL). The journal, the wallet leases and the nonce floor live in that file: **one store per host**. Two hosts must never share one key (R-SND-1); the lease cannot see across stores, so cross-host safety rests on disjoint `KEEPER_KEYSTORES` plus the on-chain second-sender halt. |
| H2 | **Fresh keys, created on Potato's side** | M, GK-2 | GK-6 | `cast wallet new <dir> <name>` per lane: 12 crank + 2 holders + 2 spare Portal 9 (R-SND-1 defaults). Mount read-only (R-SEC-2) and list them in `KEEPER_KEYSTORES`. No key from this Mac or from the legacy keeper, and no raw key in any variable: the process refuses to start if one is present. |
| H3 | **Keystore password as a mounted secret file** | GK-2 | GK-6 | `KEEPER_PASSWORD_FILE`. One trailing newline is stripped. It is never read from a variable or argv. |
| H4 | **Paid RPC** | M, GK-2 | GK-6 | Goes first in `KEEPER_RPC_URLS`. Measure it with `node scripts/probe.ts` before use: capabilities are measured, not configured. |
| H5 | **Which endpoints receive broadcasts** (`KEEPER_RPC_SEND_URLS`) | GK-2 | GK-6 | A broadcast goes to all of them in parallel (R-RPC-6). At least the paid endpoint and one independent public one. |
| H6 | **Gas ceilings** `KEEPER_MAX_GAS`, `KEEPER_MAX_GAS_PRICE_WEI` | GK-2 | GK-6 | Required; there are no defaults. Measured on Arc: base fee pinned at 20 gwei, `eth_gasPrice` 25 gwei, cranks paid 20–48 gwei, and the PRD saw 117 gwei on 09-15. A price ceiling under the market means nothing sends, by design. |
| H7 | **Telegram bot token + chat id** | M, GK-2 | GK-5 alerts delivery | GK-2 records alerts in the store (`second-sender:*` critical, `silent-noop:*`, `reverted:*`, `stuck:*`); GK-5 delivers them. |

## 2. Contract and cutover decisions

| # | Blank | Source | Blocks | Notes |
|---|---|---|---|---|
| H8 | **The keeper address for the Portal 9 deploy config** | M, GK-2 | Portal 9 canary | `portal9-deploy-config.json` `keeper` field (P9-PRD:334). It comes from H2, so the keys must exist first. |
| H9 | **Cutover from the legacy keeper** | M, GK-2 | GK-6 live | The legacy keeper and the GK must never sign with one key. If they do, the GK halts the lane with `second-sender:*` (a nonce consumed by a transaction it never signed). Order: stop the legacy key → start the GK lane on a fresh key. |
| H10 | **The 72 h live run (GK-6)** | M, GK-2 | GK exit | After 72 h with `KEEPER_SEND=0` (dry, plans logged). |
| H11 | **Which Portal 7 conversion call is live** | M, GK-2 | GK-4 p6p7 actions | |
| H12 | **Which code runs Portal 8** | M, GK-2 | GK-10 | Today the team's key cranks it (MONITOR). |

## 3. Measured-on-Arc items the sender depends on (GK-2)

Each was built and tested on anvil and the simulated chain. None was measured on an Arc endpoint, because GK-2 sends nothing to mainnet. The first `KEEPER_SEND=0` start on Potato's host answers all of them from the logs.

| # | Blank | What happens if it is wrong |
|---|---|---|
| H13 | `eth_createAccessList` served by the send/read endpoints (the simulated-gas source) | Every send is refused before signing (`rpc-unavailable` or a revert); fail closed. The fallback is a code change, not a config flag. |
| H14 | `eth_getTransactionCount(addr, "pending")` served | The mempool-conflict guard is skipped (best effort); nothing else changes. |
| H15 | Legacy (type 0) transactions, as `service/` sends them | Keep. Type 2 would refund the price headroom; it waits until it is measured on Arc. |
| H16 | Replacement bump accepted at +15% (`bumpPct`) | Arc's node may need more; a refused bump is recorded `dropped` and the original stays pending. |
| H17 | **Operator command to resume a halted lane** (`Lane.resume()`) | GK-5 must expose it (CLI or authed `/status` action). Until then a second-sender halt needs a code-level call. |

## 4. CI (proposed, not added)

M's call (GK-1 answer 5): no workflow is added by the GK runs. This is the proposal for Potato.

**The cost to know first.** `contracts-ark.yml` runs on **every** pull request by design. Its comment says a path
filter on a required check is a hole. So every keeper PR also pays for the forge lane. The proposal below does not
change that; an exception is Potato's decision.

```yaml
# .github/workflows/global-keeper.yml (PROPOSED, not committed)
name: global-keeper
on:
  pull_request:          # no paths filter, for the same reason contracts-ark.yml gives
  push:
    branches: [arc-chain]
    paths: ['keeper/**', '.github/workflows/global-keeper.yml']
permissions:
  contents: read
jobs:
  test:
    runs-on: ubuntu-latest
    timeout-minutes: 15
    defaults:
      run:
        working-directory: keeper
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: '24.21.0'
          cache: npm
          cache-dependency-path: keeper/package-lock.json
      # GK-2's tests start a local anvil (no fork) and call `cast wallet new`; no forge build.
      - uses: foundry-rs/foundry-toolchain@v1
        with:
          version: v1.7.1
      - run: npm ci
      - run: npm run typecheck
      - run: npm test
      - run: npm run test:a6
      - run: GK_CRASH_KILLS=100 node --test --test-name-pattern=SIGKILL test/store.test.ts
```

It has no network access to Arc and no secrets. The mainnet probe stays a manual run.

## 5. Filled

| # | Filled with | By | Date |
|---|---|---|---|
| | | | |

## 6. GK-3 registry and census (2026-10-06)

| # | Blank / integration item | Blocks | Evidence / behavior |
|---|---|---|---|
| H18 | Paid endpoint's pinned historical-state support and full P7 census capacity | Full-deployment GK-3 acceptance / GK-6 | Measured 179,063 P7 +323 P6 launches. Recorded full P6 and newest3,000 P7 at24,482,332; all5 bucket comparisons matched independent dRPC exactly. Older176,063 P7 launches were not read in this bounded verification. |
| H19 | GK-5 independently schedule tail and full census | Runtime backstops | `Census.tick` is newest3,000/90s; `fullCensus` is initial/daily/head-gap. Distinct locks prevent an hour-long full scan from blocking a tail pass. `restored()` makes zero RPC calls. |
| H20 | Re-measure rpc.mainnet.arc.io topic cap | RPC capability confirmation | Probe plus minimal1-block controls all returned HTTP429 (even1 topic). The historical-32012 message is still unverified; existing topic ladder already includes10. |
| H21 | Live price source wiring (GK-4) | Economic planner | Quote decimals and raw token-side amounts are present. Captured fixture valuation uses explicitly historical constant prices; do not deploy those constants as current prices. Token-side cap/valuation remains GK-4. |
| H22 | Operator reconciliation policy for an enumeration-index replacement | Reorg recovery | Same-count replacement, repeated page, and shrinking tokenCount fail closed; registry never silently accepts orphan/replaced index records. Automated canonical reorg rollback is not yet supplied. |

## 7. GK-12 Portal 9 read-side inputs (2026-10-06)

| ID | Blank / integration work | Blocks |
|---|---|---|
| P9-H1 | Deployed Portal/executor/router/registry/desk/line-control addresses, deployment block, chain identity and confirmation/reorg policy. Undefined Portal is explicitly `not-configured`; a configured address without code is an error. | Live discovery; never report synthetic vectors as live acceptance. |
| P9-H2 | GK-13 integrates `P9Reader` pages into the persisted registry/cursors, rebuilding on canonical-chain regression. Supply a confirmed numeric block to every snapshot. `launchLogs` accepts bounded ranges supplied by the capability-aware caller. | Production discovery/recovery. |
| P9-H3 | GK-13 attaches `proveAction` to receipt handling. Core GK-2 topic-only verifier cannot express Cranked OR CrankSkipped per group or data-level creator inactivity. Do not dispatch P9 work through that verifier alone. | Sending Portal 9 actions. |
| P9-H4 | Measure each actual contract action and vault gas floor in GK-15 / real-vault R13. GK-12 sim gas vectors are integration checks, not deployment measurements. Keep one action per transaction. | Crank bundling and production gas sizing. |
| P9-H5 | Re-vendor/check ABIs on every contract merge. `scripts/vendor-p9.ts` verifies every first-party compiler input against the pinned git commit, writes hashes plus selectors/topics. Review pin changes; tests do not establish that a newer contract deployment still matches the old pin. | Contract upgrade/release integration. |

Silent no-op policy: pre-read known-empty retryLock / withdrawRouterFees / already-excluded markPool / optional bond refresh and skip dispatch. A missing event after dispatch is **no-proof**, even if an earlier pre-read was empty. A LockDeferred or BasketUnwrapFailed receipt is **deferred**, not successful completion. Creator claims require both `selfActive` and `byCreatorOfRecord` false, and match token, leg, payee and caller; GK-13 enumerates each expected leg for multi-leg calls. Optional bond refresh remains off unless enabled by the operator's final policy.

GK12-R1-01 correction: `sweepNativeDust` is silent when `balance % NATIVE_DUST_UNIT == 0`. Otherwise `NativeDustSwept` proves completed payment only with both `buybackPaid` and `teamPaid` true; either failure is deferred and must be re-read, including the one-leg-success case. Do not blindly replay amounts from the prior event.

## 8. GK-13 implementation handoff (2026-10-06)

See `docs/GK-13_REPORT.md` for the requirement map, exact runtime params and remaining acceptance. Migration004 is additive and already shared with parent; root migration005 must follow it, not replace it. GK13 uses separate P9 tables/string targets, not the shared planner targets IDs.

Production P9 lane plugin is `createP9Verifier(pool)` from `modules/p9/simulation.ts`, **not plain p9Verifier**. It requires `eth_simulateV1`, verifies completion at the exact signed gas ceiling, and refuses unavailable/partial/skipped/deferred simulation. Gas funding reserves configured maxGas plus value and balanceFloorWei. Missing plugin on restart never marks a P9 outcome proved.

`createP9Runtime` strictly binds deployment addresses/block/floors; disabled configuration must not be treated as an empty successful deployment. Persisted discovery/holder scans fail closed on canonical hash regression; operator reconciliation remains necessary. Former holders stay in membership. Source constants K10/window1200 are pinned to the contract revision, not presumed mutable parameters.

Native ops API: `nativeTopup(recipient,value)` and `nativeTopupVerifier` from `core/topup/index.ts`. The existing sender gate still controls all signing/broadcasting; root must additionally enable only its configured ops process. Positive value is refused outside the explicit native topup kind. Durable value survives replacements and resets to zero on cancel. A receipt transaction hash mismatch is a refusal.

Open work: parent runtime wiring; configured-factory deployment/schema verification; GK14 monitoring; live/deployed GK15 and actual-vault acceptance. No live Portal9 instances measured by this slice. Optional bond refresh remains disabled. Independent reviews still required before push.

O6 extension: `createP9Runtime` also returns `factories`. Optional `params.dexFactories` entries require address, explicit schema kind (`v2`, `v3`, `cl`, `algebra`), and decimal-string fromBlock. Run `factories.tick(confirmedBlock)` then pass `factories.candidates(launch.token)` into `module.plan`. Four upstream event ABI/topic hashes are pinned in `abi/p9/FACTORY_SOURCES.json`. No implicit factory enumeration/schema guessing; omitted configuration disables this watcher. Migration006 queues candidates atomically with scan checkpoints, and migration005 is copied byte-identical from parent. All four schemas have synthetic tests; no deployed-factory acceptance claim.

## 9. GK-4 planner/pricer integration (2026-10-06)

See `docs/GK-4_REPORT.md` and requirement map. GK-5 consumes Census.onStates, createQuotePricer, readLaunchPrice, enqueueState, dispatch, reconcileJournal. Ignore older full-pass states after newer tail observations; recover reservations only during single-owner startup. Prices are live factories with bounded fallback, never historical fixture constants. Full deployment179,386 versus recorded3,323 stays explicit. Same-pin independent target parity5/5; three ARGUS action forks proved. Native-USDC fork fidelity remains limited; direct claim read succeeds on actual RPC. Two reviews and runtime integration remain required. No dependencies added. Sender gate edits now owned by parent; do not overwrite its module-aware guard changes.


### GK7 second-review recovery fixes

Recorded population remains 3,323 launches / 291 nonzero trackers at block 24482332; zero real holder-event or payable-holder observations. Synthetic holder tests now 19/19, TypeScript clean. A failed cursor validation, endpoint group, or individual source history/decoding transaction is recorded in `holders:scan.errors` and a per-source warning; unrelated groups and valid sources continue. Failed source cursors remain unchanged and `complete` stays false. Two-group endpoint failure plus same-page oldShare gap regressions prove isolation. Receipt reconciliation deletes only jobs observed strictly before the receipt block, retaining newer and equal-block observations for a fresh read; both cases have regressions.

Reorg recovery now automatically rebuilds each affected tracker in bounded pages. Canonical hash mismatch atomically retains the address candidate union while zeroing shares, resetting only the source cursor, and persisting `holders:rebuild:<source>` in keeper_runtime. Jobs and pending journal rows remain intact. Source planning/dispatch is withheld until canonical replay catches the requested head; each page retains oldShare continuity, end-hash validation and transactional cursor checks. Invalid configured history starts remain refused. Normal source failures do not prevent other sources from continuing. No live reorg or deployment acceptance is claimed.

Added synthetic tests: changed canonical history retains former holders plus newly discovered holders; restart preserves rebuild state; another tracker advances; pending jobs/receipts survive; payouts are withheld during rebuild; canonical catch-up alone clears marker; invalid replay start remains rebuilding. Holder tests 21/21 and TypeScript clean.
## GK11 checkpoint

Legacy/v3 monitor and raw ledger port: see docs/GK-11_REPORT.md and GK-11_SOURCES.json.13 new +2 import tests pass; TypeScript clean. Recorded47,411 rows/59v3 bindings/13topics, zero newly sampled live balance opportunities. Migration011 requires GK10 migration010(a276b527), copied locally byte-identical for testing but not in the GK11 commit. No shared sender/config/service edits.

Root integration API: LedgerRuntime(store,rpc,policy,logger).initialize(), then tick(chainHead); standalone process src/processes/ledger.ts POLICY.json. Policy output,confirmations,pageSpan,intervalMs,legacy,v3. No signer path, endpoints canSend:false. Root owns launcher/health/status wiring. Publication is argus-fee-ledger-raw-v3 (historical labelled aggregates + exact incremental raw assets), not old USD UI-compatible; missing pricing remains null. Old P8 per-event allocation is not exact to cumulative contract accounting and is not reproduced as fact.

GK11 R1 repair: both confirmed Medium canonical findings fixed. Post-baseline rollback atomically invalidates/requeues all dynamic bindings and aliases, preserving explicitly historical fixed V3 registry. Discovery pins block headers before/after root+alias reads. Per-stream durable coverage marker blocks publication (including force/recreated instances) after any failed canonical scan, including baseline-crossing reorg; canonical success clears it. Old published file is retained with its old timestamp, not freshly certified. Baseline-crossing history still needs explicit rebuild/import. Balance alerts explicitly describe total holdings, not certified collectable fees. Evidence: 16/16 ledger tests, zero skipped, TypeScript clean; three new synthetic regressions cover rebinding, publication refusal and discovery-pin mutation. Real provenance remains47,411 imported rows/59 fixedV3 bindings;0new live balance opportunities.
